import { describe, expect, it } from "vitest";
import { batchState, batchTotals, refusals } from "@/lib/ar-batches";

describe("lots de saisie des factures clients", () => {
  it("l'état d'un lot se déduit de ses factures", () => {
    expect(batchState({ invoice_count: 0, draft_count: 0 })).toBe("empty");
    expect(batchState({ invoice_count: 3, draft_count: 3 })).toBe("to_post");
    expect(batchState({ invoice_count: 3, draft_count: 1 })).toBe("partial");
    expect(batchState({ invoice_count: 3, draft_count: 0 })).toBe("posted");
  });
  it("totalise HT, TVA et TTC", () => {
    expect(batchTotals([{ subtotal: 100, tax_amount: 18, total: 118 }, { subtotal: 200, tax_amount: 0, total: 200 }])).toEqual({ net: 300, tax: 18, total: 318 });
  });
  it("ne retient que les factures refusées, avec leur motif", () => {
    const row = { draft_number: "BR", invoice_number: null, posted: false };
    expect([...refusals([{ ...row, invoice_id: "a", code: null, message: null }, { ...row, invoice_id: "b", code: "QG003", message: "Période close" }])]).toEqual([["b", "Période close"]]);
  });
});
