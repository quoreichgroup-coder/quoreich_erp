import AxeBuilder from "@axe-core/playwright";
import { test, expect, type BrowserContext, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";

/** Connexion avec le compte Microsoft, Google… de l'entreprise (V780), fournisseur et fonction « sso » simulés. */
const encode = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const SID = "00000000-0000-4000-8000-000000000077";
function session(id = E2E_USER_ID) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const user = { id, aud: "authenticated", role: "authenticated", email: "e2e@example.test", app_metadata: {}, user_metadata: {}, factors: [], created_at: "2026-01-01T00:00:00Z" };
  return { access_token: `${encode({ alg: "none" })}.${encode({ sub: id, aud: "authenticated", role: "authenticated", exp, email: user.email, session_id: SID })}.e2e`, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "r", user };
}

/** Actions reçues par la fonction du nuage, dans l'ordre. */
async function provider(context: BrowserContext, answer: { person?: string; error?: [number, string] } = {}) {
  const received: Record<string, unknown>[] = [];
  // Même en-tête que le serveur web conseillé (infra/web/nginx.conf) : il sépare la page du fournisseur, sans perdre la preuve gardée dans l'onglet.
  await context.route(u => u.origin === process.env.E2E_BASE_URL && /^\/(login|sso|sso\/c-1|account\/password)?$/.test(u.pathname), async route => {
    const r = await route.fetch();
    return route.fulfill({ response: r, headers: { ...r.headers(), "cross-origin-opener-policy": "same-origin" } });
  });
  await context.route("https://fournisseur.test/**", route => route.fulfill({ contentType: "text/html", headers: { "cross-origin-opener-policy": "same-origin" }, body: `<script>location.href = ${JSON.stringify(`${process.env.E2E_BASE_URL}/sso/c-1?code=code-du-fournisseur&state=etat`)}</script>` }));
  await context.route("**/functions/v1/sso", route => {
    const b = route.request().postDataJSON();
    received.push(b);
    if (b.action === "start") {
      if (b.code.replace("-", "") !== "ABCDE12345") return route.fulfill({ status: 404, json: { error_code: "sso_unknown", msg: "inconnu" } });
      return route.fulfill({ json: { url: "https://fournisseur.test/autoriser?state=etat", connection: { id: "c-1", code: "ABCDE12345", label: "Microsoft", provider: "microsoft" } } });
    }
    if (b.action === "finish") return answer.error ? route.fulfill({ status: answer.error[0], json: { error_code: answer.error[1], msg: "refus" } })
      : route.fulfill({ json: { purpose: "login", user_id: answer.person ?? E2E_USER_ID, token_hash: "jeton", proof: "preuve" } });
    return route.fulfill({ json: { confirmed: true } });
  });
  await context.route("**/auth/v1/verify*", route => route.fulfill({ json: session() }));
  await context.route("**/auth/v1/user*", route => route.fulfill({ json: session().user }));
  return received;
}
async function readable(page: Page, scope = "main") {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  const { violations } = await new AxeBuilder({ page }).include(scope).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(" ")}`)).toEqual([]);
}

test.describe("sans session", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("le lien de l'administrateur remplit le code ; la page demandée s'ouvre et l'entreprise est retenue, au téléphone", async ({ page, context }) => {
    const received = await provider(context);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/login?entreprise=ABCDE-12345");
    await expect(page.getByLabel("Code de connexion")).toHaveValue("ABCDE-12345");
    await readable(page);
    await page.getByRole("button", { name: "Se connecter avec le compte de mon entreprise" }).click();
    await expect.poll(() => received.map(b => b.action)).toEqual(["start", "finish", "confirm"]);
    await expect(page).not.toHaveURL(/login|sso|code=/);
    // La preuve envoyée à la fin est celle dont l'empreinte est partie au début.
    const print = await page.evaluate(async v => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), String(received[1].verifier));
    expect(print).toBe(received[0].challenge);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("qerp-sso-company")!).label)).toBe("Microsoft");
    expect(await page.evaluate(() => sessionStorage.getItem("qerp-sso"))).toBeNull();
  });

  test("code inconnu, compte pas encore rattaché, retour fabriqué : chacun dit quoi faire", async ({ page, context }) => {
    await provider(context, { error: [403, "sso_not_linked"] });
    await page.goto("/login");
    await page.getByRole("button", { name: "Se connecter avec le compte de mon entreprise" }).click();
    await page.getByLabel("Code de connexion").fill("FAUX");
    await page.getByRole("button", { name: "Se connecter avec le compte de mon entreprise" }).click();
    await expect(page.getByRole("alert")).toContainText("Ce code ne correspond à aucune connexion active");
    await page.getByLabel("Code de connexion").fill("abcde-12345".toUpperCase());
    await page.getByRole("button", { name: "Se connecter avec le compte de mon entreprise" }).click();
    await expect(page.getByRole("heading", { name: "Connexion impossible" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("rattachez-le depuis « Sécurité du compte »");
    await readable(page);
    await page.goto("/sso/c-1?code=vole&state=etat");
    await expect(page.getByRole("alert")).toContainText("Cette demande a expiré ou a déjà servi");
    await expect(page).toHaveURL(/\/sso$/);
    await page.getByRole("link", { name: "Retour à la connexion" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

/** La session factice n'a pas de numéro : on en donne un au jeton. */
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

const status = { enabled: true, enrolled: false, required: false, blocked: false, fresh: false, factor_id: null, codes_left: 0, refusal: null as string | null, idle_minutes: 30,
  sso: { code: "ABCDE12345", label: "Microsoft", provider: "microsoft", required: true } };

test("écran verrouillé : la petite fenêtre du fournisseur rouvre la page avec la saisie en cours", async ({ page, context }) => {
  await provider(context);
  await context.route("**/rest/v1/rpc/mfa_status*", route => route.fulfill({ json: status }));
  await numbered(page);
  await page.goto("/account/password");
  await page.locator("#password-current").fill("saisie en cours");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("qerp-activity"))).not.toBeNull();
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem("qerp-activity")!); localStorage.setItem("qerp-activity", JSON.stringify({ ...v, at: Date.now() - 31 * 60_000 })); });
  const lock = page.getByRole("alertdialog", { name: "Écran verrouillé" });
  await expect(lock).toBeVisible();
  await expect(lock.getByLabel("Mot de passe")).toHaveCount(0);
  await readable(page, "[role=alertdialog]");
  const popup = page.waitForEvent("popup");
  await lock.getByRole("button", { name: "Se connecter avec Microsoft" }).click();
  await popup;
  await expect(lock).toHaveCount(0);
  await expect(page.locator("#password-current")).toHaveValue("saisie en cours");
});

test("lien fabriqué vers la petite fenêtre : rien ne démarre tout seul", async ({ page, context }) => {
  const received = await provider(context);
  await context.route("**/rest/v1/rpc/mfa_status*", route => route.fulfill({ json: { ...status, sso: null } }));
  await page.goto("/sso?reprise=ABCDE12345");
  await expect(page.getByRole("heading", { name: "Connexion impossible" })).toBeVisible();
  expect(received).toEqual([]);
});

test("délai du fournisseur passé pendant la saisie : la page se verrouille au lieu de se vider", async ({ page, context }) => {
  await provider(context);
  let expired = false;
  await context.route("**/rest/v1/rpc/mfa_status*", route => route.fulfill({ json: status }));
  await context.route("**/rest/v1/rpc/session_touch*", route => route.fulfill({ json: expired ? "sso_expired" : null }));
  await numbered(page);
  await page.clock.install();
  await page.goto("/account/password");
  await page.locator("#password-current").fill("saisie en cours");
  expired = true;
  await page.clock.runFor(61_000);
  await page.keyboard.press("Shift");
  await page.clock.runFor(2_000);
  await expect(page.getByRole("alertdialog", { name: "Écran verrouillé" })).toBeVisible();
  await expect(page.locator("#password-current")).toHaveValue("saisie en cours");
});

test("délai passé ou mot de passe refusé : l'écran dit pourquoi et propose le compte de l'entreprise", async ({ page, context }) => {
  const state = { ...status, blocked: true, refusal: "sso_expired" as string | null };
  const received = await provider(context);
  await context.route("**/rest/v1/rpc/mfa_status*", route => route.fulfill({ json: received.some(b => b.action === "confirm") ? status : state }));
  await page.goto("/account/password");
  await expect(page.getByRole("heading", { name: "Confirmez votre compte d’entreprise" })).toBeVisible();
  await readable(page);
  await page.getByRole("button", { name: "Se connecter avec Microsoft" }).click();
  await expect(page.getByRole("heading", { name: "Appareils connectés" })).toBeVisible();
});

test("réglage par l'administrateur : secret jamais relu, adresse de retour et code à remettre affichés, lisible au téléphone", async ({ page, context }) => {
  const saved: Record<string, unknown>[] = [];
  const connection = { id: "c-1", kind: "oidc", label: "Microsoft", enabled: false, members: 0, tested: false, ldap: null, sso: null as object | null };
  await context.route("**/functions/v1/sso", route => {
    const b = route.request().postDataJSON();
    if (b.action === "setup") return route.fulfill({ json: { available: true, redirect_uri: "https://erp.exemple.com/sso/", issuers: [] } });
    if (b.action === "save") {
      saved.push(b);
      Object.assign(connection, { tested: true, enabled: true, sso: { provider: "microsoft", issuer: `https://login.microsoftonline.com/${b.directory}/v2.0`, client_id: b.client_id, hosted_domain: null, login_code: "ABCDE12345", session_hours: 12, required_for_members: true, auto_create: false, default_role_id: null } });
    }
    return route.fulfill({ json: { saved: true } });
  });
  await context.route("**/rest/v1/rpc/enterprise_connections*", route => route.fulfill({ json: [connection] }));
  await context.route("**/rest/v1/rpc/my_access*", route => route.fulfill({ json: { roles: ["admin"], permissions: ["security.enterprise_login"] } }));
  await context.route("**/rest/v1/rpc/security_settings*", route => route.fulfill({ json: { enabled: true, mfa_policy: "privileged", idle_minutes: 30, alerts_enabled: true, members: [] } }));
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/settings?tab=security");
  const card = page.getByRole("region", { name: "Microsoft" });
  await card.getByRole("button", { name: "Réglages" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("https://erp.exemple.com/sso/c-1")).toBeVisible();
  await dialog.getByLabel("Identifiant de l’annuaire (locataire)").fill("72f988bf-86f1-41af-91ab-2d7cd011db47");
  await dialog.getByLabel("Identifiant de l’application (client)").fill("app-1");
  await dialog.getByLabel("Secret de l’application").fill("tres-secret");
  await readable(page, "[role=dialog]");
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toHaveCount(0);
  expect(saved[0]).toMatchObject({ connection: "c-1", provider: "microsoft", directory: "72f988bf-86f1-41af-91ab-2d7cd011db47", client_id: "app-1", client_secret: "tres-secret", session_hours: 12, required_for_members: true });
  await expect(card.getByText("ABCDE-12345")).toBeVisible();
  await expect(card.getByRole("button", { name: "Copier le lien de connexion" })).toBeVisible();
});

test("SAML : adresses à déclarer, métadonnées chargées depuis un fichier, certificat bientôt expiré signalé, lisible au téléphone", async ({ page, context }) => {
  const saved: Record<string, unknown>[] = [];
  const connection = { id: "c-2", kind: "saml", label: "Portail", enabled: false, members: 0, tested: false, ldap: null, sso: null as object | null };
  await context.route("**/functions/v1/sso", route => {
    const b = route.request().postDataJSON();
    if (b.action === "setup") return route.fulfill({ json: { available: true, redirect_uri: "https://erp.exemple.com/sso/", acs_uri: "https://api.exemple.com/acs/", issuers: [] } });
    saved.push(b);
    Object.assign(connection, { tested: true, sso: { provider: "saml", issuer: "http://idp.exemple.com/trust", client_id: null, hosted_domain: null, login_code: "ABCDE12345", session_hours: 12, required_for_members: true, auto_create: false, default_role_id: null, id_attribute: b.id_attribute, certificates_until: new Date(Date.now() + 10 * 86_400_000).toISOString() } });
    return route.fulfill({ json: { saved: true } });
  });
  await context.route("**/rest/v1/rpc/enterprise_connections*", route => route.fulfill({ json: [connection] }));
  await context.route("**/rest/v1/rpc/my_access*", route => route.fulfill({ json: { roles: ["admin"], permissions: ["security.enterprise_login"] } }));
  await context.route("**/rest/v1/rpc/security_settings*", route => route.fulfill({ json: { enabled: true, mfa_policy: "privileged", idle_minutes: 30, alerts_enabled: true, members: [] } }));
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/settings?tab=security");
  await expect(page.getByRole("button", { name: "Ajouter une connexion SAML" })).toBeVisible();
  const card = page.getByRole("region", { name: "Portail" });
  await card.getByRole("button", { name: "Réglages" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("https://erp.exemple.com/sso/c-2")).toBeVisible();
  await expect(dialog.getByText("https://api.exemple.com/acs/c-2")).toBeVisible();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Télécharger ces informations (XML)" }).click();
  expect((await download).suggestedFilename()).toBe("qerp-saml.xml");
  await dialog.getByLabel("Ou choisissez le fichier").setInputFiles({ name: "idp.xml", mimeType: "text/xml", buffer: Buffer.from("<md:EntityDescriptor/>") });
  await expect(dialog.getByLabel("Métadonnées du fournisseur (XML)")).toHaveValue("<md:EntityDescriptor/>");
  await dialog.getByLabel("Identifiant des personnes").click();
  await page.getByRole("option", { name: "Un autre attribut" }).click();
  await dialog.getByLabel("Nom exact de l’attribut").fill("uid");
  await readable(page, "[role=dialog]");
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toHaveCount(0);
  expect(saved[0]).toMatchObject({ action: "save", connection: "c-2", provider: "saml", metadata: "<md:EntityDescriptor/>", id_attribute: "uid", session_hours: 12 });
  await expect(card.getByText(/Le certificat du fournisseur expire le/)).toBeVisible();
  await readable(page);
  await card.getByRole("button", { name: "Réglages" }).click();
  await expect(dialog.getByText(/Fournisseur enregistré : http:\/\/idp\.exemple\.com\/trust/)).toBeVisible();
  await expect(dialog.getByLabel("Nouvelles métadonnées du fournisseur (XML)")).toHaveValue("");
});
