import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { appConfirm } from "@/lib/app-dialogs";
import { clearDialogError, dialogErrorStore } from "@/lib/maintenance-feedback";
import { tr } from "@/i18n";

/**
 * Garantie de sauvegarde (revue UX R1) : une saisie non enregistrée n'est jamais perdue sans avertissement.
 * - fenêtre : fermer (bouton, Échap, clic à côté) demande confirmation, et rien ne ferme pendant l'envoi ;
 * - page : quitter par un lien de l'application demande confirmation ;
 * - onglet du navigateur : recharger ou fermer déclenche l'avertissement du navigateur.
 * Le bouton Retour du navigateur n'est pas intercepté (l'application n'utilise pas de routeur de données).
 */
type Kind = "dialog" | "page";
const open: Record<Kind, number> = { dialog: 0, page: 0 };
let bypass = false;

const warnOnUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };

/** Lien interne cliqué alors qu'une page a une saisie en cours : demander avant de laisser la navigation se faire. */
const guardLink = (event: MouseEvent) => {
  if (bypass || open.page === 0 || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
  const to = new URL(anchor.href, window.location.href);
  if (to.origin !== window.location.origin) return; // sortie du site : l'avertissement du navigateur s'en charge
  if (to.pathname === window.location.pathname && to.search === window.location.search) return;
  event.preventDefault();
  event.stopPropagation();
  void appConfirm(tr("maintenance:unsaved.leave_page")).then((leave) => {
    if (!leave) return;
    bypass = true;
    try { anchor.click(); } finally { bypass = false; }
  });
};

/** Avant de quitter un écran par un bouton (retour à la liste…) : vrai s'il n'y a pas de saisie de page, ou après accord. */
export async function confirmLeavePage(): Promise<boolean> {
  return open.page === 0 || appConfirm(tr("maintenance:unsaved.leave_page"));
}

function register(kind: Kind) {
  if (open.dialog + open.page === 0) {
    window.addEventListener("beforeunload", warnOnUnload);
    document.addEventListener("click", guardLink, true);
  }
  open[kind] += 1;
  return () => {
    open[kind] -= 1;
    if (open.dialog + open.page === 0) {
      window.removeEventListener("beforeunload", warnOnUnload);
      document.removeEventListener("click", guardLink, true);
    }
  };
}

function useUnsaved(dirty: boolean, kind: Kind) {
  useEffect(() => (dirty ? register(kind) : undefined), [dirty, kind]);
}

/** Les composants Radix hors formulaire n'émettent pas d'événement « change » : leur clic vaut modification. */
const TOGGLES = '[role="switch"],[role="checkbox"],[role="radio"],[role="option"]';

/**
 * Saisie détectée par les événements du navigateur, sans que chaque formulaire déclare son état. Un champ touché puis
 * remis à sa valeur compte encore comme saisie : mieux vaut une question de trop.
 */
function useTouched(inside: (target: Element) => boolean) {
  const [touched, setTouched] = useState(false);
  const within = useRef(inside);
  within.current = inside;
  useEffect(() => {
    const typed = (event: Event) => { if (event.target instanceof Element && within.current(event.target)) setTouched(true); };
    const clicked = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(TOGGLES) && within.current(event.target)) setTouched(true);
    };
    // En phase de remontée, donc après React : marquer avant lui lui faisait perdre la valeur tapée.
    document.addEventListener("input", typed);
    document.addEventListener("change", typed);
    document.addEventListener("click", clicked);
    return () => {
      document.removeEventListener("input", typed);
      document.removeEventListener("change", typed);
      document.removeEventListener("click", clicked);
    };
  }, []);
  return { touched, touch: useCallback(() => setTouched(true), []), reset: useCallback(() => setTouched(false), []) };
}

const TouchContext = createContext<() => void>(() => {});
/** Pour une valeur écrite dans la fenêtre sans frappe (résultat inséré) : elle compte comme une saisie à enregistrer. */
export const useMarkUnsaved = () => useContext(TouchContext);

const CloseContext = createContext<{ request: () => void; busy: boolean }>({ request: () => {}, busy: false });

/** Fenêtre de saisie : `onClose` n'est appelé qu'après confirmation si quelque chose a été saisi, jamais pendant l'envoi. */
export function GuardedDialog({ busy = false, onClose, children }: { busy?: boolean; onClose: () => void; children: ReactNode }) {
  // Une fenêtre de saisie est modale : toute saisie dans une fenêtre (la question de confirmation n'en est pas une) est la sienne.
  const { touched, touch } = useTouched((target) => target.closest('[role="dialog"]') !== null);
  useUnsaved(touched, "dialog");
  // Un refus affiché appartient à la fenêtre qui l'a reçu : une fenêtre qui s'ouvre ou se ferme repart sans message.
  useEffect(() => { clearDialogError(); return clearDialogError; }, []);
  // La fenêtre de confirmation est « à côté » de celle-ci : ses clics ne doivent pas relancer une fermeture.
  const asking = useRef(false);
  const request = useCallback(() => {
    if (busy || asking.current) return;
    if (!touched) { onClose(); return; }
    asking.current = true;
    void appConfirm(tr("maintenance:unsaved.close_dialog")).then((leave) => {
      asking.current = false;
      if (leave) onClose();
    });
  }, [busy, touched, onClose]);
  return <CloseContext.Provider value={{ request, busy }}>
    <TouchContext.Provider value={touch}><Dialog open onOpenChange={(next) => { if (!next) request(); }}>{children}</Dialog></TouchContext.Provider>
  </CloseContext.Provider>;
}

/** Dernier refus de la base, dans la fenêtre : le toast seul disparaît et se lit loin du champ à corriger. */
export function DialogError() {
  const message = useSyncExternalStore(dialogErrorStore.subscribe, dialogErrorStore.get);
  return message ? <p role="alert" data-testid="eam-dialog-error" className="rounded-md border border-destructive/40 p-2 text-sm text-destructive">{message}</p> : null;
}

/** Bouton « Annuler » d'une fenêtre gardée : même chemin que Échap ou le clic à côté. */
export function GuardedCancel({ children }: { children: ReactNode }) {
  const { request, busy } = useContext(CloseContext);
  return <Button variant="outline" disabled={busy} onClick={request}>{children}</Button>;
}

const ZoneContext = createContext<{ saved: () => void }>({ saved: () => {} });
/** À appeler après un enregistrement réussi : la zone redevient « sans saisie ». */
export const useUnsavedZone = () => useContext(ZoneContext);

/**
 * Formulaire posé dans une page. Tant qu'il porte une saisie, un changement de `version` (autre carte enregistrée,
 * rechargement) ne le remonte pas : la saisie reste. Sans saisie, il se remonte pour afficher les valeurs à jour.
 */
export function UnsavedZone({ version, className = "contents", children }: { version: string | number; className?: string; children: ReactNode }) {
  const zone = useRef<HTMLDivElement>(null);
  const { touched, reset } = useTouched((target) => zone.current?.contains(target) === true);
  useUnsaved(touched, "page");
  const [shown, setShown] = useState(version);
  if (!touched && shown !== version) setShown(version);
  // « contents » convient dans une grille ; dans un parent à marges entre enfants, passer une classe de bloc.
  return <div ref={zone} className={className}>
    <ZoneContext.Provider value={{ saved: reset }}><Fragment key={shown}>{children}</Fragment></ZoneContext.Provider>
  </div>;
}
