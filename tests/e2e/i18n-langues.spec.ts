/**
 * PoC i18n (V155) — parcours pilote en anglais, backend simulé (aucune donnée réelle, rien vers Supabase).
 * Bascule sans rechargement ni perte de saisie (AC02), préférence appliquée après connexion (AC03),
 * écrans pilotes sans clé brute (AC01), avertissement explicite sur un écran non traduit (C-07),
 * captures téléphone / bureau, clair / sombre (AC11).
 */
import { test, expect, type Page, type Route } from "./fixtures/test";
import { I18N_READY_PAGES } from "../../src/i18n/ready-routes";

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const LANGUAGES = [
  { code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
  { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false },
];
const LOCALES = [
  { code: "fr-BF", language: "fr", label: "Français (Burkina Faso)" }, { code: "fr-FR", language: "fr", label: "Français (France)" },
  { code: "en-GB", language: "en", label: "English (United Kingdom)" }, { code: "en-US", language: "en", label: "English (United States)" },
];
const context = (language: string, locale: string) => ({
  language, locale, timezone: "Africa/Ouagadougou", source_language: "fr", user_language: language, user_locale: locale,
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [],
});

/** Préférence simulée côté serveur : la bascule l'enregistre, la lecture suivante la renvoie. */
async function stubLanguage(page: Page, initial: { language: string; locale: string }) {
  let current = initial;
  const saved: unknown[] = [];
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => json(r, context(current.language, current.locale)));
  await page.route(/\/rest\/v1\/rpc\/set_my_language_preferences/, (r) => {
    const body = r.request().postDataJSON() as { _language: string; _locale: string | null };
    saved.push(body);
    current = { language: body._language, locale: body._locale ?? current.locale };
    return json(r, context(current.language, current.locale));
  });
  await page.route(/\/rest\/v1\/languages/, (r) => json(r, LANGUAGES));
  await page.route(/\/rest\/v1\/supported_locales/, (r) => json(r, LOCALES));
  await page.route(/\/rest\/v1\/tenants/, (r) => json(r, { name: "Demo Company", currency: "XOF" }));
  return saved;
}

/** Marqueur posé dans la page : s'il disparaît, la page a été rechargée. */
const markPage = (page: Page) => page.evaluate(() => { (window as unknown as { __marker: string }).__marker = "same-page"; });
const samePage = (page: Page) => page.evaluate(() => (window as unknown as { __marker?: string }).__marker);
const noRawKeys = async (page: Page) =>
  expect(await page.locator("body").innerText()).not.toMatch(/\b(item|module|section|dashboard|languages|lines|editions|search|notifications)\.[a-z_]+\b/);
const noHorizontalScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

test.describe("PoC langues (V155)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("connexion : bascule FR → EN → FR sans rechargement, saisie conservée", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Connexion", exact: true })).toBeVisible();
    await page.getByLabel("Email professionnel").fill("ana@example.test");
    await markPage(page);

    await page.getByTestId("language-en").click();
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByLabel("Work email")).toHaveValue("ana@example.test");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    expect(await samePage(page)).toBe("same-page");
    await noRawKeys(page);

    await page.getByTestId("language-fr").click();
    await expect(page.getByRole("heading", { name: "Connexion", exact: true })).toBeVisible();
    await expect(page.getByLabel("Email professionnel")).toHaveValue("ana@example.test");
    expect(await samePage(page)).toBe("same-page");
  });
});

test("connecté en anglais : coquille, ventes, clients et réglages traduits ; bascule FR à chaud", async ({ page }, info) => {
  test.setTimeout(120_000);
  const saved = await stubLanguage(page, { language: "en", locale: "en-GB" });

  await page.goto("/sales");
  await expect(page.getByRole("heading", { name: "Sales dashboard", exact: true })).toBeVisible();
  await expect(page.getByTestId("nav-section-ventes")).toContainText("Sales and customers");
  await expect(page.getByTestId("untranslated-notice")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await noRawKeys(page);

  await page.goto("/receivables/transactions");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByTestId("untranslated-notice")).toHaveCount(0);

  await page.goto("/settings?tab=languages");
  await expect(page.getByText("My preferences", { exact: true })).toBeVisible();
  await expect(page.getByTestId("my-language-form").getByTestId("preview-amount")).toHaveText(/^XOF\s1,250,300$/);
  await expect(page.getByTestId("company-language-form")).toBeVisible();
  await noRawKeys(page);

  // Captures : téléphone et bureau, clair et sombre (AC11).
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => { document.documentElement.classList.toggle("dark", t === "dark"); }, theme);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 800 : 900 });
      await noHorizontalScroll(page);
      await page.screenshot({ path: info.outputPath(`langues-en-${theme}-${width}.png`), fullPage: true });
    }
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 1440, height: 900 });

  // Bascule à chaud vers le français depuis la barre du haut : préférence enregistrée, pas de rechargement.
  await page.goto("/sales");
  await expect(page.getByRole("heading", { name: "Sales dashboard", exact: true })).toBeVisible();
  await markPage(page);
  await page.getByTestId("language-fr").first().click();
  await expect(page.getByRole("heading", { name: "Tableau de bord des ventes", exact: true })).toBeVisible();
  await expect(page.getByTestId("nav-section-ventes")).toContainText("Ventes et clients");
  expect(await samePage(page)).toBe("same-page");
  expect(saved).toContainEqual({ _language: "fr", _locale: "en-GB" });
  await page.screenshot({ path: info.outputPath("langues-fr-apres-bascule-1440.png"), fullPage: true });
});

/** Mots français qui n'existent pas en anglais : un seul trahit un texte oublié. Les noms propres et codes sont exclus. */
const FRANCAIS = /\b(aucune?|chargement|enregistrer|annuler|société|écritures?|période|clôture|créer|modifier|rechercher|données|factures|règlement|fournisseurs?|trésorerie|paramètres|réessayer|échéance|montant|libellé)\b/i;
const LOTS = 8;
const ECRANS = I18N_READY_PAGES.filter((r) => !r.includes("?"));
for (let lot = 0; lot < LOTS; lot++) {
  test(`chaque écran en anglais, sans clé brute ni texte français (${lot + 1}/${LOTS})`, async ({ page }) => {
    test.setTimeout(300_000);
    await stubLanguage(page, { language: "en", locale: "en-GB" });
    // La réponse réelle est un objet, jamais vide comme celle de la simulation commune.
    await page.route(/\/rest\/v1\/rpc\/my_hr_self_service/, (r) => json(r, {
      employee: { id: "e-1", matricule: "M-001", name: "Awa Traore", approver_name: null }, types: [], requests: [], to_approve: [],
      balances: [{ type_id: "t-1", type_label: "Annual leave", unit: "day", balance: 12 }] }));
    const defauts: string[] = [];
    for (const ecran of ECRANS.filter((_, i) => i % LOTS === lot)) {
      await page.goto(ecran);
      const zone = page.getByRole("main");
      await expect(zone, ecran).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState("networkidle");
      if (await page.getByTestId("untranslated-notice").count()) defauts.push(`${ecran} : annoncé non traduit`);
      for (const ligne of (await zone.innerText()).split("\n")) {
        if (FRANCAIS.test(ligne) || /^[a-z_]+(\.[a-z_0-9]+){2,}$/.test(ligne.trim())) defauts.push(`${ecran} : ${ligne.trim().slice(0, 120)}`);
      }
    }
    expect(defauts, defauts.join("\n")).toEqual([]);
  });
}
