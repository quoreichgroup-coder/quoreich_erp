import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { shortageReason, type PartAvailability } from "@/lib/maintenance-parts";

const part = (over: Partial<PartAvailability>): PartAvailability => ({ material_id: "m", item_code: "JOINT-6310", shortage: 2, requested: 0, residual: 2, on_hand: 10, reserved_by_others: 0, not_free: 0, ...over });

describe("raison du manque d'une pièce (V524)", () => {
  afterEach(async () => { await i18n.changeLanguage("fr"); });

  it("dit ce qui est promis ailleurs, bloqué, ou les deux", () => {
    expect(shortageReason(part({ reserved_by_others: 8 }))).toBe("En stock : 10. Réservé ailleurs : 8.");
    expect(shortageReason(part({ not_free: 9.5 }))).toBe("En stock : 10. Bloqué ou en contrôle : 9,5.");
    expect(shortageReason(part({ reserved_by_others: 6, not_free: 2 }))).toBe("En stock : 10. Réservé ailleurs : 6. Bloqué ou en contrôle : 2.");
  });

  it("se tait quand le dépôt est vide, sans réservation, ou avec une base antérieure", () => {
    expect(shortageReason(part({ on_hand: 0, reserved_by_others: 8 }))).toBe("");
    expect(shortageReason(part({}))).toBe("");
    expect(shortageReason(part({ on_hand: undefined, reserved_by_others: undefined, not_free: undefined }))).toBe("");
  });

  it("est traduite en anglais", async () => {
    await i18n.changeLanguage("en");
    expect(shortageReason(part({ reserved_by_others: 8 }))).toBe("In stock: 10. Reserved elsewhere: 8.");
  });
});
