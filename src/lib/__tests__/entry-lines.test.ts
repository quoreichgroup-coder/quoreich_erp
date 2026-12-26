import { describe, expect, it } from "vitest";
import { entryLineLabel, entryTotals, sortEntryLines, totalsByAccount } from "../entry-lines";

const l = (code: string, debit: number, credit: number) => ({ debit, credit, description: null, account: { code, name: `Compte ${code}` } });
const lines = [l("701", 0, 100000), l("4431", 0, 18000), l("411", 118000, 0)];

describe("lignes d'une écriture", () => {
  it("place les débits d'abord, puis suit le numéro de compte", () => {
    expect(sortEntryLines(lines).map((x) => x.account.code)).toEqual(["411", "4431", "701"]);
  });
  it("retire le sens du libellé, déjà donné par la colonne", () => {
    expect(entryLineLabel("CR Ventes HT")).toBe("Ventes HT");
    expect(entryLineLabel("Crédit-bail")).toBe("Crédit-bail");
    expect(entryLineLabel(null)).toBe("");
  });
  it("totalise l'écriture et mesure l'écart au centime", () => {
    expect(entryTotals(lines)).toEqual({ debit: 118000, credit: 118000, gap: 0 });
    expect(entryTotals([l("411", 0.3, 0), l("701", 0, 0.1), l("702", 0, 0.2)]).gap).toBe(0);
    expect(entryTotals([l("411", 10, 0)]).gap).toBe(10);
  });
  it("donne un total par compte sur plusieurs factures", () => {
    expect(totalsByAccount([...lines, ...lines])).toEqual([
      { code: "411", name: "Compte 411", lines: 2, debit: 236000, credit: 0 },
      { code: "4431", name: "Compte 4431", lines: 2, debit: 0, credit: 36000 },
      { code: "701", name: "Compte 701", lines: 2, debit: 0, credit: 200000 }]);
  });
});
