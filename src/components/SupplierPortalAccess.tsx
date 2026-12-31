import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Copy } from "lucide-react";
import { ListSearch } from "@/components/ListSearch";
import { day, LedgerList, text } from "@/components/ledger-grid";
import { StatusBadge } from "@/components/StatusBadge";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useMyAccess } from "@/hooks/use-my-access";
import { openSubmissionFile, useDecideSubmission, useInviteSupplier, usePortalAccess, usePortalSettings, usePortalSubmissions, useRevokePortalAccess, useSavePortalSettings, type PortalAccess, PORTAL_TEXTS, type PortalSettings, type Submission, type SubmissionKind } from "@/hooks/use-supplier-portal";
import { errorText } from "@/i18n/errors";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@/lib/locale-format";
import { matchesText } from "@/lib/search-text";

const field = "h-11 text-base sm:h-9 sm:text-sm";
const TONE = { pending: "warning", accepted: "success", rejected: "error" } as const;
const SWITCHES = ["allow_confirmations", "auto_confirm", "allow_quotes", "allow_shipments", "allow_invoices", "show_payments"] as const;
const RIGHT: Record<SubmissionKind, (s: Submission) => string> = { invoice: () => "ap.invoice", quote: () => "procurement.rfq", confirmation: () => "procurement.followup",
  shipment: (s) => (s.purchase_orders?.supply_type === "import" ? "procurement.import" : "procurement.followup") };

// ─── Paramètres ───

export function PortalSettingsCard() {
  const settings = usePortalSettings();
  const { data: access } = useMyAccess();
  if (settings.isError) return <p role="alert" className="text-xs text-destructive">{errorText(settings.error)}</p>;
  if (!settings.data) return null;
  return <UnsavedZone className="block" version={String(settings.dataUpdatedAt)}><SettingsForm key={settings.dataUpdatedAt} settings={settings.data} canEdit={(access?.permissions ?? []).includes("procurement.settings")} /></UnsavedZone>;
}

function SettingsForm({ settings, canEdit }: { settings: PortalSettings; canEdit: boolean }) {
  const { t } = useTranslation(["procurement", "common", "maintenance"]);
  const zone = useUnsavedZone();
  const save = useSavePortalSettings();
  // L'adresse de cette page convient presque toujours : proposée, jamais imposée.
  const [form, setForm] = useState({ ...settings, portal_url: settings.portal_url ?? window.location.origin });
  const [days, setDays] = useState(String(settings.link_days));
  const [minutes, setMinutes] = useState(String(settings.session_minutes));
  const urlOk = /^(https:\/\/[A-Za-z0-9.-]+|http:\/\/(localhost|127\.0\.0\.1))(:\d+)?(\/[A-Za-z0-9._~/-]*)?$/.test(form.portal_url.trim());
  const valid = (!form.enabled || urlOk) && Number(days) >= 1 && Number(days) <= 730 && Number(minutes) >= 10 && Number(minutes) <= 480;
  const missingLink = (key: string) => { const text = String(form[key as keyof PortalSettings] ?? "").trim(); return text !== "" && !text.includes("{lien}"); };
  const textsWrong = PORTAL_TEXTS.filter((name) => name.endsWith("message")).some((name) => missingLink(`${name}_fr`) || missingLink(`${name}_en`));
  return <Card className="max-w-3xl border-border" data-testid="portal-settings">
    <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("portal.settings_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-4 p-4 pt-0">
      <p className="text-xs text-muted-foreground">{t("portal.settings_help")}</p>
      {!settings.mail_configured && <p role="status" className="text-xs text-warning">{t("portal.mail_missing")}</p>}
      <div className="flex items-center justify-between gap-3 rounded border border-border p-3"><Label htmlFor="portal-enabled" className="text-xs font-medium">{t("portal.enabled")}</Label>
        <Switch id="portal-enabled" checked={form.enabled} disabled={!canEdit} onCheckedChange={(enabled) => setForm({ ...form, enabled })} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="portal-url" className="text-xs">{t("portal.url")}</Label>
          <Input id="portal-url" type="url" className={field} disabled={!canEdit} value={form.portal_url} aria-invalid={form.enabled && !urlOk} onChange={(e) => setForm({ ...form, portal_url: e.target.value })} />
          <p className={form.enabled && !urlOk ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{t("portal.url_help")}</p></div>
        <div className="space-y-1"><Label htmlFor="portal-days" className="text-xs">{t("portal.link_days")}</Label><Input id="portal-days" inputMode="numeric" className={field} disabled={!canEdit} value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} /></div>
        <div className="space-y-1"><Label htmlFor="portal-minutes" className="text-xs">{t("portal.session_minutes")}</Label><Input id="portal-minutes" inputMode="numeric" className={field} disabled={!canEdit} value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ""))} /></div>
      </div>
      <fieldset className="space-y-2"><legend className="text-xs font-semibold">{t("portal.supplier_can")}</legend>
        {SWITCHES.map((name) => <div key={name} className="flex items-center justify-between gap-3 py-1"><Label htmlFor={`portal-${name}`} className="text-xs font-normal">{t(`portal.${name}`)}</Label>
          <Switch id={`portal-${name}`} checked={form[name]} disabled={!canEdit || (name === "auto_confirm" && !form.allow_confirmations)} onCheckedChange={(value) => setForm({ ...form, [name]: value })} /></div>)}
      </fieldset>
      <details className="rounded border border-border p-3" data-testid="portal-texts"><summary className="flex min-h-11 cursor-pointer items-center text-xs font-semibold sm:min-h-0">{t("portal.texts")}</summary>
        <p className="py-2 text-xs text-muted-foreground">{t("portal.texts_help")}</p>
        <div className="grid gap-4 lg:grid-cols-2">{(["fr", "en"] as const).map((lang) => <fieldset key={lang} className="min-w-0 space-y-3"><legend className="text-xs font-semibold">{t(`portal.text_${lang}`)}</legend>
          {PORTAL_TEXTS.map((name) => { const key = `${name}_${lang}` as const, id = `portal-${name}-${lang}`, message = name.endsWith("message");
            return <div key={name} className="space-y-1"><Label htmlFor={id} className="text-xs">{t(`portal.${name}`)}</Label>
              {message ? <Textarea id={id} className="min-h-40 text-base sm:text-sm" maxLength={4000} disabled={!canEdit} value={form[key] ?? ""} aria-invalid={missingLink(key)} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                : <Input id={id} className={field} maxLength={200} disabled={!canEdit} value={form[key] ?? ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />}
              {message && missingLink(key) && <p className="text-xs text-destructive">{t("portal.link_missing")}</p>}</div>; })}
        </fieldset>)}</div></details>
      {save.error && <p role="alert" className="text-xs text-destructive">{errorText(save.error)}</p>}
      {canEdit && <Button size="sm" className="max-md:min-h-11" disabled={!valid || textsWrong || save.isPending} onClick={() => save.mutate({ ...form, portal_url: urlOk ? form.portal_url.trim() : null, link_days: Number(days), session_minutes: Number(minutes) }, { onSuccess: zone.saved })}>{t("common:actions.save")}</Button>}
    </CardContent>
  </Card>;
}

// ─── Accès d'un fournisseur (fiche) ───

export function SupplierPortalAccess({ supplierId, currency }: { supplierId: string; currency?: string | null }) {
  const { t } = useTranslation(["procurement", "common"]);
  const { data: mine } = useMyAccess();
  const allowed = (mine?.permissions ?? []).includes("procurement.portal");
  const access = usePortalAccess(supplierId, allowed);
  const invite = useInviteSupplier(supplierId);
  const revoke = useRevokePortalAccess(supplierId);
  const [language, setLanguage] = useState<"fr" | "en" | null>(null);
  const [closing, setClosing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!allowed || !access.data) return null;
  const a = access.data;
  if (!a.enabled) return (mine?.permissions ?? []).includes("procurement.settings")
    ? <p className="text-xs text-muted-foreground" data-testid="supplier-portal-off">{t("portal.off")} <Link className="underline" to="/procurement/settings?tab=portal">{t("portal.open_settings")}</Link></p> : null;
  // Première invitation : français, sauf si le fournisseur traite dans une autre devise que le franc CFA.
  const lang = language ?? a.language ?? (currency && !["XOF", "XAF", "EUR"].includes(currency) ? "en" : "fr");
  const run = (send: boolean) => invite.mutate({ send, language: lang }, { onSuccess: (r: PortalAccess) => setNote(r.sent ? t("portal.invitation_sent", { address: r.email }) : send ? t("portal.invitation_not_sent") : null) });
  const active = a.state === "active";
  return <section className="space-y-3 rounded-md border border-border p-4" aria-label={t("portal.access_title")} data-testid="supplier-portal">
    <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">{t("portal.access_title")}</h3>
      <StatusBadge status={active ? "success" : a.state === "none" || a.state === "revoked" ? "neutral" : "warning"} label={t(`portal.state.${a.state}`)} /></div>
    <p className="break-words text-xs text-muted-foreground">{!a.supplier_email ? t("portal.no_email") : [active && t("portal.expires", { day: formatDate(a.expires_at) }), active && a.invited_at && t("portal.invited", { when: formatDateTime(a.invited_at) }),
      active && (a.last_visit_at ? t("portal.visited", { when: formatDateTime(a.last_visit_at) }) : t("portal.never_visited")), !active && t("portal.will_use", { address: a.supplier_email })].filter(Boolean).join(" · ")}</p>
    {!a.mail_configured && <p className="text-xs text-warning">{t("portal.mail_missing")}</p>}
    {a.supplier_email && <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1"><Label htmlFor="portal-language" className="text-xs">{t("portal.language")}</Label>
        <select id="portal-language" className="h-11 rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm" value={lang} onChange={(e) => setLanguage(e.target.value as "fr" | "en")}><option value="fr">{t("common:language.fr")}</option><option value="en">{t("common:language.en")}</option></select></div>
      {a.mail_configured && <Button size="sm" className="max-md:min-h-11" disabled={invite.isPending} onClick={() => run(true)}>{t(active ? "portal.send_again" : "portal.invite")}</Button>}
      {!active && !a.mail_configured && <Button size="sm" variant="outline" className="max-md:min-h-11" disabled={invite.isPending} onClick={() => run(false)}>{t("portal.create_link")}</Button>}
      {active && a.link && <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={() => void navigator.clipboard.writeText(a.link!).then(() => setNote(t("portal.copied")), () => setNote(a.link))}><Copy className="size-3.5" aria-hidden />{t("portal.copy_link")}</Button>}
      {active && !closing && <Button size="sm" variant="ghost" className="max-md:min-h-11" onClick={() => setClosing(true)}>{t("portal.close")}</Button>}
      {active && closing && <Button size="sm" variant="destructive" className="max-md:min-h-11" disabled={revoke.isPending} onClick={() => revoke.mutate(undefined, { onSuccess: () => { setClosing(false); setNote(null); } })}>{t("portal.close_sure")}</Button>}
    </div>}
    {note && <p role="status" className="break-all text-xs">{note}</p>}
    {(invite.error ?? revoke.error) && <p role="alert" className="text-xs text-destructive">{errorText(invite.error ?? revoke.error)}</p>}
  </section>;
}

/** Depuis une demande de prix envoyée : prévenir ce fournisseur, qui répondra sur le portail. */
export function InviteToQuote({ supplierId, supplierName, rfqId }: { supplierId: string; supplierName: string; rfqId: string }) {
  const { t } = useTranslation("procurement");
  const { data: mine } = useMyAccess();
  const allowed = (mine?.permissions ?? []).includes("procurement.portal");
  const settings = usePortalSettings(allowed);
  const access = usePortalAccess(supplierId, allowed && !!settings.data?.enabled);
  const invite = useInviteSupplier(supplierId);
  if (!allowed || !settings.data?.enabled || !settings.data.allow_quotes || !settings.data.mail_configured || !access.data?.supplier_email) return null;
  return <><Button size="sm" variant="outline" disabled={invite.isPending} aria-label={t("portal.notify_named", { name: supplierName })} data-testid="rfq-notify" onClick={() => invite.mutate({ send: true, language: access.data.language ?? "fr", rfq: rfqId })}>{t(invite.data?.sent ? "portal.notified" : "portal.notify")}</Button>
    {(invite.error || invite.data?.sent === false) && <span role="alert" className="w-full text-xs text-destructive">{invite.error ? errorText(invite.error) : t("portal.invitation_not_sent")}</span>}</>;
}

// ─── Réponses à traiter ───

/** L'onglet n'apparaît que si le portail sert : ouvert, ou réponses déjà reçues. */
export function usePortalTab(kinds?: SubmissionKind[]) {
  const settings = usePortalSettings();
  const rows = usePortalSubmissions(settings.isSuccess);
  const mine = (rows.data ?? []).filter((s) => !kinds || kinds.includes(s.kind));
  return { visible: !!settings.data?.enabled || mine.length > 0, pending: mine.filter((s) => s.status === "pending").length };
}

const reference = (s: Submission) => (s.kind === "invoice" ? String(s.data.invoice_number ?? "") : s.purchase_orders?.po_number ?? s.rfqs?.rfq_number ?? "");

export function PortalSubmissions({ kinds }: { kinds?: SubmissionKind[] }) {
  const { t } = useTranslation(["procurement", "common"]);
  const list = usePortalSubmissions();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  if (list.isError) return <p role="alert" className="text-sm text-destructive">{errorText(list.error)}</p>;
  const rows = (list.data ?? []).filter((s) => (!kinds || kinds.includes(s.kind)) && matchesText(search, [s.suppliers.name, reference(s), t(`portal.kind.${s.kind}`)]));
  const current = (list.data ?? []).find((s) => s.id === open);
  return <Card className="border-border"><CardContent className="p-0">
    <ListSearch value={search} onChange={setSearch} label={t("portal.search")} />
    <LedgerList<Submission> id={kinds ? "portal-invoices" : "portal-submissions"} rows={rows} rowKey={(s) => s.id} rowTestId="portal-submission-row" label={t("portal.answers")} empty={list.isPending ? t("common:actions.loading_page") : t("portal.no_answer")} columns={[
      { key: "document", label: t("portal.document"), kind: "primary", text: reference, cell: (s) => <Button variant="link" className="h-auto min-h-11 justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(e) => { trigger.current = e.currentTarget; setOpen(s.id); }}>{reference(s)}</Button> },
      text("supplier", t("shared.supplier"), (s) => s.suppliers.name),
      text("kind", t("portal.answer"), (s) => t(`portal.kind.${s.kind}`), { filter: "values" }),
      text("summary", t("portal.summary"), (s) => summary(s, t).slice(0, 2).map(([, value]) => value).join(" · ")),
      day("received", t("portal.received"), (s) => s.created_at.slice(0, 10)),
      { key: "status", label: t("shared.status"), filter: "values", text: (s) => t(`portal.status.${s.automatic ? "automatic" : s.status}`), cell: (s) => <StatusBadge status={TONE[s.status]} label={t(`portal.status.${s.automatic ? "automatic" : s.status}`)} /> },
    ]} />
    {current && <Decision key={current.id} submission={current} returnFocusRef={trigger} onClose={() => setOpen(null)} />}
  </CardContent></Card>;
}

/** Champs lisibles, dans l'ordre utile à la décision. */
function summary(s: Submission, t: (key: string) => string): [string, string][] {
  const d = s.data as Record<string, string | number | undefined>;
  const money = (n: unknown) => formatMoney(Number(n), String(d.currency));
  const rows: [string, string | undefined][] = s.kind === "confirmation" ? [["promised_date", d.expected_date && formatDate(String(d.expected_date))], ["previous_date", d.previous_date && formatDate(String(d.previous_date))], ["supplier_reference", d.reference as string]]
    : s.kind === "shipment" ? [["carrier", d.carrier as string], ["bill_of_lading", d.bill_of_lading as string], ["containers", d.containers as string], ["vessel", d.vessel as string],
      ["departure_date", d.departure_date && formatDate(String(d.departure_date))], ["eta", d.eta && formatDate(String(d.eta))]]
    : s.kind === "invoice" ? [["total", money(d.total)], ["net", money(d.subtotal)], ["tax", money(d.tax_amount)], ["invoice_date", d.invoice_date && formatDate(String(d.invoice_date))], ["order", s.purchase_orders?.po_number]]
    : [["lines_priced", Number(d.lines) ? formatNumber(Number(d.lines)) : t("portal.declined")], ["currency", d.currency as string], ["supplier_reference", d.reference as string]];
  if (d.comment) rows.push(["comment", String(d.comment)]);
  return rows.filter((r): r is [string, string] => Boolean(r[1])).map(([key, value]) => [t(`portal.fields.${key}`), value]);
}

function Decision({ submission: s, returnFocusRef, onClose }: { submission: Submission; returnFocusRef: React.RefObject<HTMLElement | null>; onClose: () => void }) {
  const { t } = useTranslation(["procurement", "common"]);
  const { data: mine } = useMyAccess();
  const decide = useDecideSubmission();
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [fileError, setFileError] = useState<unknown>(null);
  const can = (mine?.permissions ?? []).includes(RIGHT[s.kind](s));
  const link = "text-sm underline";
  return <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}><SidePanelContent readOnly={!refusing} returnFocusRef={returnFocusRef} data-testid="portal-decision">
    <DialogHeader><div className="flex flex-wrap items-center gap-3 pr-10"><DialogTitle className="min-w-0 break-words">{t(`portal.kind.${s.kind}`)} {reference(s)}</DialogTitle>
      <StatusBadge status={TONE[s.status]} label={t(`portal.status.${s.automatic ? "automatic" : s.status}`)} /></div>
      <DialogDescription>{t("portal.sent_by", { name: s.suppliers.name, when: formatDateTime(s.created_at) })}</DialogDescription></DialogHeader>
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-4 text-sm">{summary(s, t).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value}</dd></div>)}</dl>
      <div className="flex flex-wrap gap-4">
        {s.storage_path && <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={() => { setFileError(null); void openSubmissionFile(s).catch(setFileError); }}>{t("portal.open_file")}</Button>}
        {s.po_id && <Link className={link} to={`/procurement/transactions?tab=po&po=${s.po_id}`}>{t("portal.see_order")}</Link>}
        {s.rfq_id && <Link className={link} to={`/procurement/transactions?tab=rfq&rfq=${s.rfq_id}`}>{t("portal.see_rfq")}</Link>}
        {s.ap_invoice_id && <Link className={link} to={`/payables/transactions?invoice=${s.ap_invoice_id}`}>{t("portal.see_invoice")}</Link>}
      </div>
      {fileError !== null && <p role="alert" className="text-sm text-destructive">{errorText(fileError)}</p>}
      {s.comment && <p className="break-words text-sm">{t("portal.reason_given", { reason: s.comment })}</p>}
      {s.status === "pending" && (can ? <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{t(`portal.effect.${s.kind}`)}</p>
        {refusing && <div className="space-y-1"><Label htmlFor="portal-reason">{t("portal.reason")}</Label><Textarea id="portal-reason" autoFocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
        {decide.error && <p role="alert" className="text-sm text-destructive">{errorText(decide.error)}</p>}
        <div className="flex flex-wrap gap-2">
          {!refusing && <Button className="max-md:min-h-11" disabled={decide.isPending} onClick={() => decide.mutate({ id: s.id, accept: true, comment: "" })}>{t(s.kind === "invoice" ? "portal.create_invoice" : "portal.accept")}</Button>}
          <Button variant="outline" className="max-md:min-h-11" disabled={decide.isPending || (refusing && !reason.trim())} onClick={() => (refusing ? decide.mutate({ id: s.id, accept: false, comment: reason }, { onSuccess: () => setRefusing(false) }) : setRefusing(true))}>{t(refusing ? "portal.confirm_refusal" : "portal.refuse")}</Button>
          {refusing && <Button variant="ghost" className="max-md:min-h-11" onClick={() => setRefusing(false)}>{t("common:actions.cancel")}</Button>}
        </div></div> : <p className="text-sm text-muted-foreground">{t("portal.no_right")}</p>)}
    </div>
  </SidePanelContent></Dialog>;
}
