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
/** Site « Site S » et poste « WS » rattaché à ce site. */
export async function siteEtPoste(page: Page, S: string) {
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
  await enregistrer(page);
  await page.goto("/production/master-data?tab=resources");
  await choisir(page, "Poste Maintenance", `W${S}`);
  await choisir(page, "Site", `Site ${S}`);
  await page.getByRole("button", { name: "Rattacher le poste" }).click();
  await expect(page.getByText("Rattachement validé et historisé.")).toBeVisible();
}
