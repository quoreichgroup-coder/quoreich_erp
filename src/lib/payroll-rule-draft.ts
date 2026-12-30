import type { PayrollRuleVersion } from "@/hooks/use-payroll-rules";

import { tr } from "@/i18n";
// Mirrors the CHECK constraints of payroll_rule_versions / payroll_contributions and the
// checks of save_payroll_rule_version: the database stays the authority, this only names the
// field before the round trip (the on-premise API used to answer with a generic message).
const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pct = (v: unknown) => finite(v) && v >= 0 && v <= 100;
const positiveOrEmpty = (v: unknown) => v == null || (finite(v) && v > 0);

export function payrollRuleDraftIssues(v: PayrollRuleVersion): string[] {
  const issues: string[] = [];
  if (!/^[A-Z]{2}$/.test(v.country_code ?? "")) issues.push(tr("hr:payroll_rule_draft.code_pays_deux_lettres_ex_bf"));
  if (!/^[A-Z]{3}$/.test(v.currency_code ?? "")) issues.push(tr("hr:payroll_rule_draft.devise_trois_lettres_ex_xof"));
  if (!v.effective_from) issues.push(tr("hr:payroll_rule_draft.date_d_effet_obligatoire"));
  if (!(finite(v.rounding_unit) && v.rounding_unit > 0)) issues.push(tr("hr:payroll_rule_draft.arrondi_des_montants_doit_etre_superieur"));
  if (!positiveOrEmpty(v.taxable_rounding_unit)) issues.push(tr("hr:payroll_rule_draft.arrondi_de_la_base_imposable_superieur"));
  const maxDependents = v.family_max_dependents;
  if (maxDependents != null && !(finite(maxDependents) && maxDependents >= 1 && maxDependents <= 30)) {
    issues.push(tr("hr:payroll_rule_draft.nombre_maximal_de_charges_entre_1"));
  }
  const seen = new Set<string>();
  v.contributions.forEach((c, i) => {
    const n = tr("hr:payroll_rule_draft.cotisation_v", { v: i + 1 });
    const code = (c.code ?? "").trim().toUpperCase();
    if (!CODE.test(code)) issues.push(tr("hr:payroll_rule_draft.n_code_required", { n }));
    else if (seen.has(code)) issues.push(tr("hr:payroll_rule_draft.n_code_code_deja_utilise_dans", { n: n, code: code }));
    seen.add(code);
    const label = (c.label ?? "").trim();
    if (label.length < 1 || label.length > 120) issues.push(tr("hr:payroll_rule_draft.n_libelle_obligatoire", { n: n }));
    if (!pct(c.employee_rate_pct)) issues.push(tr("hr:payroll_rule_draft.n_taux_salarie_entre_0_et", { n: n }));
    if (!pct(c.employer_rate_pct)) issues.push(tr("hr:payroll_rule_draft.n_employer_rate", { n }));
    if (c.base_floor != null && !(finite(c.base_floor) && c.base_floor >= 0)) issues.push(tr("hr:payroll_rule_draft.n_base_floor", { n }));
    if (!positiveOrEmpty(c.employee_ceiling)) issues.push(tr("hr:payroll_rule_draft.n_plafond_part_salariale_superieur_a", { n: n }));
    if (!positiveOrEmpty(c.employer_ceiling)) issues.push(tr("hr:payroll_rule_draft.n_plafond_part_patronale_superieur_a", { n: n }));
  });
  return issues;
}
