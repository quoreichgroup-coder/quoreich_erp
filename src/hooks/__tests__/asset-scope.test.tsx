import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAssets } from "@/hooks/use-asset-data";
import { useAssetMovements } from "@/hooks/use-asset-locations";

const mocks = vi.hoisted(() => ({ tenant: "a" as string | undefined, api: false, from: vi.fn(), get: vi.fn(), where: vi.fn(), ranges: vi.fn() }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user" } }) }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => mocks.api, apiGet: mocks.get, apiPost: vi.fn(), apiPut: vi.fn(), apiPatch: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from } }));
const clients: QueryClient[] = [];
function setup(hook: typeof useAssets | typeof useAssetMovements = useAssets) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return renderHook(() => hook(), { wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}
function pages(input: unknown[][], error: Error | null = null) {
  mocks.from.mockImplementation(() => {
    const data = input.shift() ?? [];
    const q: Record<string, unknown> = {};
    for (const key of ["select", "order", "abortSignal", "retry"]) q[key] = () => q;
    q.eq = (column: string, value: string) => { mocks.where(column, value); return q; };
    q.range = (from: number, to: number) => { mocks.ranges(from, to); return q; };
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data, error }).then(resolve);
    return q;
  });
}
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); });
beforeEach(() => { vi.clearAllMocks(); mocks.tenant = "a"; mocks.api = false; });
describe("Immobilisations : société et lecture exhaustive", () => {
  it("épuise aussi les pages de mouvements avant affichage et export", async () => {
    pages([[{ id: "move-one" }], [{ id: "move-two" }], []]);
    const view = setup(useAssetMovements);
    await waitFor(() => expect(view.result.current.data?.map(row => row.id)).toEqual(["move-one", "move-two"]));
    expect(mocks.from).toHaveBeenCalledWith("asset_movement_events_read_view");
    expect(mocks.ranges.mock.calls.map(call => call[0])).toEqual([0, 1, 2]);
  });
  it("épuise les petites pages et change de cache avec la société", async () => {
    pages([[{ id: "one" }], [{ id: "two" }], [], [{ id: "other" }], []]);
    const view = setup();
    await waitFor(() => expect(view.result.current.data?.map(row => row.id)).toEqual(["one", "two"]));
    expect(mocks.ranges.mock.calls.map(call => call[0])).toEqual([0, 1, 2]);
    expect(mocks.where.mock.calls).toEqual(Array.from({ length: 3 }, () => ["tenant_id", "a"]));
    mocks.tenant = "b"; view.rerender();
    await waitFor(() => expect(view.result.current.data?.map(row => row.id)).toEqual(["other"]));
    expect(mocks.where).toHaveBeenLastCalledWith("tenant_id", "b");
  });
  it("ne lit aucune donnée sans société", () => {
    mocks.tenant = undefined; pages([]); setup();
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("expose l'échec sans relance automatique et permet une reprise explicite", async () => {
    pages([], new Error("lecture indisponible"));
    const view = setup();
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(mocks.from).toHaveBeenCalledTimes(1);
    pages([[{ id: "recovered" }], []]);
    await view.result.current.refetch();
    await waitFor(() => expect(view.result.current.data?.[0].id).toBe("recovered"));
  });
});
