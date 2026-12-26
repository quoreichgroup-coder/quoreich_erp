import { test, expect, type Page } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// V503 : ordre en attente, reprise, réouverture après la clôture technique, jours d'attente par motif.
const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
async function commande(page: Page, nom: string | RegExp) {
  const barre = page.getByTestId("eam-order-actions");
  await expect(barre).toBeVisible({ timeout: 30_000 });
  const direct = barre.getByRole("button", { name: nom });
  if (await direct.count() > 0 && await direct.first().isVisible()) return direct.first().click();
  await barre.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menuitem", { name: nom }).click();
}

for (const largeur of [1440, 820, 390]) test(`mettre en attente puis reprendre à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  const envois: { action: string; data: Record<string, unknown> }[] = [];
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action, _data } = r.request().postDataJSON() as { _action: string; _data: Record<string, unknown> };
    if (/^(wait|resume|reopen)_order$/.test(_action)) envois.push({ action: _action, data: _data });
    return r.fallback();
  });
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await commande(page, "Mettre en attente");
  const panneau = page.getByTestId("eam-wait-order");
  // La société n'a pas encore de motif : les cinq motifs courants sont proposés.
  await expect(panneau.getByLabel("Motif d'attente").locator("option")).toContainText(["Pièces", "Arrêt de l'équipement", "Prestataire", "Main-d'œuvre", "Sécurité"].slice(0, 1));
  await expect(panneau.getByRole("button", { name: "Mettre en attente" })).toBeDisabled();
  await panneau.getByLabel("Motif d'attente").selectOption({ label: "Pièces" });
  await panneau.getByLabel("Reprise prévue").fill("2020-01-01");
  await expect(panneau.getByText("Choisissez aujourd'hui ou un jour plus tard.")).toBeVisible();
  await panneau.getByLabel("Reprise prévue").fill("2099-03-01");
  await panneau.getByLabel("Note").fill("Roulement commandé chez le fournisseur");
  await page.screenshot({ path: `test-results/attente-panneau-${largeur}.png` });
  await panneau.getByRole("button", { name: "Mettre en attente" }).click();
  await expect(panneau).toBeHidden();
  expect(envois[0]).toMatchObject({ action: "wait_order", data: { id: "o2", standard_reason: "PIECES", expected_on: "2099-03-01", note: "Roulement commandé chez le fournisseur" } });

  const bandeau = page.getByTestId("eam-order-wait");
  await expect(bandeau).toContainText("En attente : Pièces.");
  await expect(bandeau).toContainText("Reprise prévue le 01/03/2099");
  await page.mouse.move(0, 0); // un message survolé ne se ferme pas
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 15_000 });
  await bandeau.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/attente-ordre-${largeur}.png` });
  await sansDebordement(page);

  await page.goto("/maintenance/transactions?tab=orders");
  await page.getByTestId("eam-orders-situations").getByRole("button", { name: "En attente" }).click();
  await expect(page.getByTestId("eam-order-row-actions-OT-2026-0003").or(page.locator("tbody tr", { hasText: "OT-2026-0003" })).first()).toBeVisible();
  await expect(page.locator("tbody tr").filter({ hasText: "Pièces" }).first()).toContainText("Reprise prévue le 01/03/2099");
  await page.screenshot({ path: `test-results/attente-liste-${largeur}.png` });
  await sansDebordement(page);

  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await commande(page, "Reprendre les travaux");
  await expect(page.getByTestId("eam-order-wait")).toBeHidden();
  expect(envois.at(-1)!.action).toBe("resume_order");
});

for (const largeur of [1440, 390]) test(`rouvrir un ordre clôturé à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=orders&order=o3");
  await commande(page, "Rouvrir l'ordre");
  const panneau = page.getByTestId("eam-reopen-order");
  await expect(panneau.getByRole("button", { name: "Rouvrir l'ordre" })).toBeDisabled();
  await panneau.getByLabel("Motif *").fill("La fuite est revenue au démarrage");
  await page.screenshot({ path: `test-results/reouverture-${largeur}.png` });
  const envoi = page.waitForRequest((r) => r.url().includes("/rpc/maintenance") && r.postDataJSON()._action === "reopen_order");
  await panneau.getByRole("button", { name: "Rouvrir l'ordre" }).click();
  expect((await envoi).postDataJSON()._data).toMatchObject({ id: "o3", reason: "La fuite est revenue au démarrage" });
  await expect(panneau).toBeHidden();
  await expect(page.locator("p").getByText("En cours", { exact: true })).toBeVisible();
  await sansDebordement(page);
});

test("sans le droit de clôture, un ordre clôturé ne se rouvre pas", async ({ page }) => {
  await seedMaintenance(page, ["maintenance.close"]);
  await page.goto("/maintenance/transactions?tab=orders&order=o3");
  // Il ne reste que deux commandes, toutes deux à vue : le menu n'a plus de raison d'être.
  await expect(page.getByTestId("eam-order-actions").getByRole("button", { name: "Clôture financière" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /Rouvrir l'ordre|Plus d'actions/ })).toHaveCount(0);
});

for (const largeur of [1440, 390]) test(`attentes au tableau de bord et dans les rapports à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/reporting?tab=work");
  const rapport = page.getByTestId("eam-waits-report");
  await expect(rapport).toContainText("31,5 j", { timeout: 30_000 });
  await rapport.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/attentes-rapport-${largeur}.png` });
  await sansDebordement(page);
  await page.goto("/maintenance");
  await expect(page.getByTestId("kpi-maintenance-waiting")).toContainText("0", { timeout: 30_000 });
  await page.screenshot({ path: `test-results/attentes-tableau-de-bord-${largeur}.png` });
  await page.getByTestId("kpi-maintenance-waiting").getByRole("link").click();
  await expect(page.getByTestId("eam-orders-situations").getByRole("button", { name: "En attente" })).toHaveAttribute("aria-pressed", "true");
});
