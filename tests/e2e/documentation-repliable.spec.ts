import { test, expect, type Page } from "./fixtures/test";

// Page Documentation (/docs) : chaque module se déplie, chaque sous-partie aussi ; lisible sur ordinateur et sur
// téléphone, sans défilement horizontal. Captures jointes au rapport pour juger la mise en page.

const noHorizontalScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

for (const viewport of [{ name: "ordinateur", width: 1440, height: 900 }, { name: "telephone", width: 390, height: 844 }]) {
  test(`documentation repliable — ${viewport.name}`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/docs", { waitUntil: "networkidle" });
    expect(errors).toEqual([]);

    const intro = page.getByRole("button", { name: /^1\. Introduction/ });
    await expect(intro).toHaveAttribute("aria-expanded", "true");
    const maintenance = page.getByRole("button", { name: /^13\. Maintenance/ });
    await expect(maintenance).toHaveAttribute("aria-expanded", "false");
    await noHorizontalScroll(page);
    await page.screenshot({ path: testInfo.outputPath(`docs-${viewport.name}-replie.png`) });
    await testInfo.attach(`docs-${viewport.name}-replie`, { path: testInfo.outputPath(`docs-${viewport.name}-replie.png`), contentType: "image/png" });

    await maintenance.click();
    // Téléphone : les écrans du module en cartes lisibles (le tableau à trois colonnes coupait la colonne « Contenu »).
    const screens = page.getByRole("region", { name: /13\. Maintenance/ }).getByText("Un onglet par contrôle, avec son nombre de cas : ordres en retard, avis non traités, écarts d'heures, séparation des tâches");
    await expect(screens.locator("visible=true")).toHaveCount(1);
    if (viewport.name === "telephone") {
      await screens.locator("visible=true").scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath("docs-telephone-ecrans.png") });
    }
    const droits = page.getByRole("button", { name: "13.1 Droits", exact: true });
    await expect(droits).toHaveAttribute("aria-expanded", "false");
    await droits.click();
    await expect(page.getByText(/créez des rôles sur mesure/)).toBeVisible();
    await noHorizontalScroll(page);
    await droits.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`docs-${viewport.name}-maintenance.png`) });
    await testInfo.attach(`docs-${viewport.name}-maintenance`, { path: testInfo.outputPath(`docs-${viewport.name}-maintenance.png`), contentType: "image/png" });

    await page.getByRole("button", { name: /Tout replier/ }).click();
    await expect(maintenance).toHaveAttribute("aria-expanded", "false");

    await page.getByLabel("Rechercher une section").fill("paie");
    await expect(page.getByRole("button", { name: /^14\. RH et paie/ })).toBeVisible();
    await expect(maintenance).toHaveCount(0);
  });
}

test("documentation — le sommaire ouvre la sous-partie demandée", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/docs", { waitUntil: "networkidle" });
  const sommaire = page.getByLabel("Sommaire de la documentation");
  await sommaire.getByRole("button", { name: "Maintenance", exact: true }).click();
  await sommaire.getByRole("button", { name: "Préventif et planification", exact: true }).click();
  const sub = page.getByRole("button", { name: "13.5 Préventif et planification", exact: true });
  await expect(sub).toHaveAttribute("aria-expanded", "true");
  await expect(sub).toBeInViewport();
});
