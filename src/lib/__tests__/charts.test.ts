import { describe, expect, it } from "vitest";
import { bulletPct, lastReading, paretoShares, targetMet, topN, waterfall } from "@/lib/charts";

describe("socle des graphes", () => {
  it("Pareto : parts et cumul du même total, classés par la mesure, sans les zéros", () => {
    const rows = [{ c: "A", n: 1 }, { c: "B", n: 6 }, { c: "C", n: 0 }, { c: "D", n: 3 }];
    const p = paretoShares(rows, (r) => r.n);
    expect(p.map((r) => [r.row.c, r.share, r.cumulative])).toEqual([["B", 60, 60], ["D", 30, 90], ["A", 10, 100]]);
    expect(paretoShares([], () => 1)).toEqual([]);
    expect(topN(rows, 2)).toEqual({ total: 4, bars: rows.slice(0, 2) });
  });

  it("lecture : ignore la période en cours, ne compare qu'à la période juste avant", () => {
    const row = (label: string, v: number | null, partial = false) => ({ label, v, partial });
    const pick = (r: ReturnType<typeof row>) => r.v;
    expect(lastReading([row("oct", 10), row("nov", 14), row("déc", 2, true)], pick)).toEqual({ label: "nov", value: 14, previousLabel: "oct", delta: 4 });
    expect(lastReading([row("sep", 10), row("oct", null), row("nov", 14)], pick)).toMatchObject({ delta: null, previousLabel: null });
    expect(lastReading([row("déc", 2, true)], pick)).toBeNull();
  });

  it("objectif : sens respecté, aucun jugement sans objectif ni valeur", () => {
    expect(targetMet(90, 90, "higher")).toBe(true);
    expect(targetMet(5, 4, "lower")).toBe(false);
    expect(targetMet(null, 4, "lower")).toBeNull();
    expect(targetMet(5, undefined, "lower")).toBeNull();
  });

  it("cascade : une baisse flotte sous le niveau atteint, un total repart de zéro", () => {
    const s = waterfall([{ key: "p", label: "", amount: 100, total: true }, { key: "a", label: "", amount: 30 }, { key: "b", label: "", amount: -50 }, { key: "r", label: "", amount: 80, total: true }]);
    expect(s.map((x) => x.span)).toEqual([[0, 100], [100, 130], [80, 130], [0, 80]]);
  });

  it("jauge : seuil au milieu, bornée", () => {
    expect([bulletPct(5, 5), bulletPct(20, 5), bulletPct(0, 5), bulletPct(3, 0)]).toEqual([50, 100, 0, 0]);
  });
});
