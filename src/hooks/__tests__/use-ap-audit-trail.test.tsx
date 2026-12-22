import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

// GAP-015 : la piste d'audit AP lit les lots GLB-AP… (l'ancien filtre « AP% » ne trouvait jamais rien).
const calls = vi.hoisted(() => ({ ilike: [] as unknown[][], order: [] as unknown[][] }));
vi.mock("@/integrations/supabase/client", () => {
  const builder: Record<string, unknown> = {};
  builder.select = () => builder;
  builder.ilike = (...a: unknown[]) => { calls.ilike.push(a); return builder; };
  builder.order = (...a: unknown[]) => { calls.order.push(a); return builder; };
  builder.limit = () => Promise.resolve({ data: [{ id: "a-1", batch_id: "GLB-AP-20261220" }], error: null });
  return { supabase: { from: () => builder } };
});
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t-1", isPending: false }), fetchTenantId: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u-1" } }) }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => false, apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));

import { useAPAuditTrail } from "@/hooks/use-ap-data";

const wrapper = ({ children }: { children: ReactNode }) =>
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;

describe("useAPAuditTrail", () => {
  it("filtre les lots GLB-AP et suit l'ordre de la chaîne", async () => {
    const { result } = renderHook(() => useAPAuditTrail(50), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls.ilike).toEqual([["batch_id", "GLB-AP%"]]);
    expect(calls.order[0]).toEqual(["seq", { ascending: false }]);
    expect(result.current.data).toHaveLength(1);
  });
});
