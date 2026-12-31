import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { StatusBadge } from "@/components/StatusBadge";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useRequestDocumentEdition } from "@/hooks/use-document-editions";
import { useMyAccess } from "@/hooks/use-my-access";
import { useOrderEmailDraft, usePurchaseEmailSettings, useSavePurchaseEmailSettings, useSendOrderEmail, type MailLanguage, type OrderEmailDraft, type PurchaseEmailSettings, type SentOrder } from "@/hooks/use-purchase-email";
import { errorText } from "@/i18n/errors";
import { formatDateTime } from "@/lib/locale-format";

const SENDABLE = ["approved", "ordered", "partially_received"];
const isEmail = (value: string) => /^[^\s<>@,;:"]+@[^\s<>@,;:"]+\.[^\s<>@,;:"]+$/.test(value.trim());
const TONE = { pending: "pending", sending: "pending", sent: "success", uncertain: "warning", failed: "error" } as const;
const field = "h-11 text-base sm:h-9 sm:text-sm";

/** Bon de commande par courriel (V652) : l'acheteur relit, puis envoie. Rien ne part tout seul. */
export function PurchaseOrderEmail({ poId, status }: { poId: string; status: string }) {
  const { data: access } = useMyAccess();
  if (!(access?.permissions ?? []).includes("procurement.email")) return null;
  return <OrderEmailSection key={poId} poId={poId} status={status} canSet={(access?.permissions ?? []).includes("procurement.settings")} />;
}

function OrderEmailSection({ poId, status, canSet }: { poId: string; status: string; canSet: boolean }) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const [open, setOpen] = useState(false);
  const draft = useOrderEmailDraft(poId, open);
  const edition = useRequestDocumentEdition(poId, "purchase_order");
  const [result, setResult] = useState<SentOrder | null>(null);
  const data = draft.data;
  const sendable = SENDABLE.includes(status);
  if (draft.isPending) return null;
  if (draft.isError) return <p role="alert" className="text-xs text-destructive">{errorText(draft.error)}</p>;
  if (!data.enabled && !data.history.length) return canSet && sendable
    ? <p className="text-xs text-muted-foreground" data-testid="order-email-off">{t("order_email.off")} <Link className="underline" to="/procurement/settings?tab=email">{t("order_email.open_settings")}</Link></p> : null;

  const start = () => {
    setResult(null); setOpen(true);
    // Pas encore de document archivé : on le crée ici, l'acheteur n'a pas d'étape de plus.
    if (!data.edition) edition.mutate({ po_id: poId }, { onSettled: () => void draft.refetch() });
  };
  return <section className="space-y-3 rounded-md border bg-card p-3" aria-label={t("order_email.title")} data-testid="order-email">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">{t("order_email.title")}</h3>
      {data.enabled && sendable && !open && <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={start}>{t("order_email.prepare")}</Button>}
    </div>
    {result && <p role="status" className={result.status === "sent" ? "text-xs text-success" : "text-xs text-destructive"} data-testid="order-email-result">{t(`order_email.result.${result.status === "sent" || result.status === "uncertain" ? result.status : "failed"}`, { recipient: result.recipient })}</p>}
    {open && (!data.configured ? <p role="alert" className="text-xs text-destructive">{t("order_email.not_configured")}</p>
      : edition.isError ? <div className="space-y-1 text-xs"><p role="alert" className="text-destructive">{errorText(edition.error)}</p>
        <p className="text-muted-foreground">{t("order_email.template_hint")} <Link className="underline" to="/settings?tab=document-templates">{t("order_email.open_templates")}</Link></p></div>
      : data.edition?.status === "failed" ? <p role="alert" className="text-xs text-destructive">{t("order_email.document_failed")}</p>
      : data.edition?.status !== "ready" ? <p role="status" className="text-xs text-muted-foreground">{t("order_email.document_waiting")}</p>
      : <UnsavedZone className="block" version={data.edition.id}><EmailForm key={data.edition.id} poId={poId} draft={data} onClose={() => setOpen(false)} onSent={(row) => { setResult(row); setOpen(false); }} /></UnsavedZone>)}
    {data.history.length > 0 && <ul className="divide-y" aria-label={t("order_email.history")}>
      {data.history.map((row) => <li key={row.id} className="space-y-1 py-2 text-xs" data-testid="order-email-row">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="break-all font-medium">{row.recipient}</span>
          <StatusBadge status={TONE[row.status]} label={t(`order_email.status.${row.status}`)} /></div>
        <p className="text-muted-foreground">{[formatDateTime(row.created_at), row.sender, row.reference, row.copy_to && t("order_email.copy_of", { copy: row.copy_to })].filter(Boolean).join(" · ")}</p>
        <details><summary className="cursor-pointer">{row.subject}</summary><p className="whitespace-pre-wrap pt-1 text-muted-foreground">{row.message}</p></details>
        {row.error && <p className="text-destructive">{row.error}</p>}
      </li>)}</ul>}
  </section>;
}

function EmailForm({ poId, draft, onClose, onSent }: { poId: string; draft: OrderEmailDraft; onClose: () => void; onSent: (row: SentOrder) => void }) {
  const { t } = useTranslation(["procurement", "common", "maintenance"]);
  const zone = useUnsavedZone();
  const send = useSendOrderEmail(poId);
  const [language, setLanguage] = useState<MailLanguage>(draft.language);
  const [recipient, setRecipient] = useState(draft.recipient ?? "");
  const [copy, setCopy] = useState(draft.copy_to ?? "");
  const [subject, setSubject] = useState(draft.texts[`subject_${draft.language}`]);
  const [message, setMessage] = useState(draft.texts[`message_${draft.language}`]);
  const [again, setAgain] = useState(false);
  const edition = draft.edition!;
  const repeated = draft.history.some((row) => row.edition_id === edition.id && (row.status === "sent" || row.status === "uncertain"));
  const valid = isEmail(recipient) && (!copy.trim() || isEmail(copy)) && subject.trim() && message.trim() && draft.reply_to && (!repeated || again);
  const choose = (next: MailLanguage) => { setLanguage(next); setSubject(draft.texts[`subject_${next}`]); setMessage(draft.texts[`message_${next}`]); };

  return <form className="space-y-3" noValidate onSubmit={(event) => {
    event.preventDefault();
    if (!valid || send.isPending) return;
    send.mutate({ edition_id: edition.id, recipient: recipient.trim(), copy_to: copy.trim(), subject: subject.trim(), message, again }, { onSuccess: (row) => { zone.saved(); onSent(row); } });
  }}>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="order-email-to">{t("order_email.recipient")}</Label>
        <Input id="order-email-to" type="email" className={field} value={recipient} onChange={(e) => setRecipient(e.target.value)} aria-invalid={recipient !== "" && !isEmail(recipient)} />
        {!draft.recipient && <p className="text-xs text-muted-foreground">{t("order_email.no_supplier_email")}</p>}</div>
      <div className="space-y-1"><Label htmlFor="order-email-copy">{t("order_email.copy")}</Label>
        <Input id="order-email-copy" type="email" className={field} value={copy} onChange={(e) => setCopy(e.target.value)} aria-invalid={copy !== "" && !isEmail(copy)} /></div>
      <div className="space-y-1"><Label htmlFor="order-email-language">{t("order_email.language")}</Label>
        <select id="order-email-language" className="h-11 w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm" value={language} onChange={(e) => choose(e.target.value as MailLanguage)}>
          <option value="fr">{t("common:language.fr")}</option><option value="en">{t("common:language.en")}</option></select></div>
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="order-email-subject">{t("order_email.subject")}</Label>
        <Input id="order-email-subject" className={field} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></div>
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="order-email-message">{t("order_email.message")}</Label>
        <Textarea id="order-email-message" className="min-h-40 text-base sm:text-sm" maxLength={5000} value={message} onChange={(e) => setMessage(e.target.value)} /></div>
    </div>
    <p className="text-xs text-muted-foreground">{t("order_email.attached", { reference: edition.reference })} {draft.reply_to ? t("order_email.replies", { address: draft.reply_to }) : <span role="alert" className="text-destructive">{t("order_email.no_reply_address")}</span>}</p>
    {edition.outdated && <p role="alert" className="text-xs text-warning">{t("order_email.outdated")}</p>}
    {repeated && <div className="flex items-start gap-2"><Checkbox id="order-email-again" checked={again} onCheckedChange={(value) => setAgain(value === true)} />
      <Label htmlFor="order-email-again" className="text-xs">{t("order_email.again")}</Label></div>}
    {send.error && <p role="alert" className="text-xs text-destructive">{errorText(send.error)}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" size="sm" variant="outline" className="max-md:min-h-11" disabled={send.isPending} onClick={() => { zone.saved(); onClose(); }}>{t("common:actions.cancel")}</Button>
      <Button type="submit" size="sm" className="max-md:min-h-11" disabled={!valid || send.isPending}>{send.isPending ? t("order_email.sending") : t("order_email.send")}</Button>
    </div>
  </form>;
}

export function PurchaseEmailSettingsCard() {
  const settings = usePurchaseEmailSettings();
  const { data: access } = useMyAccess();
  if (settings.isError) return <p role="alert" className="text-xs text-destructive">{errorText(settings.error)}</p>;
  if (!settings.data) return null;
  return <UnsavedZone className="block" version={String(settings.dataUpdatedAt)}><SettingsForm key={settings.dataUpdatedAt} settings={settings.data} canEdit={(access?.permissions ?? []).includes("procurement.settings")} /></UnsavedZone>;
}

function SettingsForm({ settings, canEdit }: { settings: PurchaseEmailSettings; canEdit: boolean }) {
  const { t } = useTranslation(["procurement", "common", "maintenance"]);
  const zone = useUnsavedZone();
  const save = useSavePurchaseEmailSettings();
  const [form, setForm] = useState(settings);
  const set = (patch: Partial<PurchaseEmailSettings>) => setForm((current) => ({ ...current, ...patch }));
  const reply = form.reply_to ?? "";
  const copy = form.copy_to ?? "";
  const valid = (!reply.trim() || isEmail(reply)) && (!copy.trim() || isEmail(copy)) && (!form.enabled || Boolean(reply.trim() || settings.company_email));
  return <Card className="max-w-3xl border-border" data-testid="purchase-email-settings">
    <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("order_email.settings_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-4 p-4 pt-0">
      <p className="text-xs text-muted-foreground">{t("order_email.settings_help")}</p>
      {!settings.configured && <p role="status" className="text-xs text-warning">{t("order_email.not_configured")}</p>}
      <div className="flex items-center justify-between gap-3 rounded border border-border p-3">
        <Label htmlFor="purchase-email-enabled" className="text-xs font-medium">{t("order_email.enabled")}</Label>
        <Switch id="purchase-email-enabled" checked={form.enabled} disabled={!canEdit} onCheckedChange={(enabled) => set({ enabled })} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="purchase-email-reply" className="text-xs">{t("order_email.reply_to")}</Label>
          <Input id="purchase-email-reply" type="email" className={field} disabled={!canEdit} placeholder={settings.company_email ?? ""} value={reply} onChange={(e) => set({ reply_to: e.target.value })} />
          <p className="text-xs text-muted-foreground">{t("order_email.reply_to_help")}</p></div>
        <div className="space-y-1"><Label htmlFor="purchase-email-copy" className="text-xs">{t("order_email.default_copy")}</Label>
          <Input id="purchase-email-copy" type="email" className={field} disabled={!canEdit} value={copy} onChange={(e) => set({ copy_to: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="purchase-email-language" className="text-xs">{t("order_email.default_language")}</Label>
          <select id="purchase-email-language" className="h-11 w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm" disabled={!canEdit} value={form.default_language} onChange={(e) => set({ default_language: e.target.value as MailLanguage })}>
            <option value="fr">{t("common:language.fr")}</option><option value="en">{t("common:language.en")}</option></select></div>
      </div>
      {(["fr", "en"] as const).map((language) => <fieldset key={language} className="space-y-2"><legend className="text-xs font-semibold">{t(`common:language.${language}`)}</legend>
        <Label htmlFor={`purchase-email-subject-${language}`} className="text-xs">{t("order_email.subject")}</Label>
        <Input id={`purchase-email-subject-${language}`} className={field} maxLength={200} disabled={!canEdit} value={form[`subject_${language}`]} onChange={(e) => set({ [`subject_${language}`]: e.target.value })} />
        <Label htmlFor={`purchase-email-message-${language}`} className="text-xs">{t("order_email.message")}</Label>
        <Textarea id={`purchase-email-message-${language}`} className="min-h-36 text-base sm:text-sm" maxLength={5000} disabled={!canEdit} value={form[`message_${language}`]} onChange={(e) => set({ [`message_${language}`]: e.target.value })} />
      </fieldset>)}
      <p className="text-xs text-muted-foreground">{t("order_email.words_help", { words: "{commande} {date} {total} {livraison} {fournisseur} {societe}" })}</p>
      {!valid && <p role="alert" className="text-xs text-destructive">{t("order_email.invalid_settings")}</p>}
      {save.error && <p role="alert" className="text-xs text-destructive">{errorText(save.error)}</p>}
      {canEdit && <Button size="sm" className="max-md:min-h-11" disabled={!valid || save.isPending} onClick={() => save.mutate({ enabled: form.enabled, reply_to: reply, copy_to: copy, default_language: form.default_language,
        subject_fr: form.subject_fr, message_fr: form.message_fr, subject_en: form.subject_en, message_en: form.message_en }, { onSuccess: zone.saved })}>{t("common:actions.save")}</Button>}
    </CardContent>
  </Card>;
}
