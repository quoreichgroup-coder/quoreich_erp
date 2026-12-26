import { test, expect } from "./fixtures/test";
import { ongletOrdre, seedMaintenance } from "./fixtures/maintenance";

// V483 : annuler une sortie de pièces (motif) et retourner des pièces avec leur lot ou leur numéro de série.
for (const largeur of [1440, 390]) test(`annuler une sortie et retourner des pièces à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  const envois: { action: string; data: Record<string, unknown> }[] = [];
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action, _data } = r.request().postDataJSON() as { _action: string; _data: Record<string, unknown> };
    if (_action === "cancel_issue" || _action === "return_parts") envois.push({ action: _action, data: _data });
    return r.fallback();
  });
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await ongletOrdre(page, "Composants");
  const mouvements = page.getByTestId("eam-order-part-moves");
  await expect(mouvements).toBeVisible({ timeout: 30_000 });
  await expect(mouvements).toContainText("A-01, Z-09 · Lot LOT-A, LOT-B");
  await expect(mouvements).toContainText("Mauvais ordre");
  // Une sortie déjà annulée ne se propose plus.
  await expect(mouvements.getByRole("button", { name: /Annuler la sortie/ })).toHaveCount(1);
  await mouvements.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/mouvements-pieces-${largeur}.png` });
  // Le tableau défile dans son propre cadre : c'est lui qu'il faut mesurer.
  expect(await mouvements.evaluate((e) => Math.max(...[e, ...e.querySelectorAll("div")].map((x) => x.scrollWidth - x.clientWidth)))).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  await mouvements.getByRole("button", { name: /Annuler la sortie/ }).click();
  const motif = page.getByRole("dialog", { name: /Annuler la sortie de l’ordre/ });
  const remettre = motif.getByRole("button", { name: "Remettre en stock (1)" });
  await expect(remettre).toBeDisabled();
  await motif.getByLabel("Motif").fill("Mauvais ordre");
  await remettre.click();
  await expect(page.getByText("Sortie annulée, pièces remises en stock")).toBeVisible();
  await expect(motif).toHaveCount(0);
  expect(envois[0]).toMatchObject({ action: "cancel_issue", data: { issue_ids: ["i1"], reason: "Mauvais ordre" } });

  const barre = page.getByTestId("eam-order-actions");
  await barre.getByRole("button", { name: "Plus d’actions" }).or(barre.getByRole("button", { name: "Plus d'actions" })).click();
  await page.getByRole("menuitem", { name: "Retourner des pièces" }).click();
  const retour = page.getByTestId("eam-return-dialog");
  const lotB = retour.getByRole("group", { name: /LOT-B/ });
  await expect(retour.getByRole("group", { name: /LOT-A, péremption 31\/01\/2031/ })).toBeVisible();
  await lotB.getByLabel(/Quantité retournée/).fill("2");
  await expect(retour.getByRole("button", { name: "Retourner" }), "au-delà du lot sorti").toBeDisabled();
  await lotB.getByLabel(/Quantité retournée/).fill("1");
  await retour.getByLabel("SN-2").check();
  await page.screenshot({ path: `test-results/retour-pieces-${largeur}.png` });
  expect(await retour.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await retour.getByRole("button", { name: "Retourner" }).click();
  await expect(retour).toHaveCount(0);
  expect(envois[1].data.lines).toEqual([{ material_id: "m1", quantity: 1, batch_id: "b2" }, { material_id: "m2", quantity: 1, serial_numbers: ["SN-2"] }]);
});

// V502 : depuis l'écran du magasinier, toute la sortie part cochée ; une ligne se retire avant de valider.
for (const largeur of [1440, 820, 390]) test(`annuler un prélèvement entier à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=picking");
  await page.getByTestId("eam-picking-tabs").getByRole("tab", { name: "Sorties récentes" }).click();
  const recentes = page.getByTestId("eam-recent-issues");
  await expect(recentes).toContainText("ROUL-6310", { timeout: 30_000 });
  await expect(recentes).toContainText("Annulée");
  await expect(recentes.getByRole("button", { name: /Annuler la sortie/ })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `test-results/sorties-recentes-${largeur}.png` });
  await recentes.getByRole("button", { name: /Annuler la sortie/ }).click();
  const panneau = page.getByTestId("eam-cancel-issue");
  await panneau.getByLabel("Motif").fill("Mauvais ordre");
  await expect(panneau.getByRole("button", { name: "Remettre en stock (2)" })).toBeEnabled();
  await panneau.getByLabel(/GRAISSE-EP2/).uncheck();
  await panneau.getByLabel(/GRAISSE-EP2/).check();
  await page.screenshot({ path: `test-results/annuler-prelevement-${largeur}.png` });
  expect(await panneau.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  const envoi = page.waitForRequest((r) => /rpc\/maintenance/.test(r.url()) && r.postDataJSON()._action === "cancel_issue");
  await panneau.getByRole("button", { name: "Remettre en stock (2)" }).click();
  expect((await envoi).postDataJSON()._data).toMatchObject({ id: "o2", issue_ids: ["i1", "i4"], reason: "Mauvais ordre" });
  await expect(panneau).toHaveCount(0);
});
