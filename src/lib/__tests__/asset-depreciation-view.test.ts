import { describe, expect, it } from "vitest";
import type { AssetPlanRow } from "@/hooks/use-asset-read";
import { buildAssetDepreciationView } from "../asset-depreciation-view";

const rows: AssetPlanRow[] = [
  { period: "2027-03", openingNBV: 700, depreciationCharge: 100, accumulatedDep: 600, closingNBV: 600, origin: "forecast" },
  { period: "2026-12", openingNBV: 1000, depreciationCharge: 100, accumulatedDep: 300, closingNBV: 900, origin: "posted" },
  { period: "2028-01", openingNBV: 600, depreciationCharge: 100, accumulatedDep: 700, closingNBV: 500, origin: "forecast" },
  { period: "2027-02", openingNBV: 800, depreciationCharge: 100, accumulatedDep: 500, closingNBV: 700, origin: "forecast" },
  { period: "2027-01", openingNBV: 900, depreciationCharge: 100, accumulatedDep: 400, closingNBV: 800, origin: "posted" },
];

describe("Lecture du plan d’amortissement", () => {
  it("sépare les années civiles et les origines, conserve les bornes et ne somme que la dotation", () => {
    expect(buildAssetDepreciationView(rows, "year")).toEqual([
      { period: "2026", openingNBV: 1000, depreciationCharge: 100, accumulatedDep: 300, closingNBV: 900, origin: "posted" },
      { period: "2027", openingNBV: 900, depreciationCharge: 100, accumulatedDep: 400, closingNBV: 800, origin: "posted" },
      { period: "2027", openingNBV: 800, depreciationCharge: 200, accumulatedDep: 600, closingNBV: 600, origin: "forecast" },
      { period: "2028", openingNBV: 600, depreciationCharge: 100, accumulatedDep: 700, closingNBV: 500, origin: "forecast" },
    ]);
  });

  it("ordonne la consultation mensuelle sans modifier les lignes du serveur", () => {
    const snapshot = structuredClone(rows);
    expect(buildAssetDepreciationView(rows, "month").map(row => row.period)).toEqual([
      "2026-12", "2027-01", "2027-02", "2027-03", "2028-01",
    ]);
    expect(rows).toEqual(snapshot);
  });

  it("garde un plan vide sans fabriquer de valeurs", () => {
    expect(buildAssetDepreciationView([], "year")).toEqual([]);
  });
});
