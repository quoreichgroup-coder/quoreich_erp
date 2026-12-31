import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

/*
 * Projets (V472, V473) : porté à l'actif, grand livre (lien vers l'écriture, autre compte, origines du catalogue
 * commun, période), budgets par section, clôture avec pièces en cours, réglages enregistrés.
 */
const h = vi.hoisted(() => ({
  settings: { project_axis_id: "ax1", include_requisitions_in_commitments: false, enforce_planned_dates: false, open_statuses: ["active"], close_control: "block" } as any,
  projects: [] as any[], ledger: [] as any[], openDocs: [] as any[], sectionBudgets: [] as any[],
  setStatus: vi.fn(), saveSettings: vi.fn(), ledgerArgs: [] as any[], openDocsEnabled: [] as boolean[],
}));

vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/components/ProjectRolesPanel", () => ({ ProjectRolesPanel: () => null }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => null }));
vi.mock("@/components/ExportButtons", () => ({ ExportButtons: () => null }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["projects.manage", "projects.close", "projects.budget", "projects.settings", "projects.export"] } }) }));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => ({ data: [] }) }));
vi.mock("@/hooks/use-analytics-setup", () => ({ useAnalyticsSetup: () => ({ data: { axes: [{ id: "ax1", code: "PRJ", name: "Projets", active: true }] } }) }));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ data: h.projects, isLoading: false }),
  useProjectSettings: () => ({ data: h.settings, isPending: false, isLoading: false }),
  useSaveProjectSettings: () => ({ mutate: h.saveSettings, isPending: false }),
  useSetProjectStatus: () => ({ mutate: h.setStatus, isPending: false }),
  useProjectBudget: () => ({ data: [] }),
  useSaveProjectBudgetLine: () => ({ mutate: vi.fn(), isPending: false }),
  useProjectLedger: (...args: any[]) => { h.ledgerArgs.push(args); return { data: h.ledger, isLoading: false, error: null }; },
  useProjectOpenDocuments: (_id: string, enabled: boolean) => { h.openDocsEnabled.push(enabled); return { data: enabled ? h.openDocs : undefined, isPending: false, error: null }; },
  useProjectSectionBudgets: () => ({ data: h.sectionBudgets }),
}));

import ProjectTransactions from "@/pages/ProjectTransactions";
import ProjectSettings from "@/pages/ProjectSettings";

const project = { id: "p1", project_code: "P1", name: "Chantier", status: "active", customer: null, start_date: null, end_date: null, completion_pct: null, status_reason: null,
  budget_costs: 500000, budget_revenue: 0, actual_costs: 120000, actual_revenue: 0, committed: 80000, capitalized: 0 };
const show = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => {
  h.projects = [{ ...project }]; h.ledger = []; h.openDocs = []; h.sectionBudgets = []; h.ledgerArgs = []; h.openDocsEnabled = [];
  h.settings = { ...h.settings, close_control: "block", open_statuses: ["active"] };
  h.setStatus.mockReset(); h.saveSettings.mockReset();
});

describe("Projets — Transactions", () => {
  it("porté à l'actif : carte absente à zéro, présente sinon ; budgets par section seulement s'il y en a", () => {
    const first = show(<ProjectTransactions />);
    expect(screen.queryByTestId("project-capitalized")).toBeNull();
    expect(screen.queryByTestId("project-section-budgets")).toBeNull();
    first.unmount();
    h.projects = [{ ...project, capitalized: 250000 }];
    h.sectionBudgets = [{ budget_id: "b1", budget_name: "Budget 2041", fiscal_year: "2041", is_control: true, planned: 900000 }];
    show(<ProjectTransactions />);
    expect(screen.getByTestId("project-capitalized").textContent).toMatch(/Porté à l'actif250\s000/);
    const block = screen.getByTestId("project-section-budgets");
    expect(within(block).getByRole("link", { name: "Budget 2041" }).getAttribute("href")).toBe("/budget/transactions?budget=b1");
    expect(block.textContent).toContain("contrôle");
    expect(block.textContent).toContain("enveloppe indicative");
  });

  it("grand livre : lien vers l'écriture, origine du catalogue commun ou code brut, autre compte, période transmise", () => {
    h.ledger = [
      { entry_id: "e1", piece_number: "OD-2041-000001", entry_date: "2041-03-05", journal_code: "OD", source: "expense_payment", account_code: "231", account_name: "En-cours", account_type: "asset", description: "Travaux", debit: 750, credit: 0 },
      { entry_id: "e2", piece_number: "AC-2041-000002", entry_date: "2041-03-06", journal_code: "AC", source: "origine_inconnue", account_code: "601", account_name: "Achats", account_type: "expense", description: "Achat", debit: 100, credit: 0 },
    ];
    show(<ProjectTransactions />);
    const rows = screen.getAllByTestId("project-ledger-row");
    expect(within(rows[0]).getByRole("link", { name: "OD-2041-000001" }).getAttribute("href")).toBe("/journal/transactions?entry=e1");
    expect(rows[0].textContent).toContain("Paiement de note de frais");
    expect(rows[0].textContent).toContain("05/03/2041");
    const cells = within(rows[0]).getAllByRole("cell");
    expect(cells.map((c) => c.textContent).slice(5)).toEqual(["Charge", "Produit", "Autre compte750"]);
    expect(rows[1].textContent).toContain("origine_inconnue");
    expect(within(rows[1]).getAllByRole("cell").map((c) => c.textContent).slice(5)).toEqual(["Charge100", "Produit", "Autre compte"]);
    fireEvent.change(document.getElementById("pj-ledger-from")!, { target: { value: "2041-03-01" } });
    fireEvent.change(document.getElementById("pj-ledger-to")!, { target: { value: "2041-03-31" } });
    expect(h.ledgerArgs.at(-1)).toEqual(["p1", "2041-03-01", "2041-03-31"]);
  });

  it("clôture : pièces en cours listées ; « bloquer » désactive la confirmation, « avertir » la laisse avec un motif, « ignorer » ne charge rien", () => {
    h.openDocs = [{ kind: "PO", doc_id: "d1", doc_number: "BC-0001", doc_status: "approved", doc_date: "2041-02-01", amount: 1500 }];
    const blocked = show(<ProjectTransactions />);
    fireEvent.click(screen.getByRole("button", { name: "Clôturer" }));
    const dialog = screen.getByTestId("project-close-dialog");
    const line = within(dialog).getByTestId("project-open-document");
    expect(line.textContent).toContain("Commande d'achat");
    expect(line.textContent).toContain("BC-0001");
    expect(line.textContent).toContain("Approuvée");
    fireEvent.change(document.getElementById("pj-close-reason")!, { target: { value: "Fin du chantier" } });
    expect((screen.getByTestId("project-close-confirm") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("project-close-notice").textContent).toContain("bloquée");
    blocked.unmount();

    h.settings = { ...h.settings, close_control: "warn" };
    const warned = show(<ProjectTransactions />);
    fireEvent.click(screen.getByRole("button", { name: "Clôturer" }));
    expect((screen.getByTestId("project-close-confirm") as HTMLButtonElement).disabled).toBe(true); // motif obligatoire
    fireEvent.change(document.getElementById("pj-close-reason")!, { target: { value: " Fin du chantier " } });
    fireEvent.click(screen.getByTestId("project-close-confirm"));
    expect(h.setStatus.mock.calls[0][0]).toEqual({ id: "p1", status: "closed", reason: "Fin du chantier" });
    warned.unmount();

    h.settings = { ...h.settings, close_control: "off" };
    h.openDocsEnabled = [];
    show(<ProjectTransactions />);
    fireEvent.click(screen.getByRole("button", { name: "Clôturer" }));
    expect(screen.queryByTestId("project-open-documents")).toBeNull();
    expect(h.openDocsEnabled.every((e) => e === false)).toBe(true);
  });
});

describe("Projets — Paramètres", () => {
  it("axe figé dès qu'un projet existe ; l'enregistrement envoie les cinq réglages", () => {
    h.settings = { ...h.settings, close_control: "warn" };
    show(<ProjectSettings />);
    const axis = screen.getByLabelText("Axe analytique des projets *") as HTMLSelectElement;
    expect(axis.disabled).toBe(true);
    expect(axis.value).toBe("ax1");
    expect(screen.getByTestId("project-axis-locked")).toBeTruthy();
    fireEvent.click(document.getElementById("project-enforce-dates")!);
    fireEvent.click(document.getElementById("project-open-on-hold")!);
    fireEvent.change(document.getElementById("project-close-control")!, { target: { value: "block" } });
    expect(within(document.getElementById("project-close-control")!).getAllByRole("option").map((o) => o.textContent)).toEqual(["Ignorer", "Avertir", "Bloquer"]);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(h.saveSettings.mock.calls[0][0]).toEqual({ project_axis_id: "ax1", include_requisitions_in_commitments: false, enforce_planned_dates: true,
      open_statuses: ["active", "on_hold"], close_control: "block" });
  });

  it("sans projet, l'axe reste modifiable", () => {
    h.projects = [];
    show(<ProjectSettings />);
    expect((screen.getByLabelText("Axe analytique des projets *") as HTMLSelectElement).disabled).toBe(false);
    expect(screen.queryByTestId("project-axis-locked")).toBeNull();
  });
});
