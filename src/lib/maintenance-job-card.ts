/**
 * Maintenance après MVP, lot E5 (V442) : job card, la fiche que le technicien emporte sur le terrain.
 * Quatre zones (informations, mesures et heures, opérations, fournitures et signatures), cases vides à remplir à la main,
 * aucun coût (décision D-D). Structure reprise du modèle fourni par le propriétaire, sans marque tierce.
 */
import { tr } from "@/i18n";
import { ORDER_STATUS_LABEL, PRIORITY_LABEL, type MaintenanceOrder } from "@/lib/maintenance";
import { personLabel } from "@/lib/maintenance-technicians";

/** Réponse de `read_job_card` : ce que le détail de l'ordre ne donne pas. */
export interface JobCardData {
  order_id: string;
  location: { code: string; name: string; path: string } | null;
  plan: { code: string; name: string; due_date: string | null } | null;
  breakdown: { start: string | null; end: string | null } | null;
  counters: { code: string; label: string; kind: string; unit: string | null; last_value: number | null; last_reading_at: string | null }[];
  /** Nom de la personne affectée, par identifiant d'opération. */
  assignees: Record<string, string>;
}

export interface JobCardOperation {
  seq: string; description: string; instructions: string | null; workCenter: string; person: string;
  planned: string; people: string; perPerson: string; already: string | null; checks: string[];
}
export interface JobCardModel {
  title: string; number: string; heading: string; subtitle: string; fileName: string;
  info: [string, string][];
  counters: [string, string, string, string, string][];
  times: [string, string][];
  operations: JobCardOperation[];
  supplies: [string, string, string, string][];
  comments: string | null;
  signatures: [string, string];
  /** Libellés déjà traduits : le module PDF, chargé à part, n'importe pas l'i18n (premier écran). */
  labels: Record<JobCardLabel, string>;
  edited: string;
}

export const JOB_CARD_LABELS = ["zone1", "zone2", "zone3", "zone4", "counter_code", "counter", "unit", "last_date", "last_value", "new_value", "no_counter", "op", "operation", "work_center", "person", "planned", "people", "per_person", "actual", "check_result", "supply", "warehouse", "planned_qty", "issued", "comments", "date"] as const;
export type JobCardLabel = (typeof JOB_CARD_LABELS)[number];

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:job_card.${key}`, vars);
const hours = (n: number | null | undefined) =>
  n == null || !Number.isFinite(Number(n)) ? "" : Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const day = (v: string | null | undefined) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("fr-FR");
};
const stamp = (v: string | null | undefined) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : `${d.toLocaleDateString("fr-FR")} ${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
};

/** Nombre de personnes saisi : vide = non précisé (null), entier de 1 à 99, sinon invalide (undefined). */
export function crewOf(v: string): number | null | undefined {
  const x = v.trim();
  if (x === "") return null;
  return /^\d{1,2}$/.test(x) && Number(x) >= 1 ? Number(x) : undefined;
}

/** Heures par personne = prévu ÷ nombre ; vide quand le nombre n'est pas précisé. */
export function perPerson(planned: number, crew: number | null | undefined): string {
  return crew && crew > 0 ? hours(Math.round((Number(planned) / crew) * 100) / 100) : "";
}

/** `warranty` (V460) : texte du bandeau de garantie, ou rien quand aucune garantie ne court. */
export function jobCardModel(o: MaintenanceOrder, card: JobCardData | null, warranty: string | null = null, permit: string | null = null): JobCardModel {
  const type = o.order_type ? t(`type_${o.order_type}`) : "";
  const analytic = o.extra?.analytic_code ? `${o.extra.analytic_code}${o.extra.analytic_name ? ` ${o.extra.analytic_name}` : ""}` : "";
  const location = card?.location ? `${card.location.code} (${card.location.path})` : "";
  const plan = card?.plan ? `${card.plan.code} ${card.plan.name}${card.plan.due_date ? ` / ${day(card.plan.due_date)}` : ""}` : "";
  const taskList = o.task_list_code ? `${o.task_list_code}${o.task_list_revision ? ` / ${o.task_list_revision}` : ""}` : "";
  const condition = o.extra ? (o.extra.requires_shutdown ? t("shutdown_required") : t("running")) : "";
  return {
    title: t("title"),
    number: o.number,
    heading: o.title,
    subtitle: [o.equipment_code, type, ORDER_STATUS_LABEL[o.status]].filter(Boolean).join(" | "),
    fileName: `${t("file")}-${o.number}`,
    info: [
      [t("order_type"), type], [t("status"), ORDER_STATUS_LABEL[o.status]], [t("priority"), PRIORITY_LABEL[o.priority]],
      [t("imputation"), analytic], [t("location"), location], [t("equipment"), `${o.equipment_code} ${o.equipment_name}`],
      [t("plan"), plan], [t("task_list"), taskList], [t("planned_start"), day(o.planned_start)],
      [t("planned_end"), day(o.extra?.planned_end)], [t("condition"), condition],
      ...(permit ? [[t("permit"), permit] as [string, string]] : []),
      ...(warranty ? [[t("warranty"), warranty] as [string, string]] : []),
    ],
    counters: (card?.counters ?? []).map((c) => [c.code, c.label, c.unit ?? "", stamp(c.last_reading_at),
      c.last_value == null ? "" : Number(c.last_value).toLocaleString("fr-FR", { maximumFractionDigits: 4 })]),
    times: [
      [t("work_start"), ""], [t("work_end"), ""],
      [t("breakdown_start"), stamp(card?.breakdown?.start)], [t("breakdown_end"), stamp(card?.breakdown?.end)],
    ],
    operations: o.operations.map((op) => {
      const name = card?.assignees?.[op.id];
      return {
        seq: String(op.seq).padStart(4, "0"), description: op.description, instructions: op.instructions ?? null,
        workCenter: op.work_center_code ?? "", person: name ? personLabel(name) : "",
        planned: hours(op.planned_hours), people: op.crew_size ? String(op.crew_size) : "",
        perPerson: perPerson(op.planned_hours, op.crew_size),
        // Décision D-E5-3 : la case reste vide ; le temps déjà saisi est seulement rappelé.
        already: Number(op.actual_hours) > 0 ? t("already", { hours: hours(op.actual_hours) }) : null,
        checks: (op.checks ?? []).map((k) => `${t("check", { label: k.label })}${k.unit ? ` (${k.unit})` : ""}`),
      };
    }),
    supplies: [
      ...o.materials.map((m): [string, string, string, string] => [`${m.item_code} ${m.item_name}`, m.warehouse_name,
        `${hours(m.planned_quantity)}${m.unit ? ` ${m.unit}` : ""}`,
        `${hours(Number(m.issued_quantity) - Number(m.returned_quantity))}${m.unit ? ` ${m.unit}` : ""}`]),
      ...(o.extra?.services ?? []).map((s): [string, string, string, string] =>
        [`${s.description}${s.supplier_name ? ` (${s.supplier_name})` : ""}`, "", hours(s.quantity), ""]),
    ],
    comments: o.description,
    signatures: [t("technician_sig"), t("supervisor_sig")],
    labels: Object.fromEntries(JOB_CARD_LABELS.map((k) => [k, t(k)])) as Record<JobCardLabel, string>,
    edited: t("edited", { date: new Date().toLocaleDateString("fr-FR") }),
  };
}
