import { useEffect, useState, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { TreasuryAccountSelect } from "@/components/TreasuryAccountSelect";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { documentFileName, exportDocument } from "@/components/DocumentDetail";
import { dateFr } from "@/lib/document-pdf";
import { useAPGeneralSettings } from "@/hooks/use-ap-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";

/*
 * Avances et acomptes versés aux fournisseurs (V127) : versement (débit 4091 / crédit trésorerie, droit ap.pay, mêmes
 * contrôles de coordonnées bancaires que les paiements), imputation sur une facture approuvée du même fournisseur
 * (débit 401 / crédit 4091), registre versé / imputé / disponible.
 */
const db = supabase as any;
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const METHODS = ["bank_transfer", "check", "cash", "mobile_money"] as const;
const methodLabel = (m: string) => ((METHODS as readonly string[]).includes(m) ? tr(`payables:advances.${m}`) : m);

export interface SupplierAdvance {
  id: string; advance_number: string; supplier_id: string; supplier_name?: string; paid_date: string; amount: number;
  amount_applied: number; available: number; currency: string | null; fx_amount: number | null; reference: string | null;
}

export function useSupplierAdvances() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["supplier-advances", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<SupplierAdvance[]> => {
      if (isApiEnabled()) return apiGet<SupplierAdvance[]>("/api/v1/ap/supplier-advances");
      const { data, error } = await db.from("ap_supplier_advances").select("*, supplier:suppliers(name)").order("paid_date", { ascending: false }).limit(1000);
      if (error) throw error;
      return (data ?? []).map((a: any) => ({ ...a, supplier_name: a.supplier?.name, available: Number(a.amount) - Number(a.amount_applied) }));
    },
  });
}

/** Pièce de l'avance versée : en-tête (fournisseur, date, mode), ligne du versement, pied versé / imputé / disponible. */
export function supplierAdvanceDocument(a: SupplierAdvance & { payment_method?: string | null }, base: string, settings: Record<string, unknown> | null = null) {
  const title = tr("payables:advances.doc_title", { number: a.advance_number });
  const foreign = !!a.currency && a.currency !== base;
  return {
    title, fileName: documentFileName(title),
    header: [[tr("payables:advances.supplier"), a.supplier_name ?? "—"], [tr("payables:advances.paid_on"), dateFr(a.paid_date)],
      [tr("payables:advances.method"), a.payment_method ? methodLabel(a.payment_method) : "—"], [tr("payables:advances.reference"), a.reference || "—"],
      ...(foreign ? [[tr("payables:advances.currency"), `${a.currency} · ${fmt(Number(a.fx_amount))} ${a.currency}`] as [string, string]] : [])] as [string, string][],
    columns: [{ label: tr("payables:advances.line_label") }, { label: tr("payables:advances.amount_in", { currency: base }), align: "right" as const }],
    rows: [[tr("payables:advances.line_text"), fmt(a.amount)]],
    footer: [[tr("payables:advances.paid"), `${fmt(a.amount)} ${base}`], [tr("payables:advances.applied_invoices"), `${fmt(a.amount_applied)} ${base}`],
      [tr("payables:advances.available"), `${fmt(a.available)} ${base}`, true]] as [string, string, boolean?][],
    currency: base, amountInWords: false, bankDetails: false, signatures: printSignatures(settings, "advance"),
  };
}

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  for (const k of ["supplier-advances", "ap-invoices", "ap-payments", "journal-entries", "bank-transactions", "treasury-accounts"]) qc.invalidateQueries({ queryKey: [k] });
}

export function useRecordSupplierAdvance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { supplier_id: string; paid_date: string; payment_method: string; reference: string; amount: number | null;
      bank_account_id: string | null; currency: string | null; fx_amount: number | null; exchange_rate: number | null }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/ap/supplier-advances", a); return; }
      const { error } = await db.rpc("record_supplier_advance", {
        _supplier_id: a.supplier_id, _paid_date: a.paid_date, _payment_method: a.payment_method, _reference: a.reference, _amount: a.amount,
        _bank_account_id: a.bank_account_id, _currency: a.currency, _fx_amount: a.fx_amount, _exchange_rate: a.exchange_rate,
      });
      if (error) throw error;
    },
    onSuccess: () => { invalidate(qc); toast.success(tr("payables:advances.recorded")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useApplySupplierAdvance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { advance_id: string; invoice_id: string; amount: number }) => {
      if (isApiEnabled()) { await apiPost(`/api/v1/ap/supplier-advances/${a.advance_id}/applications`, { invoice_id: a.invoice_id, amount: a.amount, apply_date: today() }); return; }
      const { error } = await db.rpc("apply_supplier_advance", { _invoice_id: a.invoice_id, _advance_id: a.advance_id, _amount: a.amount, _apply_date: today() });
      if (error) throw error;
    },
    onSuccess: () => { invalidate(qc); toast.success(tr("payables:advances.applied_done")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Versement d'une avance : fournisseur, date, mode, compte de trésorerie, montant (en devise si choisie). */
export function SupplierAdvanceDialog({ open, onClose, suppliers, returnFocusRef }: { open: boolean; onClose: () => void; suppliers: { id: string; name: string; currency?: string | null }[]; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  const record = useRecordSupplierAdvance();
  const base = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  const [f, setF] = useState({ supplier: "", date: today(), method: "bank_transfer", bank: "", reference: "", amount: "", currency: "", rate: "" });
  useEffect(() => { if (open) setF({ supplier: "", date: today(), method: "bank_transfer", bank: "", reference: "", amount: "", currency: "", rate: "" }); }, [open]);
  const foreign = Boolean(f.currency) && f.currency !== base;
  const n = (v: string) => (v === "" ? null : Number(v.replace(",", ".")));
  const amount = n(f.amount);
  const valid = Boolean(f.supplier) && amount != null && amount > 0;
  const submit = () => record.mutate({
    supplier_id: f.supplier, paid_date: f.date, payment_method: f.method, reference: f.reference, bank_account_id: f.bank || null,
    amount: foreign ? null : amount, currency: foreign ? f.currency : null, fx_amount: foreign ? amount : null, exchange_rate: foreign ? n(f.rate) : null,
  }, { onSuccess: onClose });
  const supplierCurrency = suppliers.find((s) => s.id === f.supplier)?.currency ?? null;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" returnFocusRef={returnFocusRef} className="max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base">
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("payables:advances.title")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("payables:advances.hint")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <div className="col-span-1 space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor="adv-supplier">{tr("payables:advances.supplier_required")}</Label>
            <select id="adv-supplier" className="w-full h-9 px-3 rounded-md border border-input bg-background text-sm" value={f.supplier}
              onChange={(e) => { const c = suppliers.find((s) => s.id === e.target.value)?.currency ?? ""; setF((x) => ({ ...x, supplier: e.target.value, currency: c && c !== base ? c : "" })); }}>
              <option value="">{tr("payables:advances.select")}</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="adv-date">{tr("payables:advances.date")}</Label>
            <Input id="adv-date" type="date" className="h-8 text-xs" value={f.date} onChange={(e) => setF((x) => ({ ...x, date: e.target.value }))} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="adv-method">{tr("payables:advances.method")}</Label>
            <select id="adv-method" className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs" value={f.method} onChange={(e) => setF((x) => ({ ...x, method: e.target.value }))}>
              {METHODS.map((v) => <option key={v} value={v}>{methodLabel(v)}</option>)}
            </select></div>
          <TreasuryAccountSelect id="adv-treasury" method={f.method} value={f.bank} onChange={(v) => setF((x) => ({ ...x, bank: v }))} />
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="adv-ref">{tr("payables:advances.reference")}</Label>
            <Input id="adv-ref" className="h-8 text-xs" value={f.reference} onChange={(e) => setF((x) => ({ ...x, reference: e.target.value }))} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="adv-currency">{tr("payables:advances.currency")}</Label>
            <select id="adv-currency" className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs" value={f.currency || base}
              onChange={(e) => setF((x) => ({ ...x, currency: e.target.value === base ? "" : e.target.value }))}>
              {currencyChoices(base, rates, supplierCurrency).map((c) => <option key={c} value={c}>{c === base ? tr("payables:advances.company_currency", { currency: c }) : c}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="adv-amount">{tr("payables:advances.amount_required", { currency: foreign ? f.currency : base })}</Label>
            <Input id="adv-amount" inputMode="decimal" className="h-8 text-xs text-right" value={f.amount} onChange={(e) => setF((x) => ({ ...x, amount: e.target.value }))} /></div>
          {foreign && <div className="space-y-1.5"><Label className="text-xs" htmlFor="adv-rate">{tr("payables:advances.rate", { currency: f.currency, base })}</Label>
            <Input id="adv-rate" inputMode="decimal" className="h-8 text-xs text-right" placeholder={tr("payables:advances.rate_ph")} value={f.rate} onChange={(e) => setF((x) => ({ ...x, rate: e.target.value }))} /></div>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>{tr("payables:advances.cancel")}</Button>
          <Button size="sm" className="text-xs" disabled={!valid || record.isPending} onClick={submit} data-testid="supplier-advance-save">
            {record.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{tr("payables:advances.save")}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

/** Registre des avances : versé, imputé, disponible. */
export function SupplierAdvancesList() {
  const { data = [], isLoading } = useSupplierAdvances();
  const base = useBaseCurrency();
  const { data: apSettings } = useAPGeneralSettings();
  const sum = (rows: SupplierAdvance[], of: (a: SupplierAdvance) => number) => `${fmt(rows.reduce((s, a) => s + Number(of(a)), 0))} ${base}`;
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card" data-testid="supplier-advances">
      <LedgerList<SupplierAdvance> id="ap-supplier-advances" rows={data} rowKey={(a) => a.id} rowTestId="supplier-advance-row" label={tr("payables:advances.list")}
        empty={isLoading ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : tr("payables:advances.empty")}
        columns={[
          text("number", tr("payables:advances.number"), (a) => a.advance_number, { kind: "primary", cellClassName: "font-mono md:whitespace-nowrap" }),
          text("supplier", tr("payables:advances.supplier"), (a) => a.supplier_name, { wide: true }),
          day("date", tr("payables:advances.date"), (a) => a.paid_date),
          { ...amount<SupplierAdvance>("paid", tr("payables:advances.paid"), (a) => Number(a.amount)),
            cell: (a) => <>{fmt(a.amount)} {base}{a.currency ? ` (${fmt(Number(a.fx_amount))} ${a.currency})` : ""}</> },
          amount("applied", tr("payables:advances.applied"), (a) => Number(a.amount_applied)),
          { ...amount<SupplierAdvance>("available", tr("payables:advances.available"), (a) => Number(a.available)), cellClassName: "text-right font-medium tabular-nums whitespace-nowrap" },
          { key: "actions", label: tr("payables:advances.document"), kind: "actions", pin: "end", cell: (a) => <Button size="sm" variant="outline" className="h-11 text-xs md:h-7" data-testid="supplier-advance-print"
            aria-label={tr("payables:advances.print_label", { number: a.advance_number })} onClick={() => void exportDocument("pdf", supplierAdvanceDocument(a, base, apSettings))}>{tr("payables:advances.print")}</Button> },
        ]}
        total={(rows) => <TotalBar testId="ap-supplier-advances-total" label={tr("payables:advances.total")} values={[[tr("payables:advances.paid"), sum(rows, (a) => a.amount)],
          [tr("payables:advances.applied"), sum(rows, (a) => a.amount_applied)], [tr("payables:advances.available"), sum(rows, (a) => a.available)]]} />} />
    </div>
  );
}

/** Dans le panneau d'une facture approuvée : avances disponibles du fournisseur, imputation. */
export function InvoiceSupplierAdvances({ invoice, canApply }: { invoice: { id: string; supplier_id: string; total: number; amount_paid: number; approval_status: string; status: string }; canApply: boolean }) {
  const { data = [] } = useSupplierAdvances();
  const apply = useApplySupplierAdvance();
  const base = useBaseCurrency();
  const outstanding = Math.round((Number(invoice.total) - Number(invoice.amount_paid)) * 100) / 100;
  const open = data.filter((a) => a.supplier_id === invoice.supplier_id && Number(a.available) > 0);
  if (open.length === 0 || invoice.approval_status !== "approved" || invoice.status === "paid") return null;
  return (
    <div className="rounded-md border border-border p-3 space-y-2" data-testid="invoice-supplier-advances">
      <p className="text-xs font-medium">{tr("payables:advances.available_for")}</p>
      {open.map((a) => {
        const proposed = Math.min(Number(a.available), outstanding);
        return (
          <div key={a.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
            <span className="min-w-0 break-words">{tr("payables:advances.available_line", { number: a.advance_number, date: dateFr(a.paid_date), amount: `${fmt(a.available)} ${base}` })}</span>
            {canApply && <Button size="sm" variant="outline" className="text-xs" disabled={apply.isPending || proposed <= 0}
              onClick={() => apply.mutate({ advance_id: a.id, invoice_id: invoice.id, amount: proposed })}>{tr("payables:advances.apply", { amount: `${fmt(proposed)} ${base}` })}</Button>}
          </div>
        );
      })}
    </div>
  );
}
