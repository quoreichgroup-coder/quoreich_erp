import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGlTransferWorkflow } from "@/hooks/use-gl-transfer";

const mocks = vi.hoisted(() => ({ tenant: "alpha" as string | undefined, can: true, api: true, get: vi.fn(), put: vi.fn(), post: vi.fn(), rpc: vi.fn() }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.can ? ["accounting.transfer"] : [] } }) }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => mocks.api, apiGet: mocks.get, apiPut: mocks.put, apiPost: mocks.post }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { ...renderHook(() => useGlTransferWorkflow("AP"), { wrapper }), client };
}
describe("Transfert GL : portée et transport", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.tenant = "alpha"; mocks.can = true; mocks.api = true; mocks.get.mockResolvedValue({ module_code: "AP", timing: "on_post" }); });
  it("sépare les réglages de deux sociétés", async () => {
    const view = setup();
    await waitFor(() => expect(view.result.current.settings.isSuccess).toBe(true));
    expect(view.client.getQueryData(["gl-transfer", "alpha", "api", "AP"])).toBeTruthy();
    mocks.tenant = "beta"; view.rerender();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(view.client.getQueryData(["gl-transfer", "beta", "api", "AP"])).toBeTruthy());
  });
  it("n’exécute aucune lecture ou mutation sans société", async () => {
    mocks.tenant = undefined;
    const view = setup();
    await act(async () => { await expect(view.result.current.simulate.mutateAsync("2026-11-29")).rejects.toThrow("Accès refusé"); });
    expect(mocks.get).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("ne retente pas une erreur de lecture", async () => {
    mocks.get.mockRejectedValue(new Error("Indisponible")); const view = setup();
    await waitFor(() => expect(view.result.current.settings.isError).toBe(true));
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });
  it("transmet le jeton de simulation au RPC nuage sans nouvelle tentative", async () => {
    mocks.api = false; mocks.rpc.mockResolvedValue({ data: {}, error: null }); const view = setup();
    await waitFor(() => expect(view.result.current.settings.isSuccess).toBe(true));
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "Simulation périmée", code: "QG040" } });
    await act(async () => { await expect(view.result.current.transfer.mutateAsync({ to: "2026-11-29", token: "revision-1" })).rejects.toEqual({ message: "Simulation périmée", code: "QG040" }); });
    expect(mocks.rpc).toHaveBeenLastCalledWith("transfer_gl_snapshot", { _module: "AP", _to: "2026-11-29", _token: "revision-1" });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
});
