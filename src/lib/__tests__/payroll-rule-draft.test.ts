import { describe, expect, it } from "vitest";
import { payrollRuleDraftIssues } from "@/lib/payroll-rule-draft";
import type { PayrollRuleVersion } from "@/hooks/use-payroll-rules";

const base = (): PayrollRuleVersion => ({
  country_code: "BF", currency_code: "XOF", effective_from: "2027-01-01", reference: "Loi 2026", notes: null,
  proration_method: "calendar_days", rounding_unit: 1, rounding_mode: "nearest", taxable_rounding_unit: null,
  income_tax_bands: [{ up_to: null, rate_pct: 0 }], tax_abatements: [], family_reductions: [], family_max_dependents: null,
  contributions: [{ code: "CNSS", label: "Caisse nationale", organism: null, employee_rate_pct: 5.5, employer_rate_pct: 16,
    base_floor: null, employee_ceiling: 600000, employer_ceiling: null, deductible_from_tax: true,
    payable_account_code: null, employer_account_code: null, sort_order: 0 }],
});

describe("contrôle d'un brouillon de règles de paie avant enregistrement", () => {
  it("accepte une version complète", () => {
    expect(payrollRuleDraftIssues(base())).toEqual([]);
  });

  it("nomme chaque valeur que la base refuserait", () => {
    const v = base();
    v.country_code = "B"; v.rounding_unit = 0; v.family_max_dependents = 40;
    v.contributions = [
      { ...v.contributions[0], code: "", label: " " },
      { ...v.contributions[0], code: "CNSS AT", employee_rate_pct: 120, employer_ceiling: 0 },
      { ...v.contributions[0], code: "cnss at" },
    ];
    expect(payrollRuleDraftIssues(v)).toEqual([
      "Code pays : deux lettres (ex. BF)",
      "Arrondi des montants : doit être supérieur à 0",
      "Nombre maximal de charges : entre 1 et 30",
      "Cotisation 1 : code obligatoire (lettres, chiffres, . _ -, sans espace)",
      "Cotisation 1 : libellé obligatoire",
      "Cotisation 2 : code obligatoire (lettres, chiffres, . _ -, sans espace)",
      "Cotisation 2 : taux salarié entre 0 et 100 %",
      "Cotisation 2 : plafond part patronale supérieur à 0 ou vide",
      "Cotisation 3 : code obligatoire (lettres, chiffres, . _ -, sans espace)",
    ]);
  });

  it("refuse deux cotisations de même code", () => {
    const v = base();
    v.contributions = [v.contributions[0], { ...v.contributions[0], code: "cnss" }];
    expect(payrollRuleDraftIssues(v)).toEqual(["Cotisation 2 : code « CNSS » déjà utilisé dans la version"]);
  });

  it("refuse un nombre non lisible", () => {
    const v = base();
    v.contributions = [{ ...v.contributions[0], employer_rate_pct: Number.NaN }];
    expect(payrollRuleDraftIssues(v)).toEqual(["Cotisation 1 : taux employeur entre 0 et 100 %"]);
  });
});
