import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

// Jeux de comptes (paramètres « Comptabilisation » des modules) : traduits, sans numéro de compte d'exemple codé en dur.

const sets = [{ id: "s1", kind: "customer", code: "GROUPE", name: "Clients du groupe minier", is_active: true, lines: [{ role_code: "AR_RECEIVABLE", gl_account_id: null }] }];

async function seed(page: Page) {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "accounting.account_sets"] } }));
  await page.route(/\/rest\/v1\/posting_role_set_kinds/, (r) => r.fulfill({ json: [{ kind: "customer", role_code: "AR_RECEIVABLE", control: true }] }));
  await page.route(/\/rest\/v1\/posting_account_sets/, (r) => r.fulfill({ json: sets }));
}

async function ouvrir(page: Page) {
  await page.goto("/receivables/settings", { waitUntil: "networkidle" });
  await page.getByRole("main").getByRole("tab", { name: /^(Comptabilisation|Posting|Accounting)$/ }).click();
  const panneau = page.getByTestId("account-sets-customer");
  await expect(panneau.getByText("GROUPE", { exact: true })).toBeVisible();
  return panneau;
}

test("français : libellés du jeu, aucun numéro de compte d'exemple", async ({ page }) => {
  await seed(page);
  const panneau = await ouvrir(page);
  await expect(panneau.getByRole("heading", { name: "Jeux de comptes clients" })).toBeVisible();
  await expect(panneau.getByLabel("Code du jeu")).toBeVisible();
  await expect(panneau.getByRole("button", { name: "Créer le jeu" })).toBeVisible();
  await expect(panneau.getByRole("table", { name: "Comptes du jeu GROUPE" })).toBeVisible();
  expect(await panneau.innerText()).not.toMatch(/\b(4111|4012|321)\b/);
});

const contexteAnglais = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };
const FRANCAIS = /[àâçéèêëîïôûù«»]|\b(le|la|les|des|du|une?|aucune?|compte|jeu|fiches?|défaut|créer|supprimer)\b/i;

for (const width of [1440, 390]) {
  test(`anglais à ${width}px : panneau des jeux sans texte français ni débordement`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: contexteAnglais }));
    await page.route(/\/rest\/v1\/languages/, (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
      { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
    const panneau = await ouvrir(page);
    await expect(panneau.getByRole("heading", { name: "Customer account sets" })).toBeVisible();
    const textes = await panneau.evaluate((el) => {
      const vu = el.innerText.split("\n");
      for (const n of el.querySelectorAll("[aria-label],[title],[placeholder]")) for (const a of ["aria-label", "title", "placeholder"]) vu.push(n.getAttribute(a) ?? "");
      return [...new Set(vu.map((t) => t.trim()).filter(Boolean))];
    });
    const donnees = ["Clients du groupe minier", "GROUPE"];
    expect(textes.map((t) => donnees.reduce((s, d) => s.split(d).join(" "), t)).filter((t) => FRANCAIS.test(t))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
