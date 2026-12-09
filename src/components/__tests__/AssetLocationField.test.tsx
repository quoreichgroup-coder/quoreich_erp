import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AssetLocationField, AssetLocationEditor } from "../AssetLocationField";

const mocks = vi.hoisted(() => ({ managed: [] as string[], save: vi.fn(), error: false }));
vi.mock("@/hooks/use-asset-locations", () => ({
  useAssetLocations: () => ({ data: { locations: ["Atelier", "Siège"], managed_asset_ids: mocks.managed }, isLoading: false, isError: mocks.error, error: new Error("Hors ligne"), refetch: vi.fn() }),
  useSetAssetLocation: () => ({ mutate: mocks.save, isPending: false }),
}));
beforeEach(() => { vi.clearAllMocks(); mocks.managed = []; mocks.error = false; });

it("réutilise une localisation et conserve une valeur historique", () => {
  const change = vi.fn();
  render(<AssetLocationField id="location" value="Ancien bureau" onChange={change} />);
  expect(screen.getByLabelText("Localisation")).toHaveValue("Ancien bureau");
  fireEvent.change(screen.getByLabelText("Localisation"), { target: { value: "Atelier" } });
  expect(change).toHaveBeenLastCalledWith("Atelier");
});

it("propose une saisie uniquement pour une nouvelle localisation", () => {
  render(<AssetLocationField id="location" value="" onChange={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Localisation"), { target: { value: "__new_location__" } });
  expect(screen.getByLabelText("Nouvelle localisation")).toHaveAttribute("maxlength", "160");
});

it("enregistre la localisation avec la date et le motif du mouvement", () => {
  render(<AssetLocationEditor asset={{ id: "asset", location: "Siège", assigned_to: "Awa", status: "active" }} canEdit />);
  fireEvent.change(screen.getByLabelText("Localisation"), { target: { value: "Atelier" } });
  fireEvent.change(screen.getByLabelText("Responsable"), { target: { value: "Moussa" } });
  fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Transfert" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer le mouvement" }));
  expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ assetId: "asset", location: "Atelier", assignedTo: "Moussa", reason: "Transfert" }), expect.anything());
});

it("dirige les équipements suivis en stock vers leur mouvement de matériel", () => {
  mocks.managed = ["asset"];
  render(<AssetLocationEditor asset={{ id: "asset", location: "Siège", status: "active" }} canEdit />);
  expect(screen.queryByRole("button", { name: "Enregistrer le mouvement" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Gestion du matériel/ })).toHaveAttribute("href", "/inventory/transactions?tab=equipment");
});

it("empêche une modification lorsque le contrôle de localisation est indisponible", () => {
  mocks.error = true;
  render(<AssetLocationEditor asset={{ id: "asset", location: "Siège", status: "active" }} canEdit />);
  expect(screen.getByRole("alert")).toHaveTextContent("Localisations indisponibles");
  expect(screen.queryByRole("button", { name: "Enregistrer le mouvement" })).not.toBeInTheDocument();
});
