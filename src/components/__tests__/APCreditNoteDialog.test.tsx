import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const q = <T,>(data: T) => ({ data, error: null });
const mutate = vi.hoisted(() => vi.fn());
const NONE = vi.hoisted(() => [] as unknown[]);
const ACCOUNTS = vi.hoisted(() => [
  { id: "a618", code: "618", name: "Autres frais de transport", account_type: "expense", is_active: true, is_header: false },
  { id: "a601", code: "601", name: "Achats", account_type: "expense", is_active: true, is_header: false },
]);
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));
vi.mock("@/hooks/use-procurement-data", () => ({ useProcurementSettings: () => q(null) }));
vi.mock("@/hooks/use-ap-data", () => ({ useAPGeneralSettings: () => q(null), useAPInvoices: () => q(NONE) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => q(null) }));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => q(ACCOUNTS) }));
vi.mock("@/hooks/use-supplier-returns", () => ({
  useAPCreditNotes: () => q(NONE), useSupplierReturns: () => q(NONE), useCreateAPCreditNote: () => ({ mutate, isPending: false }),
  useCreateSupplierReturn: () => ({}), useCreditSupplierReturn: () => ({}),
  useAPCreditNoteDistribution: (_: string, subtotal: number) => q(subtotal > 0 ? [{ account_id: "a618", account_code: "618", sections: "v1", section_label: "CHANTIER", amount: subtotal }] : []),
}));

import { APCreditNoteDialog } from "@/components/SupplierReturns";

const inv = { id: "i1", invoice_number: "TS-001", invoice_date: "2026-03-05", posting_date: "2026-04-01", subtotal: 100000, tax_amount: 18000, total: 118000, amount_paid: 0 } as never;
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => screen.getByRole("button", { name: "Comptabiliser l'avoir" }) as HTMLButtonElement;

describe("avoir fournisseur : comptes de la facture, modifiables (V510)", () => {
  beforeEach(() => {
    mutate.mockClear();
    render(<APCreditNoteDialog inv={inv} open onClose={() => {}} />);
    type("Motif (obligatoire)", "Trajet non effectué");
    type(/^Montant HT \(reste/, "40000");
  });

  it("propose la répartition de la facture et ne l'envoie pas si elle n'est pas modifiée", () => {
    expect((screen.getByLabelText("Compte de la ligne 1") as HTMLSelectElement).value).toBe("a618");
    expect(screen.getByText(/CHANTIER/)).toBeTruthy();
    fireEvent.click(submit());
    expect(mutate.mock.calls[0][0]).toMatchObject({ subtotal: 40000, tax: 7200, accounts: undefined });
  });

  it("répartition modifiée : la somme doit faire le HT", () => {
    fireEvent.click(screen.getByRole("button", { name: "Ajouter une ligne" }));
    type("Montant de la ligne 1", "30000");
    type("Compte de la ligne 2", "a601");
    type("Montant de la ligne 2", "5000");
    expect(screen.getByRole("alert").textContent).toMatch(/La répartition fait/);
    expect(submit().disabled).toBe(true);
    type("Montant de la ligne 2", "10000");
    fireEvent.click(submit());
    expect(mutate.mock.calls[0][0].accounts).toMatchObject([{ account_id: "a618", sections: "v1", amount: 30000 }, { account_id: "a601", sections: "", amount: 10000 }]);
  });

  it("refuse une date avant la date comptable de la facture", () => {
    type("Date de l'avoir", "2026-03-20");
    expect(screen.getByRole("alert").textContent).toMatch(/01\/04\/2026/);
    expect(submit().disabled).toBe(true);
  });
});
