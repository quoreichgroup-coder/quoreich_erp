// Edge function : sso (V780) — jumelle de SsoController (API Java sur site).
// Connexion avec un compte Microsoft, Google, un autre fournisseur OpenID Connect ou SAML (V800) ; réglage, essai et rattachement.
//
// AUTH : `verify_jwt = false`, la fonction s'authentifie elle-même. « start » et « finish » sont publiques, comme toute connexion ; les autres
// actions vérifient le jeton de l'utilisateur, puis son droit avec SES droits, avant tout appel avec la clé de service.
// SAML : le fournisseur envoie sa réponse par un formulaire à <fonction>/acs/<connexion>. Elle y est vérifiée, mais n'ouvre rien : elle repart
// chiffrée vers la page /sso, et seul l'onglet qui a fait la demande peut la terminer.
// SECRETS : QERP_SSO_KEY (32 octets en base64 : chiffre les secrets des sociétés), QERP_PUBLIC_URL (adresse de QERP ; le fournisseur renvoie sur
// <adresse>/sso/<connexion>), QERP_SSO_ISSUERS (facultatif : autres fournisseurs, `<id de société>=https://…`).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.98.0";
import { createRemoteJWKSet, jwtVerify } from "https://esm.sh/jose@6.1.0";
import { DOMParser } from "npm:@xmldom/xmldom@0.8.15";
import { SignedXml } from "npm:xml-crypto@6.4.0";
import { createVerify, X509Certificate } from "node:crypto";
import { allowedIssuers, authorizationUrl, checkIssuer, issuerOf, random, readDemand, readPerson, Refused, seal, sealingKey, unseal, type Config, type Demand, type Person, type Reason, type Verify } from "./oidc.ts";
import { readAnswer, readMetadata, samlUrl, type Trust } from "./saml.ts";
import { samlLib } from "./xml.ts";

const cors = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, code: string, msg: string) => json({ code: status, error_code: code, msg }, status);
const REASONS: Record<Reason, [number, string, string]> = {
  unavailable: [424, "sso_unavailable", "Le fournisseur de connexion ne répond pas"],
  secret: [424, "sso_secret", "Le fournisseur refuse le secret de l'application : il a peut-être expiré"],
  refused: [403, "sso_refused", "Le fournisseur de connexion n'a pas confirmé votre identité"],
  domain: [403, "sso_domain", "Ce compte n'appartient pas au domaine de l'entreprise"],
  unknown: [404, "sso_unknown", "Aucune connexion d'entreprise active ne porte ce code"],
  expired: [400, "sso_state", "Cette demande de connexion a expiré"],
  encrypted: [403, "sso_encrypted", "Le fournisseur chiffre sa réponse : désactivez ce chiffrement"],
  again: [403, "sso_again", "Identifiez-vous de nouveau chez le fournisseur avant de rattacher votre compte"],
  identifier: [403, "sso_identifier", "Le fournisseur n'envoie pas l'identifiant permanent de la personne"],
  not_linked: [403, "sso_not_linked", "Ce compte n'est pas encore rattaché à QERP"],
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const verify: Verify = async (token, url) => {
  if (!jwks.has(url)) jwks.set(url, createRemoteJWKSet(new URL(url)));
  // Jamais « none » ni un algorithme à secret partagé. Dates et destinataire : checkClaims.
  return (await jwtVerify(token, jwks.get(url)!, { algorithms: ["RS256", "PS256", "ES256"], clockTolerance: 60 })).payload;
};

// getCanonSignedInfoXml est privée chez xml-crypto : ses versions sont figées ici et dans package.json, et sso-saml.test.ts le vérifie.
const lib = samlLib(DOMParser, SignedXml as unknown as Parameters<typeof samlLib>[1], X509Certificate, createVerify);

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return refuse(405, "method", "Méthode non autorisée");
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const base = (Deno.env.get("QERP_PUBLIC_URL") ?? "").trim().replace(/\/+$/, "");
  const key = await sealingKey(Deno.env.get("QERP_SSO_KEY") ?? "");
  // 424 : supabase-js masque le motif d'un 503.
  if (!url || !anon || !service || !key || !/^https?:\/\/[^\s?#@]+$/.test(base)) return refuse(424, "sso_not_configured", "La connexion d'entreprise n'est pas installée");
  // Une adresse de retour par connexion : le fournisseur d'une société ne peut pas recevoir la réponse de celui d'une autre (RFC 9700 §4.4).
  const redirect = (c: Config) => `${base}/sso/${c.connection_id}`;
  const acs = (c: Config) => `${url.replace(/\/+$/, "")}/functions/v1/sso/acs/${c.connection_id}`;
  const received = /\/acs\/([0-9a-f-]{36})$/i.exec(new URL(request.url).pathname);
  const input = received ? {} : await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!input || typeof input !== "object") return refuse(400, "validation_failed", "Demande invalide");
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(url, service, options);

  const rpc = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw error;
    return data as T;
  };
  const config = async (code: string | null, connection: string | null): Promise<Config | null> => {
    const c = await rpc<Config | null>("sso_read", { _code: code, _connection_id: connection });
    // L'exploitant a pu retirer ce fournisseur depuis.
    if (!c || (c.provider === "other" && !allowedIssuers(Deno.env.get("QERP_SSO_ISSUERS") ?? "", c.tenant_id).includes(c.issuer))) return null;
    if (c.provider === "saml") return c;
    const secret = await unseal(key, c.connection_id, c.client_secret);
    if (secret === null) { console.error("sso : secret illisible, QERP_SSO_KEY a changé", c.connection_id); return null; }
    return { ...c, client_secret: secret };
  };
  const send = async (c: Config, purpose: Demand["p"], user?: string) => {
    if (typeof input.challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(input.challenge)) return refuse(400, "validation_failed", "Demande invalide");
    // SAML : identifiant de la demande, que la réponse doit reprendre. Un identifiant XML ne commence pas par un chiffre.
    const nonce = c.provider === "saml" ? `_${crypto.randomUUID().replace(/-/g, "")}` : random();
    const demand: Demand = { c: c.connection_id, v: c.version, p: purpose, u: user, n: nonce, h: input.challenge, e: Math.floor(Date.now() / 1000) + 600 };
    const state = await seal(key, "state", JSON.stringify(demand));
    const connection = { id: c.connection_id, code: c.login_code, label: c.label, provider: c.provider };
    if (c.provider === "saml") return json({ url: await samlUrl(c as Trust, redirect(c), acs(c), nonce, purpose === "link"), state, connection });
    return json({ url: await authorizationUrl(c, redirect(c), state, nonce, input.challenge, purpose !== "login"), connection });
  };

  try {
    if (received) return await receive(received[1]);
    if (input.action === "start") {
      const c = typeof input.code === "string" && input.code.length <= 60 ? await config(input.code, null) : null;
      if (!c) throw new Refused("unknown", "code");
      return await send(c, "login");
    }
    if (input.action === "finish") return await finish();

    // ─── Connecté ───
    const authorization = request.headers.get("authorization") ?? "";
    const caller = createClient(url, anon, { ...options, global: { headers: { Authorization: authorization } } });
    const { data: identity, error } = await caller.auth.getUser();
    if (error || !identity.user) return refuse(401, "session_expired", "Session invalide ou expirée");
    const user = identity.user;

    if (input.action === "confirm") {
      // La session vient d'être ouverte par le navigateur avec le jeton que « finish » lui a remis : elle est notée comme venant du fournisseur.
      const proof = typeof input.proof === "string" ? await unseal(key, "session", input.proof) : null;
      const p = proof ? JSON.parse(proof) as { u: string; c: string; e: number } : null;
      const session = claim(authorization, "session_id");
      if (!p || p.u !== user.id || p.e * 1000 < Date.now() || !session || !uuid.test(session)) throw new Refused("expired", "preuve");
      await rpc("sso_session", { _connection_id: p.c, _user_id: user.id, _session_id: session, _ip: request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? null, _user_agent: request.headers.get("user-agent") });
      return json({ confirmed: true });
    }
    // Société de l'appelant, lue avec SES droits : vide si sa session est refusée (second facteur, inactivité, membre désactivé).
    const { data: company } = await caller.rpc("get_user_tenant_id", { _user_id: user.id });
    if (!company) return refuse(403, "insufficient_aal", "Confirmez d'abord votre identité");

    if (input.action === "link") {
      const own = await caller.rpc("sso_own");
      const mine = (own.data as { id: string; linked: boolean }[] | null)?.some(c => c.id === input.connection && !c.linked);
      const c = mine ? await config(null, input.connection as string) : null;
      if (!c) throw new Refused("unknown", "connexion");
      // Une session laissée ouverte ne suffit pas : le mot de passe est vérifié dans une session à part, refermée aussitôt.
      const check = createClient(url, anon, options);
      const { error: wrong } = await check.auth.signInWithPassword({ email: user.email ?? "", password: String(input.current_password ?? "") });
      if (wrong) return wrong.code === "over_request_rate_limit" ? refuse(429, wrong.code, wrong.message) : refuse(400, "current_password_invalid", "Mot de passe actuel incorrect");
      await check.auth.signOut({ scope: "local" });
      return await send(c, "link", user.id);
    }

    // Le droit « Gérer la connexion d'entreprise » et la société : contrôlés par la base, avec les droits de l'appelant.
    const connections = await caller.rpc("enterprise_connections");
    if (connections.error) return refuse(403, "forbidden", connections.error.message);
    const issuers = allowedIssuers(Deno.env.get("QERP_SSO_ISSUERS") ?? "", company as string);
    if (input.action === "setup") return json({ available: true, redirect_uri: `${base}/sso/`, acs_uri: `${url.replace(/\/+$/, "")}/functions/v1/sso/acs/`, issuers });
    const connection = input.connection;
    if (typeof connection !== "string" || !(connections.data as { id: string }[]).some(c => c.id === connection)) return refuse(404, "sso_unknown", "Connexion d'entreprise introuvable");
    if (input.action === "test") {
      const c = await config(null, connection);
      return c ? await send(c, "test", user.id) : refuse(422, "validation_failed", "Enregistrez d'abord les réglages");
    }
    if (input.action === "save" && input.provider === "saml") {
      const metadata = typeof input.metadata === "string" ? input.metadata.trim() : "";
      if (metadata.length > 500_000) return refuse(422, "validation_failed", "Métadonnées trop longues");
      if (typeof input.id_attribute === "string" && !/^\S{0,300}$/.test(input.id_attribute.trim())) return refuse(422, "validation_failed", "Nom d'attribut invalide");
      const { action: _a, connection: _c, metadata: _m, issuer: _i, sso_url: _u, certificates: _l, certificates_until: _t, ...rest } = input;
      let read = {};
      // Sans métadonnées : le fournisseur enregistré est gardé.
      try { if (metadata) read = readMetadata(lib, metadata); } catch (e) { return refuse(422, "validation_failed", (e as Error).message); }
      await rpc("sso_save", { _actor: user.id, _connection_id: connection, _c: { ...rest, ...read }, _secret: null });
      return json({ saved: true });
    }
    if (input.action === "save") {
      const issuer = issuerOf(input.provider, input.directory, input.issuer);
      if (!issuer) return refuse(422, "validation_failed", input.provider === "microsoft" ? "L'identifiant de l'annuaire Microsoft est une suite de 36 caractères, celui de votre entreprise" : "Adresse du fournisseur invalide");
      if (input.provider === "other" && !issuers.includes(issuer)) return refuse(422, "validation_failed", "Ce fournisseur n'est pas autorisé : demandez à l'exploitant de l'ajouter (QERP_SSO_ISSUERS)");
      if (typeof input.client_id !== "string" || !/^\S{1,300}$/.test(input.client_id.trim())) return refuse(422, "validation_failed", "Saisissez l'identifiant de l'application");
      const domain = typeof input.hosted_domain === "string" ? input.hosted_domain.trim() : "";
      if (input.provider === "google" && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain)) return refuse(422, "validation_failed", "Saisissez le domaine Google de votre entreprise");
      const secret = typeof input.client_secret === "string" ? input.client_secret.trim() : "";
      if (secret.length > 2000) return refuse(422, "validation_failed", "Secret trop long");
      const { action: _a, connection: _c, client_secret: _s, ...rest } = input;
      await rpc("sso_save", { _actor: user.id, _connection_id: connection, _c: { ...rest, issuer, hosted_domain: input.provider === "google" ? domain : null }, _secret: secret ? await seal(key, connection, secret) : null });
      return json({ saved: true });
    }
    return refuse(404, "validation_failed", "Action inconnue");
  } catch (e) {
    if (e instanceof Refused) { console.warn("sso", e.reason, e.message); return refuse(...REASONS[e.reason]); }
    const db = e as { code?: string; message?: string };
    // Refus métier écrit par la base ; toute autre erreur reste dans le journal.
    if (["22023", "42501", "23505"].includes(db.code ?? "")) return refuse(db.code === "42501" ? 403 : db.code === "23505" ? 409 : 422, db.code!, db.message ?? "");
    console.error("sso", db.code ?? "", db.message ?? String(e));
    return refuse(500, "unexpected", "Opération impossible");
  }

  /** Réponse d'un fournisseur SAML, envoyée par le navigateur (formulaire d'un autre site). */
  async function receive(id: string): Promise<Response> {
    const to = (path: string) => new Response(null, { status: 303, headers: { Location: `${base}${path}`, "Cache-Control": "no-store" } });
    const c = await config(null, id);
    if (!c || c.provider !== "saml") return to("/login");
    const form = new URLSearchParams(await limited(request, 600_000));
    const relay = form.get("RelayState") ?? "";
    try {
      const a = readAnswer(lib, c as Trust, redirect(c), acs(c), form.get("SAMLResponse") ?? "");
      // Ouverte depuis le portail de l'entreprise, sans demande de QERP : la connexion repart d'ici, où elle est liée à l'onglet.
      if (!a.request) return to(`/login?entreprise=${c.login_code}`);
      const code = await seal(key!, "saml", JSON.stringify({ c: c.connection_id, v: c.version, r: a.request, a: a.assertion, t: a.until.toISOString(), s: a.authenticated.getTime() / 1000, p: a.person, e: Math.floor(Date.now() / 1000) + 120 }));
      return to(`/sso/${c.connection_id}?state=${encodeURIComponent(a.request)}&code=${encodeURIComponent(code)}`);
    } catch (e) {
      const reason = e instanceof Refused ? e.reason : "refused";
      console.warn("sso", reason, e instanceof Error ? e.message : String(e));
      return to(`/sso/${c.connection_id}?state=${/^[A-Za-z0-9_-]{1,80}$/.test(relay) ? relay : ""}&error=${reason}`);
    }
  }

  /** Personne lue dans une réponse SAML déjà vérifiée, pour cette demande et une seule fois. */
  async function answered(c: Config, code: string, demand: string, since: number): Promise<Person> {
    const sealed = await unseal(key!, "saml", code);
    const a = sealed ? JSON.parse(sealed) as { c: string; v: string; r: string; a: string; t: string; s: number; p: Person; e: number } : null;
    if (!a || a.c !== c.connection_id || a.v !== c.version || a.r !== demand || a.e * 1000 < Date.now()) throw new Refused("expired", "réponse d'une autre demande, ou trop ancienne");
    // Poste partagé : la session restée ouverte chez le fournisseur est peut-être celle de quelqu'un d'autre.
    if (a.s < since) throw new Refused("again", "identification antérieure à la demande");
    if (!await rpc<boolean>("sso_use", { _connection_id: c.connection_id, _assertion_id: a.a, _until: new Date(Date.parse(a.t) + 300_000).toISOString() })) throw new Refused("expired", "réponse déjà utilisée");
    return a.p;
  }

  async function finish(): Promise<Response> {
    const d = await readDemand(key!, input!.state, input!.verifier);
    if (!d || typeof input!.code !== "string" || input!.code.length > 6000) throw new Refused("expired", "demande");
    const c = await config(null, d.c);
    // Réglée ou arrêtée entre-temps : la réponse du fournisseur ne vaut plus pour ces réglages.
    if (!c || c.version !== d.v || (!c.enabled && d.p !== "test")) throw new Refused("expired", "réglages changés");
    // Réponse arrivée à l'adresse d'une autre connexion : elle ne part pas vers ce fournisseur.
    if (input!.connection !== c.connection_id) throw new Refused("expired", "adresse de retour");
    if (c.provider !== "saml") await checkIssuer(c, input!.iss);
    const p = c.provider === "saml" ? await answered(c, input!.code, d.n, d.p === "link" ? d.e - 600 - 120 : 0) : await readPerson(c, redirect(c), input!.code, String(input!.verifier), d.n, verify);
    let user = await rpc<string | null>("sso_user", { _connection_id: c.connection_id, _external_id: p.externalId });
    if (d.p === "test") {
      await rpc("sso_tested", { _connection_id: c.connection_id, _version: c.version });
      return json({ purpose: "test", person: { name: p.name, email: p.email, linked: user !== null, creatable: p.creatable } });
    }
    if (d.p === "link") {
      await rpc("sso_link", { _connection_id: c.connection_id, _external_id: p.externalId, _user_id: d.u, _version: c.version });
      return json({ purpose: "link" });
    }
    if (!user && c.auto_create && p.creatable) user = await create(c, p);
    if (!user) throw new Refused("not_linked", "compte");
    const { data: account } = await admin.auth.admin.getUserById(user);
    if (!account.user?.email) throw new Refused("not_linked", "compte sans adresse");
    // Jeton à usage unique, sans courriel : la session s'ouvre dans le navigateur, avec son adresse et son nom d'appareil.
    const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: account.user.email });
    if (error || link.user.id !== user) throw error ?? new Error("compte inattendu");
    const proof = await seal(key!, "session", JSON.stringify({ u: user, c: c.connection_id, e: Math.floor(Date.now() / 1000) + 120 }));
    console.log(JSON.stringify({ audit: "sso", connection: c.connection_id, user, ts: new Date().toISOString() }));
    return json({ purpose: "login", user_id: user, token_hash: link.properties.hashed_token, proof });
  }

  async function create(c: Config, p: Person): Promise<string | null> {
    const email = p.email!.toLowerCase();
    const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: p.name ?? "" } });
    // Adresse déjà prise par un compte QERP : son titulaire le rattache lui-même. Ou deux premières connexions au même instant.
    if (error || !data.user) return await rpc<string | null>("sso_user", { _connection_id: c.connection_id, _external_id: p.externalId });
    const { error: refused } = await admin.rpc("sso_provision", { _connection_id: c.connection_id, _external_id: p.externalId, _user_id: data.user.id, _email: email, _full_name: p.name, _version: c.version });
    if (!refused) return data.user.id;
    console.error("sso : compte non rattaché, retiré", refused.code, refused.message);
    await admin.auth.admin.deleteUser(data.user.id);
    return null;
  }
});

/** Corps de la demande, sans jamais en garder plus que `max` octets ; vide s'il est plus grand. */
async function limited(request: Request, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > max) return "";
    chunks.push(chunk);
  }
  return new TextDecoder().decode(new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer()));
}

/** Revendication d'un jeton que Supabase vient de vérifier (getUser). */
function claim(authorization: string, name: string): string | null {
  try { return JSON.parse(atob(authorization.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))[name] ?? null; }
  catch { return null; }
}
