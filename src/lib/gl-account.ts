import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
/**
 * Attributs des comptes (V62, lot PC-1) : libellés dans la langue de l'utilisateur et contrôles identiques à la base
 * (default_gl_account_fields) pour un retour immédiat à la saisie.
 */

export const ACCOUNT_TYPES: [string, string][] = lazyValue((): [string, string][] => [
  ["asset", tr("gl:labels.type_asset")], ["liability", tr("gl:labels.type_liability")], ["equity", tr("gl:labels.type_equity")],
  ["expense", tr("gl:labels.type_expense")], ["revenue", tr("gl:labels.type_revenue")],
]);
export const POSTING_MODES: [string, string][] = lazyValue((): [string, string][] => [
  ["manual", tr("gl:labels.posting_manual")], ["automatic_only", tr("gl:labels.posting_automatic")], ["blocked", tr("gl:labels.posting_blocked")],
]);
export const ANALYTIC_POLICIES: [string, string][] = lazyValue((): [string, string][] => [
  ["", tr("gl:labels.analytic_by_rule")], ["required", tr("gl:labels.analytic_required")], ["optional", tr("gl:labels.analytic_optional")], ["forbidden", tr("gl:labels.analytic_forbidden")],
]);

export type AttributeDefinition = {
  id: string; key: string; label: string; data_type: "text" | "number" | "date" | "boolean" | "list";
  options: string[] | null; required: boolean; is_active: boolean;
};

export function defaultNormalBalance(type: string): "debit" | "credit" {
  return type === "asset" || type === "expense" ? "debit" : "credit";
}

/** Message d'erreur, ou null. Un compte de regroupement n'exige pas les attributs obligatoires. */
export function validateCustomAttributes(defs: AttributeDefinition[], values: Record<string, unknown>, isHeader = false): string | null {
  for (const d of defs.filter((x) => x.is_active)) {
    const v = values[d.key];
    const empty = v === undefined || v === null || (typeof v === "string" && v.trim() === "");
    if (empty) { if (d.required && !isHeader) return tr("gl:messages.attribute_required", { label: d.label }); continue; }
    if (d.data_type === "number" && typeof v !== "number") return tr("gl:messages.attribute_number", { label: d.label });
    if (d.data_type === "boolean" && typeof v !== "boolean") return tr("gl:messages.attribute_boolean", { label: d.label });
    if (d.data_type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return tr("gl:messages.attribute_date", { label: d.label });
    if (d.data_type === "list" && !(d.options ?? []).includes(String(v))) return tr("gl:messages.attribute_list", { label: d.label });
  }
  return null;
}
