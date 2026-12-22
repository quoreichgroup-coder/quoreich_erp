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

/** Laisse le jeu simulé répondre, sauf pour les actions données, refusées ici et comptées. */
async function intercepter(page: import("@playwright/test").Page, actions: string[], statut: number) {
  const appels: string[] = [];
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const action = (r.request().postDataJSON() as { _action: string })._action;
    if (!actions.includes(action)) return r.fallback();
    appels.push(action);
    return r.fulfill({ status: statut, json: statut === 200 ? {} : { code: "QG050", message: "Ordre refusé par la règle simulée" } });
  });
  return appels;
}

test("actions groupées : libération confirmée, annulation refusée sans perdre motif ni sélection", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  const appels = await intercepter(page, ["release_order", "cancel_order"], 400);
  await page.goto("/maintenance/transactions?tab=orders");
  const cases = page.locator("main tbody input[type=checkbox]");
  await expect(cases.first()).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 3; i++) await cases.nth(i).check();
  const barre = page.getByTestId("eam-orders-bulk");

  // Libérer : une question d'abord ; la refuser n'écrit rien.
  await barre.getByRole("button", { name: /^Libérer/ }).click();
  await expect(question(page)).toContainText(/Libérer \d+ ordre/);
  await question(page).getByRole("button", { name: "Annuler" }).click();
  await expect(question(page)).toBeHidden();
  expect(appels).toEqual([]);

  // Annuler avec motif : tous refusés par la base, la fenêtre, le motif et la sélection restent.
  await barre.getByRole("button", { name: /^Annuler/ }).click();
  const motif = page.locator("#eam-reason");
  await motif.fill("Doublon de saisie");
  await page.getByRole("dialog").getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => appels.filter((a) => a === "cancel_order").length).toBeGreaterThan(0);
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Ordre refusé par la règle simulée" }).first()).toBeVisible();
  await expect(motif).toHaveValue("Doublon de saisie");
  await expect(barre).toBeVisible();
  await expect(cases.nth(0)).toBeChecked();
});
