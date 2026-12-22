import { describe, expect, it } from "vitest";
import { glSetupChecklist, setupComplete } from "@/lib/gl-setup-checklist";

const base = {
  framework: { code: "SYSCOHADA_REVISE", name: "SYSCOHADA révisé" },
  roles: [{ ready: true, module: "AR" }, { ready: true, module: "AP" }],
  years: [{ code: "2026", start_date: "2026-01-01", end_date: "2026-12-31", status: "open" }],
  journals: [{ active: true }],
  today: "2026-12-22",
};
const statut = (items: ReturnType<typeof glSetupChecklist>, id: string) => items.find((i) => i.id === id)?.status;

describe("mise en route du grand livre (WP06)", () => {
  it("société prête : aucun point à faire", () => {
    const items = glSetupChecklist(base);
    expect(setupComplete(items)).toBe(true);
    expect(statut(items, "transfer")).toBe("info");
  });
  it("sans référentiel, rôles manquants, exercice fermé ou absent, sans journal : chaque point est à faire", () => {
    const items = glSetupChecklist({ ...base, framework: null, roles: [{ ready: false, module: "TRE" }, { ready: false, module: "AR" }, { ready: true, module: "AP" }],
      years: [{ code: "2025", start_date: "2025-01-01", end_date: "2025-12-31", status: "open" }], journals: [{ active: false }] });
    expect(items.filter((i) => i.status === "todo").map((i) => i.id)).toEqual(["framework", "roles", "fiscal_year", "journals"]);
    expect(items.find((i) => i.id === "roles")).toMatchObject({ count: 2, detail: "AR, TRE" });
    expect(setupComplete(items)).toBe(false);
  });
  it("un exercice non ouvert couvrant la date ne suffit pas", () => {
    expect(statut(glSetupChecklist({ ...base, years: [{ ...base.years[0], status: "not_open" }] }), "fiscal_year")).toBe("todo");
  });
  it("aucun rôle connu : à faire (référentiel non appliqué)", () => {
    expect(statut(glSetupChecklist({ ...base, roles: [] }), "roles")).toBe("todo");
  });
});
