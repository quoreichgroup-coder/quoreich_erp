import { test, expect } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { chercherEquipement } from "./maintenance-outils";
import { choisir, enregistrer, motifs, siteEtPoste } from "../sur-site/arrets-outils";

/*
 * V760 à V764 : un concasseur de classe A tombe en panne. La Maintenance reçoit un avis, jamais un ordre ; la reprise termine
 * la panne ; un avis retiré ne revient pas ; l'arrêt se retrouve dans la fiche de la machine ; une pièce critique épuisée
 * sonne dans la cloche. Les données restent dans la société de test.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
const S = `M${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
const PASSAGE = 11 * 60_000;
const MACHINE = `Concasseur giratoire ${S}`;
const ilYA = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().slice(0, 16);

test("arrêts, maintenance et stocks : avis selon la classe, panne terminée, pièce critique", async ({ page }) => {
  test.setTimeout(PASSAGE + 420_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const registre = page.getByRole("table", { name: "Registre des arrêts" }).locator("tbody tr");
  const declarer = async (debut: number) => {
    await page.goto("/downtime/transactions");
    await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
    await choisir(page, "Point d'arrêt", `P${S}`);
    await d.getByLabel("Début de l'arrêt").fill(ilYA(debut));
    await choisir(page, "Motif", "PANNE-MECA");
  };

  obs.etape("site, poste et machine, puis classe A par ses conséquences");
  await siteEtPoste(page, S);
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  await d.getByLabel("Désignation").fill(MACHINE);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await enregistrer(page);
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, MACHINE);
  const fiche = page.locator("tr").filter({ hasText: MACHINE });
  await fiche.getByRole("button", { name: "Décrire" }).click();
  await enregistrer(page);
  await fiche.getByRole("button", { name: "Fiche" }).click();
  await page.locator("#eam-sheet-criticality").getByRole("button", { name: "Évaluer la criticité" }).click();
  const evaluation = page.getByRole("dialog").last();
  for (const champ of await evaluation.locator("select[id^='eam-assess-']").all()) await champ.selectOption("low");
  await evaluation.locator("#eam-assess-production").selectOption("high");
  await evaluation.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator("#eam-sheet-criticality")).toContainText("A · Élevée");

  obs.etape("ligne et point d'arrêt sur cette machine");
  await page.goto("/downtime/master-data");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill("Concassage secondaire");
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Concasseur giratoire");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByLabel("Valable du").fill("2026-01-01");
  const equipement = d.getByLabel("Équipement (facultatif)");
  await equipement.fill(MACHINE);
  const proposition = page.locator("datalist option", { hasText: MACHINE });
  await expect(proposition).toBeAttached();
  const code = await proposition.getAttribute("value") ?? "";
  await equipement.fill(code);
  await enregistrer(page);
  await motifs(page);

  obs.etape("panne : l'écran annonce l'avis, l'avis part seul, sans ordre de travail");
  await declarer(120);
  await expect(d.getByText(/Machine critique : un avis part seul/)).toBeVisible();
  await enregistrer(page);
  await choisir(page, "Filtrer par point", `P${S}`);
  await expect(registre).toHaveCount(1);
  await expect(registre.first()).toContainText("AVM-");
  await registre.first().getByRole("button").first().click();
  await d.getByRole("tab", { name: /Avis/ }).click();
  const avis = d.getByRole("link", { name: /AVM-/ });
  const numero = (await avis.innerText()).match(/AVM-[\d-]+/)![0];
  await page.screenshot({ path: test.info().outputPath("arret-avis.png") });
  await avis.click();
  await expect(page).toHaveURL(/\/maintenance\/transactions\?notification=/);
  const ficheAvis = page.getByTestId("eam-notification-sheet");
  await expect(ficheAvis).toContainText(numero);
  await expect(ficheAvis).not.toContainText(/OTM?-\d{4}/);
  await expect(ficheAvis.getByRole("button", { name: "Créer l'ordre" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("avis-maintenance.png") });

  obs.etape("la reprise termine aussi la panne en Maintenance");
  await page.goBack();
  await d.getByLabel("Heure de reprise").fill(ilYA(30));
  await expect(d.getByRole("checkbox", { name: new RegExp(`panne est terminée \\(avis ${numero}\\)`) })).toBeChecked();
  await d.getByRole("button", { name: "Enregistrer la reprise" }).click();
  await expect(d.getByRole("button", { name: "Enregistrer la reprise" })).toBeHidden();
  await d.getByRole("tab", { name: /Avis/ }).click();
  await expect(d.getByText(/panne terminée le/)).toBeVisible();

  obs.etape("deuxième panne, fausse alerte : l'avis retiré avec motif ne revient pas");
  await declarer(25);
  await enregistrer(page);
  await choisir(page, "Filtrer par point", `P${S}`);
  await expect(registre).toHaveCount(2);
  await registre.filter({ hasText: "Ouvert" }).getByRole("button").first().click();
  await d.getByRole("tab", { name: /Avis/ }).click();
  await d.getByRole("button", { name: "Retirer l'avis" }).click();
  await page.getByRole("dialog").last().getByLabel("Motif", { exact: true }).fill("Capteur débranché");
  await page.getByRole("dialog").last().getByRole("button", { name: /Retirer|Confirmer/ }).click();
  await expect(d.getByRole("link", { name: /AVM-/ })).toHaveCount(0);
  await d.getByLabel("Heure de reprise").fill(ilYA(5));
  await d.getByRole("button", { name: "Enregistrer la reprise" }).click();
  await expect(d.getByRole("button", { name: "Enregistrer la reprise" })).toBeHidden();
  await expect(d.getByRole("note")).toHaveCount(0);

  obs.etape("aucun écart ne reste pour ce point, et la fiche de la machine montre ses deux arrêts");
  await page.goto("/downtime/control?tab=gaps");
  await expect(page.getByText("Ce que l'arrêt et son avis ne disent pas de la même façon", { exact: false })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: `P${S}` })).toHaveCount(0);
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, MACHINE);
  await fiche.getByRole("button", { name: "Fiche" }).click();
  await expect(page.getByTestId("eam-equipment-sheet")).toContainText("ARR-");
  await page.screenshot({ path: test.info().outputPath("fiche-machine.png"), fullPage: true });

  obs.etape("une pièce critique épuisée sonne dans la cloche et mène à sa ligne de stock");
  const piece = `Couronne dentée ${S}`;
  await page.goto("/inventory/master-data");
  await page.getByRole("tab", { name: /Articles/ }).click();
  await page.getByRole("button", { name: "Nouvel article" }).click();
  await d.getByLabel("Libellé").fill(piece);
  const unite = d.getByLabel("Unité", { exact: true });
  await expect(unite.locator("option")).not.toHaveCount(1);
  await unite.selectOption({ index: 1 });
  await enregistrer(page);
  await page.goto("/maintenance/master-data?tab=critical-parts");
  await page.getByRole("button", { name: "Ajouter une pièce" }).click();
  const choix = d.locator("#eam-critical-item");
  await choix.selectOption({ label: await choix.locator("option", { hasText: piece }).innerText() });
  await d.getByLabel("Motif").fill("Arrête le concassage, délai de trois mois");
  await enregistrer(page);
  await page.getByTestId("notification-bell").click();
  const alerte = page.getByRole("listitem").filter({ hasText: piece });
  await expect(alerte).toBeVisible({ timeout: PASSAGE });
  await expect(alerte).toContainText("Pièce critique à commander");
  await page.screenshot({ path: test.info().outputPath("cloche.png") });
  await alerte.getByRole("menuitem", { name: /^Ouvrir/ }).click();
  await expect(page).toHaveURL(/\/inventory\/control\?item=/);
  await expect(page.getByText(piece).first()).toBeVisible();
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
