import { describe, expect, it } from "vitest";
import { applicableTaskLists, baselineShift, bulkOrderTargets, codeFromScan, dragDays, shiftDates, ganttBar, windowDays, characteristicInput, characteristicText, compatibleStrategies, conflictText, groupableOrders, lifecycleActions, orNa, parseAmount, pendingChecks, workingDaysText, type CycleUnit, type MaintenanceBaselineItem, type MaintenanceStrategy, type MaintenanceOperation, type MaintenancePlanningOrder, type MaintenanceTaskList } from "@/lib/maintenance";

describe("maintenance V231–V234 : présentation", () => {
  it("décrit chaque conflit de planification avec les seules valeurs reçues", () => {
    expect(conflictText({ kind: "overload", work_center_code: "ELEC", day: "2026-12-14", load: 10, capacity: 8 }))
      .toBe("ELEC le 2026-12-14 : charge 10 h pour 8 h disponibles");
    expect(conflictText({ kind: "material_shortage", order_number: "OTM-1", item_code: "FILTRE", shortage: 3 }))
      .toBe("Ordre OTM-1 : il manque 3 FILTRE");
    expect(conflictText({ kind: "shutdown_missing", order_number: "OTM-2" })).toContain("rattachez-le à un arrêt");
  });

  it("lit les nombres saisis à la française, vide = null", () => {
    expect(parseAmount("7,5")).toBe(7.5);
    expect(parseAmount("1 250")).toBe(1250);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });

  it("n'affiche jamais 0 pour un indicateur sans donnée", () => {
    expect(orNa(null, String)).toBe("Non disponible");
    expect(orNa(undefined, String)).toBe("Non disponible");
    expect(orNa(0, String)).toBe("0");
  });
});

describe("lifecycleActions", () => {
  it("propose la mise en service seulement pour un équipement prévu ou hors service", () => {
    expect(lifecycleActions("planned", false).commission).toBe(true);
    expect(lifecycleActions("out_of_service", false).commission).toBe(true);
    expect(lifecycleActions("in_service", false).commission).toBe(false);
  });
  it("exige le démontage avant le déclassement et n'installe pas un équipement déjà installé", () => {
    expect(lifecycleActions("in_service", true)).toEqual({ commission: false, install: false, dismantle: true, decommission: false });
    expect(lifecycleActions("in_service", false)).toEqual({ commission: false, install: true, dismantle: false, decommission: true });
  });
  it("ne propose plus rien pour un équipement déclassé", () => {
    expect(lifecycleActions("decommissioned", false)).toEqual({ commission: false, install: false, dismantle: false, decommission: false });
  });
});

describe("gammes et contrôles", () => {
  const liste = (id: string, status: "draft" | "released" | "obsolete", kind: "generic" | "specific", equipment_id: string | null) =>
    ({ id, status, kind, equipment_id }) as unknown as MaintenanceTaskList;
  it("propose seulement les versions libérées, génériques ou propres à l'équipement", () => {
    const listes = [liste("a", "released", "generic", null), liste("b", "draft", "generic", null),
      liste("c", "released", "specific", "eq1"), liste("d", "released", "specific", "eq2"), liste("e", "obsolete", "generic", null)];
    expect(applicableTaskLists(listes, "eq1").map((t) => t.id)).toEqual(["a", "c"]);
  });
  it("compte les contrôles encore sans résultat", () => {
    const ops = [{ checks: [{ result: "pass" }, { result: null }] }, { checks: [{ result: null }] }, {}] as unknown as MaintenanceOperation[];
    expect(pendingChecks(ops)).toBe(2);
  });
});

describe("caractéristiques", () => {
  it("envoie null pour un champ vide et garde le texte saisi sinon", () => {
    expect(characteristicInput("  ")).toBeNull();
    expect(characteristicInput(" 7,5 ")).toBe("7,5");
  });
  it("affiche oui / non pour un booléen et vide pour une valeur absente", () => {
    expect(characteristicText(true)).toBe("oui");
    expect(characteristicText(false)).toBe("non");
    expect(characteristicText(null)).toBe("");
    expect(characteristicText(7.5)).toBe("7.5");
  });
});

describe("groupableOrders", () => {
  const o = (id: string, status: string, start: string | null, end: string | null = null, shutdown_id: string | null = null) =>
    ({ id, number: id, title: id, status, priority: "medium", equipment_code: "E", planned_start: start, planned_end: end,
      planned_hours: 0, version: 1, requires_shutdown: true, shutdown_id }) as MaintenancePlanningOrder;
  it("garde les brouillons et libérés sans arrêt, dans la fenêtre ou sans date", () => {
    const s = { start_date: "2026-12-14", end_date: "2026-12-18" };
    const list = [o("a", "draft", null), o("b", "released", "2026-12-15", "2026-12-16"), o("c", "draft", "2026-12-17", "2026-12-20"),
      o("d", "in_progress", "2026-12-15"), o("e", "draft", "2026-12-15", null, "x")];
    expect(groupableOrders(list, s).map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("workingDaysText", () => {
  it("abrège une plage continue et liste sinon", () => {
    expect(workingDaysText([1, 2, 3, 4, 5])).toBe("Lun–Ven");
    expect(workingDaysText([6, 1, 2, 3, 4, 5])).toBe("Lun–Sam");
    expect(workingDaysText([1, 3, 5])).toBe("Lun, Mer, Ven");
  });
});

describe("baselineShift", () => {
  const i = (current_start: string | null, shift_days: number | null, current_status = "released") =>
    ({ work_order_id: "x", number: "OTM", baseline_start: "2026-12-14", baseline_end: null, baseline_hours: 1,
      current_start, current_end: null, current_status, shift_days }) as MaintenanceBaselineItem;
  it("décrit le décalage depuis la référence", () => {
    expect(baselineShift(i("2026-12-17", 3))).toBe("+3 j");
    expect(baselineShift(i("2026-12-12", -2))).toBe("−2 j");
    expect(baselineShift(i("2026-12-14", 0))).toBe("à la date");
    expect(baselineShift(i(null, null))).toBe("retiré du planning");
    expect(baselineShift(i("2026-12-14", 0, "cancelled"))).toBe("annulé");
  });
});

describe("compatibleStrategies", () => {
  const s = (id: string, unit: CycleUnit, active = true, packages = 1) =>
    ({ id, code: id, name: id, unit, active, version: 1,
      packages: Array.from({ length: packages }, (_, i) => ({ code: `P${i}`, label: "x", interval_value: 1 })) }) as MaintenanceStrategy;
  it("garde les stratégies actives, avec packages, de la bonne famille d'unité", () => {
    const list = [s("m", "month"), s("c", "counter"), s("off", "week", false), s("vide", "day", true, 0)];
    expect(compatibleStrategies(list, "time").map((x) => x.id)).toEqual(["m"]);
    expect(compatibleStrategies(list, "counter").map((x) => x.id)).toEqual(["c"]);
  });
});

describe("ganttBar", () => {
  it("place la période dans la fenêtre et coupe les bords qui dépassent", () => {
    expect(windowDays("2026-12-01", "2026-12-28")).toBe(28);
    expect(ganttBar("2026-12-03", "2026-12-05", "2026-12-01", "2026-12-28"))
      .toEqual({ offset: 2, span: 3, clippedStart: false, clippedEnd: false });
    expect(ganttBar("2026-11-28", "2026-12-02", "2026-12-01", "2026-12-28"))
      .toEqual({ offset: 0, span: 2, clippedStart: true, clippedEnd: false });
    expect(ganttBar("2026-12-27", "2027-01-04", "2026-12-01", "2026-12-28"))
      .toEqual({ offset: 26, span: 2, clippedStart: false, clippedEnd: true });
  });
  it("vaut un jour sans fin, null hors fenêtre ou sans date", () => {
    expect(ganttBar("2026-12-10", null, "2026-12-01", "2026-12-28")?.span).toBe(1);
    expect(ganttBar("2026-12-10", "2026-12-08", "2026-12-01", "2026-12-28")?.span).toBe(1);
    expect(ganttBar(null, null, "2026-12-01", "2026-12-28")).toBeNull();
    expect(ganttBar("2027-01-10", null, "2026-12-01", "2026-12-28")).toBeNull();
  });
});

describe("bulkOrderTargets", () => {
  const o = (id: string, status: "draft" | "released" | "in_progress", created_by = "autre") => ({ id, status, created_by });
  const all = { "maintenance.release": true, "maintenance.plan": true };
  it("libère les brouillons, annule brouillons et libérés", () => {
    const list = [o("a", "draft"), o("b", "released"), o("c", "in_progress")];
    expect(bulkOrderTargets(list, "moi", all, false)).toEqual({ release: ["a"], cancel: ["a", "b"] });
  });
  it("respecte la deuxième personne et les droits", () => {
    expect(bulkOrderTargets([o("a", "draft", "moi")], "moi", all, true).release).toEqual([]);
    expect(bulkOrderTargets([o("a", "draft")], "moi", {}, false)).toEqual({ release: [], cancel: [] });
  });
});

describe("codeFromScan", () => {
  it("lit le code seul ou le lien d'étiquette", () => {
    expect(codeFromScan("  EQ-0042\r\n")).toBe("EQ-0042");
    expect(codeFromScan("https://erp.example/maintenance/master-data?code=EQ-0042")).toBe("EQ-0042");
    expect(codeFromScan("https://erp.example/maintenance/master-data")).toBe("");
  });
});

describe("édition du Gantt", () => {
  it("décale les deux dates du même nombre de jours, à travers les mois", () => {
    expect(shiftDates("2026-12-30", "2027-01-02", 3)).toEqual({ start: "2027-01-02", end: "2027-01-05" });
    expect(shiftDates("2026-12-03", null, -2)).toEqual({ start: "2026-12-01", end: null });
  });
  it("convertit un glissement en jours entiers", () => {
    expect(dragDays(100, 280, 28)).toBe(10);
    expect(dragDays(4, 280, 28)).toBe(0);
    expect(dragDays(-16, 280, 28)).toBe(-2);
    expect(dragDays(50, 0, 28)).toBe(0);
  });
});
