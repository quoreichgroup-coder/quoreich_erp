import { describe, expect, it } from "vitest";
import { balanceAt, cashTotal, entryPayload, entryReady, entryTotals, matchGap, newLine, parseAmount, parseDenominations, partyLink, readPrefill } from "../treasury-entry";

describe("mouvement de trésorerie à plusieurs lignes", () => {
  const lines = [newLine({ account: "a", amount: "11 800", tax: "t", sections: { axe: "s", autre: "" } }), newLine({ account: "b", amount: "-2000" })];
  it("sépare la TVA d'un montant TTC et déduit une ligne négative", () => {
    expect(entryTotals(lines, () => 18)).toEqual({ total: 9800, tax: 1800, net: 8000 });
    expect(entryPayload(lines, "out").map((l) => l.amount)).toEqual([-11800, 2000]);
    expect(entryPayload(lines, "in")[0]).toMatchObject({ amount: 11800, tax_code_id: "t", analytic_values: ["s"] });
  });
  it("refuse une ligne sans compte, nulle ou illisible", () => {
    expect(entryReady(lines)).toBe(true);
    expect(entryReady([newLine({ account: "a", amount: "0" })])).toBe(false);
    expect(entryReady([newLine({ account: "a", amount: "abc" })])).toBe(false);
    expect(entryReady([])).toBe(false);
    expect(parseAmount("1 234,50")).toBe(1234.5);
  });
});

describe("caisse et rapprochement", () => {
  it("compte les coupures et lit la liste de la société", () => {
    expect(cashTotal([{ value: 2000, quantity: 2 }, { value: 0.1, quantity: 3 }])).toBe(4000.3);
    expect(parseDenominations("500; 10000 500 0,5")).toEqual([10000, 500, 0.5]);
    expect(parseDenominations("500 -1")).toBeNull();
  });
  it("calcule un solde à la date et l'écart d'un groupe", () => {
    const moves = [{ bank_account_id: "c", transaction_date: "2026-01-02", amount: 50 }, { bank_account_id: "c", transaction_date: "2026-01-05", amount: 7 }, { bank_account_id: "x", transaction_date: "2026-01-01", amount: 9 }];
    expect(balanceAt({ id: "c", opening_balance: 100 }, moves, "2026-01-03")).toBe(150);
    expect(matchGap([{ amount: 80.1 }], [{ amount: 50 }, { amount: 30.1 }])).toBe(0);
  });
});

describe("ligne de relevé d'un tiers", () => {
  it("ouvre le règlement client ou fournisseur prérempli", () => {
    const line = { amount: -5000, line_date: "2026-03-04", reference: null, description: "VIR SONABEL" };
    const link = partyLink(line, { id: "b", account_type: "bank", currency: "XOF" }, "settlement");
    expect(link).toContain("/payables/transactions?");
    expect(readPrefill(new URLSearchParams(link.split("?")[1]))).toEqual({ action: "settlement", prefill: { amount: 5000, date: "2026-03-04", reference: "VIR SONABEL", account: "b", method: "bank_transfer", currency: "XOF" } });
    expect(partyLink({ ...line, amount: 5 }, { id: "c", account_type: "cash", currency: "XOF" }, "advance")).toMatch(/^\/receivables\/transactions\?action=advance.*method=cash&/);
    expect(readPrefill(new URLSearchParams("action=settlement&amount=0&date=2026-03-04"))).toBeNull();
  });
});
