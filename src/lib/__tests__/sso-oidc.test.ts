import { describe, expect, it } from "vitest";
import {
  allowedIssuers, authorizationUrl, checkClaims, checkIssuer, issuerOf, readDemand, readPerson, Refused, seal, sealingKey, sha256, unseal, type Config,
} from "../../../supabase/functions/sso/oidc";

const TID = "72f988bf-86f1-41af-91ab-2d7cd011db47";
const now = Math.floor(Date.now() / 1000);
const config = (c: Partial<Config> = {}): Config => ({
  connection_id: "c-1", tenant_id: "t-1", label: "Compte", enabled: true, provider: "other", issuer: "https://idp.example", client_id: "qerp", client_secret: "secret",
  hosted_domain: null, login_code: "ABCDE12345", auto_create: false, version: "v1", ...c,
});
const claims = (c: Record<string, unknown> = {}) => ({ iss: "https://idp.example", aud: "qerp", exp: now + 300, iat: now, nonce: "n", sub: "42", ...c });
const reason = (work: () => unknown) => { try { work(); return null; } catch (e) { return (e as Refused).reason; } };

describe("jeton d'identité (nuage, même règles que l'API)", () => {
  it("refuse un autre émetteur, destinataire, nonce, une date fausse ou une personne sans identifiant", () => {
    expect(checkClaims(config(), claims(), "n")).toEqual({ externalId: "42", email: null, name: null, creatable: false });
    for (const c of [{ iss: "https://autre.example" }, { aud: "autre" }, { aud: ["qerp", "autre"] }, { aud: "qerp", azp: "autre" }, { nonce: "x" }, { nonce: undefined }, { exp: now - 120 }, { iat: now - 900 }, { iat: now + 900 }, { sub: " " }, { sub: undefined }])
      expect(reason(() => checkClaims(config(), claims(c), "n")), JSON.stringify(c)).toBe("refused");
    expect(reason(() => checkClaims(config(), claims({ nonce: "" }), ""))).toBe("refused");
  });
  it("Microsoft : annuaire de l'entreprise seulement, identifiant permanent, invité sans création de compte", () => {
    const c = config({ provider: "microsoft", issuer: issuerOf("microsoft", TID, null)! });
    const ms = (x = {}) => claims({ iss: c.issuer, tid: TID, oid: "o-1", preferred_username: "awa@exemple.com", email: "autre@ailleurs.com", ...x });
    expect(checkClaims(c, ms(), "n")).toMatchObject({ externalId: "o-1", email: "awa@exemple.com", creatable: true });
    expect(checkClaims(c, ms({ idp: "https://sts.windows.net/00000000-0000-0000-0000-000000000000/" }), "n").creatable).toBe(false);
    expect(checkClaims(c, ms({ acct: 1 }), "n").creatable).toBe(false);
    expect(reason(() => checkClaims(c, ms({ tid: "00000000-0000-0000-0000-000000000000" }), "n"))).toBe("refused");
    expect(reason(() => checkClaims(c, ms({ oid: undefined }), "n"))).toBe("refused");
  });
  it("Google : domaine de l'entreprise exigé", () => {
    const c = config({ provider: "google", issuer: issuerOf("google", null, null)!, hosted_domain: "exemple.com" });
    const g = (x = {}) => claims({ iss: "accounts.google.com", email: "awa@exemple.com", email_verified: true, hd: "exemple.com", ...x });
    expect(checkClaims(c, g(), "n")).toMatchObject({ externalId: "42", creatable: true });
    expect(checkClaims(c, g({ email_verified: false }), "n").creatable).toBe(false);
    for (const hd of [undefined, "ailleurs.com"]) expect(reason(() => checkClaims(c, g({ hd }), "n"))).toBe("domain");
  });
});

describe("réglages", () => {
  it("n'accepte que l'annuaire d'une entreprise et une adresse https", () => {
    expect(issuerOf("microsoft", TID.toUpperCase(), null)).toBe(`https://login.microsoftonline.com/${TID}/v2.0`);
    for (const d of ["common", "organizations", "", "9188040d-6c67-4c5b-b112-36a304b66dad", `${TID}/../x`]) expect(issuerOf("microsoft", d, null)).toBeNull();
    for (const a of ["http://idp.example", "https://moi@idp.example", "https://idp.example?x=1", ""]) expect(issuerOf("other", null, a)).toBeNull();
    expect(issuerOf("autre", null, "https://idp.example")).toBeNull();
  });
  it("un fournisseur de l'exploitant ne vaut que pour la société nommée", () => {
    const setting = "t-1=https://a.example, t-2=https://b.example,https://c.example";
    expect(allowedIssuers(setting, "t-1")).toEqual(["https://a.example"]);
    expect(allowedIssuers("", "t-1")).toEqual([]);
  });
});

describe("dialogue", () => {
  const provider = (token: [number, unknown], methods = ["client_secret_basic"], issuer = "https://idp.example", iss = false) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const get = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return url.endsWith("/.well-known/openid-configuration")
        ? new Response(JSON.stringify({ issuer, authorization_endpoint: `${issuer}/a`, token_endpoint: `${issuer}/t`, jwks_uri: `${issuer}/k`, token_endpoint_auth_methods_supported: methods, authorization_response_iss_parameter_supported: iss }))
        : new Response(JSON.stringify(token[1]), { status: token[0] });
    };
    return { calls, get };
  };
  it("envoie PKCE, l'état et le domaine, sans jamais suivre une redirection", async () => {
    const p = provider([200, {}], undefined, "https://google.test");
    const url = new URL(await authorizationUrl(config({ provider: "google", issuer: "https://google.test", hosted_domain: "exemple.com" }), "https://erp.test/sso", "etat", "n", "defi", true, p.get));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ code_challenge: "defi", code_challenge_method: "S256", state: "etat", nonce: "n", hd: "exemple.com", prompt: "select_account", redirect_uri: "https://erp.test/sso" });
    expect(p.calls.every(c => c.init.redirect === "manual")).toBe(true);
  });
  it("exige l'émetteur de la réponse quand le fournisseur l'annonce, et le compare toujours", async () => {
    const strict = config({ issuer: "https://strict.test" }), plain = config({ issuer: "https://simple.test" });
    const a = provider([200, {}], undefined, strict.issuer, true).get, b = provider([200, {}], undefined, plain.issuer).get;
    await expect(checkIssuer(strict, undefined, a)).rejects.toMatchObject({ reason: "refused" });
    await checkIssuer(strict, strict.issuer, a);
    await checkIssuer(plain, undefined, b);
    await expect(checkIssuer(plain, "https://autre.test", b)).rejects.toMatchObject({ reason: "refused" });
  });
  it("échange le code et distingue secret expiré, refus, panne et signature fausse", async () => {
    const run = (token: [number, unknown], issuer: string, verify = async () => claims({ iss: issuer }) as Record<string, unknown>) =>
      readPerson(config({ issuer }), "https://erp.test/sso", "code", "preuve", "n", verify, provider(token, undefined, issuer).get);
    expect((await run([200, { id_token: "j" }], "https://p1.test")).externalId).toBe("42");
    for (const [answer, expected] of [[[401, { error: "invalid_client" }], "secret"], [[400, { error: "invalid_grant" }], "refused"], [[502, {}], "unavailable"], [[200, {}], "refused"]] as const)
      await expect(run(answer as unknown as [number, unknown], "https://p1.test")).rejects.toMatchObject({ reason: expected });
    await expect(run([200, { id_token: "j" }], "https://p1.test", async () => { throw new Error("clé"); })).rejects.toMatchObject({ reason: "refused" });
    await expect(readPerson(config({ issuer: "https://p2.test" }), "r", "c", "v", "n", async () => ({}), provider([200, {}], undefined, "https://menteur.test").get)).rejects.toMatchObject({ reason: "unavailable" });
  });
});

describe("chiffrement", () => {
  it("lie un secret à sa connexion et une demande à son onglet et à son heure", async () => {
    const key = (await sealingKey(btoa("k".repeat(32))))!;
    expect(await sealingKey("court")).toBeNull();
    const sealed = await seal(key, "c-1", "é secret");
    expect(await unseal(key, "c-1", sealed)).toBe("é secret");
    expect(await unseal(key, "c-2", sealed)).toBeNull();
    const demand = { c: "c-1", v: "v1", p: "login" as const, n: "n", h: await sha256("preuve"), e: now + 600 };
    const state = await seal(key, "state", JSON.stringify(demand));
    expect(await readDemand(key, state, "preuve")).toEqual(demand);
    expect(await readDemand(key, state, "autre")).toBeNull();
    expect(await readDemand(key, state, "preuve", Date.now() + 700_000)).toBeNull();
    expect(await readDemand(key, sealed, "preuve")).toBeNull();
  });
});
