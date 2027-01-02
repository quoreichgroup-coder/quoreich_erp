import { useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { LedgerList, text } from "@/components/ledger-grid";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Switch } from "@/components/ui/switch";
import { useAPGeneralSettings, useUpdateAPGeneralSettings } from "@/hooks/use-ap-data";
import { usePaymentTerms, useSavePaymentTerm, useSaveTransferFormat, useTransferFormats } from "@/hooks/use-ap-payments";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTreasuryAccountChoices } from "@/hooks/use-treasury-accounts";
import { missingFields, termPayload, termProblem, termTotal, TRANSFER_FIELDS, type PaymentTerm, type TermDraft, type TransferColumn, type TransferFormat } from "@/lib/ap-payments";
import { formatNumber } from "@/lib/locale-format";

const FIELD = "h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:h-9 sm:text-sm";
const LINK = "h-auto min-h-11 justify-start whitespace-normal p-0 text-left md:min-h-0";
const useCanEdit = () => (useMyAccess().data?.permissions ?? []).includes("ap.settings");

function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useTranslation("payables");
  return <div role="alert" className="flex flex-wrap items-center gap-3 p-3 text-sm text-destructive"><span className="min-w-0 flex-1">{(error as Error).message}</span>
    <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={retry}>{t("proposals.retry")}</Button></div>;
}

/** Échéances d'une condition en une phrase : « 30 % à 0 jour + 70 % à 60 jours fin de mois ». */
function useTermText() {
  const { t } = useTranslation("payables");
  return (term: Pick<PaymentTerm, "lines">) => term.lines.map((l) => t(l.end_of_month ? "payment_settings.line_eom" : "payment_settings.line_days", { pct: formatNumber(Number(l.percentage), { maximumFractionDigits: 4 }), count: Number(l.days) })).join(" + ");
}

export function PaymentTermsCard() {
  const { t } = useTranslation("payables");
  const query = usePaymentTerms();
  const describe = useTermText();
  const canEdit = useCanEdit();
  const [open, setOpen] = useState<PaymentTerm | "new" | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const state = (p: { is_active: boolean }) => t(p.is_active ? "settings.active" : "settings.inactive");
  return <Card className="min-w-0 border-border" data-testid="ap-payment-terms">
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0 p-4 pb-2"><div className="min-w-0"><CardTitle className="text-sm">{t("payment_settings.terms_title")}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{t("payment_settings.terms_help")}</p></div>
      {canEdit && <Button size="sm" className="max-md:min-h-11" onClick={(e) => { trigger.current = e.currentTarget; setOpen("new"); }}><Plus className="mr-1 size-4" aria-hidden />{t("payment_settings.new_term")}</Button>}</CardHeader>
    <CardContent className="p-0">{query.isError ? <Failed error={query.error} retry={() => void query.refetch()} /> : query.isPending ? <p role="status" className="p-4 text-sm text-muted-foreground">{t("proposals.loading")}</p>
      : <LedgerList<PaymentTerm> id="ap-payment-terms" rows={query.data ?? []} rowKey={(p) => p.id} rowTestId="ap-term-row" label={t("payment_settings.terms_title")} empty={t("payment_settings.no_term")}
        columns={[
          { key: "code", label: t("settings.col_code"), kind: "primary", text: (p) => p.code, cell: (p) => canEdit ? <Button variant="link" className={LINK} onClick={(e) => { trigger.current = e.currentTarget; setOpen(p); }}>{p.code}</Button> : p.code },
          text("label", t("settings.col_label"), (p) => p.label, { wide: true }),
          text("lines", t("payment_settings.installments"), describe, { wide: true }),
          text("discount", t("payment_settings.discount"), (p) => (p.discount_pct ? t("payment_settings.discount_text", { pct: formatNumber(Number(p.discount_pct)), count: Number(p.discount_days) }) : "—")),
          text("active", t("settings.col_active"), state, { filter: "values" }),
        ]} />}</CardContent>
    {open && <TermPanel term={open === "new" ? null : open} returnFocusRef={trigger} onClose={() => setOpen(null)} />}
  </Card>;
}

function TermPanel({ term, returnFocusRef, onClose }: { term: PaymentTerm | null; returnFocusRef: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { t } = useTranslation("payables");
  const save = useSavePaymentTerm();
  const [form, setForm] = useState<TermDraft>(() => term ? { code: term.code, label: term.label, is_active: term.is_active, discount_pct: term.discount_pct == null ? "" : String(term.discount_pct),
    discount_days: term.discount_days == null ? "" : String(term.discount_days), lines: term.lines.map((l) => ({ percentage: String(l.percentage), days: String(l.days), end_of_month: l.end_of_month })) }
    : { code: "", label: "", is_active: true, discount_pct: "", discount_days: "", lines: [{ percentage: "100", days: "30", end_of_month: false }] });
  const problem = termProblem(form);
  const set = (patch: Partial<TermDraft>) => setForm((f) => ({ ...f, ...patch }));
  const line = (i: number, patch: Partial<TermDraft["lines"][number]>) => set({ lines: form.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const rest = Math.max(0, Math.round((100 - termTotal(form.lines)) * 10_000) / 10_000);
  return <Dialog open onOpenChange={onClose}><SidePanelContent size="form" returnFocusRef={returnFocusRef} data-testid="ap-term-form">
    <DialogHeader><DialogTitle>{term ? t("payment_settings.term_title", { code: term.code }) : t("payment_settings.new_term")}</DialogTitle></DialogHeader>
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor="term-code">{t("settings.col_code")}</Label><Input id="term-code" className={FIELD} maxLength={20} value={form.code} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") })} /></div>
      <div className="space-y-1.5"><Label htmlFor="term-label">{t("settings.col_label")}</Label><Input id="term-label" className={FIELD} value={form.label} onChange={(e) => set({ label: e.target.value })} /></div>
    </div>
    <fieldset className="space-y-3"><legend className="text-sm font-semibold">{t("payment_settings.installments")}</legend>
      {form.lines.map((l, i) => <div key={i} className="grid grid-cols-2 items-end gap-2 rounded border border-border p-3 sm:grid-cols-[1fr_1fr_auto_auto]">
        <div className="space-y-1.5"><Label htmlFor={`term-pct-${i}`}>{t("payment_settings.percentage", { n: i + 1 })}</Label><Input id={`term-pct-${i}`} inputMode="decimal" className={FIELD} value={l.percentage} onChange={(e) => line(i, { percentage: e.target.value })} /></div>
        <div className="space-y-1.5"><Label htmlFor={`term-days-${i}`}>{t("payment_settings.days", { n: i + 1 })}</Label><Input id={`term-days-${i}`} type="number" min={0} className={FIELD} value={l.days} onChange={(e) => line(i, { days: e.target.value })} /></div>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9"><input type="checkbox" className="size-4" checked={l.end_of_month} onChange={(e) => line(i, { end_of_month: e.target.checked })} />{t("payment_settings.end_of_month")}</label>
        <Button variant="ghost" size="icon" className="size-11 justify-self-end sm:size-9" disabled={form.lines.length === 1} aria-label={t("payment_settings.remove_line", { n: i + 1 })} onClick={() => set({ lines: form.lines.filter((_, j) => j !== i) })}><Trash2 className="size-4" aria-hidden /></Button>
      </div>)}
      <div className="flex flex-wrap items-center justify-between gap-2"><Button size="sm" variant="outline" className="max-md:min-h-11" onClick={() => set({ lines: [...form.lines, { percentage: rest ? String(rest) : "", days: "", end_of_month: false }] })}>{t("payment_settings.add_line")}</Button>
        <span className="text-sm tabular-nums" data-testid="ap-term-total">{t("payment_settings.total_pct", { pct: formatNumber(termTotal(form.lines), { maximumFractionDigits: 4 }) })}</span></div>
    </fieldset>
    <fieldset className="grid grid-cols-2 gap-3"><legend className="mb-2 text-sm font-semibold">{t("payment_settings.discount")}</legend>
      <div className="space-y-1.5"><Label htmlFor="term-discount">{t("payment_settings.discount_pct")}</Label><Input id="term-discount" inputMode="decimal" className={FIELD} value={form.discount_pct} onChange={(e) => set({ discount_pct: e.target.value })} /></div>
      <div className="space-y-1.5"><Label htmlFor="term-discount-days">{t("payment_settings.discount_days")}</Label><Input id="term-discount-days" type="number" min={0} className={FIELD} value={form.discount_days} onChange={(e) => set({ discount_days: e.target.value })} /></div>
      <p className="col-span-2 text-xs text-muted-foreground">{t("payment_settings.discount_optional")}</p></fieldset>
    <div className="flex items-center justify-between gap-3"><Label htmlFor="term-active">{t("payment_settings.usable")}</Label><Switch id="term-active" checked={form.is_active} onCheckedChange={(is_active) => set({ is_active })} /></div>
    {problem && <p role="status" className="text-sm text-muted-foreground">{t(`payment_settings.problem_${problem}`)}</p>}
    <DialogFooter><Button variant="outline" className="max-md:min-h-11" onClick={onClose}>{t("proposals.close")}</Button>
      <Button className="max-md:min-h-11" disabled={!!problem || save.isPending} onClick={() => save.mutate({ id: term?.id ?? null, data: termPayload(form) }, { onSuccess: onClose })}>{t("payment_settings.save_term")}</Button></DialogFooter>
  </SidePanelContent></Dialog>;
}

/** Arrondi des échéances et escompte : l'escompte reste éteint tant que le comptable n'a pas choisi son compte (V626). */
export function DiscountCard() {
  const { data: s } = useAPGeneralSettings();
  if (!s) return null;
  return <UnsavedZone className="block" version={`${s.discount_enabled}|${s.discount_vat_adjust}|${s.payment_rounding_step}`}><DiscountForm settings={s} /></UnsavedZone>;
}

function DiscountForm({ settings: s }: { settings: any }) {
  const { t } = useTranslation("payables");
  const zone = useUnsavedZone();
  const update = useUpdateAPGeneralSettings();
  const canEdit = useCanEdit();
  const [enabled, setEnabled] = useState<boolean>(s.discount_enabled ?? false);
  const [vat, setVat] = useState<boolean>(s.discount_vat_adjust ?? false);
  const [step, setStep] = useState(String(s.payment_rounding_step ?? 1));
  const n = Number(step.replace(",", "."));
  const row = (id: string, label: string, help: string, checked: boolean, set: (v: boolean) => void, disabled = false) => <div className="flex items-center justify-between gap-3 rounded border border-border p-3">
    <div><Label htmlFor={id} className="text-xs font-medium">{label}</Label><p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p></div>
    <Switch id={id} aria-describedby={`${id}-help`} checked={checked} onCheckedChange={set} disabled={!canEdit || disabled} /></div>;
  return <Card className="max-w-2xl border-border" data-testid="ap-discount-settings"><CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("payment_settings.discount_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3 p-4 pt-0">
      {row("ap-discount", t("payment_settings.discount_enabled"), t("payment_settings.discount_enabled_help"), enabled, setEnabled)}
      {row("ap-discount-vat", t("payment_settings.discount_vat"), t("payment_settings.discount_vat_help"), vat, setVat, !enabled)}
      <div className="space-y-1.5"><Label htmlFor="ap-rounding" className="text-xs">{t("payment_settings.rounding")}</Label>
        <Input id="ap-rounding" inputMode="decimal" className={`${FIELD} sm:w-40`} disabled={!canEdit} aria-describedby="ap-rounding-help" value={step} onChange={(e) => setStep(e.target.value)} />
        <p id="ap-rounding-help" className="text-xs text-muted-foreground">{t("payment_settings.rounding_help")}</p></div>
      {canEdit && <Button size="sm" className="max-md:min-h-11" disabled={!(n > 0) || update.isPending}
        onClick={() => update.mutate({ discount_enabled: enabled, discount_vat_adjust: vat, payment_rounding_step: n }, { onSuccess: zone.saved })}>{t("payment_settings.save_discount")}</Button>}
    </CardContent></Card>;
}

const NEW_FORMAT: TransferFormat = { code: "", label: "", encoding: "UTF-8", separator: ";", header_row: true, date_format: "DD/MM/YYYY", decimal_separator: ",", amount_decimals: 0, is_active: true, accounts: [], columns: [] };

export function TransferFormatsCard() {
  const { t } = useTranslation("payables");
  const query = useTransferFormats();
  const accounts = useTreasuryAccountChoices();
  const canEdit = useCanEdit();
  const [open, setOpen] = useState<TransferFormat | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const field = (c: TransferColumn) => (c.field ? t(`payment_settings.field_${c.field}`) : `« ${c.value ?? ""} »`);
  const fresh = (): TransferFormat => ({ ...NEW_FORMAT, columns: (["supplier_name", "bank_account", "amount", "reference"] as const).map((f) => ({ header: t(`payment_settings.field_${f}`), field: f })) });
  return <Card className="min-w-0 border-border" data-testid="ap-transfer-formats">
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0 p-4 pb-2"><div className="min-w-0"><CardTitle className="text-sm">{t("payment_settings.formats_title")}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{t("payment_settings.formats_help")}</p></div>
      {canEdit && <Button size="sm" className="max-md:min-h-11" onClick={(e) => { trigger.current = e.currentTarget; setOpen(fresh()); }}><Plus className="mr-1 size-4" aria-hidden />{t("payment_settings.new_format")}</Button>}</CardHeader>
    <CardContent className="p-0">{query.isError ? <Failed error={query.error} retry={() => void query.refetch()} /> : query.isPending ? <p role="status" className="p-4 text-sm text-muted-foreground">{t("proposals.loading")}</p>
      : <LedgerList<TransferFormat> id="ap-transfer-formats" rows={query.data ?? []} rowKey={(f) => f.id!} rowTestId="ap-format-row" label={t("payment_settings.formats_title")} empty={t("payment_settings.no_format")}
        columns={[
          { key: "label", label: t("settings.col_label"), kind: "primary", text: (f) => f.label, cell: (f) => canEdit ? <Button variant="link" className={LINK} onClick={(e) => { trigger.current = e.currentTarget; setOpen(f); }}>{f.label}</Button> : f.label },
          text("accounts", t("payment_settings.format_accounts"), (f) => (f.accounts ?? []).map((a) => accounts.data?.find((b) => b.id === a.bank_account_id)?.name).filter(Boolean).join(", ") || "—", { wide: true }),
          text("columns", t("payment_settings.columns"), (f) => f.columns.map(field).join(" · "), { wide: true }),
          text("active", t("settings.col_active"), (f) => t(f.is_active ? "settings.active" : "settings.inactive"), { filter: "values" }),
        ]} />}</CardContent>
    {open && <FormatPanel format={open} returnFocusRef={trigger} onClose={() => setOpen(null)} />}
  </Card>;
}

function FormatPanel({ format, returnFocusRef, onClose }: { format: TransferFormat; returnFocusRef: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { t } = useTranslation("payables");
  const save = useSaveTransferFormat();
  const banks = (useTreasuryAccountChoices().data ?? []).filter((a) => a.account_type === "bank" && a.is_active);
  const [form, setForm] = useState<TransferFormat>(format);
  const [linked, setLinked] = useState<string[]>((format.accounts ?? []).map((a) => a.bank_account_id));
  const set = (patch: Partial<TransferFormat>) => setForm((f) => ({ ...f, ...patch }));
  const column = (i: number, next: TransferColumn) => set({ columns: form.columns.map((c, j) => (j === i ? next : c)) });
  // L'en-tête suit le contenu, sauf si l'utilisateur a écrit celui de sa banque.
  const nextHeader = (c: TransferColumn, field: string) => (!c.header.trim() || (c.field ? c.header === t(`payment_settings.field_${c.field}`) : c.header === c.value) ? t(`payment_settings.field_${field}`) : c.header);
  const missing = missingFields(form.columns);
  const codeOk = /^[a-z0-9][a-z0-9._-]{0,39}$/.test(form.code);
  const pick = <K extends keyof TransferFormat>(key: K, label: string, options: [string, string][], parse: (v: string) => unknown = (v) => v) => <div className="space-y-1.5"><Label htmlFor={`fmt-${key}`}>{label}</Label>
    <select id={`fmt-${key}`} className={FIELD} value={String(form[key])} onChange={(e) => set({ [key]: parse(e.target.value) } as Partial<TransferFormat>)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>;
  return <Dialog open onOpenChange={onClose}><SidePanelContent size="document" returnFocusRef={returnFocusRef} data-testid="ap-format-form">
    <DialogHeader><DialogTitle>{format.id ? format.label : t("payment_settings.new_format")}</DialogTitle></DialogHeader>
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor="fmt-label">{t("payment_settings.format_label")}</Label><Input id="fmt-label" className={FIELD} value={form.label} onChange={(e) => set({ label: e.target.value })} /></div>
      <div className="space-y-1.5"><Label htmlFor="fmt-code">{t("settings.col_code")}</Label><Input id="fmt-code" className={FIELD} value={form.code} onChange={(e) => set({ code: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, "") })} /></div>
    </div>
    <fieldset className="space-y-1"><legend className="text-sm font-semibold">{t("payment_settings.format_accounts")}</legend>
      {banks.map((b) => <label key={b.id} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-8"><input type="checkbox" className="size-4" checked={linked.includes(b.id)}
        onChange={(e) => setLinked(e.target.checked ? [...linked, b.id] : linked.filter((x) => x !== b.id))} />{b.name}</label>)}</fieldset>
    <fieldset className="space-y-2"><legend className="text-sm font-semibold">{t("payment_settings.columns_order")}</legend>
      {form.columns.map((c, i) => <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
        <div className="space-y-1.5"><Label htmlFor={`fmt-field-${i}`}>{t("payment_settings.content", { n: i + 1 })}</Label>
          <select id={`fmt-field-${i}`} className={FIELD} value={c.field ?? "__value"} onChange={(e) => column(i, e.target.value === "__value" ? { header: c.header, value: "" } : { header: nextHeader(c, e.target.value), field: e.target.value })}>
            {TRANSFER_FIELDS.map((f) => <option key={f} value={f}>{t(`payment_settings.field_${f}`)}</option>)}<option value="__value">{t("payment_settings.fixed_value")}</option></select></div>
        <div className="space-y-1.5"><Label htmlFor={`fmt-header-${i}`}>{t(c.field ? "payment_settings.header" : "payment_settings.fixed_value_n", { n: i + 1 })}</Label>
          <Input id={`fmt-header-${i}`} className={FIELD} value={c.field ? c.header : c.value ?? ""} onChange={(e) => column(i, c.field ? { ...c, header: e.target.value } : { header: c.header || e.target.value, value: e.target.value })} /></div>
        <Button variant="ghost" size="icon" className="size-11 sm:size-9" aria-label={t("payment_settings.remove_column", { n: i + 1 })} onClick={() => set({ columns: form.columns.filter((_, j) => j !== i) })}><Trash2 className="size-4" aria-hidden /></Button>
      </div>)}
      <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={() => set({ columns: [...form.columns, { header: t("payment_settings.field_payment_date"), field: "payment_date" }] })}>{t("payment_settings.add_column")}</Button>
    </fieldset>
    <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-3"><legend className="mb-2 text-sm font-semibold">{t("payment_settings.writing")}</legend>
      {pick("separator", t("payment_settings.separator"), [[";", t("payment_settings.semicolon")], [",", t("payment_settings.comma")], ["|", "|"], ["TAB", t("payment_settings.tab")]])}
      {pick("encoding", t("payment_settings.encoding"), [["UTF-8", "UTF-8"], ["ISO-8859-1", "ISO-8859-1"], ["WINDOWS-1252", "Windows-1252"]])}
      {pick("date_format", t("payment_settings.date_format"), ["DD/MM/YYYY", "YYYY-MM-DD", "DDMMYYYY", "YYYYMMDD"].map((f) => [f, { "DD/MM/YYYY": "31/12/2026", "YYYY-MM-DD": "2026-12-31", DDMMYYYY: "31122026", YYYYMMDD: "20261231" }[f]!]))}
      {pick("decimal_separator", t("payment_settings.decimal"), [[",", t("payment_settings.comma")], [".", t("payment_settings.dot")]])}
      {pick("amount_decimals", t("payment_settings.decimals"), [["0", "0"], ["1", "1"], ["2", "2"], ["3", "3"]], Number)}
      <label className="flex min-h-11 items-center gap-2 self-end text-sm sm:min-h-9"><input type="checkbox" className="size-4" checked={form.header_row} onChange={(e) => set({ header_row: e.target.checked })} />{t("payment_settings.header_row")}</label>
    </fieldset>
    <div className="flex items-center justify-between gap-3"><Label htmlFor="fmt-active">{t("payment_settings.usable")}</Label><Switch id="fmt-active" checked={form.is_active} onCheckedChange={(is_active) => set({ is_active })} /></div>
    {missing.length > 0 && <p role="status" className="text-sm text-muted-foreground">{t("payment_settings.missing", { fields: missing.map((f) => t(`payment_settings.field_${f}`)).join(", ") })}</p>}
    <DialogFooter><Button variant="outline" className="max-md:min-h-11" onClick={onClose}>{t("proposals.close")}</Button>
      <Button className="max-md:min-h-11" disabled={!codeOk || !form.label.trim() || missing.length > 0 || save.isPending}
        onClick={() => save.mutate({ id: form.id ?? null, data: { code: form.code, label: form.label, encoding: form.encoding, separator: form.separator, header_row: form.header_row, date_format: form.date_format, decimal_separator: form.decimal_separator,
          amount_decimals: form.amount_decimals, columns: form.columns, is_active: form.is_active, bank_account_ids: linked } }, { onSuccess: onClose })}>{t("payment_settings.save_format")}</Button></DialogFooter>
  </SidePanelContent></Dialog>;
}
