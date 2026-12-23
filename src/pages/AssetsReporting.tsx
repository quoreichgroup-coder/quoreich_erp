import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Download, FileText, Lock } from "lucide-react";
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, PieChart, Pie, Cell } from "recharts";
import { useAssets } from "@/hooks/use-asset-data";
import { useAssetDisposals, useMyFixedAssetRoles } from "@/hooks/use-fixed-assets-data";
import { useAssetReporting } from "@/hooks/use-asset-accounting";
import type { AssetReportRow } from "@/hooks/use-asset-read";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { AssetReadError } from "@/components/AssetReadError";
import { AssetAmountsProtected } from "@/components/AssetAmountsProtected";
import { actionTooltip, canDo, maskAmount } from "@/lib/fixed-assets-roles";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import { usePersistentState } from "@/hooks/use-persistent-state";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@/lib/locale-format";

const COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];
const MASKED = "•••••";
const reportFields = [
  { key: "month", label: "reporting.col_month" },
  { key: "linear", label: "reporting.col_linear" },
  { key: "declining", label: "reporting.col_declining" },
  { key: "total", label: "reporting.col_total" },
  { key: "gross_value", label: "reporting.col_gross" },
  { key: "accumulated", label: "reporting.col_accumulated" },
  { key: "net_book_value", label: "reporting.col_nbv" },
] as const;

export default function AssetsReporting() {
  const { t } = useTranslation("assets");
  const perms = useMyFixedAssetRoles();
  const canViewAmounts = canDo(perms, "view_sensitive");
  const currency = useTenantCurrency();
  const assetQuery = useAssets();
  const { data: assets = [] } = assetQuery;

  const today = new Date();
  const defaultFrom = new Date(today.getFullYear(), today.getMonth() - 5, 1).toISOString().slice(0, 10);
  const defaultTo = today.toISOString().slice(0, 10);
  const [from, setFrom] = usePersistentState<string>("fa-rep:from", defaultFrom);
  const [to, setTo] = usePersistentState<string>("fa-rep:to", defaultTo);
  const validPeriod = Boolean(from && to && from <= to);
  const reportQuery = useAssetReporting(from, to, validPeriod && canViewAmounts);
  const { data: monthly = [] } = reportQuery;
  const canExport = canViewAmounts && validPeriod && !reportQuery.isError && !reportQuery.isLoading && monthly.length > 0 && canDo(perms, "export");
  const reportColumns = reportFields.map(({ key, label }) => ({ key, header: key === "month" ? t(label) : t("reporting.col_with_currency", { header: t(label), currency }) }));
  const currentAssets = useMemo(() => assets.filter(asset => asset.status !== "disposed"), [assets]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    currentAssets.forEach((a) => {
      const k = a.category?.name || t("reporting.uncategorized");
      map.set(k, (map.get(k) || 0) + Number(a.acquisition_cost));
    });
    return [...map.entries()].map(([name, value], i) => ({ name, value, color: COLORS[i % COLORS.length] }));
  }, [currentAssets, t]);

  // Tableau des mouvements de la période par catégorie : ouverture, entrées, sorties, clôture (valeurs brutes du registre).
  const { data: disposals = [] } = useAssetDisposals();
  const movements = useMemo(() => {
    if (!validPeriod) return [];
    const exitDate = new Map(disposals.map((d) => [d.asset_id, d.disposal_date]));
    const map = new Map<string, { opening: number; entries: number; exits: number }>();
    assets.forEach((a) => {
      const cost = Number(a.acquisition_cost ?? 0);
      const k = a.category?.name || t("reporting.uncategorized");
      const cur = map.get(k) || { opening: 0, entries: 0, exits: 0 };
      const leftOn = exitDate.get(a.id);
      if (a.acquisition_date < from && !(leftOn && leftOn < from)) cur.opening += cost;
      if (a.acquisition_date >= from && a.acquisition_date <= to) cur.entries += cost;
      if (leftOn && leftOn >= from && leftOn <= to && a.acquisition_date <= to) cur.exits += cost;
      map.set(k, cur);
    });
    return [...map.entries()].map(([category, v]) => ({ category, ...v, closing: v.opening + v.entries - v.exits })).sort((a, b) => a.category.localeCompare(b.category));
  }, [assets, disposals, from, to, validPeriod, t]);

  const locationBreakdown = useMemo(() => {
    const map = new Map<string, { cost: number; nbv: number; count: number }>();
    currentAssets.forEach((a) => {
      const k = a.location || t("reporting.unassigned");
      const cur = map.get(k) || { cost: 0, nbv: 0, count: 0 };
      cur.cost += Number(a.acquisition_cost);
      cur.nbv += Number(a.net_book_value);
      cur.count += 1;
      map.set(k, cur);
    });
    return [...map.entries()].map(([dept, v]) => ({ dept, ...v }));
  }, [currentAssets, t]);

  const handleExport = () => {
    if (!canExport) return;
    exportToCSV(monthly, reportColumns, `assets-depreciation-${from}_${to}`);
  };

  const handleExportPDF = () => {
    if (!canExport) return;
    exportToPDF<AssetReportRow>({
      filename: `assets-depreciation-${from}_${to}.pdf`,
      title: t("reporting.pdf_title"),
      subtitle: t("reporting.pdf_subtitle", { from, to }),
      columns: reportColumns.map(column => ({ ...column, format: row => {
        const value = row[column.key];
        if (column.key === "month") return row.month;
        return value === null ? "—" : formatNumber(Number(value), { maximumFractionDigits: 2 });
      } })),
      rows: monthly,
    });
  };

  const csvTooltip = actionTooltip(perms, "export", t("reporting.csv_tooltip"));
  const pdfTooltip = actionTooltip(perms, "export", t("reporting.pdf_tooltip"));

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("reporting.bc_finance") }, { label: t("reporting.bc_assets"), href: "/assets" }, { label: t("reporting.bc_reports") }]} />
      <GuidanceBanner title={t("reporting.banner_title")} description={t("reporting.banner_description")} />

      <PageHeader title={t("reporting.title")} actions={<div className="flex flex-wrap items-center gap-2">
          <Input aria-label={t("reporting.period_from")} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-[140px] text-xs" />
          <Input aria-label={t("reporting.period_to")} type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-[140px] text-xs" />
          <Button size="sm" variant="outline" className="gap-1.5"
            disabled={!canExport}
            onClick={handleExport}
            aria-label={csvTooltip} title={csvTooltip}>
            {canDo(perms, "export") ? <Download className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {t("reporting.export_csv")}
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5"
            disabled={!canExport}
            onClick={handleExportPDF}
            aria-label={pdfTooltip} title={pdfTooltip}>
            {canDo(perms, "export") ? <FileText className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {t("reporting.export_pdf")}
          </Button>
        </div>} />

      {!canViewAmounts ? <AssetAmountsProtected /> : !validPeriod ? <p role="alert" className="mb-4 text-sm text-destructive">{t("reporting.invalid_period")}</p> : reportQuery.isError ? (
        <AssetReadError title={t("reporting.history_unavailable")} query={reportQuery} />
      ) : reportQuery.isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
          <Skeleton className="h-[320px]" /><Skeleton className="h-[320px]" />
        </div>
      ) : monthly.length === 0 ? (
        <Card className="border-border mb-4"><CardContent className="p-8 text-center text-sm text-muted-foreground">
          {t("reporting.no_depreciation", { from, to })}
        </CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("reporting.monthly_title", { currency })}</CardTitle></CardHeader>
            <CardContent className="p-4 pt-0">
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={monthly}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="linear" name={t("reporting.col_linear")} fill="hsl(var(--chart-1))" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="declining" name={t("reporting.col_declining")} fill="hsl(var(--chart-2))" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card className="border-border">
            <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("reporting.nbv_title", { currency })}</CardTitle></CardHeader>
            <CardContent className="p-4 pt-0">
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={monthly}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="net_book_value" name={t("reporting.series_nbv")} stroke="hsl(var(--chart-1))" strokeWidth={2} dot={{ r: 3 }} />
                  <Line type="monotone" dataKey="accumulated" name={t("reporting.series_accumulated")} stroke="hsl(var(--chart-2))" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
              {monthly.some(month => month.net_book_value === null || month.accumulated === null) && (
                <p className="mt-2 text-xs text-muted-foreground">{t("reporting.history_gap")}</p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {assetQuery.isError ? <AssetReadError title={t("reporting.register_unavailable")} query={assetQuery} /> : assetQuery.isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4"><Skeleton className="h-72" /><Skeleton className="h-72 lg:col-span-2" /></div>
      ) : <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("reporting.by_category")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0">
            {categoryBreakdown.length === 0 ? (
              <div className="text-xs text-muted-foreground py-8 text-center">{t("reporting.no_assets")}</div>
            ) : (
              <>
                {canViewAmounts ? <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie data={categoryBreakdown} cx="50%" cy="50%" innerRadius={45} outerRadius={75} dataKey="value" paddingAngle={3}>
                      {categoryBreakdown.map((e, i) => <Cell key={i} fill={e.color} />)}
                    </Pie>
                    <Tooltip formatter={(v: number) => `${maskAmount(perms, v)} ${currency}`} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                  </PieChart>
                </ResponsiveContainer> : <AssetAmountsProtected />}
                <div className="space-y-2 mt-2">
                  {categoryBreakdown.map((c) => (
                    <div key={c.name} className="flex flex-wrap items-center justify-between text-xs">
                      <div className="flex items-center gap-2"><div className="w-2.5 h-2.5 rounded-full" style={{ background: c.color }} /><span className="text-muted-foreground">{c.name}</span></div>
                      <span className="font-mono font-medium">{maskAmount(perms, c.value)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="border-border col-span-1 lg:col-span-2" data-testid="asset-movements-by-category">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("reporting.movements_title")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-2">
            {movements.length === 0 ? <div className="text-xs text-muted-foreground py-8 text-center">{t("reporting.no_movements")}</div> : (
              <Table aria-label={t("reporting.movements_table")}>
                <TableHeader><TableRow className="bg-muted/30">
                  <TableHead className="text-[11px] font-semibold">{t("reporting.category")}</TableHead><TableHead className="text-[11px] font-semibold text-right">{t("reporting.opening")}</TableHead>
                  <TableHead className="text-[11px] font-semibold text-right">{t("reporting.entries")}</TableHead><TableHead className="text-[11px] font-semibold text-right">{t("reporting.exits")}</TableHead>
                  <TableHead className="text-[11px] font-semibold text-right">{t("reporting.closing")}</TableHead></TableRow></TableHeader>
                <TableBody>{movements.map((m) => (
                  <TableRow key={m.category} className="text-xs"><TableCell className="font-medium">{m.category}</TableCell>
                    <TableCell className="text-right font-mono">{maskAmount(perms, m.opening)}</TableCell><TableCell className="text-right font-mono">{maskAmount(perms, m.entries)}</TableCell>
                    <TableCell className="text-right font-mono">{maskAmount(perms, m.exits)}</TableCell><TableCell className="text-right font-mono font-medium">{maskAmount(perms, m.closing)}</TableCell></TableRow>))}
                </TableBody>
              </Table>)}
            <p className="text-xs text-muted-foreground">{t("reporting.annex_intro")}{" "}<a className="text-primary underline underline-offset-2" href="/journal/reporting?tab=annex">{t("reporting.annex_link")}</a>.</p>
          </CardContent>
        </Card>

        <Card className="border-border col-span-1 lg:col-span-2">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("reporting.by_location")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0">
            {locationBreakdown.length === 0 ? (
              <div className="text-xs text-muted-foreground py-8 text-center">{t("reporting.no_data")}</div>
            ) : (
              <Table aria-label={t("reporting.location_table")}>
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead className="text-[11px] font-semibold">{t("reporting.location")}</TableHead>
                    <TableHead className="text-[11px] font-semibold text-right">{t("reporting.assets")}</TableHead>
                    <TableHead className="text-[11px] font-semibold text-right">{t("reporting.cost")}</TableHead>
                    <TableHead className="text-[11px] font-semibold text-right">{t("reporting.nbv")}</TableHead>
                    <TableHead className="text-[11px] font-semibold">{t("reporting.depreciated_pct")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {locationBreakdown.map((d) => (
                    <TableRow key={d.dept} className="text-xs">
                      <TableCell className="font-medium">{d.dept}</TableCell>
                      <TableCell className="text-right">{d.count}</TableCell>
                      <TableCell className="text-right font-mono">{maskAmount(perms, d.cost)}</TableCell>
                      <TableCell className="text-right font-mono">{maskAmount(perms, d.nbv)}</TableCell>
                      <TableCell>
                        {canViewAmounts ? <div className="flex items-center gap-2">
                          <Progress value={d.cost > 0 ? ((d.cost - d.nbv) / d.cost) * 100 : 0} className="h-1.5 w-16" />
                          <span className="text-[10px]">{d.cost > 0 ? Math.round(((d.cost - d.nbv) / d.cost) * 100) : 0}%</span>
                        </div> : <span>{MASKED}</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>}
    </PageShell>
  );
}
