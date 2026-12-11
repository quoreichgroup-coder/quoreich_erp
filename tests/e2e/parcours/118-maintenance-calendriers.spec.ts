import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, SUR_SITE, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Maintenance V268 (module « en développement ») : calendrier industriel (lundi à samedi, jour chômé daté) rattaché à un
 * poste de travail ; la capacité d'une semaine affichée en planification en tient compte (5 jours × 8 h × 1 personne).
 * Parcours sur site seulement (V268 n'est pas déployée dans le nuage).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
test.skip(!SUR_SITE, "V268 n'est pas déployée dans le nuage : parcours sur site seulement");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("maintenance : calendrier industriel et capacité d'un poste", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const calendrier = `CA${suffixe}`, poste = `PC${suffixe}`;
  const lundi = new Date(); lundi.setDate(lundi.getDate() + ((8 - lundi.getDay()) % 7 || 7));
  const mercredi = new Date(lundi); mercredi.setDate(lundi.getDate() + 2);

  obs.etape("calendrier lundi à samedi avec un jour chômé");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/master-data?tab=calendars");
  await page.getByRole("button", { name: "Nouveau calendrier" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code *").fill(calendrier);
  await d.getByLabel("Nom *").fill(`Atelier 6 jours ${suffixe}`);
  await d.getByLabel("Samedi").check();
  await d.getByRole("button", { name: "Ajouter une exception" }).click();
  await d.getByLabel("Date 1 *").fill(iso(mercredi));
  await d.getByLabel("Libellé").fill("Fête locale");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Calendrier enregistré")).toBeVisible();
  const ligne = page.locator("tr").filter({ hasText: calendrier });
  await expect(ligne).toContainText("Lun–Sam");
  await expect(ligne).toContainText("0 h (Fête locale)");

  obs.etape("poste rattaché au calendrier");
  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Code *").fill(poste);
  await d.getByLabel("Nom *").fill(`Atelier ${suffixe}`);
  await d.getByLabel("Calendrier").selectOption({ label: `${calendrier} — Atelier 6 jours ${suffixe}` });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("tr").filter({ hasText: poste })).toContainText(calendrier);

  obs.etape("capacité de la semaine : 6 jours ouvrés moins le jour chômé");
  await page.goto("/maintenance/transactions?tab=planning");
  await page.getByLabel("Du", { exact: true }).fill(iso(lundi));
  await page.getByLabel("Fenêtre", { exact: true }).selectOption("1");
  const charge = page.getByRole("tabpanel", { name: "Planification" }).locator("tr").filter({ hasText: poste });
  await expect(charge.locator("td").nth(1)).toHaveText("40 h");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
