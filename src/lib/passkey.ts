import { apiBaseUrl, ApiHttpError, apiPost, isApiEnabled } from "@/api/client";
import { moduleRpc } from "@/api/rpc";
import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage } from "@/lib/auth-errors";
import { deviceName } from "@/lib/device";
import { sessionId } from "@/lib/idle";
import { closeSessions } from "@/lib/mfa";
import { adopt, openGranted, OtherAccountError, postOpen, type Granted } from "@/lib/open-session";

/**
 * Clés d'accès (V810) : empreinte, visage, code de l'appareil ou clé de sécurité. Sur site, l'API Java ; dans le nuage, la fonction
 * « passkeys ». La clé privée ne quitte jamais l'appareil, et le navigateur ne la propose que sur l'adresse de QERP.
 */
export interface Passkey { id: string; name: string; synced: boolean; created_at: string; last_used_at: string | null }
/** `refusal` : pourquoi on ne peut pas en ajouter ; `stale` : identité à confirmer d'abord. */
export interface PasskeyStatus { refusal: "disabled" | "company" | "stale" | null; passkeys: Passkey[] }

export class PasskeyError extends Error {
  constructor(readonly code: string, message = "") { super(message); }
}
export function passkeyErrorMessage(e: unknown): string {
  const code = e instanceof PasskeyError || e instanceof ApiHttpError ? e.code ?? "" : "";
  if (code.startsWith("passkey_")) return tr(`security:passkey.errors.${code.slice(8)}`);
  // Refus écrit par la base (clé déjà enregistrée, dix clés au plus).
  if (/^\d{5}$/.test(code) && (e as Error).message) return (e as Error).message;
  return e instanceof TypeError ? tr("auth:service_unreachable") : authErrorMessage(e);
}

export const passkeySupported = () => typeof window !== "undefined" && window.isSecureContext && typeof window.PublicKeyCredential === "function";

// ─── Serveur ───
const ROUTES = { start: "/auth/v1/passkeys/start", finish: "/auth/v1/passkeys/finish", add: "/api/v1/identity/passkeys/start", added: "/api/v1/identity/passkeys/finish" };
async function call<T>(action: keyof typeof ROUTES, body: Record<string, unknown> = {}): Promise<T> {
  const open = action === "start" || action === "finish";
  const refuse = (code: string, message?: string) => new PasskeyError(code, message);
  if (isApiEnabled()) {
    const path = ROUTES[action];
    return open ? postOpen<T>(`${apiBaseUrl()}${path}`, body, {}, refuse, "") : apiPost<T>(path, body);
  }
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
  const token = open ? key : (await supabase.auth.getSession()).data.session?.access_token ?? key;
  return postOpen<T>(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/passkeys`, { action, ...body }, { apikey: key, Authorization: `Bearer ${token}` }, refuse, "passkey_unavailable");
}
async function rpc<T>(area: "mfa" | "security", name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await moduleRpc(`identity/${area}`, name, args);
  if (error) throw new PasskeyError(error.code ?? "", error.message);
  return data as T;
}
export const passkeyStatus = () => rpc<PasskeyStatus>("mfa", "passkey_status");
export const renamePasskey = (id: string, name: string) => rpc<null>("mfa", "passkey_rename", { _passkey_id: id, _name: name });
export const removePasskey = (id: string) => rpc<null>("mfa", "passkey_remove", { _passkey_id: id });
export const setPasskeyPolicy = (enabled: boolean) => rpc<null>("security", "set_passkey_policy", { _enabled: enabled });

// ─── Appareil ───
// toJSON et parse…FromJSON manquent encore à des navigateurs en service : les octets sont convertis ici.
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const text = (b: ArrayBuffer | null | undefined) => b ? btoa(Array.from(new Uint8Array(b), x => String.fromCharCode(x)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : undefined;
interface Known { type: "public-key"; id: string }
interface Asked { state: string; options: { challenge: string; rpId: string; timeout: number; userVerification: UserVerificationRequirement } }
interface Creating {
  state: string;
  options: {
    challenge: string; rp: PublicKeyCredentialRpEntity; user: { id: string; name: string; displayName: string }; pubKeyCredParams: PublicKeyCredentialParameters[]; timeout: number;
    attestation: AttestationConveyancePreference; authenticatorSelection: AuthenticatorSelectionCriteria; excludeCredentials: Known[];
  };
}

/** Refus du navigateur ou de la personne : il ne dit pas lequel, par discrétion. */
async function ask(request: () => Promise<Credential | null>): Promise<PublicKeyCredential> {
  try {
    const credential = await request();
    if (credential) return credential as PublicKeyCredential;
  } catch (e) {
    const name = (e as Error).name;
    throw new PasskeyError(name === "InvalidStateError" ? "passkey_exists" : name === "SecurityError" ? "passkey_address" : name === "NotAllowedError" || name === "AbortError" ? "passkey_cancelled" : "passkey_refused");
  }
  throw new PasskeyError("passkey_cancelled");
}

/** Connexion, ou reprise d'un écran (`only` : numéro du compte attendu). Rend vrai quand la page a sa nouvelle session. */
export async function signInWithPasskey(only?: string): Promise<void> {
  const { state, options: o } = await call<Asked>("start");
  const k = await ask(() => navigator.credentials.get({ publicKey: { challenge: bytes(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: o.userVerification } }));
  const r = k.response as AuthenticatorAssertionResponse;
  const granted = await call<Granted>("finish", { state, credential: {
    id: k.id, rawId: text(k.rawId), type: k.type, clientExtensionResults: {},
    response: { clientDataJSON: text(r.clientDataJSON), authenticatorData: text(r.authenticatorData), signature: text(r.signature), userHandle: text(r.userHandle) },
  } });
  const previous = only ? sessionId((await supabase.auth.getSession()).data.session?.access_token) : null;
  try {
    if (!await adopt(await openGranted(granted, only))) throw new PasskeyError("passkey_expired");
  } catch (e) { throw e instanceof OtherAccountError ? new PasskeyError("passkey_other_account") : e; }
  // La session reprise, refusée ou à moitié ouverte, ne reste pas dans la liste des appareils.
  if (previous) void closeSessions(previous).catch(() => undefined);
}

export async function addPasskey(): Promise<void> {
  const { state, options: o } = await call<Creating>("add");
  const k = await ask(() => navigator.credentials.create({ publicKey: {
    ...o, challenge: bytes(o.challenge), user: { ...o.user, id: bytes(o.user.id) }, excludeCredentials: o.excludeCredentials.map(c => ({ type: c.type, id: bytes(c.id) })),
  } }));
  const r = k.response as AuthenticatorAttestationResponse;
  await call("added", { state, name: deviceName(navigator.userAgent) ?? undefined, credential: {
    id: k.id, rawId: text(k.rawId), type: k.type, clientExtensionResults: {}, response: { clientDataJSON: text(r.clientDataJSON), attestationObject: text(r.attestationObject), transports: [] },
  } });
}
