import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CustomerFields } from "@/components/crm/CustomerFields";
import { useProposeCustomer, type CrmContact, type CustomerDraft } from "@/hooks/use-crm-data";

/** Le contact fournit la fiche client : l'utilisateur relit, complète et envoie à la validation. */
export function ProposeCustomerDialog({ contact, onClose }: { contact: CrmContact; onClose: (sent: boolean) => void }) {
  const { t } = useTranslation(["crm", "common"]);
  const propose = useProposeCustomer();
  const [draft, setDraft] = useState<CustomerDraft>({
    name: contact.company?.trim() || contact.full_name, email: contact.email ?? "", phone: contact.phone ?? "", address: "", tax_id: "", note: "",
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(false); }}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-lg max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-sm">{t("crm:customer.propose_title")}</DialogTitle>
          <DialogDescription className="text-xs">{t("crm:customer.propose_help")}</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          if (draft.name.trim() && !propose.isPending) propose.mutate({ contactId: contact.id, data: draft }, { onSuccess: () => onClose(true) });
        }}>
          <CustomerFields value={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
          <div className="space-y-1">
            <Label htmlFor="crm-propose-note" className="text-[11px]">{t("crm:customer.note")}</Label>
            <Input id="crm-propose-note" value={draft.note} maxLength={500} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} className="h-8 text-xs" />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onClose(false)}>{t("common:actions.cancel")}</Button>
            <Button type="submit" size="sm" disabled={!draft.name.trim() || propose.isPending}>{t("crm:customer.send")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
