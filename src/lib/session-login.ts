import { apiBaseUrl } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { setRecoveryUser } from "@/lib/auth-link";

/** Session Windows ou Linux de l'ordinateur : jamais proposée sur un téléphone ou une tablette. */
export const computerKind = (agent = navigator.userAgent): "windows" | "other" | null =>
  /Android|iPhone|iPad|Mobile/i.test(agent) ? null : /Windows/i.test(agent) ? "windows" : "other";

/** Le navigateur ne présente la session qu'à l'adresse de la page : sans cela, le bouton ne pourrait pas marcher. */
export const sameAddress = () => new URL(apiBaseUrl(), window.location.href).origin === window.location.origin;

/**
 * « Se connecter avec Windows ». Le navigateur joint lui-même le ticket de la session, si l'adresse de QERP est déclarée sur le poste ; la page
 * ne le voit pas. `X-QERP-Login` est exigé par le serveur : une page d'un autre site ne peut pas l'envoyer.
 */
export async function signInWithComputer(): Promise<{ error: { code?: string; status?: number } | null }> {
  let response: Response;
  try { response = await fetch(`${apiBaseUrl()}/auth/v1/session-login`, { method: "POST", headers: { "X-QERP-Login": "1" } }); }
  catch { return { error: { status: 0 } }; }
  const body = await response.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; error_code?: string };
  if (!response.ok || !body.access_token || !body.refresh_token) return { error: { code: body.error_code, status: response.status } };
  setRecoveryUser(null);
  const { error } = await supabase.auth.setSession({ access_token: body.access_token, refresh_token: body.refresh_token });
  return { error };
}
