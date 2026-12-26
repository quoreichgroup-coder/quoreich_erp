import { describe, expect, it } from "vitest";
import {
  callSkippable, calledCycles, closingBlock, cyclesInput, hasLiveFinalConfirmation, hourVariances, maintenanceKpis, orderActions, overdueOrders, parsePositive, planCycleChecks, plannedBreakdown, remainingHours, returnable, uncountedLoad,
  reversibleConfirmations,
  type MaintenanceConfirmation, type MaintenanceNotification, type MaintenanceOrderSummary, type MaintenancePlanCall, type MaintenancePlanningOrder, type MaintenanceTaskList,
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
    const draft = { status: "draft" as const, created_by: "u1", confirmations: [], operations: [] };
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
    expect(orderActions({ ...running, confirmations: [final], operations: [] }, "u1", all, true).close).toBe(true);
    expect(orderActions({ ...running, confirmations: [], operations: [] }, "u1", all, true).close).toBe(false);
    expect(reversibleConfirmations([final, confirmation({ id: "r", hours: -2, reversal_of: "f" }), confirmation({ id: "x" })])
      .map((c) => c.id)).toEqual(["x"]);
  });

  it("la clôture attend la fin de chaque opération, y compris celle ajoutée après libération", () => {
    const op = (id: string, seq: number, added = false) => ({ id, seq, description: id, planned_hours: 2, actual_hours: 3, added_after_release: added });
    const operations = [op("a", 10), op("b", 20), op("c", 30, true)];
    const f = (id: string) => confirmation({ id: `f-${id}`, operation_id: id, is_final: true });
    const left = (...confirmations: MaintenanceConfirmation[]) => closingBlock({ operations, confirmations })?.map((o) => o.seq) ?? null;
    expect(left()).toEqual([10, 20, 30]);
    expect(left(f("a"))).toEqual([20, 30]);
    expect(left(f("a"), f("b"))).toEqual([30]);
    expect(left(f("a"), f("b"), f("c"))).toBeNull();
    expect(left(f("a"), f("b"), f("c"), confirmation({ id: "r", operation_id: "b", hours: -2, reversal_of: "f-b" }))).toEqual([20]);
    expect(left(confirmation({ is_final: true }))).toBeNull();
    expect(closingBlock({ operations: [], confirmations: [] })).toEqual([]);
    expect(plannedBreakdown(operations)).toEqual({ initial: 4, added: 2, revised: 6, variance: 3 });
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

describe("maintenance — plans préventifs (V436)", () => {
  const cycle = { id: "c1", label: "Mensuel", interval: "30", unit: "day" as const, task_list_code: "G1" };
  const call = (over: Partial<MaintenancePlanCall>): MaintenancePlanCall =>
    ({ id: "k", due_date: "2026-12-01", due_counter: null, status: "called", order_number: "OTM-1", order_status: "draft", cycle_ids: ["c1"], ...over });

  it("envoie l'identifiant des cycles existants, et la gamme vide explicitement", () => {
    expect(cyclesInput([cycle, { label: " ", interval: "2,5", unit: "month", task_list_code: "" }], "time")).toEqual([
      { id: "c1", label: "Mensuel", interval_value: 30, unit: "day", task_list_code: "G1" },
      { interval_value: 2.5, unit: "month", task_list_code: null },
    ]);
    expect(cyclesInput([{ ...cycle, unit: "month" }], "counter")[0].unit).toBe("counter");
  });

  it("signale un cycle sans gamme et une gamme qui exige un dépôt", () => {
    const list = (code: string, parts: number) => ({ code, materials: Array(parts).fill({}) }) as unknown as MaintenanceTaskList;
    expect(planCycleChecks([cycle], [list("G1", 1), list("G2", 0)])).toEqual({ withoutList: false, parts: true });
    expect(planCycleChecks([{ ...cycle, task_list_code: "G2" }, { ...cycle, task_list_code: "" }], [list("G1", 1), list("G2", 0)]))
      .toEqual({ withoutList: true, parts: false });
  });

  it("fige les cycles appelés et ne saute qu'un appel dont l'ordre n'est pas libéré", () => {
    expect([...calledCycles({ calls: [call({}), call({ cycle_ids: ["c2", "c1"] })] })]).toEqual(["c1", "c2"]);
    expect(calledCycles(null).size).toBe(0);
    expect(callSkippable(call({}))).toBe(true);
    expect(callSkippable(call({ order_status: null }))).toBe(true);
    expect(callSkippable(call({ order_status: "released" }))).toBe(false);
    expect(callSkippable(call({ status: "completed" }))).toBe(false);
  });
});

describe("maintenance — charge incomplète (R07)", () => {
  it("compte à part les opérations sans poste actif et celles sans jour, une seule fois chacune", () => {
    const o = (id: string, operations: MaintenancePlanningOrder["operations"]) => ({ id, number: id, operations }) as MaintenancePlanningOrder;
    const found = uncountedLoad([
      o("complet", [{ work_center_id: "MEC", planned_hours: 5, scheduled_on: "2026-12-01" }]),
      o("a", [{ work_center_id: null, planned_hours: 1.5, scheduled_on: null }, { work_center_id: "MEC", planned_hours: 2, scheduled_on: null }]),
      o("b", [{ work_center_id: "FERME", planned_hours: 3, scheduled_on: "2026-12-01" }]),
      o("sans opération", undefined),
    ], [{ work_center_id: "MEC" }]);
    expect(found.noCenter).toEqual({ operations: 2, hours: 4.5 });
    expect(found.noDate).toEqual({ operations: 1, hours: 2 });
    expect(found.orders.map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("charge restante (V505)", () => {
  it("ne compte plus une opération finie, et prend la date de l'ordre à défaut de jour", () => {
    const op = { id: "1", seq: 10, planned_hours: 8, work_center_id: "MEC", scheduled_on: null };
    const order = (planned_start: string | null, operation: object) => ({ planned_start, operations: [operation] }) as never;
    const at = (o: never) => uncountedLoad([o], [{ work_center_id: "MEC" }]);
    expect(at(order("2027-01-04", { ...op, remaining_hours: 8 })).orders).toHaveLength(0);
    expect(at(order(null, { ...op, remaining_hours: 3 })).noDate).toEqual({ operations: 1, hours: 3 });
    expect(at(order(null, { ...op, remaining_hours: 0 })).orders).toHaveLength(0);
  });
});
