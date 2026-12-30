import { describe, expect, it } from "vitest";
import { opportunityAmount, pipelineTotals } from "@/lib/crm-roles";

const row = (over: Partial<Parameters<typeof pipelineTotals>[0][number]>) =>
  ({ base_amount: 0, amount_visible: true, rate_missing: false, probability: 0, ...over });

describe("totaux du portefeuille CRM", () => {
  it("additionne en devise de la société et pondère par la probabilité", () => {
    expect(pipelineTotals([row({ base_amount: 600_000, probability: 50 }), row({ base_amount: 100_000, probability: 10 })]))
      .toEqual({ total: 700_000, weighted: 310_000, hidden: 0, withoutRate: 0 });
  });

  it("dit combien d'affaires manquent : montant masqué ou sans cours, jamais compté pour zéro en silence", () => {
    expect(pipelineTotals([
      row({ base_amount: 1000, probability: 100 }),
      row({ base_amount: null, amount_visible: false, probability: 80 }),
      row({ base_amount: null, rate_missing: true, probability: 80 }),
    ])).toEqual({ total: 1000, weighted: 1000, hidden: 1, withoutRate: 1 });
  });

  it("masque le montant d'une affaire selon la réponse de la base", () => {
    expect(opportunityAmount({ amount: null, amount_visible: false })).toBe("•••••");
    expect(opportunityAmount({ amount: 1234.5, amount_visible: true }).replace(/\s/g, " ")).toBe("1 234,5");
  });
});
