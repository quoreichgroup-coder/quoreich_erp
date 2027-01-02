import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { computeCfoCockpit, type CfoCockpitData } from "@/hooks/use-cfo-cockpit";

const base: CfoCockpitData = {
  ar: [], ap: [], arPayments: [], apPayments: [], activeProjects: 0, risks: [], riskSettings: null,
  payroll: [], inventoryClose: [], treasuryClose: [], draftReconciliations: 0,
};

describe("computeCfoCockpit", () => {
  it("reprend la trésorerie en devise de la société calculée par la base, et les encours ouverts", () => {
    const k = computeCfoCockpit({
      ...base,
      cash: { total: 1250.5, unvalued: 1 },
      sales: { total: 600, days: 30 },
      ar: [{ total: 100, amount_paid: 40, status: "open", due_date: "2041-01-01" }, { total: 50, amount_paid: 50, status: "paid" }],
      ap: [{ total: 70, amount_paid: 0, status: "open", due_date: "2040-12-01" }],
    }, "2041-02-01", "2041-02-01");
    expect(k.cashOnHand).toBe(1250.5);
    expect(k.cashUnvalued).toBe(1);
    expect(k.dso).toBe(3);
    expect(k.dpo).toBeNull();
    expect(k.arOutstanding).toBe(60);
    expect(k.apOverdue).toBe(70);
    expect(k.workingCapital).toBe(1250.5 + 60 - 70);
  });

  it("compte les factures en retard d'une ligne regroupée par statut et échéance", () => {
    const k = computeCfoCockpit({ ...base, ar: [{ total: 900, amount_paid: 300, status: "sent", due_date: "2040-12-01", count: 1500 }] }, "2041-02-01", "2041-02-01");
    expect(k.arOverdue).toBe(600);
    expect(k.arOverdueCount).toBe(1500);
  });

  it("compte les risques élevés par score net et selon les seuils de la société", () => {
    const risks = [
      { likelihood: 5, impact: 4, residual_likelihood: 2, residual_impact: 2, status: "treating" }, // net 4
      { likelihood: 4, impact: 3, residual_likelihood: null, residual_impact: null, status: "assessed" }, // net 12
      { likelihood: 5, impact: 5, residual_likelihood: null, residual_impact: null, status: "closed" },
    ];
    expect(computeCfoCockpit({ ...base, risks }).openRisksHigh).toBe(1);
    expect(computeCfoCockpit({ ...base, risks, riskSettings: { high_from: 3, critical_from: 20 } }).openRisksHigh).toBe(2);
  });
});
