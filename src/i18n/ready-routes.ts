/**
 * Écrans entièrement traduits (périmètre du PoC, C-07). Partout ailleurs, une langue autre que le
 * français affiche un avertissement explicite plutôt qu'un mélange silencieux. Ajouter un écran ici
 * seulement quand tous ses textes passent par les catalogues (contrôle CI des fichiers pilotes).
 * La coquille (menu, barre du haut, connexion) est traduite partout.
 */
export const I18N_READY_PAGES = [
  "/sales", "/settings?tab=languages",
  // Module RH / Paie : chaque écran, tous onglets compris.
  "/hr", "/hr/transactions", "/hr/time", "/hr/me", "/hr/payments", "/hr/employees", "/hr/payroll",
  "/hr/reporting", "/hr/control", "/hr/settings", "/payroll",
  // Module Maintenance : chaque écran, tous onglets compris.
  "/maintenance", "/maintenance/transactions", "/maintenance/master-data", "/maintenance/reporting",
  "/maintenance/control", "/maintenance/settings",
  // Grand livre (G-14) : chaque écran, tous onglets compris.
  "/journal", "/journal/transactions", "/journal/master-data", "/journal/charts", "/journal/reporting",
  "/journal/control", "/journal/settings",
] as const;

export function isI18nReady(pathname: string, search = ""): boolean {
  const tab = new URLSearchParams(search).get("tab");
  const page = tab ? `${pathname}?tab=${tab}` : pathname;
  const ready = I18N_READY_PAGES as readonly string[];
  // Une route listée sans onglet est traduite sur tous ses onglets ; sinon seul l'onglet listé l'est.
  return ready.includes(pathname) || ready.includes(page);
}
