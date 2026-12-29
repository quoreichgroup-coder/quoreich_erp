import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NAV_SECTIONS, isLinkActive, visibleModules } from "../navigation";
import { canAccessActivatedPage } from "../module-access";

/*
 * La navigation est rangée par processus métier ; ces tests vérifient qu'aucune page n'y mène
 * vers une route inexistante, et qu'aucune entrée de l'ancienne barre latérale ne s'est perdue.
 */
const appSource = readFileSync(resolve(import.meta.dirname, "../../App.tsx"), "utf8");
const routes = new Set([...appSource.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]));
const allUrls = NAV_SECTIONS.flatMap((s) => [
  ...(s.links ?? []).map((l) => l.url),
  ...(s.modules ?? []).flatMap((m) => m.items.map((i) => i.url)),
]);
// Pages atteintes par les onglets de Transactions (standard de présentation) : toujours accessibles.
const tabUrls = NAV_SECTIONS.flatMap((s) => (s.modules ?? []).flatMap((m) => m.items.flatMap((i) => i.also ?? [])));

describe("navigation principale", () => {
  it("sections dans l'ordre des processus, administration en dernier", () => {
    expect(NAV_SECTIONS.map((s) => s.label)).toEqual([
      "Pilotage", "Ventes et clients", "Achats et fournisseurs", "Stocks", "Production", "Comptabilité et finance",
      "Ressources humaines", "Gouvernance", "Administration",
    ]);
  });

  it("chaque lien mène à une route déclarée dans App.tsx", () => {
    const missing = [...allUrls, ...tabUrls].map((u) => u.split("?")[0]).filter((path) => !routes.has(path));
    expect(missing).toEqual([]);
  });

  it("aucune page de l'ancienne barre latérale n'a disparu", () => {
    const anciennes = [
      "/", "/cockpit", "/receivables/aging", "/customers", "/payables/payment-planning", "/suppliers",
      "/journal/settings", "/assets", "/treasury/control", "/budget", "/projects", "/procurement", "/inventory",
      "/sales", "/expenses", "/compliance", "/risk", "/hr/payroll", "/hr/employees", "/crm/reminders",
      "/reports", "/admin/modules", "/admin/import", "/admin/backups", "/audit/projects", "/settings?tab=audit", "/settings",
      "/settings?tab=roles", "/docs",
    ];
    expect(anciennes.filter((u) => !allUrls.includes(u) && !tabUrls.includes(u))).toEqual([]);
  });

  it("chaque module suit le standard de présentation (Tableau de bord, Transactions, Données de base, Rapports, Contrôle … Paramètres)", () => {
    const hors = NAV_SECTIONS.flatMap((s) => s.modules ?? []).filter((m) => {
      const t = m.items.map((i) => i.title);
      return t.slice(0, 5).join("|") !== "Tableau de bord|Transactions|Données de base|Rapports|Contrôle" || t[t.length - 1] !== "Paramètres";
    }).map((m) => m.title);
    expect(hors).toEqual([]);
  });

  it("aucun lien en double", () => {
    expect(allUrls.length).toBe(new Set(allUrls).size);
  });

  it("centralise les droits RH dans les paramètres d'administration", () => {
    const hr = NAV_SECTIONS.find((section) => section.id === "rh")?.modules?.[0];
    expect(hr?.items.some((item) => item.url === "/audit/hr")).toBe(false);
    expect(allUrls).toContain("/settings?tab=roles");
  });

  it("modules visibles : uniquement les activations confirmées de la société", () => {
    const finance = NAV_SECTIONS.find((s) => s.id === "finance")!.modules;
    expect(visibleModules(finance, undefined)).toHaveLength(0);
    expect(visibleModules(finance, [])).toHaveLength(0);
    expect(visibleModules(finance, ["Treasury"]).map((m) => m.title)).toEqual(["Trésorerie"]);
    const rh = NAV_SECTIONS.find((s) => s.id === "rh")!.modules;
    expect(visibleModules(rh, ["Treasury"])).toHaveLength(0);
    expect(visibleModules(rh, ["HR"])).toHaveLength(1);
  });

  it("affiche le module Downtime seulement avec activation et droit de lecture", () => {
    const module = NAV_SECTIONS.find((section) => section.id === "production")?.modules?.find((item) => item.basePath === "/downtime");
    // L'import n'accepte que des données d'essai : hors du menu jusqu'à l'import réel.
    expect(module?.items.some((item) => item.url === "/downtime/import")).toBe(false);
    expect(visibleModules([module!], [])).toHaveLength(0);
    expect(visibleModules([module!], ["Downtime"])).toHaveLength(1);
    const reader = { roles: [], permissions: ["downtime.read"] };
    expect(canAccessActivatedPage(module!.basePath, reader, ["Downtime"])).toBe(true);
    expect(canAccessActivatedPage(module!.basePath, reader, [])).toBe(false);
    expect(canAccessActivatedPage(module!.basePath, { roles: [], permissions: [] }, ["Downtime"])).toBe(false);
  });

  it("lien actif : un onglet de /settings n'allume que son lien", () => {
    expect(isLinkActive("/settings?tab=fiscal", "/settings", "?tab=fiscal")).toBe(true);
    expect(isLinkActive("/settings", "/settings", "?tab=fiscal")).toBe(false);
    expect(isLinkActive("/settings", "/settings", "?tab=tax")).toBe(true);
    expect(isLinkActive("/settings", "/settings", "")).toBe(true);
    expect(isLinkActive("/settings?tab=roles", "/settings", "")).toBe(false);
    expect(isLinkActive("/alerts", "/alerts", "")).toBe(true);
  });
});
