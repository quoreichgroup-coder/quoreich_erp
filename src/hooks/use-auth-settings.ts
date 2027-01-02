import { useQuery } from "@tanstack/react-query";
import type { SsoChoice } from "@/lib/mfa";
import { apiBaseUrl, isApiEnabled } from "@/api/client";

/** Même valeur que l'API sur site (qerp.identity.password-min-length). */
export const PASSWORD_MIN_LENGTH = 12;

export interface AuthSettings {
  /** Faux : l'inscription demande un code d'invitation. */
  openSignup: boolean;
  /** Faux : aucun e-mail de réinitialisation, c'est l'administrateur de la société qui dépanne. */
  emailRecovery: boolean;
  passwordMinLength: number;
  /** Un annuaire d'entreprise est actif : l'identifiant peut être un nom d'utilisateur. */
  directory?: boolean;
  /** La session Windows ou Linux de l'ordinateur ouvre QERP. */
  sessionLogin?: boolean;
  /** Connexion avec le compte de l'entreprise (Microsoft, Google…) : connexions à proposer, ou code de la société à saisir. */
  sso?: { by_code: boolean; choices: SsoChoice[] } | null;
  /** Clés d'accès (empreinte, visage, clé de sécurité) installées. */
  passkeys?: boolean;
}

const CLOUD: AuthSettings = { openSignup: true, emailRecovery: true, passwordMinLength: PASSWORD_MIN_LENGTH, sso: { by_code: true, choices: [] },
  // Fonction « passkeys » à installer : le bouton n'apparaît qu'une fois annoncé.
  passkeys: import.meta.env.VITE_QERP_PASSKEYS === "on" };
const ON_SITE: AuthSettings = { openSignup: false, emailRecovery: false, passwordMinLength: PASSWORD_MIN_LENGTH };

/** Ce que l'installation sait faire à la connexion. Dans le nuage, valeurs fixes ; sur site, réglages publics de l'API. */
export function useAuthSettings(): AuthSettings {
  const { data } = useQuery({
    queryKey: ["auth-settings"],
    enabled: isApiEnabled(),
    retry: false,
    staleTime: Infinity,
    queryFn: async (): Promise<AuthSettings> => {
      const r = await fetch(`${apiBaseUrl()}/auth/v1/settings`);
      if (!r.ok) throw new Error(String(r.status));
      const s = await r.json() as { disable_signup?: boolean; email_recovery?: boolean; password_min_length?: number; directory?: boolean; session_login?: boolean; sso?: AuthSettings["sso"]; passkeys?: boolean };
      return { openSignup: !s.disable_signup, emailRecovery: Boolean(s.email_recovery), passwordMinLength: s.password_min_length ?? PASSWORD_MIN_LENGTH, directory: Boolean(s.directory), sessionLogin: Boolean(s.session_login), sso: s.sso, passkeys: s.passkeys };
    },
  });
  return data ?? (isApiEnabled() ? ON_SITE : CLOUD);
}
