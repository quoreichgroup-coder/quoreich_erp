import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appConfirm } from "@/lib/app-dialogs";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { amount, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { ARListState } from "@/components/ARListState";
import { PageHeader } from "@/components/PageHeader";
import { useState, useEffect, type ReactNode } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { useNumberingRegistry } from "@/hooks/use-numbering";
import { seriesIssue } from "@/lib/numbering";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { Settings, CreditCard, FileText, Bell, Calculator, Globe, BookOpen, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { ModulePostingSettings } from "@/components/AccountSets";
import {
  useARPaymentTerms, useUpsertARPaymentTerm,
  useARNumberingSeries, useUpdateARNumberingSeries,
  useARDunningRules, useUpsertARDunningRule,
  useARGeneralSettings, useUpdateARGeneralSettings,
  useARNotificationRules, useUpsertARNotificationRule, useToggleARNotificationRule, useDeleteARPaymentTerm, useDeleteARDunningRule, useDeleteARNotificationRule } from "@/hooks/use-ar-data";

const STATE_DOT = "●";
/** Repères remplacés par la base dans un message de relance (ar_dunning_candidates). */
const DUNNING_FIELDS = ["customer_name", "invoice_number", "due_date", "balance", "currency", "days_overdue", "company_name"].map((f) => `{{${f}}}`).join(", ");

const tabs = lazyValue(() => [
  { id: "general", label: tr("receivables:settings.tab_general"), icon: Settings },
  { id: "glposting", label: tr("receivables:settings.tab_glposting"), icon: BookOpen },
  { id: "payment", label: tr("receivables:settings.tab_payment"), icon: CreditCard },
  { id: "numbering", label: tr("receivables:settings.tab_numbering"), icon: FileText },
  { id: "notifications", label: tr("receivables:settings.tab_notifications"), icon: Bell },
  { id: "dunning", label: tr("receivables:settings.tab_dunning"), icon: Calculator },
  { id: "currency", label: tr("receivables:settings.tab_currency"), icon: Globe },
]);

/** Libellé d'un canal ; la valeur stockée (email, sms…) ne change pas, une valeur inconnue reste visible telle quelle. */
const CHANNELS = lazyValue<Record<string, string>>(() => ({
  email: tr("receivables:settings.channel_email"), sms: tr("receivables:settings.channel_sms"),
  "email+sms": tr("receivables:settings.channel_email_sms"), "in-app": tr("receivables:settings.channel_in_app"),
}));
const RESETS = lazyValue<Record<string, string>>(() => ({
  yearly: tr("receivables:settings.reset_yearly"), monthly: tr("receivables:settings.reset_monthly"), never: tr("receivables:settings.reset_never"),
}));

/** Lecture refusée ou en échec : dite à l'écran, sinon un tableau vide passerait pour « rien de paramétré ». */
function LoadError({ error }: { error: Error }) {
  return <p role="alert" className="p-4 text-xs text-destructive">{tr("receivables:common.unavailable", { message: error.message })}</p>;
}

/** Actif / inactif d'une ligne en cours de saisie : sans lui, une ligne citée par des pièces ne pouvait pas être désactivée. */
function ActiveField({ checked, onChange }: { checked: boolean; onChange: (active: boolean) => void }) {
  return (
    <label className="flex min-h-8 items-center gap-2 text-xs">
      <input type="checkbox" className="rounded border-input" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>{tr("receivables:settings.active")}</span>
    </label>
  );
}
const ActiveState = ({ active }: { active: boolean }) => (
  <span className={active ? "text-success" : "text-muted-foreground"}>{STATE_DOT} {active ? tr("receivables:settings.active") : tr("receivables:settings.inactive")}</span>
);

const select = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-xs";

/** Actions d'une ligne de réglage. */
const RowActions = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap justify-end gap-1 [&_button]:h-7 [&_button]:text-xs max-md:[&_button]:min-h-11">{children}</div>;
const ACTIONS = { kind: "actions", pin: "end", headClassName: "text-right", cellClassName: "text-right" } as const;

/** Saisie d'une ligne de réglage : la liste reste visible derrière. */
function EditPanel({ title, error, disabled, onSave, onClose, children }: {
  title: string; error?: string | false; disabled: boolean; onSave: () => void; onClose: () => void; children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SidePanelContent size="form">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 [&_label:not(.flex)]:space-y-1.5 [&_label]:text-xs">{children}</div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{tr("receivables:settings.cancel")}</Button>
          <Button size="sm" disabled={disabled} onClick={onSave}>{tr("receivables:settings.save")}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}
const editTitle = (name: string) => `${tr("receivables:settings.edit")} · ${name}`;

function GeneralTab() {
  const { data, isPending, error } = useARGeneralSettings();
  const update = useUpdateARGeneralSettings();
  const [form, setForm] = useState<any>({});
  const base = useTenantCurrency();
  useEffect(() => { if (data) setForm(data); }, [data]);
  if (isPending) return <Loader2 className="w-5 h-5 animate-spin" />;
  // Sans les valeurs enregistrées, un formulaire vide écraserait les paramètres au premier enregistrement.
  if (error) return <LoadError error={error as Error} />;
  const ordered = Number(form.risk_watch_days ?? 0) < Number(form.risk_medium_days ?? 30) && Number(form.risk_medium_days ?? 30) < Number(form.risk_high_days ?? 60);
  return (
    <div className="bg-card border border-border rounded-lg p-5 space-y-5 max-w-2xl">
      <h3 className="text-sm font-semibold text-foreground">{tr("receivables:settings.general_title")}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="block space-y-1.5">
          <span className="text-xs">{tr("receivables:settings.default_term")}</span>
          <Input className="h-9 text-xs" value={form.default_payment_term_code || ""} onChange={e => setForm((f: any) => ({ ...f, default_payment_term_code: e.target.value }))} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs">{tr("receivables:settings.default_currency")}</span>
          <Input className="h-9 text-xs" value={form.default_currency || ""} onChange={e => setForm((f: any) => ({ ...f, default_currency: e.target.value }))} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs">{tr("receivables:settings.default_credit_limit", { currency: base })}</span>
          <Input type="number" className="h-9 text-xs" value={form.default_credit_limit ?? ""} onChange={e => setForm((f: any) => ({ ...f, default_credit_limit: parseFloat(e.target.value) || 0 }))} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs">{tr("receivables:settings.auto_numbering")}</span>
          <select className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs" value={form.auto_numbering === false ? "0" : "1"} onChange={e => setForm((f: any) => ({ ...f, auto_numbering: e.target.value === "1" }))}>
            <option value="1">{tr("receivables:settings.enabled")}</option><option value="0">{tr("receivables:settings.disabled")}</option>
          </select>
        </label>
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="ar-auto-lettering">{tr("receivables:settings.auto_lettering")}</Label>
          <select id="ar-auto-lettering" className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs" value={form.auto_lettering === false ? "0" : "1"} onChange={e => setForm((f: any) => ({ ...f, auto_lettering: e.target.value === "1" }))}>
            <option value="1">{tr("receivables:settings.enabled")}</option><option value="0">{tr("receivables:settings.disabled_manual_lettering")}</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="ar-close-control">{tr("receivables:settings.close_control")}</Label>
          <select id="ar-close-control" className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs" value={form.close_control ?? "warning"} onChange={e => setForm((f: any) => ({ ...f, close_control: e.target.value }))}>
            {(["off", "info", "warning", "block"] as const).map((k) => <option key={k} value={k}>{tr(`receivables:settings.close_${k}`)}</option>)}
          </select>
          <p className="text-[11px] text-muted-foreground">{tr("receivables:settings.close_control_hint")}</p>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="ar-opening-date-from-gl">{tr("receivables:settings.opening_from_gl")}</Label>
          <select id="ar-opening-date-from-gl" className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs" value={form.opening_date_from_gl === false ? "0" : "1"} onChange={e => setForm((f: any) => ({ ...f, opening_date_from_gl: e.target.value === "1" }))}>
            <option value="1">{tr("receivables:settings.opening_imposed")}</option><option value="0">{tr("receivables:settings.opening_free")}</option>
          </select>
        </div>
        <label className="block space-y-1.5">
          <span className="text-xs">{tr("receivables:settings.late_interest")}</span>
          <Input type="number" step="0.1" className="h-9 text-xs" value={form.late_payment_interest_pct ?? ""} onChange={e => setForm((f: any) => ({ ...f, late_payment_interest_pct: parseFloat(e.target.value) || 0 }))} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs">{tr("receivables:settings.grace_period")}</span>
          <Input type="number" className="h-9 text-xs" value={form.grace_period_days ?? ""} onChange={e => setForm((f: any) => ({ ...f, grace_period_days: parseInt(e.target.value) || 0 }))} />
        </label>
      </div>
      <fieldset className="space-y-3 border-t border-border pt-4">
        <legend className="text-sm font-semibold text-foreground">{tr("receivables:settings.risk_title")}</legend>
        <p className="text-[11px] text-muted-foreground">{tr("receivables:settings.risk_hint")}</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {([["risk_watch_days", tr("receivables:settings.risk_watch"), 0], ["risk_medium_days", tr("receivables:settings.risk_medium"), 30], ["risk_high_days", tr("receivables:settings.risk_high"), 60]] as const).map(([key, label, defaut]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`ar-${key}`} className="text-xs">{label}</Label>
              <Input id={`ar-${key}`} type="number" min={0} max={3650} className="h-9 text-xs" value={form[key] ?? defaut}
                onChange={e => setForm((f: any) => ({ ...f, [key]: e.target.value === "" ? defaut : Math.max(0, parseInt(e.target.value, 10) || 0) }))} />
            </div>
          ))}
        </div>
        {!ordered && (
          <p role="alert" className="text-[11px] text-destructive">{tr("receivables:settings.risk_order")}</p>
        )}
      </fieldset>
      <fieldset className="space-y-3 border-t border-border pt-4">
        <legend className="text-sm font-semibold text-foreground">{tr("receivables:settings.print_title")}</legend>
        <p className="text-[11px] text-muted-foreground">{tr("receivables:settings.print_hint")}</p>
        <div className="space-y-1.5">
          <Label htmlFor="ar-print-invoice" className="text-xs">{tr("receivables:settings.print_invoice")}</Label>
          <Textarea id="ar-print-invoice" maxLength={2000} rows={3} className="text-xs" value={form.print_invoice_terms ?? ""}
            onChange={e => setForm((f: any) => ({ ...f, print_invoice_terms: e.target.value || null }))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ar-print-credit" className="text-xs">{tr("receivables:settings.print_credit")}</Label>
          <Textarea id="ar-print-credit" maxLength={2000} rows={2} className="text-xs" value={form.print_credit_note_terms ?? ""}
            onChange={e => setForm((f: any) => ({ ...f, print_credit_note_terms: e.target.value || null }))} />
        </div>
      </fieldset>
      <Button size="sm" className="text-xs" disabled={update.isPending || !ordered} onClick={() => update.mutate(form)}>
        {update.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : tr("receivables:settings.save")}
      </Button>
    </div>
  );
}

export function PaymentTermsTab() {
  // Affiché aussi dans les paramètres centraux : l'onglet charge lui-même ses traductions.
  useTranslation(["receivables", "maintenance"]);
  const remove = useDeleteARPaymentTerm();
  const { data: terms = [], isLoading, error } = useARPaymentTerms();
  const upsert = useUpsertARPaymentTerm();
  const [editing, setEditing] = useState<any>(null);
  // L'enregistrement se fait par code : une création avec un code existant remplacerait l'autre condition sans le dire.
  const duplicate = editing && terms.some(t => t.id !== editing.id && t.code.trim().toLowerCase() === editing.code.trim().toLowerCase());
  return (
    <div className="min-w-0 bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border flex flex-wrap gap-2 justify-between items-center">
        <h3 className="text-sm font-semibold text-foreground">{tr("receivables:settings.tab_payment")}</h3>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditing({ code: "", label: "", days: 30, discount_percent: 0, is_active: true })}>+ {tr("receivables:settings.add_term")}</Button>
      </div>
      <LedgerList<any> id="ar-payment-terms" label={tr("receivables:settings.tab_payment")} rows={error ? [] : terms} rowKey={(t) => t.id} rowTestId="ar-term-row"
        empty={<ARListState loading={isLoading} error={error}>{tr("receivables:settings.no_term")}</ARListState>}
        columns={[
          text("code", tr("receivables:settings.col_code"), (t) => t.code, { kind: "primary", cellClassName: "font-mono" }),
          text("label", tr("receivables:settings.col_label"), (t) => t.label, { wide: true, cellClassName: "font-medium" }),
          amount("days", tr("receivables:settings.col_days"), (t) => t.days),
          { key: "discount", label: tr("receivables:settings.col_discount"), ...RIGHT, text: (t) => `${formatNumber(Number(t.discount_percent))} %`, sort: (t) => Number(t.discount_percent) },
          { key: "active", label: tr("receivables:settings.active"), filter: "values", text: (t) => (t.is_active ? tr("receivables:settings.active") : tr("receivables:settings.inactive")), cell: (t) => <ActiveState active={t.is_active} /> },
          { key: "actions", label: tr("receivables:settings.col_actions"), ...ACTIONS, cell: (t) => <RowActions>
            <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>{tr("receivables:settings.edit")}</Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={remove.isPending}
              onClick={async () => { if ((await appConfirm(tr("receivables:settings.confirm_delete_term", { code: t.code })))) remove.mutate(t.id); }}>{tr("receivables:settings.delete")}</Button>
          </RowActions> },
        ]} />
      {editing && (
        <EditPanel title={editing.id ? editTitle(editing.code) : tr("receivables:settings.add_term")} error={duplicate && tr("receivables:settings.duplicate_term")}
          disabled={upsert.isPending || Boolean(duplicate) || !editing.code.trim()} onClose={() => setEditing(null)} onSave={() => upsert.mutate(editing, { onSuccess: () => setEditing(null) })}>
          <label><span>{tr("receivables:settings.col_code")}</span><Input value={editing.code} onChange={e => setEditing({ ...editing, code: e.target.value })} /></label>
          <label><span>{tr("receivables:settings.col_label")}</span><Input value={editing.label} onChange={e => setEditing({ ...editing, label: e.target.value })} /></label>
          <label><span>{tr("receivables:settings.col_days")}</span><Input type="number" value={editing.days} onChange={e => setEditing({ ...editing, days: parseInt(e.target.value) || 0 })} /></label>
          <label><span>{tr("receivables:settings.col_discount")}</span><Input type="number" step="0.1" value={editing.discount_percent} onChange={e => setEditing({ ...editing, discount_percent: parseFloat(e.target.value) || 0 })} /></label>
          <ActiveField checked={editing.is_active !== false} onChange={is_active => setEditing({ ...editing, is_active })} />
        </EditPanel>
      )}
    </div>
  );
}

function NumberingTab() {
  const { data: series = [], isLoading, error } = useARNumberingSeries();
  const qc = useQueryClient();
  // Le compteur réel vit à part : la série ne garde que le numéro de départ, qui resterait affiché à 1.
  const registry = useNumberingRegistry();
  const nextNumber = (docType: string, start: number) => registry.data?.find(x => x.doc_type === docType)?.next_number ?? start;
  const typeLabel = (docType: string) => tr(`settings:numbering.types.${docType}`, { defaultValue: docType });
  const update = useUpdateARNumberingSeries();
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<any>({});
  // Mêmes contrôles que la base, dits avant l'envoi plutôt que par un nom de contrainte.
  const issue = editId ? seriesIssue(draft.format ?? "", draft.reset_frequency) : null;
  return (
    <div className="bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border space-y-1">
        <h3 className="text-sm font-semibold text-foreground">{tr("receivables:settings.numbering_title")}</h3>
        <p className="text-[11px] text-muted-foreground">{tr("receivables:settings.numbering_hint")}{" "}
          <Link className="text-primary underline" to="/settings?tab=numbering">{tr("receivables:settings.numbering_link")}</Link></p>
      </div>
      <LedgerList<any> id="ar-numbering" label={tr("receivables:settings.numbering_title")} rows={error ? [] : series} rowKey={(n) => n.id} rowTestId="ar-series-row"
        empty={<ARListState loading={isLoading} error={error}>{tr("receivables:settings.no_series")}</ARListState>}
        columns={[
          text("type", tr("receivables:settings.col_type"), (n) => typeLabel(n.doc_type), { kind: "primary", cellClassName: "font-medium" }),
          text("prefix", tr("receivables:settings.col_prefix"), (n) => n.prefix, { cellClassName: "font-mono" }),
          text("format", tr("receivables:settings.col_format"), (n) => n.format, { cellClassName: "font-mono text-muted-foreground" }),
          { key: "next", label: tr("receivables:settings.col_next"), ...RIGHT, text: (n) => String(nextNumber(n.doc_type, n.next_number)), sort: (n) => Number(nextNumber(n.doc_type, n.next_number)) },
          text("reset", tr("receivables:settings.col_reset"), (n) => RESETS[n.reset_frequency] ?? n.reset_frequency, { filter: "values" }),
          { key: "actions", label: tr("receivables:settings.col_actions"), ...ACTIONS, cell: (n) => <RowActions><Button size="sm" variant="ghost" onClick={() => { setEditId(n.id); setDraft(n); }}>{tr("receivables:settings.edit")}</Button></RowActions> },
        ]} />
      {editId && (
        <EditPanel title={editTitle(typeLabel(draft.doc_type))} error={issue && tr(`settings:numbering.issues.${issue}`)} disabled={update.isPending || Boolean(issue)} onClose={() => setEditId(null)}
          onSave={() => update.mutate({ id: editId, ...draft }, { onSuccess: () => { setEditId(null); void qc.invalidateQueries({ queryKey: ["numbering-registry"] }); } })}>
          <label><span>{tr("receivables:settings.col_prefix")}</span><Input className="font-mono" value={draft.prefix} onChange={e => setDraft({ ...draft, prefix: e.target.value })} /></label>
          <label><span>{tr("receivables:settings.field_format")}</span><Input className="font-mono" value={draft.format} aria-invalid={Boolean(issue)} onChange={e => setDraft({ ...draft, format: e.target.value })} /></label>
          <label><span>{tr("receivables:settings.field_next")}</span><Input type="number" value={draft.next_number} onChange={e => setDraft({ ...draft, next_number: parseInt(e.target.value) || 0 })} /></label>
          <label><span>{tr("receivables:settings.field_reset")}</span>
            <select className={select} value={draft.reset_frequency} onChange={e => setDraft({ ...draft, reset_frequency: e.target.value })}>
              {Object.entries(RESETS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
        </EditPanel>
      )}
    </div>
  );
}

function DunningTab() {
  const remove = useDeleteARDunningRule();
  const { data: rules = [], isLoading, error } = useARDunningRules();
  const currency = useTenantCurrency();
  const upsert = useUpsertARDunningRule();
  const [editing, setEditing] = useState<any>(null);
  // Même règle que les conditions : l'enregistrement se fait par niveau, un doublon remplacerait l'existant.
  const duplicate = editing && rules.some(d => d.id !== editing.id && d.level === editing.level);
  return (
    <div className="min-w-0 bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border flex flex-wrap gap-2 justify-between">
        <h3 className="text-sm font-semibold text-foreground">{tr("receivables:settings.dunning_title")}</h3>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditing({ level: Math.max(0, ...rules.map(d => d.level)) + 1, days_overdue: 0, action: "", fee_amount: 0, template: "", is_active: true })}>+ {tr("receivables:settings.add_level")}</Button>
      </div>
      <LedgerList<any> id="ar-dunning-rules" label={tr("receivables:settings.dunning_title")} rows={error ? [] : rules} rowKey={(d) => d.id} rowTestId="ar-dunning-rule-row"
        empty={<ARListState loading={isLoading} error={error}>{tr("receivables:settings.no_level")}</ARListState>}
        columns={[
          { key: "level", label: tr("receivables:settings.col_level"), kind: "primary", cellClassName: "font-medium", text: (d) => tr("receivables:settings.level", { level: d.level }), sort: (d) => d.level },
          { key: "days", label: tr("receivables:settings.col_days_overdue"), ...RIGHT, text: (d) => `${d.days_overdue}+`, sort: (d) => d.days_overdue },
          text("action", tr("receivables:settings.col_action"), (d) => d.action, { wide: true }),
          amount("fee", tr("receivables:settings.col_late_fee", { currency }), (d) => Number(d.fee_amount)),
          text("template", tr("receivables:settings.col_template"), (d) => d.template, { wide: true, cellClassName: "text-muted-foreground" }),
          { key: "active", label: tr("receivables:settings.active"), filter: "values", text: (d) => (d.is_active ? tr("receivables:settings.active") : tr("receivables:settings.inactive")), cell: (d) => <ActiveState active={d.is_active} /> },
          { key: "actions", label: tr("receivables:settings.col_actions"), ...ACTIONS, cell: (d) => <RowActions>
            <Button size="sm" variant="ghost" onClick={() => setEditing(d)}>{tr("receivables:settings.edit")}</Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={remove.isPending}
              onClick={async () => { if ((await appConfirm(tr("receivables:settings.confirm_delete_level", { level: d.level })))) remove.mutate(d.id); }}>{tr("receivables:settings.delete")}</Button>
          </RowActions> },
        ]} />
      {editing && (
        <EditPanel title={editing.id ? editTitle(tr("receivables:settings.level", { level: rules.find(d => d.id === editing.id)?.level ?? editing.level })) : tr("receivables:settings.add_level")} error={duplicate && tr("receivables:settings.duplicate_level")}
          disabled={upsert.isPending || Boolean(duplicate)} onClose={() => setEditing(null)} onSave={() => upsert.mutate(editing, { onSuccess: () => setEditing(null) })}>
          <label><span>{tr("receivables:settings.col_level")}</span><Input type="number" value={editing.level} onChange={e => setEditing({ ...editing, level: parseInt(e.target.value) || 1 })} /></label>
          <label><span>{tr("receivables:settings.col_days_overdue")}</span><Input type="number" value={editing.days_overdue} onChange={e => setEditing({ ...editing, days_overdue: parseInt(e.target.value) || 0 })} /></label>
          <label className="sm:col-span-2"><span>{tr("receivables:settings.col_action")}</span><Input value={editing.action} onChange={e => setEditing({ ...editing, action: e.target.value })} /></label>
          <label><span>{tr("receivables:settings.col_fee", { currency })}</span><Input type="number" value={editing.fee_amount} onChange={e => setEditing({ ...editing, fee_amount: parseFloat(e.target.value) || 0 })} /></label>
          <ActiveField checked={editing.is_active !== false} onChange={is_active => setEditing({ ...editing, is_active })} />
          <label className="sm:col-span-2"><span>{tr("receivables:settings.col_template")}</span><Input value={editing.template || ""} onChange={e => setEditing({ ...editing, template: e.target.value })} />
            <span className="text-xs text-muted-foreground">{tr("receivables:settings.template_hint", { fields: DUNNING_FIELDS })}</span></label>
        </EditPanel>
      )}
    </div>
  );
}

function NotificationsTab() {
  const remove = useDeleteARNotificationRule();
  const { data: rules = [], isLoading, error } = useARNotificationRules();
  const upsert = useUpsertARNotificationRule();
  const toggle = useToggleARNotificationRule();
  const [editing, setEditing] = useState<any>(null);
  return (
    <div className="min-w-0 bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border flex flex-wrap gap-2 justify-between">
        <h3 className="text-sm font-semibold text-foreground">{tr("receivables:settings.notifications_title")}</h3>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditing({ trigger_condition: "", channel: "email", recipients: "", is_active: true })}>+ {tr("receivables:settings.add_rule")}</Button>
      </div>
      <LedgerList<any> id="ar-settings-notifications" label={tr("receivables:settings.notifications_title")} rows={error ? [] : rules} rowKey={(r) => r.id} rowTestId="ar-notification-rule-row"
        empty={<ARListState loading={isLoading} error={error}>{tr("receivables:settings.no_rule")}</ARListState>}
        columns={[
          text("trigger", tr("receivables:settings.col_trigger"), (r) => r.trigger_condition, { kind: "primary", cellClassName: "font-medium" }),
          text("channel", tr("receivables:settings.col_channel"), (r) => CHANNELS[r.channel] ?? r.channel, { filter: "values" }),
          text("recipients", tr("receivables:settings.col_recipients"), (r) => r.recipients, { wide: true, cellClassName: "text-muted-foreground" }),
          { key: "count", label: tr("receivables:control.col_count"), ...RIGHT, text: (r) => tr("receivables:settings.triggered", { count: r.trigger_count }), sort: (r) => r.trigger_count },
          { key: "active", label: tr("receivables:settings.active"), filter: "values", text: (r) => (r.is_active ? tr("receivables:settings.active") : tr("receivables:settings.inactive")), cell: (r) => <ActiveState active={r.is_active} /> },
          { key: "actions", label: tr("receivables:settings.col_actions"), ...ACTIONS, cell: (r) => <RowActions>
            <Button size="sm" variant="ghost" onClick={() => toggle.mutate({ id: r.id, is_active: !r.is_active })}>{r.is_active ? tr("receivables:settings.pause") : tr("receivables:settings.resume")}</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>{tr("receivables:settings.edit")}</Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={remove.isPending}
              onClick={async () => { if ((await appConfirm(tr("receivables:settings.confirm_delete_rule")))) remove.mutate(r.id); }}>{tr("receivables:settings.delete")}</Button>
          </RowActions> },
        ]} />
      {editing && (
        <EditPanel title={editing.id ? editTitle(tr("receivables:settings.notifications_title")) : tr("receivables:settings.add_rule")} disabled={upsert.isPending} onClose={() => setEditing(null)} onSave={() => upsert.mutate(editing, { onSuccess: () => setEditing(null) })}>
          <label className="sm:col-span-2"><span>{tr("receivables:settings.col_trigger")}</span><Input value={editing.trigger_condition} onChange={e => setEditing({ ...editing, trigger_condition: e.target.value })} /></label>
          <label><span>{tr("receivables:settings.col_channel")}</span>
            <select className={select} value={editing.channel} onChange={e => setEditing({ ...editing, channel: e.target.value })}>
              {Object.entries(CHANNELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
          <label><span>{tr("receivables:settings.col_recipients")}</span><Input value={editing.recipients} onChange={e => setEditing({ ...editing, recipients: e.target.value })} /></label>
        </EditPanel>
      )}
    </div>
  );
}

export default function ARSettings() {
  useTranslation(["receivables", "settings", "maintenance"]);
  const currency = useTenantCurrency();
  const [activeTab, setActiveTab] = useState("general");
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("receivables:common.finance") }, { label: tr("receivables:common.module"), href: "/receivables" }, { label: tr("receivables:settings.crumb") }]} />
      <PageHeader title={tr("receivables:settings.title")} />
      <GuidanceBanner title={tr("receivables:settings.title")} description={tr("receivables:settings.banner")} />
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("receivables:settings.views")} className="flex gap-1 border-b border-border overflow-x-auto max-w-full">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="general">{activeTab === "general" && <GeneralTab />}</TabsContent>
      <TabsContent value="glposting">{activeTab === "glposting" && <div className="flex flex-col gap-4"><ModulePostingSettings modules={["AR", "TRE"]} kinds={["customer"]} /><GlTransferPanel module="AR" /></div>}</TabsContent>
      <TabsContent value="payment">{activeTab === "payment" && <PaymentTermsTab />}</TabsContent>
      <TabsContent value="numbering">{activeTab === "numbering" && <NumberingTab />}</TabsContent>
      <TabsContent value="notifications">{activeTab === "notifications" && <NotificationsTab />}</TabsContent>
      <TabsContent value="dunning">{activeTab === "dunning" && <DunningTab />}</TabsContent>
      <TabsContent value="currency">{activeTab === "currency" && (
        <div className="bg-card border border-border rounded-lg p-5 max-w-2xl space-y-2 text-xs text-muted-foreground">
          <p>{tr("receivables:settings.currency_base", { currency })}</p>
          <p>{tr("receivables:settings.currency_text")}{" "}
            <Link className="text-primary underline" to="/settings?tab=currency">{tr("receivables:settings.currency_link")}</Link></p>
        </div>
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}
