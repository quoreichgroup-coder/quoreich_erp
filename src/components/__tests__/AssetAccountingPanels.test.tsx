import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AssetCategoriesPanel, AssetDisposalForm, AssetSettingsCard } from "../AssetAccountingPanels";

const mocks = vi.hoisted(() => ({ tenant: "a", error: false, empty: false, saveCategory: vi.fn(), saveSettings: vi.fn(), retry: vi.fn(), fromInvoice: vi.fn() }));
const accounts = [
  { id: "asset", code: "2441", name: "Matériel", is_active: true, is_header: false },
  { id: "dep", code: "2844", name: "Amortissements", is_active: true, is_header: false },
  { id: "expense", code: "6813", name: "Dotations", is_active: true, is_header: false },
];
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["assets.settings", "assets.dispose"] } }) }));
vi.mock("@/hooks/use-treasury-accounts", () => ({ useTreasuryAccountChoices: () => ({ data: [] }) }));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => ({ data: accounts }) }));
vi.mock("@/hooks/use-asset-accounting", () => ({
  useAssetAccounts: () => ({ data: mocks.empty ? [{ id: "header", code: "28", name: "Amortissements regroupés", is_active: true, is_header: true }] : accounts, isLoading: false, isError: false }),
  useAssetCategoriesV75: () => ({ data: [], isLoading: false, isError: mocks.error, error: new Error("Catégories indisponibles"), refetch: mocks.retry }),
  useAssetSettings: () => ({ data: mocks.error ? undefined : { declining_coef_short: mocks.tenant === "a" ? 1.5 : 1.75, declining_coef_mid: 2, declining_coef_long: 2.5, first_month_prorata: true },
    isLoading: false, isError: mocks.error, error: new Error("Paramètres indisponibles"), refetch: mocks.retry }),
  useSaveAssetCategory: () => ({ mutate: mocks.saveCategory, isPending: false }),
  useSaveAssetSettings: () => ({ mutate: mocks.saveSettings, isPending: false }),
  useDisposeAsset: () => ({ mutate: vi.fn() }),
  useAssetSaleSources: (on: boolean) => ({ data: on ? [{ line_id: "l1", invoice_number: "FA-2026-0007", invoice_date: "2026-11-20", customer_name: "Sahel Transport", description: "Camion d'occasion", sale_price: 4500000 }] : undefined, error: null }),
  useDisposeAssetFromInvoice: () => ({ mutate: mocks.fromInvoice, isPending: false }),
}));
beforeEach(() => { vi.clearAllMocks(); mocks.tenant = "a"; mocks.error = false; mocks.empty = false; });

it("explique les familles absentes et affiche les comptes de regroupement sans les rendre sélectionnables", () => {
  mocks.empty = true;
  render(<AssetCategoriesPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Nouvelle catégorie" }));
  expect(screen.getByText(/Aucun compte actif de détail en 28/)).toBeInTheDocument();
  expect(screen.getByRole("option", { name: /28.*Amortissements regroupés.*regroupement/ })).toBeDisabled();
  expect(screen.getByRole("link", { name: /Compléter le plan comptable/ })).toHaveAttribute("href", "/journal/charts?tab=import");
  expect(screen.getByRole("button", { name: "Enregistrer la catégorie" })).toBeDisabled();
});

it("permet de définir la durée héritée par les nouvelles immobilisations", () => {
  render(<AssetCategoriesPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Nouvelle catégorie" }));
  fireEvent.change(screen.getByLabelText("Nom de la catégorie"), { target: { value: "Informatique" } });
  fireEvent.change(screen.getByLabelText("Durée par défaut (années)"), { target: { value: "3" } });
  for (const [label, value] of [["Compte d'immobilisation (2x)", "asset"], ["Compte d'amortissements (28x)", "dep"], ["Compte de dotation (68x)", "expense"]]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer la catégorie" }));
  expect(mocks.saveCategory).toHaveBeenCalledWith(expect.objectContaining({ name: "Informatique", useful_life_years: 3 }), expect.anything());
});

it("abandonne les coefficients saisis lors d'un changement de société", () => {
  const view = render(<AssetSettingsCard />);
  fireEvent.change(screen.getByLabelText("Jusqu'à 4 ans"), { target: { value: "3" } });
  mocks.tenant = "b"; view.rerender(<AssetSettingsCard />);
  expect(screen.getByLabelText("Jusqu'à 4 ans")).toHaveValue(1.75);
  expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
});

it("abandonne une catégorie en cours de saisie lors du changement de société", () => {
  const view = render(<AssetCategoriesPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Nouvelle catégorie" }));
  fireEvent.change(screen.getByLabelText("Nom de la catégorie"), { target: { value: "Société A" } });
  mocks.tenant = "b"; view.rerender(<AssetCategoriesPanel />);
  expect(screen.queryByLabelText("Nom de la catégorie")).not.toBeInTheDocument();
});

it.each([AssetCategoriesPanel, AssetSettingsCard])("expose les erreurs et permet une reprise explicite (%s)", (Panel) => {
  mocks.error = true; render(<Panel />);
  expect(screen.getByRole("alert")).toHaveTextContent("indisponibles");
  fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
  expect(mocks.retry).toHaveBeenCalledOnce();
});

it("cède un bien depuis la facture client déjà émise, sans ressaisir la date ni le prix", () => {
  render(<AssetDisposalForm asset={{ id: "a1", asset_code: "IMM-001", status: "active" }} />);
  fireEvent.change(document.getElementById("dsp-proceeds")!, { target: { value: "invoice" } });
  expect(screen.getByRole("button", { name: /cession/i })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Ligne de facture client"), { target: { value: "l1" } });
  expect(document.getElementById("dsp-date")).toHaveValue("2026-11-20");
  fireEvent.click(screen.getByRole("button", { name: /cession/i }));
  expect(mocks.fromInvoice).toHaveBeenCalledWith({ asset: "a1", line: "l1", notes: "" }, expect.anything());
});
