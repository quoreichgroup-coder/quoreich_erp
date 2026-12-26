import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { orderCommandBar } from "@/lib/maintenance-order-commands";
import { personName, type MaintenanceOrder } from "@/lib/maintenance";
import fr from "@/i18n/locales/fr/maintenance.json";

const ALL = Object.fromEntries(["plan", "release", "execute", "close", "financial_close"].map((p) => [`maintenance.${p}`, true]));
const op = (checks: unknown[] = []) => ({ id: "op1", seq: 10, description: "Graisser", planned_hours: 2, actual_hours: 0, checks });
const order = (o: Record<string, unknown>) => ({ status: "draft", created_by: "auteur", operations: [op()], materials: [], confirmations: [], ...o }) as unknown as MaintenanceOrder;
const bar = (o: Record<string, unknown>, me = "autre", rights: Record<string, boolean> = ALL, second = true) => orderCommandBar(order(o), me, rights, second);
const final = { id: "c1", operation_id: "op1", is_final: true, reversal_of: null };

describe("commandes d'un ordre", () => {
  it("brouillon : préparer tant qu'il est vide, libérer ensuite", () => {
    expect(bar({ operations: [] }).primary).toBe("edit");
    expect(bar({}).primary).toBe("release");
  });
  it("l'auteur ne peut pas libérer : la commande reste visible avec sa raison", () => {
    const b = bar({}, "auteur");
    expect(b).toMatchObject({ primary: "edit", blocked: { release: "second_person" } });
    expect(b.secondary).toContain("release");
    expect(bar({}, "auteur", ALL, false).primary).toBe("release");
  });
  it("en cours : contrôles, puis temps, puis clôture après la confirmation finale", () => {
    expect(bar({ status: "in_progress", operations: [op([{ id: "k", result: null }])] }).primary).toBe("checks");
    const working = bar({ status: "in_progress" });
    expect(working).toMatchObject({ primary: "confirm", blocked: { close: "final_confirmation" } });
    expect(working.more).toContain("close");
    expect(bar({ status: "in_progress", confirmations: [final] })).toMatchObject({ primary: "close", blocked: {} });
  });
  it("en attente : la reprise passe devant, la clôture attend, le temps reste possible", () => {
    const b = bar({ status: "in_progress", confirmations: [final], extra: { waiting: { id: "w" }, availability: [] } });
    expect(b).toMatchObject({ primary: "resume", blocked: { close: "waiting" } });
    expect([...b.secondary, ...b.more]).toEqual(expect.arrayContaining(["confirm", "wait", "close"]));
    expect(bar({ status: "released" }).more).toContain("wait");
  });
  it("clôturé techniquement : la réouverture reste discrète et suit le droit de clôture", () => {
    expect(bar({ status: "technically_closed" }).more).toContain("reopen");
    expect(bar({ status: "technically_closed", financially_closed_at: "2026-12-01" }).more).not.toContain("reopen");
    expect(bar({ status: "technically_closed" }, "autre", { "maintenance.plan": true }).more).not.toContain("reopen");
  });
  it("jamais plus de trois commandes à vue, aucune perdue ni répétée, annulation toujours discrète", () => {
    for (const status of ["draft", "released", "in_progress", "technically_closed", "cancelled"]) {
      const b = bar({ status, materials: [{ issued_quantity: 2, returned_quantity: 0 }], extra: { services: [{ id: "s" }], availability: [] } });
      const all = [b.primary, ...b.secondary, ...b.more].filter(Boolean);
      expect(b.secondary.length).toBeLessThanOrEqual(2);
      expect(new Set(all).size).toBe(all.length);
      expect([b.primary, ...b.secondary]).not.toContain("cancel");
      expect([b.primary, ...b.secondary]).not.toContain("reverse");
    }
    expect(bar({ status: "draft" }).more).toContain("cancel");
    expect(bar({ status: "technically_closed" }).primary).toBe("financial_close");
    expect(bar({ status: "cancelled" })).toMatchObject({ primary: null, secondary: [], more: [] });
  });
  it("sans droit, rien n'est proposé", () => {
    expect(bar({ status: "in_progress" }, "autre", {})).toEqual({ primary: null, secondary: [], more: [], blocked: {} });
    expect(bar({ status: "in_progress" }, "autre", { "maintenance.execute": true })).toMatchObject({ primary: "confirm", secondary: ["unplanned", "wait"], blocked: {} });
  });
});

it("chaque action journalisée par la base a un libellé", () => {
  const dir = "services/api/src/main/resources/db/migration";
  const codes = new Set<string>();
  for (const f of readdirSync(dir)) for (const m of readFileSync(`${dir}/${f}`, "utf8")
    .matchAll(/eam_log\([^,]+,'(?:work_order|object|installation)',[^,]+,(CASE[^\n]*?END|'[a-z_]+')/g)) {
    for (const c of m[1].startsWith("CASE") ? m[1].matchAll(/(?:THEN|ELSE) '([a-z_]+)'/g) : m[1].matchAll(/'([a-z_]+)'/g)) codes.add(c[1]);
  }
  expect(codes.size).toBeGreaterThan(20);
  expect([...codes].filter((c) => !(c in fr.labels.event))).toEqual([]);
});

it("un profil sans nom ne montre jamais son identifiant", () => {
  expect(personName("f23c40eb-918a-4c2a-b641-8f1c30583c89")).toBe(fr.labels.unnamed_user);
  expect(personName("Awa Traoré")).toBe("Awa Traoré");
  expect(personName(null)).toBe("");
});
