import { describe, expect, it } from "vitest";
import { currentShift, shiftWindow } from "../downtime-shifts";

describe("quart en cours", () => {
  it.each([["2026-12-21T04:40", "2026-12-20", "Q2"], ["2026-12-21T06:00", "2026-12-21", "Q1"], ["2026-12-21T17:59", "2026-12-21", "Q1"],
    ["2026-12-21T18:00", "2026-12-21", "Q2"], ["2027-01-01T00:10", "2026-12-31", "Q2"]])("à %s : %s %s", (at, day, code) => {
    const now = new Date(at), shift = currentShift(now), window = shiftWindow(shift.day, shift.code)!;
    expect(shift).toEqual({ day, code });
    expect(window.startsAt <= now && now < window.endsAt).toBe(true);
  });
});
