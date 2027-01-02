// Ouvre la session d'un compte dont l'identité vient d'être vérifiée (fournisseur de l'entreprise, clé d'accès).
// Le jeton de connexion ne quitte pas le serveur : la session est notée avec ce qui l'a ouverte avant d'être remise, ou refermée.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.98.0";

export interface Caller { ip: string | null; agent: string | null }
export const callerOf = (request: Request): Caller => ({ ip: request.headers.get("x-forwarded-for")?.split(",")[0].trim() || null, agent: request.headers.get("user-agent") });

/** `note` : écrit en base pourquoi la session existe ; son refus ferme la session. `null` : compte sans adresse ou désactivé. */
export async function openSession(url: string, anon: string, admin: SupabaseClient, userId: string, caller: Caller, note: (sessionId: string) => Promise<unknown>): Promise<{ access_token: string; refresh_token: string } | null> {
  const { data: account } = await admin.auth.admin.getUserById(userId);
  if (!account.user?.email) return null;
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: account.user.email });
  if (error || link.user.id !== userId) throw error ?? new Error("compte inattendu");
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { headers: caller.agent ? { "User-Agent": caller.agent } : {} } });
  const { data, error: refused } = await client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "magiclink" });
  if (refused?.code === "user_banned") return null;
  if (refused || !data.session) throw refused ?? new Error("session non ouverte");
  const { access_token, refresh_token } = data.session;
  try { await note(JSON.parse(atob(access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).session_id); }
  catch (e) { await admin.auth.admin.signOut(access_token, "local"); throw e; }
  return { access_token, refresh_token };
}

/** Corps de la demande, sans jamais en garder plus que `max` octets ; vide s'il est plus grand. */
export async function limited(request: Request, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > max) return "";
    chunks.push(chunk);
  }
  return new TextDecoder().decode(new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer()));
}
