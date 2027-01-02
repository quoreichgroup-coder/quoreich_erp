/*
 * Notes de frais (V109) : logique pure, identique aux règles de la base, pour l'aperçu à l'écran.
 * La base reste juge : la soumission refuse ce que cet aperçu signale.
 */
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

export type ExpenseStatus = "draft" | "submitted" | "approved" | "rejected" | "posted" | "paid" | "cancelled";

// Libellés traduits à la lecture (langue courante) : `lazyValue` garde les appels inchangés.
export const EXPENSE_STATUS: Record<ExpenseStatus, [string, string]> = lazyValue<Record<ExpenseStatus, [string, string]>>(() => ({
  draft: ["neutral", tr("expenses:status.draft")], submitted: ["warning", tr("expenses:status.submitted")], approved: ["info", tr("expenses:status.approved")],
  rejected: ["error", tr("expenses:status.rejected")], posted: ["info", tr("expenses:status.posted")], paid: ["success", tr("expenses:status.paid")], cancelled: ["neutral", tr("expenses:status.cancelled")],
}));

const round2 = (n: number) => Math.round(n * 100) / 100;

/** TVA comprise dans un montant TTC : TTC × taux / (100 + taux), arrondie au centime ; HT = TTC − TVA. */
export function splitTtc(ttc: number, rate: number | null | undefined): { net: number; tax: number } {
  const tax = rate && rate > 0 ? round2((ttc * rate) / (100 + rate)) : 0;
  return { net: round2(ttc - tax), tax };
}

/** Choix « sans TVA » de la liste des codes : distinct du vide, qui reprend le code de la catégorie. */
export const NO_TAX = "none";
/** Code TVA appliqué à une dépense : celui de la ligne, sinon celui de la catégorie ; aucun si la ligne est dite sans TVA. */
export function effectiveTaxCode(chosen: string, categoryDefault: string | null | undefined): string {
  return chosen === NO_TAX ? "" : chosen || categoryDefault || "";
}

/** Décider d'une note : ni son auteur, ni une personne qui l'a modifiée, ni deux fois la même (règle de la base). */
export function mayDecide(r: { created_by: string | null; edited_by?: string[] | null; approvals: { status: string; decided_by: string | null }[] }, userId: string | undefined): boolean {
  return !!userId && r.created_by !== userId && !(r.edited_by ?? []).includes(userId) && !r.approvals.some((a) => a.status === "approved" && a.decided_by === userId);
}

export interface PolicyCategory { id: string; name: string; receipt_required_above: number | null; max_amount_per_line: number | null; is_active: boolean }
export interface PolicySettings { receipt_required_above: number | null; max_report_amount: number | null; late_submission_days: number | null }
export interface PolicyLine { expense_date: string; category_id: string | null; amount: number; receipt_ref: string | null; on_rate?: boolean }

/** Écarts aux règles de la société, dans les mêmes termes que le refus de la base. */
export function policyIssues(lines: PolicyLine[], categories: PolicyCategory[], settings: PolicySettings | null, today: string): string[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out: string[] = [];
  if (lines.length === 0) out.push(tr("expenses:policy.empty"));
  lines.forEach((l, i) => {
    const n = i + 1;
    const c = l.category_id ? byId.get(l.category_id) : undefined;
    if (!c) { out.push(tr("expenses:policy.missing_category", { n })); return; }
    if (!c.is_active) out.push(tr("expenses:policy.inactive_category", { n, name: c.name }));
    if (!(l.amount > 0)) out.push(tr("expenses:policy.amount_required", { n }));
    const seuil = c.receipt_required_above ?? settings?.receipt_required_above ?? null;
    // Indemnité au barème : forfait, pas de justificatif de montant (comme la base).
    if (!l.on_rate && seuil != null && l.amount >= seuil && !(l.receipt_ref ?? "").trim()) out.push(tr("expenses:policy.receipt_required", { n, threshold: seuil }));
    if (c.max_amount_per_line != null && l.amount > c.max_amount_per_line) out.push(tr("expenses:policy.over_category_cap", { n, name: c.name, cap: c.max_amount_per_line }));
    if (settings?.late_submission_days != null && l.expense_date) {
      const limit = new Date(today); limit.setDate(limit.getDate() - settings.late_submission_days);
      if (l.expense_date < limit.toISOString().slice(0, 10)) out.push(tr("expenses:policy.late", { n, days: settings.late_submission_days }));
    }
  });
  const total = lines.reduce((s, l) => s + (l.amount || 0), 0);
  if (settings?.max_report_amount != null && total > settings.max_report_amount) out.push(tr("expenses:policy.over_report_cap", { total, cap: settings.max_report_amount }));
  return out;
}

/** Totaux par clé (catégorie, salarié, mois) des notes retenues. */
export function sumBy<T>(rows: T[], key: (r: T) => string, amount: (r: T) => number): { label: string; amount: number; count: number }[] {
  const m = new Map<string, { amount: number; count: number }>();
  for (const r of rows) { const k = key(r) || "—"; const v = m.get(k) ?? { amount: 0, count: 0 }; v.amount += amount(r); v.count += 1; m.set(k, v); }
  return [...m.entries()].map(([label, v]) => ({ label, amount: round2(v.amount), count: v.count })).sort((a, b) => b.amount - a.amount);
}

/** Contre-valeur d'un montant en devise au cours saisi, arrondie au centime (comme la base). */
export function convert(original: number, rate: number): number {
  return round2(original * rate);
}
