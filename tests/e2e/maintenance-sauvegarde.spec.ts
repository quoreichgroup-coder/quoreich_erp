import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Revue UX R1 : une saisie non enregistrée n'est pas perdue sans avertissement (fenêtre, page, onglet du navigateur).
const question = (page: import("@playwright/test").Page) => page.getByRole("alertdialog");

for (const width of [390, 1440]) test(`fenêtre de saisie gardée à ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=my-work");
  const ouvrir = page.getByTestId("eam-my-work").getByRole("button", { name: "Saisir mon temps" }).first();

  // Rien de saisi : Échap ferme sans question.
  await ouvrir.click();
  const heures = page.locator("#eam-my-hours");
  await expect(heures).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(heures).toBeHidden();
  await expect(question(page)).toBeHidden();

  // Une saisie : Échap pose la question ; la refuser garde la fenêtre et la valeur.
  await ouvrir.click();
  await heures.fill("2,5");
  await page.keyboard.press("Escape");
  await expect(question(page)).toContainText("Votre saisie n'est pas enregistrée");
  // La question tient dans l'écran, au-dessus de la fenêtre de saisie.
  // Elle s'ouvre avec un zoom : la position se mesure une fois l'animation finie.
  await expect.poll(async () => {
    const cadre = (await question(page).boundingBox())!;
    return cadre.x >= 0 && cadre.x + cadre.width <= width + 1;
  }).toBe(true);
  await question(page).getByRole("button", { name: "Annuler" }).click();
  await expect(question(page)).toBeHidden();
  await expect(heures).toHaveValue("2,5");

  // Le bouton Annuler de la fenêtre suit le même chemin ; confirmer ferme.
  await page.getByRole("dialog").getByRole("button", { name: "Annuler" }).click();
  await question(page).getByRole("button", { name: "Confirmer" }).click();
  await expect(heures).toBeHidden();
  await expect(question(page)).toBeHidden();
});

test("formulaire de page gardé : lien interne et rechargement", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/settings");
  const code = page.locator("#eam-ref-code");
  await expect(code).toBeVisible();
  const quitter = page.getByRole("link", { name: "Administration → Modules" });

  await code.fill("USURE");
  await expect(code).toHaveValue("USURE");
  await quitter.click();
  await expect(question(page)).toContainText("Quitter cette page");
  await question(page).getByRole("button", { name: "Annuler" }).click();
  await expect(page).toHaveURL(/\/maintenance\/settings$/);
  await expect(code).toHaveValue("USURE");

  // Recharger ou fermer l'onglet : l'avertissement du navigateur est armé tant que la saisie est là.
  const arme = () => page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  expect(await arme()).toBe(true);

  await quitter.click();
  await question(page).getByRole("button", { name: "Confirmer" }).click();
  await expect(page).toHaveURL(/\/admin\/modules/);
});
