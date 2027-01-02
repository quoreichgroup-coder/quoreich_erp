// Edge function : passkeys (V810) — jumelle de PasskeyController (API Java sur site).
// Clés d'accès : se connecter avec l'empreinte, le visage, le code de l'appareil ou une clé de sécurité, et en ajouter une à son compte.
//
// AUTH : `verify_jwt = false`, la fonction s'authentifie elle-même. « start » et « finish » sont publiques, comme toute connexion ; les autres
// actions vérifient le jeton de l'utilisateur, puis lisent son état avec SES droits, avant tout appel avec la clé de service.
// La demande repart chez l'écran, chiffrée : rien n'est écrit en base tant qu'aucune signature valable n'est présentée.
// SECRET : QERP_PUBLIC_URL (adresse de QERP, en HTTPS). Les clés sont liées à son nom de domaine : en changer les rend inutilisables.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.98.0";
import * as webauthn from "npm:@simplewebauthn/server@14.2.1";
import { random, seal, sealingKey, unseal } from "../sso/oidc.ts";
import { sendSmtp, validateSmtpConfig, type SmtpConnect } from "../ar-dunning/smtp.ts";
import { callerOf, limited, openSession } from "../sso/session.ts";
import { ALGORITHMS, authenticate, handle, register, siteOf } from "./passkey.ts";

const cors = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, code: string, msg: string) => json({ code: status, error_code: code, msg }, status);
const REASONS: Record<string, [number, string, string]> = {
  // 424 : supabase-js masque le motif d'un 503.
  unavailable: [424, "passkey_unavailable", "Les clés d'accès ne sont pas disponibles sur cette installation"],
  expired: [400, "passkey_expired", "Cette demande a expiré ou a déjà servi"],
  unknown: [400, "passkey_unknown", "Cette clé d'accès n'est plus enregistrée dans QERP"],
  refused: [400, "passkey_refused", "La clé d'accès n'a pas pu être vérifiée"],
  disabled: [403, "passkey_disabled", "Votre société n'autorise pas les clés d'accès"],
  company: [403, "passkey_company", "Connectez-vous avec le compte de votre entreprise"],
  stale: [403, "passkey_stale", "Confirmez d'abord votre identité"],
  account: [403, "user_banned", "Compte désactivé : contactez l'administrateur"],
};
const no = (reason: string) => refuse(...(REASONS[reason] ?? REASONS.refused));
const warn = (m: string) => console.warn("passkeys", m);
const SECONDS = 300;
const connect: SmtpConnect = (hostname, port) => Deno.connectTls({ hostname, port });
/** Session d'un jeton que Supabase vient de vérifier (getUser). */
const sessionOf = (authorization: string) => JSON.parse(atob(authorization.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).session_id as string;
type Key = { id: string; user_id: string; public_key: string; sign_count: number; synced: boolean; refusal: string | null };

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return refuse(405, "method", "Méthode non autorisée");
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const site = siteOf(Deno.env.get("QERP_PUBLIC_URL") ?? "");
  if (!url || !anon || !service || !site) return no("unavailable");
  const key = (await sealingKey(btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`qerp-passkeys:${service}`)))))))!;
  let input: Record<string, unknown> | null = null;
  try { input = JSON.parse(await limited(request, 30_000)); } catch { /* illisible ou trop longue */ }
  if (!input || typeof input !== "object") return refuse(400, "validation_failed", "Demande invalide");
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(url, service, options);
  const rpc = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw error;
    return data as T;
  };
  const now = () => Math.floor(Date.now() / 1000);
  /** Sans compte : connexion. La demande d'ajout n'est utilisable que par le compte qui l'a faite. */
  const demand = (c: string, u?: string) => seal(key, "demand", JSON.stringify({ c, u, e: now() + SECONDS }));
  const challengeOf = async (user?: string): Promise<string | null> => {
    const opened = typeof input.state === "string" && input.state.length <= 1000 ? await unseal(key, "demand", input.state) : null;
    const d = opened ? JSON.parse(opened) as { c: string; u?: string; e: number } : null;
    return d && d.u === user && d.e >= now() ? d.c : null;
  };

  try {
    if (input.action === "start") {
      const challenge = random();
      // Aucune liste de clés : l'appareil propose les siennes, et la réponse ne dit rien des comptes qui existent.
      return json({ state: await demand(challenge), options: { challenge, rpId: site.hostname, timeout: SECONDS * 1000, userVerification: "required", allowCredentials: [] } });
    }
    if (input.action === "finish") return await finish();

    // ─── Connecté ───
    const authorization = request.headers.get("authorization") ?? "";
    const caller = createClient(url, anon, { ...options, global: { headers: { Authorization: authorization } } });
    const { data: identity, error } = await caller.auth.getUser();
    if (error || !identity.user) return refuse(401, "session_expired", "Session invalide ou expirée");
    const user = identity.user;
    // Lu avec les droits de l'appelant : une session refusée (second facteur, inactivité, membre désactivé) s'arrête ici.
    const status = await caller.rpc("passkey_status");
    if (status.error) return refuse(403, "insufficient_aal", "Confirmez d'abord votre identité");
    const refusal = (status.data as { refusal: string | null }).refusal;
    // À la fin, la demande vieille de cinq minutes au plus porte déjà la preuve : sinon l'appareil garderait une clé que QERP refuse.
    if (refusal && !(refusal === "stale" && input.action === "added")) return no(refusal);
    if (input.action === "add") {
      const challenge = random(), email = user.email ?? "QERP";
      const known = await rpc<string[]>("passkey_ids", { _user_id: user.id });
      return json({ state: await demand(challenge, user.id), options: {
        challenge, rp: { id: site.hostname, name: "QERP" }, user: { id: handle(user.id), name: email, displayName: email },
        pubKeyCredParams: ALGORITHMS.map(alg => ({ type: "public-key", alg })), timeout: SECONDS * 1000, attestation: "none",
        authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" }, excludeCredentials: known.map(id => ({ type: "public-key", id })),
      } });
    }
    if (input.action === "added") {
      const challenge = await challengeOf(user.id);
      if (!challenge) return no("expired");
      const k = await register(webauthn, site, challenge, input.credential, warn);
      if (!k) return no("refused");
      await rpc("passkey_add", { _user_id: user.id, _session_id: sessionOf(authorization), _credential_id: k.credentialId, _public_key: k.publicKey, _sign_count: k.signCount, _synced: k.synced, _name: typeof input.name === "string" ? input.name : null });
      await notify(user.email, typeof input.name === "string" ? input.name : null);
      return json({ added: true });
    }
    return refuse(404, "validation_failed", "Action inconnue");
  } catch (e) {
    const db = e as { code?: string; message?: string };
    // Refus métier écrit par la base ; toute autre erreur reste dans le journal.
    if (["22023", "42501", "23505"].includes(db.code ?? "")) return refuse(db.code === "42501" ? 403 : db.code === "23505" ? 409 : 422, db.code!, db.message ?? "");
    console.error("passkeys", db.code ?? "", db.message ?? String(e));
    return refuse(500, "unexpected", "Opération impossible");
  }

  /** Prévient le titulaire, si la messagerie est réglée (mêmes secrets que les relances). Un envoi manqué n'annule pas l'ajout. */
  async function notify(to: string | undefined, name: string | null) {
    const get = (n: string) => Deno.env.get(`QERP_SMTP_${n}`) ?? "";
    if (!to || !get("HOST")) return;
    const label = (name ?? "QERP").replace(/\p{Cc}/gu, "").slice(0, 80);
    try {
      const config = validateSmtpConfig({ host: get("HOST"), port: Number(get("PORT") || 0), username: get("USERNAME"), password: get("PASSWORD"), from: get("FROM") });
      await sendSmtp(config, to, "Une clé d'accès a été ajoutée à votre compte QERP / A passkey was added to your QERP account",
        `La clé d'accès « ${label} » vient d'être ajoutée à votre compte QERP. Elle ouvre votre compte sans mot de passe.\n\nSi ce n'était pas vous, retirez-la dans « Sécurité du compte », changez votre mot de passe et prévenez tout de suite l'administrateur de votre société.\n\n---\n\nThe passkey “${label}” was just added to your QERP account. It opens your account without a password.\n\nIf it was not you, remove it from “Account security”, change your password and contact your company administrator right away.\n`,
        connect);
    } catch (e) { console.error("passkeys : avis non envoyé", (e as Error).message); }
  }

  async function finish(): Promise<Response> {
    const challenge = await challengeOf();
    if (!challenge) return no("expired");
    const id = (input!.credential as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,1400}$/.test(id)) return no("refused");
    const k = await rpc<Key | null>("passkey_read", { _credential_id: id });
    if (!k) return no("unknown");
    const used = await authenticate(webauthn, site!, challenge, input!.credential, { credentialId: id, publicKey: k.public_key, signCount: k.sign_count, synced: k.synced, userId: k.user_id }, warn);
    if (!used) return no("refused");
    if (!await rpc<boolean>("passkey_use", { _passkey_id: k.id, _sign_count: used.signCount, _synced: used.synced, _challenge: challenge })) return no("expired");
    // Dit seulement à qui vient de prouver qu'il tient la clé.
    if (k.refusal) return no(k.refusal);
    const caller = callerOf(request);
    const session = await openSession(url!, anon!, admin, k.user_id, caller, sid => rpc("passkey_session", { _passkey_id: k.id, _user_id: k.user_id, _session_id: sid, _ip: caller.ip, _user_agent: caller.agent }));
    if (!session) return no("account");
    console.log(JSON.stringify({ audit: "passkey", user: k.user_id, ts: new Date().toISOString() }));
    return json({ user_id: k.user_id, session });
  }
});
