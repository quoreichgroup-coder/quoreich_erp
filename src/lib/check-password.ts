import { createClient } from "@supabase/supabase-js";

/** Vérifie un mot de passe dans le nuage sans toucher à la session en cours ; la session ouverte pour l'essai est refermée. */
export async function checkPassword(email: string, password: string) {
  const probe = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "qerp-password-check" } });
  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (!error) await probe.auth.signOut({ scope: "local" });
  return { error };
}
