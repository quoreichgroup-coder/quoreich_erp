import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useMergeContacts, type CrmContact } from "@/hooks/use-crm-data";

/** Réunit plusieurs fiches de la même personne ; la fiche choisie garde ses valeurs et reçoit celles qui lui manquent. */
export function MergeContactsDialog({ contacts, customerName, onClose }: {
  contacts: CrmContact[];
  customerName: (id: string | null) => string;
  onClose: (merged: boolean) => void;
}) {
  const { t } = useTranslation(["crm", "common"]);
  const merge = useMergeContacts();
  // Proposée : la fiche déjà rattachée à un client, sinon la plus ancienne.
  const [keep, setKeep] = useState(() => [...contacts].sort((a, b) =>
    Number(Boolean(b.customer_id)) - Number(Boolean(a.customer_id)) || a.created_at.localeCompare(b.created_at))[0]?.id ?? "");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(false); }}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-lg max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-sm">{t("crm:merge.title", { n: contacts.length })}</DialogTitle>
          <DialogDescription className="text-xs">{t("crm:merge.help")}</DialogDescription>
        </DialogHeader>
        <RadioGroup value={keep} onValueChange={setKeep} aria-label={t("crm:merge.keep")} className="gap-2">
          {contacts.map((c) => (
            <div key={c.id} className="flex items-start gap-2 rounded border p-2">
              <RadioGroupItem value={c.id} id={`crm-merge-${c.id}`} className="mt-0.5" />
              <Label htmlFor={`crm-merge-${c.id}`} className="min-w-0 break-words text-xs font-normal">
                <span className="font-medium">{c.full_name}</span>
                <span className="block text-muted-foreground">{[c.email, c.phone, c.company, customerName(c.customer_id)].filter(Boolean).join(" · ") || "—"}</span>
              </Label>
            </div>
          ))}
        </RadioGroup>
        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={() => onClose(false)}>{t("common:actions.cancel")}</Button>
          <Button size="sm" disabled={!keep || merge.isPending}
            onClick={() => merge.mutate({ keep, others: contacts.filter((c) => c.id !== keep).map((c) => c.id) }, { onSuccess: () => onClose(true) })}>
            {t("crm:merge.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
