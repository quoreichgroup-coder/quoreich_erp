import { describe, expect, it } from "vitest";
import { byJournal, byMonth, overall, type BaselineRow } from "@/lib/gl-automation";

const rows: BaselineRow[] = [
  { month: "2026-11", journal_code: "VT", origin: "generated", entries: 8 },
  { month: "2026-11", journal_code: "OD", origin: "manual", entries: 2 },
  { month: "2026-12", journal_code: "OD", origin: "manual", entries: 1 },
  { month: "2026-12", journal_code: "OD", origin: "recurring", entries: 1 },
  { month: "2026-12", journal_code: "OD", origin: "reversal", entries: 2 },
];

describe("mesure de base de la saisie (WP31)", () => {
  it("part manuelle par mois, triée par mois", () => {
    expect(byMonth(rows).map((g) => [g.key, g.total, g.manual, g.manualShare])).toEqual([["2026-11", 10, 2, 20], ["2026-12", 4, 1, 25]]);
  });
  it("part manuelle par journal sur la période", () => {
    const od = byJournal(rows).find((g) => g.key === "OD")!;
    expect(od).toMatchObject({ total: 6, manual: 3, recurring: 1, reversal: 2, manualShare: 50 });
  });
  it("ensemble, et aucune écriture : part non calculée plutôt que 0 %", () => {
    expect(overall(rows)).toMatchObject({ total: 14, manual: 3 });
    expect(overall([]).manualShare).toBeNull();
  });
  it("les nombres reçus en texte (bigint) sont additionnés", () => {
    expect(overall([{ month: "2026-12", journal_code: "OD", origin: "manual", entries: "3" as unknown as number }]).manual).toBe(3);
  });
});
