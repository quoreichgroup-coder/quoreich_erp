/**
 * Écrans entièrement traduits (périmètre du PoC, C-07). Partout ailleurs, une langue autre que le
 * français affiche un avertissement explicite plutôt qu'un mélange silencieux. Ajouter un écran ici
 * seulement quand tous ses textes passent par les catalogues (contrôle CI des fichiers pilotes).
 * La coquille (menu, barre du haut, connexion) est traduite partout.
 */
export const I18N_READY_PAGES = [
  "/settings?tab=languages", "/settings?tab=capabilities", "/settings?tab=security", "/account/password",
  // Ventes : chaque écran, tous onglets compris.
  "/sales", "/sales/transactions", "/sales/master-data", "/sales/reporting", "/sales/control", "/sales/settings",
  // Module RH / Paie : chaque écran, tous onglets compris.
  "/hr", "/hr/transactions", "/hr/time", "/hr/me", "/hr/payments", "/hr/employees", "/hr/payroll",
  "/hr/reporting", "/hr/control", "/hr/settings", "/payroll",
  // Module Maintenance : chaque écran, tous onglets compris.
  "/maintenance", "/maintenance/transactions", "/maintenance/master-data", "/maintenance/reporting",
  "/maintenance/control", "/maintenance/settings",
  // Grand livre (G-14) : chaque écran, tous onglets compris.
  "/journal", "/journal/transactions", "/journal/master-data", "/journal/charts", "/journal/reporting",
  "/journal/control", "/journal/settings",
  // Trésorerie : chaque écran, tous onglets compris.
  "/treasury", "/treasury/transactions", "/treasury/master-data", "/treasury/reporting", "/treasury/control", "/treasury/settings",
  // Immobilisations : chaque écran, tous onglets compris.
  "/assets", "/assets/transactions", "/assets/master-data", "/assets/reporting", "/assets/control", "/assets/settings",
  // Stocks : chaque écran, tous onglets compris.
  "/inventory", "/inventory/transactions", "/inventory/master-data", "/inventory/reporting", "/inventory/control", "/inventory/settings",
  // Arrêts : chaque écran, tous onglets compris.
  "/downtime", "/downtime/transactions", "/downtime/master-data", "/downtime/reporting", "/downtime/control", "/downtime/settings",
  "/downtime/shifts", "/downtime/import",
  "/production", "/production/transactions", "/production/transactions?tab=reviews",
  "/production/transactions?tab=routing-reviews",
  "/production/transactions?tab=version-reviews",
  "/production/transactions?tab=forecast-preview",
  "/production/transactions?tab=demand-plans",
  "/production/master-data?tab=versions", "/production/reporting?tab=version-requirements", "/production/control?tab=version-history",
  "/production/master-data", "/production/master-data?tab=boms", "/production/master-data?tab=sites",
  "/production/master-data?tab=resources", "/production/master-data?tab=routings",
  "/production/reporting", "/production/reporting?tab=requirements", "/production/reporting?tab=routing-times",
  "/production/control", "/production/control?tab=history", "/production/control?tab=routing-history", "/production/control?tab=resource-history",
  "/production/settings", "/production/settings?tab=rules", "/production/settings?tab=access", "/production/settings?tab=posting",
  // Derniers écrans traduits (29 déc. 2026).
  "/", "/receivables", "/receivables/transactions", "/receivables/aging", "/receivables/reporting", "/receivables/control", "/receivables/settings", "/customers", "/payables", "/payables/transactions", "/payables/payment-planning", "/payables/reporting", "/payables/control", "/payables/settings", "/suppliers", "/budget", "/budget/transactions", "/budget/master-data", "/budget/reporting", "/budget/control", "/budget/settings", "/projects", "/projects/transactions", "/projects/master-data", "/projects/reporting", "/projects/control", "/projects/settings", "/audit/projects", "/procurement", "/procurement/transactions", "/procurement/master-data", "/procurement/reporting", "/procurement/control", "/procurement/settings", "/compliance", "/compliance/transactions", "/compliance/master-data", "/compliance/reporting", "/compliance/control", "/compliance/settings", "/risk", "/risk/transactions", "/risk/master-data", "/risk/reporting", "/risk/control", "/risk/settings", "/expenses", "/expenses/transactions", "/expenses/master-data", "/expenses/reporting", "/expenses/control", "/expenses/settings", "/admin/modules", "/admin/import", "/admin/backups", "/ai/history", "/audit/hr", "/crm", "/crm/contacts", "/crm/opportunities", "/crm/reminders", "/crm/reporting", "/crm/control", "/crm/settings", "/cockpit", "/cockpit/consolidated", "/alerts", "/reports", "/settings", "/docs",
] as const;

export function isI18nReady(pathname: string, search = ""): boolean {
  const tab = new URLSearchParams(search).get("tab");
  const page = tab ? `${pathname}?tab=${tab}` : pathname;
  const ready = I18N_READY_PAGES as readonly string[];
  // Une route listée sans onglet est traduite sur tous ses onglets ; sinon seul l'onglet listé l'est.
  return ready.includes(pathname) || ready.includes(page);
}
