import { describe, expect, it } from "vitest";
import { defaultNotificationType, desiredWindow, type MaintenanceNotificationType, type MaintenancePriorityDelay } from "@/lib/maintenance";

const type = (code: string, extra: Partial<MaintenanceNotificationType> = {}): MaintenanceNotificationType => ({
  id: code, code, name: code, category: "request", default_order_type: "corrective", breakdown_default: false, closes_with_order: true,
  is_default: false, active: true, sort_order: 0, version: 1, ...extra,
});

describe("types d'avis (V466)", () => {
  it("propose le type par défaut, sinon le premier type actif, jamais un type désactivé", () => {
    expect(defaultNotificationType([type("DEM"), type("PAN", { is_default: true })])?.code).toBe("PAN");
    expect(defaultNotificationType([type("DEM", { active: false }), type("PAN")])?.code).toBe("PAN");
    expect(defaultNotificationType([type("DEM", { active: false })])).toBeUndefined();
    expect(defaultNotificationType([])).toBeUndefined();
  });

  it("calcule les dates souhaitées à partir du constat, et rien sans délai paramétré", () => {
    const delays: MaintenancePriorityDelay[] = [{ priority: "urgent", start_days: 0, end_days: 2, version: 1 },
      { priority: "high", start_days: null, end_days: 7, version: 1 }];
    expect(desiredWindow("2026-12-30T08:15", "urgent", delays)).toEqual({ start: "2026-12-30", end: "2027-01-01" });
    expect(desiredWindow("2026-12-30T08:15", "high", delays)).toEqual({ start: null, end: "2027-01-06" });
    expect(desiredWindow("2026-12-30T08:15", "low", delays)).toBeNull();
    expect(desiredWindow("", "urgent", delays)).toBeNull();
  });
});
