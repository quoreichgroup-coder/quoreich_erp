import { PageHeader } from "@/components/PageHeader";
import { Table } from "@/components/ui/table";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { useRealtimeInvalidation } from "@/hooks/use-realtime-invalidation";
import { PageShell } from "@/components/PageShell";
import { useDashboardKpis } from "@/hooks/use-dashboard-data";
import { useERPAlerts } from "@/hooks/use-alerts-data";
import { useAccessibleTenants, useConsolidatedCfoKpis } from "@/hooks/use-consolidated-cfo";
import { fiscalYearText } from "@/components/FiscalYearLabel";
import { useFiscalCalendar } from "@/hooks/use-fiscal-calendar";
import { Link, useNavigate } from "react-router-dom";
import { RevenueChart } from "@/components/RevenueChart";
import { RecentTransactions } from "@/components/RecentTransactions";
import { UpcomingPayments } from "@/components/UpcomingPayments";
import { AiInsightsPanel } from "@/components/AiInsightsPanel";
import { AlertTriangle, ArrowRight, DollarSign, CreditCard, BarChart3, BookOpen, History } from "lucide-react";
import { cn } from "@/lib/utils";
import { AreaChart, Area, ResponsiveContainer, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { GLBatchesByModule } from "@/components/GLPostingConfig";
import { useGLBatchesByModule } from "@/hooks/use-gl-batches";
import { StatusBadge } from "@/components/StatusBadge";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { Button } from "@/components/ui/button";
import { useLocaleFormat } from "@/hooks/use-locale-format";
import { formatMonth, formatNumber } from "@/lib/locale-format";

// ── Consolidated KPIs ──────────────────────────────────────────────────────

// KPIs are now fetched from real data via useDashboardKpis()

// ── Cash Position Trend (12 months) ─────────────────────────────────────

// Cash trend is computed from real payment data inside the component

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 3 });

// ── GL Posting Overview for CFO Dashboard ─────────────────────────────────

function GLPostingOverview() {
  useTranslation("gl");
  const { data: byModule } = useGLBatchesByModule();
  return (
    <div className="bg-card rounded-lg border border-border overflow-hidden" data-testid="dashboard-gl-batches">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-medium text-foreground">{tr("gl:batches.overview")}</h3>
        </div>
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" asChild>
          <Link to="/journal/control?tab=audit"><History className="w-3 h-3" /> {tr("gl:batches.open_audit")}</Link>
        </Button>
      </div>
      <GLBatchesByModule byModule={byModule} />
    </div>
  );
}

const Index = () => {
  useTranslation("pilotage");
  useRealtimeInvalidation();
  const { data: kpis } = useDashboardKpis();
  const navigate = useNavigate();
  const { data: alerts = [] } = useERPAlerts();
  const { data: calendar } = useFiscalCalendar();
  const today = new Date().toISOString().slice(0, 10);
  const fiscalYear = calendar?.years.find((y) => y.start_date <= today && today <= y.end_date);
  const { data: tenants = [] } = useAccessibleTenants();
  const { data: entities = [] } = useConsolidatedCfoKpis(tenants.map((t) => t.id));
  const severityRank: Record<string, number> = { critical: 0, error: 1, high: 1, warning: 2, medium: 2, info: 3, low: 3 };
  const topAlerts = [...alerts].sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9) || b.created_at.localeCompare(a.created_at)).slice(0, 8);
  const highAlerts = alerts.filter((a) => (severityRank[a.severity] ?? 9) <= 1).length;
  const { data: paymentsRaw = [] } = useQuery({
    queryKey: ["cash-trend-payments"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/pilotage/payments");
      const { data, error } = await supabase
        .from("payments")
        .select("amount, payment_date, payment_type")
        .order("payment_date");
      if (error) throw error;
      return data || [];
    },
  });
  const f = fmt;
  const { locale } = useLocaleFormat();

  // Build cash trend from real payments (cumulative net: AR receipts - AP payments)
  const cashTrend = useMemo(() => {
    const now = new Date();
    const months: { month: string; current: number; prevYear: number }[] = [];
    let cumulative = 0;
    let cumulativePrev = 0;
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const label = formatMonth(key, locale);
      const prevKey = `${d.getFullYear() - 1}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const net = (k: string) => paymentsRaw.filter(p => p.payment_date.startsWith(k)).reduce((s, p) =>
        s + (p.payment_type === "ar_receipt" ? Number(p.amount) : p.payment_type === "ap_payment" ? -Number(p.amount) : 0), 0);
      cumulative += net(key);
      cumulativePrev += net(prevKey);
      months.push({ month: label, current: cumulative / 1000, prevYear: cumulativePrev / 1000 });
    }
    return months;
  }, [paymentsRaw, locale]);

  const consolidatedKpis = [
    { title: tr("pilotage:shared.customer_receivables"), value: f(kpis?.totalAROutstanding || 0), sub: "XOF", detail: `${tr("pilotage:home.invoices", { count: kpis?.arInvoiceCount || 0 })} · ${tr("pilotage:home.customers", { count: kpis?.customerCount || 0 })}`, icon: CreditCard },
    { title: tr("pilotage:shared.supplier_payables"), value: f(kpis?.totalAPOutstanding || 0), sub: "XOF", detail: `${tr("pilotage:home.invoices", { count: kpis?.apInvoiceCount || 0 })} · ${tr("pilotage:home.suppliers", { count: kpis?.supplierCount || 0 })}`, icon: CreditCard },
    { title: tr("pilotage:home.dso"), value: String(kpis?.dso || 0), sub: tr("pilotage:home.days"), detail: tr("pilotage:home.dso_hint"), icon: BarChart3 },
    { title: tr("pilotage:home.dpo"), value: String(kpis?.dpo || 0), sub: tr("pilotage:home.days"), detail: tr("pilotage:home.dpo_hint"), icon: BarChart3 },
    { title: tr("pilotage:home.received_month"), value: f(kpis?.arPaidThisMonth || 0), sub: "XOF", detail: tr("pilotage:home.received_hint"), icon: DollarSign },
    { title: tr("pilotage:home.paid_month"), value: f(kpis?.apPaidThisMonth || 0), sub: "XOF", detail: tr("pilotage:home.paid_hint"), icon: DollarSign },
  ];

  return (
    <PageShell>
            {/* Header */}
            <div>
              <PageHeader className="mb-4" title={<>{tr("pilotage:home.title")}</>} />
              <p className="text-xs text-muted-foreground">
                {fiscalYear ? fiscalYearText(fiscalYear) : tr("pilotage:home.no_fiscal_year")}
              </p>
            </div>

            {/* Consolidated KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
              {consolidatedKpis.map((kpi) => (
                <div key={kpi.title} className="bg-card rounded-lg border border-border p-3.5">
                  <div className="flex items-center justify-between mb-1 flex-wrap gap-3">
                    <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">{kpi.title}</span>
                    <kpi.icon className="w-3.5 h-3.5 text-muted-foreground" />
                  </div>
                  <div className="text-lg font-semibold text-foreground tabular-nums">
                    {kpi.value} <span className="text-[10px] font-normal text-muted-foreground">{kpi.sub}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">{kpi.detail}</div>
                </div>
              ))}
            </div>

            {/* Cash Position Trend + Alerts */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Cash Trend Chart */}
              <div className="lg:col-span-2 bg-card rounded-lg border border-border p-4">
                <div className="flex items-center justify-between mb-3 flex-wrap gap-3">
                  <div>
                    <h3 className="text-sm font-medium text-foreground">{tr("pilotage:home.cash_trend")}</h3>
                    <p className="text-[11px] text-muted-foreground">{tr("pilotage:home.cash_trend_hint")}</p>
                  </div>
                </div>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={cashTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(220 14% 88%)" />
                      <XAxis dataKey="month" tick={{ fontSize: 10 }} stroke="hsl(220 10% 46%)" />
                      <YAxis tick={{ fontSize: 10 }} stroke="hsl(220 10% 46%)" tickFormatter={(v) => `${(v / 1000).toFixed(0)}M`} />
                      <Tooltip contentStyle={{ fontSize: 11, borderRadius: 6, border: "1px solid hsl(220 14% 88%)" }}
                        formatter={(v: number) => [`${fmt(v * 1000)} XOF`]} />
                      <Area type="monotone" dataKey="current" fill="hsl(220 50% 22% / 0.1)" stroke="hsl(220, 50%, 22%)" strokeWidth={2} name={tr("pilotage:home.last_12_months")} dot={false} />
                      <Area type="monotone" dataKey="prevYear" fill="hsl(220 14% 88% / 0.3)" stroke="hsl(220, 14%, 70%)" strokeWidth={1.5} strokeDasharray="4 3" name={tr("pilotage:home.previous_year")} dot={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Alertes */}
              <div className="bg-card rounded-lg border border-border overflow-hidden" data-testid="dashboard-alerts">
                <div className="px-4 py-3 border-b border-border flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-destructive" />
                  <h3 className="text-sm font-medium text-foreground">{tr("pilotage:home.open_alerts")}</h3>
                  {highAlerts > 0 && (
                    <span className="text-[10px] bg-destructive/10 text-destructive px-1.5 py-0.5 rounded-full font-medium ml-auto">{tr("pilotage:home.critical", { count: highAlerts })}</span>
                  )}
                </div>
                <div className="divide-y divide-border/50 max-h-[260px] overflow-y-auto">
                  {topAlerts.length === 0 && <p className="px-4 py-6 text-xs text-muted-foreground">{tr("pilotage:home.no_alert")}</p>}
                  {topAlerts.map((alert) => (
                    <div key={alert.id} className="px-4 py-2.5 hover:bg-muted/20 transition-colors">
                      <div className="flex items-start gap-2">
                        <span className={cn("mt-1.5 w-2 h-2 rounded-full shrink-0",
                          (severityRank[alert.severity] ?? 9) <= 1 ? "bg-destructive" : (severityRank[alert.severity] ?? 9) === 2 ? "bg-primary" : "bg-muted-foreground")} />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs text-foreground leading-relaxed">{alert.title}</p>
                          {alert.message && <p className="text-[11px] text-muted-foreground">{alert.message}</p>}
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{alert.module}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <Button variant="ghost" onClick={() => navigate("/alerts")} className="w-full px-4 py-2 border-t border-border text-[11px] text-primary font-medium flex items-center justify-center gap-1 hover:underline">
                  {tr("pilotage:home.all_alerts")} <ArrowRight className="w-3 h-3" />
                </Button>
              </div>
            </div>

            {/* Sociétés accessibles */}
            <div className="bg-card rounded-lg border border-border overflow-hidden" data-testid="dashboard-entities">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-wrap gap-3">
                <h3 className="text-sm font-medium text-foreground">{tr("pilotage:home.accessible_companies")}</h3>
                <Button variant="ghost" onClick={() => navigate("/cockpit/consolidated")} className="text-[11px] text-primary font-medium flex items-center gap-1 hover:underline">
                  {tr("pilotage:home.consolidated_cockpit")} <ArrowRight className="w-3 h-3" />
                </Button>
              </div>
              <div className="overflow-x-auto">
                <Table aria-label={tr("pilotage:home.companies_table")} className="w-full text-xs">
                  <thead><tr className="border-b border-border bg-muted/50">
                    <th className="text-left px-4 py-2 font-medium text-muted-foreground">{tr("pilotage:shared.company")}</th>
                    <th className="text-right px-4 py-2 font-medium text-muted-foreground">{tr("pilotage:shared.treasury")}</th>
                    <th className="text-right px-4 py-2 font-medium text-muted-foreground">{tr("pilotage:shared.receivables")}</th>
                    <th className="text-right px-4 py-2 font-medium text-muted-foreground">{tr("pilotage:shared.payables")}</th>
                    <th className="text-right px-4 py-2 font-medium text-muted-foreground">{tr("pilotage:home.overdue_customers")}</th>
                    <th className="text-center px-4 py-2 font-medium text-muted-foreground">{tr("pilotage:shared.high_risks")}</th>
                  </tr></thead>
                  <tbody>
                    {entities.length === 0 && <tr><td colSpan={6} className="px-4 py-4 text-muted-foreground">{tr("pilotage:home.no_consolidated")}</td></tr>}
                    {entities.map((e) => (
                      <tr key={e.tenant_id} className="border-b border-border/50 hover:bg-muted/20">
                        <td className="px-4 py-2.5 font-medium text-foreground">{e.tenant_name}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{fmt(Number(e.cash_on_hand))} {e.currency}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{fmt(Number(e.ar_outstanding))}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{fmt(Number(e.ap_outstanding))}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{fmt(Number(e.ar_overdue))}</td>
                        <td className="px-4 py-2.5 text-center tabular-nums">{e.open_risks_high}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </div>

            {/* Revenue Charts */}
            <RevenueChart />

            {/* GL Posting Overview */}
            <GLPostingOverview />

            {/* Transactions + Payments */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <RecentTransactions />
              <UpcomingPayments />
            </div>

            {/* AI Insights */}
            <AiInsightsPanel />
    </PageShell>
  );
};

export default Index;
