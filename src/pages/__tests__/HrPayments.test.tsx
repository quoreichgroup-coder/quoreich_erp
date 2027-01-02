import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), batches: [] as unknown[], advances: [] as unknown[], proposal: [] as unknown[], userId: "u1", permissions: ["hr.payroll_payment"] as string[] }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [{ id: "p1", code: "vir", label: "Gabarit banque", bank_name: "Banque", active: true,
      separator: ";", encoding: "UTF-8", date_format: "DD/MM/YYYY", decimal_separator: ",", amount_decimals: 0, header_row: true,
      columns: [{ header: "RIB", field: "bank_account" }, { header: "Montant", field: "amount" }] }], error: null }) }) }) }),
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: mocks.userId } }) }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant-1" }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-hr-data", () => ({
  useEmployees: () => ({ data: [{ id: "emp1", matricule: "M1", first_name: "Awa", last_name: "Test", status: "active" }] }),
  useHrPayrollSettings: () => ({ data: { currency_code: "XOF" } }),
  usePayrollRuns: () => ({ data: [{ id: "run1", period: "2041-01", status: "posted", net_total: 135000, payroll_currency_code: "XOF" },
    { id: "runDraft", period: "2041-02", status: "draft", net_total: 0, payroll_currency_code: "XOF" }] }),
}));
vi.mock("@/hooks/use-treasury-accounts", () => ({
  useTreasuryAccountChoices: () => ({ data: [{ id: "b1", name: "Banque paie", currency: "XOF", account_type: "bank", is_active: true },
    { id: "c1", name: "Caisse siège", currency: "XOF", account_type: "cash", is_active: true }] }),
}));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/TransactionTabsBar", () => ({ TransactionTabsBar: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import HrPayments from "@/pages/HrPayments";
import { usePayrollSalaryAdvances, useProposePayrollSalaryAdvanceRecovery, encodePaymentFile } from "@/hooks/use-hr-payments";

const sent = {
  id: "lot1", batch_number: "VIR-2041-01-01", run_id: "run1", period: "2041-01", bank_account_id: "b1", bank_account_name: "Banque paie",
  profile_id: "p1", profile_label: "Gabarit banque", payment_date: "2041-01-31", currency: "XOF", status: "sent", total_amount: 135000, line_count: 2,
  reference: null, created_by: "u1", approved_by: "u2", sent_at: "2041-01-31", file_name: "VIR.csv", file_sha256: "abcdef0123456789", cancelled_reason: null,
  lines: [
    { id: "l1", line_number: 1, employee_id: "e1", matricule: "M1", beneficiary_name: "Ouédraogo Awa", amount: 90000, status: "pending", bank_account: "BF001", rejection_reason: null, result_date: null },
    { id: "l2", line_number: 2, employee_id: "e2", matricule: "M2", beneficiary_name: "Kaboré Issa", amount: 45000, status: "pending", bank_account: "BF002", rejection_reason: null, result_date: null },
  ],
};

afterEach(cleanup);
beforeEach(() => {
  mocks.batches = [sent];
  mocks.advances = [];
  mocks.proposal = [];
  mocks.userId = "u1";
  mocks.permissions = ["hr.payroll_payment"];
  mocks.rpc.mockReset().mockImplementation(async (name: string) => ({ data: name === "list_payroll_payment_batches" ? mocks.batches
    : name === "payroll_payment_proposal" ? mocks.proposal : name === "payroll_salary_advance_list" ? mocks.advances : name === "get_hr_payroll_settings" ? { currency_code: "XOF" } : "id", error: null }));
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><HrPayments /></MemoryRouter></QueryClientProvider>);
}

describe("encodePaymentFile", () => {
  it("writes UTF-8, Latin-1 and Windows-1252, and refuses a character the bank encoding cannot hold", () => {
    expect(Array.from(encodePaymentFile("é", "UTF-8"))).toEqual([0xc3, 0xa9]);
    expect(Array.from(encodePaymentFile("é", "ISO-8859-1"))).toEqual([0xe9]);
    expect(Array.from(encodePaymentFile("€", "WINDOWS-1252"))).toEqual([0x80]);
    expect(() => encodePaymentFile("€", "ISO-8859-1")).toThrow(/impossible à écrire/);
  });
});

describe("HrPayments", () => {
  it("creates a salary advance request through its own register", async () => {
    mocks.permissions = ["hr.payroll_payment", "hr.view_sensitive"];
    renderPage();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Avances sur salaire" }), { button: 0, ctrlKey: false });
    fireEvent.change(await screen.findByLabelText("Salarie"), { target: { value: "emp1" } });
    fireEvent.change(screen.getByLabelText("Montant demande"), { target: { value: "25000" } });
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Besoin ponctuel" } });
    fireEvent.click(screen.getByRole("button", { name: "Creer la demande" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("request_payroll_salary_advance", {
      _employee: "emp1", _amount: 25000, _purpose: "Besoin ponctuel",
    }));
  });

  it("prepares a batch from a posted cycle with the chosen bank account and file format", async () => {
    renderPage();
    await screen.findByText("VIR-2041-01-01");
    fireEvent.change(screen.getByLabelText("Cycle comptabilisé"), { target: { value: "run1" } });
    fireEvent.change(screen.getByLabelText("Compte de trésorerie payeur"), { target: { value: "b1" } });
    await waitFor(() => expect(screen.getByLabelText("Format de fichier").querySelectorAll("option").length).toBeGreaterThan(1));
    fireEvent.change(screen.getByLabelText("Format de fichier"), { target: { value: "p1" } });
    fireEvent.click(screen.getByRole("button", { name: "Préparer le lot" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("create_payroll_payment_batch", expect.objectContaining({
      _run_id: "run1", _bank_account_id: "b1", _profile_id: "p1", _reference: null })));
  });

  it("prepares a cheque batch from a bank account without file format, and a cash batch without asking for one", async () => {
    renderPage();
    await screen.findByText("VIR-2041-01-01");
    fireEvent.change(screen.getByLabelText("Cycle comptabilisé"), { target: { value: "run1" } });
    fireEvent.change(screen.getByLabelText("Compte de trésorerie payeur"), { target: { value: "b1" } });
    expect(screen.getByText(/Lot « Chèque »/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Préparer le lot" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("create_payroll_payment_batch", expect.objectContaining({ _bank_account_id: "b1", _profile_id: null })));
    fireEvent.change(screen.getByLabelText("Compte de trésorerie payeur"), { target: { value: "c1" } });
    expect(screen.queryByLabelText("Format de fichier")).toBeNull();
    expect(screen.getByText(/Lot « Espèces »/)).toBeInTheDocument();
  });

  it("proposes to recover an overpayment, lets the preparer reduce it and refuses more than the proposal", async () => {
    mocks.permissions = ["hr.payroll_payment", "hr.view_sensitive"];
    mocks.proposal = [{ employee_id: "e1", matricule: "M1", employee_name: "Ouédraogo Awa", payment_method: "cheque", net: "90000", overpaid: "60000", proposed: "60000" },
      { employee_id: "e2", matricule: "M2", employee_name: "Kaboré Issa", payment_method: "cash", net: "45000", overpaid: "5000", proposed: "5000" }];
    renderPage();
    fireEvent.change(await screen.findByLabelText("Cycle comptabilisé"), { target: { value: "run1" } });
    fireEvent.change(screen.getByLabelText("Compte de trésorerie payeur"), { target: { value: "b1" } });
    const field = await screen.findByLabelText("Reprise M1");
    expect(field).toHaveValue(60000);
    expect(screen.queryByLabelText("Reprise M2")).toBeNull();
    fireEvent.change(field, { target: { value: "60001" } });
    expect(screen.getByRole("button", { name: "Préparer le lot" })).toBeDisabled();
    fireEvent.change(field, { target: { value: "40000" } });
    fireEvent.click(screen.getByRole("button", { name: "Préparer le lot" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("create_payroll_payment_batch", expect.objectContaining({
      _recoveries: [{ employee_id: "e1", amount: 40000 }] })));
  });

  it("settles an approved cash batch without any bank file", async () => {
    mocks.batches = [{ ...sent, id: "lot2", batch_number: "ESP-2041-01-01", status: "approved", payment_method: "cash", profile_id: null,
      profile_label: null, file_name: null, file_sha256: null, lines: [{ ...sent.lines[0], bank_account: "Espèces" }] }];
    renderPage();
    await screen.findByText("ESP-2041-01-01");
    expect(screen.queryByRole("button", { name: /fichier/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Retour ligne 1"), { target: { value: "paid" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer les règlements" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("record_payroll_payment_results", expect.objectContaining({
      _batch_id: "lot2", _results: [{ line_id: "l1", status: "paid", reason: undefined }] })));
  });

  it("records bank returns: paid line, rejected line with its mandatory reason", async () => {
    renderPage();
    await screen.findByText("VIR-2041-01-01");
    fireEvent.change(screen.getByLabelText("Retour ligne 1"), { target: { value: "paid" } });
    fireEvent.change(screen.getByLabelText("Retour ligne 2"), { target: { value: "rejected" } });
    expect(screen.getByRole("button", { name: "Enregistrer les retours" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motif du rejet ligne 2"), { target: { value: "RIB invalide" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer les retours" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("record_payroll_payment_results", expect.objectContaining({
      _batch_id: "lot1",
      _results: [{ line_id: "l1", status: "paid", reason: undefined }, { line_id: "l2", status: "rejected", reason: "RIB invalide" }],
    })));
  });
});

describe("salary advance lifecycle actions", () => {
  const advance = { id:"adv1", request_number:"AVP-2041-0001", employee_id:"emp1", matricule:"M1",
    first_name:"Awa", last_name:"Test", purpose:"Besoin ponctuel", amount:100000, remaining_amount:60000, recovered_amount:40000,
    requested_by:"requester", requested_at:"2041-01-01", journal_entry_id:"entry1" };
  async function open(status:string,permissions:string[]) {
    mocks.permissions=permissions;
    mocks.advances=[{...advance,status}];
    renderPage();
    fireEvent.mouseDown(screen.getByRole("tab",{name:"Avances sur salaire"}),{button:0,ctrlKey:false});
    await screen.findByText(/AVP-2041-0001/);
  }
  it("offers approval for pending requests, without payment or recovery",async()=>{
    await open("pending",["hr.view_sensitive","hr.payroll_payment_approve"]);
    expect(screen.queryByRole("button",{name:"Payer"})).toBeNull();
    expect(screen.queryByRole("button",{name:"Proposer la retenue"})).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Approuver"}));
    await waitFor(()=>expect(mocks.rpc).toHaveBeenCalledWith("decide_payroll_salary_advance",{_advance:"adv1",_approve:true,_reason:null}));
  });
  it("requires an explicit treasury account before paying an approved request",async()=>{
    await open("approved",["hr.view_sensitive","hr.payroll_payment"]);
    expect(screen.getByRole("button",{name:"Payer"})).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Compte de tresorerie"),{target:{value:"c1"}});
    fireEvent.change(screen.getByLabelText("Date de paiement"),{target:{value:"2041-01-31"}});
    fireEvent.click(screen.getByRole("button",{name:"Payer"}));
    await waitFor(()=>expect(mocks.rpc).toHaveBeenCalledWith("payroll_salary_advance_pay",{
      _advance:"adv1",_date:"2041-01-31",_method:"cash",_treasury_account:"c1",_reference:null}));
  });
  it("proposes a bounded recovery only in a draft run, preserving the advance reference",async()=>{
    await open("paid",["hr.view_sensitive","hr.create_payroll_run"]);
    const run=screen.getByLabelText("Cycle brouillon");
    expect(run.querySelector('option[value="run1"]')).toBeNull();
    fireEvent.change(run,{target:{value:"runDraft"}});
    fireEvent.change(screen.getByLabelText("Retenue proposee"),{target:{value:"60001"}});
    expect(screen.getByRole("button",{name:"Proposer la retenue"})).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Retenue proposee"),{target:{value:"40000"}});
    fireEvent.click(screen.getByRole("button",{name:"Proposer la retenue"}));
    await waitFor(()=>expect(mocks.rpc).toHaveBeenCalledWith("propose_payroll_salary_advance_recovery",{
      _advance:"adv1",_run:"runDraft",_amount:40000,_reason:"Récupération AVP-2041-0001"}));
  });
  it("reverses a paid advance with a reason, only before any recovery",async()=>{
    mocks.permissions=["hr.view_sensitive","hr.payroll_payment_approve"];
    mocks.advances=[{...advance,status:"paid",recovered_amount:0,remaining_amount:advance.amount}];
    renderPage();
    fireEvent.mouseDown(screen.getByRole("tab",{name:"Avances sur salaire"}),{button:0,ctrlKey:false});
    fireEvent.click(await screen.findByRole("button",{name:"Annuler le paiement"}));
    // Le motif se saisit dans la page : aucune boîte du navigateur.
    const reason=screen.getByLabelText(/Motif de l'annulation du paiement/);
    expect(screen.getByRole("button",{name:"Confirmer"})).toBeDisabled();
    fireEvent.change(reason,{target:{value:"Paiement en double"}});
    fireEvent.click(screen.getByRole("button",{name:"Confirmer"}));
    await waitFor(()=>expect(mocks.rpc).toHaveBeenCalledWith("reverse_payroll_salary_advance",
      expect.objectContaining({_advance:"adv1",_reason:"Paiement en double"})));
  });
  it("hides the reversal once a payroll deduction targets the advance",async()=>{
    mocks.permissions=["hr.view_sensitive","hr.payroll_payment_approve"];
    mocks.advances=[{...advance,status:"paid",recovered_amount:0,remaining_amount:advance.amount-1000}];
    renderPage();
    fireEvent.mouseDown(screen.getByRole("tab",{name:"Avances sur salaire"}),{button:0,ctrlKey:false});
    await screen.findByText(/AVP-2041-0001/);
    expect(screen.queryByRole("button",{name:"Annuler le paiement"})).toBeNull();
  });
  it("keeps a sensitive reader in consultation, including cancellation",async()=>{
    await open("approved",["hr.view_sensitive"]);
    for(const name of ["Annuler","Payer","Approuver","Proposer la retenue"])
      expect(screen.queryByRole("button",{name})).toBeNull();
  });
});

describe("salary advance cache boundaries",()=>{
  it("never reuses another user salary advance cache in the same company",async()=>{
    mocks.permissions=["hr.view_sensitive"];
    const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
    const wrapper=({children}:{children:React.ReactNode})=><QueryClientProvider client={client}>{children}</QueryClientProvider>;
    mocks.advances=[{id:"visible-to-u1"}];
    const first=renderHook(()=>usePayrollSalaryAdvances(),{wrapper});
    await waitFor(()=>expect(first.result.current.data).toEqual([{id:"visible-to-u1"}]));
    first.unmount();
    mocks.userId="u2";mocks.advances=[];
    const second=renderHook(()=>usePayrollSalaryAdvances(),{wrapper});
    await waitFor(()=>expect(second.result.current.data).toEqual([]));
    expect(mocks.rpc.mock.calls.filter(([name])=>name==="payroll_salary_advance_list")).toHaveLength(2);
  });
  it("refreshes the run variables after a recovery has been proposed",async()=>{
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    const key=["hr-payroll-variables","tenant-1","supabase","u1","runDraft"];
    client.setQueryData(key,[]);
    const wrapper=({children}:{children:React.ReactNode})=><QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const hook=renderHook(()=>useProposePayrollSalaryAdvanceRecovery(),{wrapper});
    await act(async()=>{await hook.result.current.mutateAsync({advance_id:"adv1",run_id:"runDraft",amount:40000,reason:"test"});});
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });
});
