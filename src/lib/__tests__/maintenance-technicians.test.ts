import { describe, expect, it } from "vitest";
import { groupByDay, remainingPlanned, technicianName, type MyWorkItem } from "@/lib/maintenance-technicians";

const item = (scheduled_on: string | null, seq: number): MyWorkItem => ({
  order_id: "o", order_number: "OT-1", order_version: 1, order_status: "released", order_type: "corrective", priority: "high", title: "T",
  requires_shutdown: false, equipment_code: null, equipment_name: null, operation_id: `op${seq}`, seq, description: "D", instructions: null,
  planned_hours: 2, scheduled_on, my_hours: 0, actual_hours: 0,
});

describe("Mes travaux (lot E2)", () => {
  it("groupe par jour prévu en gardant l'ordre de la base, sans date en dernier", () => {
    const groups = groupByDay([item("2026-12-22", 10), item("2026-12-22", 20), item("2026-12-23", 10), item(null, 30)]);
    expect(groups.map((g) => [g.day, g.items.length])).toEqual([["2026-12-22", 2], ["2026-12-23", 1], [null, 1]]);
  });
  it("reste prévu jamais négatif", () => {
    expect(remainingPlanned({ planned_hours: 2, actual_hours: 3 })).toBe(0);
    expect(remainingPlanned({ planned_hours: 4, actual_hours: 1.5 })).toBe(2.5);
  });
  it("nom d'un technicien connu, null sinon", () => {
    const list = [{ id: "u1", name: "Awa" }];
    expect(technicianName(list, "u1")).toBe("Awa");
    expect(technicianName(list, "u2")).toBeNull();
    expect(technicianName(undefined, "u1")).toBeNull();
    expect(technicianName(list, null)).toBeNull();
  });
});

describe("membre sans nom", () => {
  it("remplace l'identifiant renvoyé par la base par un libellé lisible", async () => {
    const { personLabel } = await import("@/lib/maintenance-technicians");
    expect(personLabel("0b5e1c2a-1111-4222-8333-944455556666")).toBe("Membre sans nom (0b5e1c2a)");
    expect(personLabel("Awa Traoré")).toBe("Awa Traoré");
  });
});
