import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Lot G (V486) : une fuite se déclare, crée son ordre et le libère en un geste ; un resserrage déjà fait se consigne
 * sans ordre ; les rapports montrent la conduite du travail. Si la société sépare les tâches, l'ordre reste en brouillon
 * et l'écran le dit : les deux issues sont acceptées, l'une d'elles doit être annoncée.
 * Règles, droits et calculs : MaintenanceLotGIT.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test("maintenance : urgence en un geste, travail mineur, conduite du travail", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const equipement = `Convoyeur urgence ${RUN}`, fuite = `Fuite d'huile ${RUN}`, resserrage = `Resserrage de carter ${RUN}`;

  obs.etape("équipement du parcours");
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
  const choisir = async (champ: string) => {
    const liste = d.locator(champ);
    await liste.selectOption({ label: await liste.locator("option", { hasText: equipement }).innerText() });
  };

  obs.etape("travail mineur : consigné et clos, sans ordre");
  await page.goto("/maintenance/transactions?tab=notifications");
  await page.getByRole("button", { name: "Travail déjà fait" }).click({ timeout: 30_000 });
  d = page.getByRole("dialog");
  await choisir("#eam-minor-equipment");
  await d.locator("#eam-minor-title").fill(resserrage);
  await d.locator("#eam-minor-done").fill("Six boulons resserrés au couple");
  await d.locator("#eam-minor-hours").fill("0,5");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(toast(page, "Travail consigné")).toBeVisible();
  await expect(d).toBeHidden();
  await page.locator("#eam-notifications-search").fill(resserrage);
  const ligne = page.locator("tbody tr").filter({ hasText: resserrage });
  await expect(ligne).toContainText("Six boulons resserrés au couple");
  await ligne.locator("[data-testid^='eam-notification-open-']").click();
  await expect(page.getByTestId("eam-notification-sheet")).toContainText("0,5 h");

  obs.etape("urgence : avis, ordre et libération");
  await page.goto("/maintenance/transactions?tab=notifications");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
  d = page.getByRole("dialog");
  await choisir("#eam-notify-equipment");
  await d.locator("#eam-notify-title").fill(fuite);
  await d.getByRole("switch", { name: /Urgence : créer et libérer/ }).click();
  await d.locator("#eam-notify-hours").fill("2");
  await d.getByRole("button", { name: "Déclarer et lancer l’ordre" }).click();
  await expect(toast(page, /Ordre créé et libéré|libération à faire/)).toBeVisible();
  await expect(page.getByTestId("eam-order-emergency")).toBeVisible();
  await expect(page.getByRole("heading", { name: new RegExp(fuite) })).toBeVisible();

  obs.etape("conduite du travail");
  await page.goto("/maintenance/reporting?tab=work");
  const zone = page.getByTestId("eam-work-kpis");
  await expect(zone.getByText("Carnet de travail", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(zone.getByText("Respect du planning", { exact: true })).toBeVisible();
  await expect(zone.getByText("Travail planifié", { exact: true })).toBeVisible();
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
