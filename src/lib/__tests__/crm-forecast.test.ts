import { describe, expect, it } from "vitest";
import { closedResults, closeBucket, forecastByMonth, forecastByOwner, listAddress, matchesScope, type ReportOpportunity } from "@/lib/crm-forecast";
import { inState } from "@/lib/crm-lists";
import { pipelineTotals } from "@/lib/crm-roles";

const NOW = "2026-12-30";
const o = (patch: Partial<ReportOpportunity>): ReportOpportunity => ({ stage: "proposal", status: "open", owner_id: "awa", lost_reason_code: null, expected_close_date: "2027-01-15",
  closed_at: null, created_at: "2026-12-01T10:00:00Z", base_amount: 1000, probability: 50, amount_visible: true, rate_missing: false, ...patch });
const rows = [
  o({}), o({ expected_close_date: "2027-01-31", base_amount: 3000, owner_id: null }), o({ expected_close_date: "2026-12-29" }), o({ expected_close_date: "2026-12-30" }), o({ expected_close_date: null }),
  o({ status: "archived", base_amount: 9999 }), o({ expected_close_date: "2027-03-01", amount_visible: false, base_amount: null }), o({ expected_close_date: "2027-03-01", rate_missing: true, base_amount: null }),
  o({ stage: "won", status: "closed", closed_at: "2026-12-11T10:00:00Z", base_amount: 5000 }),
  o({ stage: "lost", status: "closed", closed_at: "2026-12-12T10:00:00Z", lost_reason_code: "price" }), o({ stage: "lost", status: "closed", closed_at: "2026-11-12T10:00:00Z", owner_id: "issa" }),
  o({ stage: "won", status: "closed", closed_at: null }),
];

describe("prévision du CRM", () => {
  it("met en retard ce qui est passé, garde aujourd'hui dans son mois, et finit par les affaires sans date", () => {
    expect(closeBucket({ expected_close_date: "2026-12-29" }, NOW)).toBe("late");
    expect(forecastByMonth(rows, {}, NOW).map((r) => [r.key, r.count])).toEqual([["late", 1], ["2026-12", 1], ["2027-01", 2], ["2027-03", 2], ["none", 1]]);
  });
  it("dit ce qui n'est pas compté, au lieu de compter zéro", () => {
    expect(forecastByMonth(rows, {}, NOW).find((r) => r.key === "2027-03")?.sums).toEqual({ total: 0, weighted: 0, hidden: 1, withoutRate: 1 });
  });
  it("donne le même total par mois, par responsable et dans la liste des affaires", () => {
    const list = pipelineTotals(rows.filter((x) => inState(x, "open")));
    for (const table of [forecastByMonth(rows, {}, NOW), forecastByOwner(rows, {}, NOW)]) {
      expect(table.reduce((s, r) => s + r.sums.total, 0)).toBe(list.total);
      expect(table.reduce((s, r) => s + r.sums.weighted, 0)).toBe(list.weighted);
    }
    for (const r of forecastByMonth(rows, {}, NOW)) expect(rows.filter((x) => inState(x, "open") && matchesScope(x, { close: r.key }, NOW))).toHaveLength(r.count);
  });
  it("limite à un responsable, ou aux affaires sans responsable", () => {
    expect(forecastByMonth(rows, { owner: "none" }, NOW).map((r) => [r.key, r.sums.total])).toEqual([["2027-01", 3000]]);
  });
});

describe("affaires gagnées et perdues", () => {
  it("compte sur la période de clôture, bornes comprises, et annonce les affaires sans date", () => {
    const r = closedResults(rows, { from: "2026-12-11", to: "2026-12-12" }, NOW);
    expect([r.won.count, r.won.sums.total, r.lost.count, r.rate, r.days, r.undated]).toEqual([1, 5000, 1, 50, 10, 1]);
    expect(r.reasons.map((x) => [x.key, x.count])).toEqual([["price", 1]]);
  });
  it("sans période, garde tout ; le taux d'un responsable n'existe que s'il a clos une affaire", () => {
    const r = closedResults(rows, {}, NOW);
    expect(r.owners.map((x) => [x.key, x.won.count, x.lost.count, Math.round(x.rate ?? -1)])).toEqual([["awa", 2, 1, 67], ["issa", 0, 1, 0]]);
    expect(closedResults([], {}, NOW)).toMatchObject({ rate: null, days: null });
  });
  it("ouvre la liste sur les mêmes affaires", () => {
    expect(listAddress("closed", { reason: "price", from: "2026-01-01", owner: null }, "lost")).toBe("/crm/opportunities?view=list&state=closed&stage=lost&reason=price&from=2026-01-01");
  });
});
