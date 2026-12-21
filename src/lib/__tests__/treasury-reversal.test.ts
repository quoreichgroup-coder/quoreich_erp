import { describe, expect, it } from "vitest";
import { SOURCE_LABEL, reversibleMovement } from "@/lib/treasury-accounts";

const m = (over: Partial<Parameters<typeof reversibleMovement>[0]> = {}) =>
  ({ id: "m1", source: "manual", is_reconciled: false, journal_entry_id: "e1", reversal_of: null, ...over });
const aucun = new Set<string>();

describe("mouvement annulable depuis la trésorerie (V421)", () => {
  it.each(["manual", "transfer", "statement"])("%s : saisi en trésorerie, annulable ici", (source) => {
    expect(reversibleMovement(m({ source }), aucun)).toBe(true);
  });
  it.each(["payment", "advance", "refund", "expense", "payroll"])("%s : vient d'une pièce, s'annule dans son module, et porte un libellé français", (source) => {
    expect(reversibleMovement(m({ source }), aucun)).toBe(false);
    expect(SOURCE_LABEL[source]).toBeTruthy();
  });
  it("ni rapproché, ni sans écriture, ni déjà annulé, ni lui-même une annulation", () => {
    expect(reversibleMovement(m({ is_reconciled: true }), aucun)).toBe(false);
    expect(reversibleMovement(m({ journal_entry_id: null }), aucun)).toBe(false);
    expect(reversibleMovement(m({ reversal_of: "m0" }), aucun)).toBe(false);
    expect(reversibleMovement(m(), new Set(["m1"]))).toBe(false);
  });
});
