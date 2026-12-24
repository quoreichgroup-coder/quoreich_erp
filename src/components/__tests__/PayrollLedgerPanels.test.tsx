import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@/i18n";

const state = vi.hoisted(() => ({
  permissions: ["hr.payroll_settings"] as string[],
  control: "warning" as string,
  save: vi.fn(),
  rows: [] as Array<Record<string, unknown>>,
  dues: [] as Array<Record<string, unknown>>,
  payments: [] as Array<Record<string, unknown>>,
  record: vi.fn(),
  cancel: vi.fn(),
  settingsData: true,
  issues: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: state.permissions, roles: [] } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-payroll-ledger", () => ({
  PAYROLL_CLOSE_CONTROLS: ["off", "info", "warning", "block"],
  DEFAULT_PAYROLL_LEDGER_SETTINGS: { close_control: "warning", entry_date_mode: "period_end", payment_cancel_second_person: true, reserve_gl_accounts: false },
  usePayrollLedgerSettings: () => state.settingsData
    ? { data: { close_control: state.control, entry_date_mode: "period_end", payment_cancel_second_person: true, reserve_gl_accounts: false }, isPending: false, isError: false }
    : { data: undefined, isPending: false, isError: true },
  usePayrollDeclarationDues: () => ({ data: state.dues, isPending: false, isError: false }),
  usePayrollDeclarationPayments: () => ({ data: state.payments, isPending: false, isError: false }),
  useRecordPayrollDeclarationPayment: () => ({ mutate: state.record, isPending: false }),
  useCancelPayrollDeclarationPayment: () => ({ mutate: state.cancel, isPending: false }),
  useSavePayrollLedgerSettings: () => ({ mutate: state.save, isPending: false }),
  usePayrollLedgerReconciliation: () => ({ data: state.rows, isPending: false, isError: false }),
  usePayrollCloseIssues: () => ({ data: state.issues, isPending: false, isError: false }),
}));

vi.mock("@/components/TreasuryAccountSelect", () => ({
  TreasuryAccountSelect: ({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) => (
    <select id={id} aria-label="Compte de trésorerie" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option><option value="banque-1">Banque 1</option>
    </select>),
}));

import { MemoryRouter } from "react-router-dom";
import { PayrollCloseIssues, PayrollDeclarationSettlement, PayrollLedgerReconciliation, PayrollLedgerSettingsCard } from "@/components/PayrollLedgerPanels";
import { refreshLedger, LEDGER_QUERY_KEYS, TREASURY_QUERY_KEYS } from "@/lib/ledger-refresh";

const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

describe("Paie et grand livre", () => {
  beforeEach(() => {
    state.permissions = ["hr.payroll_settings"]; state.control = "warning"; state.save.mockReset(); state.rows = [];
    state.dues = []; state.payments = []; state.record.mockReset(); state.cancel.mockReset(); state.settingsData = true; state.issues = [];
  });

  it("liste ce qui manque avant la clôture, tel que la base le dit, et rien quand tout est en ordre", () => {
    state.issues = [
      { code: "UNPOSTED_RUN", issues: 1, detail: "1 cycle(s) de paie de 2045-03 non comptabilisé(s)", control: "block" },
      { code: "NO_RUN", issues: 0, detail: null, control: "block" },
      { code: "UNPAID_NET", issues: 2, detail: "150000 de net à payer non encore réglé sur 2 cycle(s)", control: "block" },
    ];
    const change = vi.fn();
    const { unmount } = wrap(<PayrollCloseIssues period="2045-03" periods={["2045-03", "2045-02"]} onPeriodChange={change} />);
    expect(screen.getByTestId("payroll-close-issue-UNPOSTED_RUN").textContent).toContain("non comptabilisé(s)");
    expect(screen.getByTestId("payroll-close-issue-UNPAID_NET").textContent).toContain("Net restant à payer");
    expect(screen.queryByTestId("payroll-close-issue-NO_RUN")).toBeNull();
    expect(screen.getByText(/Blocage de la clôture/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Période"), { target: { value: "2045-02" } });
    expect(change).toHaveBeenCalledWith("2045-02");
    unmount();
    state.issues = [{ code: "UNPOSTED_RUN", issues: 0, detail: null, control: "warning" }];
    wrap(<PayrollCloseIssues period="2045-02" periods={["2045-02"]} onPeriodChange={change} />);
    expect(screen.getByText("Rien ne manque à la paie de 2045-02.")).toBeTruthy();
  });

  it("verrouille la carte tant que les paramètres ne sont pas lus : pas d'enregistrement de valeurs par défaut", () => {
    state.settingsData = false;
    wrap(<PayrollLedgerSettingsCard />);
    const select = screen.getByLabelText("Contrôle de la paie à la clôture") as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    fireEvent.change(select, { target: { value: "off" } });
    expect(state.save).not.toHaveBeenCalled();
  });

  it("règle une déclaration dans la limite du reste dû, et annule un règlement avec un motif", () => {
    state.dues = [{ kind: "social", account_code: "431", due: 10000, paid: 4000, remaining: 6000 }, { kind: "tax", account_code: "447", due: 0, paid: 0, remaining: 0 }];
    state.payments = [{ id: "p1", payment_number: "RGD-2045-03-001", period: "2045-03", kind: "social", amount: 4000, payment_date: "2045-04-10",
      bank_account_id: "banque-1", bank_account_name: "Banque 1", reference: null, status: "paid", journal_entry_id: "e1", cancelled_at: null, cancel_reason: null, cancel_entry_id: null }];
    const { unmount } = wrap(<MemoryRouter><PayrollDeclarationSettlement period="2045-03" canPay /></MemoryRouter>);
    const pay = screen.getByTestId("declaration-pay") as HTMLButtonElement;
    expect(pay.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Compte de trésorerie"), { target: { value: "banque-1" } });
    fireEvent.change(screen.getByLabelText("Montant"), { target: { value: "7000" } });
    expect(pay.disabled).toBe(true);
    expect(screen.getByText(/dépasse ce qui reste dû/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Montant"), { target: { value: "6000" } });
    expect(pay.disabled).toBe(false);
    fireEvent.click(pay);
    expect(state.record).toHaveBeenCalledWith(expect.objectContaining({ period: "2045-03", kind: "social", amount: 6000, bankAccountId: "banque-1" }), expect.anything());
    expect(screen.getByRole("link", { name: "RGD-2045-03-001" }).getAttribute("href")).toBe("/journal/transactions?entry=e1");
    fireEvent.click(screen.getByText("Annuler le règlement"));
    const confirm = screen.getByText("Confirmer l'annulation") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Motif d'annulation du règlement/), { target: { value: "Mauvais compte" } });
    fireEvent.click(confirm);
    expect(state.cancel).toHaveBeenCalledWith(expect.objectContaining({ paymentId: "p1", reason: "Mauvais compte" }), expect.anything());
    unmount();
    wrap(<MemoryRouter><PayrollDeclarationSettlement period="2045-03" canPay={false} /></MemoryRouter>);
    expect(screen.queryByTestId("declaration-pay")).toBeNull();
    expect(screen.queryByText("Annuler le règlement")).toBeNull();
  });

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
