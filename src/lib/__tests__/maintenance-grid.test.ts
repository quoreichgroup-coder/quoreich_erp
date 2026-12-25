import { beforeEach, describe, expect, it } from "vitest";
import {
  activeFilterCount, applyGrid, canMove, columnKind, distinctValues, mergeOrder, parseNumber, toggleSort, moveKey, moveKeyTo, readGridPrefs, writeGridPrefs, type GridColumnLogic,
} from "@/lib/maintenance-grid";

interface Row { code: string; name: string | null; hours: number | null; status: string }
const columns: GridColumnLogic<Row>[] = [
  { key: "select", pin: "start" },
  { key: "code", text: (r) => r.code },
  { key: "name", text: (r) => r.name },
  { key: "hours", text: (r) => (r.hours === null ? "" : `${r.hours} h`), sort: (r) => r.hours },
  { key: "status", text: (r) => r.status, filter: "values" },
  { key: "actions", pin: "end" },
];
const rows: Row[] = [
  { code: "OT-10", name: "Vidange", hours: 12, status: "Libéré" },
  { code: "OT-2", name: "Écrou desserré", hours: null, status: "Brouillon" },
  { code: "OT-1", name: null, hours: 3, status: "Libéré" },
  { code: "OT-3", name: "eau", hours: 3, status: "Clos" },
];
const codes = (list: Row[]) => list.map((r) => r.code);

describe("ordre des colonnes", () => {
  it("sans ordre enregistré : l'ordre par défaut", () => {
    expect(mergeOrder(columns, undefined)).toEqual(["select", "code", "name", "hours", "status", "actions"]);
  });
  it("oublie une colonne disparue, remet une colonne nouvelle à sa place, garde les colonnes fixes aux extrémités", () => {
    expect(mergeOrder(columns, ["status", "ancienne", "actions", "code", "select", "status", 7]))
      .toEqual(["select", "status", "code", "name", "hours", "actions"]);
  });
  it("une valeur enregistrée illisible ne casse rien", () => {
    expect(mergeOrder(columns, "n'importe quoi")).toEqual(columns.map((c) => c.key));
  });
  it("déplace d'un cran, jamais au-delà d'une colonne fixe", () => {
    const order = mergeOrder(columns, undefined);
    expect(moveKey(columns, order, "name", 1)).toEqual(["select", "code", "hours", "name", "status", "actions"]);
    expect(moveKey(columns, order, "code", -1)).toEqual(order);
    expect(moveKey(columns, order, "status", 1)).toEqual(order);
    expect(moveKey(columns, order, "select", 1)).toEqual(order);
    expect(canMove(columns, order, "code", -1)).toBe(false);
    expect(canMove(columns, order, "code", 1)).toBe(true);
  });
  it("glisser-déposer : prend la place de la cible, refuse une colonne fixe", () => {
    const order = mergeOrder(columns, undefined);
    expect(moveKeyTo(columns, order, "status", "code")).toEqual(["select", "status", "code", "name", "hours", "actions"]);
    expect(moveKeyTo(columns, order, "code", "status")).toEqual(["select", "name", "hours", "status", "code", "actions"]);
    expect(moveKeyTo(columns, order, "code", "actions")).toEqual(order);
    expect(moveKeyTo(columns, order, "select", "code")).toEqual(order);
  });
});

describe("tri et filtre", () => {
  it("trie les numéros dans l'ordre naturel et les nombres par valeur", () => {
    expect(codes(applyGrid(rows, columns, { key: "code", direction: "asc" }, {}))).toEqual(["OT-1", "OT-2", "OT-3", "OT-10"]);
    expect(codes(applyGrid(rows, columns, { key: "hours", direction: "desc" }, {}))).toEqual(["OT-10", "OT-1", "OT-3", "OT-2"]);
  });
  it("les cellules vides vont à la fin dans les deux sens, et les accents ne déclassent pas", () => {
    expect(codes(applyGrid(rows, columns, { key: "name", direction: "asc" }, {}))).toEqual(["OT-3", "OT-2", "OT-10", "OT-1"]);
    expect(codes(applyGrid(rows, columns, { key: "name", direction: "desc" }, {})).at(-1)).toBe("OT-1");
    expect(codes(applyGrid(rows, columns, { key: "hours", direction: "asc" }, {})).at(-1)).toBe("OT-2");
  });
  it("filtre « contient » sans tenir compte des accents ni de la casse", () => {
    expect(codes(applyGrid(rows, columns, null, { name: { text: "ecrou" } }))).toEqual(["OT-2"]);
  });
  it("filtre par valeurs, cumulé avec un autre filtre", () => {
    expect(codes(applyGrid(rows, columns, null, { status: { values: ["Libéré", "Clos"] } }))).toEqual(["OT-10", "OT-1", "OT-3"]);
    expect(codes(applyGrid(rows, columns, null, { status: { values: ["Libéré"] }, code: { text: "10" } }))).toEqual(["OT-10"]);
  });
  it("un filtre vide ou sur une colonne sans texte n'écarte rien", () => {
    expect(applyGrid(rows, columns, null, { name: { text: "  " }, actions: { text: "x" }, status: { values: [] } })).toHaveLength(4);
    expect(activeFilterCount({ name: { text: "  " }, status: { values: ["Clos"] } })).toBe(1);
  });
  it("propose les valeurs présentes, triées, sans les vides", () => {
    expect(distinctValues(rows, columns[4])).toEqual(["Brouillon", "Clos", "Libéré"]);
    expect(distinctValues(rows, columns[3])).toEqual(["3 h", "12 h"]);
  });
  it("ne modifie pas la liste reçue", () => {
    const before = codes(rows);
    applyGrid(rows, columns, { key: "code", direction: "asc" }, {});
    expect(codes(rows)).toEqual(before);
  });
});

describe("conditions d'un filtre de colonne", () => {
  const dated: GridColumnLogic<{ code: string; due: string | null }>[] = [
    { key: "code", text: (r) => r.code },
    { key: "due", text: (r) => r.due ?? "", sort: (r) => r.due },
  ];
  const dues = [{ code: "A", due: "2027-01-10T08:00:00Z" }, { code: "B", due: "2027-01-20" }, { code: "C", due: null }];

  it("ne contient pas, est égal à, commence par : sans casse ni accents", () => {
    expect(codes(applyGrid(rows, columns, null, { name: { text: "E", op: "not_contains" } }))).toEqual(["OT-1"]);
    expect(codes(applyGrid(rows, columns, null, { name: { text: "EAU", op: "equals" } }))).toEqual(["OT-3"]);
    expect(codes(applyGrid(rows, columns, null, { name: { text: "ecr", op: "starts" } }))).toEqual(["OT-2"]);
    expect(codes(applyGrid(rows, columns, null, { status: { text: "libere", op: "equals" } }))).toEqual(["OT-10", "OT-1"]);
    // La cellule affiche numéro et objet : l'égalité se lit aussi sur la valeur de tri.
    const wide: GridColumnLogic<Row>[] = [{ key: "code", text: (r) => `${r.code} ${r.name ?? ""}`, sort: (r) => r.code }];
    expect(codes(applyGrid(rows, wide, null, { code: { text: "ot-1", op: "equals" } }))).toEqual(["OT-1"]);
  });
  it("plus grand, plus petit, égal sur un nombre ; la virgule française est lue ; une cellule vide n'est jamais retenue", () => {
    expect(codes(applyGrid(rows, columns, null, { hours: { text: "3", op: "gt" } }))).toEqual(["OT-10"]);
    expect(codes(applyGrid(rows, columns, null, { hours: { text: "12", op: "lt" } }))).toEqual(["OT-1", "OT-3"]);
    expect(codes(applyGrid(rows, columns, null, { hours: { text: "3,0", op: "equals" } }))).toEqual(["OT-1", "OT-3"]);
    expect(applyGrid(rows, columns, null, { hours: { text: "abc", op: "gt" } })).toHaveLength(0);
    expect(parseNumber("1 250,5")).toBe(1250.5);
    expect(parseNumber("12 h")).toBeNull();
  });
  it("dates : comparaison au jour, l'heure ignorée", () => {
    expect(applyGrid(dues, dated, null, { due: { text: "2027-01-10", op: "equals" } }).map((r) => r.code)).toEqual(["A"]);
    expect(applyGrid(dues, dated, null, { due: { text: "2027-01-10", op: "gt" } }).map((r) => r.code)).toEqual(["B"]);
    expect(applyGrid(dues, dated, null, { due: { text: "2027-01-20", op: "lt" } }).map((r) => r.code)).toEqual(["A"]);
    expect(columnKind(dues, dated[1])).toBe("date");
    expect(columnKind(rows, columns[3])).toBe("number");
    expect(columnKind(rows, columns[1])).toBe("text");
  });
  it("deux conditions liées par ET ou par OU ; une seule condition remplie suffit à filtrer", () => {
    expect(codes(applyGrid(rows, columns, null, { hours: { text: "2", op: "gt", text2: "12", op2: "lt", join: "and" } }))).toEqual(["OT-1", "OT-3"]);
    expect(codes(applyGrid(rows, columns, null, { code: { text: "OT-10", op: "equals", text2: "OT-2", op2: "equals", join: "or" } }))).toEqual(["OT-10", "OT-2"]);
    expect(codes(applyGrid(rows, columns, null, { code: { text: "", text2: "OT-3", op2: "equals", join: "or" } }))).toEqual(["OT-3"]);
    expect(activeFilterCount({ code: { text: "", text2: "x" } })).toBe(1);
  });
});

describe("tri sur plusieurs colonnes", () => {
  it("le second niveau départage les égalités du premier", () => {
    expect(codes(applyGrid(rows, columns, [{ key: "status", direction: "asc" }, { key: "hours", direction: "asc" }], {})))
      .toEqual(["OT-2", "OT-3", "OT-1", "OT-10"]);
    expect(codes(applyGrid(rows, columns, [{ key: "hours", direction: "asc" }, { key: "code", direction: "desc" }], {})))
      .toEqual(["OT-3", "OT-1", "OT-10", "OT-2"]);
  });
  it("bascule : seul tri, ajout à la suite, changement de sens sur place, retrait", () => {
    const one = toggleSort([], "code", "asc", false);
    expect(one).toEqual([{ key: "code", direction: "asc" }]);
    expect(toggleSort(one, "hours", "desc", false)).toEqual([{ key: "hours", direction: "desc" }]);
    const two = toggleSort(one, "hours", "desc", true);
    expect(two).toEqual([{ key: "code", direction: "asc" }, { key: "hours", direction: "desc" }]);
    expect(toggleSort(two, "code", "desc", false)).toEqual([{ key: "code", direction: "desc" }, { key: "hours", direction: "desc" }]);
    expect(toggleSort(two, "code", "asc", true)).toEqual([{ key: "hours", direction: "desc" }]);
  });
});

describe("mémoire du navigateur", () => {
  beforeEach(() => window.localStorage.clear());
  it("garde les niveaux de tri ; une préférence d'avant le tri multiple est relue comme un niveau", () => {
    writeGridPrefs("u1", "orders", { order: null, sort: null, sorts: [{ key: "status", direction: "asc" }, { key: "code", direction: "desc" }] });
    expect(readGridPrefs("u1", "orders").sorts).toEqual([{ key: "status", direction: "asc" }, { key: "code", direction: "desc" }]);
    expect(readGridPrefs("u1", "orders").sort).toEqual({ key: "status", direction: "asc" });
    window.localStorage.setItem("qerp.grid.v1.u1.plans", JSON.stringify({ sort: { key: "code", direction: "asc" } }));
    expect(readGridPrefs("u1", "plans").sorts).toEqual([{ key: "code", direction: "asc" }]);
  });
  it("garde l'ordre et le tri par utilisateur et par liste", () => {
    writeGridPrefs("u1", "orders", { order: ["code", "name"], sort: { key: "code", direction: "desc" } });
    expect(readGridPrefs("u1", "orders")).toEqual({ order: ["code", "name"], sort: { key: "code", direction: "desc" }, sorts: [{ key: "code", direction: "desc" }] });
    expect(readGridPrefs("u2", "orders")).toEqual({ order: undefined, sort: null, sorts: [] });
    expect(readGridPrefs("u1", "plans")).toEqual({ order: undefined, sort: null, sorts: [] });
  });
  it("revenir au défaut efface l'entrée ; une entrée abîmée est ignorée", () => {
    writeGridPrefs("u1", "orders", { order: ["code"], sort: null });
    writeGridPrefs("u1", "orders", { order: null, sort: null });
    expect(window.localStorage.length).toBe(0);
    window.localStorage.setItem("qerp.grid.v1.u1.orders", "{pas du json");
    expect(readGridPrefs("u1", "orders")).toEqual({});
    window.localStorage.setItem("qerp.grid.v1.u1.orders", JSON.stringify({ sort: { key: 3, direction: "up" } }));
    expect(readGridPrefs("u1", "orders").sort).toBeNull();
  });
});
