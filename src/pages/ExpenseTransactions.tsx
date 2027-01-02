import { GlTransferAction } from "@/components/GlTransferPanel";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { BudgetOverrideAction } from "@/components/BudgetOverrideAction";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { LedgerList, amount, day, text } from "@/components/ledger-grid";
import { EntryLink } from "@/components/AssetLedgerTabs";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useMemo, useState } from "react";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { localIsoDate, formatDate, formatDateTime, formatNumber } from "@/lib/locale-format";
import { ExpenseCancelDialog } from "@/components/ExpenseLedgerPanels";
import { useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { ExportButtons } from "@/components/ExportButtons";
import { TreasuryAccountSelect } from "@/components/TreasuryAccountSelect";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, check, useBulkRun, useSelection } from "@/components/BulkSelection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Plus, Trash2 } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import {
  useCancelExpense, useDecideExpense, useDeleteExpenseDraft, useEmployeesForExpenses, useExpenseCategories, useExpenseReports,
  useExpenseSettings, usePayExpense, usePostExpense, useSaveExpenseDraft, useSubmitExpense, useExpenseRates, useExpenseAdvances, usePayAdvance, useRefundAdvance,
  useAttachReceipt, openReceipt, RATE_UNIT, useCancelExpensePayment, useReopenExpense, useCancelExpenseAdvance, useCancelAdvanceRefund, fetchDefaultPostingDate,
  type ExpenseAdvance, type ExpenseLine, type ExpenseReport,
} from "@/hooks/use-expenses";
import { useProjectChoices } from "@/hooks/use-projects";
import { EXPENSE_STATUS, NO_TAX, convert, effectiveTaxCode, mayDecide, policyIssues, splitTtc } from "@/lib/expenses";
import { moduleRpc } from "@/api/rpc";

/*
 * Notes de frais → Transactions (V109) : notes (les siennes ; toutes avec « expenses.view_all »),
 * approbations, comptabilisation et remboursement. Chaque action passe par la fonction de la base
 * qui applique droits, niveaux, séparation des tâches et période ouverte.
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const today = () => localIsoDate();
const num = (s: string) => Number(String(s).replace(/\s/g, "").replace(",", ".")) || 0;
const who = (r: ExpenseReport) => (r.employee ? `${r.employee.first_name} ${r.employee.last_name}` : "—");
const reportId = (r: ExpenseReport) => r.id;
/** Étape attendue d'une note soumise, sinon la pièce comptable. */
const levelOrEntry = (r: ExpenseReport) => (r.status === "submitted" ? r.approvals.find((a) => a.status === "pending")?.level_label : undefined) ?? r.entry?.piece_number ?? "";

function usePerms() {
  const { data } = useMyAccess();
  const p = new Set(data?.permissions ?? []);
  return {
    submit: p.has("expenses.submit") || p.has("expenses.manage"), manage: p.has("expenses.manage"), viewAll: p.has("expenses.view_all"),
    approve: (lvl: number) => p.has(`expenses.approve_l${Math.min(lvl, 3)}`), post: p.has("expenses.post"), pay: p.has("expenses.pay"), export: p.has("expenses.export"),
    cancel: p.has("expenses.cancel"),
  };
}

type LineForm = { kind: "expense" | "rate"; expense_date: string; category_id: string; rate_id: string; quantity: string; description: string; merchant: string;
  receipt_ref: string; amount: string; tax_code_id: string; currency: string; exchange_rate: string; project_id: string };
const emptyLine = (base: string): LineForm => ({ kind: "expense", expense_date: today(), category_id: "", rate_id: "", quantity: "", description: "", merchant: "", receipt_ref: "",
  amount: "", tax_code_id: "", currency: base, exchange_rate: "", project_id: "" });

function ExpenseDialog({ report, onClose }: { report: ExpenseReport | null; onClose: () => void }) {
  useTranslation("expenses");
  const base = useTenantCurrency();
  const { data: employees = [] } = useEmployeesForExpenses();
  const { data: categories = [] } = useExpenseCategories();
  const { data: rates = [] } = useExpenseRates();
  const { data: settings = null } = useExpenseSettings();
  const { data: taxes = [] } = useTaxCodes();
  const { data: projects = [] } = useProjectChoices();
  const save = useSaveExpenseDraft();
  const submit = useSubmitExpense();
  const [head, setHead] = useState({
    employee_id: report?.employee_id ?? "", purpose: report?.purpose ?? "", period_start: report?.period_start ?? "", period_end: report?.period_end ?? "", notes: report?.notes ?? "",
  });
  const [lines, setLines] = useState<LineForm[]>(report?.lines.length ? report.lines.map((l) => ({
    kind: l.rate_id ? "rate" : "expense", expense_date: l.expense_date, category_id: l.category_id ?? "", rate_id: l.rate_id ?? "", quantity: l.quantity == null ? "" : String(l.quantity),
    description: l.description ?? "", merchant: l.merchant ?? "", receipt_ref: l.receipt_ref ?? "",
    amount: String(l.original_amount ?? l.amount), tax_code_id: l.no_tax ? NO_TAX : l.tax_code_id ?? "", currency: l.original_currency ?? base,
    exchange_rate: l.exchange_rate == null ? "" : String(l.exchange_rate), project_id: l.project_id ?? "" })) : [emptyLine(base)]);
  const activeCats = categories.filter((c) => c.is_active || lines.some((l) => l.category_id === c.id));
  const activeRates = rates.filter((r) => r.is_active || lines.some((l) => l.rate_id === r.id));
  const activeProjects = projects.filter((p) => p.status === "active" || lines.some((l) => l.project_id === p.id));
  const rateOf = (id: string) => rates.find((r) => r.id === id);
  const taxRate = (id: string) => taxes.find((t) => t.id === id)?.rate ?? 0;
  const effectiveTax = (l: LineForm) => (l.kind === "rate" ? "" : effectiveTaxCode(l.tax_code_id, categories.find((c) => c.id === l.category_id)?.default_tax_code_id));
  const foreign = (l: LineForm) => l.kind === "expense" && l.currency.trim().toUpperCase() !== base;
  /** Montant de la ligne dans la devise de la société (barème × quantité, contre-valeur, ou TTC saisi). */
  const amountOf = (l: LineForm) => l.kind === "rate" ? convert(num(l.quantity), rateOf(l.rate_id)?.rate ?? 0)
    : foreign(l) ? convert(num(l.amount), num(l.exchange_rate)) : num(l.amount);
  const totals = lines.reduce((s, l) => { const a = amountOf(l); const x = splitTtc(a, taxRate(effectiveTax(l))); return { ttc: s.ttc + a, net: s.net + x.net, tax: s.tax + x.tax }; }, { ttc: 0, net: 0, tax: 0 });
  const issues = [
    ...policyIssues(lines.map((l) => ({ expense_date: l.expense_date, category_id: (l.kind === "rate" ? rateOf(l.rate_id)?.category_id : l.category_id) || null,
      amount: amountOf(l), receipt_ref: l.receipt_ref, on_rate: l.kind === "rate" })), categories, settings, today()),
    ...lines.flatMap((l, i) => (foreign(l) && !(num(l.exchange_rate) > 0) ? [tr("expenses:policy.fx_rate_required", { n: i + 1, currency: l.currency.toUpperCase() })] : [])),
  ];
  const set = (i: number, k: keyof LineForm, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const draft = () => ({
    id: report?.id, employee_id: head.employee_id, purpose: head.purpose, period_start: head.period_start || null, period_end: head.period_end || null, notes: head.notes || null,
    lines: lines.filter((l) => amountOf(l) > 0).map((l, i): Omit<ExpenseLine, "id" | "net_amount" | "tax_amount"> => ({ line_no: i + 1, expense_date: l.expense_date,
      category_id: l.kind === "rate" ? rateOf(l.rate_id)?.category_id ?? null : l.category_id || null, description: l.description.trim(), merchant: l.merchant.trim() || null,
      receipt_ref: l.receipt_ref.trim() || null, amount: amountOf(l), tax_code_id: l.kind === "rate" || l.tax_code_id === NO_TAX ? null : l.tax_code_id || null, no_tax: l.kind !== "rate" && l.tax_code_id === NO_TAX, project_id: l.project_id || null,
      rate_id: l.kind === "rate" ? l.rate_id || null : null, quantity: l.kind === "rate" ? num(l.quantity) : null,
      original_currency: foreign(l) ? l.currency.trim().toUpperCase() : null, original_amount: foreign(l) ? num(l.amount) : null, exchange_rate: foreign(l) ? num(l.exchange_rate) : null })),
  });
  const busy = save.isPending || submit.isPending;
  const sel = "h-8 rounded-md border border-input bg-background px-1 text-xs";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-sm">{report ? tr("expenses:transactions.dialog_title_edit", { number: report.report_number }) : tr("expenses:transactions.dialog_title_new")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("expenses:transactions.dialog_desc")}</DialogDescription>
        </DialogHeader>
        <section aria-label={tr("expenses:transactions.section_header")} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="ndf-employee" className="text-xs font-medium">{tr("expenses:transactions.employee_required")}</label>
            <select id="ndf-employee" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={head.employee_id} onChange={(e) => setHead({ ...head, employee_id: e.target.value })}>
              <option value="">{tr("expenses:shared.choose")}</option>
              {employees.filter((e) => e.status === "active" || e.id === head.employee_id).map((e) => <option key={e.id} value={e.id}>{e.matricule} — {e.last_name} {e.first_name}</option>)}
            </select></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="ndf-purpose" className="text-xs font-medium">{tr("expenses:transactions.purpose_label")}</label>
            <Input id="ndf-purpose" className="h-8 text-xs" value={head.purpose} onChange={(e) => setHead({ ...head, purpose: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="ndf-from" className="text-xs font-medium">{tr("expenses:transactions.from")}</label>
            <Input id="ndf-from" type="date" className="h-8 text-xs" value={head.period_start} onChange={(e) => setHead({ ...head, period_start: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="ndf-to" className="text-xs font-medium">{tr("expenses:transactions.to")}</label>
            <Input id="ndf-to" type="date" className="h-8 text-xs" value={head.period_end} onChange={(e) => setHead({ ...head, period_end: e.target.value })} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="ndf-notes" className="text-xs font-medium">{tr("expenses:transactions.notes")}</label>
            <Input id="ndf-notes" className="h-8 text-xs" value={head.notes} onChange={(e) => setHead({ ...head, notes: e.target.value })} /></div>
        </section>
        <section aria-label={tr("expenses:transactions.section_lines")} className="space-y-2">
          {lines.map((l, i) => {
            const a = amountOf(l);
            const x = splitTtc(a, taxRate(effectiveTax(l)));
            return (
              <div key={i} className="border border-border rounded-md p-2 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-2 items-end" data-testid="expense-line-form">
                <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-kind-${i}`}>{tr("expenses:shared.type")}</label>
                  <select id={`ndf-kind-${i}`} aria-label={tr("expenses:transactions.line_type_aria", { n: i + 1 })} className={`${sel} w-full`} value={l.kind} onChange={(e) => set(i, "kind", e.target.value)}>
                    <option value="expense">{tr("expenses:transactions.kind_expense")}</option><option value="rate" disabled={activeRates.length === 0}>{tr("expenses:transactions.kind_rate")}</option></select></div>
                <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-date-${i}`}>{tr("expenses:shared.date")}</label>
                  <Input id={`ndf-date-${i}`} aria-label={tr("expenses:transactions.date_aria", { n: i + 1 })} type="date" className="h-8 text-xs" value={l.expense_date} onChange={(e) => set(i, "expense_date", e.target.value)} /></div>
                {l.kind === "rate" ? <>
                  <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-rate-${i}`}>{tr("expenses:transactions.rate")}</label>
                    <select id={`ndf-rate-${i}`} aria-label={tr("expenses:transactions.rate_aria", { n: i + 1 })} className={`${sel} w-full`} value={l.rate_id} onChange={(e) => set(i, "rate_id", e.target.value)}>
                      <option value="">—</option>{activeRates.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name} ({fmt(r.rate)} / {RATE_UNIT[r.unit]})</option>)}</select></div>
                  <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-qty-${i}`}>{tr("expenses:transactions.quantity")} {l.rate_id ? `(${RATE_UNIT[rateOf(l.rate_id)!.unit]})` : ""}</label>
                    <Input id={`ndf-qty-${i}`} aria-label={tr("expenses:transactions.quantity_aria", { n: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right" value={l.quantity} onChange={(e) => set(i, "quantity", e.target.value)} /></div>
                </> : <>
                  <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-cat-${i}`}>{tr("expenses:shared.category")}</label>
                    <select id={`ndf-cat-${i}`} aria-label={tr("expenses:transactions.category_aria", { n: i + 1 })} className={`${sel} w-full`} value={l.category_id} onChange={(e) => set(i, "category_id", e.target.value)}>
                      <option value="">—</option>{activeCats.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}</select></div>
                  <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-amount-${i}`}>{tr("expenses:transactions.amount_ttc")}{foreign(l) ? ` (${l.currency.toUpperCase()})` : ""}</label>
                    <Input id={`ndf-amount-${i}`} aria-label={tr("expenses:transactions.amount_ttc_aria", { n: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right" value={l.amount} onChange={(e) => set(i, "amount", e.target.value)} /></div>
                </>}
                <div className="space-y-1 md:col-span-2"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-desc-${i}`}>{tr("expenses:transactions.description")}</label>
                  <Input id={`ndf-desc-${i}`} aria-label={tr("expenses:transactions.description_aria", { n: i + 1 })} className="h-8 text-xs" value={l.description} onChange={(e) => set(i, "description", e.target.value)} /></div>
                {l.kind === "expense" && <>
                  <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-merchant-${i}`}>{tr("expenses:transactions.merchant")}</label>
                    <Input id={`ndf-merchant-${i}`} aria-label={tr("expenses:transactions.merchant_aria", { n: i + 1 })} className="h-8 text-xs" value={l.merchant} onChange={(e) => set(i, "merchant", e.target.value)} /></div>
                  <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-receipt-${i}`}>{tr("expenses:shared.receipt")}</label>
                    <Input id={`ndf-receipt-${i}`} aria-label={tr("expenses:transactions.receipt_aria", { n: i + 1 })} className="h-8 text-xs" placeholder={tr("expenses:transactions.receipt_placeholder")} value={l.receipt_ref} onChange={(e) => set(i, "receipt_ref", e.target.value)} /></div>
                  <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-tax-${i}`}>{tr("expenses:shared.vat_code")}</label>
                    <select id={`ndf-tax-${i}`} aria-label={tr("expenses:transactions.vat_code_aria", { n: i + 1 })} className={`${sel} w-full`} value={l.tax_code_id} onChange={(e) => set(i, "tax_code_id", e.target.value)}>
                      <option value="">{categories.find((c) => c.id === l.category_id)?.default_tax_code_id ? tr("expenses:transactions.tax_from_category") : tr("expenses:transactions.tax_none")}</option>
                      {(l.tax_code_id === NO_TAX || categories.find((c) => c.id === l.category_id)?.default_tax_code_id) && <option value={NO_TAX}>{tr("expenses:transactions.tax_none")}</option>}
                      {taxes.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.code} ({fmt(t.rate)} %)</option>)}</select></div>
                  <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-cur-${i}`}>{tr("expenses:transactions.currency")}</label>
                    <Input id={`ndf-cur-${i}`} aria-label={tr("expenses:transactions.currency_aria", { n: i + 1 })} maxLength={3} className="h-8 text-xs uppercase" value={l.currency} onChange={(e) => set(i, "currency", e.target.value.toUpperCase())} /></div>
                  {foreign(l) && <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-fx-${i}`}>{tr("expenses:transactions.fx_label", { currency: l.currency.toUpperCase(), base: base })}</label>
                    <Input id={`ndf-fx-${i}`} aria-label={tr("expenses:transactions.fx_aria", { n: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right" value={l.exchange_rate} onChange={(e) => set(i, "exchange_rate", e.target.value)} /></div>}
                </>}
                <div className="space-y-1"><label className="text-[11px] text-muted-foreground" htmlFor={`ndf-project-${i}`}>{tr("expenses:transactions.project")}</label>
                  <select id={`ndf-project-${i}`} aria-label={tr("expenses:transactions.project_aria", { n: i + 1 })} className={`${sel} w-full`} value={l.project_id} onChange={(e) => set(i, "project_id", e.target.value)}>
                    <option value="">—</option>{activeProjects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}</select></div>
                <div className="text-xs text-right tabular-nums" data-testid="expense-line-amount">{fmt(a)} {base}{x.tax ? tr("expenses:transactions.line_vat", { amount: fmt(x.tax) }) : ""}</div>
                <div className="text-right"><Button size="icon" variant="ghost" className="h-8 w-8" aria-label={tr("expenses:transactions.remove_line", { n: i + 1 })} disabled={lines.length <= 1}
                  onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="w-3.5 h-3.5" /></Button></div>
              </div>
            );
          })}
          <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => setLines([...lines, emptyLine(base)])}><Plus className="w-3.5 h-3.5" /> {tr("expenses:transactions.add_line")}</Button>
        </section>
        <section aria-label={tr("expenses:transactions.section_footer")} className="ml-auto w-full max-w-xs space-y-1 text-xs" data-testid="expense-footer">
          <div className="flex justify-between"><span className="text-muted-foreground">{tr("expenses:shared.total_ht")}</span><span className="tabular-nums">{fmt(totals.net)}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">{tr("expenses:shared.vat_recoverable")}</span><span className="tabular-nums">{fmt(totals.tax)}</span></div>
          <div className="flex justify-between font-semibold border-t border-border pt-1"><span>{tr("expenses:transactions.total_to_reimburse")}</span><span className="tabular-nums" data-testid="expense-total">{fmt(totals.ttc)}</span></div>
        </section>
        {issues.length > 0 && <div className="text-xs text-warning bg-warning/10 rounded p-2" data-testid="expense-issues">{issues.map((m) => <p key={m}>{m}</p>)}</div>}
        {categories.length === 0 && <p className="text-xs text-destructive">{tr("expenses:transactions.no_category")}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("expenses:shared.cancel")}</Button>
          <Button variant="outline" size="sm" disabled={!head.employee_id || busy} onClick={() => save.mutate(draft(), { onSuccess: onClose })}>{tr("expenses:transactions.save_draft")}</Button>
          <Button size="sm" disabled={!head.employee_id || busy || issues.length > 0}
            onClick={() => save.mutate(draft(), { onSuccess: (id) => submit.mutate(id, { onSuccess: onClose }) })}>{tr("expenses:transactions.save_and_submit")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExpenseView({ report, onClose, onEdit }: { report: ExpenseReport; onClose: () => void; onEdit: () => void }) {
  const { user } = useAuth();
  const perms = usePerms();
  const { data: categories = [] } = useExpenseCategories();
  const submit = useSubmitExpense(), decide = useDecideExpense(), post = usePostExpense(), pay = usePayExpense(), cancel = useCancelExpense(), remove = useDeleteExpenseDraft();
  const [payForm, setPayForm] = useState({ date: today(), method: "bank_transfer", bank: "", reference: "" });
  const [postDate, setPostDate] = useState(today());
  useTranslation("expenses");
  const cancelPayment = useCancelExpensePayment(), reopen = useReopenExpense();
  const [cancelling, setCancelling] = useState<null | "payment" | "posting" | "approval">(null);
  // La base propose la date : dernière dépense de la note, ou premier jour ouvert qui suit.
  const [proposed, setProposed] = useState(false);
  useEffect(() => {
    if (report.status !== "approved" || !perms.post) return;
    let alive = true;
    void fetchDefaultPostingDate(report.id).then((d) => { if (alive && d) { setPostDate(d); setProposed(true); } });
    return () => { alive = false; };
  }, [report.id, report.status, perms.post]);
  const mine = report.created_by === user?.id;
  const canEdit = ["draft", "rejected"].includes(report.status) && (mine || perms.manage);
  const pending = report.approvals.find((a) => a.status === "pending");
  const canDecide = report.status === "submitted" && !!pending && mayDecide(report, user?.id) && perms.approve(pending.level_order);
  const st = EXPENSE_STATUS[report.status];
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const attach = useAttachReceipt();
  const { data: advances = [] } = useExpenseAdvances();
  const open = advances.filter((a) => !a.cancelled_at && a.employee_id === report.employee_id && a.amount - a.amount_applied - a.amount_refunded > 0
    // Comme la base (V631) : une avance versée après la date du remboursement ne s'y impute pas.
    && a.advance_date <= payForm.date);
  const openTotal = open.reduce((t, a) => t + a.amount - a.amount_applied - a.amount_refunded, 0);
  const [applyAdvances, setApplyAdvances] = useState(true);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle className="text-sm">{tr("expenses:transactions.view_title", { number: report.report_number })}</DialogTitle></DialogHeader>
        <DocumentDetail title={tr("expenses:transactions.view_title", { number: report.report_number })} fileName={documentFileName(`note-de-frais-${report.report_number}`)}
          print={{ currency: report.currency, signatures: [tr("expenses:transactions.sign_employee"), tr("expenses:transactions.sign_approver"), tr("expenses:transactions.sign_accountant")],
            notes: report.rejection_reason ? tr("expenses:transactions.rejection_note", { reason: report.rejection_reason }) : report.notes }}
          header={[[tr("expenses:shared.employee"), who(report)], [tr("expenses:shared.status"), st[1]], [tr("expenses:shared.purpose"), report.purpose ?? "—"],
            [tr("expenses:transactions.period"), report.period_start ? `${report.period_start} → ${report.period_end ?? ""}` : "—"],
            [tr("expenses:shared.entry"), report.entry?.piece_number ?? "—"], [tr("expenses:transactions.reimbursement"), report.payment_entry?.piece_number ?? "—"]]}
          columns={[{ label: tr("expenses:shared.date") }, { label: tr("expenses:shared.category") }, { label: tr("expenses:transactions.description") }, { label: tr("expenses:shared.receipt") }, { label: tr("expenses:shared.ht"), align: "right" }, { label: tr("expenses:shared.tva"), align: "right" }, { label: tr("expenses:shared.ttc"), align: "right" }]}
          rows={report.lines.map((l) => [l.expense_date, (l.category_id && catName.get(l.category_id)) || l.category || "—", [l.description, l.merchant].filter(Boolean).join(" — "),
            l.receipt_ref ?? "—", fmt(l.net_amount ?? 0), fmt(l.tax_amount ?? 0), fmt(l.amount)])}
          footer={[[tr("expenses:shared.total_ht"), fmt(report.subtotal)], [tr("expenses:shared.vat_recoverable"), fmt(report.tax_amount)], [tr("expenses:shared.total_ttc"), fmt(report.total)],
            ...(report.advance_applied ? [[tr("expenses:transactions.advances_applied"), fmt(report.advance_applied)] as [string, string]] : []),
            [tr("expenses:transactions.net_payable"), fmt(report.total - report.advance_applied), true]]} />
        {report.approvals.length > 0 && (
          <section aria-label={tr("expenses:transactions.approvals")} className="text-xs space-y-1" data-testid="expense-approvals">
            <h4 className="font-medium">{tr("expenses:transactions.approvals")}</h4>
            {report.approvals.map((a) => (
              <p key={a.id}>{tr("expenses:transactions.approval_prefix", { level: a.level_label, approver: a.approver_label })}<strong>{a.status === "pending" ? tr("expenses:transactions.appr_pending") : a.status === "approved" ? tr("expenses:transactions.appr_approved") : a.status === "rejected" ? tr("expenses:transactions.appr_rejected") : tr("expenses:transactions.appr_skipped")}</strong>
                {a.decided_at ? tr("expenses:transactions.decided_on", { date: formatDateTime(a.decided_at, undefined, undefined, true) }) : ""}{a.comment ? ` — ${a.comment}` : ""}</p>
            ))}
          </section>
        )}
        {report.lines.some((l) => l.id) && (
          <section aria-label={tr("expenses:transactions.receipts_aria")} className="text-xs space-y-1" data-testid="expense-receipts">
            <h4 className="font-medium">{tr("expenses:transactions.receipts_title")}</h4>
            {report.lines.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2">
                <span className="w-48 truncate">{tr("expenses:transactions.receipt_line", { n: l.line_no, label: l.description || l.category || "" })}</span>
                {l.receipt_path ? <Button size="sm" variant="link" className="h-6 px-0 text-xs" onClick={() => void openReceipt(l.receipt_path!)}>{tr("expenses:transactions.view_receipt")}</Button>
                  : <span className="text-muted-foreground">{tr("expenses:transactions.no_file")}</span>}
                {canEdit && <input type="file" aria-label={tr("expenses:transactions.attach_aria", { n: l.line_no })} accept="image/*,application/pdf" className="text-xs"
                  disabled={attach.isPending} onChange={(e) => { const f = e.target.files?.[0]; if (f && l.id) attach.mutate({ reportId: report.id, lineId: l.id, file: f }); e.target.value = ""; }} />}
              </div>
            ))}
          </section>
        )}
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3" data-testid="expense-actions">
          {canEdit && <Button size="sm" variant="outline" onClick={onEdit}>{tr("expenses:transactions.edit")}</Button>}
          {canEdit && <Button size="sm" disabled={submit.isPending} onClick={() => submit.mutate(report.id, { onSuccess: onClose })}>{tr("expenses:transactions.submit")}</Button>}
          {report.status === "draft" && (mine || perms.manage) && <Button size="sm" variant="ghost" className="text-destructive" disabled={remove.isPending}
            onClick={async () => { if ((await appConfirm(tr("expenses:transactions.confirm_delete_draft")))) remove.mutate(report.id, { onSuccess: onClose }); }}>{tr("expenses:transactions.delete")}</Button>}
          <BudgetOverrideAction docType="NDF" doc={report} editable={["draft", "rejected"].includes(report.status)} />
          {["submitted", "rejected"].includes(report.status) && (mine || perms.manage) && <Button size="sm" variant="ghost" disabled={cancel.isPending}
            onClick={async () => { const r = (await appPrompt(tr("expenses:transactions.cancel_reason_prompt"))); if (r && r.trim()) cancel.mutate({ id: report.id, reason: r.trim() }, { onSuccess: onClose }); }}>{tr("expenses:transactions.cancel_report")}</Button>}
          {report.status === "submitted" && pending && <span className="text-xs text-muted-foreground" data-testid="expense-level">{pending.level_label}{mine ? tr("expenses:transactions.you_are_author") : user?.id && report.edited_by?.includes(user.id) ? tr("expenses:transactions.you_edited") : ""}</span>}
          {canDecide && <>
            <Button size="sm" className="bg-success hover:bg-success/90" disabled={decide.isPending} onClick={() => decide.mutate({ approval: pending!.id, approve: true }, { onSuccess: onClose })}>{tr("expenses:transactions.approve")}</Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={decide.isPending}
              onClick={async () => { const r = (await appPrompt(tr("expenses:transactions.reject_reason_prompt"))); if (r && r.trim()) decide.mutate({ approval: pending!.id, approve: false, comment: r.trim() }, { onSuccess: onClose }); }}>{tr("expenses:transactions.reject")}</Button>
          </>}
          {report.status === "approved" && perms.post && <>
            <div className="space-y-1"><label htmlFor="ndf-post-date" className="text-[11px] text-muted-foreground">{tr("expenses:transactions.posting_date")}</label>
              <Input id="ndf-post-date" type="date" className="h-8 text-xs w-40 max-w-full" value={postDate} onChange={(e) => setPostDate(e.target.value)} /></div>
            <Button size="sm" disabled={post.isPending} onClick={() => post.mutate({ id: report.id, date: postDate }, { onSuccess: onClose })}>{tr("expenses:transactions.post")}</Button>
            {proposed && <p className="w-full text-[11px] text-muted-foreground" data-testid="expense-post-date-hint">{tr("expenses:ledger.posting_date_proposed")}</p>}
          </>}
          {report.status === "approved" && perms.cancel && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setCancelling("approval")}>{tr("expenses:ledger.send_back")}</Button>}
          {report.status === "posted" && perms.cancel && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setCancelling("posting")}>{tr("expenses:ledger.cancel_posting")}</Button>}
          {report.status === "paid" && perms.cancel && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setCancelling("payment")}>{tr("expenses:ledger.cancel_payment")}</Button>}
          {report.status === "posted" && perms.pay && openTotal > 0 && (
            <label className="w-full flex items-center gap-2 text-xs min-h-11" data-testid="expense-advances-available">
              <input type="checkbox" checked={applyAdvances} onChange={(e) => setApplyAdvances(e.target.checked)} />
              {tr("expenses:transactions.apply_advances", { available: fmt(openTotal), numbers: open.map((a) => a.advance_number).join(", "), remaining: fmt(Math.max(0, report.total - (applyAdvances ? openTotal : 0))) })}
            </label>
          )}
          {report.status === "posted" && perms.pay && <>
            <div className="space-y-1"><label htmlFor="ndf-pay-date" className="text-[11px] text-muted-foreground">{tr("expenses:transactions.pay_date")}</label>
              <Input id="ndf-pay-date" type="date" className="h-8 text-xs w-36 max-w-full" value={payForm.date} onChange={(e) => setPayForm({ ...payForm, date: e.target.value })} /></div>
            <div className="space-y-1"><label htmlFor="ndf-pay-method" className="text-[11px] text-muted-foreground">{tr("expenses:shared.mode")}</label>
              <select id="ndf-pay-method" className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value, bank: "" })}>
                <option value="bank_transfer">{tr("expenses:shared.method_bank_transfer")}</option><option value="check">{tr("expenses:shared.method_check")}</option><option value="cash">{tr("expenses:shared.method_cash")}</option><option value="mobile_money">{tr("expenses:shared.method_mobile_money")}</option></select></div>
            <div className="w-56"><TreasuryAccountSelect id="ndf-pay-account" method={payForm.method} value={payForm.bank} onChange={(v) => setPayForm({ ...payForm, bank: v })} /></div>
            <div className="space-y-1"><label htmlFor="ndf-pay-ref" className="text-[11px] text-muted-foreground">{tr("expenses:transactions.reference")}</label>
              <Input id="ndf-pay-ref" className="h-8 text-xs w-32 max-w-full" value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} /></div>
            <Button size="sm" disabled={pay.isPending} onClick={() => pay.mutate({ id: report.id, date: payForm.date, method: payForm.method, bankAccountId: payForm.bank || null, reference: payForm.reference || null, applyAdvances }, { onSuccess: onClose })}>{tr("expenses:transactions.reimburse")}</Button>
          </>}
        </div>
        {cancelling && <ExpenseCancelDialog
          title={tr(cancelling === "payment" ? "expenses:ledger.cancel_payment_title" : cancelling === "posting" ? "expenses:ledger.cancel_posting_title" : "expenses:ledger.send_back_title", { number: report.report_number })}
          description={tr(cancelling === "payment" ? "expenses:ledger.cancel_payment_desc" : cancelling === "posting" ? "expenses:ledger.cancel_posting_desc" : "expenses:ledger.send_back_desc")}
          pending={cancelPayment.isPending || reopen.isPending} onClose={() => setCancelling(null)}
          onConfirm={(v) => (cancelling === "payment" ? cancelPayment : reopen).mutate({ id: report.id, ...v }, { onSuccess: () => { setCancelling(null); onClose(); } })} />}
      </DialogContent>
    </Dialog>
  );
}

export default function ExpenseTransactions() {
  useTranslation("expenses");
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") ?? "reports") as "reports" | "approvals" | "posting" | "advances";
  const { user } = useAuth();
  const perms = usePerms();
  const { data: reports = [], isLoading, error } = useExpenseReports();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<ExpenseReport | null | "new">(null);
  const [viewing, setViewing] = useState<ExpenseReport | null>(null);
  const bulk = useBulkRun();

  const toApprove = reports.filter((r) => {
    const p = r.approvals.find((a) => a.status === "pending");
    return r.status === "submitted" && p && mayDecide(r, user?.id) && perms.approve(p.level_order);
  });
  const toPost = reports.filter((r) => r.status === "approved" || r.status === "posted");
  const list = tab === "approvals" ? toApprove : tab === "posting" ? toPost : reports;
  const rows = useMemo(() => list.filter((r) => (!status || r.status === status)
    && `${r.report_number} ${who(r)} ${r.purpose ?? ""}`.toLowerCase().includes(search.toLowerCase())), [list, status, search]);
  const sel = useSelection<ExpenseReport>(rows, reportId);
  const drafts = sel.chosen.filter((r) => ["draft", "rejected"].includes(r.status) && (r.created_by === user?.id || perms.manage)).map((r) => r.id);
  const approved = sel.chosen.filter((r) => r.status === "approved").map((r) => r.id);
  const setTab = (t: string) => setParams((p) => { p.set("tab", t); return p; }, { replace: true });
  const exportRows = (shown: ExpenseReport[]) => shown.map((r) => ({ numero: r.report_number, salarie: who(r), objet: r.purpose ?? "", statut: EXPENSE_STATUS[r.status][1], ht: r.subtotal, tva: r.tax_amount, ttc: r.total,
    soumise: r.submitted_at ? r.submitted_at.slice(0, 10) : "", ecriture: r.entry?.piece_number ?? "" }));
  const exportCols = [{ key: "numero" as const, header: tr("expenses:transactions.col_number") }, { key: "salarie" as const, header: tr("expenses:shared.employee") }, { key: "objet" as const, header: tr("expenses:shared.purpose") }, { key: "statut" as const, header: tr("expenses:shared.status") },
    { key: "ht" as const, header: tr("expenses:shared.ht") }, { key: "tva" as const, header: tr("expenses:shared.tva") }, { key: "ttc" as const, header: tr("expenses:shared.ttc") }, { key: "soumise" as const, header: tr("expenses:transactions.col_submitted_on") }, { key: "ecriture" as const, header: tr("expenses:shared.entry") }];

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("expenses:shared.purchases") }, { label: tr("expenses:shared.module"), href: "/expenses" }, { label: tr("expenses:transactions.breadcrumb") }]} />
      <GuidanceBanner title={tr("expenses:shared.module")} description={tr("expenses:transactions.guidance_desc")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("expenses:transactions.title")}</span>} />
        {perms.submit && <Button size="sm" className="gap-1.5" onClick={() => setEditing("new")}><Plus className="w-3.5 h-3.5" /> {tr("expenses:transactions.dialog_title_new")}</Button>}
      </div>
      <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)}>
        <TabsList aria-label={tr("expenses:transactions.tabs_aria")} className="mb-3">
        {([["reports", tr("expenses:transactions.tab_reports", { n: reports.length })], ["approvals", tr("expenses:transactions.tab_approvals", { n: toApprove.length })], ["posting", tr("expenses:transactions.tab_posting", { n: toPost.length })], ...((perms.pay || perms.viewAll) ? [["advances", tr("expenses:transactions.tab_advances")] as const] : [])] as const).map(([k, l]) => (
          <TabsTrigger key={k} value={k} className="gap-1.5">{l}</TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={tab}>
      {tab === "advances" ? <AdvancesTab canPay={perms.pay} canCancel={perms.cancel} /> : <>
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label={tr("expenses:transactions.search_aria")} placeholder={tr("expenses:transactions.search_placeholder")} className="h-8 w-56 text-xs max-w-full" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label={tr("expenses:shared.status")} className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{tr("expenses:transactions.all_statuses")}</option>{Object.entries(EXPENSE_STATUS).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>}
      <div className="card-elevated overflow-x-auto">
        <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-expenses">
          <BulkButton count={drafts.length} label={tr("expenses:transactions.submit")} disabled={bulk.isPending} onClick={async () => {
            if ((await appConfirm(tr("expenses:transactions.confirm_bulk_submit", { n: drafts.length })))) bulk.mutate({ ids: drafts, done: tr("expenses:transactions.bulk_submitted"), invalidate: ["expense-reports"],
              run: async (id) => check(await moduleRpc("expenses", "expense_report_submit", { _id: id })) }, { onSuccess: sel.clear });
          }} />
          {perms.post && <BulkButton count={approved.length} label={tr("expenses:transactions.post")} disabled={bulk.isPending} onClick={async () => {
            if ((await appConfirm(tr("expenses:transactions.confirm_bulk_post", { n: approved.length })))) bulk.mutate({ ids: approved, done: tr("expenses:transactions.bulk_posted"), invalidate: ["expense-reports", "gl-transactions"],
              run: async (id) => check(await moduleRpc("expenses", "expense_report_post", { _id: id, _date: today() })) }, { onSuccess: sel.clear });
          }} />}
        </BulkBar>
        {isLoading ? <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
          <LedgerList<ExpenseReport> id="expense-reports" inCard rows={rows} scope={`${tab}|${status}|${search}`} onFilter={sel.clear} rowKey={reportId}
            testId="expense-reports" rowTestId="expense-row" label={tr("expenses:shared.module")} empty={tr("expenses:shared.no_report")} onRow={(r) => setViewing(r)}
            heads={(_, page) => ({ select: <SelectAllHead sel={sel} pageIds={page.map(reportId)} label={tr("expenses:transactions.select_all")} /> })}
            tools={(shown) => perms.export && <ExportButtons label={tr("expenses:transactions.export_reports")} rows={exportRows(shown)} columns={exportCols} filename={`notes-de-frais-${today()}`} />}
            columns={[
              { key: "select", label: tr("expenses:transactions.select_all"), kind: "selection", pin: "start",
                render: (r) => <SelectCell sel={sel} id={r.id} label={tr("expenses:transactions.select_row", { number: r.report_number })} /> },
              { key: "number", label: tr("expenses:transactions.col_number"), kind: "primary", cellClassName: "tabular-nums", text: (r) => r.report_number,
                cell: (r) => <Button type="button" variant="link" size="sm" className="h-auto justify-start whitespace-normal p-0 text-left" onClick={(event) => { event.stopPropagation(); setViewing(r); }}>{r.report_number}</Button> },
              text("employee", tr("expenses:shared.employee"), who),
              text("purpose", tr("expenses:shared.purpose"), (r) => r.purpose, { wide: true, cellClassName: "break-words" }),
              day("submitted", tr("expenses:transactions.col_submitted_on"), (r) => r.submitted_at?.slice(0, 10) ?? null),
              amount("total", tr("expenses:shared.ttc"), (r) => r.total),
              { key: "status", label: tr("expenses:shared.status"), filter: "values", text: (r) => EXPENSE_STATUS[r.status][1],
                cell: (r) => <StatusBadge status={EXPENSE_STATUS[r.status][0]} label={EXPENSE_STATUS[r.status][1]} /> },
              text("entry", tr("expenses:transactions.col_level_entry"), levelOrEntry, { cell: (r) => (r.status !== "submitted" && r.entry
                ? <span onClick={(event) => event.stopPropagation()}><EntryLink entryId={r.journal_entry_id}>{r.entry.piece_number}</EntryLink></span> : levelOrEntry(r) || "—") }),
            ]} />
        )}
      </div>
      {tab === "posting" && <div className="mt-4"><GlTransferAction module="EXPENSES" /></div>}
      </>}
      {editing && <ExpenseDialog report={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {viewing && <ExpenseView report={viewing} onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null); }} />}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}

function AdvancesTab({ canPay, canCancel }: { canPay: boolean; canCancel: boolean }) {
  useTranslation("expenses");
  const cancelAdvance = useCancelExpenseAdvance(), cancelRefund = useCancelAdvanceRefund();
  const [cancelling, setCancelling] = useState<{ id: string; number: string } | null>(null);
  const [refundToCancel, setRefundToCancel] = useState<{ id: string; number: string } | null>(null);
  const { data: advances = [], isLoading } = useExpenseAdvances();
  const { data: employees = [] } = useEmployeesForExpenses();
  const pay = usePayAdvance(), refund = useRefundAdvance();
  const [f, setF] = useState({ employee: "", date: today(), amount: "", purpose: "", method: "cash", bank: "" });
  const rest = (a: { amount: number; amount_applied: number; amount_refunded: number; cancelled_at?: string | null }) => (a.cancelled_at ? 0 : a.amount - a.amount_applied - a.amount_refunded);
  return (
    <section className="space-y-3" data-testid="expense-advances">
      {canPay && (
        <div className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-end gap-2">
          <div className="space-y-1"><label htmlFor="adv-employee" className="text-[11px] text-muted-foreground">{tr("expenses:shared.employee")}</label>
            <select id="adv-employee" className="h-8 rounded-md border border-input bg-background px-2 text-xs w-56 max-w-full" value={f.employee} onChange={(e) => setF({ ...f, employee: e.target.value })}>
              <option value="">{tr("expenses:shared.choose")}</option>{employees.filter((e) => e.status === "active").map((e) => <option key={e.id} value={e.id}>{e.matricule} — {e.last_name} {e.first_name}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="adv-date" className="text-[11px] text-muted-foreground">{tr("expenses:shared.date")}</label>
            <Input id="adv-date" type="date" className="h-8 text-xs w-36 max-w-full" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="adv-amount" className="text-[11px] text-muted-foreground">{tr("expenses:transactions.advance_amount")}</label>
            <Input id="adv-amount" inputMode="decimal" className="h-8 text-xs w-32 text-right max-w-full" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="adv-purpose" className="text-[11px] text-muted-foreground">{tr("expenses:shared.purpose")}</label>
            <Input id="adv-purpose" className="h-8 text-xs w-48 max-w-full" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="adv-method" className="text-[11px] text-muted-foreground">{tr("expenses:shared.mode")}</label>
            <select id="adv-method" className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value, bank: "" })}>
              <option value="cash">{tr("expenses:shared.method_cash")}</option><option value="bank_transfer">{tr("expenses:shared.method_bank_transfer")}</option><option value="check">{tr("expenses:shared.method_check")}</option><option value="mobile_money">{tr("expenses:shared.method_mobile_money")}</option></select></div>
          <div className="w-56"><TreasuryAccountSelect id="adv-account" method={f.method} value={f.bank} onChange={(v) => setF({ ...f, bank: v })} /></div>
          <Button size="sm" disabled={!f.employee || !(num(f.amount) > 0) || pay.isPending}
            onClick={() => pay.mutate({ employee: f.employee, date: f.date, amount: num(f.amount), purpose: f.purpose, method: f.method, bankAccountId: f.bank || null, reference: null },
              { onSuccess: () => setF({ ...f, amount: "", purpose: "" }) })}>{tr("expenses:transactions.pay_advance")}</Button>
        </div>
      )}
      <div className="card-elevated overflow-x-auto">
        {isLoading ? <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
          <LedgerList<ExpenseAdvance> id="expense-advances" inCard rows={advances} rowKey={(a) => a.id} rowTestId="expense-advance-row" label={tr("expenses:transactions.advances_aria")} empty={tr("expenses:transactions.no_advance")}
            columns={[
              { key: "number", label: tr("expenses:transactions.col_no"), kind: "primary", cellClassName: "tabular-nums", text: (a) => a.advance_number,
                cell: (a) => <EntryLink entryId={a.journal_entry_id}>{a.advance_number}</EntryLink> },
              text("employee", tr("expenses:shared.employee"), (a) => (a.employee ? `${a.employee.first_name} ${a.employee.last_name}` : null)),
              day("date", tr("expenses:shared.date"), (a) => a.advance_date),
              text("purpose", tr("expenses:shared.purpose"), (a) => a.purpose, { wide: true, cellClassName: "break-words", cell: (a) => <>{a.purpose || "—"}{a.cancelled_at && <div className="text-xs text-destructive" data-testid="expense-advance-cancelled">{tr("expenses:ledger.advance_cancelled", { date: formatDate(a.cancelled_at), reason: a.cancel_reason ?? "—" })}</div>}</> }),
              amount("amount", tr("expenses:shared.amount"), (a) => a.amount),
              amount("applied", tr("expenses:transactions.applied"), (a) => a.amount_applied),
              { ...amount<ExpenseAdvance>("refunded", tr("expenses:transactions.refunded"), (a) => a.amount_refunded), cell: (a) => <>{fmt(a.amount_refunded)}
                {canCancel && !a.cancelled_at && a.refunds.map((r) => <div key={r.id}><Button size="sm" variant="ghost" className="h-6 text-xs text-destructive" data-testid="cancel-advance-refund"
                  onClick={() => setRefundToCancel({ id: r.id, number: a.advance_number })}>{tr("expenses:ledger.cancel_refund", { date: formatDate(r.movement_date), amount: fmt(r.amount) })}</Button></div>)}</> },
              amount("balance", tr("expenses:transactions.balance"), rest),
              { key: "actions", label: tr("expenses:transactions.col_actions"), kind: "actions", pin: "end", cell: (a) => <div className="flex flex-wrap justify-end gap-1">
                {canPay && rest(a) > 0 && <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={refund.isPending}
                  onClick={async () => { const v = (await appPrompt(tr("expenses:transactions.refund_prompt", { balance: fmt(rest(a)) }), String(rest(a)))); if (v && num(v) > 0) refund.mutate({ advance: a.id, date: today(), amount: num(v), method: "cash", bankAccountId: null }); }}>{tr("expenses:transactions.refund")}</Button>}
                {canCancel && !a.cancelled_at && a.amount_applied === 0 && a.amount_refunded === 0 && <Button size="sm" variant="ghost" className="h-6 text-xs text-destructive"
                  onClick={() => setCancelling({ id: a.id, number: a.advance_number })}>{tr("expenses:ledger.cancel_advance")}</Button>}</div> },
            ]} />
        )}
      </div>
      {cancelling && <ExpenseCancelDialog title={tr("expenses:ledger.cancel_advance_title", { number: cancelling.number })} description={tr("expenses:ledger.cancel_advance_desc")}
        pending={cancelAdvance.isPending} onClose={() => setCancelling(null)}
        onConfirm={(v) => cancelAdvance.mutate({ id: cancelling.id, ...v }, { onSuccess: () => setCancelling(null) })} />}
      {refundToCancel && <ExpenseCancelDialog title={tr("expenses:ledger.cancel_refund_title", { number: refundToCancel.number })} description={tr("expenses:ledger.cancel_refund_desc")}
        pending={cancelRefund.isPending} onClose={() => setRefundToCancel(null)}
        onConfirm={(v) => cancelRefund.mutate({ id: refundToCancel.id, ...v }, { onSuccess: () => setRefundToCancel(null) })} />}
    </section>
  );
}
