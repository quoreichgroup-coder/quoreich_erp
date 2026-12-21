import type { Page } from "@playwright/test";

/** La liste des équipements est paginée par code : les sociétés de test en accumulent, on cherche donc celui du parcours. */
export const chercherEquipement = (page: Page, texte: string) => page.getByLabel("Rechercher un équipement").fill(texte);

/** Change de vue dans l'onglet Planification. */
export const vuePlanning = (page: Page, nom: "Planning" | "Ordres ouverts" | "Arrêts planifiés" | "Références de planning") =>
  page.getByRole("tab", { name: nom, exact: true }).click();
