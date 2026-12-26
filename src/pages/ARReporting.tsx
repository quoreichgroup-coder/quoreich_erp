import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Eye, Save, Trash2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportMenu } from "@/components/ExportMenu";
import { useCurrentFiscalYear } from "@/components/FiscalYearLabel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ARReconciliation } from "@/pages/ARAgingAnalysis";
import {
  useARAgingAt, useARCreditExposure, useARCreditNotes, useARInvoices, useARPayments,
  useDeleteReportTemplate, useReportTemplates, useSaveReportTemplate, type ReportTemplate,
} from "@/hooks/use-ar-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { agingLabels, DEFAULT_AGING_LIMITS } from "@/lib/ap-aging";
import { agingByCustomer, agingCustomerTotals } from "@/lib/ar-aging";
import {
  defaultColumns, filterReport, groupReport, isReportSource, REPORT_COLUMNS, REPORT_GROUPINGS, reportRows, reportTotals,
  type ReportColumn, type ReportFilters, type ReportRow, type ReportSource,
} from "@/lib/ar-report";
import { appPrompt } from "@/lib/app-dialogs";
import { exportTable } from "@/lib/table-export";
import { formatDate, formatMonth, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { cn } from "@/lib/utils";

const fmt = (n: number) => formatNumber(Number(n || 0));
const compact = (n: number) => formatNumber(n, { notation: "compact", maximumFractionDigits: 1 });
const L = (key: string, values?: Record<string, unknown>) => tr(`receivables:report.${key}`, values);
const SOURCES = Object.keys(REPORT_COLUMNS) as ReportSource[];
const field = "h-11 w-full rounded-md border border-input bg-background px-2 text-xs sm:h-8";
const chip = (on: boolean) => cn("h-11 rounded-md border px-3 text-xs sm:h-8", on ? "border-primary bg-primary/5 text-primary" : "border-border text-muted-foreground");
const known = (key: string, fallback: string) => { const t = tr(key); return t === key || t === key.split(":")[1] ? fallback : t; };

export default function ARReporting() {
  const { i18n } = useTranslation("receivables");
  useTranslation("payables");
  const currency = useTenantCurrency();
  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState("builder");
  const [source, setSource] = useState<ReportSource>("invoices");
  const [columns, setColumns] = useState<string[]>(defaultColumns("invoices"));
  const [groupBy, setGroupBy] = useState("client");
  const [asOf, setAsOf] = useState(today);
  const [filters, setFilters] = useState<ReportFilters>({});
  const [search, setSearch] = useState("");
  const set = (patch: Partial<ReportFilters>) => setFilters((f) => ({ ...f, ...patch }));

  // Période par défaut : l'exercice en cours du calendrier fiscal.
  const fy = useCurrentFiscalYear();
  useEffect(() => { if (fy) setFilters((f) => (f.from === undefined && f.to === undefined ? { ...f, from: fy.start_date, to: fy.end_date } : f)); }, [fy]);

  const invoices = useARInvoices();
  const payments = useARPayments();
  const creditNotes = useARCreditNotes();
  const exposures = useARCreditExposure();
  const agingAt = useARAgingAt(asOf);
  const agingToday = useARAgingAt(today);
  const { data: templates = [] } = useReportTemplates("ar");
  const saveTemplate = useSaveReportTemplate();
  const deleteTemplate = useDeleteReportTemplate();

  const limits = DEFAULT_AGING_LIMITS;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const labels = useMemo(() => agingLabels(limits), [limits, i18n.language]);
  const rows = useMemo(() => {
    const left = new Map((agingToday.data ?? []).filter((d) => d.kind === "credit_note").map((d) => [d.document_id, -d.outstanding]));
    return reportRows(source, {
      invoices: invoices.data ?? [], payments: payments.data ?? [], exposures: exposures.data ?? [], aging: agingAt.data ?? [],
      // Un avoir se consomme par imputation ou par remboursement : ce qui reste vient de la balance âgée du jour.
      creditNotes: (creditNotes.data ?? []).map((n) => ({ ...n, amount_refunded: Number(n.total) - Number(n.amount_allocated) - (left.get(n.id) ?? 0) })),
    }, today, limits, currency);
  }, [source, invoices.data, payments.data, creditNotes.data, exposures.data, agingAt.data, agingToday.data, today, limits, currency]);
  const shown = useMemo(() => filterReport(source, rows, filters), [source, rows, filters]);
  const groups = useMemo(() => groupReport(source, shown, groupBy), [source, shown, groupBy]);
  const totals = useMemo(() => reportTotals(source, shown), [source, shown]);
  const cols = REPORT_COLUMNS[source].filter((x) => columns.includes(x.id));

  const queries = { invoices: [invoices], receipts: [payments, invoices], credit_notes: [creditNotes, agingToday], aging: [agingAt], customers: [exposures] }[source];
  const error = queries.find((q) => q.error)?.error as Error | undefined;
  const loading = queries.some((q) => q.isPending);

  const clients = useMemo(() => [...new Set(rows.map((r) => String(r.client)))].sort((a, b) => a.localeCompare(b)), [rows]);
  const currencies = useMemo(() => [...new Set(rows.map((r) => r.currency).filter(Boolean).map(String))].sort(), [rows]);

  /** Valeur affichée ; les montants restent des nombres à l'export Excel. */
  const display = (col: ReportColumn, r: ReportRow): string => {
    const v = r[col.id];
    if (v === null || v === undefined || v === "") return "—";
    switch (col.type) {
      case "amount": return fmt(Number(v));
      case "days": return Number(v) ? String(v) : "—";
      case "date": return formatDate(String(v));
      case "bucket": return labels[Number(v)] ?? "—";
      case "status": return tr(`receivables:common.status_${v}`);
      case "kind": return tr(`receivables:common.kind_${v}`);
      case "method": return known(`receivables:common.method_${v}`, String(v));
      default: return String(v);
    }
  };
  const groupName = (key: string) => {
    if (groupBy === "period") return key ? formatMonth(key) : "—";
    const col = REPORT_COLUMNS[source].find((x) => x.id === groupBy);
    return col ? display(col, { [groupBy]: key }) : key;
  };

  const pickSource = (s: ReportSource) => {
    setSource(s); setColumns(defaultColumns(s));
    setGroupBy(REPORT_GROUPINGS[s].includes("client") ? "client" : "none");
    setFilters((f) => ({ from: f.from, to: f.to }));
  };
  const exportReport = (format: Parameters<typeof exportTable>[0]) => {
    const line = (r: ReportRow) => Object.fromEntries(cols.map((x) => [x.id, x.type === "amount" ? r[x.id] : display(x, r) === "—" ? "" : display(x, r)]));
    const sum = (name: string, t: Record<string, number>) => Object.fromEntries(cols.map((x, i) => [x.id, x.type === "amount" ? t[x.id] : i === 0 ? name : ""]));
    const out = groups.flatMap((g) => [...g.rows.map(line), ...(groupBy === "none" ? [] : [sum(L("subtotal", { name: groupName(g.key) }), g.totals)])]);
    exportTable(format, [...out, sum(tr("receivables:common.total"), totals)], cols.map((x) => ({ key: x.id, header: `${L(`c_${x.id}`)}${x.type === "amount" ? ` (${currency})` : ""}` })),
      `rapport-clients-${source.replace("_", "-")}`, `${L("title")} : ${L(`src_${source}`)}`);
  };
  const save = async () => {
    const name = await appPrompt(L("template_name"));
    if (name) saveTemplate.mutate({ module: "ar", name, data_source: source, columns, filters: filters as Record<string, unknown>, group_by: groupBy });
  };
  const load = (t: ReportTemplate) => {
    const s = isReportSource(t.data_source) ? t.data_source : "invoices";
    const kept = (t.columns ?? []).filter((id) => REPORT_COLUMNS[s].some((x) => x.id === id));
    // Les modèles enregistrés avant V497 notaient « Tous » / « Toutes » : c'est l'absence de filtre.
    const f = Object.fromEntries(Object.entries(t.filters ?? {}).filter(([, v]) => typeof v === "string" && v !== "Tous" && v !== "Toutes"));
    setSource(s); setColumns(kept.length ? kept : defaultColumns(s)); setFilters({ from: "", to: "", ...f });
    const g = (t as { group_by?: string | null }).group_by ?? "client";
    setGroupBy(REPORT_GROUPINGS[s].includes(g) ? g : "none"); setTab("builder");
  };

  const agingRows = useMemo(() => agingByCustomer(agingToday.data ?? [], limits), [agingToday.data, limits]);
  const charts = [
    { id: "aging", title: L("chart_aging"), data: labels.map((name, i) => ({ name, amount: agingCustomerTotals(agingRows, limits).buckets[i] })) },
    { id: "top", title: L("chart_top"), data: agingRows.filter((r) => r.total > 0).slice(0, 5).map((r) => ({ name: r.customer_name, amount: r.total })) },
  ];
  const position = source === "aging" || source === "customers";

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("receivables:common.finance"), href: "/" }, { label: tr("receivables:common.module"), href: "/receivables" }, { label: L("crumb") }]} />
      <PageHeader title={L("title")} />
      <GuidanceBanner title={L("title")} description={L("banner")} />

      <Tabs value={tab} onValueChange={setTab} className="min-w-0 space-y-4">
        <TabsList aria-label={L("tabs")} className="flex max-w-full gap-1 overflow-x-auto border-b border-border">
          <TabsTrigger value="builder">{L("tab_builder")}</TabsTrigger>
          <TabsTrigger value="templates">{L("tab_templates")}</TabsTrigger>
        </TabsList>

        <TabsContent value="builder" className="space-y-4">
          <div className="card-elevated space-y-4 p-4">
            <div role="group" aria-label={L("source")} className="space-y-2">
              <p className="text-xs font-medium text-foreground">{L("source")}</p>
              <div className="flex flex-wrap gap-2">{SOURCES.map((s) => <Button key={s} type="button" variant="ghost" aria-pressed={source === s} className={chip(source === s)} onClick={() => pickSource(s)}>{L(`src_${s}`)}</Button>)}</div>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-foreground">{L("columns")}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">{REPORT_COLUMNS[source].map((x) => (
                <label key={x.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-xs sm:min-h-7">
                  <input type="checkbox" className="rounded border-input" checked={columns.includes(x.id)} onChange={() => setColumns((p) => p.includes(x.id) ? p.filter((c) => c !== x.id) : [...p, x.id])} />{L(`c_${x.id}`)}
                </label>))}</div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-foreground">{L("filters")}</legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {source === "invoices" && <label className="space-y-1 text-[11px]">{L("status")}
                  <select className={field} value={filters.status ?? ""} onChange={(e) => set({ status: e.target.value })}>
                    <option value="">{L("status_issued")}</option><option value="open">{L("status_unpaid")}</option>
                    {["partially_paid", "overdue", "paid", "draft", "cancelled"].map((s) => <option key={s} value={s}>{tr(`receivables:common.status_${s}`)}</option>)}
                  </select></label>}
                <label className="space-y-1 text-[11px]">{tr("receivables:common.client")}
                  <select className={field} value={filters.client ?? ""} onChange={(e) => set({ client: e.target.value })}><option value="">{L("all")}</option>{clients.map((n) => <option key={n}>{n}</option>)}</select></label>
                {source === "aging" && <label className="space-y-1 text-[11px]">{L("as_of")}<Input type="date" className={field} value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} /></label>}
                {!position && <>
                  <label className="space-y-1 text-[11px]">{L("from")}<Input type="date" className={field} value={filters.from ?? ""} onChange={(e) => set({ from: e.target.value })} /></label>
                  <label className="space-y-1 text-[11px]">{L("to")}<Input type="date" className={field} value={filters.to ?? ""} onChange={(e) => set({ to: e.target.value })} /></label>
                </>}
                <label className="space-y-1 text-[11px]">{L("min")}<Input type="number" className={field} value={filters.min ?? ""} onChange={(e) => set({ min: e.target.value })} /></label>
                <label className="space-y-1 text-[11px]">{L("max")}<Input type="number" className={field} value={filters.max ?? ""} onChange={(e) => set({ max: e.target.value })} /></label>
                {currencies.length > 0 && <label className="space-y-1 text-[11px]">{L("currency")}
                  <select className={field} value={filters.currency ?? ""} onChange={(e) => set({ currency: e.target.value })}><option value="">{L("all_f")}</option>{currencies.map((x) => <option key={x}>{x}</option>)}</select></label>}
                {(source === "invoices" || source === "aging") && <label className="space-y-1 text-[11px]">{L("bucket")}
                  <select className={field} value={filters.bucket ?? ""} onChange={(e) => set({ bucket: e.target.value })}><option value="">{L("all_f")}</option>{labels.map((x, i) => <option key={x} value={String(i)}>{x}</option>)}</select></label>}
              </div>
            </fieldset>
            {REPORT_GROUPINGS[source].length > 1 && <div role="group" aria-label={L("grouping")} className="space-y-2">
              <p className="text-xs font-medium text-foreground">{L("grouping")}</p>
              <div className="flex flex-wrap gap-2">{REPORT_GROUPINGS[source].map((g) => <Button key={g} type="button" variant="ghost" aria-pressed={groupBy === g} className={chip(groupBy === g)} onClick={() => setGroupBy(g)}>{L(`group_${g}`)}</Button>)}</div>
            </div>}
          </div>

          <div className="card-elevated min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
              <div>
                <h3 className="text-sm font-semibold">{L(`src_${source}`)}</h3>
                <p className="text-xs text-muted-foreground">{L("rows", { count: shown.length })} · {L("amounts_note", { currency })}{source === "customers" && ` ${L("position_note")}`}</p>
                {source === "aging" && <ARReconciliation asOf={asOf} />}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" className="h-11 gap-1 text-xs sm:h-7" onClick={save} disabled={saveTemplate.isPending}><Save className="h-3 w-3" />{L("save")}</Button>
                <ExportMenu size="sm" variant="outline" className="h-11 gap-1 text-xs sm:h-7" disabled={shown.length === 0 || cols.length === 0} onPick={exportReport}><Download className="h-3 w-3" />{L("export")}</ExportMenu>
              </div>
            </div>
            {cols.length === 0 ? <p className="p-6 text-center text-xs text-muted-foreground">{L("no_column")}</p> : (
              <div className="max-h-[36rem] overflow-auto">
                <Table aria-label={L("title")} className="w-full text-xs">
                  <thead><tr className="border-b border-border bg-muted/30">{cols.map((x) => <th key={x.id} className={cn("whitespace-nowrap px-3 py-2 font-medium text-muted-foreground", x.type === "amount" || x.type === "days" ? "text-right" : "text-left")}>{L(`c_${x.id}`)}</th>)}</tr></thead>
                  {groups.map((g) => (
                    <tbody key={g.key}>
                      {g.rows.map((r, i) => (
                        <tr key={i} className="border-b border-border/50 hover:bg-muted/20">{cols.map((x) => <td key={x.id} className={cn("px-3 py-2", (x.type === "amount" || x.type === "days") && "text-right tabular-nums")}>{display(x, r)}</td>)}</tr>
                      ))}
                      {groupBy !== "none" && <tr className="border-b border-border bg-muted/20 font-medium" data-testid="report-subtotal">{cols.map((x, i) => <td key={x.id} className={cn("px-3 py-2", x.type === "amount" && "text-right tabular-nums")}>{x.type === "amount" ? fmt(g.totals[x.id]) : i === 0 ? L("subtotal", { name: groupName(g.key) }) : ""}</td>)}</tr>}
                    </tbody>
                  ))}
                  {shown.length === 0 && <tbody><tr><td colSpan={cols.length} className="py-6 text-center text-muted-foreground">
                    {error ? <span role="alert">{tr("receivables:common.unavailable", { message: error.message })}</span> : loading ? tr("receivables:common.loading") : L("none")}
                  </td></tr></tbody>}
                  {shown.length > 0 && <tfoot><tr className="border-t-2 border-border font-semibold" data-testid="report-total">{cols.map((x, i) => <td key={x.id} className={cn("px-3 py-2", x.type === "amount" && "text-right tabular-nums")}>{x.type === "amount" ? fmt(totals[x.id]) : i === 0 ? tr("receivables:common.total") : ""}</td>)}</tr></tfoot>}
                </Table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {charts.map((g) => (
              <div key={g.id} className="card-elevated min-w-0 p-4">
                <h3 className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">{g.title} ({currency})</h3>
                <div className="h-52"><ResponsiveContainer width="100%" height="100%">
                  <BarChart data={g.data} layout={g.id === "top" ? "vertical" : "horizontal"}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    {/* Axes en enfants directs : recharts ignore ceux qu'un fragment regroupe (ni libellé, ni échelle). */}
                    {g.id === "top" ? <XAxis type="number" tickFormatter={compact} tick={{ fontSize: 10 }} /> : <XAxis dataKey="name" tick={{ fontSize: 10 }} />}
                    {g.id === "top" ? <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 10 }} /> : <YAxis tickFormatter={compact} tick={{ fontSize: 10 }} />}
                    <Tooltip formatter={(v: number) => [`${fmt(v)} ${currency}`, L("c_balance")]} />
                    <Bar dataKey="amount" fill="hsl(var(--primary))" />
                  </BarChart>
                </ResponsiveContainer></div>
              </div>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="templates">
          <div className="card-elevated min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
              <h3 className="text-sm font-semibold">{L("templates")}</h3>
              <Input aria-label={L("search")} placeholder={L("search")} value={search} onChange={(e) => setSearch(e.target.value)} className="h-11 w-56 text-xs sm:h-8" />
            </div>
            <div className="overflow-x-auto"><Table aria-label={L("templates")} className="w-full text-xs">
              <thead><tr className="border-b border-border bg-muted/30">{["t_name", "source", "t_columns", "t_created", "t_actions"].map((h) => <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{L(h)}</th>)}</tr></thead>
              <tbody>
                {templates.filter((t) => t.name.toLowerCase().includes(search.toLowerCase())).map((t) => (
                  <tr key={t.id} className="border-b border-border">
                    <td className="px-3 py-2 font-medium">{t.name}</td><td className="px-3 py-2">{isReportSource(t.data_source) ? L(`src_${t.data_source}`) : t.data_source}</td>
                    <td className="px-3 py-2 tabular-nums">{(t.columns ?? []).length}</td><td className="px-3 py-2">{formatDate(String((t as { created_at?: string }).created_at ?? "").slice(0, 10))}</td>
                    <td className="px-3 py-2"><div className="flex gap-1">
                      <Button variant="ghost" size="icon" className="h-11 w-11 sm:h-7 sm:w-7" aria-label={L("load", { name: t.name })} onClick={() => load(t)}><Eye className="h-3.5 w-3.5" /></Button>
                      <Button variant="ghost" size="icon" className="h-11 w-11 sm:h-7 sm:w-7" aria-label={L("remove", { name: t.name })} onClick={() => deleteTemplate.mutate(t.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </div></td>
                  </tr>
                ))}
                {templates.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted-foreground">{L("no_template")}</td></tr>}
              </tbody>
            </Table></div>
          </div>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
