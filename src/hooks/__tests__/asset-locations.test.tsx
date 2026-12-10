import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAssetLocations, useSetAssetLocation } from "../use-asset-locations";

const mocks = vi.hoisted(() => ({ tenant: "a" as string | undefined, get: vi.fn(), post: vi.fn(), rpc: vi.fn(), api: true }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => mocks.api, apiGet: mocks.get, apiPost: mocks.post }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
const clients: QueryClient[] = [];
function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); });
beforeEach(() => { vi.clearAllMocks(); mocks.tenant = "a"; mocks.api = true; });

it("change le cache des localisations avec la société et refuse une réponse d’une autre société", async () => {
  mocks.get.mockResolvedValueOnce({ tenant_id: "a", locations: ["Atelier A"], managed_asset_ids: [] })
    .mockResolvedValueOnce({ tenant_id: "a", locations: ["Confidentiel A"], managed_asset_ids: [] });
  const view = renderHook(useAssetLocations, { wrapper: wrapper() });
  await waitFor(() => expect(view.result.current.data?.locations).toEqual(["Atelier A"]));
  mocks.tenant = "b"; view.rerender();
  await waitFor(() => expect(view.result.current.isError).toBe(true));
  expect(view.result.current.data).toBeUndefined();
  expect(mocks.get).toHaveBeenCalledTimes(2);
});

it("ne lit aucune localisation sans société", () => {
  mocks.tenant = undefined;
  renderHook(useAssetLocations, { wrapper: wrapper() });
  expect(mocks.get).not.toHaveBeenCalled();
});

it("transmet le contrôle de société avec la seule modification demandée", async () => {
  mocks.post.mockResolvedValue({ id: "asset", tenant_id: "a", location: "Atelier" });
  const view = renderHook(useSetAssetLocation, { wrapper: wrapper() });
  await view.result.current.mutateAsync({ assetId: "asset", location: " Atelier " });
  expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/api/v1/assets/actions/set_asset_location", { _asset: "asset", _location: "Atelier", _expected_tenant: "a" });
});

it("utilise la même action Supabase et efface explicitement une localisation vide", async () => {
  mocks.api = false;
  mocks.rpc.mockReturnValue({ retry: () => Promise.resolve({ data: { id: "asset", tenant_id: "a", location: null }, error: null }) });
  const view = renderHook(useSetAssetLocation, { wrapper: wrapper() });
  await view.result.current.mutateAsync({ assetId: "asset", location: " " });
  expect(mocks.rpc).toHaveBeenCalledWith("set_asset_location", { _asset: "asset", _location: null, _expected_tenant: "a" });
});
