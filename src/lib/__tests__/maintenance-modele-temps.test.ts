import { describe, expect, it } from "vitest";
import { baselineDecision, hoursPerDay, timeModelText, type MaintenanceBaseline } from "@/lib/maintenance";

const base: MaintenanceBaseline = {
  id: "b1", name: "S50", period_from: "2026-12-14", period_to: "2026-12-20", created_by_name: "Awa", created_at: "2026-12-11",
  orders: 2, created_by: "u-auteur", status: "pending",
};

describe("maintenance V255 : modèle de temps et approbation du planning figé", () => {
  it("décrit le modèle de temps sans inventer de calendrier", () => {
    expect(timeModelText(undefined, null, null)).toBe("Continu (24 h sur 24)");
    expect(timeModelText("continuous", "PROD", 8)).toBe("Continu (24 h sur 24)");
    expect(timeModelText("calendar", "PROD", 7.5)).toBe("Calendrier PROD, 7,5 h par jour ouvré");
    expect(timeModelText("calendar", null, 16)).toBe("16 h par jour, tous les jours");
  });

  it("n'accepte que plus de 0 et au plus 24 heures, virgule décimale admise", () => {
    expect(hoursPerDay("8")).toBe(8);
    expect(hoursPerDay("7,5")).toBe(7.5);
    expect(hoursPerDay("24")).toBe(24);
    expect(hoursPerDay("0")).toBeNull();
    expect(hoursPerDay("25")).toBeNull();
    expect(hoursPerDay("")).toBeNull();
    expect(hoursPerDay("huit")).toBeNull();
  });

  it("propose la décision seulement à un tiers détenteur du droit, sur une référence en attente", () => {
    const right = { "maintenance.approve_baseline": true };
    expect(baselineDecision(base, "u-autre", right, true)).toEqual({ allowed: true, reason: null });
    expect(baselineDecision(base, "u-auteur", right, true).reason).toContain("auteur");
    expect(baselineDecision(base, "u-auteur", right, false).allowed).toBe(true);
    expect(baselineDecision(base, "u-autre", {}, true).reason).toContain("Approuver un planning figé");
    expect(baselineDecision({ ...base, status: "approved" }, "u-autre", right, true)).toEqual({ allowed: false, reason: null });
    // Réponse V253 sans statut : référence approuvée d'office.
    expect(baselineDecision({ ...base, status: undefined }, "u-autre", right, true).allowed).toBe(false);
  });
});
