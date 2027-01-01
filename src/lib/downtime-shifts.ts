import type { TFunction } from "i18next";
import type { DocumentPdf } from "@/lib/document-pdf";
import { formatBreaks, type DowntimeBreak } from "@/lib/downtime-master";
import { availabilityText, bottleneckText, type DowntimeLineMeasure, type DowntimeMeasures, type DowntimeReportPoint } from "@/lib/downtime-report";
import { duration, showSiteTime, type DowntimeRights } from "@/lib/downtime-stops";
import { formatDate } from "@/lib/locale-format";

/** Relevés de quart (V563). Un quart sans relevé est simplement « en cours » : rien n'existe en base avant le premier geste. */
export const SHIFT_STATUSES = ["OPEN", "SUBMITTED", "RETURNED", "APPROVED"] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];
export type ShiftRights = DowntimeRights & { reopen: boolean; publish: boolean };
export type ShiftKey = { line_id: string; day: string; shift_id: string };
export type ShiftFilter = { from: string; to: string; line_id: string; status: string };
export type ShiftRow = ShiftKey & {
  status: ShiftStatus; acknowledged: boolean; ended: boolean; unknown: number | null; stops: number | null; to_qualify: number | null; open: number | null;
  line_code: string; line_name: string; shift_code: string; shift_name: string;
};
export type ShiftList = { tenant_id: string; total: number; counts: Record<ShiftStatus, number>; shifts: ShiftRow[] };
export type ShiftStop = {
  id: string; number: string; status: "OPEN" | "CLOSED"; point_code: string; started: string; ended: string | null; minutes: number;
  observation: string | null; notice_number: string | null; carried_in: boolean; carried_out: boolean;
  parts: { from: string; until: string; reason_code: string | null; reason_name: string | null; time_element: string; note: string | null }[];
};
export type ShiftSheet = {
  line_code: string; line_name: string; site_code: string; shift_code: string; shift_name: string; day: string; from: string; until: string; ended: boolean; breaks: DowntimeBreak[];
  totals: DowntimeMeasures; points: DowntimeReportPoint[]; stops: ShiftStop[]; stops_total: number; stopped: number; to_qualify: number; seen: string;
  /** Mesure de la ligne ; absente des quarts approuvés avant V567. */
  line?: DowntimeLineMeasure | null;
  /** Présents seulement dans la photographie d'une approbation. */
  notes?: string | null; submitted_name?: string | null; approved_name?: string | null; acknowledged_name?: string | null;
};
export type ShiftBlocker = "no_shift" | "no_proof" | "no_reason" | "no_ack" | "same_person";
export type ShiftDetail = ShiftKey & {
  tenant_id: string; sheet: ShiftSheet | null; shown_revision: number | null; blockers: ShiftBlocker[]; same_submitter: boolean;
  record: null | {
    id: string; status: ShiftStatus; version: number; revision: number; notes: string | null; return_reason: string | null;
    submitted_name: string | null; submitted_at: string | null; acknowledged_name: string | null; acknowledged_at: string | null; ack_note: string | null;
    approved_name: string | null; approved_at: string | null;
  };
  revisions: { revision: number; approved_name: string | null; approved_at: string }[];
  history: { version: number; action: "save_notes" | "submit" | "acknowledge" | "approve" | "return" | "reopen"; actor: string | null; at: string; reason: string | null }[];
  /** Absent sans accès à la Maintenance. */
  maintenance?: {
    notices: { number: string; title: string; status: string; equipment_code: string; type_code?: string | null; breakdown?: boolean; order_number?: string | null }[];
    permits: { number: string; status: "draft" | "issued"; order_number: string; equipment_code: string; valid_to: string }[];
  };
};
type T = TFunction<"downtime">;

export const statusText = (row: { status: ShiftStatus; ended: boolean }, t: T) =>
  t(row.status === "OPEN" && row.ended ? "shifts.toSubmit" : `shifts.statuses.${row.status}`);

/** Ce qui reste à faire avant l'approbation ; un quart approuvé n'attend plus rien. */
export function todoText(row: ShiftRow, t: T): string {
  if (row.status === "APPROVED") return "";
  return [row.open ? t("shifts.todo.open", { n: row.open }) : "", row.to_qualify ? t("shifts.todo.qualify", { n: row.to_qualify }) : "",
    row.unknown ? t("shifts.todo.unknown", { time: duration(row.unknown) }) : ""].filter(Boolean).join(" · ");
}
export const reasonsText = (stop: ShiftStop, t: T) => [...new Set(stop.parts.map((part) => part.reason_name ?? t("stops.toQualify")))].join(", ");
export const carriedText = (stop: ShiftStop, t: T) => [stop.carried_in ? t("shifts.before") : "", stop.carried_out ? t("shifts.after") : ""].filter(Boolean).join(" · ");

/** Le relevé imprimé : ce qui est affiché, révision choisie comprise. Non approuvé, il porte le filigrane de brouillon. */
export function shiftDocument(detail: ShiftDetail, sheet: ShiftSheet, t: T): Omit<DocumentPdf, "company"> {
  const { record, shown_revision } = detail;
  const when = (value: string | null) => showSiteTime(value);
  const signed = (name: string | null | undefined, at: string | null | undefined) => name ? [name, at && when(at)].filter(Boolean).join(" · ") : "—";
  const frozen = shown_revision !== null;
  const approval = detail.revisions.find((one) => one.revision === shown_revision);
  const status = frozen ? t("shifts.statuses.APPROVED") : statusText({ status: record?.status ?? "OPEN", ended: sheet.ended }, t);
  // Une ancienne révision ne montre que ses propres signatures ; celles du relevé actuel parlent d'un autre moment.
  const current = !frozen || shown_revision === record?.revision && record.status === "APPROVED";
  const notes = frozen ? sheet.notes : record?.notes;
  return {
    title: t("shifts.document"), fileName: `releve-quart-${sheet.line_code}-${sheet.day}-${sheet.shift_code}`, issuerTaxDetails: false, draft: !frozen,
    subtitle: `${sheet.shift_code} · ${sheet.shift_name} · ${formatDate(sheet.day)}`,
    header: [[t("report.columns.line"), `${sheet.line_code} · ${sheet.line_name}`], [t("report.columns.site"), sheet.site_code],
      [t("shifts.hours"), `${when(sheet.from)} → ${when(sheet.until)}`], [t("shifts.breaks"), formatBreaks(sheet.breaks) || "—"],
      [t("shifts.columns.status"), frozen ? `${status} · ${t("shifts.revision", { n: shown_revision })}` : status],
      [t("shifts.submittedBy"), signed(frozen ? sheet.submitted_name : record?.submitted_name, current ? record?.submitted_at : null)],
      [t("shifts.acknowledgedBy"), signed(current ? record?.acknowledged_name : sheet.acknowledged_name, current ? record?.acknowledged_at : null)],
      [t("shifts.approvedBy"), signed(frozen ? sheet.approved_name : null, approval?.approved_at)]],
    columns: [{ label: t("stops.columns.number") }, { label: t("stops.columns.point") }, { label: t("stops.columns.start") }, { label: t("stops.columns.end") },
      { label: t("shifts.portion"), align: "right" }, { label: t("stops.columns.reason") }],
    rows: sheet.stops.map((stop) => [stop.number, stop.point_code, when(stop.started), when(stop.ended), duration(stop.minutes), [reasonsText(stop, t), carriedText(stop, t)].filter(Boolean).join(" · ")]),
    footer: [[t("shifts.cards.required"), duration(sheet.totals.required)], [t("shifts.cards.stopped"), duration(sheet.stopped)], [t("shifts.cards.unknown"), duration(sheet.totals.unknown)],
      ...(sheet.line ? [[t("lines.bottlenecks"), bottleneckText(sheet.line, t)] as [string, string]] : []), [t("shifts.cards.availability"), availabilityText(sheet.totals, t), !sheet.line],
      ...(sheet.line ? [[t("lines.one"), availabilityText(sheet.line, t), true] as [string, string, boolean]] : [])],
    notes: [notes ? `${t("shifts.notes")}\n${notes}` : "", sheet.stops_total > sheet.stops.length ? t("report.contributionsLimit", { shown: sheet.stops.length }) : ""].filter(Boolean).join("\n") || null, signatures: [t("shifts.submittedBy"), t("shifts.acknowledgedBy"), t("shifts.approvedBy")],
  };
}

/** Un quart dans l'adresse de la page. */
export const shiftAddress = (shift: ShiftKey) => `${shift.day}_${shift.line_id}_${shift.shift_id}`;
export function shiftFromAddress(value: string | null): ShiftKey | null {
  const [day, line_id, shift_id] = value?.split("_") ?? [];
  return shift_id ? { day, line_id, shift_id } : null;
}
/** Ce qui attend un geste : terminé et non soumis, soumis, ou renvoyé. */
export const awaits = (row: Pick<ShiftRow, "status" | "ended">) => row.status === "OPEN" ? row.ended : row.status !== "APPROVED";
