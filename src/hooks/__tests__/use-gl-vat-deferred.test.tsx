import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useVatDeferredItems } from "@/hooks/use-gl-vat";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/hooks/use-tenant", async (original) => ({ ...(await original<object>()), useTenantId: () => ({ data: "t-1" }) }));

it("rend une liste vide quand la base répond null : la page des rapports ne doit pas tomber", async () => {
  rpc.mockResolvedValue({ data: null, error: null });
  const client = new QueryClient();
  const { result } = renderHook(() => useVatDeferredItems(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toEqual([]);
});
