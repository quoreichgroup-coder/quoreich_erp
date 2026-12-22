import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

// WP06 (mise en route du grand livre) et WP31 (mesure de base de la saisie) : écrans lus dans le paramétrage existant
// et dans gl_automation_baseline (V450), en français et en anglais, sans débordement à 1440 et 390 px.

const annee = new Date().getFullYear();

async function seed(page: Page) {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "accounting.transfer"] } }));
  await page.route(/\/rest\/v1\/rpc\/gl_transfer_configuration/, (r) => {
    const module = (r.request().postDataJSON() as { _module: string })._module;
    if (module === "PRODUCTION") return r.fulfill({ status: 403, json: { code: "42501", message: "Module Production inactif" } });
    r.fulfill({ json: { module_code: module, timing: module === "AP" ? "on_request" : "on_post", batch_mode: "append", consolidation: "none" } });
  });
  await page.route(/\/rest\/v1\/tenant_accounting_settings/, (r) => r.fulfill({ json: [{ accounting_frameworks: { code: "SYSCOHADA_REVISE", name: "SYSCOHADA révisé", scope: "OHADA", version: "2017", is_validated: false } }] }));
  await page.route(/\/rest\/v1\/posting_roles/, (r) => r.fulfill({ json: [
    { code: "AR_RECEIVABLE", label: "Clients", module: "AR", description: "" }, { code: "BANK", label: "Banque", module: "TRE", description: "" }] }));
  await page.route(/\/rest\/v1\/tenant_posting_accounts/, (r) => r.fulfill({ json: [{ role_code: "AR_RECEIVABLE", gl_account_id: "g411" }] }));
  await page.route(/\/rest\/v1\/gl_accounts/, (r) => r.fulfill({ json: [{ id: "g411", code: "411", name: "Clients", account_type: "asset", is_active: true }] }));
  await page.route(/\/rest\/v1\/rpc\/is_tenant_admin/, (r) => r.fulfill({ json: true }));
  await page.route(/\/rest\/v1\/accounting_framework_role_defaults/, (r) => r.fulfill({ json: [] }));
  await page.route(/\/rest\/v1\/fiscal_years/, (r) => r.fulfill({ json: [{ id: "fy", code: String(annee), start_date: `${annee}-01-01`, end_date: `${annee}-12-31`, status: "open", result_amount: null }] }));
  await page.route(/\/rest\/v1\/company_journals/, (r) => r.fulfill({ json: [{ code: "OD", label: "Opérations diverses", kind: null, sort_order: 50, is_reference: true, active: true }] }));
  await page.route(/\/rest\/v1\/rpc\/gl_automation_baseline/, (r) => r.fulfill({ json: [
    { month: `${annee}-01`, journal_code: "VT", origin: "generated", entries: 8 },
    { month: `${annee}-01`, journal_code: "OD", origin: "manual", entries: 2 },
    { month: `${annee}-02`, journal_code: "OD", origin: "recurring", entries: 1 },
    { month: `${annee}-02`, journal_code: "OD", origin: "manual", entries: 1 }] }));
}

test("mise en route : comptes manquants signalés avec leur module, exercice et journaux en place, liens vers chaque écran", async ({ page }) => {
  await seed(page);
  await page.goto("/journal/settings?tab=setup", { waitUntil: "networkidle" });
  const liste = page.getByTestId("gl-setup-checklist");
  await expect(liste.getByRole("heading", { name: "Mise en route du grand livre" })).toBeVisible();
  await expect(liste.getByRole("status")).toHaveText("1 point à compléter avant de comptabiliser.");
  await expect(liste.getByText("1 rôle sans compte (TRE) : les pièces de ces modules seront refusées.")).toBeVisible();
  await expect(liste.getByText(`Exercice ${annee}.`)).toBeVisible();
  await expect(liste.locator('[data-testid="gl-setup-item"][data-status="todo"]')).toHaveCount(1);
  await expect(liste.getByText("Sur demande : Fournisseurs. Non lus (module inactif ou accès refusé) : Production.")).toBeVisible();
  await liste.getByRole("link", { name: "Ouvrir : Exercice ouvert à la date du jour" }).click();
  await expect(page).toHaveURL(/\/journal\/settings\?tab=fiscal/);
});

test("bandeau de /journal : visible tant qu'un point reste à faire, mène à la mise en route", async ({ page }) => {
  await seed(page);
  await page.goto("/journal", { waitUntil: "networkidle" });
  const bandeau = page.getByTestId("gl-setup-banner");
  await expect(bandeau).toContainText("Le grand livre n'est pas encore prêt : 1 point à compléter.");
  await bandeau.getByRole("link", { name: "Voir la mise en route" }).click();
  await expect(page).toHaveURL(/\/journal\/settings\?tab=setup/);
  await expect(page.getByTestId("gl-setup-checklist")).toBeVisible();
});

test("mesure de la saisie : part manuelle d'ensemble, par journal et par mois", async ({ page }) => {
  await seed(page);
  const requete = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/gl_automation_baseline"));
  await page.goto("/journal/reporting", { waitUntil: "networkidle" });
  await page.getByRole("main").getByRole("tab", { name: "Mesure de la saisie" }).click();
  expect((await requete).postDataJSON()).toEqual({ _from: `${annee}-01-01`, _to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
  const panneau = page.getByTestId("gl-automation-baseline");
  await expect(panneau.getByTestId("gl-automation-overall")).toHaveText(/^3 écritures saisies à la main sur 12, soit 25\s?%\.$/);
  const journaux = panneau.getByRole("table", { name: "Par journal" });
  await expect(journaux.getByRole("row", { name: /^OD/ })).toContainText(/75\s?%/);
  await expect(panneau.getByRole("table", { name: "Par mois" }).getByRole("row")).toHaveCount(3);
});

const contexteAnglais = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };
const FRANCAIS = /[àâçéèêëîïôûù«»]|\b(le|la|les|des|du|une?|aucune?|compte|écritures?|saisie|journal de|mois|exercice|ouvrir)\b/i;

async function textes(page: Page, testId: string) {
  return page.getByTestId(testId).evaluate((el) => {
    const vu = (el as HTMLElement).innerText.split("\n");
    for (const n of el.querySelectorAll("[aria-label],[title],[placeholder]")) for (const a of ["aria-label", "title", "placeholder"]) vu.push(n.getAttribute(a) ?? "");
    return [...new Set(vu.map((t) => t.trim()).filter(Boolean))];
  });
}

for (const width of [1440, 390]) {
  test(`anglais à ${width}px : mise en route et mesure sans texte français ni débordement`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: contexteAnglais }));
    await page.route(/\/rest\/v1\/languages/, (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
      { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
    const donnees = ["SYSCOHADA révisé"];
    const sansDonnees = (t: string) => donnees.reduce((s, d) => s.split(d).join(" "), t);

    await page.goto("/journal/settings?tab=setup", { waitUntil: "networkidle" });
    await expect(page.getByTestId("gl-setup-checklist").getByRole("heading", { name: "General ledger getting started" })).toBeVisible();
    expect((await textes(page, "gl-setup-checklist")).map(sansDonnees).filter((t) => FRANCAIS.test(t))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await page.goto("/journal/reporting", { waitUntil: "networkidle" });
    await page.getByRole("main").getByRole("tab", { name: "Data entry measurement" }).click();
    await expect(page.getByTestId("gl-automation-overall")).toBeVisible();
    expect((await textes(page, "gl-automation-baseline")).filter((t) => FRANCAIS.test(t))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
