import type { ReactNode, RefObject } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { restoreFocus } from "@/lib/focus-return";

/** Validation d'une nomenclature, d'une gamme ou d'une version : panneau à droite, titre et boutons toujours visibles. */
export function ProductionReviewPanel({ title, description, pending, returnFocusRef, onClose, footer, children }: {
  title: string; description: string; pending: boolean; returnFocusRef: RefObject<HTMLButtonElement | null>; onClose: () => void; footer: ReactNode; children: ReactNode;
}) {
  return <Sheet open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <SheetContent className="flex w-full max-w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl" onEscapeKeyDown={e => { if (pending) e.preventDefault(); }}
      onPointerDownOutside={e => { if (pending) e.preventDefault(); }} onCloseAutoFocus={e => { if (restoreFocus(returnFocusRef.current, null)) e.preventDefault(); }}>
      <SheetHeader className="border-b px-6 py-4 pr-14 text-left max-sm:pl-4"><SheetTitle className="break-words">{title}</SheetTitle><SheetDescription>{description}</SheetDescription></SheetHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain break-words px-6 py-4 max-sm:px-4">{children}</div>
      <div className="flex flex-wrap justify-end gap-2 border-t bg-background px-6 py-3 max-sm:px-4 max-sm:[&>button]:min-h-11 max-sm:[&>button]:flex-1">{footer}</div>
    </SheetContent>
  </Sheet>;
}
