import type { TFunction } from "i18next";
import type { DocumentPdf } from "@/lib/document-pdf";
import { availabilityText, bottleneckText, type DowntimeCause, type DowntimeLineMeasure, type DowntimeMeasures, type DowntimeReportPoint } from "@/lib/downtime-report";
import { shiftAddress, type ShiftKey, type ShiftStatus } from "@/lib/downtime-shifts";
import { duration, showSiteTime } from "@/lib/downtime-stops";
import { formatDate } from "@/lib/locale-format";

/** Rapport officiel (V566) : la somme des quarts approuvés d'une période. L'écran ne recalcule rien. */
export const OFFICIAL_SITUATIONS = ["", "PUBLISHED", "TO_REVISE", "WITHDRAWN"] as const;
export type OfficialSituation = (typeof OFFICIAL_SITUATIONS)[number];
export type OfficialScope = { site_id: string; line_id: string; from: string; to: string };
export type OfficialRules = { minor_stop_minutes: number; include_minor_stops: boolean; exclude_scheduled: boolean; shifts: number; line_rule?: "any_bottleneck" | "all_bottlenecks" };
/** `unmeasured` : quarts approuvés avant que la ligne soit mesurée. */
export type OfficialLine = DowntimeLineMeasure & { unmeasured: number };
export type OfficialContent = {
  timezone: string; totals: DowntimeMeasures; stops_total: number; shifts_total: number; points: (Omit<DowntimeReportPoint, "site_code"> & { line_id: string })[]; days: (DowntimeMeasures & { day: string })[];
  causes: DowntimeCause[]; rules: OfficialRules[];
  /** Absents des rapports publiés avant V567. */
  line_totals?: DowntimeMeasures | null; lines?: OfficialLine[];
  /** Durées inhabituelles : acceptées par quelqu'un, ou d'un arrêt encore ouvert (`ended` et `reason` vides). */
  long_stops: { number: string; point_code: string; started: string; ended: string | null; reason: string | null; actor: string | null }[];
};
export type OfficialRow = {
  id: string; number: string; status: "PUBLISHED" | "WITHDRAWN"; version: number; from_day: string; to_day: string; site_code: string; site_name: string;
  line_code: string | null; line_name: string | null; totals: DowntimeMeasures; line_totals: DowntimeMeasures | null; published_name: string | null; published_at: string; to_revise: boolean;
};
export type OfficialList = { tenant_id: string; total: number; to_revise: number; reports: OfficialRow[] };
export type OfficialShift = ShiftKey & { line_code: string; shift_code: string };
export type OfficialBlockers = {
  missing?: { total: number; shifts: (OfficialShift & { status: ShiftStatus })[] }; replaced?: OfficialShift[]; no_causes?: OfficialShift[];
  no_shift?: { id: string; code: string; name: string }[]; long_stops?: { id: string; number: string; point_code: string }[]; empty?: true; same_person?: true;
};
export type OfficialPreview = {
  tenant_id: string; content: OfficialContent; blockers: OfficialBlockers; seen: string;
  /** Rapport déjà publié pour ce périmètre : publier en fait une nouvelle version. */
  current: { id: string; number: string; version: number; unchanged: boolean } | null;
};
export type OfficialDetail = {
  tenant_id: string; id: string; number: string; status: OfficialRow["status"]; version: number; shown_version: number; from: string; to: string; site_id: string; line_id: string | null;
  site_code: string; site_name: string; line_code: string | null; line_name: string | null; content: OfficialContent; reason: string | null; published_name: string | null; published_at: string;
  withdrawn_name: string | null; withdrawn_at: string | null; withdraw_reason: string | null;
  versions: { version: number; published_name: string | null; published_at: string; reason: string | null }[];
  shifts: (OfficialShift & { revision: number; approved_name: string | null; changed: boolean; status: ShiftStatus; totals: Pick<DowntimeMeasures, "required" | "retained" | "unknown"> })[];
};
type T = TFunction<"downtime">;

/** Le mois précédent : la période qu'on publie presque toujours. */
export function lastMonth(today = new Date()): Pick<OfficialScope, "from" | "to"> {
  const day = (month: number, date: number) => new Date(Date.UTC(today.getFullYear(), today.getMonth() + month, date)).toISOString().slice(0, 10);
  return { from: day(-1, 1), to: day(0, 0) };
}
/** Un an au plus, la fin après le début. Une date en cours de frappe passe par des périodes absurdes : rien n'est demandé à la base. */
export const validPeriod = ({ from, to }: Pick<OfficialScope, "from" | "to">) => from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 365;
export const periodText = (from: string, to: string) => `${formatDate(from)} – ${formatDate(to)}`;
export const scopeText = (row: Pick<OfficialRow, "site_code" | "line_code">, t: T) => `${row.site_code} · ${row.line_code ?? t("shifts.allLines")}`;
export const officialStatus = (row: Pick<OfficialRow, "status"> & { to_revise: boolean }) => row.to_revise ? "TO_REVISE" as const : row.status;
export const causeText = (one: Pick<DowntimeCause, "code" | "name">, t: T) => one.code ? `${one.code} · ${one.name}` : t("stops.toQualify");
export const shiftLink = (shift: ShiftKey) => `/downtime/shifts?record=${shiftAddress(shift)}`;
export const ruleText = (rule: OfficialRules, t: T) => [t(rule.include_minor_stops ? "official.rules.minorIn" : "official.rules.minorOut", { minutes: rule.minor_stop_minutes }),
  t(rule.exclude_scheduled ? "official.rules.scheduledOut" : "official.rules.scheduledIn"), rule.line_rule && t(`lines.rules.${rule.line_rule}`), t("official.rules.shifts", { count: rule.shifts })].filter(Boolean).join(" · ");
export const officialBottlenecks = (line: OfficialLine, t: T) => [line.unmeasured > 0 && t("lines.unmeasured", { count: line.unmeasured }), bottleneckText(line, t)].filter(Boolean).join(" · ");
export const longText = (stop: OfficialContent["long_stops"][number], t: T) => `${stop.number} · ${stop.point_code} · ${showSiteTime(stop.started)} → ${showSiteTime(stop.ended)} · `
  + (stop.reason ? t("official.accepted", { name: stop.actor ?? "—", reason: stop.reason }) : t("official.stillOpen"));

/** Le rapport imprimé : la version affichée, avec ses points au centre, le total au pied, puis les causes et les réserves. */
export function officialDocument(report: OfficialDetail, t: T): Omit<DocumentPdf, "company"> {
  const { content } = report, measure = (key: "required" | "retained" | "unknown") => [t(`report.columns.${key}`), duration(content.totals[key])] as [string, string];
  const block = (title: string, lines: string[]) => lines.length > 0 ? `${title}\n${lines.join("\n")}` : "";
  return {
    title: t("official.document"), fileName: `${report.number}-v${report.shown_version}`, issuerTaxDetails: false, orientation: "landscape",
    subtitle: `${report.number} · ${t("official.version", { n: report.shown_version })}${report.status === "WITHDRAWN" ? ` · ${t("official.statuses.WITHDRAWN")}` : ""}`,
    header: [[t("report.columns.site"), `${report.site_code} · ${report.site_name}`], [t("report.columns.line"), report.line_code ? `${report.line_code} · ${report.line_name}` : t("shifts.allLines")],
      [t("official.columns.period"), periodText(report.from, report.to)], [t("official.columns.published"), `${report.published_name ?? "—"} · ${showSiteTime(report.published_at)}`],
      [t("tabs.shifts"), String(content.shifts_total)], [t("report.columns.stops"), String(content.stops_total)],
      ...(report.reason ? [[t("official.versionReason"), report.reason] as [string, string]] : []), ...(report.withdraw_reason ? [[t("official.withdrawReason"), report.withdraw_reason] as [string, string]] : [])],
    columns: [{ label: t("report.columns.point") }, ...(["required", "retained", "unknown", "stops", "availability"] as const).map((key) => ({ label: t(`report.columns.${key}`), align: "right" as const }))],
    rows: content.points.map((point) => [`${point.line_code} · ${point.code} · ${point.name}`, duration(point.required), duration(point.retained), duration(point.unknown), String(point.stops), availabilityText(point, t)]),
    footer: [measure("required"), measure("retained"), measure("unknown"), [t(content.line_totals ? "report.cards.availability" : "report.columns.availability"), availabilityText(content.totals, t), !content.line_totals],
      ...(content.line_totals ? [[t("lines.total"), availabilityText(content.line_totals, t), true] as [string, string, boolean]] : [])],
    notes: [block(t("lines.title"), (content.lines ?? []).map((line) => `${line.code} · ${line.name} : ${availabilityText(line, t)} · ${t("lines.bottlenecks")} : ${officialBottlenecks(line, t)}`)), block(t("report.pareto"), content.causes.map((one) => `${causeText(one, t)} : ${duration(one.minutes)}`)), block(t("official.rules.title"), content.rules.map((rule) => ruleText(rule, t))),
      block(t("official.longStops"), content.long_stops.map((stop) => longText(stop, t)))].filter(Boolean).join("\n\n") || null,
    signatures: [t("official.columns.published")],
  };
}
