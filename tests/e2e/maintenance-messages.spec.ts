import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Revue UX R2 : le succès nomme la pièce, le refus reste lisible dans la fenêtre de saisie.
const T = "/maintenance/transactions?tab=";
const toast = (page: import("@playwright/test").Page, texte: string) => page.locator("[data-sonner-toast]").filter({ hasText: texte }).first();

test("succès : le toast nomme l'ordre", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action } = r.request().postDataJSON() as { _action: string };
    return _action === "release_order" ? r.fulfill({ json: { order: { id: "o0", number: "OT-2026-0001" } } }) : r.fallback();
  });
  await page.goto(`${T}orders&order=o0`);
  const barre = page.getByTestId("eam-order-actions");
  await barre.getByRole("button", { name: "Libérer", exact: true }).click({ timeout: 30_000 });
  await expect(toast(page, "Ordre libéré")).toContainText("OT-2026-0001");
});

for (const width of [390, 1440]) test(`refus à ${width}px : le message reste dans la fenêtre, la saisie aussi`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seedMaintenance(page);
  let refuser = true;
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action } = r.request().postDataJSON() as { _action: string };
    if (_action.startsWith("read_")) return r.fallback();
    return refuser ? r.fulfill({ status: 400, json: { code: "QG050", message: "Date des travaux hors de la période ouverte" } }) : r.fallback();
  });
  await page.goto(`${T}my-work`);
  await page.getByTestId("eam-my-work").getByRole("button", { name: "Saisir mon temps" }).first().click({ timeout: 30_000 });
  const fenetre = page.getByRole("dialog");
  await page.locator("#eam-my-hours").fill("2,5");
  await fenetre.getByRole("button", { name: "Enregistrer" }).click();

  const erreur = fenetre.getByTestId("eam-dialog-error");
  await expect(erreur).toHaveText("Date des travaux hors de la période ouverte");
  await expect(page.locator("#eam-my-hours")).toHaveValue("2,5");
  // Le message tient dans la fenêtre, sans la faire déborder de l'écran.
  const cadre = (await erreur.boundingBox())!;
  expect(cadre.x).toBeGreaterThanOrEqual(0);
  expect(cadre.x + cadre.width).toBeLessThanOrEqual(width + 1);

  // Une nouvelle tentative efface l'ancien refus ; réussie, elle ferme la fenêtre.
  refuser = false;
  await fenetre.getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre).toBeHidden();
});
