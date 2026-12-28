import { describe, expect, it } from "vitest";
import type { DowntimeShift } from "../downtime-master";
import { currentShift, shiftBounds } from "../downtime-shifts";

const shift = (id: string, start_time: string, end_time: string, over: Partial<DowntimeShift> = {}): DowntimeShift => ({
  id, code: id, name: id, site_id: "z1", line_id: null, calendar_id: null, start_time, end_time, breaks: [], valid_from: "2026-01-01", valid_to: null, active: true, version: 1, ...over });
const sites = [{ id: "z1", code: "S1", name: "Usine", timezone: "Africa/Ouagadougou", active: true }, { id: "z2", code: "S2", name: "Dépôt", timezone: "Asia/Tokyo", active: true }];
const shifts = [shift("J", "06:00", "18:00"), shift("N", "18:00", "06:00")];

describe("quart en cours", () => {
  it.each([["2026-12-21T04:40Z", "2026-12-20", "N"], ["2026-12-21T06:00Z", "2026-12-21", "J"], ["2026-12-21T17:59Z", "2026-12-21", "J"],
    ["2026-12-21T18:00Z", "2026-12-21", "N"], ["2027-01-01T00:10Z", "2026-12-31", "N"]])("à %s : %s %s", (at, day, shift_id) => {
    expect(currentShift({ shifts, sites }, new Date(at))).toEqual({ day, shift_id });
  });
  it("suit l'heure du site, pas celle du navigateur", () => {
    expect(currentShift({ shifts: shifts.map((one) => ({ ...one, site_id: "z2" })), sites }, new Date("2026-12-21T20:00Z"))).toEqual({ day: "2026-12-21", shift_id: "N" });
  });
  it("ignore les quarts inactifs ou finis, et propose le premier hors horaire", () => {
    const old = [shift("A", "00:00", "00:00", { active: false }), shift("B", "00:00", "00:00", { valid_to: "2026-06-30" }), shift("J", "06:00", "14:00")];
    expect(currentShift({ shifts: old, sites }, new Date("2026-12-21T10:00Z")).shift_id).toBe("J");
    expect(currentShift({ shifts: [old[2]], sites }, new Date("2026-12-21T20:00Z"))).toEqual({ day: "2026-12-21", shift_id: "J" });
    expect(currentShift({ shifts: [], sites }, new Date("2026-12-21T20:00Z")).shift_id).toBe("");
  });
  it("finit le lendemain pour un quart de nuit", () => {
    expect(shiftBounds("2026-12-31", shifts[1])).toEqual({ from: "2026-12-31T18:00", until: "2027-01-01T06:00" });
    expect(shiftBounds("2026-12-31", shifts[0]).until).toBe("2026-12-31T18:00");
  });
});
