import { describe, expect, it } from "vitest";
import {
  hasLiveFinalConfirmation, hourVariances, maintenanceKpis, orderActions, overdueOrders, parsePositive, remainingHours, returnable,
  reversibleConfirmations,
  type MaintenanceConfirmation, type MaintenanceNotification, type MaintenanceOrderSummary,
} from "../maintenance";

const confirmation = (over: Partial<MaintenanceConfirmation>): MaintenanceConfirmation => ({
  id: "c1", operation_id: null, work_date: "2026-12-01", hours: 2, is_final: false, technician_name: "T", notes: null,
  reversal_of: null, created_at: "2026-12-01T08:00:00Z", ...over,
});
const order = (over: Partial<MaintenanceOrderSummary>): MaintenanceOrderSummary => ({
  id: "o1", number: "OTM-2026-0001", title: "Fuite", status: "draft", priority: "medium", equipment_id: "e1", equipment_code: "EQ1",
  equipment_name: "Compresseur", notification_number: null, planned_start: null, created_by: "u1", created_by_name: "A",
  created_at: "2026-12-01", closed_at: null, version: 1, planned_hours: 0, actual_hours: 0, parts_value: 0, ...over,
});
const all = Object.fromEntries(["notify", "plan", "release", "execute", "close"].map((c) => [`maintenance.${c}`, true]));

describe("maintenance — règles d'écran", () => {
  it("l'auteur ne libère pas son ordre quand la séparation des tâches est active", () => {
    const draft = { status: "draft" as const, created_by: "u1", confirmations: [] };
    expect(orderActions(draft, "u1", all, true)).toMatchObject({ release: false, releaseBlockedBySod: true, edit: true });
    expect(orderActions(draft, "u2", all, true)).toMatchObject({ release: true, releaseBlockedBySod: false });
    expect(orderActions(draft, "u1", all, false).release).toBe(true);
    expect(orderActions(draft, "u2", {}, true)).toMatchObject({ release: false, edit: false, cancel: false });
  });

  it("la clôture exige une confirmation finale non contre-passée", () => {
    const final = confirmation({ id: "f", is_final: true });
    expect(hasLiveFinalConfirmation([final])).toBe(true);
    expect(hasLiveFinalConfirmation([final, confirmation({ id: "r", hours: -2, reversal_of: "f" })])).toBe(false);
    const running = { status: "in_progress" as const, created_by: "u1" };
    expect(orderActions({ ...running, confirmations: [final] }, "u1", all, true).close).toBe(true);
    expect(orderActions({ ...running, confirmations: [] }, "u1", all, true).close).toBe(false);
    expect(reversibleConfirmations([final, confirmation({ id: "r", hours: -2, reversal_of: "f" }), confirmation({ id: "x" })])
      .map((c) => c.id)).toEqual(["x"]);
  });

  it("le reste d'une opération terminée est nul, même si le réel est sous le prévu", () => {
    const op = { id: "op1", planned_hours: 10, actual_hours: 7 };
    const final = confirmation({ id: "f", operation_id: "op1", hours: 7, is_final: true });
    const left = (confirmations: MaintenanceConfirmation[], status: "in_progress" | "technically_closed" = "in_progress") =>
      remainingHours({ status, confirmations }, op);
    expect(left([confirmation({ operation_id: "op1", hours: 7 })])).toBe(3);
    expect(left([final])).toBe(0);
    expect(left([{ ...final, operation_id: "op2" }])).toBe(3);
    expect(left([final, confirmation({ id: "r", operation_id: "op1", hours: -7, reversal_of: "f" })])).toBe(3);
    expect(left([], "technically_closed")).toBe(0);
    expect(remainingHours({ status: "in_progress", confirmations: [] }, { ...op, actual_hours: 12 })).toBe(0);
  });

  it("lit les saisies françaises et refuse le reste", () => {
    expect(parsePositive("1,5")).toBe(1.5);
    expect(parsePositive(" 2 ")).toBe(2);
    expect(parsePositive("0")).toBeNull();
    expect(parsePositive("1,234")).toBeNull();
    expect(parsePositive("-1")).toBeNull();
    expect(parsePositive("abc")).toBeNull();
    expect(returnable({ issued_quantity: 3, returned_quantity: 1 })).toBe(2);
  });

  it("indicateurs, retards et écarts d'heures", () => {
    const orders = [
      order({ id: "a", status: "draft", planned_start: "2026-11-30" }),
      order({ id: "b", status: "in_progress", actual_hours: 1.5, parts_value: 10 }),
      order({ id: "c", status: "technically_closed", planned_hours: 2, actual_hours: 3.25, parts_value: 5, planned_start: "2026-11-01" }),
      order({ id: "d", status: "cancelled", planned_start: "2026-11-01" }),
    ];
    const notifications = [{ status: "new" }, { status: "converted" }] as MaintenanceNotification[];
    expect(maintenanceKpis(orders, notifications)).toEqual({ open: 1, inProgress: 1, closed: 1, hours: 4.75, partsValue: 15, newNotifications: 1 });
    expect(overdueOrders(orders, "2026-12-10").map((o) => o.id)).toEqual(["a"]);
    expect(hourVariances(orders).map((o) => [o.id, o.variance])).toEqual([["c", 1.25]]);
  });
});
