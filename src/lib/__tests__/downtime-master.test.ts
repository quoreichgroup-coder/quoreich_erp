import { describe, expect, it } from "vitest";
import { formatBreaks, parseBreaks, reasonTree, shiftMinutes, type DowntimeReason } from "../downtime-master";

describe("données de base Downtime", () => {
  it("compte la présence d'un quart de nuit, pauses déduites, même à cheval sur minuit", () => {
    expect(shiftMinutes({ start_time: "18:00", end_time: "06:00", breaks: [{ start: "23:50", end: "00:20" }] })).toBe(690);
    expect(shiftMinutes({ start_time: "06:00", end_time: "06:00", breaks: [] })).toBe(1440);
  });
  it("lit les pauses et refuse une plage illisible plutôt que de l'oublier", () => {
    const breaks = [{ start: "12:00", end: "12:30" }, { start: "15:00", end: "15:10" }];
    expect(parseBreaks("12:00-12:30, 15:00 – 15:10")).toEqual(breaks);
    expect(parseBreaks(formatBreaks(breaks))).toEqual(breaks);
    expect(parseBreaks("")).toEqual([]);
    expect(parseBreaks("12h-13h")).toBeNull();
    expect(parseBreaks("12:00-25:30")).toBeNull();
  });
  it("range chaque motif sous sa catégorie et sa famille", () => {
    const reason = (id: string, parent_id: string | null, level: 1 | 2 | 3) => ({ id, code: id, parent_id, level }) as DowntimeReason;
    expect(reasonTree([reason("Z1", "B", 3), reason("C", null, 1), reason("B", "A", 2), reason("A", null, 1)]).map((r) => r.id)).toEqual(["A", "B", "Z1", "C"]);
  });
});
