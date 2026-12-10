import type { PayrollRuleVersion } from "@/hooks/use-payroll-rules";

// Mirrors the CHECK constraints of payroll_rule_versions / payroll_contributions and the
// checks of save_payroll_rule_version: the database stays the authority, this only names the
// field before the round trip (the on-premise API used to answer with a generic message).
const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pct = (v: unknown) => finite(v) && v >= 0 && v <= 100;
const positiveOrEmpty = (v: unknown) => v == null || (finite(v) && v > 0);

export function payrollRuleDraftIssues(v: PayrollRuleVersion): string[] {
  const issues: string[] = [];
  if (!/^[A-Z]{2}$/.test(v.country_code ?? "")) issues.push("Code pays : deux lettres (ex. BF)");
  if (!/^[A-Z]{3}$/.test(v.currency_code ?? "")) issues.push("Devise : trois lettres (ex. XOF)");
  if (!v.effective_from) issues.push("Date d’effet obligatoire");
  if (!(finite(v.rounding_unit) && v.rounding_unit > 0)) issues.push("Arrondi des montants : doit être supérieur à 0");
  if (!positiveOrEmpty(v.taxable_rounding_unit)) issues.push("Arrondi de la base imposable : supérieur à 0 ou vide");
  const maxDependents = v.family_max_dependents;
  if (maxDependents != null && !(finite(maxDependents) && maxDependents >= 1 && maxDependents <= 30)) {
    issues.push("Nombre maximal de charges : entre 1 et 30");
  }
  const seen = new Set<string>();
  v.contributions.forEach((c, i) => {
    const n = `Cotisation ${i + 1}`;
    const code = (c.code ?? "").trim().toUpperCase();
    if (!CODE.test(code)) issues.push(`${n} : code obligatoire (lettres, chiffres, . _ -, sans espace)`);
    else if (seen.has(code)) issues.push(`${n} : code « ${code} » déjà utilisé dans la version`);
    seen.add(code);
    const label = (c.label ?? "").trim();
    if (label.length < 1 || label.length > 120) issues.push(`${n} : libellé obligatoire`);
    if (!pct(c.employee_rate_pct)) issues.push(`${n} : taux salarié entre 0 et 100 %`);
    if (!pct(c.employer_rate_pct)) issues.push(`${n} : taux employeur entre 0 et 100 %`);
    if (c.base_floor != null && !(finite(c.base_floor) && c.base_floor >= 0)) issues.push(`${n} : plancher de base positif ou vide`);
    if (!positiveOrEmpty(c.employee_ceiling)) issues.push(`${n} : plafond part salariale supérieur à 0 ou vide`);
    if (!positiveOrEmpty(c.employer_ceiling)) issues.push(`${n} : plafond part patronale supérieur à 0 ou vide`);
  });
  return issues;
}
