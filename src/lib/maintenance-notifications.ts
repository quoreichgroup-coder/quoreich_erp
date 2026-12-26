import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import type { DocumentPdf } from "@/lib/document-pdf";
import {
  eventLabel, NOTIFICATION_STATUS_LABEL, personName, PRIORITY_LABEL, type MaintenanceNotification, type MaintenanceNotificationDetail,
} from "@/lib/maintenance";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:notice_types.${key}`, values);
const two = (n: number) => String(n).padStart(2, "0");
/** Date d'un jour (AAAA-MM-JJ) en JJ/MM/AAAA, sans passer par un fuseau. */
const dateFr = (day: string) => day.slice(0, 10).split("-").reverse().join("/");
/** Instant en heure locale, JJ/MM/AAAA HH:MM : la pièce imprimée se lit sur le site, pas en temps universel. */
const moment = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** Arrêt de l'équipement d'un avis, en clair ; vide sans panne déclarée. */
export function breakdownText(n: Pick<MaintenanceNotification, "breakdown" | "breakdown_start" | "breakdown_end">): string {
  if (!n.breakdown || !n.breakdown_start) return "";
  return n.breakdown_end ? t("breakdown_closed", { start: moment(n.breakdown_start), end: moment(n.breakdown_end) })
    : t("breakdown_open", { start: moment(n.breakdown_start) });
}

/** Dates souhaitées d'un avis ; vide quand la société n'a pas de délai pour sa priorité. */
export function desiredText(n: Pick<MaintenanceNotification, "desired_start" | "desired_end">): string {
  if (!n.desired_start && !n.desired_end) return "";
  return `${n.desired_start ? dateFr(n.desired_start) : "—"} → ${n.desired_end ? dateFr(n.desired_end) : "—"}`;
}

/** Champs attendus et vides, en clair ; vide quand la fiche est complète ou l'avis déjà clos. */
export function missingText(n: Pick<MaintenanceNotification, "missing_fields" | "status">): string {
  if (n.status === "closed" || n.status === "rejected") return "";
  return (n.missing_fields ?? []).map((f) => t(`need_${f}`)).join(", ");
}

/** Avis imprimable : en-tête, historique en lignes, description et motifs en notes. */
export function notificationDocument(n: MaintenanceNotificationDetail): Omit<DocumentPdf, "company"> {
  const notes = [
    n.description ? `${t("field_description")} : ${n.description}` : null,
    n.rejection_reason ? `${t("field_rejection")} : ${n.rejection_reason}` : null,
    n.closing_note ? `${t("field_closing")} : ${n.closing_note}` : null,
  ].filter(Boolean).join("\n");
  const header: [string, string][] = [
    [t("field_number"), n.number],
    [t("column_type"), n.type_name ?? "—"],
    [t("field_status"), NOTIFICATION_STATUS_LABEL[n.status]],
    [t("field_priority"), PRIORITY_LABEL[n.priority]],
    [t("field_equipment"), `${n.equipment_code} — ${n.equipment_name}`],
    [t("field_location"), n.location_code ? `${n.location_code} — ${n.location_name ?? ""}` : "—"],
    [t("field_observed"), moment(n.observed_at)],
    [t("field_reported"), `${personName(n.reported_by_name)}, ${moment(n.reported_at)}`],
    [t("field_desired"), desiredText(n) || "—"],
    [t("field_stoppage"), breakdownText(n) || "—"],
    [t("field_symptom"), n.symptom_label ?? "—"],
    [t("field_cause"), n.cause_label ?? "—"],
    ...(n.detection_label ? [[tr("maintenance:reliability.detection"), n.detection_label] as [string, string]] : []),
    ...(n.activity_hours ? [[tr("maintenance:quick_work.minor_hours"), `${formatNumber(Number(n.activity_hours), { maximumFractionDigits: 2 })} h`] as [string, string]] : []),
    [t("field_order"), n.work_order_number ?? t("no_order")],
  ];
  return {
    title: t("print_title"),
    fileName: `avis-${n.number}`,
    subtitle: n.title,
    issuerTaxDetails: false,
    bankDetails: false,
    amountInWords: false,
    header,
    columns: [{ label: t("col_date") }, { label: t("col_actor") }, { label: t("col_event") }],
    rows: n.events.map((e) => [moment(e.occurred_at), personName(e.actor_name), eventLabel(e.action)]),
    footer: [],
    notes: notes || undefined,
  };
}

/** Colonnes de l'export de la liste des avis. */
export const notificationExportColumns = (): { key: string; header: string }[] => [
  { key: "number", header: t("field_number") }, { key: "type_name", header: t("column_type") },
  { key: "title", header: tr("maintenance:transactions.objet") }, { key: "equipment_code", header: t("field_equipment") },
  { key: "priority", header: t("field_priority") }, { key: "status", header: t("field_status") },
  { key: "reported_by_name", header: t("field_reported") }, { key: "reported_at", header: t("field_reported_at") },
  { key: "desired_start", header: t("export_desired_start") },
  { key: "desired_end", header: t("export_desired_end") },
  { key: "work_order_number", header: t("field_order") },
];

/** Avis cochés qu'une action groupée peut traiter : la base refuse le reste, autant ne pas le proposer. */
export function bulkNotificationTargets(chosen: MaintenanceNotification[], canPlan: boolean) {
  const ids = (keep: (n: MaintenanceNotification) => boolean) => (canPlan ? chosen.filter(keep).map((n) => n.id) : []);
  const open = (n: MaintenanceNotification) => n.status === "new" || n.status === "qualified";
  return {
    qualify: ids((n) => n.status === "new"),
    order: ids(open),
    reject: ids(open),
    // Une panne encore ouverte retient l'avis : la remise en service se donne d'abord.
    close: ids((n) => open(n) && !(n.breakdown && !n.breakdown_end)),
  };
}
