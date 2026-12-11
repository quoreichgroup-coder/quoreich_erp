import type { AssetPlanRow } from "@/hooks/use-asset-read";

export type AssetDepreciationGranularity = "month" | "year";

/** Consultation only: keep the server's accounting values, grouping charges by calendar year and origin. */
export function buildAssetDepreciationView(rows: readonly AssetPlanRow[], granularity: AssetDepreciationGranularity): AssetPlanRow[] {
  const ordered = [...rows].sort((a, b) => a.period.localeCompare(b.period)
    || (a.origin === b.origin ? 0 : a.origin === "posted" ? -1 : 1));
  if (granularity === "month") return ordered;

  const groups = new Map<string, AssetPlanRow>();
  for (const row of ordered) {
    const year = row.period.slice(0, 4);
    const key = `${year}:${row.origin}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { ...row, period: year });
    } else {
      group.depreciationCharge += row.depreciationCharge;
      group.accumulatedDep = row.accumulatedDep;
      group.closingNBV = row.closingNBV;
    }
  }
  return [...groups.values()];
}
