import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const rpc = vi.hoisted(() => ({ result: { data: null as unknown, error: null as unknown } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: () => Promise.resolve(rpc.result) } }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t-1", isPending: false }) }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => false, apiGet: vi.fn(), apiPost: vi.fn() }));

import { useGlOpeningReference } from "@/hooks/use-ap-opening";

const wrapper = ({ children }: { children: ReactNode }) =>
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;

describe("useGlOpeningReference", () => {
  it("lit la date et la reprise du grand livre", async () => {
    rpc.result = { data: { balance_date: "2026-12-31", import_id: "imp-1", status: "validated" }, error: null };
    const { result } = renderHook(() => useGlOpeningReference(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ balanceDate: "2026-12-31", importId: "imp-1" });
  });

  it("sans module GL, ne signale pas d'erreur : aucune reprise à suivre", async () => {
    rpc.result = { data: null, error: { code: "42501", message: "module_inactive: activez le module GL dans la société courante" } };
    const { result } = renderHook(() => useGlOpeningReference(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it("remonte une autre erreur de lecture", async () => {
    rpc.result = { data: null, error: { code: "42501", message: "Droit requis" } };
    const { result } = renderHook(() => useGlOpeningReference(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
