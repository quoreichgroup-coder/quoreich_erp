import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@/i18n";

const state = vi.hoisted(() => ({
  permissions: ["hr.payroll_settings"] as string[],
  control: "warning" as string,
  save: vi.fn(),
  rows: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: state.permissions, roles: [] } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-payroll-ledger", () => ({
  PAYROLL_CLOSE_CONTROLS: ["off", "info", "warning", "block"],
  DEFAULT_PAYROLL_LEDGER_SETTINGS: { close_control: "warning", entry_date_mode: "period_end", payment_cancel_second_person: true, reserve_gl_accounts: false },
  usePayrollLedgerSettings: () => ({ data: { close_control: state.control, entry_date_mode: "period_end", payment_cancel_second_person: true, reserve_gl_accounts: false }, isPending: false, isError: false }),
  useSavePayrollLedgerSettings: () => ({ mutate: state.save, isPending: false }),
  usePayrollLedgerReconciliation: () => ({ data: state.rows, isPending: false, isError: false }),
}));

import { PayrollLedgerReconciliation, PayrollLedgerSettingsCard } from "@/components/PayrollLedgerPanels";
import { refreshLedger, LEDGER_QUERY_KEYS, TREASURY_QUERY_KEYS } from "@/lib/ledger-refresh";

const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

describe("Paie et grand livre", () => {
  beforeEach(() => { state.permissions = ["hr.payroll_settings"]; state.control = "warning"; state.save.mockReset(); state.rows = []; });

  it("règle le contrôle de clôture avec le droit, et le fige sans le droit", () => {
    const { unmount } = wrap(<PayrollLedgerSettingsCard />);
    const select = screen.getByLabelText("Contrôle de la paie à la clôture") as HTMLSelectElement;
    expect(select.value).toBe("warning");
    fireEvent.change(select, { target: { value: "block" } });
    expect(state.save).toHaveBeenCalledWith({ close_control: "block" }, expect.anything());
    fireEvent.change(screen.getByLabelText("Date de l'écriture d'un cycle"), { target: { value: "pay_date" } });
    expect(state.save).toHaveBeenLastCalledWith({ entry_date_mode: "pay_date" }, expect.anything());
    fireEvent.click(screen.getByLabelText(/Réserver les comptes de paie/));
    expect(state.save).toHaveBeenLastCalledWith({ reserve_gl_accounts: true }, expect.anything());
    unmount();
    state.permissions = [];
    wrap(<PayrollLedgerSettingsCard />);
    expect((screen.getByLabelText("Contrôle de la paie à la clôture") as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText(/Droit requis/)).toBeTruthy();
  });

  it("montre chaque compte de paie avec son état : concordant, écart, information", () => {
    state.rows = [
      { area: "PAY_NET", label: "Net à payer", subledger: 108000, ledger: 108000, difference: 0, status: "pass", detail: "Concordent." },
      { area: "PAY_ADVANCES", label: "Avances", subledger: 50000, ledger: 20000, difference: 30000, status: "info", detail: "Déjà retenues." },
      { area: "PAY_TAX", label: "Impôt", subledger: 10, ledger: 0, difference: 10, status: "warning", detail: "Écart." },
    ];
    wrap(<PayrollLedgerReconciliation />);
    expect(screen.getByTestId("payroll-recon-PAY_NET").textContent).toContain("Concordant");
    expect(screen.getByTestId("payroll-recon-PAY_ADVANCES").textContent).toContain("Pour information");
    expect(screen.getByTestId("payroll-recon-PAY_TAX").textContent).toContain("Écart à expliquer");
  });

  it("sans compte de paie, le dit au lieu d'un tableau vide", () => {
    wrap(<PayrollLedgerReconciliation />);
    expect(screen.getByText("Aucun compte de paie à comparer.")).toBeTruthy();
  });

  it("une opération de paie rafraîchit le grand livre, et la trésorerie quand elle crée un mouvement", async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, "invalidateQueries");
    await refreshLedger(qc, ["hr-payroll-runs"]);
    const keys = spy.mock.calls.map((call) => (call[0] as { queryKey: string[] }).queryKey[0]);
    expect(keys).toEqual(["hr-payroll-runs", ...LEDGER_QUERY_KEYS]);
    spy.mockClear();
    await refreshLedger(qc, [], true);
    expect(spy.mock.calls.map((call) => (call[0] as { queryKey: string[] }).queryKey[0])).toEqual([...LEDGER_QUERY_KEYS, ...TREASURY_QUERY_KEYS]);
  });
});
