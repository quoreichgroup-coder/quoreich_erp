import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appPrompt } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState, useMemo } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { WithholdingStatement } from "@/components/Withholding";
import { PageShell } from "@/components/PageShell";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { BarChart3, FileText, Clock, Download, Calendar, Layers, Trash2, Eye } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend } from "recharts";
import { useAPAging, useAPPayableLedger, useAPInvoices, useAPInvoiceLinesForAnalysis, useSuppliers } from "@/hooks/use-ap-data";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { expenseAnalysis, weeklyPaymentForecast } from "@/lib/ap-reporting";
import { Input } from "@/components/ui/input";
import { payableInvoices } from "@/lib/ap-payment-planning";
import { supplierPaymentPerformance } from "@/lib/ap-supplier-performance";
import { agingBySupplier, agingLabels, agingTotals, DEFAULT_AGING_LIMITS, parseAgingLimits } from "@/lib/ap-aging";
import { useReportTemplates, useSaveReportTemplate, useDeleteReportTemplate } from "@/hooks/use-ar-data";

const tabs = lazyValue(() => [
  { id: "aging", label: tr("payables:reporting.tab_aging"), icon: Clock },
  { id: "supplier", label: tr("payables:reporting.tab_supplier"), icon: BarChart3 },
  { id: "category", label: tr("payables:reporting.tab_category"), icon: Layers },
  { id: "forecast", label: tr("payables:reporting.tab_forecast"), icon: Calendar },
  { id: "withholding", label: tr("payables:reporting.tab_withholding"), icon: FileText },
  { id: "templates", label: tr("payables:reporting.tab_templates"), icon: FileText },
]);

const fmtM = (n: number) => formatNumber(n, { notation: "compact", maximumFractionDigits: 1 });
const fmt = (n: number) => formatNumber(Number(n || 0));
const COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

export default function APReporting() {
  useTranslation("payables");
  const base = useBaseCurrency();
  const [activeTab, setActiveTab] = useState("aging");

  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  const [limitsText, setLimitsText] = useState(DEFAULT_AGING_LIMITS.join(" "));
  const limits = useMemo(() => parseAgingLimits(limitsText), [limitsText]);
  const agingQuery = useAPAging(asOf);
  const aging = agingQuery.data ?? [];
  const ledgerQuery = useAPPayableLedger(asOf);
  const { data: invoices = [] } = useAPInvoices();
  const { data: suppliers = [] } = useSuppliers();
  const { data: templates = [] } = useReportTemplates("ap");
  const saveTemplate = useSaveReportTemplate();
  const deleteTemplate = useDeleteReportTemplate();

  const agingRows = useMemo(() => agingBySupplier(aging, limits), [aging, limits]);
  const { i18n } = useTranslation();
  const agingSum = useMemo(() => agingTotals(agingRows, limits), [agingRows, limits]);
  // Les libellés de tranche, de semaine et de compte sont traduits dans les calculs : la langue est une dépendance.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const labels = useMemo(() => agingLabels(limits), [limits, i18n.language]);
  const agingData = useMemo(() => labels.map((bucket, i) => ({ bucket, amount: agingSum.buckets[i] })), [labels, agingSum]);
  const ledger = ledgerQuery.data;
  const ecart = ledger === undefined ? undefined : Math.round((agingSum.total - ledger) * 100) / 100;

  // GAP-019 : date de règlement (V392) contre échéance enregistrée (V390), pas « aujourd'hui ».
  const supplierStats = useMemo(() => supplierPaymentPerformance(invoices), [invoices]);

  // GAP-020 : semaine repérée par son lundi et son année (factures approuvées restant dues seulement).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const forecastData = useMemo(() => weeklyPaymentForecast(payableInvoices(invoices as any[])), [invoices, i18n.language]);

  // A9 : hors taxes des factures approuvées, par compte de charge des lignes, sur la période choisie.
  const [catFrom, setCatFrom] = useState(() => `${new Date().getFullYear()}-01-01`);
  const [catTo, setCatTo] = useState(() => new Date().toISOString().slice(0, 10));
  const linesQuery = useAPInvoiceLinesForAnalysis();
  const { data: glAccounts = [] } = useGLAccounts();
  const analysis = useMemo(() => expenseAnalysis({
    invoices: invoices as any[], lines: linesQuery.data ?? [], accounts: glAccounts as any[], from: catFrom || null, to: catTo || null,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [invoices, linesQuery.data, glAccounts, catFrom, catTo, i18n.language]);

  const handleSaveTemplate = async () => {
    const name = (await appPrompt(tr("payables:reporting.template_name")));
    if (!name) return;
    saveTemplate.mutate({ module: "ap", name, data_source: activeTab, columns: [] as any, filters: {} as any, group_by: null });
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("payables:reporting.breadcrumb_finance") }, { label: tr("payables:reporting.breadcrumb_payables"), href: "/payables" }, { label: tr("payables:reporting.breadcrumb_reports") }]} />
      <PageHeader title={tr("payables:reporting.title")} />
      <GuidanceBanner title={tr("payables:reporting.title")} description={tr("payables:reporting.banner")} />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("payables:reporting.views")} className="flex gap-1 border-b border-border overflow-x-auto max-w-full">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="aging">{activeTab === "aging" && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="lg:col-span-2 bg-card border border-border rounded-lg p-3 flex flex-wrap items-end gap-4">
            <label className="text-xs text-muted-foreground flex flex-col gap-1">{tr("payables:reporting.as_of")}
              <Input type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} className="h-8 w-40" aria-label={tr("payables:reporting.as_of")} />
            </label>
            <label className="text-xs text-muted-foreground flex flex-col gap-1">{tr("payables:reporting.limits")}
              <Input value={limitsText} onChange={(e) => setLimitsText(e.target.value)} className="h-8 w-40" aria-label={tr("payables:reporting.limits")} placeholder={DEFAULT_AGING_LIMITS.join(" ")} />
            </label>
            <div className="text-xs flex flex-col gap-0.5 min-w-0" data-testid="ap-aging-reconciliation">
              <span className="text-muted-foreground">{tr("payables:reporting.reconciliation")}</span>
              {ledgerQuery.isError ? (
                <span className="text-destructive" role="alert">{tr("payables:reporting.ledger_unavailable", { message: (ledgerQuery.error as Error)?.message ?? "" })}</span>
              ) : ecart === undefined ? (
                <span className="text-muted-foreground">{tr("payables:reporting.computing")}</span>
              ) : (
                <span className={cn("font-medium", ecart === 0 ? "text-success" : "text-destructive")}>
                  {tr("payables:reporting.reconciliation_line", { aging: fmt(agingSum.total), ledger: fmt(ledger ?? 0), gap: fmt(ecart), currency: base })}{ecart === 0 ? tr("payables:reporting.agreed") : ""}
                </span>
              )}
            </div>
          </div>
          <div className="bg-card border border-border rounded-lg p-4">
            <h3 className="text-sm font-semibold text-foreground mb-3">{tr("payables:reporting.distribution")}</h3>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={agingData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={(v) => fmtM(v)} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} />
                <Bar dataKey="amount" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="bg-card border border-border rounded-lg p-4">
            <h3 className="text-sm font-semibold text-foreground mb-3">{tr("payables:reporting.by_band")}</h3>
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie data={agingData} dataKey="amount" nameKey="bucket" cx="50%" cy="50%" outerRadius={90}
                  label={({ bucket, percent }) => `${bucket} ${formatNumber(percent ?? 0, { style: "percent", maximumFractionDigits: 0 })}`}>
                  {agingData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="lg:col-span-2 bg-card border border-border rounded-lg overflow-x-auto">
            <div className="p-3 border-b border-border flex flex-wrap justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">{tr("payables:reporting.by_supplier_at", { date: formatDate(asOf) })}</h3>
              <ExportMenu size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={agingRows.length === 0}
                onPick={(f) => exportTable(f, agingRows.map((r) => ({ supplier: r.supplier_name, ...Object.fromEntries(r.buckets.map((v, i) => [`b${i}`, v])), total: r.total, days: r.max_days_overdue })) as any[],
                  [{ key: "supplier", header: tr("payables:reporting.col_supplier") }, ...labels.map((l, i) => ({ key: `b${i}`, header: l })), { key: "total", header: tr("payables:reporting.col_balance", { currency: base }) }, { key: "days", header: tr("payables:reporting.col_max_days") }],
                  `balance-agee-fournisseurs-${asOf}`, tr("payables:reporting.export_aging_title", { date: formatDate(asOf) }))}><Download className="w-3 h-3" />{tr("payables:reporting.export")}</ExportMenu>
            </div>
            <Table aria-label={tr("payables:reporting.by_supplier")} className="w-full text-xs">
              <thead><tr className="border-b border-border bg-muted/30">
                {[tr("payables:reporting.col_supplier"), ...labels, tr("payables:reporting.col_balance", { currency: base }), tr("payables:reporting.col_max_days_short")].map((h) => (
                  <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {agingRows.map((r) => (
                  <tr key={r.supplier_id} className="border-b border-border hover:bg-muted/20">
                    <td className="px-3 py-2 font-medium">{r.supplier_name}</td>
                    {r.buckets.map((v, i) => (
                      <td key={i} className={cn("px-3 py-2 font-mono text-right", i === r.buckets.length - 1 && v > 0 && "text-destructive")}>{fmt(v)}</td>
                    ))}
                    <td className="px-3 py-2 font-mono text-right font-semibold">{fmt(r.total)}</td>
                    <td className="px-3 py-2 text-center">{r.max_days_overdue}</td>
                  </tr>
                ))}
                {agingRows.length === 0 && (
                  <tr><td colSpan={labels.length + 3} className="text-center text-muted-foreground py-6">
                    {agingQuery.isError ? tr("payables:reporting.aging_unavailable", { message: (agingQuery.error as Error)?.message ?? "" }) : agingQuery.isPending ? tr("payables:reporting.loading") : tr("payables:reporting.no_debt")}
                  </td></tr>
                )}
              </tbody>
              {agingRows.length > 0 && (
                <tfoot><tr className="border-t-2 border-border font-semibold">
                  <td className="px-3 py-2">{tr("payables:reporting.total")}</td>
                  {agingSum.buckets.map((v, i) => <td key={i} className="px-3 py-2 font-mono text-right">{fmt(v)}</td>)}
                  <td className="px-3 py-2 font-mono text-right" data-testid="ap-aging-total">{fmt(agingSum.total)}</td>
                  <td />
                </tr></tfoot>
              )}
            </Table>
          </div>
        </div>
      )}</TabsContent>

      <TabsContent value="supplier">{activeTab === "supplier" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap justify-between">
            <h3 className="text-sm font-semibold text-foreground">{tr("payables:reporting.perf_title")}</h3>
            <ExportMenu size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={supplierStats.length === 0}
              onPick={(f) => exportTable(f, supplierStats as any[], [{ key: "supplier", header: tr("payables:reporting.col_supplier") }, { key: "total", header: tr("payables:reporting.col_invoiced", { currency: base }) },
                { key: "invoices", header: tr("payables:reporting.col_invoices") }, { key: "paidCount", header: tr("payables:reporting.col_paid") }, { key: "avgDaysToPay", header: tr("payables:reporting.col_days_to_pay_long") },
                { key: "paidLate", header: tr("payables:reporting.col_paid_late") }, { key: "avgDaysLate", header: tr("payables:reporting.col_avg_late_long") }, { key: "onTimeRate", header: tr("payables:reporting.col_on_time") }],
                "performance-fournisseurs", tr("payables:reporting.perf_title"))}><Download className="w-3 h-3" />{tr("payables:reporting.export")}</ExportMenu>
          </div>
          <div className="overflow-x-auto"><Table aria-label={tr("payables:reporting.perf_title")} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {[tr("payables:reporting.col_supplier"), tr("payables:reporting.col_invoiced", { currency: base }), tr("payables:reporting.col_invoices"), tr("payables:reporting.col_paid"), tr("payables:reporting.col_days_to_pay"), tr("payables:reporting.col_avg_late"), tr("payables:reporting.col_on_time"), tr("payables:reporting.col_status")].map((h) => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {supplierStats.map((s) => (
                <tr key={s.supplierId} className="border-b border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium">{s.supplier}</td>
                  <td className="px-3 py-2 font-mono text-right">{fmt(s.total)}</td>
                  <td className="px-3 py-2 text-center">{s.invoices}</td>
                  <td className="px-3 py-2 text-center" title={s.unknownDate > 0 ? tr("payables:reporting.unknown_date", { count: s.unknownDate }) : undefined}>
                    {s.paidCount}{s.unknownDate > 0 && <span className="text-muted-foreground"> (+{s.unknownDate})</span>}
                  </td>
                  <td className="px-3 py-2 text-center">{s.avgDaysToPay === null ? "—" : tr("payables:reporting.days", { count: s.avgDaysToPay })}</td>
                  <td className="px-3 py-2 text-center">{s.avgDaysLate === null ? "—" : tr("payables:reporting.days_late", { days: s.avgDaysLate, count: s.paidLate })}</td>
                  <td className="px-3 py-2 w-28">
                    {s.onTimeRate === null ? <span className="text-muted-foreground">—</span> : (
                      <div className="flex items-center gap-2">
                        <Progress value={s.onTimeRate} className={cn("h-1.5", s.onTimeRate < 70 ? "[&>div]:bg-destructive" : s.onTimeRate < 90 ? "[&>div]:bg-warning" : "")} />
                        <span className={cn("text-[10px] tabular-nums", s.onTimeRate < 70 ? "text-destructive" : "")}>{formatNumber(s.onTimeRate / 100, { style: "percent", maximumFractionDigits: 0 })}</span>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2">{s.status === "none"
                    ? <span className="text-muted-foreground">{tr("payables:reporting.no_paid")}</span>
                    : <StatusBadge status={s.status === "overdue" ? "error" : s.status === "warning" ? "warning" : "success"}
                        label={s.status === "overdue" ? tr("payables:reporting.status_overdue") : s.status === "warning" ? tr("payables:reporting.status_warning") : tr("payables:reporting.status_ok")} />}</td>
                </tr>
              ))}
              {supplierStats.length === 0 && (
                <tr><td colSpan={8} className="text-center text-muted-foreground py-6">{tr("payables:reporting.no_supplier")}</td></tr>
              )}
            </tbody>
          </Table></div>
        </div>
      )}</TabsContent>

      <TabsContent value="category">{activeTab === "category" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs text-muted-foreground flex flex-col gap-1">{tr("payables:reporting.from")}
                <Input type="date" value={catFrom} onChange={(e) => setCatFrom(e.target.value)} className="h-8 w-40" aria-label={tr("payables:reporting.period_start")} />
              </label>
              <label className="text-xs text-muted-foreground flex flex-col gap-1">{tr("payables:reporting.to")}
                <Input type="date" value={catTo} onChange={(e) => setCatTo(e.target.value)} className="h-8 w-40" aria-label={tr("payables:reporting.period_end")} />
              </label>
            </div>
            <ExportMenu size="sm" variant="outline" className="h-7 text-xs" disabled={analysis.rows.length === 0}
              onPick={(f) => exportTable(f, analysis.rows as any[], [
                { key: "label", header: tr("payables:reporting.col_expense_account") }, { key: "amount", header: tr("payables:reporting.col_net_currency", { currency: base }) },
                { key: "invoices", header: tr("payables:reporting.col_invoices") }, { key: "share", header: tr("payables:reporting.col_share_pct") },
              ], "analyse-par-compte-de-charge", tr("payables:reporting.by_expense"))}>{tr("payables:reporting.export")}</ExportMenu>
          </div>
          <div className="overflow-x-auto"><Table aria-label={tr("payables:reporting.by_expense")} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              <th className="text-left p-2">{tr("payables:reporting.col_expense_account")}</th><th className="text-right p-2">{tr("payables:reporting.col_net")}</th>
              <th className="text-right p-2">{tr("payables:reporting.col_invoices")}</th><th className="text-right p-2">{tr("payables:reporting.col_share")}</th>
            </tr></thead>
            <tbody>
              {analysis.rows.map((r) => (
                <tr key={r.key} className="border-b border-border/50">
                  <td className="p-2">{r.label}</td><td className="p-2 text-right font-mono">{fmt(r.amount)} {base}</td>
                  <td className="p-2 text-right">{r.invoices}</td><td className="p-2 text-right">{formatNumber(r.share / 100, { style: "percent", maximumFractionDigits: 2 })}</td>
                </tr>
              ))}
              {analysis.rows.length > 0 && (
                <tr className="font-semibold"><td className="p-2">{tr("payables:reporting.total")}</td><td className="p-2 text-right font-mono">{fmt(analysis.total)} {base}</td><td /><td /></tr>
              )}
              {analysis.rows.length === 0 && (
                <tr><td colSpan={4} className="text-center text-muted-foreground py-6">
                  {linesQuery.isPending ? tr("payables:reporting.loading") : tr("payables:reporting.no_approved")}
                </td></tr>
              )}
            </tbody>
          </Table></div>
        </div>
      )}</TabsContent>

      <TabsContent value="forecast">{activeTab === "forecast" && (
        <div className="bg-card border border-border rounded-lg p-4">
          <h3 className="text-sm font-semibold text-foreground mb-3">{tr("payables:reporting.forecast_title")}</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={forecastData}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="week" tick={{ fontSize: 11 }} />
              <YAxis tickFormatter={(v) => fmtM(v)} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              <Bar dataKey="amount" name={tr("payables:reporting.week")} fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
              <Bar dataKey="cumulative" name={tr("payables:reporting.cumulative")} fill="hsl(var(--muted-foreground))" radius={[3, 3, 0, 0]} opacity={0.3} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}</TabsContent>

      <TabsContent value="withholding">{activeTab === "withholding" && <WithholdingStatement />}</TabsContent>

      <TabsContent value="templates">{activeTab === "templates" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap justify-between">
            <h3 className="text-sm font-semibold text-foreground">{tr("payables:reporting.templates_title")}</h3>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={handleSaveTemplate} disabled={saveTemplate.isPending}>{tr("payables:reporting.new_template")}</Button>
          </div>
          <div className="overflow-x-auto"><Table aria-label={tr("payables:reporting.templates_title")} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {[tr("payables:reporting.col_name"), tr("payables:reporting.col_source"), tr("payables:reporting.col_created"), tr("payables:reporting.col_status"), tr("payables:reporting.col_actions")].map((h) => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {templates.map((t: any) => (
                <tr key={t.id} className="border-b border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium">{t.name}</td>
                  <td className="px-3 py-2 text-muted-foreground">{tabs.find((x) => x.id === t.data_source)?.label ?? t.data_source}</td>
                  <td className="px-3 py-2 text-muted-foreground">{formatDate(String(t.created_at).slice(0, 10))}</td>
                  <td className="px-3 py-2"><StatusBadge status={t.status === "active" ? "success" : "info"} label={t.status === "active" ? tr("payables:reporting.status_active") : t.status} /></td>
                  <td className="px-3 py-2 flex flex-wrap gap-1">
                    <Button aria-label={tr("payables:reporting.view", { name: t.name })} size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => setActiveTab(t.data_source)}><Eye className="w-3 h-3" /></Button>
                    <Button aria-label={tr("payables:reporting.delete", { name: t.name })} size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" onClick={() => deleteTemplate.mutate(t.id)}><Trash2 className="w-3 h-3" /></Button>
                  </td>
                </tr>
              ))}
              {templates.length === 0 && (
                <tr><td colSpan={5} className="text-center text-muted-foreground py-6">{tr("payables:reporting.no_template")}</td></tr>
              )}
            </tbody>
          </Table></div>
        </div>
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}
