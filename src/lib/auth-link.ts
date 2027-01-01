/**
 * Lien reçu par e-mail (mot de passe oublié, confirmation d'adresse). Supabase renvoie le navigateur avec la session, ou
 * l'erreur, dans le fragment de l'adresse, puis l'efface dès qu'il a répondu — parfois avant l'affichage de l'écran, qui
 * croyait alors le lien invalide. Le fragment est donc lu une fois, au chargement de l'application, avant toute attente.
 */
export interface AuthLink {
  /** Jeton d'un lien « mot de passe oublié » : la session n'est en réinitialisation que si elle porte ce jeton. */
  recoveryToken: string | null;
  /** Code d'erreur du lien (expiré, déjà utilisé). */
  error: string | null;
}

export function readAuthLink(hash: string, search = ""): AuthLink {
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const query = new URLSearchParams(search);
  return {
    recoveryToken: fragment.get("type") === "recovery" ? fragment.get("access_token") : null,
    error: fragment.get("error_code") ?? fragment.get("error") ?? query.get("error_code"),
  };
}

const initial: AuthLink = typeof window === "undefined"
  ? { recoveryToken: null, error: null }
  : readAuthLink(window.location.hash, window.location.search);

export const linkRecoveryToken = (): string | null => initial.recoveryToken;

/** Le lien a servi : la même session n'est plus en réinitialisation. */
export function consumeRecoveryLink(): void { initial.recoveryToken = null; }

/** Erreur du lien ayant ouvert l'application, à annoncer une seule fois. */
export const linkError = (): string | null => initial.error;
export function clearLinkError(): void {
  if (!initial.error) return;
  initial.error = null;
  window.history.replaceState(window.history.state, "", window.location.pathname);
}

/** Réinitialisation en cours : gardée pour cet onglet, pour survivre à un rechargement de la page. */
const KEY = "qerp-password-recovery";
export function recoveryUser(): string | null {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}
export function setRecoveryUser(userId: string | null): void {
  try { if (userId) sessionStorage.setItem(KEY, userId); else sessionStorage.removeItem(KEY); } catch { /* stockage refusé */ }
}

function claim(accessToken: string | undefined, name: string): boolean {
  try {
    const payload = (accessToken ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload))[name] === true;
  } catch { return false; }
}

/** Jeton d'une session ouverte avec un mot de passe provisoire (API sur site) : elle ne sert qu'à le remplacer. */
export const mustChangePassword = (accessToken: string | undefined): boolean => claim(accessToken, "qerp_password_change");

/** Jeton d'une session ouverte par un lien « mot de passe oublié » (API sur site), y compris dans un autre onglet. */
export const isRecoverySession = (accessToken: string | undefined): boolean => claim(accessToken, "qerp_recovery");
