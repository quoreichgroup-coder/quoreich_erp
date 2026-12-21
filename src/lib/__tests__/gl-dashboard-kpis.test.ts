import { describe, expect, it } from "vitest";
import { journalKpis, type KpiEntry } from "@/lib/gl-dashboard-kpis";

const e = (entry_date: string, status: string, debit: number, source = "manual"): KpiEntry =>
  ({ entry_date, status, source, lines: [{ debit }, { debit: 0 }] });

describe("journalKpis", () => {
  const entries = [
    e("2024-12-31", "posted", 1_000),          // exercice précédent : hors période
    e("2025-03-10", "posted", 250.5),
    e("2025-06-30", "posted", 100),
    e("2025-12-31", "posted", 9_999, "year_end_result"), // détermination du résultat : comptée, mais pas en mouvement
    e("2025-04-01", "reversed", 70),
    e("2023-01-01", "draft", 5),               // brouillon ancien : toujours à traiter
  ];
  const fy2025 = { start_date: "2025-01-01", end_date: "2025-12-31" };

  it("borne les écritures et les mouvements à l'exercice", () => {
    expect(journalKpis(entries, fy2025)).toEqual({ posted: 3, drafts: 1, movements: 350.5, reversed: 1 });
  });

  it("sans exercice, prend toutes les dates", () => {
    expect(journalKpis(entries, null)).toEqual({ posted: 4, drafts: 1, movements: 1_350.5, reversed: 1 });
  });
});
