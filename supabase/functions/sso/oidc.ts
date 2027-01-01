// Dialogue avec un fournisseur OpenID Connect (V780) — jumeau de OidcProvider (API Java sur site). Sans dépendance, pour être essayé hors de Deno :
// la signature du jeton est vérifiée par `verify`, fourni par index.ts (bibliothèque jose).
export const GOOGLE = "https://accounts.google.com";
export const MICROSOFT = "https://login.microsoftonline.com/";
/** Annuaire des comptes Microsoft personnels : ce n'est l'entreprise de personne. */
const PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const usable = (email: unknown): email is string => typeof email === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());

export type Reason = "unavailable" | "secret" | "refused" | "domain" | "unknown" | "expired" | "not_linked" | "encrypted" | "identifier" | "again";
export class Refused extends Error {
  constructor(readonly reason: Reason, detail: string) { super(detail); }
}
export interface Config {
  connection_id: string; tenant_id: string; label: string; enabled: boolean; provider: "microsoft" | "google" | "other" | "saml"; issuer: string;
  client_id: string; client_secret: string; hosted_domain: string | null; login_code: string; auto_create: boolean; version: string;
  /** SAML (V800) : voir saml.ts. */
  sso_url?: string | null; certificates?: string[] | null; id_attribute?: string | null;
}
/** `creatable` : l'adresse est garantie par le fournisseur, un compte QERP peut être créé avec elle. */
export interface Person { externalId: string; email: string | null; name: string | null; creatable: boolean }
export type Claims = Record<string, unknown>;
/** Signature et algorithme (RS256, PS256, ES256) ; lève une erreur sinon. */
export type Verify = (token: string, jwksUri: string) => Promise<Claims>;
type Get = (url: string, init: RequestInit) => Promise<Response>;

/** Adresse de l'émetteur pour ces réglages, ou `null` s'ils sont invalides. */
export function issuerOf(provider: unknown, directory: unknown, address: unknown): string | null {
  if (provider === "google") return GOOGLE;
  if (provider === "microsoft") {
    const id = typeof directory === "string" ? directory.trim().toLowerCase() : "";
    return UUID.test(id) && id !== PERSONAL ? `${MICROSOFT}${id}/v2.0` : null;
  }
  const url = typeof address === "string" ? address.trim() : "";
  return provider === "other" && /^https:\/\/[^\s?#@]{3,400}$/.test(url) ? url : null;
}

/** Autres fournisseurs autorisés par l'exploitant : `<id de société>=https://…`, séparés par des virgules. */
export const allowedIssuers = (setting: string, company: string) => setting.split(",").map(e => e.trim()).filter(e => e.startsWith(`${company}=`)).map(e => e.slice(company.length + 1).trim());

interface Metadata { authorization: string; token: string; jwks: string; post: boolean; iss: boolean; until: number }
const known = new Map<string, Metadata>();

async function send(get: Get, url: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  let response: Response;
  try { response = await get(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(10_000) }); }
  catch (e) { throw new Refused("unavailable", String(e)); }
  const text = await response.text().catch(() => "");
  try { return { status: response.status, body: JSON.parse(text.slice(0, 1_000_000)) ?? {} }; }
  catch { return { status: response.status, body: {} }; }
}

export async function metadata(issuer: string, get: Get = fetch, now = Date.now()): Promise<Metadata> {
  const cached = known.get(issuer);
  if (cached && cached.until > now) return cached;
  const { status, body } = await send(get, `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`, { headers: { Accept: "application/json" } });
  if (status !== 200 || body.issuer !== issuer) throw new Refused("unavailable", `description du fournisseur : ${status}`);
  const endpoint = (name: string) => {
    const url = body[name];
    if (typeof url !== "string" || !/^https:\/\/[^\s#@]+$/.test(url)) throw new Refused("unavailable", name);
    return url;
  };
  const methods = body.token_endpoint_auth_methods_supported;
  const m = {
    authorization: endpoint("authorization_endpoint"), token: endpoint("token_endpoint"), jwks: endpoint("jwks_uri"),
    post: Array.isArray(methods) && methods.includes("client_secret_post"), iss: body.authorization_response_iss_parameter_supported === true, until: now + 3_600_000,
  };
  known.set(issuer, m);
  return m;
}

export async function authorizationUrl(c: Config, redirect: string, state: string, nonce: string, challenge: string, choose: boolean, get: Get = fetch): Promise<string> {
  const q = new URLSearchParams({
    client_id: c.client_id, response_type: "code", response_mode: "query", redirect_uri: redirect, scope: "openid profile email", state, nonce,
    code_challenge: challenge, code_challenge_method: "S256",
  });
  if (c.hosted_domain) q.set(c.provider === "google" ? "hd" : "domain_hint", c.hosted_domain);
  // Essai et rattachement : la personne voit quel compte elle choisit.
  if (choose) q.set("prompt", "select_account");
  const { authorization } = await metadata(c.issuer, get);
  return `${authorization}${authorization.includes("?") ? "&" : "?"}${q}`;
}

/** Émetteur joint à la réponse (RFC 9207) : exact s'il est présent, exigé si le fournisseur l'annonce. */
export async function checkIssuer(c: Config, iss: unknown, get: Get = fetch): Promise<void> {
  if (iss === undefined || iss === null ? (await metadata(c.issuer, get)).iss : iss !== c.issuer) throw new Refused("refused", "émetteur de la réponse");
}

/** Échange le code contre le jeton d'identité, et le vérifie. */
export async function readPerson(c: Config, redirect: string, code: string, verifier: string, nonce: string, verify: Verify, get: Get = fetch): Promise<Person> {
  const m = await metadata(c.issuer, get);
  const q = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier });
  const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" };
  if (m.post) { q.set("client_id", c.client_id); q.set("client_secret", c.client_secret); }
  else headers.Authorization = `Basic ${btoa(`${encodeURIComponent(c.client_id)}:${encodeURIComponent(c.client_secret)}`)}`;
  const { status, body } = await send(get, m.token, { method: "POST", headers, body: q.toString() });
  if (status >= 500) throw new Refused("unavailable", `échange du code : ${status}`);
  if (body.error === "invalid_client" || body.error === "unauthorized_client") throw new Refused("secret", body.error);
  if (status !== 200 || typeof body.id_token !== "string") throw new Refused("refused", `échange du code : ${status} ${String(body.error ?? "")}`);
  let claims: Claims;
  try { claims = await verify(body.id_token, m.jwks); }
  catch (e) { throw new Refused("refused", `signature : ${e instanceof Error ? e.message : e}`); }
  return checkClaims(c, claims, nonce);
}

/** Contenu du jeton, règles du fournisseur comprises (OpenID Connect Core §3.1.3.7). */
export function checkClaims(c: Config, t: Claims, nonce: string, now = Math.floor(Date.now() / 1000)): Person {
  const text = (name: string) => typeof t[name] === "string" && (t[name] as string).trim() ? (t[name] as string).trim() : null;
  if (t.iss !== c.issuer && !(c.issuer === GOOGLE && t.iss === "accounts.google.com")) throw new Refused("refused", "émetteur");
  const audience = Array.isArray(t.aud) ? t.aud : [t.aud];
  if (!audience.includes(c.client_id) || ((audience.length > 1 || t.azp !== undefined) && t.azp !== c.client_id)) throw new Refused("refused", "destinataire");
  if (typeof t.exp !== "number" || t.exp < now - 60) throw new Refused("refused", "jeton expiré");
  if (typeof t.iat !== "number" || t.iat > now + 60 || t.iat < now - 600) throw new Refused("refused", "date du jeton");
  if (!nonce || t.nonce !== nonce) throw new Refused("refused", "nonce");
  let email = text("email"), id = text("sub");
  let creatable = (t.email_verified === true || t.email_verified === "true") && usable(email);
  if (c.provider === "microsoft") {
    id = text("oid");
    const tid = text("tid");
    if (c.issuer !== `${MICROSOFT}${tid}/v2.0`) throw new Refused("refused", "annuaire");
    // « email » n'est pas garanti par Microsoft ; le nom de connexion, lui, est dans un domaine vérifié de l'entreprise. Un invité vient d'ailleurs.
    const idp = text("idp"), login = text("preferred_username");
    creatable = usable(login) && (!idp || idp === c.issuer || idp === `https://sts.windows.net/${tid}/`) && String(t.acct) !== "1";
    if (creatable) email = login;
  } else if (c.provider === "google" && (!c.hosted_domain || text("hd") !== c.hosted_domain)) throw new Refused("domain", "domaine");
  if (!id || id.length > 255) throw new Refused("refused", "identifiant absent");
  return { externalId: id, email, name: text("name"), creatable };
}

// ─── Chiffrement des secrets et de la demande (AES-256-GCM) ───
const bytes = (base64: string) => Uint8Array.from(atob(base64.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const base64url = (data: Uint8Array) => btoa(Array.from(data, b => String.fromCharCode(b)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async (text: string) => base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

/** Clé de 32 octets en base64 (QERP_SSO_KEY) ; `null` si elle manque ou n'a pas la bonne taille. */
export async function sealingKey(setting: string): Promise<CryptoKey | null> {
  try {
    const raw = bytes(setting.trim());
    return raw.length === 32 ? await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]) : null;
  } catch { return null; }
}
const gcm = (iv: Uint8Array, purpose: string) => ({ name: "AES-GCM", iv: iv as BufferSource, additionalData: new TextEncoder().encode(purpose) as BufferSource });
/** `purpose` lie le contenu à son usage : le secret d'une connexion ne se déchiffre pas comme celui d'une autre, ni comme une demande. */
export async function seal(key: CryptoKey, purpose: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt(gcm(iv, purpose), key, new TextEncoder().encode(text)));
  return base64url(new Uint8Array([...iv, ...sealed]));
}
export async function unseal(key: CryptoKey, purpose: string, sealed: string): Promise<string | null> {
  try {
    const all = bytes(sealed);
    return new TextDecoder().decode(await crypto.subtle.decrypt(gcm(all.slice(0, 12), purpose), key, all.slice(12)));
  } catch { return null; }
}

export interface Demand { c: string; v: string; p: "login" | "link" | "test"; u?: string; n: string; h: string; e: number }
/** Demande rendue par le navigateur : chiffrée par nous, récente, et commencée dans cet onglet (PKCE). */
export async function readDemand(key: CryptoKey, state: unknown, verifier: unknown, now = Date.now()): Promise<Demand | null> {
  if (typeof state !== "string" || typeof verifier !== "string" || state.length > 2000) return null;
  const text = await unseal(key, "state", state);
  if (!text) return null;
  const d = JSON.parse(text) as Demand;
  return d.e * 1000 >= now && d.h === await sha256(verifier) ? d : null;
}
