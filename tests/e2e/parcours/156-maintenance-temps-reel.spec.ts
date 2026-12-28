import { test, expect } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Montée en charge (V522) : la liste d'un poste se met à jour quand un autre poste enregistre, sans recharger la page
 * (relectures regroupées, src/lib/maintenance-refresh.ts).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

test("maintenance : le travail d'un collègue apparaît sans recharger la page", async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const obs = surveiller(page);
  const titre = `Bruit anormal au réducteur ${RUN}`;

  obs.etape("premier poste : liste des notifications ouverte");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/transactions?tab=notifications");
  await expect(page.locator("tbody tr").first()).toBeVisible({ timeout: 30_000 });

  obs.etape("second poste : nouvelle notification");
  const collegue = await context.newPage();
  await collegue.goto("/maintenance/transactions?tab=notifications");
  await collegue.getByRole("button", { name: "Déclarer une anomalie" }).click();
  const d = collegue.getByRole("dialog");
  await d.locator("#eam-notify-equipment").selectOption({ index: 1 });
  await d.locator("#eam-notify-title").fill(titre);
  await d.getByRole("button", { name: "Déclarer", exact: true }).click();
  await expect(d).toBeHidden();

  obs.etape("premier poste : la notification arrive seule");
  await expect(page.locator("tr").filter({ hasText: titre })).toBeVisible({ timeout: 15_000 });

  await collegue.close();
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
