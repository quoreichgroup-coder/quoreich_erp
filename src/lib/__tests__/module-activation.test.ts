import { describe, expect, it } from "vitest";
import * as manager from "../module-manager";
import * as access from "../module-access";
import { NAV_SECTIONS, visibleModules } from "../navigation";

describe("activated module boundaries", () => {
  it("hides every business module until an activation list is available", () => {
    const modules = NAV_SECTIONS.flatMap((section) => section.modules ?? []);
    expect(visibleModules(modules, undefined)).toEqual([]);
    expect(visibleModules(modules, [])).toEqual([]);
  });

  it("recognizes canonical codes and legacy names without exposing unrelated modules", () => {
    const finance = NAV_SECTIONS.find((section) => section.id === "finance")!.modules;
    expect(visibleModules(finance, ["GL", "FixedAssets"]).map((module) => module.basePath)).toEqual(["/journal", "/assets"]);
    expect(visibleModules(finance, ["General Ledger"]).map((module) => module.basePath)).toEqual(["/journal"]);
    expect(manager.canonicalModule("Expense Management")).toBe("Expenses");
    expect(manager.canonicalModule("not-a-module")).toBeUndefined();
  });

  it("requires explicit CRM and HR activation", () => {
    const modules = NAV_SECTIONS.flatMap((section) => section.modules ?? []);
    expect(visibleModules(modules, ["Treasury"]).map((module) => module.basePath)).not.toContain("/crm");
    expect(visibleModules(modules, ["Treasury"]).map((module) => module.basePath)).not.toContain("/hr");
    expect(visibleModules(modules, ["CRM", "HR"]).map((module) => module.basePath)).toEqual(["/crm", "/hr"]);
  });

  it("closes transitive dependencies in prerequisite order", () => {
    expect(manager.moduleDependencyClosure("Procurement")).toEqual(["GL", "AP", "Procurement"]);
    expect(manager.moduleDependencyClosure("Budget")).toEqual(["GL", "Reporting", "Budget"]);
    expect(manager.moduleDependencyClosure("HR")).toEqual(["GL", "HR"]);
  });

  it("combines activation with permissions, including shared customer pages", () => {
    const admin = { roles: ["admin"], permissions: [] };
    expect(access.canAccessActivatedPage("/hr/employees", admin, [])).toBe(false);
    expect(access.canAccessActivatedPage("/crm/opportunities", admin, undefined)).toBe(false);
    expect(access.canAccessActivatedPage("/customers", admin, ["CRM"])).toBe(true);
    expect(access.canAccessActivatedPage("/journal", admin, ["General Ledger"])).toBe(true);
    expect(access.canAccessActivatedPage("/reports", admin, ["GL"])).toBe(false);
    expect(access.canAccessActivatedPage("/ai/history", admin, [])).toBe(false);
    expect(access.canAccessActivatedPage("/ai/history", admin, ["Reporting"])).toBe(true);
    expect(access.canAccessActivatedPage("/admin/import", admin, [])).toBe(false);
    expect(access.canAccessActivatedPage("/admin/import", admin, ["Procurement"])).toBe(true);
    expect(access.canAccessActivatedPage("/settings?tab=ai", admin, [])).toBe(false);
    expect(access.canAccessActivatedPage("/settings?tab=ai", admin, ["Reporting"])).toBe(true);
    expect(access.canAccessActivatedPage("/settings?tab=currency", admin, [])).toBe(false);
    expect(access.canAccessActivatedPage("/settings?tab=currency", admin, ["GL"])).toBe(true);
    expect(access.canAccessActivatedPage("/settings?tab=document-templates", admin, [])).toBe(true);
    expect(access.canAccessActivatedPage("/settings?tab=payment", admin, ["AP"])).toBe(false);
    expect(access.canAccessActivatedPage("/settings?tab=payment", admin, ["AR"])).toBe(true);
    expect(access.canAccessActivatedPage("/settings?tab=workflow", admin, [])).toBe(false);
    expect(access.canAccessActivatedPage("/settings?tab=workflow", admin, ["AP"])).toBe(true);
    expect(access.canAccessActivatedPage("/admin/modules", admin, [])).toBe(true);
    expect(access.canAccessActivatedPage("/journal", { roles: [], permissions: [] }, ["GL"])).toBe(false);
  });

  it("opens the authenticated company home without granting the legacy reporting dashboard", () => {
    const user = { roles: [], permissions: [] };
    expect(access.canAccessActivatedPage("/", user, [])).toBe(true);
    expect(access.canAccessActivatedPage("/", undefined, [])).toBe(false);
    expect(access.canAccessPage("/", user)).toBe(false);
  });
});
