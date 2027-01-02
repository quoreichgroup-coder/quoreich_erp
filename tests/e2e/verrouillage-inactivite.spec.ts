import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "./fixtures/test";

/** Inactivité et accès refusé (V702), serveur simulé : la saisie survit au verrouillage ; écrans accessibles au téléphone. */
const status = { enabled: true, enrolled: false, required: false, blocked: false, fresh: false, factor_id: null, codes_left: 0, refusal: null as string | null, idle_minutes: 30 };

async function serve(page: Page, state: Partial<typeof status> = {}) {
  await page.route("**/rest/v1/rpc/mfa_status*", route => route.fulfill({ json: { ...status, ...state } }));
  await page.route("**/rest/v1/rpc/account_sessions*", route => route.fulfill({ json: [
    { id: "00000000-0000-4000-8000-000000000001", created_at: "2026-12-31T08:00:00Z", last_at: "2026-12-31T09:00:00Z", ip: "192.0.2.1", user_agent: "Mozilla/5.0 (Windows NT 10.0) Firefox/140.0", current: true },
    { id: "00000000-0000-4000-8000-000000000002", created_at: "2026-12-30T08:00:00Z", last_at: "2026-12-30T09:00:00Z", ip: "192.0.2.2", user_agent: "Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile Safari/537.36", current: false }] }));
}

async function readable(page: Page, scope: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  // Une fenêtre encore en fondu est à moitié transparente : son contraste ne se mesure qu'une fois ouverte.
  await page.evaluate(() => Promise.all(document.getAnimations().filter(x => x.effect?.getTiming().iterations !== Infinity).map(x => x.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page }).include(scope).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(" ")}`)).toEqual([]);
}

/** Recule l'heure de la dernière activité, comme si la personne était partie. */
const away = (page: Page, seconds: number) => page.evaluate(s => {
  const value = JSON.parse(localStorage.getItem("qerp-activity")!);
  localStorage.setItem("qerp-activity", JSON.stringify({ ...value, at: Date.now() - s * 1000 }));
}, seconds);

/** La session factice des tests n'a pas de numéro de session : on en donne un au jeton. */
async function numbered(page: Page) {
  await page.addInitScript(() => {
    const key = Object.keys(localStorage).find(k => k.endsWith("-auth-token"));
    if (!key) return;
    const s = JSON.parse(localStorage.getItem(key)!);
    const [head, body, sign] = s.access_token.split(".");
    const claims = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
    if (claims.session_id) return;
    s.access_token = [head, btoa(JSON.stringify({ ...claims, session_id: "00000000-0000-4000-8000-000000000001" })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"), sign].join(".");
    localStorage.setItem(key, JSON.stringify(s));
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`avertit, verrouille et garde la saisie, à 320 px, thème ${colorScheme}`, async ({ page }) => {
    await numbered(page);
    await serve(page);
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/account/password");
    await expect(page.getByRole("heading", { name: "Appareils connectés" })).toBeVisible();
    await readable(page, "main");
    await page.locator("#password-current").fill("saisie en cours");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("qerp-activity"))).not.toBeNull();
    await away(page, 29 * 60 + 10);
    await expect(page.getByRole("alertdialog", { name: "Êtes-vous toujours là ?" })).toBeVisible();
    await readable(page, "[role=alertdialog]");
    await page.getByRole("button", { name: "Rester connecté" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await away(page, 31 * 60);
    const lock = page.getByRole("alertdialog", { name: "Écran verrouillé" });
    await expect(lock.getByLabel("Mot de passe")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(lock).toBeVisible();
    await readable(page, "[role=alertdialog]");
    expect(await page.locator("#password-current").inputValue()).toBe("saisie en cours");
  });
}

test("un membre désactivé lit pourquoi, et rien d'autre", async ({ page }) => {
  await serve(page, { blocked: true, refusal: "suspended" });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Votre accès est désactivé" })).toBeVisible();
  await readable(page, "main");
});
