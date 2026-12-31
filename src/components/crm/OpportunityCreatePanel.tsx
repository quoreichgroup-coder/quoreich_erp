import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Textarea } from "@/components/ui/textarea";
import { useCrmContacts, useCrmLists, useUpsertOpportunity } from "@/hooks/use-crm-data";
import { currencyChoices, useExchangeRates } from "@/hooks/use-exchange-rates";
import { useLeave } from "@/hooks/use-leave";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";

/** Saisie d'une affaire ; montée à l'ouverture, donc toujours vide. */
export function OpportunityCreatePanel({ returnFocusRef, onClose }: { returnFocusRef: RefObject<HTMLElement | null>; onClose: () => void }) {
  const { t } = useTranslation(["crm", "common"]);
  const upsert = useUpsertOpportunity();
  const { data: contacts = [] } = useCrmContacts();
  const { openStages, probability: stageProbability } = useCrmLists();
  const base = useTenantCurrency();
  const { data: rates = [] } = useExchangeRates();
  const [draft, setDraft] = useState(() => {
    const stage = openStages()[0]?.value ?? "";
    return { name: "", contactId: "none", stage, amount: "", currency: "", probability: String(stageProbability(stage) ?? ""), expectedCloseDate: "", notes: "" };
  });
  const leave = useLeave(Boolean(draft.name.trim() || draft.notes.trim() || draft.amount));

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(draft.amount);
    const probability = Number(draft.probability);
    if (!draft.name.trim()) return;
    if (!Number.isFinite(amount) || amount < 0) { toast.error(t("crm:opportunities.error_amount")); return; }
    if (draft.probability === "" || !Number.isInteger(probability) || probability < 0 || probability > 100) { toast.error(t("crm:opportunities.error_probability")); return; }
    upsert.mutate({
      name: draft.name.trim(),
      contact_id: draft.contactId === "none" ? null : draft.contactId,
      stage: draft.stage,
      amount,
      ...(draft.currency ? { currency: draft.currency } : {}),
      probability,
      expected_close_date: draft.expectedCloseDate || null,
      notes: draft.notes.trim() || null,
    }, { onSuccess: onClose });
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SidePanelContent returnFocusRef={returnFocusRef} size="form">
        <DialogHeader>
          <DialogTitle>{t("crm:opportunities.new_opportunity")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={save} className="flex flex-1 flex-col gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="crm-opportunity-name">{t("crm:opportunities.name_required")}</Label>
            <Input id="crm-opportunity-name" autoFocus value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} maxLength={200} required placeholder={t("crm:opportunities.name_example")} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="crm-opportunity-contact">{t("crm:opportunities.contact")}</Label>
              <Select value={draft.contactId} onValueChange={(contactId) => setDraft((d) => ({ ...d, contactId }))}>
                <SelectTrigger id="crm-opportunity-contact"><SelectValue placeholder={t("crm:opportunities.choose_contact")} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("crm:opportunities.no_contact")}</SelectItem>
                  {contacts.filter((contact) => contact.status === "active").map((contact) => (
                    <SelectItem key={contact.id} value={contact.id}>{contact.full_name}{contact.company ? ` · ${contact.company}` : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="crm-opportunity-stage">{t("crm:shared.stage")}</Label>
              <Select value={draft.stage} onValueChange={(stage) => setDraft((d) => ({ ...d, stage, probability: String(stageProbability(stage) ?? "") }))}>
                <SelectTrigger id="crm-opportunity-stage"><SelectValue /></SelectTrigger>
                <SelectContent>{openStages().map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="crm-opportunity-amount">{t("crm:opportunities.estimated_amount")}</Label>
              <div className="flex gap-2">
                <Input id="crm-opportunity-amount" type="number" min="0" step="0.01" value={draft.amount} onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))} className="min-w-0 flex-1" />
                <Select value={draft.currency || base} onValueChange={(currency) => setDraft((d) => ({ ...d, currency }))}>
                  <SelectTrigger aria-label={t("crm:shared.currency")} className="w-24 shrink-0"><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>{currencyChoices(base, rates).filter(Boolean).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="crm-opportunity-probability">{t("crm:opportunities.probability")}</Label>
              <Input id="crm-opportunity-probability" type="number" min="0" max="100" value={draft.probability} onChange={(e) => setDraft((d) => ({ ...d, probability: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="crm-opportunity-close-date">{t("crm:opportunities.close_date")}</Label>
              <Input id="crm-opportunity-close-date" type="date" value={draft.expectedCloseDate} onChange={(e) => setDraft((d) => ({ ...d, expectedCloseDate: e.target.value }))} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="crm-opportunity-notes">{t("crm:shared.notes")}</Label>
            <Textarea id="crm-opportunity-notes" value={draft.notes} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} rows={3} />
          </div>

          <DialogFooter className="gap-2 pt-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => void leave(onClose)}>{t("common:actions.cancel")}</Button>
            <Button type="submit" disabled={!draft.name.trim() || upsert.isPending}>
              {upsert.isPending ? t("crm:opportunities.creating") : t("crm:opportunities.create")}
            </Button>
          </DialogFooter>
        </form>
      </SidePanelContent>
    </Dialog>
  );
}
