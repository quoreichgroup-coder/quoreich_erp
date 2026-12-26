import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  open: boolean; onClose: () => void; onCreated: (id: string) => void; returnFocusRef: React.RefObject<HTMLButtonElement | null>;
  create: { mutate: (description: string, options: { onSuccess: (batch: { id: string }) => void }) => void; isPending: boolean };
  labels: { title: string; hint: string; description: string; placeholder: string; cancel: string; create: string };
};

/** Nommer un lot de saisie : le même geste pour les factures et pour les écritures. */
export function NewBatchDialog({ open, onClose, onCreated, returnFocusRef, create, labels }: Props) {
  const [description, setDescription] = useState("");
  const submit = () => create.mutate(description.trim(), { onSuccess: (b) => { setDescription(""); onClose(); onCreated(b.id); } });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent returnFocusRef={returnFocusRef} className="max-w-md">
        <DialogHeader><DialogTitle className="text-sm">{labels.title}</DialogTitle>
          <DialogDescription className="text-xs">{labels.hint}</DialogDescription></DialogHeader>
        <form id="new-entry-batch" className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); if (description.trim() && !create.isPending) submit(); }}>
          <Label htmlFor="entry-batch-description" className="text-xs">{labels.description}</Label>
          <Input id="entry-batch-description" maxLength={200} value={description} placeholder={labels.placeholder} onChange={(e) => setDescription(e.target.value)} />
        </form>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{labels.cancel}</Button>
          <Button type="submit" form="new-entry-batch" size="sm" disabled={!description.trim() || create.isPending}>{labels.create}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
