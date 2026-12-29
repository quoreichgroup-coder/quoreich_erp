import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { deleteNote, saveNote } from "@/hooks/use-smart-notes";
import { tr } from "@/i18n";
import { newUuid } from "@/lib/uuid";
import { draftOf, EMPTY_DRAFT, isBlank, isConflict, isMissing, type NoteDraft, type SmartNote } from "@/lib/smart-notes";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
export const AUTOSAVE_MS = 800;
const HISTORY_MAX = 100;

/**
 * Édition d'une note avec sauvegarde automatique : une seule requête à la fois, chacune sur la version confirmée par la
 * précédente. « Enregistré » ne s'affiche qu'après la réponse du serveur ; en cas d'échec ou de conflit, le texte reste à
 * l'écran et rien n'est écrasé. L'identifiant d'une note neuve et la marque de l'éditeur viennent d'ici (V577) : renvoyer
 * une sauvegarde dont la réponse s'est perdue ne crée ni doublon ni faux conflit. Monter un éditeur par note (`key`).
 */
export function useNoteEditor(note: SmartNote | null, module: string, ownerId: string, onSaved: () => void) {
  const [draft, setDraft] = useState<NoteDraft>(note ? draftOf(note) : EMPTY_DRAFT);
  const [state, setState] = useState<SaveState>(note ? "saved" : "idle");
  const [error, setError] = useState<unknown>(null);
  const [history, setHistory] = useState({ undo: 0, redo: 0 });

  const live = useRef({ draft, server: note as { id: string; version: number } | null, newId: newUuid(), editor: newUuid(), seq: 0, unsure: false, dirty: false, conflict: false, past: [] as NoteDraft[], future: [] as NoteDraft[], editedAt: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const failure = useRef<unknown>(null);
  const running = useRef<Promise<void> | null>(null);
  const context = useRef({ module, ownerId, onSaved });
  useEffect(() => { context.current = { module, ownerId, onSaved }; });

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    if (running.current) return running.current;
    const l = live.current;
    const run = async () => {
      while (l.dirty && !l.conflict) {
        if (!l.server && !l.unsure && isBlank(l.draft)) { l.dirty = false; setState("idle"); return; }
        l.dirty = false;
        setState("saving");
        failure.current = null;
        setError(null);
        try {
          const saved = await saveNote(context.current.module, context.current.ownerId, l.draft, l.server, { newId: l.newId, editor: l.editor, seq: ++l.seq });
          l.server = { id: saved.id, version: saved.version };
          l.unsure = false;
          if (!l.dirty) setState("saved");
          context.current.onSaved();
        } catch (e) {
          l.dirty = true;
          // Sans code de refus (réseau coupé), le serveur a peut-être enregistré : la réponse seule manque.
          if (!(e as { code?: unknown } | null)?.code) l.unsure = true;
          l.conflict = isConflict(e) || isMissing(e);
          failure.current = e;
          setError(e);
          setState(l.conflict ? "conflict" : "error");
          return;
        }
      }
    };
    running.current = run().finally(() => { running.current = null; });
    return running.current;
  }, []);

  const apply = useCallback((next: NoteDraft) => {
    const l = live.current;
    l.draft = next;
    l.dirty = true;
    setDraft(next);
    setHistory({ undo: l.past.length, redo: l.future.length });
    if (l.conflict) return;
    setState("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, AUTOSAVE_MS);
  }, [flush]);

  /** `typing` : une frappe continue ne forme qu'une étape d'annulation. */
  const change = useCallback((patch: Partial<NoteDraft>, typing = false) => {
    const l = live.current;
    const now = Date.now();
    if (!typing || now - l.editedAt > AUTOSAVE_MS || !l.past.length) l.past = [...l.past.slice(1 - HISTORY_MAX), l.draft];
    l.editedAt = typing ? now : 0;
    l.future = [];
    apply({ ...l.draft, ...patch });
  }, [apply]);

  const step = useCallback((from: "past" | "future", to: "past" | "future") => {
    const l = live.current;
    const target = l[from].at(-1);
    if (!target) return;
    l[from] = l[from].slice(0, -1);
    l[to] = [...l[to], l.draft];
    l.editedAt = 0;
    apply(target);
  }, [apply]);

  /** Conflit : garder ce texte dans une nouvelle note, la version du serveur reste intacte. */
  const saveAsNew = useCallback(() => {
    const l = live.current;
    l.server = null;
    l.newId = newUuid();
    l.unsure = false;
    l.conflict = false;
    l.dirty = true;
    void flush();
  }, [flush]);

  /** Texte pas encore confirmé par le serveur. */
  const unsaved = useCallback(() => live.current.dirty || running.current !== null, []);
  const discard = useCallback(() => { clearTimeout(timer.current); live.current.dirty = false; }, []);

  const remove = useCallback(async () => {
    const l = live.current;
    clearTimeout(timer.current);
    await running.current;
    // Réponse perdue : renvoyer la sauvegarde dit si la note existe et à quelle version, avant de la supprimer.
    if (l.unsure && !l.conflict) {
      l.dirty = true;
      await flush();
      if (l.dirty && !isMissing(failure.current)) throw failure.current;
    }
    if (isMissing(failure.current)) l.server = null; // déjà supprimée ailleurs
    if (l.server) await deleteNote(context.current.module, context.current.ownerId, l.server);
    l.dirty = false;
    context.current.onSaved();
  }, [flush]);

  // Fermeture du panneau, autre note ou autre écran : ce qui reste à enregistrer part aussitôt.
  useEffect(() => {
    const l = live.current;
    const leaving = (event: BeforeUnloadEvent) => { if (l.dirty || running.current) { void flush(); event.preventDefault(); } };
    window.addEventListener("beforeunload", leaving);
    return () => {
      window.removeEventListener("beforeunload", leaving);
      void flush().then(() => { if (l.dirty) toast.error(tr("notes:not_saved_on_leave")); });
    };
  }, [flush]);

  return {
    draft, state, error, change, flush, saveAsNew, discard, unsaved, remove,
    undo: () => step("past", "future"), redo: () => step("future", "past"),
    canUndo: history.undo > 0, canRedo: history.redo > 0,
  };
}
