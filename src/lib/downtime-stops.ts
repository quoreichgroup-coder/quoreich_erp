import type { TFunction } from "i18next";
import type { DocumentPdf } from "@/lib/document-pdf";
import type { DowntimeReason } from "@/lib/downtime-master";
import { getFormatLocale } from "@/lib/locale-format";

/** Arrêts réels (V433). Les heures sont celles du site, à la minute (« 2026-03-02T08:00 »). */
export type DowntimePart = {
  from: string; until: string | null; minutes: number; reason_id: string | null; reason_code: string | null; reason_name: string | null;
  time_element: "scheduled" | "unscheduled" | "flow"; note: string | null;
  /** Le motif de cette part est une panne (V762). */
  breakdown?: boolean;
};
/** Classe de la machine en Maintenance ; null : non classée. */
export type MachineClass = "high" | "medium" | "low" | null;
/** Ce qui ne va pas entre un arrêt et son avis ; `waiting` : l'avis partira seul. */
export type NoticeGap = "missing" | "waiting" | "failed" | "rejected" | "other_machine" | "other_period" | "running" | "not_breakdown" | "end_missing" | "hours" | "cancelled_stop";
export type DowntimeStop = {
  id: string; number: string; status: "OPEN" | "CLOSED" | "CANCELLED"; version: number; point_id: string; point_code: string; point_name: string; line_code: string;
  timezone: string; equipment_code: string | null; started: string; ended: string | null; minutes: number; observation: string | null; cancel_reason: string | null;
  notice_number: string | null; notice_status: string | null; order_id: string | null; order_number: string | null; segments: DowntimePart[];
  /** Avis (V762) : `notice_id` et l'ordre manquent sans accès à la Maintenance. */
  notice_id?: string | null; notice_type?: string | null; notice_breakdown?: boolean | null; notice_end?: string | null; notice_created?: boolean | null;
  notice_gap?: NoticeGap | null; notice_error?: string | null; equipment_name?: string | null; criticality?: MachineClass;
  /** Au moins une part est une panne ; `own` : déclaré par la personne connectée. */
  breakdown?: boolean; own?: boolean;
  /** Durée au-delà du seuil de la société, que personne n'a acceptée ; `review` dit qui l'a fait. */
  to_review: boolean; review: { reason: string; actor: string | null; at: string } | null;
  /** Arrêt planifié de la Maintenance que celui-ci confirme : « CODE · Nom ». */
  shutdown: string | null;
};
export type DowntimePointState = {
  id: string; code: string; name: string; line_code: string; timezone: string; equipment_code: string | null; criticality?: MachineClass;
  state: "RUNNING" | "STOPPED" | "UNKNOWN"; state_since: string | null; open_stop: string | null;
};
type LineName = { id: string; code: string; name: string };
export type DowntimeRegister = {
  tenant_id: string; total: number; open: number; to_qualify: number; to_review: number; lines_without_shift: LineName[]; lines_without_bottleneck: LineName[]; limit: number; offset: number; stops: DowntimeStop[]; points: DowntimePointState[];
};
/** Arrêt planifié par la Maintenance sur un point (V568) : proposé, jamais déclaré d'office. `near_number` : un autre arrêt couvre déjà ces jours. */
export type DowntimePlan = {
  shutdown_id: string; code: string; name: string; start_date: string; end_date: string; orders: string[]; point_id: string; point_code: string; point_name: string; line_code: string;
  equipment_code: string; stop_id: string | null; stop_number: string | null; near_number: string | null; situation: "TODO" | "LATE" | "OTHER" | "DONE";
};
export type DowntimeGap = {
  kind: Exclude<NoticeGap, "waiting"> | "notice_without_stop" | "no_object" | "not_classified" | "two_points"; stop_id: string | null; stop_number: string | null;
  notice_id?: string | null; notice_number: string | null; notice_type: string | null; equipment_code: string | null; equipment_name: string | null; criticality: MachineClass;
  point_code: string; started: string | null; detail: string | null;
};
export type DowntimeGaps = { tenant_id: string; total: number; gaps: DowntimeGap[] };
/** `available` est faux sans accès à la Maintenance ou si le module est inactif. */
export type DowntimePlans = { tenant_id: string; available: boolean; total: number; late: number; plans: DowntimePlan[] };
export type DowntimeStopDetail = {
  tenant_id: string; stop: DowntimeStop; off_shift_minutes: number;
  shifts: { code: string; name: string; day: string; from: string; until: string; minutes: number }[];
  history: { version: number; action: string; actor: string | null; at: string; reason: string | null; started: string; ended: string | null }[];
};
/** Constat de marche : heure observée et heure de saisie, à l'heure du site. Un constat retiré reste lisible. */
export type DowntimeCheck = {
  id: string; observed: string; recorded: string; actor: string | null; reason: string | null;
  withdrawn: string | null; withdrawn_by: string | null; withdraw_reason: string | null;
};
/** Droits de la personne connectée ; la base refuse de toute façon ce qui n'est pas permis. */
export type DowntimeRights = { observe: boolean; declare: boolean; correct: boolean; notify: boolean; approve: boolean; export: boolean };
/** Part en cours de saisie ; la fin de la dernière est toujours celle de l'arrêt. */
export type PartDraft = { until: string; reason_id: string; note: string };

/** Heure actuelle du site, au format d'un champ date-heure. */
export function siteNow(timezone: string, at = new Date()): string {
  return at.toLocaleString("sv-SE", { timeZone: timezone, hour12: false }).slice(0, 16).replace(" ", "T");
}
/** Affichage d'une heure de site, sans la convertir dans le fuseau du navigateur. */
export function showSiteTime(value: string | null): string {
  return value ? new Date(`${value.slice(0, 16)}:00Z`).toLocaleString(getFormatLocale(), { timeZone: "UTC", dateStyle: "short", timeStyle: "short" }) : "—";
}
export function duration(minutes: number): string {
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

/** « PAN · AVM-2027-0001 » : le type dit ce que la Maintenance a reçu. */
export const noticeLabel = (one: { notice_type?: string | null; notice_number: string | null }) => [one.notice_type, one.notice_number].filter(Boolean).join(" · ");

export const partDrafts = (stop: DowntimeStop): PartDraft[] =>
  stop.segments.map((part) => ({ until: part.until ?? "", reason_id: part.reason_id ?? "", note: part.note ?? "" }));
/** Coupe la dernière part : sa fin devient à saisir, la nouvelle va jusqu'à la reprise. */
export const splitLast = (parts: PartDraft[]): PartDraft[] =>
  [...parts.slice(0, -1), { ...parts[parts.length - 1], until: "" }, { until: "", reason_id: "", note: "" }];
export const partsPayload = (parts: PartDraft[]) =>
  parts.map((part, index) => index === parts.length - 1 ? { reason_id: part.reason_id, note: part.note } : part);

/** Motifs employables sur un point, plus ceux que l'arrêt porte déjà même s'ils sont devenus inactifs. */
export function reasonsFor(reasons: DowntimeReason[], pointId: string, carried: (string | null)[] = []): DowntimeReason[] {
  return reasons.filter((reason) => reason.level === 3
    && (carried.includes(reason.id) || (reason.active && (reason.point_ids.length === 0 || reason.point_ids.includes(pointId)))));
}

/** Une ligne par part : la somme des minutes exportées est la durée des arrêts, sans double compte. */
export function exportRows(stops: DowntimeStop[]) {
  return stops.flatMap((stop) => stop.segments.map((part) => ({
    number: stop.number, line: stop.line_code, point: stop.point_code, equipment: stop.equipment_code ?? "", status: stop.status,
    start: part.from.replace("T", " "), end: (part.until ?? "").replace("T", " "), minutes: part.minutes,
    reason: part.reason_code ? `${part.reason_code} · ${part.reason_name}` : "", timeElement: part.time_element,
    observation: part.note ?? stop.observation ?? "", notice: noticeLabel(stop),
  })));
}

/** L'arrêt imprimé : ce qui est arrêté, quand, et chaque part avec son motif ; la durée au pied. */
export function stopDocument(detail: DowntimeStopDetail, t: TFunction<"downtime">): Omit<DocumentPdf, "company"> {
  const { stop } = detail;
  const reason = (part: DowntimePart) => part.reason_code ? `${part.reason_code} · ${part.reason_name}` : t("stops.toQualify");
  return {
    title: t("stops.document"), fileName: `arret-${stop.number}`, issuerTaxDetails: false, subtitle: `${stop.number} · ${t(`stops.statuses.${stop.status}`)}`,
    header: [[t("stops.columns.line"), stop.line_code], [t("stops.columns.point"), `${stop.point_code} · ${stop.point_name}`], [t("stops.columns.equipment"), stop.equipment_code ?? "—"],
      [t("stops.columns.start"), showSiteTime(stop.started)], [t("stops.columns.end"), showSiteTime(stop.ended)], [t("stops.columns.notice"), [noticeLabel(stop), stop.order_number].filter(Boolean).join(" · ") || "—"],
      ...(stop.shutdown ? [[t("planned.label"), stop.shutdown] as [string, string]] : [])],
    columns: [{ label: t("stops.columns.start") }, { label: t("stops.columns.end") }, { label: t("stops.columns.duration"), align: "right" }, { label: t("stops.columns.reason") }, { label: t("stops.columns.timeElement") }, { label: t("stops.note") }],
    rows: stop.segments.map((part) => [showSiteTime(part.from), showSiteTime(part.until), duration(part.minutes), reason(part), t(`master.elements.${part.time_element}`), part.note ?? ""]),
    footer: [[t("stops.offShift"), duration(detail.off_shift_minutes)], [t("stops.columns.duration"), duration(stop.minutes), true]],
    notes: [stop.observation, stop.cancel_reason && t("stops.cancelledFor", { reason: stop.cancel_reason })].filter(Boolean).join("\n") || null,
  };
}
