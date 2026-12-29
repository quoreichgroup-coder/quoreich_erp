/** Quitter la note ouverte : l'éditeur monté peut retenir la fermeture tant que son texte n'est pas enregistré. */
type Guard = (then: () => void) => void;
interface OpenNote { unsaved: () => boolean; flush: () => Promise<void> }
let guard: Guard | null = null;
let note: OpenNote | null = null;

export function setLeaveGuard(next: Guard, open: OpenNote): () => void {
  guard = next;
  note = open;
  return () => { if (guard === next) { guard = null; note = null; } };
}
/** Texte de la note ouverte que le serveur n'a pas encore confirmé. */
export const noteUnsaved = () => note?.unsaved() ?? false;
export const flushNote = async () => { await note?.flush(); };
/** Exécute `then` aussitôt si rien n'est en attente, sinon après l'enregistrement ou l'accord de la personne. */
export const leaveNote: Guard = (then) => { if (guard) guard(then); else then(); };
