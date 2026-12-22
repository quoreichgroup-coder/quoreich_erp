import { describe, expect, it } from "vitest";
import { EMPTY_EXIT_SETTINGS, bandsIssue, settingsIssue, blockingIssue, parseAmount, settlementDocument, settlementState, settlementTotal, workCertificateDocument, type HrExitSettlement } from "@/lib/hr-exit";

const base: HrExitSettlement = {
  id: "s1", employee_id: "e1", matricule: "M001", employee_name: "Awa Solde", hire_date: "2020-01-01", job_title: "Comptable",
  run_id: "r1", period: "2026-11", run_status: "draft", pay_date: "2026-11-30", exit_date: "2026-11-15", base_salary: 300000, currency: "XOF",
  daily_divisor: 30, daily_rate: 10000, leave_days: 3, leave_detail: [{ type_id: "t1", code: "cp", label: "Congés payés", days: 3, balance: 3 }],
  leave_amount: 30000, severance_amount: 50000, leave_variable_status: "pending", severance_variable_status: "pending",
  exit_reason_code: "termination", leave_method_used: "daily_rate", leave_daily_amount: 30000, leave_tenth_amount: null,
  severance_base: 300000, severance_years: 6, severance_detail: [], severance_computed: 50000, severance_overridden: false, rules_reference: "Test",
  reason: "Fin de contrat", status: "prepared", prepared_at: "2026-11-20", cancelled_at: null, cancel_reason: null,
};

describe("solde de tout compte (MVP-15)", () => {
  it("lit un montant saisi à la française et refuse le reste", () => {
    expect(parseAmount("")).toBe(0);
    expect(parseAmount("50 000,5")).toBe(50000.5);
    expect(parseAmount("-1")).toBeNull();
    expect(parseAmount("1,234")).toBeNull();
  });
  it("additionne congés et indemnité", () => expect(settlementTotal(base)).toBe(80000));
  it("ne déclare définitif qu'une paie comptabilisée", () => {
    expect(settlementState(base)).toEqual({ label: "En attente d'approbation", final: false });
    expect(settlementState({ ...base, leave_variable_status: "approved", severance_variable_status: "approved" }).label).toBe("Approuvé, paie à finaliser");
    expect(settlementState({ ...base, severance_variable_status: "rejected" }).label).toBe("Variable rejetée");
    expect(settlementState({ ...base, run_status: "posted" })).toEqual({ label: "Payé dans la paie comptabilisée", final: true });
    expect(settlementState({ ...base, status: "cancelled", run_status: "posted" }).final).toBe(false);
  });
  it("signale la première anomalie bloquante", () => {
    expect(blockingIssue(null)).toBeNull();
    expect(blockingIssue({ issues: [{ code: "a", blocking: false, message: "info" }, { code: "b", blocking: true, message: "bloque" }] } as never)).toBe("bloque");
  });
  it("imprime le reçu en brouillon tant que la paie n'est pas comptabilisée", () => {
    const doc = settlementDocument(base);
    expect(doc.draft).toBe(true);
    expect(doc.rows).toHaveLength(2);
    expect(doc.rows[0][0]).toContain("Congés payés");
    expect(doc.footer.at(-1)?.[1]).toContain("80");
    expect(settlementDocument({ ...base, run_status: "posted" }).draft).toBe(false);
    expect(settlementDocument({ ...base, severance_amount: 0 }).rows).toHaveLength(1);
  });
  it("détaille l'indemnité de départ par tranche, ou signale la dérogation", () => {
    const detail = [{ from_years: 0, to_years: 5, rate_pct: 25, years: 5, amount: 375000 }, { from_years: 5, to_years: null, rate_pct: 30, years: 1, amount: 90000 }];
    const doc = settlementDocument({ ...base, severance_amount: 465000, severance_computed: 465000, severance_detail: detail });
    expect(doc.rows).toHaveLength(3);
    expect(doc.rows[1][0]).toContain("ancienneté 0 à 5 an(s), 25 %");
    const forced = settlementDocument({ ...base, severance_detail: detail, severance_overridden: true });
    expect(forced.rows[1][0]).toContain("différent du calcul");
  });
  it("imprime le dixième en un seul montant", () => {
    const doc = settlementDocument({ ...base, leave_method_used: "tenth", leave_amount: 36000, severance_amount: 0 });
    expect(doc.rows).toEqual([[expect.stringContaining("règle du dixième"), "3 j", "", expect.stringContaining("36")]]);
  });
  it("contrôle le barème d'ancienneté comme la base", () => {
    expect(bandsIssue([])).toBeNull();
    expect(bandsIssue([{ from_years: 0, to_years: 5, rate_pct: 25 }, { from_years: 5, to_years: null, rate_pct: 30 }])).toBeNull();
    expect(bandsIssue([{ from_years: 1, to_years: null, rate_pct: 25 }])).toContain("Tranche 1");
    expect(bandsIssue([{ from_years: 0, to_years: null, rate_pct: 25 }, { from_years: 0, to_years: null, rate_pct: 1 }])).toContain("seule la dernière");
    expect(bandsIssue([{ from_years: 0, to_years: 5, rate_pct: NaN }])).toContain("taux");
  });
  it("exige la source et la date d'effet dès qu'une règle est saisie", () => {
    expect(settingsIssue(EMPTY_EXIT_SETTINGS)).toBeNull();
    const leave = { ...EMPTY_EXIT_SETTINGS, leave_component_id: "c", leave_daily_divisor: 30, leave_type_ids: ["t"] };
    expect(settingsIssue(leave)).toContain("texte de référence");
    expect(settingsIssue({ ...leave, rules_reference: "Convention X art. 12", rules_effective_from: "2026-01-01" })).toBeNull();
    expect(settingsIssue({ ...leave, leave_method: "best_of_tenth" })).toContain("dixième");
    expect(settingsIssue({ ...EMPTY_EXIT_SETTINGS, severance_bands: [{ from_years: 0, to_years: null, rate_pct: 25 }] })).toContain("assiette");
  });
  it("contrôle l'ancienneté minimale et le décompte des années (V335)", () => {
    const sev = { ...EMPTY_EXIT_SETTINGS, severance_component_id: "s", severance_base_months: 12, severance_bands: [{ from_years: 0, to_years: null, rate_pct: 25 }],
      rules_reference: "Convention X art. 35", rules_effective_from: "2026-01-01" };
    expect(EMPTY_EXIT_SETTINGS.severance_year_counting).toBe("prorata");
    expect(settingsIssue({ ...sev, severance_min_years: 1, severance_year_counting: "completed_years" })).toBeNull();
    expect(settingsIssue({ ...sev, severance_min_years: 0 })).toContain("Ancienneté minimale");
    expect(settingsIssue({ ...sev, severance_min_years: 51 })).toContain("Ancienneté minimale");
    expect(settingsIssue({ ...sev, severance_min_years: 1.005 })).toContain("Ancienneté minimale");
    expect(settingsIssue({ ...EMPTY_EXIT_SETTINGS, severance_min_years: 1 })).toContain("barème");
    expect(settingsIssue({ ...EMPTY_EXIT_SETTINGS, severance_year_counting: "completed_months" })).toContain("barème");
  });
  it("rédige le certificat sans montant", () => {
    const doc = workCertificateDocument(base, "QUOREICH SA");
    expect(doc.rows[0][0]).toContain("QUOREICH SA certifie avoir employé Awa Solde du 01/01/2020 au 15/11/2026, en qualité de Comptable");
    expect(doc.footer).toEqual([]);
    expect(JSON.stringify(doc)).not.toContain("300");
  });
});
