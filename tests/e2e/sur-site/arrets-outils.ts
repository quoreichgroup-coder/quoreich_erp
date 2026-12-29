import { expect, type Page } from "@playwright/test";

/** Mise en place commune aux parcours Downtime : modules actifs, site et poste créés chez leurs propriétaires. */
export async function activer(page: Page, module: string) {
  await page.goto("/admin/modules");
  const oui = page.getByRole("button", { name: new RegExp(`^Activer ${module}`) });
  const non = page.getByRole("button", { name: new RegExp(`^Désactiver ${module}`) });
  await expect(oui.or(non)).toBeEnabled();
  if (await non.isVisible()) return;
  await oui.click();
  await page.getByRole("dialog").getByRole("button", { name: /Confirmer/ }).click();
  await expect(non).toBeVisible();
}
export async function choisir(page: Page, champ: string, texte: string) {
  const liste = page.getByRole("combobox", { name: champ, exact: true });
  await liste.selectOption(await liste.locator("option", { hasText: texte }).getAttribute("value") ?? "");
}
export async function enregistrer(page: Page) {
  const d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
}
/** Site « Site S » et poste « WS » rattaché à ce site. Un ordre de fabrication ne se lance qu'avec un taux horaire. */
export async function siteEtPoste(page: Page, S: string, taux?: string) {
  const d = page.getByRole("dialog");
  for (const module of ["Maintenance", "Production", "Downtime"]) await activer(page, module);
  await page.goto("/production/master-data?tab=sites");
  await page.getByLabel("Nom du site").fill(`Site ${S}`);
  await page.getByRole("button", { name: "Créer le site" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: `Site ${S}` })).toBeVisible();
  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click();
  await d.getByLabel("Code (automatique si vide)").fill(`W${S}`);
  await d.getByLabel("Nom *").fill(`Concassage ${S}`);
  if (taux) await d.getByLabel("Taux horaire (XOF)").fill(taux);
  await enregistrer(page);
  await page.goto("/production/master-data?tab=resources");
  await choisir(page, "Poste Maintenance", `W${S}`);
  await choisir(page, "Site", `Site ${S}`);
  await page.getByRole("button", { name: "Rattacher le poste" }).click();
  await expect(page.getByText("Rattachement validé et historisé.")).toBeVisible();
}
/** Filtre une colonne d'une liste du module : la ligne cherchée peut être sur une autre page. */
export async function filtrer(page: Page, liste: string, colonne: string, texte: string) {
  await page.getByTestId(`grid-head-${liste}-${colonne}`).click();
  await page.locator(`#grid-filter-${liste}-${colonne}`).fill(texte);
  await page.keyboard.press("Escape");
}
/** Onglet Motifs, avec la liste de départ si la société n'a pas encore de motif. */
export async function motifs(page: Page) {
  await page.getByRole("tab", { name: "Motifs" }).click();
  const lignes = page.getByRole("table", { name: "Motifs" }).locator("tbody tr");
  const proposer = page.getByRole("button", { name: "Proposer une liste de départ" });
  await expect(proposer.or(lignes.filter({ hasText: "Actif" }).first()).first()).toBeVisible();
  if (await proposer.isVisible()) await proposer.click();
  await filtrer(page, "downtime-reasons", "code", "PANNE-MECA");
  await expect(lignes).toHaveCount(1);
}
/** Ferme un formulaire commencé : la saisie est protégée, l'abandon se confirme. */
export async function abandonner(page: Page) {
  await page.getByRole("dialog").getByRole("button", { name: "Annuler", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect(page.getByRole("dialog")).toBeHidden();
}
