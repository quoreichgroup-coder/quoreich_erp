import { test, expect } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";
import { abandonner, choisir, enregistrer as valider, filtrer, motifs, siteEtPoste } from "./arrets-outils";

/*
 * V432 sur site : ligne, point d'arrêt, motifs, quarts et règles Downtime saisis à l'écran, sur un site et un poste
 * créés dans leurs modules propriétaires (Production, Maintenance). Aucun arrêt n'est déclaré.
 */
const S = RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-6);

test("données de base des arrêts : ligne, point, motifs, quarts et règles", async ({ page }) => {
  test.setTimeout(360_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const enregistrer = () => valider(page);
  const ligneDe = (code: string) => page.getByRole("table").locator("tbody tr").filter({ hasText: code });
  const cherche = (onglet: string, code = S) => filtrer(page, `downtime-${onglet}`, "code", code);

  obs.etape("modules, site et poste chez leurs propriétaires");
  await siteEtPoste(page, S);

  obs.etape("ligne et point d'arrêt");
  await page.goto("/downtime/master-data");
  await cherche("lines");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill(`Ligne ${S}`);
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer();
  await expect(ligneDe(`L${S}`)).toContainText("Actif");
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await cherche("points");
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Concasseur");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await enregistrer();
  await expect(ligneDe(`P${S}`)).toContainText(`W${S}`);

  obs.etape("la même machine n'est pas suivie deux fois");
  obs.refusAttendu(/déjà suivie/);
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`X${S}`);
  await d.getByLabel("Libellé").fill("Doublon");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d.getByRole("alert")).toContainText("déjà suivie par un autre point actif");
  await abandonner(page);

  obs.etape("motifs");
  await motifs(page);
  await expect(ligneDe("PANNE-MECA")).toContainText("Arrêt non planifié");
  await page.getByRole("button", { name: "Ajouter un motif" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`M${S}`);
  await d.getByLabel("Libellé").fill("Mâchoire usée");
  await choisir(page, "Rattaché à", "PANNE · Pannes");
  await d.getByLabel("Effet sur le temps").selectOption("unscheduled");
  await d.getByLabel(`P${S}`, { exact: true }).check();
  await enregistrer();
  await cherche("reasons", `M${S}`);
  await expect(ligneDe(`M${S}`)).toContainText(`P${S}`);

  obs.etape("une sélection se désactive puis se réactive");
  for (const [geste, etat] of [["Désactiver (1)", "Inactif"], ["Réactiver (1)", "Actif"]]) {
    await page.getByRole("checkbox", { name: `Sélectionner M${S}` }).check();
    await page.getByRole("button", { name: geste }).click();
    await page.getByRole("alertdialog").getByRole("button").last().click();
    await expect(ligneDe(`M${S}`)).toContainText(etat);
  }

  obs.etape("quarts : jour et nuit, puis chevauchement refusé");
  await page.getByRole("tab", { name: "Quarts" }).click();
  await cherche("shifts");
  const quart = async (code: string, debut: string, fin: string, pauses: string) => {
    await page.getByRole("button", { name: "Ajouter un quart" }).click();
    await d.getByLabel("Code", { exact: true }).fill(code);
    await d.getByLabel("Libellé").fill(code);
    await choisir(page, "Site", `Site ${S}`);
    await d.getByLabel("Début", { exact: true }).fill(debut);
    await d.getByLabel("Fin", { exact: true }).fill(fin);
    await d.getByLabel("Pauses").fill(pauses);
  };
  await quart(`J${S}`, "06:00", "18:00", "12:00-12:30");
  await enregistrer();
  await expect(ligneDe(`J${S}`)).toContainText("690 min");
  await quart(`N${S}`, "18:00", "06:00", "23:50-00:20");
  await enregistrer();
  await expect(ligneDe(`N${S}`)).toContainText("690 min");
  obs.refusAttendu(/chevauche le quart/);
  await quart(`Z${S}`, "05:00", "07:00", "");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d.getByRole("alert")).toContainText("chevauche le quart");
  await abandonner(page);
  const fichier = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel" }).click();
  expect((await fichier).suggestedFilename()).toMatch(/^downtime-shifts.*\.xlsx$/);

  obs.etape("la page tient sur un téléphone");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });

  obs.etape("règles enregistrées, relues, puis remises");
  await page.goto("/downtime/settings");
  const seuil = page.getByLabel("Micro-arrêt : jusqu'à (minutes)");
  const avant = await seuil.inputValue();
  const regle = async (valeur: string) => {
    await seuil.fill(valeur);
    const reponse = page.waitForResponse((r) => r.url().includes("/downtime/master/save_settings"));
    await page.getByRole("button", { name: "Enregistrer" }).click();
    expect((await reponse).status()).toBe(200);
    await page.reload();
    await expect(seuil).toHaveValue(valeur);
  };
  await regle("7");
  await regle(avant);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
