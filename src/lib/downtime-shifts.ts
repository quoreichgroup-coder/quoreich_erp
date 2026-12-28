import type { DowntimeMaster, DowntimeShift } from "@/lib/downtime-master";
import { siteNow } from "@/lib/downtime-stops";

const previousDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
/** Une fin égale ou antérieure au début tombe le lendemain. */
const overnight = (shift: DowntimeShift) => shift.end_time <= shift.start_time;

/** Quart en cours sur l'un des sites, à l'heure du site ; à défaut le premier quart actif, aujourd'hui. */
export function currentShift(master: Pick<DowntimeMaster, "shifts" | "sites">, now = new Date()): { day: string; shift_id: string } {
  const active = master.shifts.filter((shift) => shift.active);
  const local = (shift: DowntimeShift) => siteNow(master.sites.find((site) => site.id === shift.site_id)?.timezone ?? "UTC", now);
  for (const shift of active) {
    const [day, time] = local(shift).split("T");
    const start = shift.start_time.slice(0, 5), end = shift.end_time.slice(0, 5);
    // Avant l'heure de fin d'un quart de nuit, on est encore dans celui commencé la veille.
    const shiftDay = overnight(shift) ? (time >= start ? day : time < end ? previousDay(day) : "") : time >= start && time < end ? day : "";
    if (shiftDay && shiftDay >= shift.valid_from && shiftDay <= (shift.valid_to ?? "9999-12-31")) return { day: shiftDay, shift_id: shift.id };
  }
  return { day: (active[0] ? local(active[0]) : now.toISOString()).slice(0, 10), shift_id: active[0]?.id ?? "" };
}

/** Bornes du quart à l'heure du site, comparables aux heures d'un arrêt (« 2026-03-02T18:00 »). */
export function shiftBounds(day: string, shift: DowntimeShift): { from: string; until: string } {
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return { from: `${day}T${shift.start_time.slice(0, 5)}`, until: `${overnight(shift) ? next : day}T${shift.end_time.slice(0, 5)}` };
}
