import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Liste de prélèvement (V482) : document et sortie du stock, pour plusieurs ordres.
for (const largeur of [1440, 390]) test(`liste de prélèvement de deux ordres à ${largeur}px : document, dépôt, sortie par ordre`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  const sorties: { id: string; lines: { material_id: string; quantity: number }[] }[] = [];
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action, _data } = r.request().postDataJSON() as { _action: string; _data: (typeof sorties)[number] };
    if (_action === "read_orders") return r.fulfill({ json: { total: 2, limit: 50, orders: [0, 1].map((i) => ({ id: `o${i}`, number: `OT-2026-000${i + 1}`, title: "Graissage",
      status: "released", priority: "medium", equipment_id: "e0", equipment_code: "EQ-0001", equipment_name: "Pompe", actual_hours: 0, parts_value: 0, version: 1 })) } });
    if (_action !== "issue_parts") return r.fallback();
    sorties.push(_data);
    return r.fulfill({ json: { order: {} } });
  });
  await page.goto("/maintenance/transactions?tab=orders");
  const lignes = page.locator("main tbody tr");
  await expect(lignes).toHaveCount(2, { timeout: 30_000 });
  for (const i of [0, 1]) await lignes.nth(i).getByRole("checkbox").check();
  await page.getByTestId("eam-orders-bulk").getByRole("button", { name: "Liste de prélèvement (2)" }).click();
  const liste = page.getByTestId("eam-pick-list");
  await expect(liste).toContainText("A-01 : 2 · B-03 : 1");
  await expect(liste).toContainText("Manque 1");
  await page.screenshot({ path: `test-results/prelevement-${largeur}.png` });
  expect(await liste.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);

  if (largeur === 1440) {
    const attente = page.waitForEvent("download");
    await liste.getByRole("button", { name: "Exporter" }).click();
    await page.getByTestId("btn-document-xlsx").click();
    const fichier = await attente;
    expect(fichier.suggestedFilename()).toContain("liste-de-prelevement");
    expect(readFileSync(await fichier.path()).subarray(0, 2).toString()).toBe("PK");
    // Un seul dépôt : la liste et la sortie ne portent plus que sur lui.
    await liste.getByLabel("Dépôt").selectOption({ label: "MAG Magasin central" });
    await expect(liste.getByRole("button", { name: "Sortir du stock (1)" })).toBeVisible();
    await liste.getByLabel("Dépôt").selectOption("");
  }
  await liste.getByLabel("Quantité sortie, ROUL-6310, ordre OT-2026-0001").fill("2");
  await liste.getByRole("button", { name: "Sortir du stock (2)" }).click();
  await expect(liste).toHaveCount(0);
  expect(sorties.map((s) => [s.id, s.lines[0].quantity])).toEqual([["o0", 2], ["o1", 2]]);
});
