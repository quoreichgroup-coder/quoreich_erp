/**
 * Refus du serveur d'identité (Supabase ou API sur site) traduits par leur code. Le texte du serveur n'est jamais affiché :
 * il est technique, et dans une seule langue. Un code inconnu donne un message général.
 */
import { tr } from "@/i18n";

const ALIASES: Record<string, string> = {
  email_exists: "user_already_exists",
  session_not_found: "session_expired",
  refresh_token_not_found: "session_expired",
  refresh_token_already_used: "session_expired",
  validation_failed: "invalid_input",
  email_address_invalid: "invalid_input",
  over_email_send_rate_limit: "over_request_rate_limit",
  email_address_not_authorized: "email_unavailable",
  email_provider_disabled: "email_unavailable",
  otp_expired: "link_expired",
  mfa_challenge_expired: "mfa_verification_failed",
  mfa_totp_enroll_not_enabled: "mfa_unavailable",
  mfa_totp_verify_not_enabled: "mfa_unavailable",
};
const KNOWN = new Set([
  "invalid_credentials", "email_not_confirmed", "user_banned", "over_request_rate_limit", "user_already_exists", "signup_disabled",
  "same_password", "current_password_required", "current_password_invalid", "password_managed_by_company", "directory_not_linked", "directory_unavailable", "directory_refused", "directory_not_found", "session_login_no_ticket", "session_login_refused", "session_login_unavailable", "session_expired", "link_expired", "invalid_input", "email_unavailable", "reauthentication_needed",
  "mfa_verification_failed", "insufficient_aal", "mfa_unavailable", "mfa_locked", "mfa_ip_address_mismatch",
]);

interface AuthErrorLike { code?: string; name?: string; status?: number; message?: string; reasons?: string[] }

export function authErrorMessage(error: unknown, minLength = 12): string {
  const e = (error ?? {}) as AuthErrorLike;
  if (e.name === "AuthRetryableFetchError" || e.status === 0) return tr("auth:service_unreachable");
  if (e.code === "weak_password") {
    const reason = e.reasons?.[0];
    if (reason === "too_short" || reason === "length") return tr("auth:policy.too_short", { min: minLength });
    if (reason === "too_long" || reason === "contains_email") return tr(`auth:policy.${reason}`);
    return tr("auth:policy.too_common");
  }
  // Sans code (ancien format de réponse), seul le refus d'identifiants se reconnaît à son texte.
  const code = e.code ? ALIASES[e.code] ?? e.code : /invalid login/i.test(e.message ?? "") ? "invalid_credentials" : "";
  return tr(KNOWN.has(code) ? `auth:errors.${code}` : "auth:errors.unknown");
}
