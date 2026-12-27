import { test, expect, type Page } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// V504 : ce qui manque à un ordre, quand cela arrive, et les deux façons d'attendre la pièce.
const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const jour = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const fr = (iso: string) => iso.split("-").reverse().join("/");

for (const largeur of [1440, 1024, 820, 390, 320]) test(`pièces d'un ordre à ${largeur}px : livraison à risque, attente et report proposés`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  const envois: { action: string; data: Record<string, unknown> }[] = [];
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action, _data } = r.request().postDataJSON() as { _action: string; _data: Record<string, unknown> };
    if (/^(wait|schedule)_order$/.test(_action)) envois.push({ action: _action, data: _data });
    return r.fallback();
  });
  await page.goto("/maintenance/transactions?tab=orders&order=o20");
  await page.getByTestId("eam-order-sections").getByRole("tab", { name: /Composants/ }).click();
  const pieces = page.getByTestId("eam-order-parts"), manque = page.getByTestId("eam-order-supply");
  await expect(pieces.locator("tbody tr").nth(0)).toContainText("En stock");
  await expect(pieces.locator("tbody tr").nth(1)).toContainText("Livraison à risque");
  await expect(manque.locator("tbody tr")).toHaveCount(1);
  await expect(manque).toContainText(fr(jour(7)));
  await expect(manque).toContainText("BC-2026-0042 · SKF Burkina · Commandée");
  await expect(manque).toContainText("Magasin annexe : 3");
  await manque.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/pieces-ordre-${largeur}.png` });
  await sansDebordement(page);

  // Report : la date de livraison devient le début, la durée est gardée, le motif reste à choisir.
  await page.getByRole("button", { name: `Replanifier au ${fr(jour(7))}` }).click();
  await expect(page.locator("#eam-schedule-start")).toHaveValue(jour(7));
  await expect(page.locator("#eam-schedule-end")).toHaveValue(jour(8));
  await page.keyboard.press("Escape");

  // Attente : motif et reprise sont proposés, il ne reste qu'à confirmer.
  await page.locator("section", { has: manque }).getByRole("button", { name: "Mettre en attente" }).click();
  const panneau = page.getByTestId("eam-wait-order");
  await expect(panneau.getByLabel("Reprise prévue")).toHaveValue(jour(7));
  await panneau.getByRole("button", { name: "Mettre en attente" }).click();
  await expect(panneau).toBeHidden();
  expect(envois).toMatchObject([{ action: "wait_order", data: { id: "o20", standard_reason: "PIECES", expected_on: jour(7) } }]);
  await expect(page.locator("section", { has: manque }).getByRole("button", { name: "Mettre en attente" })).toHaveCount(0);
});

test("pièce jamais demandée : à demander, sans date ni report proposé", async ({ page }) => {
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await page.getByTestId("eam-order-sections").getByRole("tab", { name: /Composants/ }).click();
  await expect(page.getByTestId("eam-order-parts")).toContainText("À demander");
  await expect(page.getByTestId("eam-order-supply")).toContainText("Aucune demande");
  await expect(page.getByRole("button", { name: /Replanifier au/ })).toHaveCount(0);
});

for (const largeur of [1440, 820, 390]) test(`liste à ${largeur}px : disponibilité et ordres dont une pièce manque`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  const demandes: Record<string, unknown>[] = [];
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action, _data } = r.request().postDataJSON() as { _action: string; _data: Record<string, unknown> };
    if (_action === "read_orders") demandes.push(_data);
    return r.fallback();
  });
  await page.goto("/maintenance/transactions?tab=orders");
  await page.getByTestId("eam-orders-situations").getByRole("button", { name: "Pièces à suivre" }).click();
  await expect.poll(() => demandes.at(-1)).toMatchObject({ parts_short: true });
  if (largeur !== 820) await expect(page.locator("tbody").first()).toContainText("Livraison à risque");
  await page.screenshot({ path: `test-results/pieces-liste-${largeur}.png` });
  await sansDebordement(page);
  await page.getByTestId("eam-orders-situations").getByRole("button", { name: "Tous" }).click();
  await expect(page.getByTestId("eam-orders-situations").getByRole("button", { name: "Pièces à suivre" })).toHaveAttribute("aria-pressed", "false");
  expect(demandes[0].parts_short).toBeUndefined();
});
