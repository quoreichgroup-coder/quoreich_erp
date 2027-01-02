import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import "@/i18n";
import { AdvanceDialog, CustomerCreditsList, InvoiceCredits } from "@/components/ARCustomerCredits";

const calls = vi.hoisted(() => ({ record: vi.fn(), apply: vi.fn(), refund: vi.fn(), credits: [] as any[] }));
vi.mock("@/hooks/use-ar-credits", () => ({
  useAdvanceOrderOptions: () => ({ data: [] }), useCustomerCredits: () => ({ data: calls.credits, isLoading: false, error: null }),
  useRecordAdvance: () => ({ mutate: calls.record, isPending: false }), useApplyCredit: () => ({ mutate: calls.apply, isPending: false }),
  useRefundCredit: () => ({ mutate: calls.refund, isPending: false }),
}));
vi.mock("@/hooks/use-ar-data", () => ({ useCustomers: () => ({ data: [{ id: "c1", name: "Client Kaya", currency: "USD" }, { id: "c2", name: "Client Ouaga", currency: null }] }) }));
vi.mock("@/hooks/use-exchange-rates", () => ({
  useBaseCurrency: () => "XOF", useExchangeRates: () => ({ data: [{ currency: "USD" }] }),
  currencyChoices: (base: string, rates: { currency: string }[]) => [base, ...rates.map((r) => r.currency)],
}));
vi.mock("@/components/TreasuryAccountSelect", () => ({ TreasuryAccountSelect: () => null }));

const credit = (over = {}) => ({ kind: "advance", id: "a1", number: "ACP-1", customer_id: "c1", customer_name: "Client Kaya", date: "2031-05-03",
  total: 1200000, available: 1200000, currency: "USD", exchange_rate: 600, label: "Acompte", ...over });
const invoice = (over = {}) => ({ id: "f1", customer_id: "c1", status: "sent", total: 650000, amount_paid: 0, currency: "USD", exchange_rate: 650, ...over }) as any;
const show = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe("crédits clients en devise (V818)", () => {
  beforeEach(() => { vi.clearAllMocks(); calls.credits = [credit()]; });

  it("propose la part de l'acompte, à son cours, qui solde la facture", () => {
    show(<InvoiceCredits inv={invoice()} canApply />);
    expect(screen.getByTestId("invoice-credit-row").textContent).toMatch(/2\D?000 USD/);
    fireEvent.click(screen.getByRole("button", { name: "Imputer" }));
    expect(calls.apply).toHaveBeenCalledWith(expect.objectContaining({ amount: 600000, sourceId: "a1" }));
  });

  it("sans devise, propose le reste dû comme avant", () => {
    calls.credits = [credit({ currency: null, exchange_rate: null })];
    show(<InvoiceCredits inv={invoice({ currency: null, exchange_rate: null })} canApply />);
    fireEvent.click(screen.getByRole("button", { name: "Imputer" }));
    expect(calls.apply).toHaveBeenCalledWith(expect.objectContaining({ amount: 650000 }));
  });

  it("enregistre un acompte dans la devise du client, au cours saisi", () => {
    show(<AdvanceDialog open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Client *"), { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("Montant (USD) *"), { target: { value: "1000" } });
    fireEvent.change(screen.getByLabelText("Cours (1 USD en XOF)"), { target: { value: "600,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer l'acompte" }));
    expect(calls.record.mock.calls[0][0]).toMatchObject({ customerId: "c1", currency: "USD", amount: 1000, rate: 600.5 });
    fireEvent.change(screen.getByLabelText("Client *"), { target: { value: "c2" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer l'acompte" }));
    expect(calls.record.mock.calls[1][0]).toMatchObject({ customerId: "c2", currency: null, rate: null });
  });

  it("rembourse un crédit en devise au cours saisi", () => {
    show(<CustomerCreditsList canRefund />);
    fireEvent.click(screen.getAllByRole("button", { name: "Rembourser" })[0]);
    fireEvent.change(screen.getByLabelText("Cours (1 USD en XOF)"), { target: { value: "620" } });
    fireEvent.click(screen.getByRole("button", { name: /^Rembourser 2\D?000 USD$/ }));
    expect(calls.refund.mock.calls[0][0]).toMatchObject({ kind: "advance", amount: 1200000, rate: 620 });
  });
});
