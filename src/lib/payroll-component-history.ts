/** V179 : lecture de l'historique avant / après d'une rubrique de paie (journal écrit par la base). */
export type PayrollComponentChange = { before: unknown; after: unknown };
export type PayrollComponentHistoryRow = {
  seq: number; component_id: string; component_code: string; action: "created" | "updated";
  changes: Record<string, PayrollComponentChange>; changed_by: string | null; changed_at: string;
};

export const COMPONENT_FIELD_LABELS: Record<string, string> = {
  code: "Code", label: "Libellé", kind: "Nature", calculation_method: "Mode de calcul", amount: "Montant / taux",
  cap: "Plafond", effective_from: "Début de validité", effective_to: "Fin de validité", gl_account_code: "Compte",
  printable: "Imprimée sur le bulletin", active: "Active", sort_order: "Ordre", taxable: "Imposable",
  subject_employee_social: "Cotisation salariale", subject_employer_social: "Cotisation employeur",
  prorated: "Proratisée", tax_exempt_pct: "Exonération (%)", tax_exempt_cap: "Plafond d'exonération",
  priority: "Priorité", base_code: "Base", formula: "Formule", scale: "Barème", scale_mode: "Mode du barème",
};

const KIND: Record<string, string> = { earning: "Gain", deduction: "Retenue", employer_charge: "Charge employeur" };
const METHOD: Record<string, string> = {
  fixed: "Montant fixe", percent_base: "Pourcentage d'une base", quantity_rate: "Quantité × taux", scale: "Barème", formula: "Formule",
};

export function formatComponentValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (field === "kind") return KIND[String(value)] ?? String(value);
  if (field === "calculation_method") return METHOD[String(value)] ?? String(value);
  if (typeof value === "number") return value.toLocaleString("fr-FR");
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
