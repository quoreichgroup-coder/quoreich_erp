import type { TFunction } from "i18next";
import { duration } from "@/lib/downtime-stops";
import { formatNumber } from "@/lib/locale-format";

/** Indicateurs provisoires des arrêts (V434). Les minutes viennent de la base ; l'écran ne recalcule aucune disponibilité. */
export type DowntimeMeasures = {
  opening: number; scheduled: number; flow: number; minor: number; unscheduled: number; unknown: number; required: number; retained: number;
  coverage: number | null; availability: number | null; availability_low: number | null; availability_high: number | null; status: "ok" | "unknown" | "no_required";
};
export type DowntimeReportPoint = DowntimeMeasures & { id: string; line_id: string; code: string; name: string; line_code: string; site_code: string; stops: number };
/** Mesure d'une ligne par ses goulots (V567). `undesignated` : minutes sans aucun goulot désigné, comptées sans preuve. */
export type DowntimeLineMeasure = DowntimeMeasures & { id: string; code: string; name: string; undesignated: number; bottlenecks: string[] };
export type DowntimeCause = {
  reason_id: string | null; code: string | null; name: string | null; category: string | null; time_element: "scheduled" | "unscheduled" | "flow";
  minutes: number; minor_minutes: number; stops: number;
};
/** Performance, Qualité et TRS (V569), calculés en base. Sans taux, `status` dit pourquoi. */
export const OEE_RATES = ["performance", "quality", "oee"] as const;
export type DowntimeOee = Record<(typeof OEE_RATES)[number], number | null> & {
  status: "ok" | "no_required" | "unproven" | "without_times" | "no_rate" | "no_confirmation" | "no_net_time" | "shared" | "no_bottleneck" | "several_bottlenecks";
  required: number; net: number; planned: number; good: number; without_times: number; no_rate: number;
};
export type DowntimeOeeIssue = {
  kind: "without_times" | "shared" | "no_rate" | "off_shift" | "over_100"; point_id: string; point_code: string; line_code: string; count: number | null; minutes: number | null;
  confirmation_id: string | null; started: string | null; ended: string | null; order_id?: string; order_number?: string;
};
export type DowntimeOeeReport = {
  basis: "lines" | "point"; totals: DowntimeOee & { computable: number; parts: number };
  points: (DowntimeOee & { id: string; line_id: string })[]; lines: (DowntimeOee & { id: string })[];
  days: (DowntimeOee & { day: string })[]; issues_total: number; issues: DowntimeOeeIssue[];
};
export type DowntimeReportData = {
  tenant_id: string; from: string; to: string; as_of: string; provisional: true;
  rules: { minor_stop_minutes: number; include_minor_stops: boolean; check_grace_minutes: number; exclude_scheduled: boolean; line_rule: "any_bottleneck" | "all_bottlenecks" };
  /** `line_totals` est nul quand un point est choisi : un point seul ne dit rien de sa ligne. */
  line_totals: DowntimeMeasures | null; lines: (DowntimeLineMeasure & { site_code: string })[];
  totals: DowntimeMeasures; points: DowntimeReportPoint[]; days: (DowntimeMeasures & { day: string })[]; pareto: DowntimeCause[];
  /** Absent tant que la société n'a pas activé le TRS, ou sans module Production. */
  oee?: DowntimeOeeReport;
  counts: { started: number; active: number; ended: number; open: number; to_qualify: number; mean_minutes: number | null };
};
export type DowntimeContributions = {
  tenant_id: string; total: number; minutes: number;
  stops: { id: string; number: string; status: "OPEN" | "CLOSED"; point_code: string; line_code: string; started: string; ended: string | null; minutes: number }[];
};
export type ReportFilter = { from: string; to: string; site_id: string; line_id: string; point_id: string; shift_id: string };

export const percentText = (value: number) => `${formatNumber(value, { maximumFractionDigits: 2 })}\u00a0%`;
/** Un chiffre si tout est prouvé, deux bornes s'il manque des preuves, sinon « Non calculable ». */
export function availabilityText(measures: DowntimeMeasures, t: TFunction<"downtime">): string {
  if (measures.availability !== null) return percentText(measures.availability);
  if (measures.availability_low === null || measures.availability_high === null) return t("notCalculable");
  return t("report.range", { low: percentText(measures.availability_low), high: percentText(measures.availability_high) });
}

/** Le taux tel que la base le rend, même au-delà de 100 % ; sinon la raison de son absence. */
export function oeeText(oee: DowntimeOee | undefined, rate: (typeof OEE_RATES)[number], t: TFunction<"downtime">): string {
  const value = oee?.[rate] ?? null;
  return value === null ? t("notCalculable") : percentText(value);
}
export const oeeWhy = (oee: DowntimeOee, t: TFunction<"downtime">): string =>
  oee.status === "ok" && (oee.performance ?? 0) > 100 ? t("oee.over") : t(`oee.status.${oee.status}`, { count: oee.without_times });

/** Les goulots employés dans le calcul, ou ce qui manque pour calculer. */
export function bottleneckText(line: Pick<DowntimeLineMeasure, "bottlenecks" | "undesignated">, t: TFunction<"downtime">): string {
  return [line.bottlenecks.join(", "), line.undesignated > 0 && t("lines.undesignated", { time: duration(line.undesignated) })].filter(Boolean).join(" · ") || "—";
}

/** Les sept derniers jours, aujourd'hui compris. */
export function lastSevenDays(today = new Date()): ReportFilter {
  const day = (back: number) => new Date(today.getTime() - today.getTimezoneOffset() * 60000 - back * 86400000).toISOString().slice(0, 10);
  return { from: day(6), to: day(0), site_id: "", line_id: "", point_id: "", shift_id: "" };
}

/** Part et cumul de chaque cause, sur le total des minutes affichées ; la base les rend de la plus longue à la plus courte. */
export function paretoRows(causes: DowntimeCause[]) {
  const total = causes.reduce((sum, cause) => sum + cause.minutes, 0);
  let running = 0;
  return causes.map((cause) => {
    running += cause.minutes;
    return { ...cause, key: `${cause.reason_id ?? "none"}-${cause.time_element}`, share: (cause.minutes / total) * 100,
      cumulative: (running / total) * 100, width: (cause.minutes / causes[0].minutes) * 100 };
  });
}
