import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
export function TextField({ id, label, value, onChange, type = "text", required, disabled, min, step }: {
  id: string; label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean;
  disabled?: boolean; min?: string; step?: string;
}) {
  return <div className="space-y-1">
    <Label htmlFor={id}>{label}{required ? " *" : ""}</Label>
    <Input id={id} type={type} value={value} disabled={disabled} min={min} step={step} onChange={(e) => onChange(e.target.value)} />
  </div>;
}

export function FormDialog({ title, busy, canSubmit, onClose, onSubmit, children, submitLabel = tr("maintenance:messages.enregistrer") }: {
  title: string; busy: boolean; canSubmit: boolean; onClose: () => void; onSubmit: () => void; children: ReactNode; submitLabel?: string;
}) {
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      <div className="space-y-3">{children}</div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:forms.annuler")}</GuardedCancel>
        <Button disabled={busy || !canSubmit} onClick={onSubmit}>{submitLabel}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
