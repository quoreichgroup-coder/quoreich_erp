import { ALL_PERMISSIONS, expect, test, type Page } from "./fixtures/test";
import { seedGl } from "./fixtures/gl";

/* Smart Notes, F08 : un résultat va dans le débit ou le crédit d'une écriture en cours de saisie, sans rien enregistrer. */
const brouillon = (over: object = {}) => ({ id: "d1", tenant_id: "t-1", entry_number: "REG-1", piece_number: "BR-OD-7F3A21C9", journal_code: "OD", entry_date: "2026-11-24",
  description: "Fournitures", source: "manual", status: "draft", approval_status: null, entry_batch_id: null, revision: 4, batch: null,
  lines: ["a601", "a521"].map((account_id, i) => ({ id: `l${i}`, account_id, debit: i ? 0 : 95000, credit: i ? 90000 : 0, description: "", account: { id: account_id, code: account_id, name: account_id },
    cost_center: null, department: null, project: null, journal_line_analytics: [] })), ...over });

async function ouvrir(page: Page, { modules = ["GL"], droit = true, adresse = "/journal?new=1", entree = brouillon() } = {}) {
  await seedGl(page);
  await page.route(/rpc\/my_access/, (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "accounting.view", "accounting.entry", "accounting.post_entry", ...(droit ? ["notes.use"] : [])] } }));
  await page.route(/rpc\/my_capabilities/, (r) => r.fulfill({ json: modules.map((module) => ({ capability: "smart_notes", module })) }));
  await page.route("**/rest/v1/journal_entries?*", (r) => r.request().method() !== "GET" ? r.fallback()
    : r.fulfill({ json: r.request().url().includes("id=eq.d1") ? entree : [entree], headers: { "content-range": "0-0/1", "access-control-expose-headers": "content-range" } }));
  const etat = { notes: 0, ecritures: 0, refus: false };
  await page.route(/rpc\/smart_calculation/, (r) => {
    etat.notes += 1;
    if (etat.refus) return r.fulfill({ status: 403, json: { code: "42501", message: "Smart Notes n'est pas disponible dans ce module" } });
    return r.fulfill({ json: /_add/.test(r.request().url()) ? "c" : [{ id: "c1", mode: "commercial", expression: "12*14500*1.18", result: "205320", rounded: false, unit: null, created_at: "2026-12-28T08:00:00Z" }] });
  });
  page.on("request", (r) => { if (r.method() !== "GET" && /rest\/v1\/(journal_(entries|lines|line_analytics)|rpc\/\w*(journal|entr(y|ies))\w*)/.test(r.url()) && !/summary/.test(r.url())) etat.ecritures += 1; });
  await page.goto(adresse);
  await expect(page.getByRole("spinbutton", { name: "Débit" }).first().or(page.getByText("ne se corrige plus ici"))).toBeVisible({ timeout: 30_000 });
  const champ = (nom: string, ligne: number) => page.getByRole("spinbutton", { name: nom, exact: true, includeHidden: true }).nth(ligne - 1);
  const bouton = (nom: string, ligne: number) => page.getByRole("button", { name: `Calculer pour le champ « ${nom}, ligne ${ligne} »` });
  const bulle = page.getByTestId("insert-result");
  const inserer = bulle.getByRole("button", { name: "Insérer dans le champ" });
  const calculer = async (texte: string) => {
    await bulle.getByLabel("Calcul", { exact: true }).fill(texte);
    await bulle.getByRole("button", { name: "Calculer", exact: true }).click();
  };
  return { etat, champ, bouton, bulle, inserer, calculer };
}

for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1440, 900]] as const) {
  test(`écriture : débit repris, crédit calculé, équilibre recalculé à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const { etat, champ, bouton, bulle, inserer, calculer } = await ouvrir(page);
    await bouton("Débit", 1).click();
    await bulle.getByRole("list").getByRole("button").first().click();
    await expect(bulle).toContainText(/205\s320|205320/);
    await expect(champ("Débit", 1)).toHaveValue(""); // rien avant la confirmation
    await page.screenshot({ path: info.outputPath("apercu.png") });
    await inserer.click();
    await expect(champ("Débit", 1)).toHaveValue("205320");
    await expect(page.getByText("Équilibrée", { exact: true })).toHaveCount(0);

    await bouton("Crédit", 2).click();
    await calculer("100/3");
    await expect(bulle).toContainText("33,33");
    await expect(bulle).toContainText("arrondi à 2 décimales");
    await inserer.click();
    await expect(champ("Crédit", 2)).toHaveValue("33.33"); // champ numérique du navigateur : point décimal
    await bouton("Crédit", 2).click();
    await calculer("174000 + 31320");
    await inserer.click();
    await expect(champ("Crédit", 2)).toHaveValue("205320");
    await expect(page.getByText("Équilibrée", { exact: true })).toBeVisible();
    await expect(champ("Crédit", 1)).toHaveValue("");
    await expect(champ("Débit", 2)).toHaveValue("");
    await page.screenshot({ path: info.outputPath("champ.png"), fullPage: true });
    // Le montant se lit en entier : ni écrasé ni coupé par le bouton.
    for (const c of [champ("Débit", 1), champ("Crédit", 2)]) {
      expect((await c.boundingBox())!.width).toBeGreaterThanOrEqual(90);
      expect(await c.evaluate((e: HTMLInputElement) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    }
    expect(etat.ecritures).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

test("montant négatif ou nul : refusé, aucun bouton d'insertion", async ({ page }) => {
  const { bouton, bulle, inserer, calculer } = await ouvrir(page);
  await bouton("Débit", 1).click();
  await calculer("5-9");
  await expect(bulle).toContainText("négative");
  await expect(inserer).toHaveCount(0);
  await calculer("0,001");
  await expect(bulle).toContainText("nul ou trop petit");
  await expect(inserer).toHaveCount(0);
});

test("brouillon existant : le crédit est corrigé sans enregistrement", async ({ page }) => {
  const { etat, champ, bouton, bulle, inserer, calculer } = await ouvrir(page, { adresse: "/journal?edit=d1" });
  await expect(champ("Crédit", 2)).toHaveValue("90000");
  await bouton("Crédit", 2).click();
  await calculer("90000+5000");
  await expect(bulle).toContainText("90000"); // la valeur en place est montrée avant de confirmer
  await inserer.click();
  await expect(champ("Crédit", 2)).toHaveValue("95000");
  await expect(champ("Débit", 1)).toHaveValue("95000");
  expect(etat.ecritures).toBe(0);
});

test("écriture comptabilisée : ni champ, ni bouton, ni appel", async ({ page }) => {
  const { etat } = await ouvrir(page, { adresse: "/journal?edit=d1", entree: brouillon({ status: "posted", piece_number: "OD-2026-000004" }) });
  await expect(page.getByRole("spinbutton")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Calculer pour le champ/ })).toHaveCount(0);
  expect(etat.notes).toBe(0);
});

test("fonction éteinte pendant l'usage : le serveur refuse et le montant ne change pas", async ({ page }) => {
  const { etat, champ, bouton, bulle, inserer } = await ouvrir(page);
  await bouton("Débit", 1).click();
  await bulle.getByRole("list").getByRole("button").first().click();
  etat.refus = true;
  await inserer.click();
  await expect(bulle.getByRole("alert")).toBeVisible();
  await expect(champ("Débit", 1)).toHaveValue("");
});

for (const [nom, options] of [["actif aux Achats seulement", { modules: ["Procurement"] }], ["droit absent", { droit: false }]] as const) {
  test(`${nom} : aucun bouton, aucun appel`, async ({ page }) => {
    const { etat } = await ouvrir(page, options as { modules?: string[]; droit?: boolean });
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("button", { name: /^Calculer pour le champ/ })).toHaveCount(0);
    expect(etat.notes).toBe(0);
  });
}
