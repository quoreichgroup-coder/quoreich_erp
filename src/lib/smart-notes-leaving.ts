/** Quitter la note ouverte : l'éditeur monté peut retenir la fermeture tant que son texte n'est pas enregistré. */
type Guard = (then: () => void) => void;
let guard: Guard | null = null;

export function setLeaveGuard(next: Guard): () => void {
  guard = next;
  return () => { if (guard === next) guard = null; };
}
/** Exécute `then` aussitôt si rien n'est en attente, sinon après l'enregistrement ou l'accord de la personne. */
export const leaveNote: Guard = (then) => { if (guard) guard(then); else then(); };
