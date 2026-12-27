import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { DialogOverlay, DialogPortal } from "@/components/ui/dialog";
import { captureFocusOrigin, restoreFocus } from "@/lib/focus-return";
import { appConfirm } from "@/lib/app-dialogs";
import { tr } from "@/i18n";
import { cn } from "@/lib/utils";

const TOGGLES = '[role="switch"],[role="checkbox"],[role="radio"],[role="option"]';
const SIZES = { form: "sm:max-w-xl", document: "sm:max-w-2xl lg:max-w-4xl", wide: "sm:max-w-2xl lg:max-w-6xl" };

interface SidePanelContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  /** `form` : fiche simple ; `document` : pièce avec lignes ; `wide` : état ou relevé. */
  size?: keyof typeof SIZES;
  /** Consultation avec des filtres : fermer ne demande rien, il n'y a pas de saisie à perdre. */
  readOnly?: boolean;
}

/**
 * Panneau à droite de la liste, à placer dans `<Dialog>` à la place de `DialogContent` (même en-tête, même pied).
 * Règle : une pièce ou une fiche, consultée ou saisie, s'ouvre en panneau ; une confirmation, un motif ou une décision
 * courte reste une fenêtre. Le titre et les boutons restent visibles, seul le contenu défile. Plein écran au téléphone.
 * Échap, le clic à côté et la croix demandent confirmation dès qu'une valeur a été saisie.
 */
export const SidePanelContent = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Content>, SidePanelContentProps>(
  ({ className, children, returnFocusRef, size = "document", readOnly = false, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown, onInteractOutside, ...props }, ref) => {
    const origin = React.useRef<HTMLElement | null>(null);
    const close = React.useRef<HTMLButtonElement>(null);
    const touched = React.useRef(false);
    const asking = React.useRef(false);
    const touch = () => { touched.current = true; };
    const leave = (event: { preventDefault: () => void; defaultPrevented?: boolean }) => {
      if (event.defaultPrevented) return;
      if (asking.current) { event.preventDefault(); return; }
      if (readOnly || !touched.current) return;
      event.preventDefault();
      asking.current = true;
      void appConfirm(tr("common:side_panel.unsaved")).then((yes) => {
        asking.current = false;
        if (!yes) return;
        touched.current = false;
        close.current?.click();
      });
    };
    return <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content ref={ref} data-side-panel="" aria-describedby={undefined}
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex h-dvh w-full max-w-full flex-col gap-4 overflow-y-auto overscroll-contain border-l bg-background px-4 pb-4 text-sm shadow-lg duration-200 sm:px-6",
          "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
          "[&>[data-slot=dialog-header]]:sticky [&>[data-slot=dialog-header]]:top-0 [&>[data-slot=dialog-header]]:z-20 [&>[data-slot=dialog-header]]:-mx-4 [&>[data-slot=dialog-header]]:shrink-0 [&>[data-slot=dialog-header]]:border-b [&>[data-slot=dialog-header]]:bg-background [&>[data-slot=dialog-header]]:py-4 [&>[data-slot=dialog-header]]:pl-4 [&>[data-slot=dialog-header]]:pr-14 sm:[&>[data-slot=dialog-header]]:-mx-6 sm:[&>[data-slot=dialog-header]]:pl-6",
          "[&_[data-slot=dialog-footer]]:sticky [&_[data-slot=dialog-footer]]:-bottom-4 [&_[data-slot=dialog-footer]]:z-20 [&_[data-slot=dialog-footer]]:-mx-4 [&_[data-slot=dialog-footer]]:-mb-4 [&_[data-slot=dialog-footer]]:mt-auto [&_[data-slot=dialog-footer]]:shrink-0 [&_[data-slot=dialog-footer]]:border-t [&_[data-slot=dialog-footer]]:bg-background [&_[data-slot=dialog-footer]]:px-4 [&_[data-slot=dialog-footer]]:py-3 sm:[&_[data-slot=dialog-footer]]:-mx-6 sm:[&_[data-slot=dialog-footer]]:px-6",
          // Au téléphone, les boutons du pied tiennent sur une ligne : la saisie garde la hauteur de l'écran.
          "max-sm:[&_[data-slot=dialog-footer]]:flex-row max-sm:[&_[data-slot=dialog-footer]]:flex-wrap max-sm:[&_[data-slot=dialog-footer]]:gap-2 max-sm:[&_[data-slot=dialog-footer]]:space-x-0 max-sm:[&_[data-slot=dialog-footer]>*]:m-0 max-sm:[&_[data-slot=dialog-footer]>*]:flex-1 max-sm:[&_[data-slot=dialog-footer]>*]:px-3",
          SIZES[size], className)}
        onInput={touch} onChange={touch} onClickCapture={(event) => { if ((event.target as Element).closest?.(TOGGLES)) touch(); }}
        onEscapeKeyDown={(event) => { onEscapeKeyDown?.(event); leave(event); }}
        onInteractOutside={(event) => { onInteractOutside?.(event); leave(event); }}
        onOpenAutoFocus={(event) => { origin.current = captureFocusOrigin(); onOpenAutoFocus?.(event); }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (!event.defaultPrevented && restoreFocus(returnFocusRef?.current ?? null, origin.current)) event.preventDefault();
        }}
        {...props}>
        <DialogPrimitive.Close ref={close} tabIndex={-1} aria-hidden className="hidden" />
        <button type="button" onClick={(event) => { leave(event); if (!event.defaultPrevented) close.current?.click(); }}
          className="fixed right-2 top-2 z-30 flex size-11 items-center justify-center rounded-md opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-4 w-4" /><span className="sr-only">{tr("common:side_panel.close")}</span>
        </button>
        {children}
      </DialogPrimitive.Content>
    </DialogPortal>;
  });
SidePanelContent.displayName = "SidePanelContent";
