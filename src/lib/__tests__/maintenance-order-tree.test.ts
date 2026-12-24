import { describe, expect, it } from "vitest";
import { depthValid, parentCandidates, treeActions, treeOrder } from "@/lib/maintenance-order-tree";

const plan = { "maintenance.plan": true };
const order = (over: Record<string, unknown> = {}) => ({ status: "released" as const, order_type: "corrective", financially_closed_at: null, parent_id: null, ...over });

describe("treeActions", () => {
  it("ordre ouvert, niveaux disponibles : créer et rattacher", () =>
    expect(treeActions(order(), { level: 1, max_depth: 3 }, plan)).toEqual({ create: true, attach: true, detach: false, blocked: null }));
  it("sans le droit de planifier : rien, et aucune explication", () =>
    expect(treeActions(order(), { level: 1, max_depth: 3 }, {})).toEqual({ create: false, attach: false, detach: false, blocked: null }));
  it("paramètre à 1 : sous-ordres désactivés, mais un rattachement ancien se détache encore", () => {
    expect(treeActions(order(), { level: 1, max_depth: 1 }, plan)).toMatchObject({ create: false, attach: false, blocked: "disabled" });
    expect(treeActions(order({ parent_id: "p" }), { level: 2, max_depth: 1 }, plan).detach).toBe(true);
  });
  it("dernier niveau admis : pas de sous-ordre en dessous", () =>
    expect(treeActions(order({ parent_id: "p" }), { level: 3, max_depth: 3 }, plan)).toEqual({ create: false, attach: false, detach: true, blocked: "depth" }));
  it("ordre clôturé techniquement : pas de sous-ordre, rattachement encore possible", () =>
    expect(treeActions(order({ status: "technically_closed" }), { level: 1, max_depth: 3 }, plan)).toEqual({ create: false, attach: true, detach: false, blocked: null }));
  it("ordre annulé ou clôturé financièrement : ni rattachement ni détachement", () => {
    expect(treeActions(order({ status: "cancelled", parent_id: "p" }), { level: 2, max_depth: 3 }, plan)).toMatchObject({ attach: false, detach: false });
    expect(treeActions(order({ status: "technically_closed", financially_closed_at: "2026-12-01", parent_id: "p" }), { level: 2, max_depth: 3 }, plan))
      .toMatchObject({ attach: false, detach: false });
  });
  it("ordre préventif : jamais sous-ordre, mais peut en porter", () =>
    expect(treeActions(order({ order_type: "preventive" }), { level: 1, max_depth: 3 }, plan)).toMatchObject({ create: true, attach: false }));
});

describe("parentCandidates", () => {
  const rows = [
    { id: "a", status: "released" as const, parent_id: null }, { id: "b", status: "in_progress" as const, parent_id: "a" },
    { id: "c", status: "draft" as const, parent_id: "b" }, { id: "d", status: "technically_closed" as const, parent_id: null },
    { id: "e", status: "draft" as const, parent_id: null },
  ];
  it("ni l'ordre lui-même, ni ses descendants, ni un ordre clôturé", () => expect(parentCandidates(rows, "a").map((o) => o.id)).toEqual(["e"]));
  it("un sous-ordre peut passer sous un autre ordre ouvert", () => expect(parentCandidates(rows, "c").map((o) => o.id)).toEqual(["a", "b", "e"]));
});

describe("treeOrder", () => {
  const ids = (rows: { id: string; parent_id?: string | null }[]) => treeOrder(rows).map((x) => `${x.row.id}:${x.depth}`);
  it("les sous-ordres suivent leur ordre supérieur, l'ordre reçu est gardé entre frères", () =>
    expect(ids([{ id: "c", parent_id: "a" }, { id: "x" }, { id: "a" }, { id: "b", parent_id: "a" }, { id: "d", parent_id: "b" }]))
      .toEqual(["x:0", "a:0", "c:1", "b:1", "d:2"]));
  it("ordre supérieur absent de la liste : le sous-ordre reste au premier niveau", () =>
    expect(ids([{ id: "b", parent_id: "absent" }, { id: "a" }])).toEqual(["b:0", "a:0"]));
  it("boucle (impossible en base) : aucune ligne perdue ni répétée", () =>
    expect(ids([{ id: "a", parent_id: "b" }, { id: "b", parent_id: "a" }, { id: "c" }]).map((x) => x.split(":")[0]).sort()).toEqual(["a", "b", "c"]));
});

it("depthValid : entier de 1 à 5", () => {
  expect(["1", " 3 ", "5"].every(depthValid)).toBe(true);
  expect(["0", "6", "2,5", "", "abc", "10"].some(depthValid)).toBe(false);
});
