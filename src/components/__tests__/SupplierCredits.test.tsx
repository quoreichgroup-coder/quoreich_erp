import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const q = <T,>(data: T) => ({ data, error: null });
const rpc = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ data: "ok", error: null })));
const NOTES = vi.hoisted(() => [
  { id: "n1", credit_note_number: "AVF-2026-0001", supplier_id: "s1", supplier_name: "Transports Sahel", credit_date: "2026-03-10", total: 47200, amount_allocated: 10000, amount_refunded: 7200 },
  { id: "n2", credit_note_number: "AVF-2026-0002", supplier_id: "s1", supplier_name: "Transports Sahel", credit_date: "2026-03-11", total: 5000, amount_allocated: 5000, amount_refunded: 0 },
]);
const ADVANCES = vi.hoisted(() => [
  { id: "a1", advance_number: "ACF-2026-0001", supplier_id: "s1", supplier_name: "Transports Sahel", paid_date: "2026-02-01", available: 200000 },
  { id: "a2", advance_number: "ACF-2026-0002", supplier_id: "s2", supplier_name: "Autre", paid_date: "2026-02-01", available: 9000 },
]);
const TAXES = vi.hoisted(() => [{ id: "t18", code: "TVA18", rate: 18, active: true }]);
const ACCOUNTS = vi.hoisted(() => [{ id: "a601", code: "601", name: "Achats", account_type: "expense", is_active: true, is_header: false }]);
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => false, apiPost: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));
vi.mock("@/hooks/use-ap-data", () => ({ useSuppliers: () => q([{ id: "s1", name: "Transports Sahel" }]) }));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => q(ACCOUNTS) }));
vi.mock("@/hooks/use-tax-codes", () => ({ useTaxCodes: () => q(TAXES) }));
vi.mock("@/hooks/use-supplier-returns", () => ({ useAPCreditNotes: () => q(NOTES) }));
vi.mock("@/components/SupplierAdvances", () => ({ useSupplierAdvances: () => q(ADVANCES) }));
vi.mock("@/components/TreasuryAccountSelect", () => ({ TreasuryAccountSelect: () => null }));

import { InvoiceSupplierCredits, RefundSupplierCreditDialog, SupplierCreditNoteDialog } from "@/components/SupplierCredits";

const show = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const invoice = { id: "i1", supplier_id: "s1", total: 118000, amount_paid: 18000, approval_status: "approved", status: "partially_paid" };

describe("crédits fournisseurs (V511)", () => {
  beforeEach(() => rpc.mockClear());

  it("propose les crédits du fournisseur, plus anciens d'abord, sans dépasser le reste à payer", async () => {
    show(<InvoiceSupplierCredits invoice={invoice} canApply />);
    const fields = screen.getAllByRole("textbox") as HTMLInputElement[];
    expect(fields.map((f) => f.value)).toEqual(["100000", "30000"]);
    fireEvent.change(fields[1], { target: { value: "30001" } });
    const buttons = screen.getAllByRole("button") as HTMLButtonElement[];
    expect(buttons[1].disabled).toBe(true);
    fireEvent.change(fields[1], { target: { value: "12000" } });
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("apply_supplier_credit_note", expect.objectContaining({ _invoice_id: "i1", _credit_note_id: "n1", _amount: 12000 })));
  });

  it("n'affiche rien sur une facture non approuvée ou soldée", () => {
    const { container, rerender } = show(<InvoiceSupplierCredits invoice={{ ...invoice, approval_status: "submitted" }} canApply />);
    expect(container.textContent).toBe("");
    rerender(<QueryClientProvider client={new QueryClient()}><InvoiceSupplierCredits invoice={{ ...invoice, amount_paid: 118000 }} canApply /></QueryClientProvider>);
    expect(container.textContent).toBe("");
  });

  it("rembourse au plus le disponible, pas avant la date du crédit", async () => {
    show(<RefundSupplierCreditDialog credit={{ kind: "credit_note", id: "n1", number: "AVF-2026-0001", supplier_id: "s1", supplier_name: "Transports Sahel", date: "2026-03-10", available: 30000 }} onClose={() => {}} />);
    const amount = document.getElementById("ap-refund-amount") as HTMLInputElement, date = document.getElementById("ap-refund-date") as HTMLInputElement;
    fireEvent.change(amount, { target: { value: "30001" } });
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(amount, { target: { value: "30000" } });
    fireEvent.change(date, { target: { value: "2026-03-09" } });
    expect(screen.getByRole("alert").textContent).toMatch(/10\/03\/2026/);
    fireEvent.change(date, { target: { value: "2026-03-12" } });
    fireEvent.click(screen.getByRole("button", { name: /30.000/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("refund_supplier_credit", expect.objectContaining({ _source_type: "credit_note", _source_id: "n1", _amount: 30000, _refund_date: "2026-03-12" })));
  });

  it("avoir en devise : propose sa part, à son cours, qui solde la facture (V819)", async () => {
    NOTES.push({ ...NOTES[0], id: "n3", supplier_id: "s3", total: 1200000, amount_allocated: 0, amount_refunded: 0, currency: "USD", exchange_rate: 600 } as (typeof NOTES)[number]);
    show(<InvoiceSupplierCredits invoice={{ ...invoice, supplier_id: "s3", total: 650000, amount_paid: 0, currency: "USD", exchange_rate: 650 }} canApply />);
    expect(screen.getByTestId("invoice-supplier-advances").textContent).toMatch(/2\D?000 USD/);
    fireEvent.click(screen.getByRole("button", { name: /Imputer/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("apply_supplier_credit_note", expect.objectContaining({ _credit_note_id: "n3", _amount: 600000 })));
    NOTES.pop();
  });

  it("rembourse un crédit en devise au cours saisi (V819)", async () => {
    show(<RefundSupplierCreditDialog credit={{ kind: "advance", id: "a1", number: "ACF-1", supplier_id: "s1", supplier_name: "Transports Sahel", date: "2026-02-01", available: 600000, currency: "USD", exchange_rate: 600 }} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Cours (1 USD en XOF)"), { target: { value: "620,5" } });
    fireEvent.click(screen.getByRole("button", { name: /^Enregistrer 1\D?000 USD$/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("refund_supplier_credit", expect.objectContaining({ _source_type: "advance", _amount: 600000, _exchange_rate: 620.5 })));
  });

  it("avoir sans facture : compte et motif obligatoires, TVA par ligne", async () => {
    show(<SupplierCreditNoteDialog onClose={() => {}} />);
    const post = screen.getByRole("button", { name: /Comptabiliser/ }) as HTMLButtonElement;
    fireEvent.change(document.getElementById("ap-direct-supplier")!, { target: { value: "s1" } });
    fireEvent.change(document.getElementById("ap-direct-reason")!, { target: { value: "Ristourne annuelle" } });
    type(/Montant.*ligne 1/i, "10000");
    expect(post.disabled).toBe(true);
    type(/Compte.*ligne 1/i, "a601");
    type(/TVA.*ligne 1/i, "t18");
    expect(screen.getByTestId("ap-direct-credit-total").textContent).toMatch(/1.800.*11.800/);
    fireEvent.click(post);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("create_supplier_credit_note", expect.objectContaining({ _supplier_id: "s1", _reason: "Ristourne annuelle",
      _lines: [{ account_id: "a601", description: null, amount: 10000, tax_code_id: "t18" }] })));
  });
});
