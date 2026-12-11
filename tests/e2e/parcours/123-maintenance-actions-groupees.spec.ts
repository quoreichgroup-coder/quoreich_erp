import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { identifiants, RUN, SUR_SITE, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Maintenance (module « en développement ») : actions groupées sur la liste des ordres de travail. Deux ordres en
 * brouillon sont sélectionnés ; la libération groupée n'est pas proposée à leur auteur (deuxième personne) ; la
 * sélection s'exporte, puis les deux ordres sont annulés avec un seul motif.
 * Parcours sur site seulement (V231–V254 ne sont pas déployées dans le nuage).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
test.skip(!SUR_SITE, "V231–V254 ne sont pas déployées dans le nuage : parcours sur site seulement");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

async function ordre(page: Page, equipement: string, objet: string) {
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.locator("tr").filter({ hasText: objet })).toContainText(/OTM-\d{4}-\d{4}/);
  return (await page.locator("tr").filter({ hasText: objet }).innerText()).match(/OTM-\d{4}-\d{4}/)![0];
}

test("maintenance : actions groupées sur les ordres de travail", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Convoyeur à bande ${RUN}`;
  const objets = [`Tendre la bande ${RUN}`, `Graisser les rouleaux ${RUN}`];

  obs.etape("équipement et deux ordres en brouillon");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Désignation").fill(equipement);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/maintenance/master-data");
  await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const numeros = [await ordre(page, equipement, objets[0]), await ordre(page, equipement, objets[1])];

  obs.etape("sélection : la libération revient à une autre personne");
  await page.goto("/maintenance/transactions?tab=orders");
  for (const n of numeros) await page.getByRole("checkbox", { name: `Sélectionner l'ordre ${n}`, exact: true }).check();
  const barre = page.getByTestId("eam-orders-bulk");
  await expect(barre).toContainText("2 sélectionnée(s)");
  await expect(barre.getByRole("button", { name: /^Libérer/ })).toHaveCount(0);

  obs.etape("export de la sélection");
  const telechargement = page.waitForEvent("download");
  await barre.getByRole("button", { name: "Exporter", exact: true }).click();
  const fichier = await telechargement;
  expect(fichier.suggestedFilename()).toMatch(/^ordres-de-travail.*\.csv$/);
  const contenu = await readFile((await fichier.path())!, "utf-8");
  for (const n of numeros) expect(contenu).toContain(n);
  expect(contenu).toContain("Brouillon");

  obs.etape("annulation groupée avec un motif");
  await barre.getByRole("button", { name: "Annuler (2)" }).click();
  d = page.getByRole("dialog");
  await expect(d).toContainText("Annuler 2 ordre(s)");
  await d.getByLabel("Motif *").fill(`Doublon de saisie ${RUN}`);
  await d.getByRole("button", { name: "Confirmer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "2 ordre(s) annulé(s)")).toBeVisible();
  await expect(barre).toBeHidden();
  for (const o of objets) await expect(page.locator("tr").filter({ hasText: o })).toContainText("Annulé");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
