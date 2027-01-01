/**
 * Inactivité (V702). Les onglets d'un même navigateur partagent l'heure de la dernière activité de la session. Le serveur applique
 * le même délai, avec deux minutes de marge : modifier cette valeur ne redonne donc pas l'accès aux données.
 */
export const ACTIVITY_KEY = "qerp-activity";
/** Avertissement affiché avant le verrouillage. */
export const WARNING_MS = 60_000;
/** Le serveur n'est prévenu qu'une fois par minute. */
export const TOUCH_MS = 60_000;

export type IdlePhase = "active" | "warning" | "locked";
export interface Activity { sid: string; at: number }

export function sessionId(accessToken: string | undefined): string | null {
  try {
    const payload = JSON.parse(atob((accessToken ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.session_id === "string" ? payload.session_id : null;
  } catch { return null; }
}

export function readActivity(): Activity | null {
  try {
    const value = JSON.parse(localStorage.getItem(ACTIVITY_KEY) ?? "null");
    return typeof value?.sid === "string" && Number.isFinite(value.at) ? value : null;
  } catch { return null; }
}

export function writeActivity(sid: string, at = Date.now()): void {
  try { localStorage.setItem(ACTIVITY_KEY, JSON.stringify({ sid, at })); } catch { /* stockage refusé : le serveur décide */ }
}

/** Session à reprendre tout de suite (délai du fournisseur de l'entreprise passé) : même écran verrouillé, saisie gardée. */
export const expireActivity = (sid: string) => writeActivity(sid, 0);

export function idlePhase(at: number, minutes: number, now = Date.now()): IdlePhase {
  const left = at + minutes * 60_000 - now;
  return left <= 0 ? "locked" : left <= WARNING_MS ? "warning" : "active";
}
