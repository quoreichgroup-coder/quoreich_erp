import { Table } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportButtons } from "@/components/ExportButtons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_BUDGET_SETTINGS, budgetSituationClosed, useBudgetControlSettings, useBudgetList, useBudgetMonthlyActual, useBudgetPriorYearMonthly, useBudgetSectionParents, useBudgetStatus } from "@/hooks/use-budget-control";
import { ANNUAL_SPREAD_LABELS, FORECAST_METHOD_LABELS, elapsedMonths, forecastRows, monthlySeries, natureOf, totals, type BudgetNature, type ForecastRow } from "@/lib/budget-forecast";
import { cn } from "@/lib/utils";
import { useMyAccess } from "@/hooks/use-my-access";
import { BudgetForecastVersions } from "@/components/BudgetForecastVersions";

/*
 * Budget et prévisions — tableau de bord (V77, V79). Budget de contrôle approuvé de l'exercice, consommation
 * (pré-engagé, engagé, réalisé) et atterrissage de fin d'exercice selon la méthode des paramètres ; charges
 * (plafond) et produits (objectif) séparés. Aucune donnée de démonstration.
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 0 });
// Libellés traduits à la lecture (langue courante).
const STATUS: Record<BudgetNature, Record<ForecastRow["status"], [string, string]>> = lazyValue<Record<BudgetNature, Record<ForecastRow["status"], [string, string]>>>(() => ({
  expense: { over: [tr("budget:forecast.exp_over"), "text-destructive"], risk: [tr("budget:forecast.exp_risk"), "text-warning"], ok: [tr("budget:forecast.exp_ok"), "text-success"] },
  revenue: { over: [tr("budget:forecast.rev_over"), "text-destructive"], risk: [tr("budget:forecast.rev_risk"), "text-warning"], ok: [tr("budget:forecast.rev_ok"), "text-success"] },
}));
const NATURE_LABEL: Record<BudgetNature, string> = lazyValue<Record<BudgetNature, string>>(() => ({ expense: tr("budget:shared.expenses"), revenue: tr("budget:shared.revenues") }));

function Kpi({ id, label, value, hint, tone }: { id: string; label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="card-elevated p-3" data-testid={`budget-kpi-${id}`}>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={cn("text-lg font-semibold tabular-nums", tone)}>{value}</p>
      {hint && <p className="text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export default function BudgetForecast() {
  useTranslation("budget");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const validYear = /^\d{4}$/.test(year);
  const status = useBudgetStatus(validYear ? year : "");
  const monthly = useBudgetMonthlyActual(validYear ? year : "");
  const { data: settings } = useBudgetControlSettings();
  const today = useMemo(() => new Date(), []);
  const rows = useMemo(() => status.data ?? [], [status.data]);
  const threshold = settings?.alert_threshold_pct ?? DEFAULT_BUDGET_SETTINGS.alert_threshold_pct;
  const method = settings?.forecast_method ?? DEFAULT_BUDGET_SETTINGS.forecast_method;
  const spread = settings?.annual_spread ?? DEFAULT_BUDGET_SETTINGS.annual_spread;
  const prior = useBudgetPriorYearMonthly(validYear ? year : "", spread === "prior_year");
  const natures = (["expense", "revenue"] as BudgetNature[]).filter((n) => rows.some((r) => natureOf(r) === n));
  const [natureChoice, setNature] = useState<BudgetNature>("expense");
  const nature = natures.includes(natureChoice) ? natureChoice : natures[0] ?? "expense";
  const parents = useBudgetSectionParents();
  const { data: budgets = [] } = useBudgetList();
  const closed = rows.length > 0 && budgetSituationClosed(budgets, year);
  const allForecast = useMemo(() => forecastRows(rows, year, today, threshold, method, parents), [rows, year, today, threshold, method, parents]);
  const forecast = allForecast.filter((f) => f.nature === nature);
  const series = useMemo(() => monthlySeries(rows, monthly.data ?? [], year, today, { nature, spread, prior: prior.data, method, parents }),
    [rows, monthly.data, year, today, nature, spread, prior.data, method, parents]);
  const t = totals(rows, nature, parents);
  const landing = forecast.reduce((s, f) => s + f.landing, 0);
  const rev = nature === "revenue";
  const m = elapsedMonths(year, today);
  const permissions = useMyAccess().data?.permissions ?? [];
  const canExport = permissions.includes("budget.export");
  const canForecast = permissions.includes("budget.forecast");

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("budget:shared.finance") }, { label: tr("budget:shared.module"), href: "/budget" }, { label: tr("budget:forecast.breadcrumb") }]} />
      <GuidanceBanner title={tr("budget:shared.module")}
        description={tr("budget:forecast.guidance_desc", { method: FORECAST_METHOD_LABELS[method], spread: ANNUAL_SPREAD_LABELS[spread].toLowerCase() })} />
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("budget:shared.module")} {validYear ? year : ""}</span>} />
        <div className="flex items-end gap-2 flex-wrap">
          <div className="space-y-1"><Label className="text-xs" htmlFor="bf-year">{tr("budget:shared.fiscal_year")}</Label>
            <Input id="bf-year" className="h-8 w-24 text-xs max-w-full" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.trim())} /></div>
          {canExport && <ExportButtons label={tr("budget:forecast.export")} filename={`previsions-budgetaires-${year}`} sheetName={tr("budget:forecast.sheet")}
            rows={allForecast.map((f) => ({ nature: NATURE_LABEL[f.nature], compte: f.account_code, intitule: f.account_name, section: f.section ?? tr("budget:shared.all_sections"), budget: f.planned, realise: f.actual, engage: f.committed,
              preengage: f.precommitted, connu: f.known, rythme: f.runRate ?? "", atterrissage: f.landing, ecart: f.variance, etat: STATUS[f.nature][f.status][0] }))}
            columns={[{ key: "nature", header: tr("budget:reporting.nature"), width: 10 }, { key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "intitule", header: tr("budget:shared.name"), width: 34 }, { key: "section", header: tr("budget:shared.section"), width: 22 },
              { key: "budget", header: tr("budget:shared.budget"), width: 15 }, { key: "realise", header: tr("budget:shared.actual"), width: 15 }, { key: "engage", header: tr("budget:shared.committed"), width: 15 },
              { key: "preengage", header: tr("budget:shared.precommitted"), width: 15 }, { key: "connu", header: tr("budget:forecast.known"), width: 17 }, { key: "rythme", header: tr("budget:forecast.run_rate"), width: 15 },
              { key: "atterrissage", header: tr("budget:forecast.landing"), width: 15 }, { key: "ecart", header: tr("budget:reporting.variance"), width: 15 }, { key: "etat", header: tr("budget:shared.state"), width: 18 }]} />}
        </div>
      </div>

      {status.error && <p className="text-xs text-destructive mb-3" role="alert">{(status.error as Error).message}</p>}
      {closed && <p className="text-xs text-muted-foreground mb-3" role="status" data-testid="budget-closed-notice">{tr("budget:shared.closed_notice")}</p>}
      {status.isPending && validYear ? <Loader2 className="w-4 h-4 animate-spin" /> : rows.length === 0 ? (
        <Card className="border-border"><CardContent className="p-6 text-sm text-muted-foreground" data-testid="budget-forecast-empty">
          <Trans i18nKey="budget:forecast.empty" values={{ year }} components={{ a: <Link className="text-primary underline" to="/budget/transactions" /> }} />
        </CardContent></Card>
      ) : (
        <>
          {natures.length > 1 && (
            <div className="flex gap-1 mb-3 flex-wrap" role="group" aria-label={tr("budget:reporting.nature")}>
              {natures.map((n) => (
                <Button type="button" variant="ghost" size="sm" key={n}  aria-pressed={nature === n} onClick={() => setNature(n)}
                  className={cn("px-3 py-1.5 text-xs rounded-md border", nature === n ? "border-primary text-primary bg-primary/5 font-medium" : "border-border text-muted-foreground")}>{NATURE_LABEL[n]}</Button>))}
            </div>)}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
            <Kpi id="planned" label={rev ? tr("budget:forecast.kpi_target") : tr("budget:forecast.kpi_budget")} value={fmt(t.planned)} hint={tr("budget:forecast.kpi_roots_hint")} />
            <Kpi id="consumed" label={rev ? tr("budget:shared.actual") : tr("budget:tx.consumed")} value={fmt(t.precommitted + t.committed + t.actual)}
              hint={rev ? tr("budget:forecast.kpi_rev_hint") : tr("budget:forecast.kpi_consumed_hint", { precommitted: fmt(t.precommitted), committed: fmt(t.committed), actual: fmt(t.actual) })} />
            <Kpi id="available" label={rev ? tr("budget:forecast.kpi_remaining") : tr("budget:shared.available")} value={fmt(t.available)} tone={!rev && t.available < 0 ? "text-destructive" : undefined} />
            <Kpi id="landing" label={tr("budget:forecast.kpi_landing")} value={fmt(landing)} hint={m === 0 ? tr("budget:forecast.not_started") : tr("budget:forecast.elapsed", { n: m })} />
            <Kpi id="variance" label={tr("budget:forecast.kpi_variance")} value={fmt(t.planned - landing)}
              tone={(rev ? landing - t.planned : t.planned - landing) < 0 ? "text-destructive" : "text-success"} hint={rev ? tr("budget:forecast.target_minus_landing") : tr("budget:forecast.budget_minus_landing")} />
          </div>

          <Card className="border-border mb-4">
            <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("budget:forecast.chart_title", { nature: NATURE_LABEL[nature].toLowerCase() })}</CardTitle></CardHeader>
            <CardContent className="p-4 pt-0" data-testid="budget-forecast-chart">
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => fmt(v)} width={80} />
                  <Tooltip formatter={(v) => (v == null ? "—" : fmt(Number(v)))} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="cumulPlanned" name={tr("budget:reporting.cumul_budget")} stroke="hsl(var(--chart-1))" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="cumulActual" name={tr("budget:reporting.cumul_actual")} stroke="hsl(var(--chart-2))" strokeWidth={2} connectNulls={false} />
                  <Line type="monotone" dataKey="cumulForecast" name={tr("budget:forecast.cumul_forecast")} stroke="hsl(var(--chart-3))" strokeDasharray="5 4" dot={false} />
                </LineChart>
              </ResponsiveContainer>
              <p className="text-[10px] text-muted-foreground">{tr("budget:forecast.chart_hint", { spread: ANNUAL_SPREAD_LABELS[spread].toLowerCase() })}</p>
            </CardContent>
          </Card>

          <Card className="border-border">
            <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("budget:forecast.table_title")}</CardTitle></CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table aria-label={tr("budget:forecast.table_aria")} className="w-full text-xs min-w-[56rem]" data-testid="budget-forecast">
                <thead><tr className="bg-muted/30 text-muted-foreground">
                  <th className="text-left p-2">{tr("budget:shared.account")}</th><th className="text-left">{tr("budget:shared.section")}</th><th className="text-right">{tr("budget:shared.budget")}</th><th className="text-right">{tr("budget:shared.actual")}</th>
                  <th className="text-right">{tr("budget:shared.committed")}</th><th className="text-right">{tr("budget:shared.precommitted")}</th><th className="text-right">{tr("budget:forecast.known")}</th><th className="text-right">{tr("budget:forecast.run_rate")}</th>
                  <th className="text-right">{tr("budget:forecast.landing")}</th><th className="text-right">{tr("budget:reporting.variance")}</th><th className="text-left pl-3 pr-2">{tr("budget:shared.state")}</th></tr></thead>
                <tbody>
                  {forecast.map((f) => (
                    <tr key={f.key} data-testid="forecast-row" className="border-t border-border/50">
                      <td className="p-2"><span className="font-mono">{f.account_code}</span> {f.account_name}</td><td>{f.section ?? tr("budget:shared.all_sections")}</td>
                      <td className="text-right tabular-nums">{fmt(f.planned)}</td><td className="text-right tabular-nums">{fmt(f.actual)}</td>
                      <td className="text-right tabular-nums">{fmt(f.committed)}</td><td className="text-right tabular-nums">{fmt(f.precommitted)}</td>
                      <td className="text-right tabular-nums">{fmt(f.known)}</td><td className="text-right tabular-nums">{f.runRate == null ? "—" : fmt(f.runRate)}</td>
                      <td className="text-right tabular-nums font-medium">{fmt(f.landing)}</td>
                      <td className={cn("text-right tabular-nums", (f.nature === "revenue" ? -f.variance : f.variance) < 0 && "text-destructive")}>{fmt(f.variance)}</td>
                      <td className={cn("pl-3 pr-2 whitespace-nowrap", STATUS[f.nature][f.status][1])}>{STATUS[f.nature][f.status][0]}</td>
                    </tr>))}
                </tbody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
      {validYear && <BudgetForecastVersions year={year} status={rows} forecast={allForecast} canForecast={canForecast} canExport={canExport}
        ready={!status.isFetching && !monthly.isFetching && status.isSuccess} />}
    </PageShell>
  );
}
