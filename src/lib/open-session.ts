import type { SupabaseClient } from "@supabase/supabase-js";
import { apiBaseUrl, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { setRecoveryUser } from "@/lib/auth-link";

/** Réponse du serveur à une connexion sans mot de passe QERP. */
export interface Granted { user_id: string; session: { access_token: string; refresh_token: string } }
export interface Opened { client: SupabaseClient; factorId: string | null; userId: string }
export class OtherAccountError extends Error {}

/** Demande à la fonction du nuage ou à l'API : le motif d'un refus est dans `error_code`. `missing` : fonction pas encore installée. */
export async function postOpen<T>(url: string, body: unknown, headers: Record<string, string>, refuse: (code: string, message?: string) => Error, missing: string): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const answer = await response.json().catch(() => ({})) as { error_code?: string; code?: string; msg?: string; error?: string };
  // Fonction pas encore installée : Supabase répond 404 sans motif à nous.
  if (!response.ok) throw refuse(answer.error_code ?? (isApiEnabled() ? String(answer.code ?? "") : missing), answer.msg ?? answer.error);
  return answer as T;
}

/** Ouvre la session dans un client à part : la page n'en change qu'une fois tout vérifié. `only` : seul compte accepté (écran verrouillé). */
export async function openGranted(granted: Granted, only?: string): Promise<Opened> {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(isApiEnabled() ? apiBaseUrl() : import.meta.env.VITE_SUPABASE_URL, isApiEnabled() ? "qerp-sur-site" : import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "qerp-sso-open" } });
  const { data, error } = await client.auth.setSession({ access_token: granted.session.access_token, refresh_token: granted.session.refresh_token });
  if (error || !data.session) throw error ?? new Error("session");
  if (only !== undefined && only !== granted.user_id) { await client.auth.signOut({ scope: "local" }); throw new OtherAccountError(); }
  return { client, factorId: data.session.user.factors?.find(f => f.status === "verified")?.id ?? null, userId: granted.user_id };
}

/** La page prend la nouvelle session ; un autre onglet verrouillé la reçoit aussi. Faux si elle s'est fermée entre-temps. */
export async function adopt(opened: Opened): Promise<boolean> {
  const { data } = await opened.client.auth.getSession();
  if (!data.session) return false;
  setRecoveryUser(null);
  const { error } = await supabase.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  if (error) throw error;
  return true;
}
