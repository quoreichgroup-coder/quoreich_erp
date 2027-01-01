import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CalendarClock, FileWarning, Loader2 } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { FiscalYearLabel } from "@/components/FiscalYearLabel";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { APReconciliation } from "@/components/APReconciliation";
import { BarPanel, KpiRow, PriorityCard, type DashboardKpi } from "@/components/LedgerDashboard";
import { useSupplierAdvances } from "@/components/SupplierAdvances";
import { useAPAging, useAPInvoices, useAPPayments } from "@/hooks/use-ap-data";
import { useAPCreditNotes } from "@/hooks/use-supplier-returns";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { agingBySupplier, agingLabels, agingTotals, DEFAULT_AGING_LIMITS } from "@/lib/ap-aging";
import { daysPayableOutstanding, overdueSuppliers, paidByMonth, payablesSummary } from "@/lib/ap-dashboard";
import { DSO_DAYS } from "@/lib/ar-aging";
import { formatDate, formatMonth, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(Number(n || 0));
const L = (key: string, values?: Record<string, unknown>) => tr(`payables:dashboard.${key}`, values);

export default function AccountsPayable() {
  const { i18n } = useTranslation(["payables", "receivables"]);
  const base = useBaseCurrency();
  const today = new Date().toISOString().slice(0, 10);
  const aging = useAPAging(today);
  const invoicesQuery = useAPInvoices();
  const paymentsQuery = useAPPayments();
  const creditNotesQuery = useAPCreditNotes();
  const advancesQuery = useSupplierAdvances();

  const docs = useMemo(() => aging.data ?? [], [aging.data]);
  const sum = useMemo(() => payablesSummary(docs, today), [docs, today]);
  const agingData = useMemo(() => {
    const buckets = agingTotals(agingBySupplier(docs, DEFAULT_AGING_LIMITS), DEFAULT_AGING_LIMITS).buckets;
    return agingLabels(DEFAULT_AGING_LIMITS).map((bucket, i) => ({ bucket, amount: buckets[i] }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, i18n.language]);
  const paid = useMemo(() => paidByMonth(paymentsQuery.data ?? [], advancesQuery.data ?? [], today).map((m) => ({ ...m, label: formatMonth(m.month) })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    [paymentsQuery.data, advancesQuery.data, today, i18n.language]);
  const dpo = useMemo(() => daysPayableOutstanding(sum.invoices, invoicesQuery.data ?? [], creditNotesQuery.data ?? [], today), [sum.invoices, invoicesQuery.data, creditNotesQuery.data, today]);
  const waiting = (invoicesQuery.data ?? []).filter((i) => i.approval_status !== "approved" && !["paid", "cancelled"].includes(i.status));
  const upcoming = docs.filter((d) => d.kind === "invoice" && d.due_date >= today).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const late = useMemo(() => overdueSuppliers(docs), [docs]);
  const openAdvances = (advancesQuery.data ?? []).reduce((s, a) => s + Number(a.available), 0);

  const queries = [aging, invoicesQuery, paymentsQuery, creditNotesQuery, advancesQuery];
  const error = queries.find((q) => q.error)?.error as Error | undefined;
  const loading = !error && queries.some((q) => q.isPending);

  const kpis: DashboardKpi[] = [
    { label: L("kpi_open"), help: L("kpi_open_help"), value: fmt(sum.invoices), unit: base },
    { label: L("kpi_credits"), help: L("kpi_credits_help"), value: fmt(sum.credits + openAdvances), unit: base },
    { label: L("kpi_overdue"), help: L("kpi_overdue_help"), value: fmt(sum.overdue), unit: base, alert: sum.overdue > 0 },
    { label: L("kpi_due7"), help: L("kpi_due7_help"), value: fmt(sum.due7), unit: base },
    { label: L("kpi_due30"), help: L("kpi_due30_help"), value: fmt(sum.due30), unit: base },
    { label: L("kpi_dpo"), help: L("kpi_dpo_help", { days: DSO_DAYS }), value: dpo === null ? "—" : fmt(dpo), unit: L("days") },
  ];

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("payables:reporting.breadcrumb_finance"), href: "/" }, { label: L("title"), href: "/payables" }, { label: L("crumb") }]} />
      <PageHeader title={L("title")} />
      <GuidanceBanner title={L("title")} description={L("banner")} />
      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">{tr("receivables:common.unavailable", { message: error.message })}</p>}
      {loading ? (
        <div className="flex h-64 items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />{tr("receivables:common.loading")}</div>
      ) : !error && (<>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2"><FiscalYearLabel /><APReconciliation asOf={today} /></div>
        <KpiRow kpis={kpis} />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <BarPanel title={L("aging")} data={agingData} x="bucket" y="amount" name={L("net")} currency={base} detail />
          <BarPanel title={L("payments")} data={paid} x="label" y="paid" name={L("paid")} currency={base} />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <PriorityCard icon={<FileWarning className="h-4 w-4 text-destructive" />} title={L("waiting")} count={waiting.length} empty={L("no_waiting")} to="/payables/transactions" action={L("see_invoices")}>
            {waiting.slice(0, 5).map((i) => (
              <div key={i.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0"><p className="break-words text-sm font-medium">{i.supplier?.name ?? "—"}</p><p className="break-words text-xs text-muted-foreground">{i.invoice_number}</p></div>
                <div className="text-right"><p className="text-sm font-medium tabular-nums">{fmt(i.total)}</p><p className="text-[10px] text-muted-foreground">{formatDate(i.invoice_date)}</p></div>
              </div>
            ))}
          </PriorityCard>
          <PriorityCard icon={<CalendarClock className="h-4 w-4 text-primary" />} title={L("upcoming")} count={upcoming.length} empty={L("no_upcoming")} to="/payables/payment-planning" action={L("plan")}>
            {upcoming.slice(0, 5).map((d) => (
              <div key={`${d.document_id}|${d.due_date}`} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0"><p className="break-words text-sm font-medium">{d.supplier_name ?? "—"}</p><p className="break-words text-xs text-muted-foreground">{d.document_number}</p></div>
                <div className="text-right"><p className="text-sm font-medium tabular-nums">{fmt(d.outstanding)}</p><p className="text-[10px] text-muted-foreground">{formatDate(d.due_date)}</p></div>
              </div>
            ))}
          </PriorityCard>
          <PriorityCard icon={<AlertTriangle className="h-4 w-4 text-destructive" />} title={L("late")} count={late.length} empty={L("no_late")} to="/payables/reporting" action={L("see_aging")}>
            {late.slice(0, 5).map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0"><p className="break-words text-sm font-medium">{s.name}</p><p className="text-xs text-muted-foreground">{L("invoices_count", { count: s.count })}</p></div>
                <div className="text-right"><p className="text-sm font-medium tabular-nums">{fmt(s.amount)}</p><p className="text-[10px] font-medium text-destructive">{s.days} {L("days")}</p></div>
              </div>
            ))}
          </PriorityCard>
        </div>
      </>)}
    </PageShell>
  );
}
