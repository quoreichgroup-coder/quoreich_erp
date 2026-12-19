import { test, expect } from "@playwright/test";
import { identifiants, surveiller } from "./outils";

/*
 * EAM-3 : les six écrans du module Maintenance en anglais, dans le navigateur, sur ordinateur. Aucun écran n'est
 * annoncé « non traduit » ; captures jointes pour relire les libellés. La préférence est remise au français à la
 * fin, même en cas d'échec, pour ne pas changer la langue des parcours suivants.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const ECRANS = [
  { route: "/maintenance", titre: "Maintenance" },
  { route: "/maintenance/transactions", titre: "Maintenance transactions" },
  { route: "/maintenance/master-data", titre: "Maintenance master data" },
  { route: "/maintenance/reporting", titre: "Maintenance reports" },
  { route: "/maintenance/control", titre: "Maintenance control" },
  { route: "/maintenance/settings", titre: "Maintenance settings" },
];

test("maintenance : les six écrans en anglais", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);

  await page.goto("/maintenance");
  await expect(page.getByRole("heading", { name: "Maintenance", exact: true })).toBeVisible({ timeout: 60_000 });
  const enregistrement = page.waitForResponse((r) => r.url().includes("language") && r.request().method() !== "GET");
  await page.getByTestId("language-en").first().click();
  await enregistrement;
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  try {
    for (const { route, titre } of ECRANS) {
      obs.etape(`écran ${route}`);
      await page.goto(route);
      await expect(page.getByRole("heading", { name: titre, exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId("untranslated-notice")).toHaveCount(0);
      // Libellés de la coquille du module, restés en français avant correction.
      await expect(page.getByText(/En développement|Ouvrir les transactions/)).toHaveCount(0);
      const nom = route.replaceAll("/", "_").slice(1);
      await page.screenshot({ path: testInfo.outputPath(`${nom}-en.png`), fullPage: true });
      await testInfo.attach(`${nom}-en`, { path: testInfo.outputPath(`${nom}-en.png`), contentType: "image/png" });
    }
  } finally {
    await page.goto("/maintenance");
    const retour = page.waitForResponse((r) => r.url().includes("language") && r.request().method() !== "GET");
    await page.getByTestId("language-fr").first().click();
    await retour;
    await expect(page.getByRole("heading", { name: "Maintenance", exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  }
  expect(obs.incidents, JSON.stringify(obs.incidents, null, 1)).toEqual([]);
});
