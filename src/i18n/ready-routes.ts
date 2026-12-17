/**
 * Écrans entièrement traduits (périmètre du PoC, C-07). Partout ailleurs, une langue autre que le
 * français affiche un avertissement explicite plutôt qu'un mélange silencieux. Ajouter un écran ici
 * seulement quand tous ses textes passent par les catalogues (contrôle CI des fichiers pilotes).
 * La coquille (menu, barre du haut, connexion) est traduite partout.
 */
export const I18N_READY_PAGES = [
  "/sales", "/settings?tab=languages",
  "/production", "/production/transactions", "/production/transactions?tab=reviews",
  "/production/transactions?tab=routing-reviews",
  "/production/transactions?tab=version-reviews",
  "/production/reporting?tab=forecast-preview",
  "/production/reporting?tab=demand-plans",
  "/production/master-data?tab=versions", "/production/reporting?tab=version-requirements", "/production/control?tab=version-history",
  "/production/master-data", "/production/master-data?tab=boms", "/production/master-data?tab=sites",
  "/production/master-data?tab=resources", "/production/master-data?tab=routings",
  "/production/reporting", "/production/reporting?tab=requirements", "/production/reporting?tab=routing-times",
  "/production/control", "/production/control?tab=history", "/production/control?tab=routing-history", "/production/control?tab=resource-history",
  "/production/settings", "/production/settings?tab=rules", "/production/settings?tab=access",
] as const;

export function isI18nReady(pathname: string, search = ""): boolean {
  const tab = new URLSearchParams(search).get("tab");
  const page = tab ? `${pathname}?tab=${tab}` : pathname;
  return (I18N_READY_PAGES as readonly string[]).includes(page);
}
