import { describe, expect, it } from "vitest";
import { apDueDate, isPristineAPLines, lineAccountChoices } from "../ap-invoice-defaults";

describe("Échéance héritée du fournisseur", () => {
  it.each([[0, "2026-12-05"], [30, "2027-01-04"], [45, "2027-01-19"], [60, "2027-02-03"]])("reprend %s jours depuis la date de facture", (terms, expected) => {
    expect(apDueDate("2026-12-05", terms)).toBe(expected);
  });
  it("conserve le bon calendrier et utilise 30 jours lorsque les conditions sont absentes", () => {
    expect(apDueDate("2028-02-01", 30)).toBe("2028-03-02");
    expect(apDueDate("2026-01-01", null)).toBe("2026-01-31");
    expect(apDueDate("2026-02-31", 30)).toBe("");
    expect(apDueDate("", 30)).toBe("");
  });
});

describe("Protection de la saisie lors de la reprise de commande", () => {
  const empty = { description: "", quantity: "1", unitPrice: "", discountPct: "", taxCodeId: "", poLineId: null };
  it("reprend automatiquement uniquement la ligne initiale encore vide", () => {
    expect(isPristineAPLines([empty])).toBe(true);
    expect(isPristineAPLines([{ ...empty, description: "Service déjà saisi" }])).toBe(false);
    expect(isPristineAPLines([{ ...empty, quantity: "2" }])).toBe(false);
    expect(isPristineAPLines([{ ...empty, unitPrice: "0" }])).toBe(false);
    expect(isPristineAPLines([{ ...empty, taxCodeId: "vat" }])).toBe(false);
    expect(isPristineAPLines([{ ...empty, item_id: "item" }])).toBe(false);
    expect(isPristineAPLines([empty, empty])).toBe(false);
  });
});

describe("lineAccountChoices", () => {
  const acc = (code: string, extra: Record<string, unknown> = {}) => ({ id: code, code, name: `Compte ${code}`, is_active: true, ...extra });
  it("propose les charges et les immobilisations saisissables, sans amortissements ni titres", () => {
    const groups = lineAccountChoices([acc("6011"), acc("2441"), acc("2844"), acc("2911"), acc("401"),
      acc("60", { is_header: true }), acc("6052", { is_active: false }), acc("6053", { posting_mode: "blocked" })]);
    expect(groups.map(g => [g.label, g.accounts.map(a => a.code)])).toEqual([
      ["Charges (classe 6)", ["6011"]], ["Immobilisations (classe 2)", ["2441"]]]);
  });
  it("n'affiche pas de groupe vide", () => {
    expect(lineAccountChoices([acc("6011")]).map(g => g.label)).toEqual(["Charges (classe 6)"]);
  });
});
