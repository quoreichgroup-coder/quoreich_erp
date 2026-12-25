import { test, expect } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Maintenance V481 : disposition d'une liste enregistrée sous un nom, retrouvée à la réouverture, puis supprimée.
 * La disposition système reste toujours disponible.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

test("maintenance : disposition personnelle de la liste des ordres", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const nom = `Semaine ${RUN}`.slice(0, 60);
  const bouton = page.getByTestId("grid-layout-orders"), menu = page.getByTestId("grid-layout-menu-orders"), heures = page.getByTestId("grid-head-orders-hours");
  await page.setViewportSize({ width: 1440, height: 900 });
  obs.etape("disposition enregistrée");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/transactions?tab=orders");
  await bouton.click();
  await menu.getByLabel("Système").check();
  await page.keyboard.press("Escape");
  await heures.click();
  await page.getByTestId("grid-menu-orders-hours").getByRole("button", { name: "Masquer la colonne" }).click();
  await expect(heures).toHaveCount(0);
  await bouton.click();
  await menu.getByRole("button", { name: "Enregistrer sous…" }).click();
  await menu.getByLabel("Nom de la disposition *").fill(nom);
  await menu.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(bouton).toHaveText(`Disposition : ${nom}`);

  obs.etape("disposition retrouvée, puis retour à la disposition système");
  await page.reload();
  await expect(bouton).toHaveText(`Disposition : ${nom}`);
  await expect(heures).toHaveCount(0);
  await bouton.click();
  await menu.getByLabel("Système").check();
  await page.keyboard.press("Escape");
  await expect(heures).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
