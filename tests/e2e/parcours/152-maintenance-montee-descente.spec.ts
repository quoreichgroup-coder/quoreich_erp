import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { voirPeriode } from "./maintenance-outils";

/*
 * V508 : montée et descente au choix, sur la vraie base. Six équipes d'un même poste, montées de jours différents de la
 * semaine ; chaque jour affiché sous le Gantt est comparé à un calcul indépendant de celui de l'application.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const JOUR = 864e5;
const plus = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * JOUR).toISOString().slice(0, 10);
const ecart = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / JOUR);
const isoDe = (fr: string) => fr.split("/").reverse().join("-");
interface Cas { nom: string; montee: string; travail: number; repos: number; heures: string }

/** États lus à l'écran, jour par jour, depuis l'infobulle des bandes de l'équipe. */
async function etatsAffiches(page: Page, equipe: string) {
  const bandes = page.getByTestId("eam-gantt-crew").filter({ hasText: equipe }).getByTestId("eam-gantt-crew-band");
  await expect(bandes.first()).toBeAttached();
  const jours = new Map<string, string>();
  for (const [etat, titre] of await bandes.evaluateAll((l) => l.map((e) => [e.getAttribute("data-state")!, e.getAttribute("title")!]))) {
    const dates = titre.match(/\d{2}\/\d{2}\/\d{4}/g)!.map(isoDe);
    for (let d = dates[0]; d <= (dates[1] ?? dates[0]); d = plus(d, 1)) jours.set(d, etat);
  }
  return jours;
}

test("maintenance : montée et descente au choix, travail et repos sous le Gantt", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Za-z0-9]/g, "").slice(-6);
  const poste = `RT${suffixe}`;
  const mois = `${new Date().getUTCFullYear() + 1}-03`, debut = `${mois}-01`;
  // Montée avant, pendant et après le mois affiché ; de deux jours à six semaines ; repos nul compris.
  const cas: Cas[] = [
    { nom: "Relève A", montee: plus(debut, 3), travail: 7, repos: 7, heures: "12" },
    { nom: "Relève B", montee: plus(debut, 10), travail: 7, repos: 7, heures: "12" },
    { nom: "Dix-quatre", montee: plus(debut, -40), travail: 10, repos: 4, heures: "11" },
    { nom: "Deux-un", montee: plus(debut, 45), travail: 2, repos: 1, heures: "8.5" },
    { nom: "Vingt-huit-quatorze", montee: plus(debut, 6), travail: 28, repos: 14, heures: "12" },
    { nom: "Sans repos", montee: plus(debut, 2), travail: 5, repos: 0, heures: "6" },
  ].map((c) => ({ ...c, nom: `${c.nom} ${suffixe}` }));

  obs.etape("poste de travail du parcours");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(poste);
  await d.getByLabel("Nom *").fill(`Rotations ${suffixe}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("six équipes, trois dates chacune");
  await page.goto("/maintenance/master-data?tab=crews");
  const zone = page.getByTestId("eam-crews");
  for (const c of cas) {
    await zone.getByRole("button", { name: "Nouvelle équipe" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Nom *").fill(c.nom);
    await d.getByLabel("Poste de travail").selectOption({ label: `${poste} · Rotations ${suffixe}` });
    await d.getByLabel("Cycle de rotation").selectOption({ label: "Choisir mes jours de montée et de descente" });
    await d.getByLabel("Jour de montée *").fill(c.montee);
    await d.getByLabel("Jour de descente (dernier jour travaillé) *").fill(plus(c.montee, c.travail - 1));
    await d.getByLabel("Montée suivante *").fill(plus(c.montee, c.travail + c.repos));
    await d.getByLabel("Heures par jour *").fill(c.heures);
    await d.getByLabel("Effectif, sans nommer les personnes").fill("3");
    await expect(d.getByTestId("eam-crew-turn-summary")).toContainText(`(${c.travail + c.repos} jours)`);
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
  }

  obs.etape("une équipe rouverte garde ses trois dates");
  const recherche = zone.getByLabel("Rechercher dans le tableau");
  if (await recherche.last().isVisible()) await recherche.last().fill(cas[2].nom);
  await zone.getByRole("table", { name: "Équipes" }).locator("tr").filter({ hasText: cas[2].nom }).getByRole("button", { name: "Modifier" }).click();
  d = page.getByRole("dialog");
  await expect(d.getByLabel("Jour de montée *")).toHaveValue(cas[2].montee);
  await expect(d.getByLabel("Jour de descente (dernier jour travaillé) *")).toHaveValue(plus(cas[2].montee, 9));
  await expect(d.getByLabel("Montée suivante *")).toHaveValue(plus(cas[2].montee, 14));
  await expect(d.getByLabel("Heures par jour *")).toHaveValue("11");
  obs.etape("dates croisées : enregistrement impossible");
  await d.getByLabel("Jour de descente (dernier jour travaillé) *").fill(plus(cas[2].montee, -1));
  await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await d.getByLabel("Jour de descente (dernier jour travaillé) *").fill(plus(cas[2].montee, 9));
  await expect(d.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  await d.getByRole("button", { name: "Annuler" }).click();
  const quitter = page.getByRole("alertdialog");
  if (await quitter.isVisible()) await quitter.getByRole("button").last().click();

  obs.etape("chaque jour du mois, comparé au calcul du parcours");
  await page.goto("/maintenance/transactions?tab=planning");
  await voirPeriode(page, debut, "Mois");
  const ouvrir = page.getByRole("button", { name: new RegExp(`Voir les techniciens de ${poste}`) });
  const inactifs = page.getByTestId("eam-gantt-idle");
  await ouvrir.or(inactifs).first().waitFor();
  if (!(await ouvrir.count())) await inactifs.click();
  await ouvrir.click();
  let compares = 0;
  for (const c of cas) {
    const lus = await etatsAffiches(page, c.nom);
    for (let i = 0; i < 31; i++) {
      const jour = plus(debut, i), n = c.travail + c.repos;
      const rang = ((ecart(c.montee, jour) % n) + n) % n;
      const lu = lus.get(jour);
      expect.soft(lu === "holiday" ? "work" : lu, `${c.nom}, ${jour}`).toBe(rang < c.travail ? "work" : "rest");
      compares++;
    }
  }
  expect(compares).toBe(186);
  await page.screenshot({ path: testInfo.outputPath("rotations.png"), fullPage: false });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
