import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Building2, QrCode, UserX } from "lucide-react";
import { appPrompt } from "@/lib/app-dialogs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Textarea } from "@/components/ui/textarea";
import { CardDialog } from "@/components/crm/CardDialog";
import { CustomerPicker } from "@/components/crm/CustomerPicker";
import { ProposeCustomerDialog } from "@/components/crm/ProposeCustomerDialog";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { useAnonymizeContact, useCrmLists, useCrmSettings, useMyCrmRoles, useUpsertContact, type ContactInput, type CrmContact, type CrmCustomer } from "@/hooks/use-crm-data";
import { useLeave } from "@/hooks/use-leave";
import { actionTooltip } from "@/lib/crm-roles";

const STATUSES = ["active", "inactive", "archived"] as const;

/** Fiche d'un contact ; un contact anonymisé se lit sans se modifier. */
export function ContactDialog({ contact, prefill, defaultOwner, customers, proposed, onClose }: {
  /** Absent : nouveau contact. */
  contact: CrmContact | null;
  /** Nouveau contact lu sur une carte de visite : à vérifier avant d'enregistrer. */
  prefill?: ContactInput;
  defaultOwner: string | null;
  customers: CrmCustomer[];
  /** Une proposition de client attend déjà pour ce contact. */
  proposed: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(["crm", "common"]);
  const perms = useMyCrmRoles();
  const upsert = useUpsertContact();
  const anonymize = useAnonymizeContact();
  const { options } = useCrmLists();
  const [draft, setDraft] = useState<ContactInput>(contact ? {} : { status: "active", tags: [], owner_id: defaultOwner, ...prefill });
  const [proposing, setProposing] = useState(false);
  const [typed, setTyped] = useState(Boolean(prefill));
  const [sharing, setSharing] = useState(false);
  const { data: settings } = useCrmSettings();
  const leave = useLeave(typed);
  const current: ContactInput = { ...contact, ...draft };
  const patch = (change: ContactInput) => { setTyped(true); setDraft((d) => ({ ...d, ...change })); };
  const locked = Boolean(contact?.anonymized_at) || (contact ? !perms.canEdit : !perms.canCreate);

  async function askAnonymize() {
    if (!contact) return;
    const reason = await appPrompt(t("crm:anonymize.ask", { name: contact.full_name }));
    if (reason?.trim()) anonymize.mutate({ id: contact.id, reason }, { onSuccess: onClose });
  }

  const text = (key: "full_name" | "email" | "phone" | "company" | "position", label: string, type = "text") => (
    <Field label={label}><Input type={type} value={current[key] ?? ""} disabled={locked} onChange={(e) => patch({ [key]: e.target.value })} className="h-8 text-xs" /></Field>
  );

  if (contact && proposing) return <ProposeCustomerDialog contact={contact} onClose={(sent) => { if (sent) onClose(); else setProposing(false); }} />;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SidePanelContent size="form" readOnly={!typed}>
        <DialogHeader>
          <DialogTitle className="text-left text-base">{contact ? t("crm:contacts.edit_contact") : t("crm:contacts.new_contact")}</DialogTitle>
          <DialogDescription className={contact?.anonymized_at ? "text-left text-xs" : "sr-only"}>{t(contact?.anonymized_at ? "crm:anonymize.done" : "crm:contacts.title")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-xs">
          {text("full_name", t("crm:contacts.full_name"))}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {text("email", t("crm:shared.email"), "email")}
            {text("phone", t("crm:shared.phone"), "tel")}
            {text("company", t("crm:shared.company"))}
            {text("position", t("crm:contacts.position"))}
            <Field label={t("crm:customer.label")} htmlFor="crm-contact-customer">
              <CustomerPicker id="crm-contact-customer" customers={customers} value={current.customer_id ?? null} onChange={(customer_id) => patch({ customer_id })} emptyLabel={t("crm:customer.prospect")} disabled={locked} />
            </Field>
            <Field label={t("crm:contacts.owner")} htmlFor="crm-contact-owner">
              <TeamMemberSelect id="crm-contact-owner" label={t("crm:contacts.owner")} value={current.owner_id ?? null} onChange={(owner_id) => patch({ owner_id })} emptyLabel={t("crm:team.nobody")} disabled={locked} className="h-8 text-xs" />
            </Field>
            <Field label={t("crm:shared.status")} htmlFor="crm-contact-status">
              <Select value={current.status ?? "active"} onValueChange={(status) => patch({ status })} disabled={locked}>
                <SelectTrigger id="crm-contact-status" className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{t(`crm:status.${s}`)}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label={t("crm:shared.source")} htmlFor="crm-contact-source">
              <Select value={current.source || "none"} onValueChange={(v) => patch({ source: v === "none" ? null : v })} disabled={locked}>
                <SelectTrigger id="crm-contact-source" className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">—</SelectItem>
                  {options("source", current.source).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label={t("crm:shared.notes")}><Textarea value={current.notes ?? ""} disabled={locked} onChange={(e) => patch({ notes: e.target.value })} className="text-xs" rows={3} /></Field>
          {contact && !contact.anonymized_at && (
            <div className="flex flex-wrap gap-2 border-t pt-2">
              {!contact.customer_id && (
                <Button type="button" size="sm" variant="outline" className="h-8 text-xs max-md:min-h-11" disabled={!perms.canEdit} title={actionTooltip(perms, "edit", t("crm:customer.propose"))} onClick={() => setProposing(true)}>
                  <Building2 aria-hidden className="mr-1 h-3.5 w-3.5" />{t(proposed ? "crm:customer.propose_again" : "crm:customer.propose")}
                </Button>
              )}
              {settings?.cards_enabled && (
                <Button type="button" size="sm" variant="outline" className="h-8 text-xs max-md:min-h-11" onClick={() => setSharing(true)}>
                  <QrCode aria-hidden className="mr-1 h-3.5 w-3.5" />{t("crm:cards.qr")}
                </Button>
              )}
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs text-destructive max-md:min-h-11" disabled={!perms.canDelete || anonymize.isPending} title={actionTooltip(perms, "delete", t("crm:anonymize.action"))} onClick={askAnonymize}>
                <UserX aria-hidden className="mr-1 h-3.5 w-3.5" />{t("crm:anonymize.action")}
              </Button>
            </div>
          )}
        </div>
        {contact && sharing && (
          <CardDialog title={t("crm:cards.of", { name: contact.full_name })} card={contact} canDownload={perms.canExport} downloadHint={actionTooltip(perms, "export", t("crm:cards.download"))} onClose={() => setSharing(false)} />
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={() => void leave(onClose)}>{t("common:actions.cancel")}</Button>
          <Button size="sm" disabled={locked || upsert.isPending || !current.full_name?.trim()}
            onClick={() => upsert.mutate({ ...draft, id: contact?.id }, { onSuccess: onClose })}>{t("common:actions.save")}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  // Un champ simple est nommé par le libellé qui l'entoure ; une liste l'est par son identifiant.
  if (!htmlFor) return <label className="block space-y-1"><span className="text-[11px]">{label}</span>{children}</label>;
  return <div className="space-y-1"><label htmlFor={htmlFor} className="text-[11px]">{label}</label>{children}</div>;
}
