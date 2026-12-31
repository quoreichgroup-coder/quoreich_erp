import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AssetsMasterData from "@/pages/AssetsMasterData";

const mocks = vi.hoisted(() => ({ tenant: "a", canCreate: false, canViewAmounts: true, hasAsset: false, create: vi.fn() }));
const category = { id: "cat", name: "Matériel informatique", useful_life_years: 3, depreciation_method: "declining_balance", gl_asset_account_id: null, gl_depreciation_account_id: null, gl_expense_account_id: null };
const asset = { id: "one", asset_code: "IMM-1", name: "Ordinateur", category, location: "Atelier", status: "active", acquisition_cost: 1000, net_book_value: 700, accumulated_depreciation: 300, salvage_value: 0, useful_life_months: 36, depreciation_method: "declining_balance" };

vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "EUR" }));
vi.mock("@/hooks/use-asset-data", () => ({
  useAssets: () => ({ data: mocks.hasAsset ? [asset] : [], isLoading: false, isError: false }),
  useAssetCategories: () => ({ data: [category], isLoading: false, isError: false }),
  useCreateAsset: () => ({ mutate: mocks.create, isPending: false }),
  useImportAssetOpeningBalances: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-asset-accounting", () => ({
  useAssetCostAdjustments: () => ({ data: [] }),
  useAssetCategoriesV75: () => ({ data: [category], isLoading: false, isError: false }),
}));
vi.mock("@/hooks/use-asset-locations", () => ({
  useAssetLocations: () => ({ data: { locations: ["Atelier", "Siège"], managed_asset_ids: [] }, isLoading: false, isError: false }),
  useSetAssetLocation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-fixed-assets-data", () => ({
  useMyFixedAssetRoles: () => ({ canCreate: mocks.canCreate, canViewSensitive: mocks.canViewAmounts }),
}));
vi.mock("@/hooks/use-asset-read", () => ({ useAssetDepreciationPlan: () => ({ data: [], isLoading: false, isError: false }) }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => null }));
vi.mock("@/components/AssetAccountingPanels", () => ({ AssetDisposalForm: () => null }));
vi.mock("@/components/Attachments", () => ({ Attachments: () => null }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/GuidanceBanner", () => ({ GuidanceBanner: () => null }));
vi.mock("@/components/AssetAcquisitionDialog", () => ({ AssetAcquisitionDialog: ({ disabled }: { disabled?: boolean }) => <button disabled={disabled}>Depuis une facture fournisseur</button>, AssetAcquisitionCancellation: () => null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const page = () => <MemoryRouter initialEntries={["/assets/master-data?create=1"]}><AssetsMasterData /></MemoryRouter>;
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); mocks.tenant = "a"; mocks.canCreate = false; mocks.canViewAmounts = true; mocks.hasAsset = false; });

describe("Création manuelle d’une immobilisation", () => {
  it("ne révèle pas le taux d'amortissement dans la fiche en lecture seule", () => {
    mocks.hasAsset = true;
    mocks.canViewAmounts = false;
    render(page());
    fireEvent.click(screen.getByRole("button", { name: "IMM-1" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(dialog.getByText("Montants protégés")).toBeInTheDocument();
  });
  it("demande une date d'arrêté pour reprendre des amortissements existants", () => {
    mocks.canCreate = true;
    render(page());
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/^Nom/), { target: { value: "Reprise de matériel" } });
    fireEvent.change(dialog.getByLabelText(/^Coût.*EUR/), { target: { value: "1200" } });
    fireEvent.change(dialog.getByLabelText(/Amortissements déjà pratiqués/), { target: { value: "300" } });
    fireEvent.submit(dialog.getByRole("button", { name: "Enregistrer" }).closest("form")!);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(dialog.getByLabelText(/arrêtés au/)).toBeRequired();
  });
  it("ouvre après résolution du droit et efface le brouillon lors d’un changement de société", () => {
    const view = render(page());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    mocks.canCreate = true;
    view.rerender(page());
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(/^Nom/), { target: { value: "Brouillon privé" } });
    mocks.tenant = "b";
    view.rerender(page());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Créer une fiche immobilisation" }));
    expect(screen.getByLabelText(/^Nom/)).toHaveValue("");
  });

  it("préremplit les paramètres de la catégorie et permet un code automatique", () => {
    mocks.canCreate = true;
    render(page());
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByLabelText(/^Code/)).toHaveAttribute("placeholder", expect.stringMatching(/automatique/i));
    fireEvent.change(dialog.getByLabelText(/^Nom/), { target: { value: "Ordinateur" } });
    fireEvent.change(dialog.getByLabelText(/^Coût.*EUR/), { target: { value: "1800.25" } });
    fireEvent.change(dialog.getByLabelText("Localisation"), { target: { value: "Atelier" } });
    expect(dialog.getByLabelText(/^Coût.*EUR/)).toBeValid();
    fireEvent.keyDown(dialog.getByRole("combobox", { name: "Catégorie" }), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("option", { name: category.name }), { key: "Enter" });
    expect(dialog.getByLabelText(/Durée/)).toHaveValue(36);
    expect(dialog.getByRole("combobox", { name: "Méthode" })).toHaveTextContent("Dégressif");
    fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ name: "Ordinateur", acquisition_cost: 1800.25, category_id: "cat", depreciation_method: "declining_balance", useful_life_months: 36, location: "Atelier" });
    expect(mocks.create.mock.calls[0][0].asset_code).toBeUndefined();
  });
});
