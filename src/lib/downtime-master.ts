/** Données de base Downtime (V432) : formes rendues par `downtime_master` et règles d'affichage. */
export type DowntimeSite = { id: string; code: string; name: string; timezone: string; active: boolean };
export type DowntimeLine = { id: string; code: string; name: string; site_id: string; active: boolean; version: number };
export type DowntimeStopPoint = {
  id: string; code: string; name: string; line_id: string; work_center_id: string; equipment_code: string | null; equipment_name: string | null;
  bottleneck: boolean; valid_from: string; valid_to: string | null; active: boolean; version: number;
};
export type DowntimeReason = {
  id: string; code: string; name: string; parent_id: string | null; level: 1 | 2 | 3;
  time_element: "scheduled" | "unscheduled" | "flow" | null; breakdown?: boolean; point_ids: string[]; active: boolean; version: number;
};
export type DowntimeBreak = { start: string; end: string };
export type DowntimeShift = {
  id: string; code: string; name: string; site_id: string; line_id: string | null; calendar_id: string | null; start_time: string; end_time: string;
  breaks: DowntimeBreak[]; valid_from: string; valid_to: string | null; active: boolean; version: number;
};
export type DowntimeRules = {
  minor_stop_minutes: number; include_minor_stops: boolean; line_rule: "any_bottleneck" | "all_bottlenecks";
  late_entry_hours: number | null; reason_required: boolean; check_grace_minutes: number; exclude_scheduled: boolean;
  approval_second_person: boolean; approval_requires_proof: boolean; approval_requires_ack: boolean;
  /** Au-delà, la durée d'un arrêt est à vérifier avant un rapport officiel ; null : contrôle éteint. */
  long_stop_hours: number | null; publication_second_person: boolean;
  /** Alertes de la cloche (V601), en heures ; null : pas d'alerte. */
  alert_open_stop_hours: number | null; alert_shift_hours: number | null;
  /** Avis de maintenance (V762) : ce que fait une panne selon la classe de la machine. */
  notice_rules: Record<"high" | "medium" | "low" | "none", "auto" | "propose" | "none">;
  notice_delay_minutes: number; notice_link_hours: number; notice_gap_minutes: number; cancel_own_only: boolean;
  /** Performance, Qualité et TRS (V569), arrêtés au départ. */
  oee_enabled: boolean; version: number;
};
export type DowntimeMaster = {
  tenant_id: string; settings: DowntimeRules; oee_source?: { production: boolean; times_required: boolean }; sites: DowntimeSite[];
  work_centers: { id: string; code: string; name: string; site_id: string; active: boolean }[];
  calendars: { id: string; code: string; name: string; active: boolean }[];
  lines: DowntimeLine[]; points: DowntimeStopPoint[]; reasons: DowntimeReason[]; shifts: DowntimeShift[];
};

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** Durée d'une plage ; une fin égale ou antérieure au début tombe le lendemain. */
const span = (start: string, end: string) => (minutes(end) - minutes(start) + 1440) % 1440 || 1440;

/** Minutes de présence d'un quart, pauses déduites. */
export function shiftMinutes(shift: Pick<DowntimeShift, "start_time" | "end_time" | "breaks">): number {
  return span(shift.start_time, shift.end_time) - shift.breaks.reduce((sum, pause) => sum + span(pause.start, pause.end), 0);
}

/** « 12:00-12:30, 15:00-15:10 » → pauses ; null si une plage est illisible. */
export function parseBreaks(text: string): DowntimeBreak[] | null {
  const parts = text.split(/[,;\n]/).map((part) => part.trim()).filter(Boolean);
  const breaks = parts.map((part) => /^((?:[01]\d|2[0-3]):[0-5]\d)\s*[-–]\s*((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(part));
  return breaks.every(Boolean) ? breaks.map((match) => ({ start: match![1], end: match![2] })) : null;
}
export const formatBreaks = (breaks: DowntimeBreak[]) => breaks.map((pause) => `${pause.start}-${pause.end}`).join(", ");

/** Famille, puis ses catégories, puis leurs motifs. */
export function reasonTree(reasons: DowntimeReason[]): DowntimeReason[] {
  const under = (parent: string | null): DowntimeReason[] => reasons.filter((reason) => reason.parent_id === parent)
    .sort((a, b) => a.code.localeCompare(b.code)).flatMap((reason) => [reason, ...under(reason.id)]);
  return under(null);
}
