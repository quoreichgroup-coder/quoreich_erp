import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "./fixtures/test";

/** Double authentification (V701), serveur simulé : aucune donnée de la société n’est lue avant le code (la langue d’affichage l’est) ; écrans accessibles. */
interface Status { enabled: boolean; enrolled: boolean; required: boolean; blocked: boolean; fresh?: boolean; factor_id: string | null; codes_left: number }

async function serve(page: Page, state: Status) {
  const business: string[] = [];
  page.on("request", r => { if (/\/rest\/v1\/(?!profiles|rpc\/mfa_status|rpc\/my_language_context|languages|supported_locales)/.test(r.url()) && r.method() !== "OPTIONS") business.push(new URL(r.url()).pathname); });
  await page.route("**/rest/v1/rpc/mfa_status*", route => route.fulfill({ json: state }));
  await page.route("**/rest/v1/rpc/mfa_use_recovery_code*", route => {
    const ok = route.request().postDataJSON()._code === "AAAA-BBBB-CCCC-DDDD";
    if (ok) state.blocked = false;
    return route.fulfill({ json: ok });
  });
  await page.route("**/rest/v1/rpc/mfa_generate_recovery_codes*", route => route.fulfill({ json: Array.from({ length: 10 }, (_, i) => `AAAA-BBBB-CCCC-DD${22 + i}`) }));
  const session = () => page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.endsWith("-auth-token"))!)!));
  await page.route("**/auth/v1/user*", async route => { const s = await session(); return route.fulfill({ json: { ...s.user, factors: [] } }); });
  await page.route(/\/auth\/v1\/factors$/, route => route.fulfill({ json: { id: "f1", type: "totp", friendly_name: "QERP", totp: { secret: "GEZDGNBVGY3TQOJQ", uri: "otpauth://totp/QERP:e2e?secret=GEZDGNBVGY3TQOJQ&issuer=QERP" } } }));
  await page.route("**/auth/v1/factors/f1/challenge", route => route.fulfill({ json: { id: "c1", type: "totp", expires_at: 4102444800 } }));
  await page.route("**/auth/v1/factors/f1/verify", async route => {
    if (route.request().postDataJSON().code !== "123456") return route.fulfill({ status: 422, json: { code: 422, error_code: "mfa_verification_failed", msg: "Invalid TOTP code entered" } });
    Object.assign(state, { enrolled: true, blocked: false, factor_id: "f1" });
    return route.fulfill({ json: await session() });
  });
  return business;
}

async function readable(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  const { violations } = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(" ")}`)).toEqual([]);
}

test("le code est demandé avant toute lecture métier, au téléphone, puis la page demandée s’ouvre", async ({ page }) => {
  const business = await serve(page, { enabled: true, enrolled: true, required: true, blocked: true, factor_id: "f1", codes_left: 10 });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/account/password");
  await expect(page.getByRole("heading", { name: "Entrez votre code" })).toBeVisible();
  await expect(page.getByLabel("Code à 6 chiffres")).toBeFocused();
  await readable(page);
  await page.getByLabel("Code à 6 chiffres").fill("000 000");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Code incorrect ou déjà utilisé");
  await readable(page);
  expect(business).toEqual([]);
  await page.getByLabel("Code à 6 chiffres").fill("123456");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Sécurité du compte" })).toBeVisible();
});

test("un code de secours ouvre aussi la page", async ({ page }) => {
  await serve(page, { enabled: true, enrolled: true, required: true, blocked: true, factor_id: "f1", codes_left: 10 });
  await page.goto("/account/password");
  await page.getByRole("button", { name: /utiliser un code de secours/ }).click();
  await page.getByLabel("Code de secours").fill("AAAA-0000");
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("alert")).toContainText("a déjà servi");
  await readable(page);
  await page.getByLabel("Code de secours").fill("AAAA-BBBB-CCCC-DDDD");
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("heading", { name: "Sécurité du compte" })).toBeVisible();
});

test("une application exigée s’enregistre avec ses codes de secours, en thème sombre et à 320 px", async ({ page }) => {
  const business = await serve(page, { enabled: true, enrolled: false, required: true, blocked: true, factor_id: null, codes_left: 0 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/account/password");
  await expect(page.getByAltText(/QR code/)).toBeVisible();
  await readable(page);
  await page.getByLabel(/code à 6 chiffres affiché/).fill("123456");
  await page.getByRole("button", { name: "Activer" }).click();
  await expect(page.getByTestId("mfa-recovery-codes").locator("li")).toHaveCount(10);
  await readable(page);
  expect(business.filter(p => !p.endsWith("mfa_generate_recovery_codes"))).toEqual([]);
  await expect(page.getByRole("button", { name: "Continuer" })).toBeDisabled();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("heading", { name: "Sécurité du compte" })).toBeVisible();
});
