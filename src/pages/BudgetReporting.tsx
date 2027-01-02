import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FileText, Loader2 } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportButtons } from "@/components/ExportButtons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  DEFAULT_BUDGET_SETTINGS, fetchBudgetAmounts, useBudgetControlSettings, useBudgetList, useBudgetMonthlyActual, useBudgetPriorYearMonthly, useBudgetStatus,
  budgetSituationClosed, useBudgetGlReconciliation, useBudgetOpenCommitments, useBudgetSectionParents, type BudgetStatusRow,
} from "@/hooks/use-budget-control";
import { fetchForecastAmounts, useBudgetForecasts } from "@/hooks/use-budget-forecasts";
import { ANNUAL_SPREAD_LABELS, bySection, compareAmounts, consumptionPct, monthlySeries, natureOf, rootLines, totals, type BudgetNature, type CompareLine, type SectionParents } from "@/lib/budget-forecast";
import { exportToPDF } from "@/lib/pdf-export";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";

/*
 * Budget → Rapports (V79) : budget / réalisé par ligne, par section analytique, mensuel, et comparaison de deux
 * budgets ou versions de prévision. Données de la base (budget de contrôle approuvé, écritures, versions) ; exports
 * Excel, CSV et PDF identiques à l'écran, droit budget.export.
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 0 });
// Libellés traduits à la lecture (langue courante).
const NATURE_LABEL: Record<BudgetNature, string> = lazyValue<Record<BudgetNature, string>>(() => ({ expense: tr("budget:shared.expenses"), revenue: tr("budget:shared.revenues") }));
const TAB_IDS = ["lines", "sections", "monthly", "compare", "reconciliation", "commitments"] as const;
const TABS: readonly (readonly [(typeof TAB_IDS)[number], string])[] = lazyValue<[(typeof TAB_IDS)[number], string][]>(() => [
  ["lines", tr("budget:reporting.tab_lines")], ["sections", tr("budget:reporting.tab_sections")], ["monthly", tr("budget:reporting.tab_monthly")],
  ["compare", tr("budget:reporting.tab_compare")], ["reconciliation", tr("budget:reporting.tab_reconciliation")], ["commitments", tr("budget:reporting.tab_commitments")]]);
const periodLabel = (p: string) => (p.length === 4 ? tr("budget:shared.year_period", { year: p }) : `${p.slice(5, 7)}/${p.slice(0, 4)}`);

type Col<T> = { key: keyof T & string; header: string; width?: number; num?: boolean };

function ReportActions<T extends Record<string, unknown>>({ canExport, title, filename, rows, columns }: { canExport: boolean; title: string; filename: string; rows: T[]; columns: Col<T>[] }) {
  if (!canExport) return null;
  return (
    <div className="flex gap-2 flex-wrap">
      <ExportButtons pdf={false} label={tr("budget:reporting.export")} filename={filename} sheetName={title.slice(0, 30)} rows={rows} columns={columns.map((c) => ({ key: c.key, header: c.header, width: c.width }))} />
      <Button size="sm" variant="outline" className="h-8 text-xs gap-1.5" disabled={rows.length === 0}
        onClick={() => void exportToPDF({ filename, title, orientation: "landscape", rows,
          columns: columns.map((c) => ({ key: c.key, header: c.header, format: c.num ? (r: T) => fmt(Number(r[c.key] ?? 0)) : undefined })) })}>
        <FileText className="w-3.5 h-3.5" />PDF</Button>
    </div>
  );
}

export default function BudgetReporting() {
  useTranslation("budget");
  const [params, setParams] = useSearchParams();
  const tab = TAB_IDS.find((t) => t === params.get("tab")) ?? "lines";
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const validYear = /^\d{4}$/.test(year);
  const status = useBudgetStatus(validYear ? year : "");
  const rows = useMemo(() => status.data ?? [], [status.data]);
  const natures = (["expense", "revenue"] as BudgetNature[]).filter((n) => rows.some((r) => natureOf(r) === n));
  const [natureChoice, setNature] = useState<BudgetNature>("expense");
  const nature = natures.includes(natureChoice) ? natureChoice : natures[0] ?? "expense";
  const canExport = (useMyAccess().data?.permissions ?? []).includes("budget.export");
  const parents = useBudgetSectionParents();
  const { data: budgets = [] } = useBudgetList();
  const closed = rows.length > 0 && budgetSituationClosed(budgets, year);
  const ownData = tab === "compare" || tab === "reconciliation" || tab === "commitments";
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("budget:shared.finance") }, { label: tr("budget:shared.module"), href: "/budget" }, { label: tr("budget:reporting.breadcrumb") }]} />
      <GuidanceBanner title={tr("budget:reporting.title")} description={tr("budget:reporting.guidance_desc")} />
      <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("budget:reporting.title")}</span>} />
        <div className="flex items-end gap-2 flex-wrap">
          {!ownData && natures.length > 1 && (
            <div className="flex gap-1 flex-wrap" role="group" aria-label={tr("budget:reporting.nature")}>
              {natures.map((n) => <Button type="button" variant="ghost" size="sm" key={n}  aria-pressed={nature === n} onClick={() => setNature(n)}
                className={cn("px-3 py-1.5 text-xs rounded-md border", nature === n ? "border-primary text-primary bg-primary/5 font-medium" : "border-border text-muted-foreground")}>{NATURE_LABEL[n]}</Button>)}
            </div>)}
          <div className="space-y-1"><Label className="text-xs" htmlFor="br-year">{tr("budget:shared.fiscal_year")}</Label>
            <Input id="br-year" className="h-8 w-24 text-xs max-w-full" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.trim())} /></div>
        </div>
      </div>
      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value as typeof tab })}>
        <TabsList aria-label={tr("budget:reporting.title")} className="mb-3">
        {TABS.map(([v, l]) => (
          <TabsTrigger key={v} value={v} className="gap-1.5">{l}</TabsTrigger>))}
      </TabsList>
        <TabsContent value={tab}>
      {status.error && <p className="text-xs text-destructive mb-3" role="alert">{(status.error as Error).message}</p>}
      {closed && !ownData && <p className="text-xs text-muted-foreground mb-3" role="status" data-testid="budget-closed-notice">{tr("budget:shared.closed_notice")}</p>}
      {tab === "compare" ? <CompareReport year={year} canExport={canExport} />
        : tab === "reconciliation" ? <ReconciliationReport year={validYear ? year : ""} canExport={canExport} />
        : tab === "commitments" ? <CommitmentsReport year={validYear ? year : ""} canExport={canExport} />
        : status.isPending && validYear ? <Loader2 className="w-4 h-4 animate-spin" />
        : rows.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="report-empty">{tr("budget:shared.no_control_budget", { year })}</p>
        : tab === "lines" ? <LinesReport rows={rows} nature={nature} year={year} canExport={canExport} parents={parents} />
        : tab === "sections" ? <SectionsReport rows={rows} nature={nature} year={year} canExport={canExport} />
        : <MonthlyReport rows={rows} nature={nature} year={year} canExport={canExport} parents={parents} />}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}

function LinesReport({ rows, nature, year, canExport, parents }: { rows: BudgetStatusRow[]; nature: BudgetNature; year: string; canExport: boolean; parents: SectionParents }) {
  useTranslation("budget");
  const rev = nature === "revenue";
  const shown = rows.filter((r) => natureOf(r) === nature);
  const roots = new Set(rootLines(shown, parents).map((r) => r.line_id));
  const t = totals(rows, nature, parents);
  const data = shown.map((r) => ({ compte: r.account_code, intitule: r.account_name, section: r.analytic_code ? `${r.analytic_code} ${r.analytic_name}` : tr("budget:shared.all_sections"), periode: periodLabel(r.period),
    budget: r.planned, preengage: r.precommitted, engage: r.committed, realise: r.actual, ecart: rev ? r.actual - r.planned : r.available, taux: consumptionPct(r) ?? "" }));
  const cols: Col<(typeof data)[number]>[] = [{ key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "intitule", header: tr("budget:shared.name"), width: 34 }, { key: "section", header: tr("budget:shared.section"), width: 20 },
    { key: "periode", header: tr("budget:shared.period"), width: 14 }, { key: "budget", header: rev ? tr("budget:reporting.target") : tr("budget:shared.budget"), width: 15, num: true },
    ...(rev ? [] : [{ key: "preengage", header: tr("budget:shared.precommitted"), width: 15, num: true } as Col<(typeof data)[number]>, { key: "engage", header: tr("budget:shared.committed"), width: 15, num: true } as Col<(typeof data)[number]>]),
    { key: "realise", header: tr("budget:shared.actual"), width: 15, num: true }, { key: "ecart", header: rev ? tr("budget:reporting.variance_actual_target") : tr("budget:shared.available"), width: 18, num: true },
    { key: "taux", header: rev ? tr("budget:reporting.achievement_pct") : tr("budget:reporting.consumption_pct"), width: 14 }];
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><ReportActions canExport={canExport} title={tr("budget:reporting.lines_title", { year, nature: NATURE_LABEL[nature] })} filename={`budget-realise-${year}-${nature}`} rows={data} columns={cols} /></div>
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("budget:reporting.lines_aria")} className="w-full text-xs min-w-[40rem]" data-testid="report-lines">
          <thead><tr className="bg-muted/30 text-muted-foreground">{cols.map((c) => <th key={c.key} className={cn("p-2", c.num || c.key === "taux" ? "text-right" : "text-left")}>{c.header}</th>)}</tr></thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={r.line_id} data-testid="report-line" className={cn("border-t border-border/50", !roots.has(r.line_id) && "text-muted-foreground")}>
                {cols.map((c) => <td key={c.key} className={cn("p-2", c.num || c.key === "taux" ? "text-right tabular-nums" : "", c.key === "ecart" && Number(data[i].ecart) < 0 && "text-destructive")}>
                  {c.num ? fmt(Number(data[i][c.key])) : c.key === "taux" ? (data[i].taux === "" ? "—" : tr("budget:shared.pct", { n: data[i].taux })) : String(data[i][c.key])}</td>)}
              </tr>))}
            <tr className="border-t border-border font-semibold bg-muted/20"><td className="p-2" colSpan={4}>{tr("budget:reporting.total_roots")}</td>
              <td className="p-2 text-right tabular-nums">{fmt(t.planned)}</td>
              {!rev && <><td className="p-2 text-right tabular-nums">{fmt(t.precommitted)}</td><td className="p-2 text-right tabular-nums">{fmt(t.committed)}</td></>}
              <td className="p-2 text-right tabular-nums">{fmt(t.actual)}</td><td className="p-2 text-right tabular-nums">{fmt(rev ? t.actual - t.planned : t.available)}</td><td /></tr>
          </tbody>
        </Table>
      </div>
      <p className="text-[11px] text-muted-foreground">{tr("budget:reporting.grey_hint")}</p>
    </div>
  );
}

function SectionsReport({ rows, nature, year, canExport }: { rows: BudgetStatusRow[]; nature: BudgetNature; year: string; canExport: boolean }) {
  useTranslation("budget");
  const rev = nature === "revenue";
  const data = bySection(rows, nature).map((s) => ({ section: s.section, budget: s.planned, preengage: s.precommitted, engage: s.committed, realise: s.actual,
    ecart: rev ? s.actual - s.planned : s.available, taux: s.planned > 0 ? Math.round(((s.precommitted + s.committed + s.actual) / s.planned) * 1000) / 10 : "" }));
  const cols: Col<(typeof data)[number]>[] = [{ key: "section", header: tr("budget:shared.section"), width: 28 }, { key: "budget", header: rev ? tr("budget:reporting.target") : tr("budget:shared.budget"), width: 15, num: true },
    { key: "preengage", header: tr("budget:shared.precommitted"), width: 15, num: true }, { key: "engage", header: tr("budget:shared.committed"), width: 15, num: true }, { key: "realise", header: tr("budget:shared.actual"), width: 15, num: true },
    { key: "ecart", header: rev ? tr("budget:reporting.variance") : tr("budget:shared.available"), width: 15, num: true }, { key: "taux", header: tr("budget:reporting.rate_pct"), width: 10 }];
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><ReportActions canExport={canExport} title={tr("budget:reporting.sections_title", { year, nature: NATURE_LABEL[nature] })} filename={`budget-sections-${year}-${nature}`} rows={data} columns={cols} /></div>
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("budget:reporting.sections_aria")} className="w-full text-xs min-w-[40rem]" data-testid="report-sections">
          <thead><tr className="bg-muted/30 text-muted-foreground">{cols.map((c) => <th key={c.key} className={cn("p-2", c.key === "section" ? "text-left" : "text-right")}>{c.header}</th>)}</tr></thead>
          <tbody>
            {data.length === 0 && <tr><td colSpan={cols.length} className="p-4 text-center text-muted-foreground">{tr("budget:reporting.sections_none")}</td></tr>}
            {data.map((d) => (
              <tr key={d.section} data-testid="report-section" className="border-t border-border/50">
                {cols.map((c) => <td key={c.key} className={cn("p-2", c.key !== "section" && "text-right tabular-nums", c.key === "ecart" && d.ecart < 0 && "text-destructive")}>
                  {c.num ? fmt(Number(d[c.key])) : c.key === "taux" ? (d.taux === "" ? "—" : tr("budget:shared.pct", { n: d.taux })) : String(d[c.key])}</td>)}
              </tr>))}
          </tbody>
        </Table>
      </div>
    </div>
  );
}

function MonthlyReport({ rows, nature, year, canExport, parents }: { rows: BudgetStatusRow[]; nature: BudgetNature; year: string; canExport: boolean; parents: SectionParents }) {
  useTranslation("budget");
  const { data: settings } = useBudgetControlSettings();
  const spread = settings?.annual_spread ?? DEFAULT_BUDGET_SETTINGS.annual_spread;
  const method = settings?.forecast_method ?? DEFAULT_BUDGET_SETTINGS.forecast_method;
  const monthly = useBudgetMonthlyActual(year);
  const prior = useBudgetPriorYearMonthly(year, spread === "prior_year");
  const today = useMemo(() => new Date(), []);
  const series = monthlySeries(rows, monthly.data ?? [], year, today, { nature, spread, prior: prior.data, method, parents });
  const data = series.map((p) => ({ mois: p.month, budget: p.planned, realise: p.actual ?? 0, ecart: p.actual == null ? 0 : (nature === "revenue" ? p.actual - p.planned : p.planned - p.actual),
    cumulBudget: p.cumulPlanned, cumulRealise: p.cumulActual ?? 0 }));
  const cols: Col<(typeof data)[number]>[] = [{ key: "mois", header: tr("budget:reporting.month"), width: 10 }, { key: "budget", header: tr("budget:reporting.month_budget"), width: 16, num: true },
    { key: "realise", header: tr("budget:shared.actual"), width: 16, num: true }, { key: "ecart", header: tr("budget:reporting.variance"), width: 16, num: true },
    { key: "cumulBudget", header: tr("budget:reporting.cumul_budget"), width: 16, num: true }, { key: "cumulRealise", header: tr("budget:reporting.cumul_actual"), width: 16, num: true }];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">{tr("budget:reporting.monthly_hint", { spread: ANNUAL_SPREAD_LABELS[spread].toLowerCase() })}</p>
        <ReportActions canExport={canExport} title={tr("budget:reporting.monthly_title", { year, nature: NATURE_LABEL[nature] })} filename={`budget-mensuel-${year}-${nature}`} rows={data} columns={cols} />
      </div>
      <div className="card-elevated p-3">
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={series}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
            <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => fmt(v)} width={80} />
            <Tooltip formatter={(v) => (v == null ? "—" : fmt(Number(v)))} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="planned" name={tr("budget:shared.budget")} fill="hsl(var(--chart-1))" radius={[3, 3, 0, 0]} />
            <Bar dataKey="actual" name={tr("budget:shared.actual")} fill="hsl(var(--chart-2))" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("budget:reporting.monthly_aria")} className="w-full text-xs min-w-[40rem]" data-testid="report-monthly">
          <thead><tr className="bg-muted/30 text-muted-foreground">{cols.map((c) => <th key={c.key} className={cn("p-2", c.num ? "text-right" : "text-left")}>{c.header}</th>)}</tr></thead>
          <tbody>{data.map((d, i) => (
            <tr key={d.mois} data-testid="report-month" className="border-t border-border/50">
              {cols.map((c) => <td key={c.key} className={cn("p-2", c.num && "text-right tabular-nums", c.key === "ecart" && d.ecart < 0 && "text-destructive")}>
                {c.num ? (series[i].actual == null && (c.key === "realise" || c.key === "ecart" || c.key === "cumulRealise") ? "—" : fmt(Number(d[c.key]))) : String(d[c.key])}</td>)}
            </tr>))}</tbody>
        </Table>
      </div>
    </div>
  );
}

function ReconciliationReport({ year, canExport }: { year: string; canExport: boolean }) {
  useTranslation("budget");
  const q = useBudgetGlReconciliation(year);
  const rows = q.data ?? [];
  const expenses = rows.filter((r) => r.nature === "expense");
  const sum = (list: typeof rows) => list.reduce((t, r) => t + r.gl_amount + r.pending_amount, 0);
  const total = sum(expenses), covered = sum(expenses.filter((r) => r.budget_code != null));
  const data = rows.map((r) => ({ compte: r.account_code, intitule: r.account_name, nature: NATURE_LABEL[r.nature], ligne: r.budget_code ?? tr("budget:reporting.rec_outside"),
    realise: r.gl_amount, attente: r.pending_amount }));
  const cols: Col<(typeof data)[number]>[] = [{ key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "intitule", header: tr("budget:shared.name"), width: 36 },
    { key: "nature", header: tr("budget:reporting.nature"), width: 12 }, { key: "ligne", header: tr("budget:reporting.rec_budget_line"), width: 16 },
    { key: "realise", header: tr("budget:reporting.rec_gl"), width: 18, num: true }, { key: "attente", header: tr("budget:reporting.rec_pending"), width: 18, num: true }];
  const cards: [string, number, string, boolean?][] = [[tr("budget:reporting.rec_card_total"), total, "budget-reconciliation-total"],
    [tr("budget:reporting.rec_card_covered"), covered, "budget-reconciliation-covered"],
    [tr("budget:reporting.rec_card_uncovered"), total - covered, "budget-reconciliation-uncovered", true]];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground max-w-3xl">{tr("budget:reporting.rec_hint")}</p>
        <ReportActions canExport={canExport} title={tr("budget:reporting.rec_title", { year })} filename={`concordance-grand-livre-${year}`} rows={data} columns={cols} />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {cards.map(([label, value, testId, warn]) => (
          <div key={label} className="card-elevated p-3" data-testid={testId}>
            <p className="text-[11px] text-muted-foreground">{label}</p>
            <p className={cn("text-lg font-semibold tabular-nums", warn && value > 0 && "text-warning")}>{fmt(value)}</p>
            <p className="text-[10px] text-muted-foreground">{tr("budget:reporting.rec_card_hint")}</p>
          </div>))}
      </div>
      {q.error && <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>}
      {q.isPending && year ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className="card-elevated overflow-x-auto">
          <Table aria-label={tr("budget:reporting.rec_aria")} className="w-full text-xs min-w-[40rem]" data-testid="budget-reconciliation">
            <thead><tr className="bg-muted/30 text-muted-foreground">{cols.map((c) => <th key={c.key} className={cn("p-2", c.num ? "text-right" : "text-left")}>{c.header}</th>)}</tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={cols.length} className="p-4 text-center text-muted-foreground">{tr("budget:reporting.rec_none", { year })}</td></tr>}
              {rows.map((r, i) => (
                <tr key={r.account_code} data-testid="budget-reconciliation-row" className="border-t border-border/50">
                  <td className="p-2 font-mono">{r.account_code}</td><td className="p-2">{r.account_name}</td><td className="p-2">{data[i].nature}</td>
                  <td className={cn("p-2", r.budget_code == null ? "text-warning" : "font-mono")}>{data[i].ligne}</td>
                  <td className="p-2 text-right tabular-nums">{fmt(r.gl_amount)}</td><td className="p-2 text-right tabular-nums">{fmt(r.pending_amount)}</td>
                </tr>))}
            </tbody>
          </Table>
        </div>)}
    </div>
  );
}

function CommitmentsReport({ year, canExport }: { year: string; canExport: boolean }) {
  useTranslation("budget");
  const q = useBudgetOpenCommitments(year);
  const rows = q.data ?? [];
  const data = rows.map((r) => ({ numero: r.po_number, fournisseur: r.supplier_name ?? "", date: formatDate(r.order_date), total: r.total, facture: r.invoiced,
    recu: r.received_not_invoiced, reste: r.remaining }));
  const cols: Col<(typeof data)[number]>[] = [{ key: "numero", header: tr("budget:reporting.com_number"), width: 16 }, { key: "fournisseur", header: tr("budget:reporting.com_supplier"), width: 32 },
    { key: "date", header: tr("budget:shared.date"), width: 12 }, { key: "total", header: tr("budget:shared.total"), width: 16, num: true },
    { key: "facture", header: tr("budget:reporting.com_invoiced"), width: 16, num: true }, { key: "recu", header: tr("budget:reporting.com_grni"), width: 18, num: true },
    { key: "reste", header: tr("budget:reporting.com_remaining"), width: 16, num: true }];
  const sum = (k: "total" | "invoiced" | "received_not_invoiced" | "remaining") => rows.reduce((t, r) => t + r[k], 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground max-w-3xl">{tr("budget:reporting.com_hint")}</p>
        <ReportActions canExport={canExport} title={tr("budget:reporting.com_title", { year })} filename={`engagements-a-reporter-${year}`} rows={data} columns={cols} />
      </div>
      {q.error && <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>}
      {q.isPending && year ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className="card-elevated overflow-x-auto">
          <Table aria-label={tr("budget:reporting.com_aria")} className="w-full text-xs min-w-[40rem]" data-testid="budget-open-commitments">
            <thead><tr className="bg-muted/30 text-muted-foreground">{cols.map((c) => <th key={c.key} className={cn("p-2", c.num ? "text-right" : "text-left")}>{c.header}</th>)}</tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={cols.length} className="p-4 text-center text-muted-foreground">{tr("budget:reporting.com_none", { year })}</td></tr>}
              {rows.map((r) => (
                <tr key={r.po_id} data-testid="budget-open-commitment" className="border-t border-border/50">
                  <td className="p-2 font-mono">{r.po_number}</td><td className="p-2">{r.supplier_name ?? "—"}</td><td className="p-2 whitespace-nowrap">{formatDate(r.order_date)}</td>
                  <td className="p-2 text-right tabular-nums">{fmt(r.total)}</td><td className="p-2 text-right tabular-nums">{fmt(r.invoiced)}</td>
                  <td className="p-2 text-right tabular-nums">{fmt(r.received_not_invoiced)}</td><td className="p-2 text-right tabular-nums font-medium">{fmt(r.remaining)}</td>
                </tr>))}
            </tbody>
            {rows.length > 0 && <tfoot><tr className="border-t border-border font-semibold bg-muted/20" data-testid="budget-open-commitments-total">
              <td className="p-2" colSpan={3}>{tr("budget:reporting.com_total", { n: rows.length })}</td>
              <td className="p-2 text-right tabular-nums">{fmt(sum("total"))}</td><td className="p-2 text-right tabular-nums">{fmt(sum("invoiced"))}</td>
              <td className="p-2 text-right tabular-nums">{fmt(sum("received_not_invoiced"))}</td><td className="p-2 text-right tabular-nums">{fmt(sum("remaining"))}</td></tr></tfoot>}
          </Table>
        </div>)}
    </div>
  );
}

type Source = { value: string; label: string };

function CompareReport({ year, canExport }: { year: string; canExport: boolean }) {
  useTranslation("budget");
  const { data: budgets = [] } = useBudgetList();
  const { data: versions = [] } = useBudgetForecasts(year);
  const sources: Source[] = [...budgets.map((b) => ({ value: `b:${b.id}`, label: tr("budget:reporting.source_budget", { name: b.name, year: b.fiscal_year }) })),
    ...versions.map((v) => ({ value: `f:${v.id}`, label: tr("budget:reporting.source_forecast", { name: v.name, year: v.fiscal_year, status: v.status === "published" ? tr("budget:shared.published_f") : tr("budget:shared.draft_lower") }) }))];
  const [a, setA] = useState(""), [b, setB] = useState("");
  const load = (s: string) => (s.startsWith("b:") ? fetchBudgetAmounts(s.slice(2)) : fetchForecastAmounts(s.slice(2)));
  const q = useQuery({ queryKey: ["budget-compare", a, b], enabled: !!a && !!b, queryFn: async () => compareAmounts(await load(a), await load(b)) });
  const lines: CompareLine[] = q.data ?? [];
  const label = (s: string) => sources.find((x) => x.value === s)?.label ?? "";
  const data = lines.map((l) => ({ compte: l.account, section: l.section || tr("budget:shared.all_sections"), a: l.a, b: l.b, ecart: l.diff, pct: l.pct ?? "" }));
  const cols: Col<(typeof data)[number]>[] = [{ key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "section", header: tr("budget:shared.section"), width: 18 },
    { key: "a", header: tr("budget:reporting.source_a"), width: 16, num: true }, { key: "b", header: tr("budget:reporting.source_b"), width: 16, num: true }, { key: "ecart", header: tr("budget:reporting.variance_b_a"), width: 16, num: true },
    { key: "pct", header: tr("budget:reporting.variance_pct"), width: 10 }];
  const sel = (id: string, v: string, set: (s: string) => void, l: string) => (
    <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor={id}>{l}</Label>
      <select id={id} className="h-8 w-80 max-w-full rounded-md border border-input bg-background px-2 text-xs" value={v} onChange={(e) => set(e.target.value)}>
        <option value="">{tr("budget:shared.choose")}</option>{sources.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select></div>);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {sel("cmp-a", a, setA, tr("budget:reporting.source_a_ref"))}{sel("cmp-b", b, setB, tr("budget:reporting.source_b_cmp"))}
        <ReportActions canExport={canExport} title={tr("budget:reporting.compare_title", { a: label(a), b: label(b) })} filename={`comparaison-budgets-${year}`} rows={data} columns={cols} />
      </div>
      <p className="text-[11px] text-muted-foreground">{tr("budget:reporting.compare_hint", { year })}</p>
      {q.error && <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>}
      {!a || !b ? <p className="text-xs text-muted-foreground">{tr("budget:reporting.choose_two")}</p> : q.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className="card-elevated overflow-x-auto">
          <Table aria-label={tr("budget:reporting.compare_aria")} className="w-full text-xs min-w-[40rem]" data-testid="report-compare">
            <thead><tr className="bg-muted/30 text-muted-foreground">{cols.map((c) => <th key={c.key} className={cn("p-2", c.num || c.key === "pct" ? "text-right" : "text-left")}>{c.header}</th>)}</tr></thead>
            <tbody>
              {data.length === 0 && <tr><td colSpan={cols.length} className="p-4 text-center text-muted-foreground">{tr("budget:shared.no_line")}</td></tr>}
              {data.map((d) => (
                <tr key={`${d.compte}|${d.section}`} data-testid="report-compare-line" className="border-t border-border/50">
                  {cols.map((c) => <td key={c.key} className={cn("p-2", (c.num || c.key === "pct") && "text-right tabular-nums")}>
                    {c.num ? fmt(Number(d[c.key])) : c.key === "pct" ? (d.pct === "" ? "—" : tr("budget:shared.pct", { n: d.pct })) : String(d[c.key])}</td>)}
                </tr>))}
            </tbody>
          </Table>
        </div>)}
    </div>
  );
}
