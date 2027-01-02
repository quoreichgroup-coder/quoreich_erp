import { lazyValue } from "@/i18n/lazy-value";
import { tr } from "@/i18n";
/*
 * Risques et conformité (V113) : logique pure partagée par les écrans, alignée sur la base.
 * Criticité = probabilité × impact comparée aux seuils de la société (risk_settings) ; résiduel = après contrôles.
 */

export type RiskStatus = "identified" | "assessed" | "treating" | "accepted" | "closed";
export type RiskLevel = "low" | "medium" | "high" | "critical";
export type Treatment = "avoid" | "reduce" | "transfer" | "accept";
export type ControlStatus = "not_tested" | "effective" | "partially_effective" | "deficient" | "not_applicable";
export type TestResult = "pass" | "partial" | "fail" | "not_applicable";
export type IssueStatus = "open" | "in_progress" | "closed";
type Tone = "success" | "warning" | "error" | "info" | "neutral";

export interface RiskSettings { scale_max: number; medium_from: number; high_from: number; critical_from: number; appetite_score: number | null; review_days: number | null }
export const DEFAULT_RISK_SETTINGS: RiskSettings = { scale_max: 5, medium_from: 5, high_from: 10, critical_from: 15, appetite_score: null, review_days: null };

export const RISK_STATUS = lazyValue((): Record<RiskStatus, [Tone, string]> => ({
  identified: ["neutral", tr("grc:risk_status.identified")], assessed: ["info", tr("grc:risk_status.assessed")], treating: ["warning", tr("grc:risk_status.treating")], accepted: ["neutral", tr("grc:risk_status.accepted")], closed: ["success", tr("grc:risk_status.closed")],
}));
export const RISK_LEVEL = lazyValue((): Record<RiskLevel, [Tone, string]> => ({
  low: ["success", tr("grc:level.low")], medium: ["info", tr("grc:level.medium")], high: ["warning", tr("grc:level.high")], critical: ["error", tr("grc:level.critical")],
}));
export const TREATMENT = lazyValue((): Record<Treatment, string> => ({ avoid: tr("grc:treatment.avoid"), reduce: tr("grc:treatment.reduce"), transfer: tr("grc:treatment.transfer"), accept: tr("grc:treatment.accept") }));
export const CONTROL_STATUS = lazyValue((): Record<ControlStatus, [Tone, string]> => ({
  not_tested: ["neutral", tr("grc:control_status.not_tested")], effective: ["success", tr("grc:control_status.effective")], partially_effective: ["warning", tr("grc:control_status.partially_effective")],
  deficient: ["error", tr("grc:control_status.deficient")], not_applicable: ["neutral", tr("grc:control_status.not_applicable")],
}));
export const TEST_RESULT = lazyValue((): Record<TestResult, [Tone, string]> => ({
  pass: ["success", tr("grc:test_result.pass")], partial: ["warning", tr("grc:test_result.partial")], fail: ["error", tr("grc:test_result.fail")], not_applicable: ["neutral", tr("grc:control_status.not_applicable")],
}));
export const ISSUE_STATUS = lazyValue((): Record<IssueStatus, [Tone, string]> => ({ open: ["error", tr("grc:issue_status.open")], in_progress: ["warning", tr("grc:issue_status.in_progress")], closed: ["success", tr("grc:risk_status.closed")] }));
export const SEVERITY: Record<RiskLevel, [Tone, string]> = RISK_LEVEL;
export const FREQUENCY = lazyValue((): Record<string, string> => ({ monthly: tr("grc:frequency.monthly"), quarterly: tr("grc:frequency.quarterly"), semiannual: tr("grc:frequency.semiannual"), annual: tr("grc:frequency.annual") }));

export function riskLevel(score: number | null | undefined, s: RiskSettings): RiskLevel | null {
  if (score == null) return null;
  if (score >= s.critical_from) return "critical";
  if (score >= s.high_from) return "high";
  if (score >= s.medium_from) return "medium";
  return "low";
}

export interface RiskLike { likelihood: number; impact: number; residual_likelihood: number | null; residual_impact: number | null; status: RiskStatus;
  treatment?: Treatment | null; review_date?: string | null; last_assessed_at?: string | null }

/** Score retenu : le résiduel quand il est évalué, sinon l'inhérent. */
export const netScore = (r: RiskLike) => (r.residual_likelihood != null && r.residual_impact != null ? r.residual_likelihood * r.residual_impact : r.likelihood * r.impact);

/** Carte de chaleur : cellule [impact][probabilité] → nombre de risques non clôturés (lignes de l'impact le plus fort au plus faible). */
export function heatMap(risks: RiskLike[], max: number, residual: boolean): number[][] {
  const m = Array.from({ length: max }, () => Array.from({ length: max }, () => 0));
  for (const r of risks) {
    if (r.status === "closed") continue;
    const l = residual ? r.residual_likelihood : r.likelihood, i = residual ? r.residual_impact : r.impact;
    if (l == null || i == null || l < 1 || i < 1 || l > max || i > max) continue;
    m[max - i][l - 1] += 1;
  }
  return m;
}

/** Risques non clôturés cotés hors de l'échelle actuelle (échelle réduite depuis) : absents de la carte, donc à signaler et à réévaluer. */
export const outOfScale = (risks: RiskLike[], max: number, residual: boolean) => risks.filter((r) => r.status !== "closed"
  && Math.max((residual ? r.residual_likelihood : r.likelihood) ?? 0, (residual ? r.residual_impact : r.impact) ?? 0) > max).length;

/** Au-delà de l'appétence (score retenu) et ni accepté ni clôturé : doit être traité. */
export const aboveAppetite = (r: RiskLike, s: RiskSettings) => s.appetite_score != null && r.status !== "closed" && r.status !== "accepted" && netScore(r) > s.appetite_score;

export const isOverdue = (date: string | null | undefined, today: string) => Boolean(date && date < today);

/** Taux de conformité : contrôles efficaces / contrôles actifs applicables ; null sans contrôle. */
export function complianceRate(controls: { status: ControlStatus; is_active: boolean }[]): number | null {
  const applicable = controls.filter((c) => c.is_active && c.status !== "not_applicable");
  if (applicable.length === 0) return null;
  return Math.round((applicable.filter((c) => c.status === "effective").length / applicable.length) * 1000) / 10;
}
