import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Clock, FileWarning, Loader2 } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { FiscalYearLabel } from "@/components/FiscalYearLabel";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { BarPanel, KpiRow, PriorityCard, type DashboardKpi } from "@/components/LedgerDashboard";
import { ARReconciliation } from "@/pages/ARAgingAnalysis";
import { useARAgingAt, useARCreditExposure, useARCreditNotes, useARGeneralSettings, useARInvoices, useARPayments } from "@/hooks/use-ar-data";
import { useCustomerAdvancesReceived } from "@/hooks/use-ar-credits";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { agingLabels, DEFAULT_AGING_LIMITS } from "@/lib/ap-aging";
import { agingByCustomer, agingCustomerTotals, collectionsByMonth, daysSalesOutstanding, DSO_DAYS, receivablesSummary } from "@/lib/ar-aging";
import { formatDate, formatMonth, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(Number(n || 0));
const L = (key: string, values?: Record<string, unknown>) => tr(`receivables:dashboard.${key}`, values);

export default function AccountsReceivable() {
  const { i18n } = useTranslation("receivables");
  useTranslation("payables");
  const currency = useTenantCurrency();
  const today = new Date().toISOString().slice(0, 10);
  const aging = useARAgingAt(today);
  const exposure = useARCreditExposure();
  const { data: settings } = useARGeneralSettings();
  const invoicesQuery = useARInvoices();
  const paymentsQuery = useARPayments();
  const creditNotesQuery = useARCreditNotes();
  const advancesQuery = useCustomerAdvancesReceived();
  const lateDays = Number(settings?.risk_high_days ?? 60);

  const docs = useMemo(() => aging.data ?? [], [aging.data]);
  const sum = useMemo(() => receivablesSummary(docs), [docs]);
  const agingData = useMemo(() => {
    const buckets = agingCustomerTotals(agingByCustomer(docs, DEFAULT_AGING_LIMITS), DEFAULT_AGING_LIMITS).buckets;
    return agingLabels(DEFAULT_AGING_LIMITS).map((bucket, i) => ({ bucket, amount: buckets[i] }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, i18n.language]);
  const collections = useMemo(() => collectionsByMonth(paymentsQuery.data ?? [], advancesQuery.data ?? [], today).map((m) => ({ ...m, label: formatMonth(m.month) })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    [paymentsQuery.data, advancesQuery.data, today, i18n.language]);
  const dso = useMemo(() => daysSalesOutstanding(sum.invoices, invoicesQuery.data ?? [], creditNotesQuery.data ?? [], today), [sum.invoices, invoicesQuery.data, creditNotesQuery.data, today]);

  const drafts = (invoicesQuery.data ?? []).filter((i) => i.status === "draft");
  const breaches = (exposure.data ?? []).filter((c) => Number(c.credit_limit) > 0 && Number(c.outstanding) > Number(c.credit_limit))
    .sort((a, b) => (b.outstanding - b.credit_limit) - (a.outstanding - a.credit_limit));
  const late = docs.filter((d) => d.kind === "invoice" && d.days_overdue > lateDays).sort((a, b) => b.days_overdue - a.days_overdue);
  const highRisk = (exposure.data ?? []).filter((c) => Number(c.risk_score) >= 80).length;

  const queries = [aging, exposure, invoicesQuery, paymentsQuery, creditNotesQuery, advancesQuery];
  const error = queries.find((q) => q.error)?.error as Error | undefined;
  const loading = !error && queries.some((q) => q.isPending);

  const kpis: DashboardKpi[] = [
    { label: L("kpi_open"), help: L("kpi_open_help"), value: fmt(sum.invoices), unit: currency },
    { label: L("kpi_net"), help: L("kpi_net_help"), value: fmt(sum.net), unit: currency },
    { label: L("kpi_overdue"), help: L("kpi_overdue_help"), value: fmt(sum.overdue), unit: currency, alert: sum.overdue > 0 },
    { label: L("kpi_dso"), help: L("kpi_dso_help", { days: DSO_DAYS }), value: dso === null ? "—" : fmt(dso), unit: L("days") },
    { label: L("kpi_collected"), help: L("kpi_collected_help"), value: fmt(collections.at(-1)?.collected ?? 0), unit: currency },
    { label: L("kpi_risk"), help: L("kpi_risk_help", { days: lateDays }), value: String(highRisk), unit: "", alert: highRisk > 0 },
  ];

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("receivables:common.finance"), href: "/" }, { label: tr("receivables:common.module"), href: "/receivables" }, { label: L("crumb") }]} />
      <PageHeader title={L("title")} />
      <GuidanceBanner title={L("title")} description={L("banner")} />
      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">{tr("receivables:common.unavailable", { message: error.message })}</p>}
      {loading ? (
        <div className="flex h-64 items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />{tr("receivables:common.loading")}</div>
      ) : !error && (<>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2"><FiscalYearLabel /><ARReconciliation asOf={today} /></div>

        <KpiRow kpis={kpis} />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <BarPanel title={L("aging")} data={agingData} x="bucket" y="amount" name={L("kpi_net")} currency={currency} detail />
          <BarPanel title={L("collections")} data={collections} x="label" y="collected" name={L("collected")} currency={currency} />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <PriorityCard icon={<FileWarning className="h-4 w-4 text-destructive" />} title={L("drafts")} count={drafts.length} empty={L("no_drafts")} to="/receivables/transactions" action={L("see_invoices")}>
            {drafts.slice(0, 5).map((i) => (
              <div key={i.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0"><p className="truncate text-sm font-medium">{i.customer?.name ?? "—"}</p><p className="text-xs text-muted-foreground">{i.invoice_number}</p></div>
                <div className="text-right"><p className="text-sm font-medium tabular-nums">{fmt(i.total)}</p><p className="text-[10px] text-muted-foreground">{formatDate(i.invoice_date)}</p></div>
              </div>
            ))}
          </PriorityCard>
          <PriorityCard icon={<AlertTriangle className="h-4 w-4 text-destructive" />} title={L("breaches")} count={breaches.length} empty={L("no_breach")} to="/receivables/control" action={L("see_control")}>
            {breaches.slice(0, 5).map((c) => (
              <div key={c.customer_id} className="px-3 py-2.5">
                <div className="flex items-center justify-between gap-2"><p className="min-w-0 truncate text-sm font-medium">{c.customer_name}</p><span className="whitespace-nowrap text-xs font-semibold tabular-nums text-destructive">+{fmt(c.outstanding - c.credit_limit)}</span></div>
                <p className="text-[10px] text-muted-foreground">{L("limit", { amount: fmt(c.credit_limit) })} · {L("outstanding", { amount: fmt(c.outstanding) })}</p>
              </div>
            ))}
          </PriorityCard>
          <PriorityCard icon={<Clock className="h-4 w-4 text-destructive" />} title={L("late", { days: lateDays })} count={late.length} empty={L("no_late")} to="/receivables/aging" action={L("see_aging")}>
            {late.slice(0, 5).map((d) => (
              <div key={d.document_id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0"><p className="truncate text-sm font-medium">{d.customer_name ?? "—"}</p><p className="text-xs text-muted-foreground">{d.document_number}</p></div>
                <div className="text-right"><p className="text-sm font-medium tabular-nums">{fmt(d.outstanding)}</p><p className="text-[10px] font-medium text-destructive">{d.days_overdue} {L("days")}</p></div>
              </div>
            ))}
          </PriorityCard>
        </div>
      </>)}
    </PageShell>
  );
}
