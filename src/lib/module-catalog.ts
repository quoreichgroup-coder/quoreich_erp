import catalog from "../../services/api/src/main/resources/module-catalog.json";

export type ModuleName =
  | "GL" | "AR" | "AP" | "Treasury" | "FixedAssets" | "Reporting" | "Admin"
  | "Budget" | "Compliance" | "ProjectAccounting" | "RiskManagement" | "Procurement"
  | "Inventory" | "Sales" | "Expenses" | "HR" | "CRM" | "Production" | "Maintenance" | "Downtime";

export interface ModuleDefinition {
  code: ModuleName;
  label: string;
  description: string;
  icon: string;
  dependencies: ModuleName[];
  aliases: string[];
  settingsPath: string;
}

/** Shared with the server: codes are persisted; labels and legacy names are adapters only. */
export const MODULE_CATALOG = catalog as ModuleDefinition[];
const definitions = new Map(MODULE_CATALOG.map((module) => [module.code, module]));
const aliases = new Map(MODULE_CATALOG.flatMap((module) =>
  [module.code, module.label, ...module.aliases].map((value) => [value.trim().toLocaleLowerCase(), module.code] as const),
));

export function canonicalModule(value: unknown): ModuleName | undefined {
  return typeof value === "string" ? aliases.get(value.trim().toLocaleLowerCase()) : undefined;
}

export function canonicalModules(values: readonly string[] | undefined): ModuleName[] {
  return [...new Set((values ?? []).map(canonicalModule).filter((value): value is ModuleName => Boolean(value)))];
}

/** Dependencies come before their dependent, including dependencies of dependencies. */
export function moduleDependencyClosure(value: string): ModuleName[] {
  const requested = canonicalModule(value);
  if (!requested) return [];
  const visited = new Set<ModuleName>();
  const result: ModuleName[] = [];
  const visit = (code: ModuleName) => {
    if (visited.has(code)) return;
    visited.add(code);
    definitions.get(code)?.dependencies.forEach(visit);
    result.push(code);
  };
  visit(requested);
  return result;
}

export function isModuleActive(value: string, active: readonly string[] | undefined): boolean {
  const code = canonicalModule(value);
  return Boolean(code && (code === "Admin" || canonicalModules(active).includes(code)));
}

/** A page with multiple owners is available when any owner is active. Permissions remain separate. */
export function modulesForPage(url: string): ModuleName[] {
  const parsed = new URL(url, "https://qerp.invalid");
  const path = parsed.pathname;
  if (path === "/settings") {
    const tab = parsed.searchParams.get("tab");
    if (["fiscal", "accounts", "posting", "analytics", "tax", "currency"].includes(tab ?? "")) return ["GL"];
    if (tab === "payment") return ["AR"];
    if (tab === "ai") return ["Reporting"];
    if (tab === "workflow") return ["AP", "Procurement"];
    return [];
  }
  const matches = (prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
  if (matches("/customers")) return ["AR", "Sales", "CRM"];
  if (matches("/suppliers")) return ["AP", "Procurement"];
  if (matches("/admin/import")) return ["GL", "Procurement"];
  const pages: [string, ModuleName][] = [
    ["/production", "Production"], ["/maintenance", "Maintenance"], ["/downtime", "Downtime"],
    ["/receivables", "AR"], ["/invoices", "AR"], ["/payables", "AP"],
    ["/journal", "GL"], ["/gl", "GL"], ["/treasury", "Treasury"], ["/assets", "FixedAssets"],
    ["/budget", "Budget"], ["/projects", "ProjectAccounting"], ["/audit/projects", "ProjectAccounting"],
    ["/procurement", "Procurement"], ["/inventory", "Inventory"], ["/sales", "Sales"],
    ["/expenses", "Expenses"], ["/hr", "HR"], ["/payroll", "HR"], ["/audit/hr", "HR"],
    ["/crm", "CRM"], ["/compliance", "Compliance"], ["/risk", "RiskManagement"],
    ["/reports", "Reporting"], ["/cockpit", "Reporting"], ["/ai/history", "Reporting"],
  ];
  return pages.filter(([prefix]) => matches(prefix)).map(([, code]) => code);
}

export function isPageModuleActive(url: string, active: readonly string[] | undefined): boolean {
  const required = modulesForPage(url);
  return required.length === 0 || required.some((code) => isModuleActive(code, active));
}
