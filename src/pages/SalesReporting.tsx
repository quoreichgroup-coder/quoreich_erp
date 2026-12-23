import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  BarChart,
  Bar,
  ResponsiveContainer,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  LineChart,
  Line,
  Legend,
} from "recharts";
import { Download, Lock } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useSalesReportingData, useMySalesRoles } from "@/hooks/use-sales-data";
import { exportToCSV } from "@/lib/csv-export";
import { toast } from "sonner";
import { SALES_ROLE_HINTS } from "@/lib/sales-roles";
import { SalesEmptyState } from "@/components/SalesEmptyState";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";

const salesStatusLabel = lazyValue((): Record<string, string> => ({
  draft: tr("sales:transactions.status_draft"),
  sent: tr("sales:transactions.status_sent"),
  accepted: tr("sales:transactions.status_accepted"),
  expired: tr("sales:transactions.status_expired"),
  converted: tr("sales:transactions.status_converted"),
  confirmed: tr("sales:transactions.status_confirmed"),
  in_production: tr("sales:transactions.status_in_production"),
  partially_delivered: tr("sales:transactions.status_partially_delivered"),
  delivered: tr("sales:transactions.status_delivered"),
  completed: tr("sales:transactions.status_completed"),
  cancelled: tr("sales:transactions.status_cancelled"),
  pending: tr("sales:transactions.status_pending"),
  pending_approval: tr("sales:transactions.status_pending_approval"),
  approved: tr("sales:transactions.status_approved"),
  validated: tr("sales:transactions.status_validated"),
  posted: tr("sales:transactions.status_posted"),
  rejected: tr("sales:transactions.status_rejected"),
}));

const fmt = (n: number) => formatNumber(Number(n || 0));

/** L'entonnoir du hook porte des étapes en anglais : valeurs de données, traduites à l'affichage. */
const FUNNEL_STAGE_KEYS: Record<string, string> = {
  "Quotes Created": "funnel_quotes_created",
  "Quotes Sent": "funnel_quotes_sent",
  "Quotes Accepted": "funnel_quotes_accepted",
  "Orders Created": "funnel_orders_created",
  "Orders Delivered": "funnel_orders_delivered",
  "Invoiced & Paid": "funnel_invoiced_paid",
};

const EXPORT_HINT_ID = "sales-reporting-export-hint";

export default function SalesReporting() {
  const { t } = useTranslation("sales");
  const base = useBaseCurrency();
  const money = (n: number) => t("reporting.amount_currency", { amount: fmt(n), currency: base });
  const millions = (v: number) => t("reporting.millions_tick", { value: formatNumber(v / 1000000, { maximumFractionDigits: 0 }) });
  const breadcrumb = [{ label: t("reporting.bc_finance") }, { label: t("reporting.bc_sales"), href: "/sales" }, { label: t("reporting.bc_reports") }];
  const { data: perms } = useMySalesRoles();
  const allowed = perms?.isAdmin || (perms?.roles?.length ?? 0) > 0;

  const today = new Date().toISOString().slice(0, 10);
  const ninetyAgo = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  const [from, setFrom] = useState(ninetyAgo);
  const [to, setTo] = useState(today);

  const {
    isLoading,
    salesByCustomer,
    conversionFunnel,
    monthlyRevenue,
    quotations,
    orders,
    arInvoices,
    backlogOrders,
    backlogValue,
    backlogRemaining,
    invoicedRevenue,
    paidRevenue,
    grossMargin,
    grossMarginPct,
  } = useSalesReportingData({ from, to });

  const hasAnyData =
    quotations.length > 0 || orders.length > 0 || arInvoices.length > 0;


  const totalRevenue = invoicedRevenue;

  if (!allowed) {
    return (
      <PageShell>
        <Breadcrumb items={breadcrumb} />
        <Card className="border-warning/30 bg-warning/5">
          <CardContent className="p-6 flex items-start gap-3">
            <Lock className="w-5 h-5 text-warning mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-foreground">{t("reporting.restricted_title")}</p>
              <p className="text-xs text-muted-foreground mt-1">
                {t("reporting.restricted_text")}{" "}
                <strong>{t("reporting.restricted_path")}</strong>{t("reporting.restricted_end")}
              </p>
            </div>
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  const handleExport = () => {
    if (!perms?.canExport) {
      toast.error(t("reporting.export_refused"));
      return;
    }
    if (salesByCustomer.length === 0) {
      toast.info(t("reporting.export_empty"));
      return;
    }
    exportToCSV(
      salesByCustomer,
      [
        { key: "customer", header: t("reporting.col_customer") },
        { key: "orders", header: t("reporting.csv_invoices") },
        { key: "revenue", header: t("reporting.csv_revenue", { currency: base }) },
      ],
      `sales-by-customer-${from}-${to}`
    );
  };


  return (
    <PageShell>
      <Breadcrumb items={breadcrumb} />
      <GuidanceBanner
        title={t("reporting.title")}
        description={t("reporting.banner_text")}
      />

      {/* Filters + export */}
      <Card className="border-border mb-4">
        <CardContent className="p-3 flex flex-wrap items-end gap-3">
          <div>
            <Label className="text-[10px] uppercase text-muted-foreground">{t("reporting.period_from")}</Label>
            <Input aria-label={t("reporting.period_from")}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-8 text-xs w-36"
            />
          </div>
          <div>
            <Label className="text-[10px] uppercase text-muted-foreground">{t("reporting.period_to")}</Label>
            <Input aria-label={t("reporting.period_to")}
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-8 text-xs w-36"
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 ml-auto"
            onClick={handleExport}
            disabled={!perms?.canExport || isLoading || salesByCustomer.length === 0}
            aria-label={
              !perms?.canExport
                ? t("reporting.export_disabled", { hint: SALES_ROLE_HINTS.export })
                : t("reporting.export_aria")
            }
            aria-describedby={!perms?.canExport ? EXPORT_HINT_ID : undefined}
            title={
              !perms?.canExport
                ? SALES_ROLE_HINTS.export
                : salesByCustomer.length === 0
                ? t("reporting.export_nothing")
                : t("reporting.export_aria")
            }
          >
            {perms?.canExport ? (
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {t("reporting.export_csv")}
          </Button>
          {!perms?.canExport && (
            <span id={EXPORT_HINT_ID} className="sr-only">
              {SALES_ROLE_HINTS.export}
            </span>
          )}
        </CardContent>
      </Card>

      <PageHeader title={t("reporting.title")} />

      {isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 mb-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : !hasAnyData ? (
        <SalesEmptyState
          className="mb-4"
          title={t("reporting.empty_title")}
          filterSummary={t("reporting.empty_summary", { from: formatDate(from), to: formatDate(to), quotes: quotations.length, orders: orders.length, invoices: arInvoices.length })}
          hint={t("reporting.empty_hint")}
        />
      ) : null}



      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 mb-4">
        {[
          { id: "quotes", l: t("reporting.kpi_quotes"), v: quotations.length, sub: money(quotations.reduce((s, q) => s + Number(q.total), 0)) },
          { id: "orders", l: t("reporting.kpi_orders"), v: orders.length, sub: money(orders.reduce((s, o) => s + Number(o.total), 0)) },
          { id: "invoiced", l: t("reporting.kpi_invoiced"), v: fmt(totalRevenue), sub: t("reporting.kpi_invoiced_sub", { currency: base }) },
          { id: "paid", l: t("reporting.kpi_paid"), v: fmt(paidRevenue), sub: t("reporting.kpi_paid_sub", { currency: base }) },
          { id: "backlog", l: t("reporting.kpi_backlog"), v: backlogOrders.length, sub: money(backlogValue) },
          { id: "margin", l: t("reporting.kpi_margin"), v: grossMarginPct === null ? t("reporting.cost_missing") : t("reporting.percent", { value: formatNumber(grossMarginPct, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }), sub: grossMargin === null ? t("reporting.none") : money(grossMargin) },
        ].map((k) => (
          <Card key={k.id} className="border-border">
            <CardContent className="p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
                {k.l}
              </p>
              <p className={k.id === "margin" && grossMarginPct === null ? "text-sm font-semibold text-foreground" : "text-lg font-semibold text-foreground tabular-nums"}>{k.v}</p>
              <p className="text-[11px] text-muted-foreground">{k.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        {/* Monthly Revenue */}
        <Card className="border-border">
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm">{t("reporting.monthly_revenue")}</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-2">
            {monthlyRevenue.length === 0 ? (
              <div className="flex items-center justify-center h-48 text-xs text-muted-foreground">
                {t("reporting.no_period_data")}
              </div>
            ) : (
              <div className="h-48 overflow-hidden">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={monthlyRevenue}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} tickFormatter={millions} />
                    <Tooltip
                      wrapperStyle={{ maxWidth: "100%" }}
                      contentStyle={{ fontSize: 11, borderRadius: 6, border: "1px solid hsl(var(--border))", whiteSpace: "normal" }}
                      formatter={(v: number) => money(v)}
                    />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Line type="monotone" dataKey="revenue" stroke="hsl(220, 50%, 40%)" name={t("reporting.revenue_short")} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Revenue by Customer */}
        <Card className="border-border">
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm">{t("reporting.revenue_by_customer")}</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-2">
            {salesByCustomer.length === 0 ? (
              <div className="flex items-center justify-center h-48 text-xs text-muted-foreground">
                {t("reporting.no_sales_data")}
              </div>
            ) : (
              <div className="h-48 overflow-hidden">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={salesByCustomer} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis type="number" tick={{ fontSize: 10 }} tickFormatter={millions} />
                    <YAxis type="category" dataKey="customer" tick={{ fontSize: 10 }} width={100} />
                    <Tooltip
                      wrapperStyle={{ maxWidth: "100%" }}
                      contentStyle={{ fontSize: 11, borderRadius: 6, border: "1px solid hsl(var(--border))", whiteSpace: "normal" }}
                      formatter={(v: number) => money(v)}
                    />
                    <Bar dataKey="revenue" fill="hsl(220, 50%, 40%)" radius={[0, 4, 4, 0]} name={t("reporting.revenue_short")} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Conversion Funnel */}
      <Card className="border-border mb-4">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm">{t("reporting.funnel_title")}</CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-2 space-y-2">
          {conversionFunnel.map((stage) => {
            const maxCount = conversionFunnel[0].count || 1;
            const pct = ((stage.count / maxCount) * 100).toFixed(0);
            return (
              <div key={stage.stage} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">{FUNNEL_STAGE_KEYS[stage.stage] ? t(`reporting.${FUNNEL_STAGE_KEYS[stage.stage]}`) : stage.stage}</span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono">{stage.count}</span>
                    <span className="font-mono text-muted-foreground">{money(stage.value)}</span>
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {t("reporting.percent", { value: pct })}
                    </Badge>
                  </div>
                </div>
                <div className="h-2 bg-muted rounded-full overflow-hidden">
                  <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Backlog table */}
      <Card className="border-border">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm">{t("reporting.backlog_title", { total: backlogOrders.length })}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {backlogOrders.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              {t("reporting.backlog_empty")}
            </div>
          ) : (
            <Table aria-label={t("reporting.backlog_label")} className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  {[t("reporting.col_number"), t("reporting.col_date"), t("reporting.col_customer"), t("reporting.col_status"), t("reporting.col_remaining", { currency: base })].map((h) => (
                    <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {backlogOrders.map((o) => (
                  <tr key={o.id} className="border-b border-border hover:bg-muted/20">
                    <td className="px-3 py-2 font-mono text-primary">{o.so_number}</td>
                    <td className="px-3 py-2">{formatDate(o.order_date)}</td>
                    <td className="px-3 py-2">{o.customer?.name || t("reporting.none")}</td>
                    <td className="px-3 py-2">
                      <Badge variant="outline" className="text-[10px]">
                        {salesStatusLabel[o.status] ?? o.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium">{fmt(backlogRemaining[o.id] ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>
    </PageShell>
  );
}
