import type { SupabaseClient } from "@supabase/supabase-js";
import { apiBaseUrl, ApiHttpError, apiPost, isApiEnabled } from "@/api/client";
import { moduleRpc } from "@/api/rpc";
import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage } from "@/lib/auth-errors";
import { setRecoveryUser } from "@/lib/auth-link";
import { mfaStatus, type SsoChoice } from "@/lib/mfa";

/**
 * Connexion avec le compte Microsoft, Google (V780), SAML (V800) ou un autre fournisseur de l'entreprise. Sur site, l'API Java ; dans le nuage, la
 * fonction « sso ». Le fournisseur renvoie le navigateur sur la page /sso avec un code, que seul cet onglet peut utiliser (PKCE).
 */
export interface SsoSettings {
  provider: SsoChoice["provider"]; issuer: string; client_id: string | null; hosted_domain: string | null; login_code: string; session_hours: number | null;
  required_for_members: boolean; auto_create: boolean; default_role_id: string | null;
  /** SAML : attribut de l'identifiant permanent (`null` : NameID) et fin de validité du certificat. */
  id_attribute?: string | null; certificates_until?: string | null;
}
export interface SsoSetup { available: boolean; redirect_uri: string; acs_uri?: string; issuers: string[] }
export interface OwnSso { id: string; label: string; provider: SsoChoice["provider"]; required: boolean; linked: boolean }
export interface SsoPerson { name: string | null; email: string | null; linked: boolean; creatable: boolean }
type Finished = { purpose: "test"; person: SsoPerson } | { purpose: "link" }
  | { purpose: "login"; user_id: string; session?: { access_token: string; refresh_token: string }; token_hash?: string; proof?: string };

export class SsoError extends Error {
  constructor(readonly code: string, message = "") { super(message); }
}
/** Motif traduit ; les refus de réglage, écrits par le serveur, sont affichés tels quels. */
export function ssoErrorMessage(e: unknown): string {
  const code = e instanceof SsoError || e instanceof ApiHttpError ? e.code ?? "" : "";
  if (code === "23505") return tr("security:sso.errors.taken");
  if (code.startsWith("sso_")) return tr(`security:sso.errors.${code.slice(4)}`);
  if (e instanceof SsoError && e.message && (code === "validation_failed" || /^\d{5}$/.test(code))) return e.message;
  if (e instanceof ApiHttpError && (!code || /^\d{5}$/.test(code))) return e.message;
  return e instanceof TypeError ? tr("auth:service_unreachable") : authErrorMessage(e);
}

async function post<T>(url: string, body: unknown, headers: Record<string, string>): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const answer = await response.json().catch(() => ({})) as { error_code?: string; code?: string; msg?: string; error?: string };
  // Fonction pas encore installée : Supabase répond 404 sans motif à nous.
  if (!response.ok) throw new SsoError(answer.error_code ?? (isApiEnabled() ? String(answer.code ?? "") : "sso_not_configured"), answer.msg ?? answer.error);
  return answer as T;
}
async function call<T>(action: string, body: Record<string, unknown> = {}, as?: string): Promise<T> {
  const open = action === "start" || action === "finish";
  if (isApiEnabled()) return open ? post<T>(`${apiBaseUrl()}/auth/v1/sso/${action}`, body, {}) : apiPost<T>(`/api/v1/identity/sso/${action}`, body);
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
  const token = as ?? (open ? key : (await supabase.auth.getSession()).data.session?.access_token ?? key);
  return post<T>(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/sso`, { action, ...body }, { apikey: key, Authorization: `Bearer ${token}` });
}

export const ssoSetup = () => call<SsoSetup>("setup");
/** `client_secret`, `metadata` (SAML) absents : inchangés. `directory` : identifiant de l'annuaire Microsoft. */
export const saveSso = (connection: string, settings: Omit<SsoSettings, "login_code" | "issuer" | "certificates_until"> & { issuer?: string; directory?: string; client_secret?: string; metadata?: string }) =>
  call<unknown>("save", { connection, ...settings });
export async function ownSso(): Promise<OwnSso[]> {
  const { data, error } = await moduleRpc("identity/mfa", "sso_own");
  // PGRST202 : base pas encore à jour.
  if (error && error.code !== "PGRST202") throw new Error(error.message);
  return (data as OwnSso[] | null) ?? [];
}

/** Microsoft envoie toujours l'identifiant permanent de la personne sous ce nom. */
export const MICROSOFT_ID = "http://schemas.microsoft.com/identity/claims/objectidentifier";
/** `identifier` : d'où vient l'identifiant permanent ; `attribute` : nom choisi pour « autre ». */
export interface SamlDraft { metadata: string; identifier: "nameid" | "microsoft" | "other"; attribute: string }
export const samlDraft = (saved?: SsoSettings | null): SamlDraft => ({
  metadata: "", identifier: !saved?.id_attribute ? "nameid" : saved.id_attribute === MICROSOFT_ID ? "microsoft" : "other", attribute: saved?.id_attribute && saved.id_attribute !== MICROSOFT_ID ? saved.id_attribute : "",
});
export const samlSettings = (d: SamlDraft) => ({
  id_attribute: d.identifier === "nameid" ? null : d.identifier === "microsoft" ? MICROSOFT_ID : d.attribute.trim(), ...(d.metadata.trim() ? { metadata: d.metadata.trim() } : {}),
});
/** Métadonnées de QERP, à charger chez un fournisseur SAML au lieu de recopier les deux adresses. */
export function serviceMetadata(entity: string, acs: string): string {
  const text = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${text(entity)}">
  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:NameIDFormat>urn:oasis:names:tc:SAML:2.0:nameid-format:persistent</md:NameIDFormat>
    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${text(acs)}" index="0" isDefault="true"/>
  </md:SPSSODescriptor>
</md:EntityDescriptor>
`;
}

// ─── Aller chez le fournisseur ───
const PENDING = "qerp-sso";
const LAST = "qerp-sso-company";
/** `state` : ce que la réponse doit reprendre ; `sealed` (SAML) : la demande chiffrée, trop longue pour voyager par le fournisseur. */
interface Pending { state: string; sealed?: string; verifier: string; from: string; connection: SsoChoice & { id: string }; resume: boolean }

const base64url = (data: Uint8Array) => btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const challengeOf = async (verifier: string) => base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

async function leave(action: "start" | "test" | "link", body: Record<string, unknown>, from: string, resume = false): Promise<void> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const { url, state, connection } = await call<{ url: string; state?: string; connection: SsoChoice & { id: string } }>(action, { ...body, challenge: await challengeOf(verifier) });
  const target = new URL(url);
  if (target.protocol !== "https:") throw new SsoError("sso_unavailable");
  sessionStorage.setItem(PENDING, JSON.stringify({ state: target.searchParams.get(state ? "RelayState" : "state") ?? "", sealed: state, verifier, from, connection, resume } satisfies Pending));
  window.location.assign(url);
}
export const signInWithCompany = (code: string, from = "/", resume = false) => leave("start", { code }, from, resume);
/** Petite fenêtre d'un écran verrouillé : seulement pour le fournisseur du compte déjà connecté. Un lien fabriqué n'ouvre rien tout seul. */
export async function resumeWithCompany(code: string): Promise<void> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new SsoError("sso_state");
  // Connexion arrêtée entre-temps, ou lien fabriqué. Une panne du réseau garde son propre message.
  if ((await mfaStatus()).sso?.code !== code) throw new SsoError("sso_unknown");
  await signInWithCompany(code, "/", true);
}
export const testSso = (connection: string) => leave("test", { connection }, "/settings?tab=security");
export const linkSso = (connection: string, current_password: string) => leave("link", { connection, current_password }, "/account/password");

/** Entreprise de la dernière connexion réussie sur cet appareil : proposée d'un clic. */
export function lastCompany(): SsoChoice | null {
  try { const c = JSON.parse(localStorage.getItem(LAST) ?? "null"); return typeof c?.code === "string" && typeof c?.label === "string" ? c : null; } catch { return null; }
}
export function rememberCompany(c: SsoChoice | null): void {
  try { if (c) localStorage.setItem(LAST, JSON.stringify(c)); else localStorage.removeItem(LAST); } catch { /* stockage refusé */ }
}

// ─── Revenir ───
/** Demande en cours dans cet onglet, utilisable une seule fois. */
export function takePending(): Pending | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING) ?? "null") as Pending | null;
    sessionStorage.removeItem(PENDING);
    return p?.state && p.verifier ? p : null;
  } catch { return null; }
}

export interface Opened { client: SupabaseClient; factorId: string | null; userId: string }

/** Remet la réponse du fournisseur au serveur. Une connexion s'ouvre dans un client à part : la page ne change de session qu'une fois tout vérifié. */
export async function finishSso(pending: Pending, answer: URLSearchParams, at: string | undefined): Promise<{ purpose: "test"; person: SsoPerson } | { purpose: "link" } | ({ purpose: "login" } & Opened)> {
  const code = answer.get("code");
  // `at` : connexion désignée par l'adresse de retour. La réponse d'un fournisseur ne va jamais à un autre.
  if (answer.get("state") !== pending.state || at !== pending.connection.id) throw new SsoError("sso_state");
  // Le texte du fournisseur n'est pas affiché : n'importe qui peut fabriquer cette adresse.
  const refusal = answer.get("error") ?? "";
  // Motifs que notre propre serveur ajoute, pour une réponse SAML.
  if (!code) throw new SsoError(refusal === "access_denied" ? "sso_cancelled" : ["encrypted", "identifier", "unavailable"].includes(refusal) ? `sso_${refusal}` : "sso_refused");
  const done = await call<Finished>("finish", { connection: at, code, state: pending.sealed ?? pending.state, verifier: pending.verifier, iss: answer.get("iss") ?? undefined });
  if (done.purpose !== "login") return done;
  const { data: { session: current } } = await supabase.auth.getSession();
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(isApiEnabled() ? apiBaseUrl() : import.meta.env.VITE_SUPABASE_URL, isApiEnabled() ? "qerp-sur-site" : import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "qerp-sso-open" } });
  const other = pending.resume && current && current.user.id !== done.user_id;
  if (other && !done.session) throw new SsoError("sso_other_account");
  const { data, error } = done.session ? await client.auth.setSession({ access_token: done.session.access_token, refresh_token: done.session.refresh_token })
    : await client.auth.verifyOtp({ token_hash: done.token_hash!, type: "magiclink" });
  if (error || !data.session) throw error ?? new SsoError("sso_refused");
  if (other) { await client.auth.signOut({ scope: "local" }); throw new SsoError("sso_other_account"); }
  if (done.proof) await call("confirm", { proof: done.proof }, data.session.access_token);
  return { purpose: "login", client, factorId: data.session.user.factors?.find(f => f.status === "verified")?.id ?? null, userId: done.user_id };
}

/** La page prend la nouvelle session ; un autre onglet verrouillé la reçoit aussi. */
export async function enterWith(opened: Opened, pending: Pending): Promise<void> {
  const { data } = await opened.client.auth.getSession();
  if (!data.session) throw new SsoError("sso_state");
  setRecoveryUser(null);
  const { error } = await supabase.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  if (error) throw error;
  const { code, label, provider } = pending.connection;
  rememberCompany({ code, label, provider });
}
