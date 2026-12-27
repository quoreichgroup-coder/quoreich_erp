import { describe, expect, it } from "vitest";
import type { MaintenanceConflict, MaintenanceLocation, MaintenancePlanning, MaintenancePlanningOrder } from "@/lib/maintenance";
import { EMPTY_PLANNING_FILTER, agendaDays, filterPlanning, locationScope, locationTree, matchesSearch, parentChoices } from "@/lib/maintenance-views";

const loc = (id: string, parent_id: string | null = null): MaintenanceLocation => ({ id, code: id, name: `Lieu ${id}`, parent_id, active: true, version: 1 });
const LOCS = [loc("B-1", "B"), loc("A"), loc("B"), loc("B-1-x", "B-1")];
const codes = (n: ReturnType<typeof locationTree>) => n.map((x) => `${x.depth}:${x.location.id}`);

describe("arbre des emplacements", () => {
  it("range les enfants sous leur parent et replie toute une branche", () => {
    expect(codes(locationTree(LOCS, new Set()))).toEqual(["0:A", "0:B", "1:B-1", "2:B-1-x"]);
    expect(codes(locationTree(LOCS, new Set(["B"])))).toEqual(["0:A", "0:B"]);
  });
  it("une recherche garde les parents et ignore les replis", () => {
    expect(codes(locationTree(LOCS, new Set(["B"]), "b-1-X"))).toEqual(["0:B", "1:B-1", "2:B-1-x"]);
  });
  it("ne perd aucune ligne si le parent manque ou si la hiérarchie boucle", () => {
    expect(codes(locationTree([loc("X", "absent")], new Set()))).toEqual(["0:X"]);
    expect(locationTree([loc("P", "Q"), loc("Q", "P")], new Set())).toHaveLength(2);
    expect(locationScope([loc("P", "Q"), loc("Q", "P")], "P")).toEqual(new Set(["P", "Q"]));
  });
});

it("recherche sans accents ni majuscules, tous les mots exigés", () => {
  expect(matchesSearch("energie eq-1", "EQ-1", "Énergie")).toBe(true);
  expect(matchesSearch("énergie EQ-2", "EQ-1", "Énergie")).toBe(false);
  expect(matchesSearch("", null)).toBe(true);
});

const order = (n: number, o: Partial<MaintenancePlanningOrder> = {}): MaintenancePlanningOrder => ({ id: `o${n}`, number: `OT-${n}`, title: "T", status: "released",
  priority: "medium", equipment_id: `e${n}`, equipment_code: `EQ-${n}`, planned_start: "2026-12-10", planned_end: null, planned_hours: 1, version: 1, requires_shutdown: false,
  operations: [{ work_center_id: "mec" }], ...o });
const conflict = (c: Partial<MaintenanceConflict>) => c as MaintenanceConflict;
const PLAN: Pick<MaintenancePlanning, "orders" | "conflicts" | "work_centers"> = {
  orders: [order(1), order(2, { operations: [{ work_center_id: "ele" }], priority: "urgent" }), order(3, { operations: [] })],
  conflicts: [conflict({ kind: "overload", work_center_code: "MEC" }), conflict({ kind: "material_shortage", order_number: "OT-2" }),
    conflict({ kind: "equipment_overlap", order_number: "OT-1", other_number: "OT-3" })],
  work_centers: [{ work_center_id: "mec", code: "MEC", name: "", days: [] }, { work_center_id: "ele", code: "ELE", name: "", days: [] }],
};
const SETUP = { locations: LOCS, equipment: [{ id: "e1", functional_location_id: "B-1-x" }, { id: "e2", functional_location_id: "A" }, { id: "e3", functional_location_id: null }] };
const filtered = (f: Partial<typeof EMPTY_PLANNING_FILTER>) => {
  const r = filterPlanning(PLAN, { ...EMPTY_PLANNING_FILTER, ...f }, SETUP);
  return [r.orders.map((o) => o.number), r.conflicts.map((c) => c.kind), r.work_centers.map((c) => c.code)];
};

describe("postes supérieurs possibles", () => {
  it("ne propose ni l'emplacement, ni ce qu'il porte, ni un inactif", () => {
    const locs = [...LOCS, { ...loc("C", null), active: false }];
    expect(parentChoices(locs, locs.find((l) => l.id === "B")!).map((l) => l.id)).toEqual(["A"]);
    expect(parentChoices(locs, null).map((l) => l.id)).toEqual(["A", "B", "B-1", "B-1-x"]);
  });
  it("s'arrête à dix niveaux", () => {
    const chain = Array.from({ length: 10 }, (_, i) => loc(`N${i}`, i ? `N${i - 1}` : null));
    expect(parentChoices(chain, null)).toHaveLength(9);
  });
});

describe("filtres du planning", () => {
  it("sans filtre, tout le planning reçu", () => expect(filtered({})).toEqual([["OT-1", "OT-2", "OT-3"], ["overload", "material_shortage", "equipment_overlap"], ["MEC", "ELE"]]));
  it("un emplacement couvre ses descendants ; les conflits suivent leurs ordres", () =>
    expect(filtered({ location: "B" })).toEqual([["OT-1"], ["overload", "equipment_overlap"], ["MEC", "ELE"]]));
  it("un poste retient ses ordres, sa charge et sa surcharge", () => {
    expect(filtered({ center: "ele" })).toEqual([["OT-2"], ["material_shortage"], ["ELE"]]);
    expect(filtered({ center: "mec" })).toEqual([["OT-1"], ["overload", "equipment_overlap"], ["MEC"]]);
  });
  it("priorité et statut se cumulent", () => expect(filtered({ priority: "urgent", status: "draft" })[0]).toEqual([]));
});

it("agenda : ordre déjà commencé au premier jour, hors fenêtre écarté, sans date à part", () => {
  const { days, undated } = agendaDays([order(1, { planned_start: "2026-12-14" }), order(2, { planned_start: "2026-12-01", planned_end: "2026-12-11" }),
    order(3, { planned_start: null }), order(4, { planned_start: "2026-12-01" }), order(5, { planned_start: "2027-01-05" })], "2026-12-10", "2026-12-20");
  expect(days.map((d) => [d.day, d.orders.map((o) => o.number)])).toEqual([["2026-12-10", ["OT-2"]], ["2026-12-14", ["OT-1"]]]);
  expect(undated.map((o) => o.number)).toEqual(["OT-3"]);
});
