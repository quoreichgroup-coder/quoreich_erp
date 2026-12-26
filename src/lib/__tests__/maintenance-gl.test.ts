import { describe, expect, it } from "vitest";
import { gapOf, rowState, rowsToExplain, toRow, totals, type MaintenanceGlRow } from "@/lib/maintenance-gl";

const row = (p: Partial<MaintenanceGlRow>): MaintenanceGlRow => ({
  order_id: "o", order_number: "OTM-1", nature: "parts", order_amount: 0, gl_amount: 0, pending_amount: 0, other_period_amount: 0, unvalued_hours: 0, reason: null, ...p,
});

describe("concordance maintenance / grand livre", () => {
  it("l'écart est ce que ni le grand livre ni le passage en attente n'expliquent", () => {
    expect(gapOf({ order_amount: 20000, gl_amount: 5000, pending_amount: 5000 })).toBe(10000);
    expect(gapOf({ order_amount: 100.1, gl_amount: 100.1, pending_amount: 0 })).toBe(0);
  });

  it("un écart dû à un réglage est attendu, pas une anomalie", () => {
    expect(rowState(row({ reason: null }))).toBe("ok");
    expect(rowState(row({ reason: "labour_not_posted" }))).toBe("expected");
    expect(rowState(row({ reason: "periodic_inventory" }))).toBe("expected");
    expect(rowState(row({ reason: "entry_other_period" }))).toBe("expected");
    expect(rowState(row({ reason: "no_entry" }))).toBe("anomaly");
    expect(rowState(row({ reason: "amount_differs" }))).toBe("anomaly");
  });

  it("totalise par nature et convertit les nombres reçus en texte", () => {
    const rows = [
      toRow({ order_id: "a", order_number: "OTM-1", nature: "parts", order_amount: "300.00", gl_amount: "200.00", pending_amount: "0", unvalued_hours: "0", reason: "periodic_inventory" }),
      toRow({ order_id: "a", order_number: "OTM-1", nature: "labour", order_amount: "15000", gl_amount: "5000", pending_amount: "0", unvalued_hours: "1", reason: "labour_awaiting_close" }),
      toRow({ order_id: "b", order_number: "OTM-2", nature: "parts", order_amount: "50", gl_amount: "50", pending_amount: "0", unvalued_hours: "0", reason: null }),
    ];
    expect(totals(rows)).toEqual([
      { nature: "parts", order_amount: 350, gl_amount: 250, pending_amount: 0, other_period_amount: 0, unvalued_hours: 0, gap: 100 },
      { nature: "labour", order_amount: 15000, gl_amount: 5000, pending_amount: 0, other_period_amount: 0, unvalued_hours: 1, gap: 10000 },
    ]);
  });

  it("ne montre que les lignes à expliquer, les anomalies d'abord", () => {
    const rows = [row({ order_number: "OTM-1", reason: "labour_not_posted", nature: "labour" }), row({ order_number: "OTM-3" }),
      row({ order_number: "OTM-2", reason: "no_entry" })];
    expect(rowsToExplain(rows).map((r) => r.order_number)).toEqual(["OTM-2", "OTM-1"]);
  });
});
