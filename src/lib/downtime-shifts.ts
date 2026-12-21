import type { DowntimeEvent } from "@/api/downtime";

export type ShiftCode = "Q1" | "Q2";
export type ShiftWindow = { code: ShiftCode; startsAt: Date; endsAt: Date };
export type ShiftEventPortion = { event: DowntimeEvent; startsAt: Date; endsAt: Date; seconds: number; continuesFromPrevious: boolean; continuesToNext: boolean };

/** Quart en cours. Avant 6 h, c'est celui de nuit commencé la veille. */
export function currentShift(now = new Date()): { day: string; code: ShiftCode } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < 6 ? 1 : 0));
  return { day: localDayValue(start), code: now.getHours() >= 6 && now.getHours() < 18 ? "Q1" : "Q2" };
}

export function shiftWindow(day: string, code: ShiftCode): ShiftWindow | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [year, month, date] = day.split("-").map(Number);
  const startsAt = new Date(year, month - 1, date, code === "Q1" ? 6 : 18, 0, 0, 0);
  if (Number.isNaN(startsAt.getTime()) || startsAt.getFullYear() !== year || startsAt.getMonth() !== month - 1 || startsAt.getDate() !== date) return null;
  return { code, startsAt, endsAt: new Date(startsAt.getTime() + 12 * 60 * 60 * 1000) };
}

/** Intersects unique source events with a shift; a carried event is shown once as a portion. */
export function portionsForShift(events: DowntimeEvent[], window: ShiftWindow): ShiftEventPortion[] {
  return events.flatMap(event => {
    const sourceStart = new Date(event.started_at).getTime();
    const sourceEnd = event.ended_at ? new Date(event.ended_at).getTime() : Date.now();
    if (!Number.isFinite(sourceStart) || !Number.isFinite(sourceEnd) || sourceEnd <= sourceStart) return [];
    const startsAt = new Date(Math.max(sourceStart, window.startsAt.getTime()));
    const endsAt = new Date(Math.min(sourceEnd, window.endsAt.getTime()));
    if (endsAt <= startsAt) return [];
    return [{ event, startsAt, endsAt, seconds: Math.floor((endsAt.getTime() - startsAt.getTime()) / 1000),
      continuesFromPrevious: sourceStart < window.startsAt.getTime(), continuesToNext: sourceEnd > window.endsAt.getTime() }];
  }).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

function localDayValue(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
