import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { assurerRoleApprobateur, pageApprobateur } from "./actions";
import { choisir, enregistrer, motifs, siteEtPoste } from "../sur-site/arrets-outils";

/*
 * V562 et V563 : le quart d'hier, 08:00 à 18:00 (600 min), sur une ligne de broyage. L'auteur le soumet, le chef de quart accuse
 * réception et approuve, un arrêt oublié est refusé, le responsable rouvre, et la seconde approbation garde la première.
 * Les données restent dans la société de test.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");
const S = `Q${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
const HIER = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const AFFICHE = HIER.split("-").reverse().join("/");

const quarts = (page: Page) => page.getByRole("table", { name: "Quarts" }).locator("tbody tr");
async function ouvrir(page: Page, statut: string | RegExp) {
  await page.goto("/downtime/shifts");
  await choisir(page, "Ligne", `L${S}`);
  const rangee = quarts(page).filter({ hasText: AFFICHE }).filter({ hasText: `L${S}` });
  await expect(rangee).toHaveCount(1);
  await expect(rangee).toContainText(statut);
  await rangee.getByRole("button").click();
  await expect(page.getByTestId("dt-quart-availability")).toBeVisible();
}
async function arret(page: Page, de: string, a: string) {
  await page.goto("/downtime/transactions");
  await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
  await choisir(page, "Point d'arrêt", `P${S}`);
  await page.getByLabel("Début de l'arrêt").fill(`${HIER}T${de}`);
  await page.getByLabel("Reprise").fill(`${HIER}T${a}`);
  await choisir(page, "Motif", "PANNE-MECA");
}

test("quart : soumettre, accuser réception, approuver, rouvrir et approuver de nouveau", async ({ page, browser }) => {
  test.setTimeout(420_000);
  const base = test.info().project.use.baseURL;
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  await assurerRoleApprobateur(browser, base, page, "Chef de quart");

  obs.etape("ligne, point et quart de jour");
  await siteEtPoste(page, S);
  await page.goto("/downtime/master-data");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill("Broyage");
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Broyeur à boulets");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);
  await motifs(page);
  await page.getByRole("tab", { name: "Quarts" }).click();
  await page.getByRole("button", { name: "Ajouter un quart" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`J${S}`);
  await d.getByLabel("Libellé").fill("Équipe de jour");
  await choisir(page, "Site", `Site ${S}`);
  await d.getByLabel("Début", { exact: true }).fill("08:00");
  await d.getByLabel("Fin", { exact: true }).fill("18:00");
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);

  obs.etape("une heure de panne hier, puis le quart se soumet avec des consignes");
  await arret(page, "09:00", "10:00");
  await enregistrer(page);
  await page.getByRole("link", { name: "Quarts" }).click();
  await ouvrir(page, "À soumettre");
  await expect(page.getByTestId("dt-quart-stopped")).toContainText("1 h 00");
  await page.getByLabel("Consignes pour l'équipe suivante").fill("Surveiller la température du palier du broyeur.");
  await page.screenshot({ path: test.info().outputPath("a-soumettre.png") });
  await page.getByRole("button", { name: "Soumettre le quart" }).click();
  await d.getByRole("tab", { name: /Historique/ }).click();
  await expect(d.getByRole("region", { name: "Historique" })).toContainText("Soumis");
  await expect(d.getByRole("button", { name: "Accuser réception" })).toBeHidden();

  obs.etape("le chef de quart accuse réception ; le temps sans preuve l'empêche d'approuver");
  const { ctx, page: chef } = await pageApprobateur(browser, base);
  const vu = surveiller(chef);
  await ouvrir(chef, "Soumis");
  await expect(chef.getByText("Surveiller la température du palier du broyeur.")).toBeVisible();
  await chef.getByRole("button", { name: "Accuser réception" }).click();
  await chef.getByLabel("Remarque (facultative)").fill("Température relevée toutes les heures");
  await chef.getByRole("dialog", { name: "Accuser réception" }).getByRole("button", { name: "Accuser réception" }).click();
  await expect(chef.getByText(/Température relevée toutes les heures/).first()).toBeVisible();
  await expect(chef.getByRole("list", { name: "Avant d'approuver" })).toContainText("temps sans preuve");
  await expect(chef.getByRole("button", { name: "Approuver", exact: true })).toBeDisabled();

  obs.etape("la preuve ajoutée, le chef approuve : disponibilité de 90 %");
  await page.goto("/downtime/control");
  await page.getByRole("button", { name: `Constats de P${S}` }).click();
  await d.getByLabel("Heure observée").fill(`${HIER}T08:00`);
  await d.getByLabel("Motif de la saisie tardive").fill("Ronde notée sur papier");
  await d.getByRole("button", { name: "Ajouter le constat" }).click();
  await expect(d.getByRole("listitem").filter({ hasText: "Ronde notée sur papier" })).toBeVisible();
  await ouvrir(chef, "Soumis");
  await chef.getByRole("button", { name: "Approuver", exact: true }).click();
  await expect(chef.getByText(/^Révision 1, approuvée par/)).toBeVisible();
  await expect(chef.getByTestId("dt-quart-availability")).toContainText("90 %");
  await expect(chef.getByRole("button", { name: "Rouvrir" })).toBeHidden();

  obs.etape("un arrêt oublié est refusé, avec le quart à faire rouvrir");
  obs.refusAttendu(/faites-le rouvrir/);
  await arret(page, "14:00", "15:00");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d.getByRole("alert")).toContainText(`Le quart J${S} du ${AFFICHE} est approuvé`);

  obs.etape("le responsable rouvre, l'arrêt entre, le quart est soumis de nouveau");
  await ouvrir(page, "Approuvé");
  await page.getByRole("button", { name: "Rouvrir" }).click();
  await page.getByRole("dialog", { name: "Rouvrir" }).getByLabel("Motif").fill("Arrêt de 14 h oublié");
  await page.getByRole("dialog", { name: "Rouvrir" }).getByRole("button", { name: "Rouvrir" }).click();
  await expect(page.getByText("À reprendre : Arrêt de 14 h oublié")).toBeVisible();
  await arret(page, "14:00", "15:00");
  await enregistrer(page);
  await ouvrir(page, "Renvoyé");
  await page.getByRole("button", { name: "Soumettre le quart" }).click();
  await expect(page.getByRole("button", { name: "Soumettre le quart" })).toBeHidden();

  obs.etape("le chef renvoie avec un motif, l'auteur ouvre l'arrêt depuis le quart puis soumet encore");
  await ouvrir(chef, "Soumis");
  await chef.getByRole("button", { name: "Renvoyer" }).click();
  await chef.getByRole("dialog", { name: "Renvoyer" }).getByLabel("Motif").fill("Préciser la panne de 14 h");
  await chef.getByRole("dialog", { name: "Renvoyer" }).getByRole("button", { name: "Renvoyer" }).click();
  await expect(chef.getByText("À reprendre : Préciser la panne de 14 h")).toBeVisible();
  await ouvrir(page, "Renvoyé");
  await page.getByRole("table", { name: "Arrêts du quart" }).getByRole("button").last().click();
  const panneau = page.getByRole("dialog", { name: /^ARR-/ });
  await panneau.getByLabel("Commentaire 1").fill("Courroie du convoyeur");
  await panneau.getByRole("button", { name: "Enregistrer les motifs" }).click();
  await expect(page.getByText("Motifs enregistrés").first()).toBeVisible();
  await panneau.getByRole("tab", { name: /Historique/ }).click();
  await expect(panneau.getByRole("region", { name: "Historique" })).toContainText("Motifs modifiés");
  // Le panneau ne se ferme pas tant qu'il s'actualise : au nuage, l'actualisation dure plus que le message.
  await expect(panneau.getByRole("button", { name: "Corriger les heures" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(panneau).toBeHidden();
  await page.getByRole("button", { name: "Soumettre le quart" }).click();
  await expect(page.getByRole("button", { name: "Soumettre le quart" })).toBeHidden();

  obs.etape("seconde approbation : 80 %, et la première révision reste lisible et imprimable");
  await ouvrir(chef, "Soumis");
  await chef.getByRole("button", { name: "Approuver", exact: true }).click();
  await expect(chef.getByText(/^Révision 2, approuvée par/)).toBeVisible();
  await expect(chef.getByTestId("dt-quart-availability")).toContainText("80 %");
  await chef.screenshot({ path: test.info().outputPath("approuve.png") });
  await choisir(chef, "Version affichée", "Révision 1");
  await expect(chef.getByTestId("dt-quart-availability")).toContainText("90 %");
  await choisir(chef, "Version affichée", "Version actuelle");
  await expect(chef.getByTestId("dt-quart-availability")).toContainText("80 %");
  await chef.getByRole("dialog").getByRole("button", { name: "Exporter" }).click();
  const fichier = chef.waitForEvent("download");
  await chef.getByRole("menuitem", { name: "PDF" }).click();
  const pdf = await fichier;
  expect(pdf.suggestedFilename()).toMatch(/^releve-quart-.*\.pdf$/);
  await pdf.saveAs(test.info().outputPath("releve.pdf"));
  expect(vu.inattendus(), JSON.stringify(vu.inattendus(), null, 1)).toEqual([]);
  await ctx.close();

  obs.etape("liste, panneau et réglages tiennent sur un téléphone");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/downtime/settings?tab=approval");
  await expect(page.getByRole("checkbox", { name: /Une autre personne que celle qui a soumis/ })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await ouvrir(page, "Approuvé");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(await d.evaluate((panneau) => panneau.scrollWidth - panneau.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath("telephone.png") });
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
