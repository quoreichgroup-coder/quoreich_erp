import type { SupabaseClient } from "@supabase/supabase-js";
import { moduleRpc } from "@/api/rpc";
import { supabase } from "@/integrations/supabase/client";

/** État du second facteur de l'utilisateur connecté. La base décide et refuse ; l'écran ne fait que guider. */
export interface MfaStatus {
  /** Faux sur une installation où la double authentification est désactivée. */
  enabled: boolean;
  enrolled: boolean;
  /** Exigée par la règle de la société pour ce compte. */
  required: boolean;
  /** Le serveur ne rend aucune donnée tant qu'un code n'est pas donné. */
  blocked: boolean;
  /** Code donné il y a moins de dix minutes : exigé pour changer d'application ou de codes de secours. */
  fresh: boolean;
  factor_id: string | null;
  codes_left: number;
  /** Refus de la session elle-même, avant la question du code (V702). */
  refusal?: AccessRefusal | null;
  /** Fournisseur de l'entreprise auquel ce compte est rattaché (V780) ; `required` : son mot de passe QERP n'ouvre plus rien. */
  sso?: (SsoChoice & { required: boolean }) | null;
  /** Clés d'accès utilisables par ce compte (V810). */
  passkeys?: number;
  /** Délai d'inactivité de la société ; absent : jamais. */
  idle_minutes?: number | null;
}

export type AccessRefusal = "suspended" | "closed" | "idle" | "sso_expired" | "sso_required";
export interface SsoChoice { code: string; label: string; provider: "microsoft" | "google" | "other" | "saml" }
export interface DeviceSession { id: string; created_at: string; last_at: string; ip: string | null; user_agent: string | null; current: boolean }
export type LogKind = "alerts" | "changes";
export interface SecurityEvent {
  seq: number; created_at: string; event: string; user_id: string | null; user_name: string | null;
  actor_id: string | null; actor_name: string | null; ip: string | null; user_agent: string | null; detail: string | null;
}

export type MfaPolicy = "off" | "privileged" | "everyone";
export interface SecuritySettings {
  enabled: boolean;
  mfa_policy: MfaPolicy;
  idle_minutes: number | null;
  alerts_enabled: boolean;
  passkeys_enabled?: boolean;
  members: SecurityMember[];
}

export interface SecurityMember {
  user_id: string; full_name: string | null; enrolled: boolean; required: boolean; passkeys?: number;
  suspended_at: string | null; suspended_reason: string | null; devices: number; last_at: string | null;
}

export class MfaError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

async function call<T>(area: "mfa" | "security", name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await moduleRpc(`identity/${area}`, name, args);
  if (error) throw new MfaError(error.message, error.code);
  return data as T;
}

export const mfaStatus = () => call<MfaStatus>("mfa", "mfa_status");
export const newRecoveryCodes = () => call<string[]>("mfa", "mfa_generate_recovery_codes");
export const consumeRecoveryCode = (code: string) => call<boolean>("mfa", "mfa_use_recovery_code", { _code: code });
export const removeMfa = () => call<null>("mfa", "mfa_disable");
export const securitySettings = () => call<SecuritySettings>("security", "security_settings");
export const setMfaPolicy = (policy: MfaPolicy) => call<null>("security", "set_mfa_policy", { _policy: policy });
export const resetMemberMfa = (userId: string) => call<null>("security", "mfa_admin_reset", { _user_id: userId });

export const ownSessions = () => call<DeviceSession[]>("mfa", "account_sessions");
/** Un autre appareil, ou tous les autres. */
export const closeSessions = (id: string | null) => call<number>("mfa", "account_close_sessions", id ? { _session_id: id } : {});
export const setIdleTimeout = (minutes: number | null) => call<null>("security", "set_idle_timeout", { _minutes: minutes });
export const setSecurityAlerts = (enabled: boolean) => call<null>("security", "set_security_alerts", { _enabled: enabled });
export const suspendMember = (userId: string, reason: string) => call<null>("security", "member_suspend", { _user_id: userId, _reason: reason });
export const reactivateMember = (userId: string) => call<null>("security", "member_reactivate", { _user_id: userId });
export const signOutMember = (userId: string) => call<number>("security", "member_close_sessions", { _user_id: userId });
export const securityLog = ({ before, kind, userId }: { before: number | null; kind: LogKind | null; userId: string | null }) =>
  call<{ rows: SecurityEvent[]; more: boolean }>("security", "security_log", { _before: before, _limit: 50, _user_id: userId, _kind: kind });

/** Supabase refuse un code quand l'adresse Internet change entre la demande et la vérification (réseau mobile). */
export const NETWORK_CHANGED = "mfa_ip_address_mismatch";

/** Vérifie le code de l'application. Ce refus-là arrive avant la lecture du code : on redemande, trois essais au plus. */
export async function verifyCode(factorId: string, code: string, client: Pick<SupabaseClient, "auth"> = supabase) {
  for (let left = 2; ; left--) {
    const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
    if (error?.code !== NETWORK_CHANGED || left === 0) return error;
    await new Promise(resolve => setTimeout(resolve, 600));
  }
}

/** Un code collé depuis l'application contient souvent une espace au milieu. */
export const digits = (value: string) => value.replace(/\D/g, "").slice(0, 6);
