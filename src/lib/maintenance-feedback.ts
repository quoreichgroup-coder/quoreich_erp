import { toast } from "sonner";

/**
 * Messages des écritures de la Maintenance (revue UX R2).
 * - succès : le toast nomme la pièce touchée (numéro d'ordre ou d'avis, code d'emplacement…) quand la réponse la donne ;
 * - refus : le message reste aussi dans la fenêtre de saisie ouverte, là où l'utilisateur regarde, jusqu'à la tentative suivante.
 */
let dialogError: string | null = null;
const listeners = new Set<() => void>();

function setDialogError(message: string | null) {
  if (dialogError === message) return;
  dialogError = message;
  listeners.forEach((listener) => listener());
}

/** Abonnement pour `useSyncExternalStore` : le dernier refus, à afficher dans la fenêtre ouverte. */
export const dialogErrorStore = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  get: () => dialogError,
};

/** Nouvelle tentative, fenêtre ouverte ou fermée : l'ancien refus ne vaut plus. */
export const clearDialogError = () => setDialogError(null);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Numéro ou code de la pièce renvoyée par la base (`{ order: { number } }`, `{ location: { code } }`…), s'il y en a un seul. */
export function replyReference(reply: unknown): string | undefined {
  if (!isRecord(reply)) return undefined;
  const found = Object.values(reply).filter(isRecord)
    .map((row) => (typeof row.number === "string" && row.number ? row.number : typeof row.code === "string" && row.code ? row.code : undefined))
    .filter((ref): ref is string => ref !== undefined);
  return found.length === 1 ? found[0] : undefined;
}

/** Toast de succès ; la pièce est en seconde ligne, le libellé d'origine reste intact. */
export function notifyDone(done: string | undefined, reply?: unknown) {
  clearDialogError();
  if (!done) return;
  const reference = replyReference(reply);
  toast.success(done, reference ? { description: reference } : undefined);
}

/** Refus déjà annoncé par un autre toast (actions groupées) : seulement dans la fenêtre ouverte. */
export const keepDialogError = (message: string) => setDialogError(message);

/** Toast de refus, et le même message gardé pour la fenêtre ouverte. */
export function notifyRefused(message: string) {
  setDialogError(message);
  toast.error(message);
}
