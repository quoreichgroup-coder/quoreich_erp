import { describe, expect, it } from "vitest";
import { movementLabel, movementsOfTab, reasonsFor, validateAdjustment } from "@/lib/stock-movements";

describe("mouvements de stock", () => {
  const rows = [{ movement_type: "receipt" }, { movement_type: "transfer_out" }, { movement_type: "transfer_in" }, { movement_type: "adjustment" }];

  it("libellés français, écart d'inventaire distingué", () => {
    expect(movementLabel("supplier_return")).toBe("Retour fournisseur");
    expect(movementLabel("adjustment", "inventory_count")).toBe("Écart d'inventaire");
    expect(movementLabel("adjustment", "inventory_count_campaign")).toBe("Écart d'inventaire");
    expect(movementLabel("inconnu")).toBe("inconnu");
  });

  it("onglets : tout, transferts, ajustements", () => {
    expect(movementsOfTab(rows, "movements")).toHaveLength(4);
    expect(movementsOfTab(rows, "transfers")).toHaveLength(2);
    expect(movementsOfTab(rows, "adjustments")).toHaveLength(1);
  });

  it("ajustement : article, quantité non nulle, motif, manquant ≤ stock", () => {
    const ok = { itemId: "i", quantity: -2, reason: "Casse" };
    expect(validateAdjustment({ ...ok, itemId: "" }, 10)).toMatch(/article/);
    expect(validateAdjustment({ ...ok, quantity: 0 }, 10)).toMatch(/quantité/);
    expect(validateAdjustment({ ...ok, reason: " " }, 10)).toMatch(/motif/);
    expect(validateAdjustment({ ...ok, quantity: -11 }, 10)).toMatch(/supérieur au stock/);
    expect(validateAdjustment(ok, 10)).toBeNull();
    expect(validateAdjustment({ ...ok, reason: "" }, 10, false), "motif facultatif si la société le décide (V59)").toBeNull();
  });

  it("respecte la permission de stock négatif configurée par la société", () => {
    expect(validateAdjustment({ itemId: "i", quantity: -3, reason: "Écart" }, 1, true, true)).toBeNull();
  });

  it("motifs de la liste : actifs et du bon sens ; exigés seulement si la société le décide (V574)", () => {
    const motifs = [{ id: "a", is_active: true, direction: "out" as const }, { id: "b", is_active: true, direction: "in" as const },
      { id: "c", is_active: true, direction: "both" as const }, { id: "d", is_active: false, direction: "both" as const }];
    const ids = (q: number) => reasonsFor(motifs, q).map((m) => m.id).join("");
    expect([ids(-2), ids(2), ids(NaN)]).toEqual(["ac", "bc", "abc"]);
    const sans = { itemId: "i", quantity: -2, reason: "Casse" };
    expect(validateAdjustment(sans, 10, true, false, true)).toMatch(/dans la liste/);
    expect(validateAdjustment({ ...sans, reason: "", reasonId: "a" }, 10, true, false, true)).toBeNull();
  });
});
