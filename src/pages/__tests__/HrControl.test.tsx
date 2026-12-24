import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "@/i18n";

/*
 * Contrôle RH (audit 60, constat 20) : l'écran lit la pièce réellement enregistrée au grand livre.
 * Il ne reconstruit plus d'écriture dans le navigateur et n'affiche plus d'« écart DR/CR » estimé.
 */
const state = vi.hoisted(() => ({ runs: [] as Array<Record<string, unknown>>, error: false }));

vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/PayrollLedgerPanels", () => ({
  PayrollLedgerReconciliation: () => <div data-testid="reconciliation" />,
  PayrollCloseIssues: ({ period }: { period: string }) => <div data-testid="close-issues">{period}</div>,
}));
vi.mock("@/hooks/use-hr-data", () => ({
  usePayrollRuns: () => ({ data: state.error ? undefined : state.runs, isLoading: false, isError: state.error, error: state.error ? new Error("panne") : null, refetch: vi.fn() }),
  useMyHrRoles: () => ({ canAuditPayroll: true, canViewSensitive: true }),
}));

import HrControl from "@/pages/HrControl";

const run = (over: Record<string, unknown>) => ({
  id: String(over.period), period: "2045-01", status: "posted", payroll_rules_snapshot: {}, run_kind: "regular", ...over,
});

describe("Contrôle RH : cycles et pièces comptables", () => {
  beforeEach(() => { state.error = false; state.runs = []; });

  it("montre la pièce de chaque cycle et signale un cycle comptabilisé sans pièce comptabilisée", async () => {
    state.runs = [
      run({ period: "2045-04", status: "draft", entry_piece: null, entry_status: null }),
      run({ period: "2045-03", entry_piece: "PA-2045-000003", entry_status: "posted" }),
      run({ period: "2045-02", entry_piece: null, entry_status: null }),
      run({ period: "2045-01", status: "reversed", entry_piece: "PA-2045-000001", entry_status: "reversed", reversal_piece: "OD-2045-000009" }),
    ];
    render(<MemoryRouter><HrControl /></MemoryRouter>);
    const ok = await screen.findByTestId("run-ledger-2045-03");
    expect(ok.textContent).toContain("PA-2045-000003");
    expect(within(ok).getByText("Au grand livre")).toBeTruthy();
    expect(within(screen.getByTestId("run-ledger-2045-02")).getByText("Pièce absente ou non comptabilisée")).toBeTruthy();
    expect(within(screen.getByTestId("run-ledger-2045-04")).getByText("Pas encore comptabilisé")).toBeTruthy();
    const reversed = screen.getByTestId("run-ledger-2045-01");
    expect(reversed.textContent).toContain("contrepassé par OD-2045-000009");
    // Statut en clair, jamais le code brut.
    expect(reversed.textContent).not.toContain("reversed");
    expect(screen.getByRole("alert").textContent).toContain("2045-02");
    // La période la plus récente sert au contrôle de clôture.
    expect(screen.getByTestId("close-issues").textContent).toBe("2045-04");
    expect(screen.queryByText(/DR\/CR/)).toBeNull();
  });

  it("n'affirme rien quand la base ne rend pas encore la pièce", async () => {
    state.runs = [run({ period: "2045-03" })];
    render(<MemoryRouter><HrControl /></MemoryRouter>);
    const row = await screen.findByTestId("run-ledger-2045-03");
    expect(within(row).getByText("À vérifier")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
