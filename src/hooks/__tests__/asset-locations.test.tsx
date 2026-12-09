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

it("enregistre un mouvement daté et motivé dans la société sélectionnée", async () => {
  mocks.post.mockResolvedValue({ asset_id: "asset", tenant_id: "a", location: "Atelier" });
  const view = renderHook(useSetAssetLocation, { wrapper: wrapper() });
  const movementDate = new Date().toISOString().slice(0, 10);
  await view.result.current.mutateAsync({ assetId: "asset", location: " Atelier ", assignedTo: " Moussa ", movementDate, reason: "Transfert" });
  expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/api/v1/assets/actions/record_asset_movement", { _asset: "asset", _movement_date: movementDate, _to_location: "Atelier", _to_assigned_to: "Moussa", _reason: "Transfert", _expected_tenant: "a" });
});

it("utilise la même action Supabase et efface explicitement une localisation vide", async () => {
  mocks.api = false;
  mocks.rpc.mockReturnValue({ retry: () => Promise.resolve({ data: { asset_id: "asset", tenant_id: "a", location: null }, error: null }) });
  const view = renderHook(useSetAssetLocation, { wrapper: wrapper() });
  const movementDate = new Date().toISOString().slice(0, 10);
  await view.result.current.mutateAsync({ assetId: "asset", location: " ", assignedTo: "", movementDate, reason: "Fin d’affectation" });
  expect(mocks.rpc).toHaveBeenCalledWith("record_asset_movement", { _asset: "asset", _movement_date: movementDate, _to_location: null, _to_assigned_to: "", _reason: "Fin d’affectation", _expected_tenant: "a" });
});
