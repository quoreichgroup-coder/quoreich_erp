import { test, expect, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";

type SetupState = { tenant_id: string; is_admin: boolean; status: string; step: number; version: number;
  company: Record<string, string>; regional: { language: string; locale: string; timezone: string; languages: string[] } };
async function scenario(page: Page, options: { complete?: boolean; noCompany?: boolean; admin?: boolean } = {}) {
  let hasCompany = !options.noCompany;
  let active: string[] = [];
  const calls: string[] = [];
  const state: SetupState = { tenant_id: "t-1", is_admin: options.admin !== false, status: options.complete ? "complete" : "in_progress", step: options.complete ? 4 : 2, version: 1,
    company: { name: "Entreprise pilote", legal_name: "", address: "", currency: "XOF" },
    regional: { language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"] } };
  await page.route(/\/rest\/v1\/profiles/, route => route.fulfill({ json: { id: E2E_USER_ID, tenant_id: hasCompany ? "t-1" : null } }));
  await page.route(/\/rest\/v1\/rpc\/company_setup_state/, route => route.fulfill({ json: state }));
  await page.route(/\/rest\/v1\/tenant_modules/, route => route.fulfill({ json: active.map(code => ({ id: code, tenant_id: "t-1", module_name: code, status: "active" })) }));
  await page.route(/\/rest\/v1\/rpc\/create_tenant_for_user/, route => {
    calls.push("create"); hasCompany = true; state.company.name = route.request().postDataJSON()._tenant_name;
    return route.fulfill({ json: "t-1" });
  });
  await page.route(/\/rest\/v1\/rpc\/save_company_setup_step/, route => {
    const { _step, _values } = route.request().postDataJSON(); calls.push(`save-${_step}`);
    if (_step === 2) Object.assign(state.company, _values);
    if (_step === 3) { state.company.currency = _values.currency; Object.assign(state.regional, _values); }
    state.step = Math.max(state.step, _step + 1); return route.fulfill({ json: state });
  });
  await page.route(/\/rest\/v1\/rpc\/finish_company_setup/, route => {
    calls.push("complete"); state.status = "complete"; state.step = 4; return route.fulfill({ json: state });
  });
  await page.route(/\/rest\/v1\/rpc\/preview_module_activation/, route => {
    calls.push("preview"); return route.fulfill({ json: { requested: "Procurement", modules: ["GL", "AP", "Procurement"], already_active: [] } });
  });
  await page.route(/\/rest\/v1\/rpc\/activate_module_group/, route => {
    calls.push("activate"); active = route.request().postDataJSON()._modules;
    return route.fulfill({ json: { requested: "Procurement", modules: active, already_active: [] } });
  });
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, route => route.fulfill({ json: {
    ...state.regional, source_language: "fr", user_language: "fr", user_locale: "fr-BF", tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: ["fr", "en"],
  } }));
  await page.route(/\/rest\/v1\/languages/, route => route.fulfill({ json: [
    { code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
    { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false },
  ] }));
  await page.route(/\/rest\/v1\/supported_locales/, route => route.fulfill({ json: [
    { code: "fr-BF", language: "fr", label: "Français (Burkina Faso)" }, { code: "en-GB", language: "en", label: "English (United Kingdom)" },
  ] }));
  return { state, calls };
}

test("a newly created company stays in the wizard and resumes after reload", async ({ page }) => {
  const data = await scenario(page, { noCompany: true });
  await page.goto("/onboarding");
  await page.getByRole("button", { name: "Créer une entreprise", exact: true }).click();
  await page.getByLabel(/Nom de l’entreprise/).fill("Entreprise nouvelle");
  await page.getByRole("checkbox", { name: /administrateur/ }).check();
  await page.getByRole("button", { name: "Créer et continuer" }).click();
  await expect(page.getByRole("heading", { name: "Identité de l’entreprise" })).toBeVisible();
  expect(data.calls.filter(call => call === "create")).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Identité de l’entreprise" })).toBeVisible();
});

for (const width of [375, 1280]) test(`wizard at ${width}px completes the core without activating business modules`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 850 });
  const data = await scenario(page);
  await page.goto("/sales/transactions");
  await expect(page).toHaveURL(/onboarding/);
  await page.getByLabel(/Raison sociale/).fill("Entreprise pilote SARL");
  await page.getByLabel(/^Adresse/).fill("Adresse de la société pilote");
  await page.screenshot({ path: info.outputPath(`wizard-identity-${width}.png`), fullPage: true });
  await page.getByRole("button", { name: "Enregistrer et continuer" }).click();
  await expect(page.getByRole("heading", { name: "Préférences régionales" })).toBeVisible();
  await page.screenshot({ path: info.outputPath(`wizard-regional-${width}.png`), fullPage: true });
  await page.getByRole("button", { name: "Enregistrer et continuer" }).click();
  await expect(page.getByRole("heading", { name: "Vérifier et terminer" })).toBeVisible();
  await expect(page.getByText("Entreprise pilote SARL", { exact: true })).toBeVisible();
  expect(data.calls).not.toContain("activate");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath(`wizard-${width}.png`), fullPage: true });
  await page.getByRole("button", { name: "Terminer la configuration" }).click();
  await expect(page.getByRole("heading", { name: "Votre entreprise est créée" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Commandes de vente", exact: true })).toHaveCount(0);
  expect(data.calls).toEqual(["save-2", "save-3", "complete"]);
});

test("an inactive module stays closed even for an administrator", async ({ page }) => {
  await scenario(page, { complete: true });
  await page.goto("/sales/transactions");
  await expect(page.getByText("Ce module n’est pas activé")).toBeVisible();
  await expect(page.getByRole("link", { name: "Configurer mes modules" })).toBeVisible();
});

test("the catalogue previews dependencies and waits for explicit confirmation", async ({ page }) => {
  const data = await scenario(page, { complete: true });
  await page.goto("/admin/modules");
  await page.getByRole("button", { name: "Activer Approvisionnement", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Grand livre", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Comptes fournisseurs", { exact: true })).toBeVisible();
  expect(data.calls).not.toContain("activate");
  await dialog.getByRole("button", { name: /Confirmer/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Désactiver Approvisionnement", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Désactiver Approvisionnement", exact: true })).toBeFocused();
  expect(data.calls).toEqual(["preview", "activate"]);
});

test("members wait for their administrator to finish company setup", async ({ page }) => {
  await scenario(page, { admin: false });
  await page.goto("/sales");
  await expect(page.getByText("Configuration en cours", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Se déconnecter" })).toBeVisible();
});

test("members on onboarding can check completion without reloading", async ({ page }) => {
  const data = await scenario(page, { admin: false });
  await page.goto("/onboarding");
  await expect(page.getByRole("button", { name: "Se déconnecter" })).toBeVisible();
  data.state.status = "complete";
  await page.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Votre entreprise est créée" })).toBeVisible();
});
