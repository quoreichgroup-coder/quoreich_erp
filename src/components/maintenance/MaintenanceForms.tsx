import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
import { cn } from "@/lib/utils";
export function TextField({ id, label, value, onChange, type = "text", required, disabled, min, step, placeholder }: {
  id: string; label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean;
  disabled?: boolean; min?: string; step?: string; placeholder?: string;
}) {
  return <div className="space-y-1">
    <Label htmlFor={id}>{label}{required ? " *" : ""}</Label>
    <Input id={id} type={type} value={value} disabled={disabled} min={min} step={step} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  </div>;
}

/**
 * Code d'une donnée de base (V484) : la base l'attribue selon « Paramètres → Numérotation des pièces ». Sans `onChange`,
 * il ne se saisit pas ; avec, il reste facultatif pour les données que la société nomme parfois elle-même.
 */
export function CodeField({ id, code, value = "", onChange }: { id: string; code?: string; value?: string; onChange?: (value: string) => void }) {
  if (code) return <TextField id={id} label={tr("maintenance:codes.code")} value={code} onChange={() => undefined} disabled />;
  if (onChange) return <TextField id={id} label={tr("maintenance:codes.optional")} value={value} onChange={onChange} placeholder={tr("maintenance:codes.placeholder")} />;
  return <p id={id} className="text-xs text-muted-foreground">{tr("maintenance:codes.automatic")}</p>;
}

export function FormDialog({ title, busy, canSubmit, onClose, onSubmit, children, submitLabel = tr("maintenance:messages.enregistrer"), secondary, aside }: {
  title: string; busy: boolean; canSubmit: boolean; onClose: () => void; onSubmit: () => void; children: ReactNode; submitLabel?: string;
  /** Seconde façon d'enregistrer la même saisie. */
  secondary?: { label: string; onClick: () => void };
  /** Résultat de la saisie, à côté du formulaire sur grand écran, dessous ailleurs. */
  aside?: ReactNode;
}) {
  return <SidePanel title={title} busy={busy} onClose={onClose} wide={Boolean(aside)} footer={<>
    {secondary && <Button variant="outline" disabled={busy || !canSubmit} onClick={secondary.onClick}>{secondary.label}</Button>}
    <Button disabled={busy || !canSubmit} onClick={onSubmit}>{submitLabel}</Button>
  </>}>
    {aside ? <div className="grid min-w-0 gap-6 lg:grid-cols-2">
      <div className="min-w-0 space-y-3">{children}</div>
      <div className="min-w-0 max-lg:border-t max-lg:pt-4">{aside}</div>
    </div> : children}
  </SidePanel>;
}

/**
 * Panneau de saisie, ouvert à droite de la liste : le titre et les boutons restent en place, seul le formulaire défile.
 * Il prend tout l'écran au téléphone. « Annuler », Échap et le clic à côté demandent confirmation après une saisie.
 */
export function SidePanel({ title, busy, onClose, children, footer, wide = false, cancelLabel = tr("maintenance:forms.annuler"), testId }: {
  title: ReactNode; busy: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; cancelLabel?: string; testId?: string;
}) {
  return <GuardedDialog busy={busy} onClose={onClose}>
    <SheetContent aria-describedby={undefined} data-testid={testId}
      className={cn("flex w-full max-w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl", wide && "sm:max-w-2xl lg:max-w-5xl")}>
      <SheetHeader className="border-b px-6 py-4 pr-14 text-left max-sm:pl-4 max-sm:pr-14"><SheetTitle className="break-words">{title}</SheetTitle></SheetHeader>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-6 py-4 max-sm:px-4">{children}</div>
      <div className="space-y-2 border-t bg-background px-6 py-3 max-sm:px-4">
        <DialogError />
        <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:min-h-11 max-sm:[&>button]:flex-1"><GuardedCancel>{cancelLabel}</GuardedCancel>{footer}</div>
      </div>
    </SheetContent>
  </GuardedDialog>;
}
