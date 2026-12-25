import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Dispositions nommées d'une liste (V481) : colonnes, largeur, enregistrement, réouverture, disposition de la société.
type Disposition = { id: string; name: string; public: boolean; is_default: boolean; version: number; definition: unknown };
type Donnees = { list_id?: string; id?: string; layout_id?: string | null; name?: string; public?: boolean; is_default?: boolean; definition?: unknown };

/** Base simulée des dispositions, tenue pour la durée du test : elle survit au rechargement de la page. */
async function base(page: Page, depart: { dispositions?: Disposition[]; ouverture?: string | null; publier?: boolean } = {}) {
  const etat = { dispositions: depart.dispositions ?? [], ouverture: depart.ouverture ?? null, choisi: false };
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action, _data: d } = r.request().postDataJSON() as { _action: string; _data: Donnees };
    if (_action === "read_layouts") return r.fulfill({ json: d.list_id === "orders"
      ? { can_publish: depart.publier ?? true, chosen: etat.choisi, opening_id: etat.ouverture, layouts: etat.dispositions }
      : { can_publish: true, chosen: false, opening_id: null, layouts: [] } });
    if (_action === "choose_layout") { etat.ouverture = d.layout_id ?? null; etat.choisi = true; return r.fulfill({ json: { opening_id: etat.ouverture } }); }
    if (_action === "delete_layout") {
      etat.dispositions = etat.dispositions.filter((l) => l.id !== d.id);
      if (etat.ouverture === d.id) { etat.ouverture = null; etat.choisi = false; }
      return r.fulfill({ json: { deleted: d.id } });
    }
    if (_action !== "save_layout") return r.fallback();
    const ancienne = etat.dispositions.find((l) => l.id === d.id);
    const layout: Disposition = ancienne
      ? { ...ancienne, name: d.name ?? ancienne.name, definition: d.definition ?? ancienne.definition, version: ancienne.version + 1 }
      : { id: `l${etat.dispositions.length + 1}`, name: d.name!, public: d.public === true, is_default: d.is_default === true, version: 1, definition: d.definition };
    etat.dispositions = [...etat.dispositions.filter((l) => l.id !== layout.id), layout];
    return r.fulfill({ json: { layout } });
  });
  return etat;
}
const ORDRES = "/maintenance/transactions?tab=orders";
const bouton = (page: Page) => page.getByTestId("grid-layout-orders");
const menu = (page: Page) => page.getByTestId("grid-layout-menu-orders");
const tete = (page: Page, colonne: string) => page.getByTestId(`grid-head-orders-${colonne}`);

test("ordres à 1440px : masquer, élargir, enregistrer sous un nom, retrouver au rechargement, revenir au système", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  const etat = await base(page);
  await page.goto(ORDRES);
  await expect(tete(page, "hours")).toBeVisible({ timeout: 30_000 });
  await expect(bouton(page)).toContainText("Disposition : Système");

  await tete(page, "hours").click();
  await page.getByTestId("grid-menu-orders-hours").getByRole("button", { name: "Masquer la colonne" }).click();
  await expect(tete(page, "hours")).toHaveCount(0);

  const colonne = page.locator("main thead th", { has: tete(page, "equipment") });
  const avant = (await colonne.boundingBox())!.width;
  const poignee = (await page.getByTestId("grid-resize-orders-equipment").boundingBox())!;
  await page.mouse.move(poignee.x + 2, poignee.y + 10);
  await page.mouse.down();
  await page.mouse.move(poignee.x + 122, poignee.y + 10, { steps: 4 });
  await page.mouse.up();
  expect((await colonne.boundingBox())!.width).toBeGreaterThan(avant + 80);
  await tete(page, "equipment").click();
  await page.getByTestId("grid-menu-orders-equipment").getByLabel("Filtrer : contient").fill("EQ-0003");
  await page.keyboard.press("Escape");
  await expect(bouton(page)).toContainText("(modifiée)");

  await bouton(page).click();
  await menu(page).getByRole("button", { name: "Enregistrer sous…" }).click();
  await menu(page).getByLabel("Nom de la disposition *").fill("Ma semaine");
  await menu(page).getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(bouton(page)).toHaveText("Disposition : Ma semaine");
  expect(etat.dispositions[0]).toMatchObject({ public: false, definition: { hidden: ["hours"], filters: { equipment: { text: "EQ-0003" } } } });
  await expect.poll(() => etat.ouverture).toBe("l1");

  await page.reload();
  await expect(bouton(page)).toHaveText("Disposition : Ma semaine", { timeout: 30_000 });
  await expect(tete(page, "hours")).toHaveCount(0);
  await expect(page.locator("main tbody tr")).toHaveCount(1);

  await bouton(page).click();
  await page.screenshot({ path: "test-results/dispositions-1440.png" });
  await menu(page).getByLabel("Système").check();
  await page.keyboard.press("Escape");
  await expect(tete(page, "hours")).toBeVisible();
  await expect(page.locator("main tbody tr")).toHaveCount(15);
  expect((await colonne.boundingBox())!.width).toBeLessThan(avant + 40);
});

test("disposition de la société : ouverte d'office, non modifiable sans le droit", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await base(page, { publier: false, ouverture: "s1", dispositions: [{ id: "s1", name: "Atelier", public: true, is_default: true, version: 1,
    definition: { hidden: ["hours"], widths: {}, sorts: [{ key: "number", direction: "desc" }], filters: {}, order: null } }] });
  await page.goto(ORDRES);
  await expect(bouton(page)).toHaveText("Disposition : Atelier", { timeout: 30_000 });
  await expect(tete(page, "hours")).toHaveCount(0);
  await expect(page.locator("main tbody tr").first()).toContainText("OT-2026-0048");
  await bouton(page).click();
  await menu(page).locator("fieldset").last().getByRole("checkbox").nth(2).click();
  await expect(menu(page).getByRole("button", { name: "Enregistrer sous…" })).toBeVisible();
  await expect(menu(page).getByRole("button", { name: "Enregistrer les changements" })).toHaveCount(0);
  await expect(menu(page).getByRole("button", { name: "Supprimer" })).toHaveCount(0);
  await menu(page).getByRole("button", { name: "Enregistrer sous…" }).click();
  await expect(menu(page).getByLabel("Visible par toute la société")).toHaveCount(0);
});

test("téléphone à 390px : le menu tient dans l'écran, une largeur choisie ne touche pas les fiches", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await seedMaintenance(page);
  await base(page, { ouverture: "s1", dispositions: [{ id: "s1", name: "Atelier", public: true, is_default: true, version: 1,
    definition: { hidden: [], widths: { equipment: 700 }, sorts: [], filters: {}, order: null } }] });
  await page.goto(ORDRES);
  await expect(bouton(page)).toContainText("Atelier", { timeout: 30_000 });
  await bouton(page).click();
  const cadre = (await menu(page).boundingBox())!;
  expect(cadre.x).toBeGreaterThanOrEqual(0);
  expect(cadre.x + cadre.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.screenshot({ path: "test-results/dispositions-390.png" });
});
