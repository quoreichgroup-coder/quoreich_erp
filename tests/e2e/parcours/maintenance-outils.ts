import { expect, type Page } from "@playwright/test";

/** La liste des équipements est paginée par code : les sociétés de test en accumulent, on cherche donc celui du parcours. */
export const chercherEquipement = (page: Page, texte: string) => page.getByLabel("Rechercher un équipement").fill(texte);

/** Change de vue dans l'onglet Planification. */
export const vuePlanning = (page: Page, nom: "Planning" | "Ordres ouverts" | "Arrêts planifiés" | "Références de planning") =>
  page.getByRole("tab", { name: nom, exact: true }).click();

/** Lance une commande de l'ordre ouvert, qu'elle soit à vue ou rangée dans « Plus d'actions ». */
export async function actionOrdre(page: Page, nom: string) {
  const barre = page.getByTestId("eam-order-actions");
  await barre.waitFor();
  const bouton = barre.getByRole("button", { name: nom, exact: true });
  const menu = barre.getByRole("button", { name: "Plus d'actions" });
  // La barre suit l'état de l'ordre : on attend que la commande soit proposée, à vue ou dans le menu.
  await bouton.or(menu).first().waitFor();
  if (await bouton.count()) return bouton.click();
  await menu.click();
  await page.getByRole("menuitem", { name: nom, exact: true }).click();
}

export const fermerFiche = (page: Page) => page.getByRole("button", { name: "Retour aux équipements" }).click();

/** Code attribué par la numérotation (V484), lu dans la ligne du tableau qui porte un texte propre à l'exécution. */
export async function codeAttribue(page: Page, texte: string, forme: RegExp): Promise<string> {
  const ligne = page.locator("tr").filter({ hasText: texte }).first();
  await expect(ligne).toContainText(forme);
  return (await ligne.innerText()).match(forme)![0];
}

/** Amène la frise du planning sur la période du calendrier qui contient ce jour ; `suivante` ajoute la période d'après. */
export async function voirPeriode(page: Page, jour: string, echelle: "Semaine" | "Mois" | "Trimestre" | "Semestre", suivante = false) {
  // L'échelle d'abord : la date se cale ensuite sur le début de sa période.
  await page.getByTestId("eam-gantt-scale").getByRole("button", { name: echelle }).click();
  await page.getByLabel("Période", { exact: true }).fill(jour);
  if (suivante) await page.getByRole("button", { name: "Période suivante" }).click();
}
/** Cellule « Capacité » d'un poste dans le tableau du planning ; au-delà d'une page de postes, on le cherche d'abord. */
export async function capacitePoste(page: Page, poste: string) {
  const tableau = page.getByRole("table", { name: "Charge des postes de travail" });
  await expect(tableau.locator("tbody tr").first()).toContainText(" h");
  const recherche = page.getByLabel("Rechercher dans le tableau");
  if (await recherche.isVisible()) await recherche.fill(poste);
  // La colonne se trouve par son titre : une colonne ajoutée ne fait pas lire une autre valeur.
  const titres = await tableau.locator("thead th").allInnerTexts();
  const rang = titres.findIndex((t) => t.trim().startsWith("Capacité"));
  expect(rang, titres.join(" | ")).toBeGreaterThanOrEqual(0);
  return tableau.locator("tbody tr").filter({ hasText: poste }).locator("td").nth(rang);
}

/** Liste « Ordres ouverts » du planning : au-delà d'une page, on y cherche l'ordre du parcours. */
export async function chercherOrdreOuvert(page: Page, texte: string) {
  const liste = page.getByRole("tabpanel", { name: "Ordres ouverts" });
  await expect(liste.locator("tbody tr").filter({ hasText: /OTM-/ }).first()).toBeVisible();
  const recherche = liste.getByLabel("Rechercher dans le tableau");
  if (await recherche.isVisible()) await recherche.fill(texte);
}

/** Onglet d'une fiche d'ordre : « Pièces », « Relations », « Coûts et prestations »… */
export const ongletOrdre = (page: Page, nom: string) => page.getByTestId("eam-order-sections").getByRole("tab", { name: new RegExp(`^${nom}`) }).click();
