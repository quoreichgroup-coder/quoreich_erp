import { tr } from "@/i18n";
import type { DocumentPdf } from "@/lib/document-pdf";
import { CONDITION_LABEL, ORDER_STATUS_LABEL, personName, PRIORITY_LABEL, type MaintenanceOrder } from "@/lib/maintenance";

/*
 * Audit approfondi du module Maintenance (20/12/2026), corrections de l'écran : M-02, M-06, M-23.
 */

/** M-06 : même action + même contenu = même demande, quelle que soit l'ordre des clés. */
export function requestKey(action: string, data: Record<string, unknown>): string {
  return `${action}:${stableJson(data)}`;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * M-06 : identifiant d'idempotence d'une écriture. Un double clic, ou un nouvel essai après une coupure réseau, renvoie
 * le même request_id : la base rend alors la réponse déjà enregistrée au lieu de refaire l'action. Une écriture
 * réussie libère l'identifiant ; la même saisie refaite ensuite est une nouvelle demande. Un contenu modifié est une
 * autre clé, donc une autre demande.
 */
export class RequestIds {
  private readonly ids = new Map<string, string>();
  constructor(private readonly make: () => string = () => crypto.randomUUID()) {}

  idFor(key: string): string {
    let id = this.ids.get(key);
    if (!id) { id = this.make(); this.ids.set(key, id); }
    return id;
  }

  done(key: string): void { this.ids.delete(key); }
}

/**
 * M-02 : choix de l'opération confirmée. Une seule opération : elle est proposée d'office. Plusieurs : le choix est
 * obligatoire (la base refuse un temps sans opération sur un ordre qui en a plusieurs, V400). Aucune : temps sur
 * l'ordre entier.
 */
export function confirmOperationChoice(order: Pick<MaintenanceOrder, "operations">): { required: boolean; initial: string } {
  const ops = order.operations;
  if (ops.length === 1) return { required: true, initial: ops[0].id };
  return { required: ops.length > 1, initial: "" };
}

const num = (n: number | null | undefined, digits = 2) =>
  Number(n ?? 0).toLocaleString("fr-FR", { maximumFractionDigits: digits });
const dateFr = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
};

/**
 * M-23 : bon de travail imprimable (en-tête / lignes / pied), avec les cadres de signature d'une intervention.
 * Pièce interne : ni identification fiscale, ni coordonnées bancaires, ni montant en lettres.
 */
export function workOrderDocument(o: MaintenanceOrder, currency: string): Omit<DocumentPdf, "company"> {
  const t = (key: string) => tr(`maintenance:audit.${key}`);
  const rows: string[][] = [];
  for (const op of o.operations) {
    rows.push([t("kind_operation"), `${op.seq}. ${op.description}`, op.work_center_code ?? "",
      `${num(op.planned_hours)} h`, `${num(op.actual_hours)} h`]);
    for (const k of op.checks ?? []) {
      const result = k.result === "pass" ? t("check_pass") : k.result === "fail" ? t("check_fail") : "________";
      const value = k.measured_value != null ? ` ${num(k.measured_value, 4)}${k.unit ? ` ${k.unit}` : ""}` : "";
      rows.push([t("kind_check"), `   ${k.label}`, "", "", `${result}${value}`]);
    }
  }
  for (const m of o.materials) {
    const unit = m.unit ? ` ${m.unit}` : "";
    rows.push([t("kind_part"), `${m.item_code} ${m.item_name}`, m.warehouse_name,
      `${num(m.planned_quantity)}${unit}`, `${num(Number(m.issued_quantity) - Number(m.returned_quantity))}${unit}`]);
  }
  for (const s of o.extra?.services ?? []) {
    rows.push([t("kind_service"), `${s.description}${s.supplier_name ? ` (${s.supplier_name})` : ""}`, "", num(s.quantity), ""]);
  }
  if (rows.length === 0) rows.push(["", t("no_line"), "", "", ""]);

  const planned = o.operations.reduce((s, op) => s + Number(op.planned_hours), 0);
  const actual = o.operations.reduce((s, op) => s + Number(op.actual_hours), 0);
  const footer: [string, string, boolean?][] = [
    [t("planned_hours"), `${num(planned)} h`],
    [t("actual_hours"), `${num(actual)} h`],
  ];
  if (o.extra) {
    footer.push([t("planned_cost"), `${num(o.extra.costs.planned_total, 0)} ${currency}`]);
    footer.push([t("actual_cost"), `${num(o.extra.costs.actual_total, 0)} ${currency}`, true]);
  }
  const notes = [
    o.description ? `${t("description")} : ${o.description}` : null,
    o.closing_notes ? `${t("closing")} : ${o.closing_notes}${o.equipment_condition ? ` (${CONDITION_LABEL[o.equipment_condition]})` : ""}` : null,
    o.cancel_reason ? `${t("cancelled")} : ${o.cancel_reason}` : null,
  ].filter(Boolean).join("\n");

  return {
    title: t("print_title"),
    fileName: `ordre-de-travail-${o.number}`,
    subtitle: o.title,
    issuerTaxDetails: false,
    bankDetails: false,
    amountInWords: false,
    draft: o.status === "draft",
    header: [
      [t("number"), o.number],
      [t("equipment"), `${o.equipment_code} — ${o.equipment_name}`],
      [t("status"), ORDER_STATUS_LABEL[o.status]],
      [t("priority"), PRIORITY_LABEL[o.priority]],
      [t("notification"), o.notification_number ?? "—"],
      [t("planned_start"), dateFr(o.planned_start)],
      [t("planned_end"), dateFr(o.extra?.planned_end)],
      [t("section"), o.extra?.analytic_code ?? "—"],
      [t("prepared_by"), personName(o.created_by_name)],
    ],
    columns: [
      { label: t("col_kind") }, { label: t("col_label") }, { label: t("col_place") },
      { label: t("col_planned"), align: "right" }, { label: t("col_actual"), align: "right" },
    ],
    rows,
    footer,
    notes: notes || null,
    signatures: [t("sign_prepared"), t("sign_done"), t("sign_accepted")],
  };
}
