import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/test";
import { ongletOrdre, seedMaintenance } from "./fixtures/maintenance";

// V500 et V501 : écran Prélèvement, sortie non prévue, relations logiques, semaine des ressources, gamme créée depuis le plan.
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const toast = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
async function envoi(page: Page, action: string, geste: () => Promise<unknown>) {
  const [r] = await Promise.all([page.waitForRequest((q) => /\/rpc\/maintenance(\?|$)/.test(q.url()) && (q.postDataJSON() as { _action: string })._action === action), geste()]);
  return (r.postDataJSON() as { _data: Record<string, unknown> })._data;
}
const photo = (page: Page, nom: string, largeur: number) => page.screenshot({ path: `test-results/${nom}-${largeur}.png`, animations: "disabled" });

for (const largeur of [390, 820, 1440]) {
  test(`prélèvement et sortie non prévue à ${largeur}px`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=picking");
    const ecran = page.getByTestId("eam-picking");
    await expect(ecran.getByRole("table", { name: "Prélèvement" })).toContainText("1 ligne(s) en manque", { timeout: 30_000 });
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    await photo(page, "prelevement", largeur);
    await ecran.getByRole("checkbox", { name: /OT-2026-0003/ }).check();
    await ecran.getByRole("checkbox", { name: /OT-2026-0009/ }).check();
    await page.getByTestId("eam-picking-bulk").getByRole("button", { name: "Préparer la liste (2)" }).click();
    const liste = page.getByTestId("eam-pick-list");
    await expect(liste).toContainText("ROUL-6310");
    expect(await liste.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(liste).toBeHidden();

    await ecran.getByRole("button", { name: "Sortie non prévue" }).click();
    const sortie = page.getByTestId("eam-unplanned"), valider = sortie.getByRole("button", { name: "Sortir du stock" });
    await sortie.locator("#eam-unplanned-order").selectOption({ index: 1 });
    await sortie.locator("#eam-unplanned-warehouse").selectOption({ index: 1 });
    await sortie.locator("#eam-unplanned-item-0").selectOption("i2");
    await sortie.locator("#eam-unplanned-qty-0").fill("30");
    await sortie.locator("#eam-unplanned-reason").fill("Nettoyage du groupe avant remontage");
    await expect(valider, "au-delà du stock").toBeDisabled();
    await sortie.locator("#eam-unplanned-qty-0").fill("2");
    expect(await sortie.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await photo(page, "sortie-non-prevue", largeur);
    const donnees = await envoi(page, "issue_unplanned", () => valider.click());
    expect(donnees).toMatchObject({ reason: "Nettoyage du groupe avant remontage", lines: [{ item_id: "i2", quantity: 2 }] });
    await expect(toast(page, "Sortie enregistrée sur l’ordre")).toBeVisible();
    await expect(page.getByTestId("eam-order-sections")).toBeVisible();
    expect(inconnues).toEqual([]);
  });

  test(`relations d'un ordre à ${largeur}px : attente, ajout, recalage`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=orders&order=o1");
    await expect(page.getByTestId("eam-order-waiting")).toContainText("OT-2026-0001", { timeout: 30_000 });
    await ongletOrdre(page, "Relations");
    const zone = page.getByTestId("eam-order-links");
    await expect(zone).toContainText("Fin → début");
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    await zone.scrollIntoViewIfNeeded();
    await photo(page, "relations", largeur);
    await zone.getByRole("button", { name: "Ajouter une relation" }).click();
    const panneau = page.getByTestId("eam-order-link");
    await panneau.locator("#eam-link-order").selectOption("o8");
    await panneau.locator("#eam-link-lag").fill("400");
    await expect(panneau.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await panneau.locator("#eam-link-lag").fill("2");
    await photo(page, "relation-ajout", largeur);
    expect(await envoi(page, "save_order_link", () => panneau.getByRole("button", { name: "Enregistrer" }).click())).toMatchObject({ kind: "finish_start", lag_days: 2 });
    await expect(toast(page, "Relation enregistrée")).toBeVisible();
    await zone.getByRole("button", { name: "Recaler les suivants" }).click();
    const recalage = page.getByTestId("eam-realign");
    await expect(recalage).toContainText("OT-2026-0002");
    await photo(page, "relation-recalage", largeur);
    await recalage.locator("#eam-realign-reason").selectOption({ index: 1 });
    expect(await envoi(page, "realign_successors", () => recalage.getByRole("button", { name: "Recaler (1)" }).click())).toMatchObject({ id: "o1" });
    await expect(toast(page, "Ordres suivants recalés")).toBeVisible();
    expect(inconnues).toEqual([]);
  });

  test(`semaine des ressources à ${largeur}px`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=planning&view=week");
    const semaine = page.getByTestId("eam-week");
    // 60 h prévues pour 80 h disponibles.
    await expect(semaine).toContainText("75 %", { timeout: 30_000 });
    await expect(semaine.getByRole("table", { name: "Qui travaille quand" })).toContainText("surcharge");
    await expect(semaine.getByRole("table", { name: "Prévu et non terminé" })).toContainText("Graisser les paliers");
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/semaine-${largeur}.png`, fullPage: true, animations: "disabled" });
    const avant = await semaine.getByTestId("eam-week-range").innerText();
    await semaine.getByRole("button", { name: "Semaine suivante" }).click();
    await expect(semaine.getByTestId("eam-week-range")).not.toHaveText(avant);
    await semaine.getByRole("button", { name: "OT-2026-0003" }).click();
    await expect(page).toHaveURL(/order=o2/);
    expect(inconnues).toEqual([]);
  });

  test(`plan à ${largeur}px : une gamme se crée depuis le cycle`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
      const { _action } = r.request().postDataJSON() as { _action: string };
      return ["save_task_list", "release_task_list"].includes(_action) ? r.fulfill({ json: { task_list: { id: "g9", code: "G-NEUF", version: 1 } } }) : r.fallback();
    });
    await page.goto("/maintenance/transactions?tab=preventive");
    await page.getByRole("button", { name: "Nouveau plan" }).click({ timeout: 30_000 });
    const plan = page.getByRole("dialog").first();
    await expect(plan.getByLabel(/Gamme \(task list\)/).first()).toBeVisible();
    await plan.getByLabel(/^Équipement/).selectOption("e1");
    await plan.getByRole("button", { name: /Créer une gamme/ }).first().click();
    const gamme = page.getByRole("dialog").last();
    await expect(gamme.getByRole("button", { name: "Créer, libérer et utiliser" })).toBeVisible();
    await photo(page, "plan-gamme", largeur);
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    expect(inconnues).toEqual([]);
  });
}

test("Gantt : les relations se voient et se tracent d'une barre à l'autre", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=planning");
  await expect(page.getByTestId("eam-gantt-links").locator("path").first()).toBeAttached({ timeout: 30_000 });
  const poignee = page.locator("[data-testid^='eam-gantt-link-']").first();
  await poignee.scrollIntoViewIfNeeded();
  await page.getByTestId("eam-gantt").screenshot({ path: "test-results/gantt-relations.png" });
  const depart = (await poignee.boundingBox())!, moi = (await poignee.getAttribute("data-testid"))!.replace("eam-gantt-link-", "");
  // Un ordre ouvert (il porte une poignée) : selon la date du jour, un ordre terminé peut occuper cette place, et il ne se relie pas.
  const ligne = page.getByTestId("eam-gantt-row").filter({ hasNotText: moi, has: page.locator("[data-testid^='eam-gantt-link-']") }).nth(1);
  const cible = (await ligne.boundingBox())!;
  await page.mouse.move(depart.x + depart.width / 2, depart.y + depart.height / 2);
  await page.mouse.down();
  await page.mouse.move(depart.x + 40, cible.y + cible.height / 2, { steps: 8 });
  await photo(page, "gantt-trace", 1440);
  await page.mouse.up();
  await expect(page.getByTestId("eam-order-link")).toBeVisible();
  await expect(page.getByTestId("eam-order-link")).toContainText(moi);
  expect(inconnues).toEqual([]);
});
