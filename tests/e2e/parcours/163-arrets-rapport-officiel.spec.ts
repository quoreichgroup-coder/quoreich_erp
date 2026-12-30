import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { assurerRoleApprobateur, pageApprobateur } from "./actions";
import { choisir, enregistrer, motifs, siteEtPoste } from "../sur-site/arrets-outils";

/*
 * V565 et V566 : un moteur remplacé, arrêté 27 h, finit hier à 10:00 dans le quart 08:00 à 18:00 (600 min). Le quart s'approuve,
 * mais la durée doit être acceptée par le chef avant le rapport officiel (80 %). Une heure corrigée après réouverture rend le
 * rapport à réviser ; la version 2 dit 70 %, la version 1 garde 80 %. Les données restent dans la société de test.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");
const S = `O${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
const jour = (recul: number) => new Date(Date.now() - recul * 86_400_000).toISOString().slice(0, 10);
const HIER = jour(1), AVANT = jour(2);
const AFFICHE = HIER.split("-").reverse().join("/");

async function ouvrirQuart(page: Page, statut: string) {
  await page.goto("/downtime/shifts");
  await choisir(page, "Ligne", `L${S}`);
  const rangee = page.getByRole("table", { name: "Quarts" }).locator("tbody tr").filter({ hasText: AFFICHE }).filter({ hasText: `L${S}` });
  await expect(rangee).toHaveCount(1);
  await expect(rangee).toContainText(statut);
  await rangee.getByRole("button").click();
  await expect(page.getByTestId("dt-quart-availability")).toBeVisible();
}
async function ouvrirArret(page: Page) {
  await page.goto(`/downtime/transactions?situation=review&search=P${S}`);
  await page.getByRole("table", { name: "Registre des arrêts" }).locator("tbody tr").filter({ hasText: `P${S}` }).getByRole("button").click();
  await expect(page.getByRole("note")).toContainText("Durée à vérifier");
}
async function accepter(page: Page, motif: string) {
  await ouvrirArret(page);
  await page.getByRole("button", { name: "Accepter la durée" }).click();
  const fenetre = page.getByRole("dialog", { name: "Accepter la durée" });
  await fenetre.getByLabel("Motif").fill(motif);
  await fenetre.getByRole("button", { name: "Accepter la durée" }).click();
}
async function soumettreEtApprouver(page: Page, chef: Page, statut: string) {
  await ouvrirQuart(page, statut);
  await page.getByRole("button", { name: "Soumettre le quart" }).click();
  await expect(page.getByRole("button", { name: "Soumettre le quart" })).toBeHidden();
  await ouvrirQuart(chef, "Soumis");
  await chef.getByRole("button", { name: "Approuver", exact: true }).click();
  await expect(chef.getByText(/approuvée par/).first()).toBeVisible();
}
async function preparer(page: Page, ligne = "") {
  await page.goto("/downtime/reporting?tab=official");
  await page.getByRole("button", { name: "Préparer un rapport" }).click();
  await choisir(page, "Site", `Site ${S}`);
  if (ligne) await choisir(page, "Ligne", ligne);
  await page.getByRole("dialog").getByLabel("Du", { exact: true }).fill(HIER);
  await page.getByRole("dialog").getByLabel("Au", { exact: true }).fill(HIER);
}

test("rapport officiel : bloqué, accepté, publié, à réviser, version 2, retiré", async ({ page, browser }) => {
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
  await d.getByLabel("Libellé").fill("Concassage primaire");
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Concasseur à mâchoires");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);
  await motifs(page);

  obs.etape("sans quart, le contrôle nomme la ligne");
  await page.goto("/downtime/control?tab=points");
  await expect(page.getByRole("note")).toContainText(`L${S}`);
  await page.getByRole("link", { name: "Voir les quarts" }).click();
  await page.getByRole("button", { name: "Ajouter un quart" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`J${S}`);
  await d.getByLabel("Libellé").fill("Équipe de jour");
  await choisir(page, "Site", `Site ${S}`);
  await d.getByLabel("Début", { exact: true }).fill("08:00");
  await d.getByLabel("Fin", { exact: true }).fill("18:00");
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);

  obs.etape("un arrêt de 27 h se termine hier à 10:00");
  await page.goto("/downtime/transactions");
  await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
  await choisir(page, "Point d'arrêt", `P${S}`);
  await page.getByLabel("Début de l'arrêt").fill(`${AVANT}T07:00`);
  await page.getByLabel("Reprise").fill(`${HIER}T10:00`);
  await choisir(page, "Motif", "PANNE-MECA");
  await enregistrer(page);

  obs.etape("rien n'est approuvé : le rapport dit quel quart manque");
  await preparer(page);
  const avant = page.getByRole("region", { name: "À régler avant de publier" });
  await expect(avant).toContainText("1 quart n'est pas approuvé");
  await expect(avant.getByRole("link", { name: new RegExp(`J${S}`) })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publier le rapport" })).toBeDisabled();

  obs.etape("le quart s'approuve, la durée reste à vérifier et bloque le rapport");
  const { ctx, page: chef } = await pageApprobateur(browser, base);
  const vu = surveiller(chef);
  await soumettreEtApprouver(page, chef, "À soumettre");
  await preparer(page);
  await expect(avant).toContainText("Durées à vérifier");
  await page.screenshot({ path: test.info().outputPath("bloque.png") });

  obs.etape("l'auteur de l'arrêt ne peut pas l'accepter ; le chef l'accepte avec un motif");
  obs.refusAttendu(/Une autre personne/);
  await accepter(page, "Moteur principal remplacé");
  await expect(d.getByRole("alert").first()).toContainText("Une autre personne");
  await accepter(chef, "Moteur principal remplacé");
  await expect(chef.getByText(/^Durée acceptée par .* : Moteur principal remplacé$/)).toBeVisible();
  await chef.goto("/downtime/reporting?tab=official");
  await expect(chef.getByRole("region", { name: "Rapports officiels", exact: true })).toBeVisible();
  await expect(chef.getByRole("button", { name: "Préparer un rapport" })).toBeHidden();

  obs.etape("publication : 80 %, durée citée, impression");
  await preparer(page);
  await expect(page.getByTestId("dt-official-availability")).toContainText("80 %");
  await page.getByRole("button", { name: "Publier le rapport" }).click();
  await expect(d.getByRole("heading", { name: /^RAR-\d{4}-\d{5} · Version 1$/ })).toBeVisible();
  const numero = (await d.getByRole("heading").first().textContent())!.split(" · ")[0];
  await expect(d.getByRole("region", { name: "Durées inhabituelles" })).toContainText("Moteur principal remplacé");
  await page.screenshot({ path: test.info().outputPath("publie.png") });
  await d.getByRole("button", { name: "Exporter" }).click();
  const fichier = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "PDF" }).click();
  const pdf = await fichier;
  expect(pdf.suggestedFilename()).toBe(`${numero}-v1.pdf`);
  await pdf.saveAs(test.info().outputPath("rapport.pdf"));

  obs.etape("quart rouvert et reprise corrigée : le rapport publié garde 80 % et devient à réviser");
  await ouvrirQuart(page, "Approuvé");
  await page.getByRole("button", { name: "Rouvrir" }).click();
  await page.getByRole("dialog", { name: "Rouvrir" }).getByLabel("Motif").fill("Reprise réelle à 11 h");
  await page.getByRole("dialog", { name: "Rouvrir" }).getByRole("button", { name: "Rouvrir" }).click();
  await expect(page.getByText("À reprendre : Reprise réelle à 11 h")).toBeVisible();
  await page.goto(`/downtime/transactions?search=P${S}`);
  await page.getByRole("table", { name: "Registre des arrêts" }).locator("tbody tr").filter({ hasText: `P${S}` }).getByRole("button").click();
  await page.getByRole("button", { name: "Corriger les heures" }).click();
  const correction = page.getByRole("dialog", { name: "Corriger les heures" });
  await correction.getByLabel("Reprise").fill(`${HIER}T11:00`);
  await correction.getByLabel(/Motif/).fill("Heure lue sur le carnet du conducteur");
  await correction.getByRole("button", { name: "Enregistrer la correction" }).click();
  await expect(page.getByRole("note")).toContainText("28 h 00");
  await page.goto("/downtime");
  await page.getByRole("link", { name: /Rapports officiels à réviser/ }).click();
  await page.getByRole("button", { name: numero }).click();
  await expect(d.getByText(/Un quart de ce rapport a été rouvert/)).toBeVisible();
  await expect(page.getByTestId("dt-official-availability")).toContainText("80 %");

  obs.etape("quart approuvé de nouveau, durée acceptée : version 2 à 70 %, la première reste lisible");
  await soumettreEtApprouver(page, chef, "Renvoyé");
  await accepter(chef, "Durée confirmée par la Maintenance");
  await expect(chef.getByText(/^Durée acceptée par .* : Durée confirmée par la Maintenance$/)).toBeVisible();
  await page.goto("/downtime/reporting?tab=official&status=TO_REVISE");
  await page.getByRole("button", { name: numero }).click();
  await page.getByRole("button", { name: "Préparer une nouvelle version" }).click();
  await expect(page.getByTestId("dt-official-availability")).toContainText("70 %");
  await page.getByRole("button", { name: "Publier la nouvelle version" }).click();
  const version = page.getByRole("dialog", { name: "Publier la nouvelle version" });
  await version.getByLabel("Motif").fill("Reprise corrigée à 11 h");
  await version.getByRole("button", { name: "Publier la nouvelle version" }).click();
  await expect(d.getByRole("heading", { name: `${numero} · Version 2` })).toBeVisible();
  await choisir(page, "Version affichée", "Version 1");
  await expect(page.getByTestId("dt-official-availability")).toContainText("80 %");

  obs.etape("un rapport de ligne publié par erreur se retire avec un motif et reste lisible");
  await preparer(page, `L${S}`);
  await expect(page.getByTestId("dt-official-availability")).toContainText("70 %");
  await page.getByRole("button", { name: "Publier le rapport" }).click();
  await page.getByRole("button", { name: "Retirer le rapport" }).click();
  const retrait = page.getByRole("dialog", { name: "Retirer le rapport" });
  await retrait.getByLabel("Motif").fill("Le rapport du site suffit");
  await retrait.getByRole("button", { name: "Retirer le rapport" }).click();
  await expect(d.getByRole("note")).toContainText("Le rapport du site suffit");
  expect(vu.inattendus(), JSON.stringify(vu.inattendus(), null, 1)).toEqual([]);
  await ctx.close();

  obs.etape("liste, panneau et réglages sur un téléphone");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/downtime/settings?tab=approval");
  await expect(page.getByLabel(/Durée d'arrêt à vérifier/)).toHaveValue("24");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.goto("/downtime/reporting?tab=official");
  await page.getByRole("button", { name: numero }).click();
  await expect(page.getByTestId("dt-official-availability")).toContainText("70 %");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(await d.evaluate((panneau) => panneau.scrollWidth - panneau.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath("telephone.png") });
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
