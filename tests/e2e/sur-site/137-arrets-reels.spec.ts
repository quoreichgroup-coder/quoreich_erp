import { test, expect } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";
import { abandonner, choisir, enregistrer, motifs, siteEtPoste } from "./arrets-outils";

/*
 * V433 sur site : un arrêt réel, de la déclaration à la reprise, avec ses parts de motif, son avis de maintenance, sa
 * découpe par quart, une pièce jointe et l'export. Tout est relu après rechargement de la page.
 */
const S = `R${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
/** Heure du site (UTC) il y a tant de minutes. */
const ilYA = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().slice(0, 16);

test("arrêt réel : déclarer, reprendre, qualifier, relier et exporter", async ({ page }) => {
  test.setTimeout(420_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const registre = page.getByRole("table", { name: "Registre des arrêts" }).locator("tbody tr");

  obs.etape("site, poste et équipement chez leurs propriétaires");
  await siteEtPoste(page, S);
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  await d.getByLabel("Désignation").fill(`Concasseur ${S}`);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await enregistrer(page);

  obs.etape("ligne, point, motifs et quarts");
  await page.goto("/downtime/master-data");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill(`Ligne ${S}`);
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Concasseur");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByLabel("Valable du").fill("2026-01-01");
  const equipement = d.getByLabel("Équipement (facultatif)");
  await equipement.fill(`Concasseur ${S}`);
  const proposition = page.locator("datalist option", { hasText: `Concasseur ${S}` });
  await expect(proposition).toBeAttached();
  await equipement.fill(await proposition.getAttribute("value") ?? "");
  await enregistrer(page);
  await motifs(page);
  await page.getByRole("tab", { name: "Quarts" }).click();
  for (const [code, debut, fin] of [["J", "06:00", "18:00"], ["N", "18:00", "06:00"]]) {
    await page.getByRole("button", { name: "Ajouter un quart" }).click();
    await d.getByLabel("Code", { exact: true }).fill(`${code}${S}`);
    await d.getByLabel("Libellé").fill(code);
    await choisir(page, "Site", `Site ${S}`);
    await d.getByLabel("Début", { exact: true }).fill(debut);
    await d.getByLabel("Fin", { exact: true }).fill(fin);
    // Avant aujourd'hui : le parcours joué la nuit porte sur le quart commencé la veille.
    await d.getByLabel("Valable du").fill("2026-01-01");
    await enregistrer(page);
  }

  obs.etape("état inconnu tant que personne n'a constaté la marche");
  await page.goto("/downtime/control");
  const etat = page.getByTestId(`dt-state-P${S}`);
  await expect(etat).toContainText("Aucune marche constatée");

  obs.etape("arrêt déclaré depuis le contrôle, puis chevauchement refusé");
  await page.getByRole("button", { name: `Déclarer un arrêt de P${S}` }).click();
  await d.getByLabel("Début de l'arrêt").fill(ilYA(120));
  await d.getByLabel("Observation").fill("Bruit anormal");
  await enregistrer(page);
  await expect(etat).toContainText("ARR-");
  await page.goto("/downtime/transactions");
  await choisir(page, "Filtrer par point", `P${S}`);
  await expect(registre).toHaveCount(1);
  await expect(registre.first()).toContainText("Ouvert");
  await expect(registre.first()).toContainText("À qualifier");
  const declarer = async (debut: number, fin: number) => {
    await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
    await choisir(page, "Point d'arrêt", `P${S}`);
    await d.getByLabel("Début de l'arrêt").fill(ilYA(debut));
    await d.getByLabel("Reprise").fill(ilYA(fin));
  };
  obs.refusAttendu(/couvre déjà/);
  await declarer(60, 30);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d.getByRole("alert")).toContainText("couvre déjà");
  await abandonner(page);
  await declarer(300, 240);
  await enregistrer(page);
  await expect(registre).toHaveCount(2);

  obs.etape("reprise, deux motifs, avis et pièce jointe");
  await registre.filter({ hasText: "Ouvert" }).getByRole("button").click();
  await d.getByLabel("Heure de reprise").fill(ilYA(10));
  await d.getByRole("button", { name: "Enregistrer la reprise" }).click();
  await expect(d.getByRole("button", { name: "Enregistrer la reprise" })).toBeHidden();
  await d.getByRole("button", { name: "Fractionner" }).click();
  const motif = async (n: number, texte: string) => {
    const liste = d.getByLabel(`Motif ${n}`, { exact: true });
    await liste.selectOption(await liste.locator("option", { hasText: texte }).getAttribute("value") ?? "");
  };
  await motif(1, "PANNE-MECA");
  await d.getByLabel("Fin de la part 1").fill(ilYA(60));
  await d.getByRole("button", { name: "Enregistrer les motifs" }).click();
  await expect(page.getByText("Motifs enregistrés").first()).toBeVisible();
  await expect(d.getByLabel("Motif 2", { exact: true })).toHaveValue("");
  await d.getByRole("button", { name: "Prévenir la Maintenance" }).first().click();
  await expect(d.getByRole("button", { name: "Retirer l'avis" })).toBeVisible();
  await d.getByRole("tab", { name: "Pièces jointes" }).click();
  await d.getByTestId("attachments").locator("input[type=file]").setInputFiles({ name: "machoire.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await d.getByTestId("attachments").getByRole("button", { name: /Joindre|Ajouter/ }).click();
  await expect(d.getByTestId("attachment-row")).toContainText("machoire.png");

  obs.etape("relecture après rechargement et export");
  // Juste après l'envoi, le bouton « Joindre » grisé garde le focus un instant : Échap s'y perd.
  await expect(async () => { await page.keyboard.press("Escape"); await expect(d).toBeHidden({ timeout: 1_000 }); }).toPass();
  await page.reload();
  await choisir(page, "Filtrer par point", `P${S}`);
  await expect(registre).toHaveCount(2);
  const principal = registre.filter({ hasText: /1 h 5[0-3]/ });
  await expect(principal).toContainText("Clos");
  await principal.getByRole("button").click();
  await expect(d.getByLabel("Motif 1", { exact: true })).not.toHaveValue("");
  await expect(d.getByRole("button", { name: "Retirer l'avis" })).toBeVisible();
  await d.getByRole("tab", { name: "Pièces jointes" }).click();
  await expect(d.getByTestId("attachment-row")).toHaveCount(1);
  await d.getByRole("tab", { name: /Temps par quart/ }).click();
  await expect(d.getByRole("region", { name: "Temps par quart" })).toContainText(new RegExp(`[JN]${S}`));
  await page.keyboard.press("Escape");
  const fichier = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel" }).click();
  expect((await fichier).suggestedFilename()).toMatch(/^downtime-stops.*\.xlsx$/);

  obs.etape("annulation motivée et marche constatée");
  await registre.filter({ hasNotText: /1 h 5[0-3]/ }).getByRole("button").click();
  await d.getByRole("button", { name: "Annuler l'arrêt" }).click();
  await page.getByRole("dialog", { name: "Annuler l'arrêt" }).getByLabel("Motif").fill("Saisie en double");
  await page.getByRole("dialog", { name: "Annuler l'arrêt" }).getByRole("button", { name: "Annuler l'arrêt" }).click();
  await expect(d.getByText("Annulé : Saisie en double")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(registre.filter({ hasText: "Annulé" })).toHaveCount(1);
  await page.goto("/downtime/control");
  await page.getByRole("button", { name: `Constater la marche de P${S}` }).click();
  await expect(etat).toContainText("En marche");

  obs.etape("les écrans tiennent sur un téléphone");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const chemin of ["/downtime/control", "/downtime/transactions"]) {
    await page.goto(chemin);
    await expect(page.getByRole("region", { name: /arrêts?$/ }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
