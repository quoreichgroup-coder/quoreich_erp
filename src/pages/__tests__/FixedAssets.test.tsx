import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";

const mocks = vi.hoisted(() => ({ csv: vi.fn(), error: false, tenant: "a", canViewAmounts: true, plan: vi.fn(), refetch: vi.fn() }));
const rows = ["Alpha", "Beta"].map((name, i) => ({ id: name, asset_code: `IMM-${i}`, name, location: i ? "Siège" : "Atelier", in_service_date: "2040-01-01", category_id: "cat", category: { name: "Matériel" }, acquisition_date: "2040-01-01", acquisition_cost: 1000000, salvage_value: 0, net_book_value: 900000, accumulated_depreciation: 100000, useful_life_months: 60, depreciation_method: "declining_balance", status: "active" }));
vi.mock("@/hooks/use-asset-data", () => ({
  useAssets: () => ({ data: mocks.error ? undefined : rows, isLoading: false, isError: mocks.error, error: mocks.error ? new Error("lecture indisponible") : null, refetch: mocks.refetch }),
  useAssetCategories: () => ({ data: [{ id: "cat", name: "Matériel" }], isLoading: false }),
}));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF" }));
vi.mock("@/hooks/use-fixed-assets-data", () => ({
  useAssetKpis: () => ({ data: { active_count: 2, gross_value: 2000000, net_book_value: 1800000, accumulated: 200000 }, isLoading: false, isError: false }),
  useMyFixedAssetRoles: () => ({ canCreate: true, canEdit: true, canPutInService: true, canRunDepreciation: true, canDispose: true, canManageCategories: true, canExport: true, canViewSensitive: mocks.canViewAmounts }),
  useRunMonthlyDepreciation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-asset-read", () => ({ useAssetDepreciationPlan: (id?: string) => {
  mocks.plan(id);
  return { data: id ? [{ period: "2040-02", openingNBV: 900000, depreciationCharge: 123456, accumulatedDep: 223456, closingNBV: 776544, origin: "forecast" }] : [], isLoading: false };
} }));
vi.mock("@/hooks/use-asset-locations", () => ({
  useAssetLocations: () => ({ data: { locations: ["Atelier", "Siège"], managed_asset_ids: [] }, isLoading: false, isError: false }),
  useSetAssetLocation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-asset-accounting", () => ({ useAssetCostAdjustments: () => ({ data: [] }) }));
vi.mock("@/lib/csv-export", () => ({ exportToCSV: mocks.csv }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/GuidanceBanner", () => ({ GuidanceBanner: () => null }));
vi.mock("@/components/AssetAcquisitionDialog", () => ({ AssetAcquisitionDialog: ({ disabled }: { disabled?: boolean }) => <button disabled={disabled}>Depuis une facture fournisseur</button>, AssetAcquisitionCancellation: () => null }));
vi.mock("recharts", () => ({
  ...Object.fromEntries("BarChart Bar LineChart Line PieChart Pie Cell XAxis YAxis CartesianGrid Tooltip ResponsiveContainer Legend AreaChart Area".split(" ").map(name => [name, ({ children }: { children?: React.ReactNode }) => <div>{children}</div>])),
  BarChart: ({ children }: { children?: React.ReactNode }) => <div data-testid="financial-chart">{children}</div>,
  PieChart: ({ children }: { children?: React.ReactNode }) => <div data-testid="financial-chart">{children}</div>,
}));
import FixedAssets from "@/pages/FixedAssets";
function Location() { const location = useLocation(); return <output data-testid="location">{location.pathname}{location.search}</output>; }
function page() { return render(<MemoryRouter initialEntries={["/assets"]}><FixedAssets /><Location /></MemoryRouter>); }
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); mocks.error = false; mocks.tenant = "a"; mocks.canViewAmounts = true; });
describe("Immobilisations : actions et chiffres réels", () => {
  it("masque les montants du registre, des indicateurs et de la fiche sans droit financier", () => {
    mocks.canViewAmounts = false;
    page();
    expect(document.body.textContent).not.toMatch(/1\s*000\s*000|900\s*000|2\s*000\s*000|1\s*800\s*000|200\s*000/);
    expect(screen.getByText("Biens au registre").parentElement).toHaveTextContent("2");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Exporter le registre" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "IMM-0" }));
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/1\s*000\s*000|900\s*000|100\s*000|%/);
    expect(within(screen.getByRole("dialog")).queryByRole("progressbar")).not.toBeInTheDocument();
  });
  it("ne monte aucun graphique financier dans les onglets sans droit aux montants", async () => {
    mocks.canViewAmounts = false;
    page();
    for (const name of ["Amortissements", "Analyses"]) {
      await userEvent.click(screen.getByRole("tab", { name }));
      expect(screen.queryAllByTestId("financial-chart")).toHaveLength(0);
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(screen.getByRole("tabpanel")).toHaveTextContent(/montants protégés/i);
    }
  });
  it("affiche la fiche en français, méthode et dates comprises", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "IMM-0" }));
    const fiche = screen.getByRole("dialog");
    expect(fiche).toHaveTextContent("Méthode");
    expect(fiche).toHaveTextContent("Dégressif");
    expect(fiche).toHaveTextContent("60 mois");
    expect(fiche).toHaveTextContent("01/01/2040");
    expect(fiche).not.toHaveTextContent(/Useful Life|Warranty|Assigned To|declining_balance/);
  });
  it("propose la création depuis une facture pour reprendre les données existantes", () => {
    page();
    expect(screen.getByRole("button", { name: "Depuis une facture fournisseur" })).toBeEnabled();
  });
  it("ouvre le formulaire existant depuis la création de l'écran principal", () => {
    page(); fireEvent.click(screen.getByRole("button", { name: "Créer une immobilisation" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/assets/master-data?create=1");
  });
  it("exporte uniquement les immobilisations du registre filtré", () => {
    page(); fireEvent.change(screen.getByPlaceholderText(/Rechercher une immobilisation/), { target: { value: "Alpha" } });
    fireEvent.click(screen.getByRole("button", { name: "Exporter le registre" }));
    expect(mocks.csv).toHaveBeenCalledOnce();
    expect(mocks.csv.mock.calls[0][0]).toHaveLength(1);
    expect(JSON.stringify(mocks.csv.mock.calls[0][0])).toContain("Alpha");
  });
  it("sélectionne une localisation et conserve le même périmètre à l’export", () => {
    page();
    fireEvent.change(screen.getByLabelText("Localisation"), { target: { value: "Atelier" } });
    expect(screen.queryByText("Beta")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Exporter le registre" }));
    expect(mocks.csv.mock.calls[0][0]).toEqual([expect.objectContaining({ name: "Alpha", location: "Atelier" })]);
  });
  it("montre le plan serveur et signale les prévisions ; ferme le détail au changement de société", async () => {
    const view = page();
    fireEvent.click(screen.getByText("Alpha").closest("tr")!);
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("tab", { name: "Amortissements" }));
    expect(within(dialog).getByText("2040-02")).toBeInTheDocument();
    expect(within(dialog).getByText(/Prévision/)).toBeInTheDocument();
    expect(mocks.plan).toHaveBeenCalledWith("Alpha");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Année civile" }));
    expect(within(dialog).getByText("2040")).toBeInTheDocument();
    mocks.tenant = "b"; view.rerender(<MemoryRouter><FixedAssets /></MemoryRouter>);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("rend une erreur relançable au lieu de présenter un registre vide", () => {
    mocks.error = true; page();
    expect(screen.getByRole("alert")).toHaveTextContent("lecture indisponible");
    fireEvent.click(screen.getByRole("button", { name: /Réessayer/ }));
    expect(mocks.refetch).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Exporter le registre" })).not.toBeInTheDocument();
  });
});
