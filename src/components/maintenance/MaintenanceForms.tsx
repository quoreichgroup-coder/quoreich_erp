import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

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
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent className={cn("max-h-[90vh] overflow-y-auto", aside && "lg:max-w-5xl")}>
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      {aside ? <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">{children}</div>
        <div className="min-w-0 max-lg:border-t max-lg:pt-4">{aside}</div>
      </div> : <div className="space-y-3">{children}</div>}
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:forms.annuler")}</GuardedCancel>
        {secondary && <Button variant="outline" disabled={busy || !canSubmit} onClick={secondary.onClick}>{secondary.label}</Button>}
        <Button disabled={busy || !canSubmit} onClick={onSubmit}>{submitLabel}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
