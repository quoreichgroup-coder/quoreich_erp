import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { allPages } from "@/lib/all-pages";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useQuery } from "@tanstack/react-query";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportButtons } from "@/components/ExportButtons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Loader2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { deliveryPerformance, engagedOrders, ordersByMonth, spendBy, type ReportDelivery, type ReportPO } from "@/lib/procurement-reporting";
import { apiGet, isApiEnabled } from "@/api/client";
import { SupplierScoresCard } from "@/components/SupplierScores";
import { ConsolidationStock } from "@/components/ImportProcess";

/*
 * Approvisionnement → Rapports : dépenses engagées (commandes approuvées et suivantes), par fournisseur et
 * par catégorie de fournisseur, commandes par mois, délai de livraison et ponctualité. Toutes les pages
 * de commandes et de réceptions sont lues ; rien n'est inventé (une période sans donnée reste vide).
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 1 });
const MOIS = lazyValue(() => [tr("procurement:reporting.jan"), tr("procurement:reporting.feb"), tr("procurement:reporting.mar"), tr("procurement:reporting.apr"), tr("procurement:reporting.may"), tr("procurement:reporting.jun"), tr("procurement:reporting.jul"), tr("procurement:reporting.aug"), tr("procurement:reporting.sep"), tr("procurement:reporting.oct"), tr("procurement:reporting.nov"), tr("procurement:reporting.dec")]);
const tip = { fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 };

function useProcurementReportData() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["procurement-report", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async () => {
      const db = supabase as any;
      const [pos, deliveries] = isApiEnabled() ? await apiGet<{ pos: any[]; deliveries: ReportDelivery[] }>("/api/v1/procurement/report").then((r) => [r.pos, r.deliveries] as const) : await Promise.all([
        allPages<any>((f, to) => db.from("purchase_orders").select("id, po_number, order_date, expected_date, total, status, supplier:suppliers(name, category), closed_lines:po_lines(quantity_closed, unit_cost)")
          .gt("closed_lines.quantity_closed", 0)
          .eq("tenant_id", tenantId).order("order_date").order("id").range(f, to)),
        allPages<ReportDelivery>((f, to) => db.from("purchase_order_delivery").select("po_id, delivered_on").eq("tenant_id", tenantId).order("po_id").range(f, to)),
      ]);
      return {
        pos: pos.map((p): ReportPO => ({ id: p.id, po_number: p.po_number, order_date: p.order_date, expected_date: p.expected_date,
          // V618 : la part soldée ne sera pas livrée, elle n'est plus une dépense engagée.
          total: Number(p.total ?? 0) - (p.closed_lines ?? []).reduce((s: number, l: any) => s + Number(l.quantity_closed) * Number(l.unit_cost), 0),
          status: p.status, supplier: p.supplier?.name ?? "", category: p.supplier?.category ?? null })),
        deliveries,
      };
    },
  });
}

export default function ProcurementReporting() {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const q = useProcurementReportData();
  const r = useMemo(() => {
    if (!q.data) return null;
    const engaged = engagedOrders(q.data.pos, year);
    return {
      engaged,
      bySupplier: spendBy(engaged, "supplier"),
      byCategory: spendBy(engaged, "category"),
      byMonth: ordersByMonth(engaged, year).map((m) => ({ ...m, label: MOIS[Number(m.month.slice(5)) - 1] })),
      perf: deliveryPerformance(engaged, q.data.deliveries),
    };
  }, [q.data, year, t]);
  const total = r?.engaged.reduce((s, p) => s + p.total, 0) ?? 0;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.purchasing_and_suppliers") }, { label: t("shared.procurement"), href: "/procurement" }, { label: t("shared.reports") }]} />
      <GuidanceBanner title={t("reporting.procurement_reports")} description={t("reporting.committed_spend_supplier_category_orders")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={t("reporting.procurement_reports_2")} />
        <div className="flex items-center gap-2">
          <label htmlFor="proc-year" className="text-xs text-muted-foreground">{t("reporting.fiscal_year")}</label>
          <Input id="proc-year" className="h-8 w-24 text-xs" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))} />
        </div>
      </div>

      {q.isLoading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : q.isError ? <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>
        : r && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="procurement-report-kpis">
              {[[t("reporting.committed_spend"), `${fmt(total)} ${base}`], [t("reporting.committed_orders"), String(r.engaged.length)],
                [t("reporting.average_delivery_time"), r.perf.averageLead == null ? "—" : t("reporting.d", { average_lead: fmt(r.perf.averageLead) })],
                [t("reporting.delivered_promised_date"), r.perf.onTimeRate == null ? "—" : `${fmt(r.perf.onTimeRate)} %`]].map(([l, v]) => (
                <div key={l} className="bg-card border border-border rounded-lg p-3"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">{l}</div><div className="text-lg font-semibold">{v}</div></div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="border-border">
                <CardHeader className="p-4 pb-2 flex-row items-center justify-between space-y-0"><CardTitle className="text-sm">{t("reporting.committed_orders_per_month")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0">
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={r.byMonth}><CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" /><YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => formatNumber(v, { notation: "compact", maximumFractionDigits: 1 })} stroke="hsl(var(--muted-foreground))" />
                      <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} contentStyle={tip} /><Bar dataKey="amount" name={t("shared.amount")} fill="hsl(var(--chart-1))" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("reporting.average_delivery_time_days_month")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0">
                  {r.perf.byMonth.length === 0 ? <p className="text-xs text-muted-foreground py-10 text-center">{t("reporting.no_validated_receipts_orders_fiscal")}</p> : (
                    <ResponsiveContainer width="100%" height={240}>
                      <LineChart data={r.perf.byMonth}><CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" /><YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                        <Tooltip contentStyle={tip} /><Line type="monotone" dataKey="days" name={t("reporting.time_d")} stroke="hsl(var(--chart-2))" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>
            </div>

            {([[t("reporting.spend_by_supplier"), "supplier", r.bySupplier, t("shared.supplier")], [t("reporting.spend_by_supplier_category"), "category", r.byCategory, t("reporting.category")]] as const).map(([title, key, rows, head]) => (
              <Card key={key} className="border-border">
                <CardHeader className="min-w-0 p-4 pb-2 items-start justify-between gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center">
                  <CardTitle className="text-sm">{title}</CardTitle>
                  <ExportButtons label={title} rows={rows.map((x) => ({ libelle: x.label, commandes: x.orders, montant: x.amount, part: x.pct }))}
                    columns={[{ key: "libelle", header: head }, { key: "commandes", header: t("shared.orders") }, { key: "montant", header: t("reporting.committed_amount") }, { key: "part", header: t("reporting.share_pct") }]}
                    filename={`depenses-${key === "supplier" ? "fournisseurs" : "categories"}-${year}`} />
                </CardHeader>
                <CardContent className="p-0">
                  <Table aria-label={title} className="w-full text-xs" data-testid={`procurement-spend-${key}`}>
                    <thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{head}</th><th className="text-right">{t("shared.orders")}</th><th className="text-right">{t("reporting.committed_amount")}</th><th className="text-right pr-3">{t("reporting.share")}</th></tr></thead>
                    <tbody>
                      {rows.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">{t("reporting.no_committed_orders_fiscal_year")}</td></tr>}
                      {rows.map((x) => <tr key={x.label} className="border-t border-border/50"><td className="px-3 py-1.5">{x.label}</td><td className="text-right tabular-nums">{x.orders}</td>
                        <td className="text-right tabular-nums">{fmt(x.amount)}</td><td className="text-right tabular-nums pr-3">{fmt(x.pct)} %</td></tr>)}
                    </tbody>
                  </Table>
                </CardContent>
              </Card>
            ))}

            <Card className="border-border">
              <CardHeader className="min-w-0 p-4 pb-2 items-start justify-between gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center">
                <CardTitle className="text-sm">{t("reporting.delivery_performance_by_supplier")}</CardTitle>
                <ExportButtons label={t("reporting.supplier_performance")} rows={r.perf.bySupplier.map((x) => ({ fournisseur: x.supplier, receptions: x.received, delai: x.averageLead, ponctualite: x.onTimeRate ?? "" }))}
                  columns={[{ key: "fournisseur", header: t("shared.supplier") }, { key: "receptions", header: t("reporting.orders_received") }, { key: "delai", header: t("reporting.average_time_d") }, { key: "ponctualite", header: t("reporting.on_time_pct") }]}
                  filename={`performance-fournisseurs-${year}`} />
              </CardHeader>
              <CardContent className="p-0">
                <Table aria-label={t("reporting.supplier_performance_2")} className="w-full text-xs">
                  <thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{t("shared.supplier")}</th><th className="text-right">{t("reporting.orders_received")}</th><th className="text-right">{t("reporting.average_time")}</th><th className="text-right pr-3">{t("reporting.by_the_promised_date")}</th></tr></thead>
                  <tbody>
                    {r.perf.bySupplier.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">{t("reporting.no_validated_receipts")}</td></tr>}
                    {r.perf.bySupplier.map((x) => <tr key={x.supplier} className="border-t border-border/50"><td className="px-3 py-1.5">{x.supplier}</td><td className="text-right tabular-nums">{x.received}</td>
                      <td className="text-right tabular-nums">{t("reporting.d", { average_lead: fmt(x.averageLead) })}</td><td className="text-right tabular-nums pr-3">{x.onTimeRate == null ? t("reporting.no_promised_date") : `${fmt(x.onTimeRate)} %`}</td></tr>)}
                  </tbody>
                </Table>
              </CardContent>
            </Card>
          </>
        )}
      <SupplierScoresCard />
      {/* V188 : le stock en consolidation est un état (Rapports), plus un bloc des transactions. */}
      <div className="mt-4"><ConsolidationStock /></div>
    </PageShell>
  );
}
