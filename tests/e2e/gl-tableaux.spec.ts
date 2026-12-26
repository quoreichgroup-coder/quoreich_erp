import { test, expect } from "./fixtures/test";
import { seedGl } from "./fixtures/gl";

// Standard des tableaux au Grand livre : colonnes filtrables, fiches au téléphone, consultation en panneau, dates entières.

test.beforeEach(async ({ page }) => { await seedGl(page); });

test("plan comptable : filtre de colonne, fiche en panneau à droite et retour à la liste", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/journal/master-data", { waitUntil: "networkidle" });
  const list = page.getByRole("table", { name: "Répertoire des comptes" });
  await expect(list.getByTestId("gl-account-row")).toHaveCount(5);
  await expect(list.getByTestId("grid-head-gl-accounts-code")).toBeVisible();
  const code = list.getByRole("button", { name: "411000", exact: true });
  await code.click();
  const panel = page.getByRole("dialog", { name: /411000/ });
  await expect(panel).toBeVisible();
  // Le panneau tient à droite : la liste reste visible derrière.
  await expect.poll(async () => Math.round((await panel.boundingBox())!.x)).toBeGreaterThan(600);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(code).toBeFocused();
});

test("téléphone : chaque compte devient une fiche, sans défilement horizontal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/journal/master-data", { waitUntil: "networkidle" });
  const row = page.getByTestId("gl-account-row").filter({ hasText: "521000" });
  await expect(row).toBeVisible();
  const box = (await row.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test("une saisie commencée dans un panneau n'est pas perdue sans confirmation", async ({ page }) => {
  await page.goto("/journal/master-data", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Ajouter un compte" }).first().click();
  const panel = page.getByRole("dialog").filter({ has: page.locator("#acc-code") });
  await panel.locator("#acc-code").fill("605100");
  await page.keyboard.press("Escape");
  const ask = page.getByRole("alertdialog").or(page.getByRole("dialog").filter({ hasNot: page.locator("#acc-code") })).last();
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Annuler" }).click();
  await expect(panel.locator("#acc-code")).toHaveValue("605100");
});

for (const width of [390, 768, 1024, 1440]) test(`dates entières et lisibles à ${width} px`, async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width, height: 900 });
  const findings = new Set<string>();
  for (const route of ["/journal/transactions", "/journal/reporting", "/journal/control", "/journal/settings", "/journal/charts"]) {
    await page.goto(route, { waitUntil: "networkidle" });
    const tabs = page.locator('main [role="tab"]');
    await expect(tabs.first()).toBeVisible();
    for (let i = 0; i < await tabs.count(); i++) {
      if (!await tabs.nth(i).isVisible()) continue;
      await tabs.nth(i).click();
      await page.waitForLoadState("networkidle");
      for (const f of await page.locator("main").evaluate((root) => [
        ...[...root.querySelectorAll<HTMLInputElement>("input[type=date], input[type=month]")].filter((e) => e.getClientRects().length)
          .filter((e) => e.getBoundingClientRect().width < (e.type === "month" ? 180 : 140)).map((e) => `champ étroit ${e.id || e.type} ${Math.round(e.getBoundingClientRect().width)}px`),
        ...[...root.querySelectorAll("td")].filter((e) => /^\d{4}-\d\d-\d\d/.test(e.innerText.trim())).map((e) => `date brute ${e.innerText.trim().slice(0, 20)}`),
      ])) findings.add(`${route} › ${i + 1} : ${f}`);
    }
  }
  expect([...findings]).toEqual([]);
});
