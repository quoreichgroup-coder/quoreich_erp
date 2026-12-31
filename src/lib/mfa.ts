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
}

export type MfaPolicy = "off" | "privileged" | "everyone";
export interface SecuritySettings {
  enabled: boolean;
  mfa_policy: MfaPolicy;
  members: { user_id: string; full_name: string | null; enrolled: boolean; required: boolean }[];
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

/** Supabase refuse un code quand l'adresse Internet change entre la demande et la vérification (réseau mobile). */
export const NETWORK_CHANGED = "mfa_ip_address_mismatch";

/** Vérifie le code de l'application. Ce refus-là arrive avant la lecture du code : on redemande, trois essais au plus. */
export async function verifyCode(factorId: string, code: string) {
  for (let left = 2; ; left--) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (error?.code !== NETWORK_CHANGED || left === 0) return error;
    await new Promise(resolve => setTimeout(resolve, 600));
  }
}

/** Un code collé depuis l'application contient souvent une espace au milieu. */
export const digits = (value: string) => value.replace(/\D/g, "").slice(0, 6);
