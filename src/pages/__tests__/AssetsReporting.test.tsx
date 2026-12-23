import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AssetsReporting from "@/pages/AssetsReporting";

const mocks = vi.hoisted(() => ({ csv: vi.fn(), pdf: vi.fn(), retry: vi.fn(), error: false, canViewAmounts: true, report: vi.fn(), line: vi.fn() }));
const history = [
  { month: "2026-01", linear: 3, declining: 5, total: 8, gross_value: 100, accumulated: null, net_book_value: null },
  { month: "2026-02", linear: 7, declining: 10, total: 17, gross_value: 80, accumulated: 50, net_book_value: 30 },
];

vi.mock("@/hooks/use-asset-data", () => ({ useAssets: () => ({ data: [{ id: "one", name: "Matériel", status: "active", category: { name: "Machines" }, location: "Atelier", acquisition_cost: 100, net_book_value: 30 }], isLoading: false, isError: false }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "EUR" }));
vi.mock("@/hooks/use-fixed-assets-data", () => ({
  useMyFixedAssetRoles: () => ({ canExport: true, canViewSensitive: mocks.canViewAmounts }),
  useAssetDisposals: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-asset-accounting", () => ({
  useAssetReporting: (...args: unknown[]) => {
    mocks.report(...args);
    return { data: mocks.error ? undefined : history, isLoading: false, isError: mocks.error, error: new Error("historique indisponible"), refetch: mocks.retry };
  },
}));
vi.mock("@/lib/csv-export", () => ({ exportToCSV: mocks.csv }));
vi.mock("@/lib/pdf-export", () => ({ exportToPDF: mocks.pdf }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/GuidanceBanner", () => ({ GuidanceBanner: () => null }));
vi.mock("recharts", () => ({
  ...Object.fromEntries("BarChart Bar PieChart Pie Cell XAxis YAxis CartesianGrid Tooltip ResponsiveContainer Legend Line".split(" ").map(name => [name, ({ children }: { children?: React.ReactNode }) => <div>{children}</div>])),
  LineChart: ({ data, children }: { data: unknown; children: React.ReactNode }) => { mocks.line(data); return <div data-testid="financial-chart">{children}</div>; },
  PieChart: ({ children }: { children?: React.ReactNode }) => <div data-testid="financial-chart">{children}</div>,
}));

function page() { return render(<MemoryRouter><AssetsReporting /></MemoryRouter>); }
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); mocks.error = false; mocks.canViewAmounts = true; });

describe("Rapports d’immobilisations", () => {
  it("suspend l'historique et masque graphiques, taux et exports sans droit financier", () => {
    mocks.canViewAmounts = false;
    page();
    expect(mocks.report.mock.lastCall?.at(-1)).toBe(false);
    expect(screen.queryAllByTestId("financial-chart")).toHaveLength(0);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByText("70%")).not.toBeInTheDocument();
    expect(screen.getByText("Atelier")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Exporter les dotations en CSV/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Exporter les dotations en PDF/ })).toBeDisabled();
    expect(screen.getAllByText(/montants protégés/i).length).toBeGreaterThan(0);
  });
  it("conserve les clôtures et les valeurs manquantes du serveur dans le graphique et les exports", () => {
    page();
    expect(mocks.line).toHaveBeenLastCalledWith(history);
    fireEvent.click(screen.getByRole("button", { name: /Exporter les dotations en CSV/ }));
    expect(mocks.csv.mock.calls[0][0]).toEqual(history);
    expect(mocks.csv.mock.calls[0][1]).toContainEqual({ key: "net_book_value", header: "VNC à la clôture (EUR)" });
    fireEvent.click(screen.getByRole("button", { name: /Exporter les dotations en PDF/ }));
    expect(mocks.pdf.mock.calls[0][0].rows).toEqual(history);
  });

  it("retire les graphiques déjà affichés si le droit aux montants est retiré", () => {
    const view = page();
    expect(screen.getAllByTestId("financial-chart")).toHaveLength(2);
    mocks.canViewAmounts = false;
    view.rerender(<MemoryRouter><AssetsReporting /></MemoryRouter>);
    expect(screen.queryAllByTestId("financial-chart")).toHaveLength(0);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Exporter les dotations en CSV/ })).toBeDisabled();
  });

  it("rend les erreurs de l’historique visibles et bloque ses exports", () => {
    mocks.error = true;
    page();
    expect(screen.getByRole("alert")).toHaveTextContent("historique indisponible");
    expect(screen.getByRole("button", { name: /Exporter les dotations en CSV/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(mocks.retry).toHaveBeenCalledOnce();
  });

  it("suspend la lecture et les exports quand la période est invalide", () => {
    page();
    fireEvent.change(screen.getByLabelText("Période du"), { target: { value: "2099-12-01" } });
    expect(mocks.report.mock.lastCall?.at(-1)).toBe(false);
    expect(screen.getByRole("button", { name: /Exporter les dotations en CSV/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/période valide/);
  });
});
