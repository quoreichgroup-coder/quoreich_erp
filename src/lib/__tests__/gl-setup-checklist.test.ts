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
  it("exercice : aucun défini (écritures non contrôlées) distinct d'un exercice qui ne couvre pas la date (écritures refusées)", () => {
    expect(glSetupChecklist({ ...base, years: [] }).find((i) => i.id === "fiscal_year")?.reason).toBe("none");
    expect(glSetupChecklist({ ...base, years: [{ ...base.years[0], start_date: "2025-01-01", end_date: "2025-12-31" }] }).find((i) => i.id === "fiscal_year")?.reason).toBe("uncovered");
  });
  it("passage au grand livre : modules sur demande et regroupés lus dans le paramétrage ; non lisible sans droit", () => {
    const item = glSetupChecklist({ ...base, transfer: [{ module_code: "AR", timing: "on_post", consolidation: "none" },
      { module_code: "AP", timing: "on_request", consolidation: "none" }, { module_code: "INVENTORY", timing: "on_request", consolidation: "account_period" }] })
      .find((i) => i.id === "transfer")!;
    expect(item).toMatchObject({ status: "info", onRequest: ["AP", "INVENTORY"], grouped: ["INVENTORY"], unread: [] });
    expect(glSetupChecklist({ ...base, transfer: [], transferUnread: ["PRODUCTION"] }).find((i) => i.id === "transfer")?.unread).toEqual(["PRODUCTION"]);
    expect(glSetupChecklist(base).find((i) => i.id === "transfer")?.onRequest).toBeUndefined();
  });
  it("aucun rôle connu : à faire (référentiel non appliqué)", () => {
    expect(statut(glSetupChecklist({ ...base, roles: [] }), "roles")).toBe("todo");
  });
});
