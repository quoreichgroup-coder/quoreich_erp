import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { apiBaseUrl, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { verifyCode } from "@/lib/mfa";

/**
 * Reconnexion sans quitter la page. Le mot de passe, puis le code, sont vérifiés par un client à part : la page garde sa session
 * verrouillée jusqu'à ce que la nouvelle soit complète, puis la reprend d'un coup, avec la saisie en cours.
 */
export interface Unlock { client: SupabaseClient; factorId: string | null }

export async function checkUnlock(email: string, password: string): Promise<{ unlock?: Unlock; error?: unknown }> {
  const client = createClient(isApiEnabled() ? apiBaseUrl() : import.meta.env.VITE_SUPABASE_URL,
    isApiEnabled() ? "qerp-sur-site" : import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "qerp-unlock" } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) return { error };
  return { unlock: { client, factorId: data.user.factors?.find(f => f.status === "verified")?.id ?? null } };
}

export const checkUnlockCode = (unlock: Unlock, code: string) => verifyCode(unlock.factorId!, code, unlock.client);

export async function finishUnlock(unlock: Unlock): Promise<{ error: unknown }> {
  const { data } = await unlock.client.auth.getSession();
  if (!data.session) return { error: { code: "session_expired" } };
  const { access_token, refresh_token } = data.session;
  return supabase.auth.setSession({ access_token, refresh_token });
}
