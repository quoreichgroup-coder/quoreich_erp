import { useMemo, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { apiPost, isApiEnabled } from "@/api/client";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TreasuryAccountSelect } from "@/components/TreasuryAccountSelect";
import { useSupplierAdvances } from "@/components/SupplierAdvances";
import { useAPCreditNotes } from "@/hooks/use-supplier-returns";
import { useSuppliers } from "@/hooks/use-ap-data";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { lineAccountChoices } from "@/lib/ap-invoice-defaults";
import { round2 } from "@/lib/invoice-lines";
import { advanceToSettle } from "@/lib/settlement";
import { localIsoDate, formatDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

/*
 * Crédits fournisseurs (V511, modèle des crédits clients V49) : avance versée ou surplus d'un avoir. Le crédit s'impute sur
 * une autre facture du même fournisseur ou se rembourse ; un avoir se saisit aussi sans facture d'origine (ristourne).
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const today = () => localIsoDate();
const num = (s: string) => Number(String(s).replace(",", ".").replace(/\s/g, "")) || 0;
const L = (key: string, values?: Record<string, unknown>) => tr(`payables:credits.${key}`, values);
const field = "h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs";
const panel = "max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base";

export type SupplierCredit = { kind: "advance" | "credit_note"; id: string; number: string; supplier_id: string; supplier_name: string; date: string; available: number; currency?: string | null; exchange_rate?: number | null };

/** Valeur comptable d'un crédit en devise, ramenée à sa devise au cours du crédit (V819). */
const inCurrency = (c: SupplierCredit, value: number) => (c.currency && c.exchange_rate ? fmt(value / c.exchange_rate) : "");

/** Avances et avoirs encore disponibles, les plus anciens d'abord. */
export function useSupplierCredits(supplierId?: string): SupplierCredit[] {
  const { data: advances } = useSupplierAdvances();
  const { data: notes } = useAPCreditNotes();
  return useMemo(() => [
    ...(advances ?? []).map((a) => ({ kind: "advance" as const, id: a.id, number: a.advance_number, supplier_id: a.supplier_id, supplier_name: a.supplier_name ?? "", date: a.paid_date, available: round2(Number(a.available)), currency: a.currency, exchange_rate: a.exchange_rate })),
    ...(notes ?? []).map((n) => ({ kind: "credit_note" as const, id: n.id, number: n.credit_note_number, supplier_id: n.supplier_id, supplier_name: n.supplier_name, date: n.credit_date,
      available: round2(Number(n.total) - Number(n.amount_allocated) - Number(n.amount_refunded ?? 0)), currency: n.currency, exchange_rate: n.exchange_rate })),
  ].filter((c) => c.available > 0 && (!supplierId || c.supplier_id === supplierId)).sort((a, b) => a.date.localeCompare(b.date)), [advances, notes, supplierId]);
}

function useCreditAction<T>(route: (i: T) => string, body: (i: T) => Record<string, unknown>, fn: (i: T) => string, args: (i: T) => Record<string, unknown>, done: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (i: T) => {
      if (isApiEnabled()) { await apiPost(route(i), body(i)); return; }
      const { error } = await (supabase as any).rpc(fn(i), args(i));
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of ["supplier-advances", "ap-credit-notes", "ap-invoices", "ap-payments", "ap-aging", "ap-payable-ledger"]) qc.invalidateQueries({ queryKey: [k] });
      invalidateTreasury(qc);
      toast.success(L(done));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

type ApplyInput = { credit: SupplierCredit; invoiceId: string; amount: number };
const useApplySupplierCredit = () => useCreditAction<ApplyInput>(
  (i) => `/api/v1/ap/${i.credit.kind === "advance" ? "supplier-advances" : "credit-notes"}/${i.credit.id}/applications`,
  (i) => ({ invoice_id: i.invoiceId, amount: i.amount, apply_date: today() }),
  (i) => (i.credit.kind === "advance" ? "apply_supplier_advance" : "apply_supplier_credit_note"),
  (i) => ({ _invoice_id: i.invoiceId, [i.credit.kind === "advance" ? "_advance_id" : "_credit_note_id"]: i.credit.id, _amount: i.amount, _apply_date: today() }),
  "applied_done");

type RefundInput = { credit: SupplierCredit; amount: number; date: string; method: string; reference: string; bankAccountId: string; rate: number | null };
const useRefundSupplierCredit = () => useCreditAction<RefundInput>(
  () => "/api/v1/ap/supplier-refunds",
  (i) => ({ source_type: i.credit.kind, source_id: i.credit.id, amount: i.amount, refund_date: i.date, payment_method: i.method, reference: i.reference || null, bank_account_id: i.bankAccountId || null, exchange_rate: i.rate }),
  () => "refund_supplier_credit",
  (i) => ({ _source_type: i.credit.kind, _source_id: i.credit.id, _amount: i.amount, _refund_date: i.date, _payment_method: i.method, _reference: i.reference || null, _bank_account_id: i.bankAccountId || null, _exchange_rate: i.rate }),
  "refunded_done");

type DirectLine = { account_id: string; description: string; amount: string; tax_code_id: string };
type DirectInput = { supplierId: string; reason: string; date: string; reference: string; lines: DirectLine[] };
const linesOf = (i: DirectInput) => i.lines.map((l) => ({ account_id: l.account_id, description: l.description.trim() || null, amount: num(l.amount), tax_code_id: l.tax_code_id || null }));
const useCreateSupplierCreditNote = () => useCreditAction<DirectInput>(
  () => "/api/v1/ap/credit-notes",
  (i) => ({ supplier_id: i.supplierId, reason: i.reason.trim(), credit_date: i.date, supplier_reference: i.reference.trim() || null, lines: linesOf(i) }),
  () => "create_supplier_credit_note",
  (i) => ({ _supplier_id: i.supplierId, _reason: i.reason.trim(), _credit_date: i.date, _supplier_reference: i.reference.trim() || null, _lines: linesOf(i) }),
  "created_done");

/** Dans le panneau d'une facture approuvée : avances et avoirs disponibles du fournisseur, montant proposé modifiable. */
export function InvoiceSupplierCredits({ invoice, canApply }: { invoice: { id: string; supplier_id: string; total: number; amount_paid: number; approval_status: string; status: string; currency?: string | null; exchange_rate?: number | null }; canApply: boolean }) {
  useTranslation("payables");
  const credits = useSupplierCredits(invoice.supplier_id);
  const apply = useApplySupplierCredit();
  const base = useBaseCurrency();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const outstanding = round2(Number(invoice.total) - Number(invoice.amount_paid));
  if (credits.length === 0 || invoice.approval_status !== "approved" || outstanding <= 0) return null;
  return (
    <section aria-label={L("available_for")} className="space-y-2 rounded-md border border-border p-3" data-testid="invoice-supplier-advances">
      <h4 className="text-xs font-medium">{L("available_for")}</h4>
      {credits.map((c) => {
        const due = advanceToSettle(outstanding, invoice, c);
        const proposed = Math.min(c.available, due);
        const value = typed[c.id] === undefined ? proposed : num(typed[c.id]);
        return (
          <div key={c.id} className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 break-words">{L("available_line", { kind: L(c.kind), number: c.number, date: formatDate(c.date), amount: `${fmt(c.available)} ${base}${c.currency ? ` (${inCurrency(c, c.available)} ${c.currency})` : ""}` })}</span>
            {canApply && <div className="flex items-center gap-2">
              <Input aria-label={L("apply_amount", { number: c.number })} inputMode="decimal" className="h-8 w-28 text-right text-xs max-sm:min-h-11 max-sm:text-base" value={typed[c.id] ?? String(proposed)}
                onChange={(e) => setTyped((t) => ({ ...t, [c.id]: e.target.value }))} />
              <Button size="sm" variant="outline" className="text-xs max-sm:min-h-11" disabled={apply.isPending || value <= 0 || value > proposed}
                onClick={() => apply.mutate({ credit: c, invoiceId: invoice.id, amount: value }, { onSuccess: () => setTyped((t) => { const { [c.id]: _, ...rest } = t; return rest; }) })}>
                {L("apply", { amount: `${fmt(value)} ${base}` })}</Button>
            </div>}
            {canApply && due !== outstanding && <p className="w-full text-muted-foreground">{L("advance_rate_hint")}</p>}
          </div>
        );
      })}
    </section>
  );
}

/** Remboursement reçu du fournisseur : avance ou avoir non imputé. */
export function RefundSupplierCreditDialog({ credit, onClose, returnFocusRef }: { credit: SupplierCredit; onClose: () => void; returnFocusRef?: RefObject<HTMLElement | null> }) {
  useTranslation("payables");
  const base = useBaseCurrency();
  const refund = useRefundSupplierCredit();
  const [f, setF] = useState({ amount: String(credit.available), date: today(), method: "bank_transfer", reference: "", bankAccountId: "", rate: "" });
  const value = num(f.amount);
  const error = value <= 0 || value > credit.available ? L("refund_max", { amount: fmt(credit.available), currency: base }) : f.date < credit.date ? L("refund_date", { date: formatDate(credit.date) }) : null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" returnFocusRef={returnFocusRef} className={panel}>
        <DialogHeader>
          <DialogTitle className="text-sm">{L("refund_title", { number: credit.number })}</DialogTitle>
          <DialogDescription className="text-xs">{L(credit.kind === "advance" ? "refund_hint_advance" : "refund_hint_credit", { name: credit.supplier_name })}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-refund-amount">{L(credit.currency ? "amount_book" : "amount", { currency: base })}</Label>
            <Input id="ap-refund-amount" inputMode="decimal" className="h-8 text-right text-xs" value={f.amount} onChange={(e) => setF((x) => ({ ...x, amount: e.target.value }))} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-refund-date">{tr("payables:advances.date")}</Label>
            <Input id="ap-refund-date" type="date" className="h-8 text-xs" value={f.date} onChange={(e) => setF((x) => ({ ...x, date: e.target.value }))} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-refund-method">{tr("payables:advances.method")}</Label>
            <select id="ap-refund-method" className={field} value={f.method} onChange={(e) => setF((x) => ({ ...x, method: e.target.value }))}>
              {["bank_transfer", "check", "cash", "mobile_money"].map((m) => <option key={m} value={m}>{tr(`payables:advances.${m}`)}</option>)}
            </select></div>
          <TreasuryAccountSelect id="ap-refund-treasury" method={f.method} value={f.bankAccountId} onChange={(v) => setF((x) => ({ ...x, bankAccountId: v }))} />
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-refund-reference">{tr("payables:advances.reference")}</Label>
            <Input id="ap-refund-reference" className="h-8 text-xs" value={f.reference} onChange={(e) => setF((x) => ({ ...x, reference: e.target.value }))} /></div>
          {credit.currency && <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-refund-rate">{tr("payables:advances.rate", { currency: credit.currency, base })}</Label>
            <Input id="ap-refund-rate" inputMode="decimal" className="h-8 text-xs" placeholder={tr("payables:advances.rate_ph")} value={f.rate} onChange={(e) => setF((x) => ({ ...x, rate: e.target.value }))} /></div>}
          {credit.currency && <p className="text-xs text-muted-foreground sm:col-span-2">{L("refund_fx_hint", { amount: `${inCurrency(credit, value)} ${credit.currency}` })}</p>}
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{tr("payables:advances.cancel")}</Button>
          <Button size="sm" disabled={!!error || refund.isPending} onClick={() => refund.mutate({ credit, amount: value, date: f.date, method: f.method, reference: f.reference, bankAccountId: f.bankAccountId, rate: credit.currency ? num(f.rate) || null : null }, { onSuccess: onClose })}>
            {refund.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{L("refund_save", credit.currency ? { amount: inCurrency(credit, value), currency: credit.currency } : { amount: fmt(value), currency: base })}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

const EMPTY: DirectLine = { account_id: "", description: "", amount: "", tax_code_id: "" };
/** Avoir sans facture d'origine (D5) : fournisseur, motif, lignes avec compte obligatoire et code TVA. */
export function SupplierCreditNoteDialog({ onClose, returnFocusRef }: { onClose: () => void; returnFocusRef?: RefObject<HTMLElement | null> }) {
  useTranslation("payables");
  const base = useBaseCurrency();
  const { data: suppliers = [] } = useSuppliers();
  const { data: accounts = [] } = useGLAccounts();
  const { data: taxCodes = [] } = useTaxCodes();
  const choices = lineAccountChoices(accounts);
  const create = useCreateSupplierCreditNote();
  const [f, setF] = useState({ supplierId: "", reason: "", date: today(), reference: "" });
  const [lines, setLines] = useState<DirectLine[]>([EMPTY]);
  const set = (i: number, patch: Partial<DirectLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const taxOf = (l: DirectLine) => round2((num(l.amount) * Number(taxCodes.find((t) => t.id === l.tax_code_id)?.rate ?? 0)) / 100);
  const net = round2(lines.reduce((s, l) => s + num(l.amount), 0)), tax = round2(lines.reduce((s, l) => s + taxOf(l), 0));
  const error = !f.supplierId ? L("need_supplier") : !f.reason.trim() ? L("need_reason") : lines.some((l) => !l.account_id || num(l.amount) <= 0) ? L("need_lines") : null;
  const touched = !!f.supplierId || !!f.reason || lines.some((l) => l.account_id || l.amount);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" returnFocusRef={returnFocusRef} className={panel}>
        <DialogHeader>
          <DialogTitle className="text-sm">{L("direct_title")}</DialogTitle>
          <DialogDescription className="text-xs">{L("direct_hint")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor="ap-direct-supplier">{tr("payables:advances.supplier_required")}</Label>
            <select id="ap-direct-supplier" className={field} value={f.supplierId} onChange={(e) => setF((x) => ({ ...x, supplierId: e.target.value }))}>
              <option value="">{tr("payables:advances.select")}</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></div>
          <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor="ap-direct-reason">{L("reason")}</Label>
            <Input id="ap-direct-reason" className="h-8 text-xs" placeholder={L("reason_ph")} value={f.reason} onChange={(e) => setF((x) => ({ ...x, reason: e.target.value }))} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-direct-date">{L("date")}</Label>
            <Input id="ap-direct-date" type="date" className="h-8 text-xs" value={f.date} onChange={(e) => setF((x) => ({ ...x, date: e.target.value }))} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-direct-reference">{L("supplier_number")}</Label>
            <Input id="ap-direct-reference" className="h-8 text-xs" value={f.reference} onChange={(e) => setF((x) => ({ ...x, reference: e.target.value }))} /></div>
        </div>
        <fieldset className="min-w-0 space-y-3 rounded-md border border-border p-3">
          <legend className="px-1 text-xs font-medium">{L("lines")}</legend>
          {lines.map((l, i) => (
            <div key={i} className="grid min-w-0 grid-cols-2 gap-2 border-b border-border pb-3 last:border-0 last:pb-0 sm:grid-cols-4">
              <select aria-label={L("line_account", { line: i + 1 })} className={`${field} col-span-2`} value={l.account_id} onChange={(e) => set(i, { account_id: e.target.value })}>
                <option value="">{L("choose_account")}</option>
                {choices.map((g) => <optgroup key={g.label} label={g.label}>{g.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</optgroup>)}
              </select>
              <Input aria-label={L("line_amount", { line: i + 1 })} placeholder={L("net")} inputMode="decimal" className="h-8 text-right text-xs" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} />
              <select aria-label={L("line_tax", { line: i + 1 })} className={field} value={l.tax_code_id} onChange={(e) => set(i, { tax_code_id: e.target.value })}>
                <option value="">{L("no_tax")}</option>
                {taxCodes.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.code} ({fmt(Number(t.rate))} %)</option>)}
              </select>
              <Input aria-label={L("line_label", { line: i + 1 })} placeholder={L("label_ph")} className="col-span-2 h-8 text-xs sm:col-span-3" value={l.description} onChange={(e) => set(i, { description: e.target.value })} />
              <Button type="button" size="sm" variant="ghost" className="text-xs max-sm:col-span-2 max-sm:min-h-11" disabled={lines.length < 2} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>{L("remove")}</Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" className="text-xs max-sm:min-h-11" onClick={() => setLines((ls) => [...ls, EMPTY])}>{L("add")}</Button>
        </fieldset>
        <dl className="flex flex-wrap justify-end gap-x-6 gap-y-1 text-xs tabular-nums" data-testid="ap-direct-credit-total">
          <div className="flex gap-2"><dt className="text-muted-foreground">{L("net")}</dt><dd>{fmt(net)}</dd></div>
          <div className="flex gap-2"><dt className="text-muted-foreground">{L("tax")}</dt><dd>{fmt(tax)}</dd></div>
          <div className="flex gap-2 font-semibold"><dt>{L("total")}</dt><dd>{fmt(net + tax)} {base}</dd></div>
        </dl>
        {error && touched && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{tr("payables:advances.cancel")}</Button>
          <Button size="sm" disabled={!!error || create.isPending} onClick={() => create.mutate({ ...f, lines }, { onSuccess: onClose })}>
            {create.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{L("post")}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}
