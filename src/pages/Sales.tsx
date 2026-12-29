import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ShoppingBag, FileText, Truck, CreditCard, TrendingUp, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { BarChart, Bar, ResponsiveContainer, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { useQuotations, useSalesOrders } from "@/hooks/use-sales-data";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, isApiEnabled } from "@/api/client";
import { allPages } from "@/lib/all-pages";
import { useTranslation } from "react-i18next";
import { useLocaleFormat } from "@/hooks/use-locale-format";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";

export default function Sales() {
  const { t } = useTranslation("sales");
  const f = useLocaleFormat();
  const currency = useTenantCurrency(); // montants en devise de la société (C-02)
  const fmt = (n: number) => f.number(n, { maximumFractionDigits: 0 });
  const { data: tenantId } = useTenantId();
  const { data: quotes = [], isLoading: lq } = useQuotations();
  const { data: orders = [], isLoading: lo } = useSalesOrders();
  const { data: arInvoices = [], isLoading: li } = useQuery({
    queryKey: ["ar-invoices-for-sales-dash", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/sales/ar-invoices-summary");
      return allPages<any>((from, to) => supabase.from("ar_invoices").select("total, amount_paid, status, invoice_date, customer:customers(name)").eq("tenant_id", tenantId!)
        .order("invoice_date", { ascending: false }).order("id").range(from, to));
    },
  });
  const isLoading = lq || lo || li;

  const openQuotes = quotes.filter(q => q.status === "draft" || q.status === "sent");
  const pendingOrders = orders.filter(o => o.status === "draft" || o.status === "confirmed");
  const quotePipeline = openQuotes.reduce((s, q) => s + Number(q.total), 0);
  const orderPipeline = pendingOrders.reduce((s, o) => s + Number(o.total), 0);
  const issuedInvoices = arInvoices.filter((invoice: any) => !["draft", "cancelled"].includes(invoice.status));
  const totalRevenue = issuedInvoices.reduce((s, i: any) => s + Number(i.total), 0);
  const deliveredOrders = orders.filter(o => o.status === "delivered").length;
  const fulfillmentRate = orders.length > 0 ? Math.round((deliveredOrders / orders.length) * 100) : 0;
  const avgOrderValue = orders.length > 0 ? Math.round(orders.reduce((s, o) => s + Number(o.total), 0) / orders.length) : 0;

  const kpis = [
    { label: t("dashboard.open_quotes"), value: String(openQuotes.length), icon: FileText, color: "text-primary", change: t("dashboard.open_quotes_change", { amount: f.money(quotePipeline, currency) }) },
    { label: t("dashboard.pending_orders"), value: String(pendingOrders.length), icon: ShoppingBag, color: "text-warning", change: f.money(orderPipeline, currency) },
    { label: t("dashboard.issued_invoices"), value: fmt(totalRevenue), sub: currency, icon: TrendingUp, color: "text-success", change: t("dashboard.invoices_count", { count: issuedInvoices.length }) },
    { label: t("dashboard.delivery_rate"), value: `${f.number(fulfillmentRate)} %`, icon: Truck, color: "text-primary", change: t("dashboard.delivery_rate_change", { delivered: deliveredOrders, total: orders.length }) },
    { label: t("dashboard.average_basket"), value: fmt(avgOrderValue), sub: currency, icon: CreditCard, color: "text-success", change: t("dashboard.orders_total", { count: orders.length }) },
    { label: t("dashboard.all_quotes"), value: String(quotes.length), icon: Clock, color: "text-warning", change: t("dashboard.accepted", { count: quotes.filter(q => q.status === "accepted" || q.status === "converted").length }) },
  ];

  // Revenue by month from AR invoices
  const revenueByMonth = useMemo(() => {
    const monthTotals: Record<string, number> = {};
    for (const inv of issuedInvoices as any[]) {
      const key = inv.invoice_date.slice(0, 7);
      monthTotals[key] = (monthTotals[key] || 0) + Number(inv.total);
    }
    return Array.from({ length: 6 }, (_, index) => {
      const date = new Date();
      date.setDate(1);
      date.setMonth(date.getMonth() - 5 + index);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      return {
        month: f.month(key),
        revenue: Math.round((monthTotals[key] || 0) / 1000),
      };
    });
  }, [issuedInvoices, f.locale]); // eslint-disable-line react-hooks/exhaustive-deps

  // Top customers
  const topCustomers = useMemo(() => {
    const map: Record<string, { revenue: number; orders: number }> = {};
    for (const inv of issuedInvoices as any[]) {
      const name = inv.customer?.name || t("dashboard.unknown_customer");
      if (!map[name]) map[name] = { revenue: 0, orders: 0 };
      map[name].revenue += Number(inv.total);
      map[name].orders++;
    }
    return Object.entries(map)
      .map(([name, d]) => ({ name, ...d, avgValue: Math.round(d.revenue / d.orders) }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
  }, [issuedInvoices, t]);

  if (isLoading) {
    return (
      <PageShell>
        <Breadcrumb items={[{ label: t("dashboard.breadcrumb_finance") }, { label: t("dashboard.breadcrumb_sales") }, { label: t("dashboard.breadcrumb_dashboard") }]} />
        <Skeleton className="h-96" />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("dashboard.breadcrumb_finance") }, { label: t("dashboard.breadcrumb_sales"), href: "/sales" }, { label: t("dashboard.breadcrumb_dashboard") }]} />
      <GuidanceBanner title={t("dashboard.banner_title")} description={t("dashboard.banner_text")} />

      <PageHeader title={t("dashboard.title")} />

      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpis.map(k => (
          <div key={k.label} className="bg-card rounded-lg border border-border p-3.5">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">{k.label}</span>
              <k.icon className={cn("w-3.5 h-3.5", k.color)} />
            </div>
            <div className={cn("text-lg font-semibold tabular-nums", k.color)}>
              {k.value} {k.sub && <span className="text-[10px] font-normal text-muted-foreground">{k.sub}</span>}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">{k.change}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-card rounded-lg border border-border p-4">
          <h3 className="text-sm font-medium text-foreground mb-3">{t("dashboard.monthly_billing", { currency })}</h3>
          <div className="h-52">
            {revenueByMonth.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={revenueByMonth}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip
                    contentStyle={{ fontSize: 11, borderRadius: 6, border: "1px solid hsl(var(--border))" }}
                    formatter={(value: number) => [t("dashboard.thousands", { amount: fmt(value), currency }), t("dashboard.issued_invoices")]}
                  />
                  <Bar dataKey="revenue" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} name={t("dashboard.issued_invoices")} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-muted-foreground">{t("dashboard.no_revenue")}</div>
            )}
          </div>
        </div>

        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.top_customers")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-2 space-y-2.5">
            {topCustomers.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-4">{t("dashboard.no_customers")}</div>
            ) : topCustomers.map((c, i) => (
              <div key={c.name} className="flex items-center gap-3">
                <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center text-[10px] font-bold text-primary">{i + 1}</div>
                <div className="flex-1">
                  <div className="text-xs font-medium">{c.name}</div>
                  <div className="text-[10px] text-muted-foreground">{t("dashboard.customer_stats", { count: c.orders, amount: f.money(c.avgValue, currency) })}</div>
                </div>
                <span className="text-xs font-mono font-medium">{fmt(c.revenue)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
