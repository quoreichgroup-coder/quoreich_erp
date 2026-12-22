import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { appConfirm } from "@/lib/app-dialogs";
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
 * Saisie détectée par les événements qui remontent de la zone (les portails React compris) : aucun formulaire n'a à
 * déclarer son état. Un champ touché puis remis à sa valeur compte encore comme saisie : mieux vaut une question de trop.
 */
function useTouched() {
  const [touched, setTouched] = useState(false);
  const mark = useCallback(() => setTouched(true), []);
  const reset = useCallback(() => setTouched(false), []);
  const onClickCapture = useCallback((event: ReactMouseEvent) => {
    if ((event.target as Element).closest?.(TOGGLES)) setTouched(true);
  }, []);
  return { touched, reset, zone: { onInput: mark, onChange: mark, onClickCapture } };
}

const CloseContext = createContext<{ request: () => void; busy: boolean }>({ request: () => {}, busy: false });

/** Fenêtre de saisie : `onClose` n'est appelé qu'après confirmation si quelque chose a été saisi, jamais pendant l'envoi. */
export function GuardedDialog({ busy = false, onClose, children }: { busy?: boolean; onClose: () => void; children: ReactNode }) {
  const { touched, zone } = useTouched();
  useUnsaved(touched, "dialog");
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
  return <div className="contents" {...zone}>
    <CloseContext.Provider value={{ request, busy }}>
      <Dialog open onOpenChange={(next) => { if (!next) request(); }}>{children}</Dialog>
    </CloseContext.Provider>
  </div>;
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
export function UnsavedZone({ version, children }: { version: string | number; children: ReactNode }) {
  const { touched, reset, zone } = useTouched();
  useUnsaved(touched, "page");
  const [shown, setShown] = useState(version);
  if (!touched && shown !== version) setShown(version);
  return <div className="contents" {...zone}>
    <ZoneContext.Provider value={{ saved: reset }}><Fragment key={shown}>{children}</Fragment></ZoneContext.Provider>
  </div>;
}
