import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

/*
 * Budget et grand livre (V474 à V476) : concordance avec le grand livre, engagements à reporter, écritures d'une
 * ligne, situation d'un budget clôturé, pièces en dépassement (factures et notes de frais comprises), contrôle
 * des notes de frais, dérogation d'une facture ou d'une note.
 */
const h = vi.hoisted(() => ({
  permissions: [] as string[], settings: {} as any, budgets: [] as any[], status: [] as any[], docs: [] as any[],
  reconciliation: [] as any[], commitments: [] as any[], entries: [] as any[],
  saveSettings: vi.fn(), override: vi.fn(), prompt: vi.fn(),
}));

vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/components/ExportButtons", () => ({ ExportButtons: () => null }));
vi.mock("@/components/BudgetRolesPanel", () => ({ BudgetRolesPanel: () => null }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => null }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }), useOptionalAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => ({ data: [] }) }));
vi.mock("@/hooks/use-analytics-setup", () => ({ useAnalyticsSetup: () => ({ data: { axes: [] } }) }));
vi.mock("@/lib/app-dialogs", () => ({ appPrompt: h.prompt, appConfirm: vi.fn() }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: h.permissions } }) }));
vi.mock("@/hooks/use-fiscal-calendar", () => ({ useFiscalCalendar: () => ({ data: { years: [] } }) }));
vi.mock("@/hooks/use-budget-forecasts", () => ({ useBudgetForecasts: () => ({ data: [] }), fetchForecastAmounts: vi.fn() }));
vi.mock("@/hooks/use-budget-control", async (original) => ({
  ...(await original<typeof import("@/hooks/use-budget-control")>()),
  useBudgetControlSettings: () => ({ data: h.settings }),
  useSaveBudgetControlSettings: () => ({ mutate: h.saveSettings, isPending: false }),
  useBudgetList: () => ({ data: h.budgets }),
  useBudgetStatus: () => ({ data: h.status, isLoading: false, isPending: false, error: null }),
  useBudgetSectionParents: () => new Map(),
  useBudgetMonthlyActual: () => ({ data: [] }),
  useBudgetPriorYearMonthly: () => ({ data: [] }),
  useBudgetAlertDocuments: () => ({ data: h.docs, isLoading: false, error: null }),
  useBudgetRevisionsOfYear: () => ({ data: [], isLoading: false, error: null }),
  useBudgetGlReconciliation: () => ({ data: h.reconciliation, isLoading: false, isPending: false, error: null }),
  useBudgetOpenCommitments: () => ({ data: h.commitments, isLoading: false, isPending: false, error: null }),
  useBudgetLineEntries: () => ({ data: h.entries, isLoading: false, isPending: false, error: null }),
  useBudgetOverrideDocument: () => ({ mutate: h.override, isPending: false }),
}));

import BudgetReporting from "@/pages/BudgetReporting";
import BudgetControl from "@/pages/BudgetControl";
import BudgetTransactions from "@/pages/BudgetTransactions";
import BudgetSettings from "@/pages/BudgetSettings";
import { BudgetLineEntriesDialog } from "@/components/BudgetLineEntriesDialog";
import { BudgetOverrideAction } from "@/components/BudgetOverrideAction";
import { DEFAULT_BUDGET_SETTINGS } from "@/hooks/use-budget-control";

const year = String(new Date().getFullYear());
const show = (ui: React.ReactElement, path = "/") => render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);
const line = { line_id: "l1", budget_id: "b1", account_code: "601", account_name: "Achats", period: year, planned: 1000000, precommitted: 0, committed: 200000, actual: 300000,
  available: 500000, nature: "expense", analytic_value_id: null, analytic_code: null, analytic_name: null };

beforeEach(() => {
  h.permissions = ["budget.export", "budget.settings", "budget.override"];
  h.settings = { ...DEFAULT_BUDGET_SETTINGS, control_mode: "block" };
  h.budgets = []; h.status = []; h.docs = []; h.reconciliation = []; h.commitments = []; h.entries = [];
  h.saveSettings.mockReset(); h.override.mockReset(); h.prompt.mockReset();
});

describe("Budget — Rapports", () => {
  it("concordance grand livre : trois cartes sur les charges, comptes hors budget signalés", () => {
    h.reconciliation = [
      { account_code: "601", account_name: "Achats", nature: "expense", budget_code: "601", gl_amount: 300000, pending_amount: 50000 },
      { account_code: "625", account_name: "Assurances", nature: "expense", budget_code: null, gl_amount: 80000, pending_amount: 0 },
      { account_code: "701", account_name: "Ventes", nature: "revenue", budget_code: null, gl_amount: 900000, pending_amount: 0 },
    ];
    show(<BudgetReporting />, "/budget/reporting?tab=reconciliation");
    expect(screen.getByRole("tab", { name: "Concordance grand livre" }).getAttribute("aria-selected")).toBe("true");
    const table = screen.getByTestId("budget-reconciliation");
    expect(within(table).getAllByTestId("budget-reconciliation-row")).toHaveLength(3);
    expect(table.textContent).toContain("Hors budget");
    // Charges : 300 000 + 50 000 en attente couvertes, 80 000 hors budget ; les produits n'entrent pas dans les cartes.
    expect(screen.getByTestId("budget-reconciliation-uncovered").textContent).toMatch(/Dont hors budget80\s000/);
    expect(screen.getByTestId("budget-reconciliation-covered").textContent).toMatch(/350\s000/);
    expect(screen.getByTestId("budget-reconciliation-total").textContent).toMatch(/430\s000/);
  });

  it("engagements à reporter : une ligne par commande, total en pied, phrase d'explication", () => {
    h.commitments = [
      { po_id: "p1", po_number: "BC-0001", supplier_name: "Fournisseur A", order_date: `${year}-03-05`, total: 500000, invoiced: 100000, received_not_invoiced: 150000, remaining: 250000 },
      { po_id: "p2", po_number: "BC-0002", supplier_name: null, order_date: `${year}-04-01`, total: 90000, invoiced: 0, received_not_invoiced: 0, remaining: 90000 },
    ];
    show(<BudgetReporting />, "/budget/reporting?tab=commitments");
    const table = screen.getByTestId("budget-open-commitments");
    expect(within(table).getAllByTestId("budget-open-commitment")).toHaveLength(2);
    expect(table.textContent).toContain(`05/03/${year}`);
    expect(screen.getByTestId("budget-open-commitments-total").textContent).toMatch(/Total \(2 commande\(s\)\).*340\s000/);
    expect(screen.getByText(/pèseront sur le budget de l'exercice suivant/)).toBeTruthy();
  });

  it("budget clôturé : la situation reste lisible, avec la mention de lecture seule", () => {
    h.status = [line];
    h.budgets = [{ id: "b1", fiscal_year: year, status: "closed", is_control: false }];
    show(<BudgetReporting />);
    expect(screen.getByTestId("budget-closed-notice").textContent).toBe("Budget clôturé : situation en lecture seule");
    expect(screen.getAllByTestId("report-line")).toHaveLength(1);
  });
});

describe("Budget — écritures d'une ligne", () => {
  it("« Engagé et disponible » : le réalisé d'une ligne ouvre ses écritures", () => {
    h.status = [line];
    h.budgets = [{ id: "b1", fiscal_year: year, status: "closed", is_control: false }];
    h.entries = [{ entry_id: "e1", piece_number: "AC-2041-000001", entry_date: `${year}-02-10`, entry_status: "posted", source: "ap_invoice", account_code: "601", description: "Facture F1", amount: 300000 }];
    show(<BudgetTransactions />, "/budget/transactions?tab=availability");
    expect(screen.getByTestId("budget-closed-notice").textContent).toBe("Budget clôturé : situation en lecture seule");
    expect(screen.queryByTestId("budget-line-entries")).toBeNull();
    const open = screen.getByTestId("budget-line-entries-open");
    expect(open.textContent).toMatch(/300\s000/);
    fireEvent.click(open);
    expect(within(screen.getByTestId("budget-line-entries")).getAllByTestId("budget-line-entry")).toHaveLength(1);
  });

  it("pièce liée au grand livre, origine du catalogue commun ou code brut, écriture en attente signalée", () => {
    h.entries = [
      { entry_id: "e1", piece_number: "AC-2041-000001", entry_date: `${year}-02-10`, entry_status: "posted", source: "ap_invoice", account_code: "601", description: "Facture F1", amount: 120000 },
      { entry_id: "e2", piece_number: "OD-2041-000002", entry_date: `${year}-02-11`, entry_status: "pending", source: "origine_inconnue", account_code: "6011", description: "Attente", amount: 30000 },
    ];
    show(<BudgetLineEntriesDialog lineId="l1" label="601 Achats" onClose={() => {}} />);
    const dialog = screen.getByTestId("budget-line-entries");
    const rows = within(dialog).getAllByTestId("budget-line-entry");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByRole("link", { name: "AC-2041-000001" }).getAttribute("href")).toBe("/journal/transactions?entry=e1");
    expect(rows[0].textContent).not.toContain("ap_invoice");
    expect(rows[0].textContent).not.toContain("en attente");
    expect(rows[1].textContent).toContain("origine_inconnue");
    expect(rows[1].textContent).toContain("en attente");
    expect(dialog.textContent).toMatch(/Total \(2 écriture\(s\)\)150\s000/);
  });
});

describe("Budget — Contrôle", () => {
  it("factures fournisseurs et notes de frais dans les pièces en dépassement, sans bouton d'autorisation", () => {
    h.status = [line];
    h.docs = [
      { docType: "AP", id: "a1", number: "FF-12", date: `${year}-05-02`, amount: 700000, status: "draft", warning: "Budget dépassé sur 601", overrideReason: null, overrideAt: null },
      { docType: "NDF", id: "n1", number: "NDF-2041-0003", date: `${year}-05-03`, amount: 45000, status: "submitted", warning: "Budget dépassé sur 625", overrideReason: "Mission urgente", overrideAt: `${year}-05-04T10:00:00Z` },
    ];
    show(<BudgetControl />);
    const rows = screen.getAllByTestId("budget-alert-document");
    expect(rows.map((r) => r.getAttribute("data-doc-type"))).toEqual(["AP", "NDF"]);
    expect(rows[0].textContent).toContain("Facture fournisseur");
    expect(rows[1].textContent).toContain("Note de frais");
    expect(rows[1].textContent).toContain("Mission urgente");
    expect(within(screen.getByTestId("budget-alert-documents")).queryByRole("button")).toBeNull();
    expect(screen.queryByText("Autoriser le dépassement")).toBeNull();
  });
});

describe("Budget — Paramètres", () => {
  it("contrôle des notes de frais : case enregistrée avec les autres paramètres", () => {
    show(<BudgetSettings />);
    const box = document.getElementById("budget-control-expense-reports") as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByLabelText("Contrôler les notes de frais à la soumission")).toBe(box);
    expect(screen.getByText(/La paie et les amortissements restent constatés au réalisé, sans contrôle/)).toBeTruthy();
    fireEvent.click(box);
    fireEvent.click(within(screen.getByTestId("budget-control-settings")).getByRole("button", { name: "Enregistrer" }));
    expect(h.saveSettings).toHaveBeenCalledTimes(1);
    expect(h.saveSettings.mock.calls[0][0]).toMatchObject({ control_expense_reports: true, control_mode: "block" });
  });

  it("exercices : le budget suit l'exercice du calendrier fiscal", () => {
    show(<BudgetSettings />, "/budget/settings?tab=periods");
    expect(screen.getByTestId("budget-fiscal-years").textContent).toContain("Un budget porte sur un exercice du calendrier fiscal");
    expect(screen.getByTestId("budget-fiscal-years").textContent).toContain("l'année civile si l'exercice n'y est pas défini");
  });
});

describe("Dérogation budgétaire d'une facture fournisseur ou d'une note de frais", () => {
  const doc = { id: "d1", budget_warning: "Budget dépassé sur 601", budget_override_reason: null };

  it("brouillon : avertissement et autorisation motivée par le titulaire du droit", async () => {
    h.prompt.mockResolvedValue("  Accord de la direction  ");
    show(<BudgetOverrideAction docType="AP" doc={doc} editable />);
    expect(screen.getByTestId("budget-warning").textContent).toBe("Budget dépassé");
    fireEvent.click(screen.getByRole("button", { name: "Autoriser le dépassement" }));
    await vi.waitFor(() => expect(h.override).toHaveBeenCalledWith({ docType: "AP", id: "d1", reason: "Accord de la direction" }));
  });

  it("sans motif, rien n'est envoyé ; sans avertissement, le bouton reste proposé (le contrôle a lieu à la soumission)", async () => {
    h.prompt.mockResolvedValue("   ");
    show(<BudgetOverrideAction docType="NDF" doc={{ id: "d2" }} editable />);
    expect(screen.queryByTestId("budget-warning")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Autoriser le dépassement" }));
    await vi.waitFor(() => expect(h.prompt).toHaveBeenCalled());
    expect(h.override).not.toHaveBeenCalled();
  });

  it("pas de bouton : pièce soumise, droit absent, dérogation déjà accordée ou contrôle non bloquant", () => {
    const first = show(<BudgetOverrideAction docType="AP" doc={doc} editable={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByTestId("budget-warning")).toBeTruthy();
    first.unmount();
    h.permissions = [];
    const second = show(<BudgetOverrideAction docType="AP" doc={doc} editable />);
    expect(screen.queryByRole("button")).toBeNull();
    second.unmount();
    h.permissions = ["budget.override"];
    const third = show(<BudgetOverrideAction docType="NDF" doc={{ ...doc, budget_override_reason: "Accord" }} editable />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByTestId("budget-warning").textContent).toBe("Budget dépassé (autorisé)");
    third.unmount();
    h.settings = { ...h.settings, control_mode: "warn" };
    show(<BudgetOverrideAction docType="AP" doc={doc} editable />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
