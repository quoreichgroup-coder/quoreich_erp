import { ALL_PERMISSIONS, expect, test, type Page } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

/* Smart Notes, F08 : un résultat va dans un champ déclaré, après aperçu, sans rien enregistrer. */
async function ouvrir(page: Page, { actif = true, droit = true } = {}) {
  await seedMaintenance(page);
  const droits = [...ALL_PERMISSIONS, "maintenance.plan", "maintenance.view", "maintenance.release", ...(droit ? ["notes.use"] : [])];
  await page.route(/rpc\/my_access/, (r) => r.fulfill({ json: { roles: ["admin"], permissions: droits } }));
  await page.route(/rpc\/my_capabilities/, (r) => r.fulfill({ json: actif ? [{ capability: "smart_notes", module: "Maintenance" }] : [] }));
  const etat = { refus: false, calculs: [
    { id: "c1", mode: "time", expression: "(1800-1320)/60", result: "8", rounded: false, unit: "h", created_at: "2026-12-28T08:00:00Z" },
    { id: "c2", mode: "conversion", expression: "5*1000/1", result: "5000", rounded: false, unit: "g", created_at: "2026-12-28T08:00:00Z" },
  ], notes: 0, ecritures: 0 };
  await page.route(/rpc\/smart_calculation/, (r) => {
    etat.notes += 1;
    if (etat.refus) return r.fulfill({ status: 403, json: { code: "42501", message: "Smart Notes n'est pas disponible dans ce module" } });
    return r.fulfill({ json: /_add/.test(r.request().url()) ? "c" : etat.calculs });
  });
  const note = (id: string, title: string, body: string) => ({ id, version: 1, title, body, checklist: [], pinned: false, created_at: "2026-12-28T08:00:00Z", updated_at: "2026-12-28T08:00:00Z" });
  await page.route(/rpc\/smart_notes_list/, (r) => {
    etat.notes += 1;
    return r.fulfill({ json: { total: 2, rows: [note("n1", "Accès au local", "Demander la clé au poste de garde."), note("n2", "Trop longue", "x".repeat(4100))] } });
  });
  page.on("request", (r) => {
    if (/\/rpc\/maintenance(\?|$)/.test(r.url()) && !/^read_/.test((r.postDataJSON() as { _action: string })._action)) etat.ecritures += 1;
  });
  await page.goto("/maintenance/transactions?tab=orders&order=o0");
  const barre = page.getByTestId("eam-order-actions");
  await expect(barre).toBeVisible({ timeout: 30_000 });
  // Au téléphone, « Modifier » est rangé dans le menu.
  if (page.viewportSize()!.width < 768) {
    await barre.getByRole("button", { name: "Plus d'actions" }).click();
    await page.getByRole("menuitem", { name: "Modifier", exact: true }).click();
  } else await barre.getByRole("button", { name: "Modifier", exact: true }).click();
  return { etat, fenetre: page.getByRole("dialog").filter({ has: page.locator("#eam-order-title") }) };
}
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [width, height] of [[320, 640], [390, 844], [1440, 900]] as const) {
  test(`heures prévues : aperçu, arrondi montré, insertion sans enregistrement à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const { etat, fenetre } = await ouvrir(page);
    const heures = page.getByLabel(/^Heures prévues/).first();
    const avant = await heures.inputValue();
    const bouton = fenetre.getByRole("button", { name: /^Calculer pour le champ « Heures prévues/ }).first();
    await bouton.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("champ.png") });
    await bouton.click();
    const bulle = page.getByTestId("insert-result");
    await expect(bulle.getByRole("listitem")).toHaveCount(1); // le calcul en grammes n'est pas proposé
    await bulle.getByLabel("Calcul", { exact: true }).fill("10/3");
    await bulle.getByLabel("Calcul", { exact: true }).press("Enter");
    await expect(bulle.getByRole("status")).toContainText("3,33 h");
    await expect(bulle.getByRole("status")).toContainText("arrondi à 2 décimales");
    await page.screenshot({ path: info.outputPath("apercu.png") });
    await expect(heures).toHaveValue(avant); // rien avant la confirmation
    await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
    await expect(bulle).toBeHidden();
    await expect(heures).toHaveValue("3,33");
    expect(etat.ecritures).toBe(0);
    expect(await debordement(page)).toBeLessThanOrEqual(0);
  });
}

test("résultat repris de l'historique : il compte comme une saisie à enregistrer", async ({ page }) => {
  const { etat, fenetre } = await ouvrir(page);
  const heures = fenetre.getByLabel(/^Heures prévues/).first();
  await fenetre.getByRole("button", { name: /^Calculer pour le champ « Heures prévues/ }).first().click();
  const bulle = page.getByTestId("insert-result");
  await bulle.getByRole("listitem").getByRole("button").click();
  await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
  await expect(heures).toHaveValue("8");
  await fenetre.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible(); // la valeur insérée n'est pas perdue sans question
  expect(etat.ecritures).toBe(0);
});

test("quantité prévue : une valeur nulle est refusée, une valeur juste est insérée", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { etat, fenetre } = await ouvrir(page);
  await fenetre.getByTestId("eam-prepare-tabs").getByRole("tab", { name: /^Composants/ }).click();
  if (await fenetre.locator("#eam-mat-qty-0").count() === 0) await fenetre.getByRole("button", { name: "Ajouter une pièce" }).click();
  await fenetre.getByRole("button", { name: /^Calculer pour le champ « Quantité/ }).first().click();
  const bulle = page.getByTestId("insert-result");
  await bulle.getByLabel("Calcul", { exact: true }).fill("5-5");
  await bulle.getByLabel("Calcul", { exact: true }).press("Enter");
  await expect(bulle.getByRole("status")).toContainText("nul ou trop petit");
  await expect(bulle.getByRole("button", { name: "Insérer dans le champ" })).toHaveCount(0);
  await bulle.getByLabel("Calcul", { exact: true }).fill("4*2,5");
  await bulle.getByLabel("Calcul", { exact: true }).press("Enter");
  await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
  await expect(fenetre.locator("#eam-mat-qty-0")).toHaveValue("10");
  expect(etat.ecritures).toBe(0);
});

for (const [width, height] of [[320, 640], [1440, 900]] as const) {
  test(`description : une note s'ajoute à la fin après aperçu à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const { etat, fenetre } = await ouvrir(page);
    const description = page.locator("#eam-order-description");
    await description.fill("Déjà écrit");
    await fenetre.getByRole("button", { name: /^Ajouter une note dans le champ/ }).click();
    const bulle = page.getByTestId("insert-note");
    await bulle.getByRole("button", { name: "Trop longue" }).click();
    await expect(bulle.getByRole("alert")).toContainText("Trop long de");
    await expect(bulle.getByRole("button", { name: "Ajouter au champ" })).toBeDisabled();
    await bulle.getByRole("button", { name: "Autre note" }).click();
    await bulle.getByRole("button", { name: "Accès au local" }).click();
    await expect(bulle).toContainText("Votre note est privée");
    await page.screenshot({ path: info.outputPath("note.png") });
    await expect(description).toHaveValue("Déjà écrit");
    await bulle.getByRole("button", { name: "Ajouter au champ" }).click();
    await expect(description).toHaveValue("Déjà écrit\n\nAccès au local\n\nDemander la clé au poste de garde.");
    expect(etat.ecritures).toBe(0);
    expect(await debordement(page)).toBeLessThanOrEqual(0);
  });
}

test("fonction éteinte pendant l'usage : le serveur refuse et le champ ne change pas", async ({ page }) => {
  const { etat, fenetre } = await ouvrir(page);
  const heures = fenetre.getByLabel(/^Heures prévues/).first();
  const avant = await heures.inputValue();
  await fenetre.getByRole("button", { name: /^Calculer pour le champ « Heures prévues/ }).first().click();
  const bulle = page.getByTestId("insert-result");
  await bulle.getByRole("listitem").getByRole("button").click();
  etat.refus = true;
  await page.route(/rpc\/my_capabilities/, (r) => r.fulfill({ json: [] }));
  await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
  await expect(fenetre.getByRole("button", { name: /^Calculer pour le champ/ })).toHaveCount(0);
  await expect(heures).toHaveValue(avant);
});

for (const [cas, options] of [["module éteint", { actif: false }], ["droit absent", { droit: false }]] as const) {
  test(`${cas} : aucun bouton, aucun appel`, async ({ page }) => {
    const { etat, fenetre } = await ouvrir(page, options);
    await expect(fenetre.getByLabel(/^Heures prévues/).first()).toBeVisible();
    await expect(fenetre.getByRole("button", { name: /^(Calculer pour|Ajouter une note dans) le champ/ })).toHaveCount(0);
    expect(etat.notes).toBe(0);
  });
}
