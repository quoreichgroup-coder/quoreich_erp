import { describe, expect, it } from "vitest";
import { treasurySlip, type PrintableMovement, type PrintableTreasuryAccount } from "@/lib/treasury-print";

const nb = (s: string) => s.replace(/\s/g, " ");
const accounts = new Map<string, PrintableTreasuryAccount>([
  ["a1", { name: "Banque principale", currency: "XOF", bank_name: "Coris Bank", account_number: "BF042 0001" }],
  ["a2", { name: "Caisse siège", currency: "XOF" }],
  ["a3", { name: "Compte en euros", currency: "EUR", bank_name: "Société Générale", account_number: "FR76 3000" }],
]);
const labels = { payment: "Règlement", manual: "Mouvement manuel", transfer: "Virement" };

describe("pièces de trésorerie imprimées", () => {
  it("bordereau : totaux par devise, jamais XOF et EUR additionnés", () => {
    const moves: PrintableMovement[] = [
      { transaction_date: "2026-11-10", bank_account_id: "a1", amount: 4_000_000, source: "payment" },
      { transaction_date: "2026-11-11", bank_account_id: "a3", amount: -1_250.5, source: "manual" },
    ];
    const d = treasurySlip(moves, accounts, labels, "XOF", "2026-11-28");
    expect(d.title).toBe("Bordereau des mouvements de trésorerie");
    expect(d.footer.map(([l, v, s]) => [l, nb(v), s])).toEqual([
      ["Total des entrées (EUR)", "0,00 EUR", undefined], ["Total des sorties (EUR)", "1 250,50 EUR", undefined], ["Solde des mouvements (EUR)", "-1 250,50 EUR", true],
      ["Total des entrées (XOF)", "4 000 000 XOF", undefined], ["Total des sorties (XOF)", "0 XOF", undefined], ["Solde des mouvements (XOF)", "4 000 000 XOF", true],
    ]);
    expect(d.rows[1].at(-1)).toBe("EUR");
    expect(d.amountInWords).toBe(false);
  });

  it("ordre de virement : comptes débité et crédité avec banque et numéro, montant à virer en lettres", () => {
    const moves: PrintableMovement[] = [
      { transaction_date: "2026-11-12", bank_account_id: "a1", amount: -500_000, source: "transfer", reference: "VIR-001", description: "Alimentation caisse" },
      { transaction_date: "2026-11-12", bank_account_id: "a2", amount: 500_000, source: "transfer", reference: "VIR-001", description: "Alimentation caisse" },
    ];
    const d = treasurySlip(moves, accounts, labels, "XOF", "2026-11-28");
    expect(d.title).toBe("Ordre de virement entre comptes");
    expect(d.header[0]).toEqual(["Compte(s) débité(s)", "Banque principale · Coris Bank · BF042 0001"]);
    expect(d.header[2]).toEqual(["Compte(s) crédité(s)", "Caisse siège"]);
    expect(d.footer.map(([l, v, s]) => [l, nb(v), s])).toEqual([["Montant à virer", "500 000 XOF", true]]);
    expect(d.amountInWords).toBe(true);
    expect(d.signatures).toEqual(["Ordonnateur", "Signataire autorisé (banque)"]);
  });
});
