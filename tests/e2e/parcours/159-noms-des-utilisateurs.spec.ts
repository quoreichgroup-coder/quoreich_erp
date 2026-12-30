import { test, expect } from "@playwright/test";
import { identifiants, repondreAction, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * V680 : l'administrateur voit l'adresse de chaque utilisateur et corrige son nom ; le journal garde l'ancien et le
 * nouveau. Le nom reste sur le compte de test.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

test("autorisations : voir l'adresse d'un utilisateur et corriger son nom", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const adresse = identifiants()!.email, nom = `Mariam Sawadogo ${RUN}`;
  await page.goto("/");
  await verifierSocieteE2E(page);

  obs.etape("corriger le nom");
  await page.goto("/settings?tab=roles");
  await page.getByTestId("authz-tab-users").click();
  const rangee = page.getByTestId("users-tab").getByRole("row").filter({ hasText: adresse });
  await expect(rangee).toHaveCount(1);
  await rangee.getByRole("button", { name: `Modifier le nom de ${adresse}` }).click();
  await repondreAction(page, nom);
  await expect(rangee).toContainText(nom);
  await testInfo.attach("utilisateurs.png", { body: await page.screenshot(), contentType: "image/png" });

  obs.etape("téléphone et journal");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rangee).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await testInfo.attach("utilisateurs-390.png", { body: await page.screenshot(), contentType: "image/png" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await page.getByTestId("authz-tab-audit").click();
  await expect(page.getByTestId("audit-tab")).toContainText(nom);
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
