import * as webauthn from "@simplewebauthn/server";
import AxeBuilder from "@axe-core/playwright";
import { authenticate, handle, register, type Added, type WebAuthn } from "../../supabase/functions/passkeys/passkey";
import { test, expect, type BrowserContext, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";

/**
 * Clés d'accès (V810). Le navigateur crée et utilise de vraies clés (authentificateur virtuel de Chromium) et la fonction simulée vérifie
 * leurs signatures avec le code de la fonction « passkeys ».
 */
const lib = webauthn as WebAuthn;
const encode = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const user = { id: E2E_USER_ID, aud: "authenticated", role: "authenticated", email: "e2e@example.test", app_metadata: {}, user_metadata: {}, factors: [], created_at: "2026-01-01T00:00:00Z" };
  return { access_token: `${encode({ alg: "none" })}.${encode({ sub: E2E_USER_ID, aud: "authenticated", role: "authenticated", exp, email: user.email, session_id: "00000000-0000-4000-8000-000000000088" })}.e2e`, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "r", user };
}
type Row = Added & { id: string; name: string; created_at: string; last_used_at: string | null };

/** Base et fonction du nuage, en mémoire. */
async function server(context: BrowserContext, state: { keys: Row[]; stale?: boolean; error?: [number, string] }) {
  const site = new URL(process.env.E2E_BASE_URL!);
  const actions: string[] = [];
  let challenge = "";
  await context.route("**/functions/v1/passkeys", async route => {
    const b = route.request().postDataJSON();
    actions.push(b.action);
    const refuse = (status: number, code: string) => route.fulfill({ status, json: { error_code: code, msg: "refus" } });
    if (b.action === "start" || b.action === "add") challenge = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    if (b.action === "start") return route.fulfill({ json: { state: "s", options: { challenge, rpId: site.hostname, timeout: 60_000, userVerification: "required", allowCredentials: [] } } });
    if (b.action === "add") {
      if (state.stale) return refuse(403, "passkey_stale");
      return route.fulfill({ json: { state: "s", options: { challenge, rp: { id: site.hostname, name: "QERP" }, user: { id: handle(E2E_USER_ID), name: "e2e@example.test", displayName: "e2e@example.test" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], timeout: 60_000, attestation: "none",
        authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" }, excludeCredentials: state.keys.map(k => ({ type: "public-key", id: k.credentialId })) } } });
    }
    if (b.action === "added") {
      const k = await register(lib, site, challenge, b.credential);
      if (!k) return refuse(400, "passkey_refused");
      state.keys.push({ ...k, id: `k-${state.keys.length + 1}`, name: b.name ?? "Clé d'accès", created_at: new Date().toISOString(), last_used_at: null });
      return route.fulfill({ json: { added: true } });
    }
    if (b.action === "finish") {
      if (state.error) return refuse(...state.error);
      const k = state.keys.find(x => x.credentialId === b.credential.id);
      if (!k) return refuse(400, "passkey_unknown");
      const used = await authenticate(lib, site, challenge, b.credential, { ...k, userId: E2E_USER_ID });
      if (!used) return refuse(400, "passkey_refused");
      k.signCount = used.signCount;
      return route.fulfill({ json: { user_id: E2E_USER_ID, session: session() } });
    }
    return refuse(404, "validation_failed");
  });
  await context.route("**/rest/v1/rpc/passkey_status*", route => route.fulfill({ json: { refusal: state.stale ? "stale" : null, passkeys: state.keys.map(({ id, name, synced, created_at, last_used_at }) => ({ id, name, synced, created_at, last_used_at })) } }));
  await context.route("**/rest/v1/rpc/passkey_rename*", route => { const b = route.request().postDataJSON(); state.keys.find(k => k.id === b._passkey_id)!.name = b._name; return route.fulfill({ json: null }); });
  await context.route("**/rest/v1/rpc/passkey_remove*", route => { const b = route.request().postDataJSON(); state.keys = state.keys.filter(k => k.id !== b._passkey_id); return route.fulfill({ json: null }); });
  await context.route("**/auth/v1/user*", route => route.fulfill({ json: session().user }));
  return actions;
}
/** Appareil avec lecteur d'empreinte ; `verified` faux : la personne n'est pas reconnue. */
async function device(page: Page, verified = true) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: verified, automaticPresenceSimulation: true } });
  return (value: boolean) => cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: value });
}
async function readable(page: Page, scope = "main") {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  // Une fenêtre encore en fondu est à moitié transparente : son contraste ne se mesure qu'une fois ouverte.
  await page.evaluate(() => Promise.all(document.getAnimations().filter(x => x.effect?.getTiming().iterations !== Infinity).map(x => x.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page }).include(scope).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(" ")}`)).toEqual([]);
}
const status = { enabled: true, enrolled: false, required: false, blocked: false, fresh: false, factor_id: null as string | null, codes_left: 0, refusal: null, idle_minutes: 30, sso: null, passkeys: 1 };
const enter = (page: Page) => page.getByRole("button", { name: "Utiliser une clé d’accès" });

test("ajouter une clé au téléphone, la renommer, entrer avec elle sans mot de passe, puis la retirer", async ({ page, context }) => {
  const state = { keys: [] as Row[] };
  const actions = await server(context, state);
  const recognized = await device(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/account/password");
  await page.getByRole("button", { name: "Ajouter une clé d’accès" }).click();
  const list = page.getByRole("list", { name: "Clés d’accès" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("jamais utilisée");
  await readable(page);
  await list.getByRole("button", { name: /^Renommer/ }).click();
  await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("textbox").fill("Mon téléphone");
  await page.keyboard.press("Enter");
  await expect(list).toContainText("Mon téléphone");
  // Le même appareil ne s'ajoute pas deux fois.
  await page.getByRole("button", { name: "Ajouter une clé d’accès" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Cet appareil a déjà une clé d’accès" })).toBeVisible();

  await page.evaluate(() => localStorage.clear());
  await page.goto("/login");
  await recognized(false);
  await enter(page).click();
  await expect(page.getByRole("alert")).toContainText("Aucune clé d’accès n’a été utilisée");
  await readable(page);
  await recognized(true);
  await enter(page).click();
  await expect(page).not.toHaveURL(/login/);
  expect(actions.slice(-2)).toEqual(["start", "finish"]);

  await page.goto("/account/password");
  await page.getByRole("button", { name: "Retirer Mon téléphone" }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button").last().click();
  await expect(list).toHaveCount(0);
});

test("session ouverte depuis longtemps : le mot de passe est demandé avant d'ajouter une clé", async ({ page, context }) => {
  const state = { keys: [] as Row[], stale: true };
  const actions = await server(context, state);
  await context.route("**/rest/v1/rpc/mfa_status*", route => route.fulfill({ json: { ...status, passkeys: 0 } }));
  await context.route("**/auth/v1/token*", route => { state.stale = false; return route.fulfill({ json: session() }); });
  await device(page);
  await page.goto("/account/password");
  await page.getByRole("button", { name: "Ajouter une clé d’accès" }).click();
  await expect(page.getByText("confirmez d’abord votre identité")).toBeVisible();
  expect(actions).toEqual(["add"]);
  await page.getByLabel("Mot de passe", { exact: true }).fill("Motdepasse-tres-long");
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByText("Identité confirmée")).toBeVisible();
  await page.getByRole("button", { name: "Ajouter une clé d’accès" }).click();
  await expect(page.getByRole("list", { name: "Clés d’accès" }).getByRole("listitem")).toHaveCount(1);
});

test("écran verrouillé, puis code demandé : la clé remplace le mot de passe et le code, la saisie en cours reste", async ({ page, context }) => {
  const state = { keys: [] as Row[] };
  await server(context, state);
  let blocked = false;
  await context.route("**/rest/v1/rpc/mfa_status*", route => route.fulfill({ json: { ...status, enrolled: true, factor_id: "f-1", blocked } }));
  await context.route("**/functions/v1/passkeys", route => { if (route.request().postDataJSON().action === "finish") blocked = false; return route.fallback(); });
  await device(page);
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
  await page.goto("/account/password");
  await page.getByRole("button", { name: "Ajouter une clé d’accès" }).click();
  await expect(page.getByRole("list", { name: "Clés d’accès" }).getByRole("listitem")).toHaveCount(1);
  await page.locator("#password-current").fill("saisie en cours");
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem("qerp-activity")!); localStorage.setItem("qerp-activity", JSON.stringify({ ...v, at: Date.now() - 31 * 60_000 })); });
  const lock = page.getByRole("alertdialog", { name: "Écran verrouillé" });
  await expect(lock).toBeVisible();
  await readable(page, "[role=alertdialog]");
  await enter(page).click();
  await expect(lock).toHaveCount(0);
  await expect(page.locator("#password-current")).toHaveValue("saisie en cours");

  blocked = true;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Entrez votre code" })).toBeVisible();
  await readable(page);
  await enter(page).click();
  await expect(page.getByRole("heading", { name: "Appareils connectés" })).toBeVisible();
});

test("refus du serveur : chacun dit quoi faire, et la session ne change pas", async ({ page, context }) => {
  const state: { keys: Row[]; error?: [number, string] } = { keys: [] };
  const actions = await server(context, state);
  await device(page);
  await page.goto("/account/password");
  await page.getByRole("button", { name: "Ajouter une clé d’accès" }).click();
  await expect(page.getByRole("list", { name: "Clés d’accès" }).getByRole("listitem")).toHaveCount(1);
  await page.evaluate(() => localStorage.clear());
  await page.goto("/login");
  for (const [error, words] of [[[403, "passkey_disabled"], "n’autorise pas les clés"], [[403, "passkey_company"], "compte de votre entreprise"], [[400, "passkey_unknown"], "n’est plus enregistrée"], [[403, "user_banned"], "désactivé"]] as [[number, string], string][]) {
    state.error = error;
    await enter(page).click();
    await expect(page.getByRole("alert")).toContainText(words);
  }
  expect(actions.slice(-2)).toEqual(["start", "finish"]);
  await expect(page).toHaveURL(/login/);
});

test("la société ferme les clés d'accès depuis les réglages, avec une confirmation", async ({ page, context }) => {
  const sent: unknown[] = [];
  let on = true;
  await context.route("**/rest/v1/rpc/my_access*", route => route.fulfill({ json: { roles: ["admin"], permissions: ["security.settings", "security.manage_members"] } }));
  await context.route("**/rest/v1/rpc/security_settings*", route => route.fulfill({ json: { enabled: true, mfa_policy: "privileged", idle_minutes: 30, alerts_enabled: true, passkeys_enabled: on,
    members: [{ user_id: "u-2", full_name: "Awa Exemple", enrolled: false, required: false, passkeys: 2, suspended_at: null, suspended_reason: null, devices: 1, last_at: null }] } }));
  await context.route("**/rest/v1/rpc/set_passkey_policy*", route => { const b = route.request().postDataJSON(); sent.push(b); on = b._enabled; return route.fulfill({ json: null }); });
  await page.goto("/settings?tab=security");
  await expect(page.getByRole("row", { name: /Awa Exemple/ })).toContainText("2 clés d’accès");
  const choice = page.getByRole("switch", { name: "Autoriser les clés d’accès" });
  await expect(choice).toBeChecked();
  await choice.click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button").last().click();
  await expect(choice).not.toBeChecked();
  expect(sent).toEqual([{ _enabled: false }]);
});
