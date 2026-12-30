import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
/** V179 : lecture de l'historique avant / après d'une rubrique de paie (journal écrit par la base). */
export type PayrollComponentChange = { before: unknown; after: unknown };
export type PayrollComponentHistoryRow = {
  seq: number; component_id: string; component_code: string; action: "created" | "updated";
  changes: Record<string, PayrollComponentChange>; changed_by: string | null; changed_at: string;
};

export const COMPONENT_FIELD_LABELS: Record<string, string> = {
  get code() { return tr("hr:payroll_component_history.code"); }, get label() { return tr("hr:payroll_component_history.libelle"); }, get kind() { return tr("hr:payroll_component_history.kind"); }, get calculation_method() { return tr("hr:payroll_component_history.calculation_method"); }, get amount() { return tr("hr:payroll_component_history.montant_taux"); },
  get cap() { return tr("hr:payroll_component_history.plafond"); }, get effective_from() { return tr("hr:payroll_component_history.debut_de_validite"); }, get effective_to() { return tr("hr:payroll_component_history.fin_de_validite"); }, get gl_account_code() { return tr("hr:payroll_component_history.compte"); },
  get printable() { return tr("hr:payroll_component_history.imprimee_sur_le_bulletin"); }, get active() { return tr("hr:payroll_component_history.active"); }, get sort_order() { return tr("hr:payroll_component_history.ordre"); }, get taxable() { return tr("hr:payroll_component_history.imposable"); },
  get subject_employee_social() { return tr("hr:payroll_component_history.cotisation_salariale"); }, get subject_employer_social() { return tr("hr:payroll_component_history.cotisation_employeur"); },
  get prorated() { return tr("hr:payroll_component_history.proratisee"); }, get tax_exempt_pct() { return tr("hr:payroll_component_history.exoneration"); }, get tax_exempt_cap() { return tr("hr:payroll_component_history.plafond_d_exoneration"); },
  get priority() { return tr("hr:payroll_component_history.priorite"); }, get base_code() { return tr("hr:payroll_component_history.base"); }, get formula() { return tr("hr:payroll_component_history.formule"); }, get scale() { return tr("hr:payroll_component_history.bareme"); }, get scale_mode() { return tr("hr:payroll_component_history.mode_du_bareme"); },
};

const KIND: Record<string, string> = { get earning() { return tr("hr:payroll_component_history.gain"); }, get deduction() { return tr("hr:payroll_component_history.retenue"); }, get employer_charge() { return tr("hr:payroll_component_history.charge_employeur"); } };
const METHOD: Record<string, string> = {
  get fixed() { return tr("hr:payroll_component_history.montant_fixe"); }, get percent_base() { return tr("hr:payroll_component_history.pourcentage_d_une_base"); }, get quantity_rate() { return tr("hr:payroll_component_history.quantite_taux"); }, get scale() { return tr("hr:payroll_component_history.bareme"); }, get formula() { return tr("hr:payroll_component_history.formule"); },
};

export function formatComponentValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? tr("hr:payroll_component_history.oui") : tr("hr:payroll_component_history.non");
  if (field === "kind") return KIND[String(value)] ?? String(value);
  if (field === "calculation_method") return METHOD[String(value)] ?? String(value);
  if (typeof value === "number") return formatNumber(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) { const [y, m, d] = String(value).split("-"); return `${d}/${m}/${y}`; }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** Champs modifiés d'un événement, dans l'ordre du formulaire ; une création ne montre que les champs renseignés. */
export function describeComponentChanges(row: PayrollComponentHistoryRow) {
  const order = Object.keys(COMPONENT_FIELD_LABELS);
  return Object.entries(row.changes ?? {})
    .filter(([, c]) => row.action === "updated" || (c.after !== null && c.after !== undefined && c.after !== ""))
    .sort(([a], [b]) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999))
    .map(([field, c]) => ({
      field, label: COMPONENT_FIELD_LABELS[field] ?? field,
      before: formatComponentValue(field, c.before), after: formatComponentValue(field, c.after),
    }));
}
