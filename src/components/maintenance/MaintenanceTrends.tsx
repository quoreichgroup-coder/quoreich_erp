import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { ExportButtons } from "@/components/ExportButtons";
import { FieldSelect, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { getFormatLocale, formatNumber } from "@/lib/locale-format";
import {
  TREND_MONTHS, hasCosts, hasValues, monthLabel, trendSeries, unratedHours,
  type MaintenanceTrends as Trends, type TrendMonths, type TrendRow,
} from "@/lib/maintenance-trends";
import { tr } from "@/i18n";

// Couleurs du thème validées (script dataviz, 22/12/2026) : bleu, orange, violet. En sombre, l'orange du thème sort de la
// bande de luminance et le violet est trop gris : ce seul mode prend #f06f30 et #9d87cc (validés). L'orange est sous 3:1
// sur fond clair : la légende, l'infobulle et le tableau « Voir les données » portent toujours les valeurs.
const C1 = "hsl(var(--chart-1))";
const C2 = { light: "hsl(var(--chart-2))", dark: "#f06f30" }, C3 = { light: "hsl(var(--chart-5))", dark: "#9d87cc" };

const pct = (v: unknown) => `${formatNumber(Number(v), { maximumFractionDigits: 1 })} %`;
const count = (v: unknown) => formatNumber(Number(v), { maximumFractionDigits: 0 });

/**
 * Tendances mensuelles (lot E1). Variante « dashboard » : quatre petits graphiques (6 mois au départ) et leur tableau ; variante
 * « full » (Rapports) : MTTR et MTBF en plus (12 mois au départ), tableau des données et export. Exige le droit `maintenance.reports` (vérifié par la base).
 */
export default function MaintenanceTrends({ tenantId, variant = "full", canExport = false }: {
  tenantId: string; variant?: "dashboard" | "full"; canExport?: boolean;
}) {
  const [months, setMonths] = useState<TrendMonths>(variant === "dashboard" ? 6 : 12);
  const q = useMaintenanceRead<Trends>(tenantId, "read_trends", { months });
  const locale = getFormatLocale();
  const rows = trendSeries(q.data?.points ?? []).map((r) => ({ ...r, label: monthLabel(r.month, locale) + (r.partial ? "*" : "") }));
  const full = variant === "full";
  const unrated = unratedHours(rows);

  return <section aria-labelledby="eam-trends-title" className="space-y-3" data-testid={`eam-trends-${variant}`}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="eam-trends-title" className="text-lg font-semibold">{tr("maintenance:trends.title")}</h2>
        <p className="text-sm text-muted-foreground">{tr("maintenance:trends.subtitle")}</p>
      </div>
      <div className="w-36"><FieldSelect id="eam-trends-months" label={tr("maintenance:trends.period")} value={String(months)}
        onChange={(v) => setMonths(Number(v) as TrendMonths)}
        options={TREND_MONTHS.map((n) => ({ value: String(n), label: tr("maintenance:trends.months", { n }) }))} /></div>
    </div>
    {q.error && <p role="alert" className="text-sm text-destructive">{q.error.message}</p>}
    {q.isPending && <p className="text-sm text-muted-foreground">…</p>}
    {q.data && <>
      <div className="grid gap-3 md:grid-cols-2">
        <TrendCard id="backlog" title={tr("maintenance:trends.backlog")} hint={tr("maintenance:trends.backlog_hint")}
          empty={!rows.some((r) => r.backlog || r.created || r.closed)}>
          <TrendLines rows={rows} format={count} series={[
            { key: "backlog", label: tr("maintenance:trends.backlog_open"), color: C1 },
            { key: "created", label: tr("maintenance:trends.created"), color: C2 },
            { key: "closed", label: tr("maintenance:trends.closed"), color: C3 }]} />
        </TrendCard>
        <TrendCard id="compliance" title={tr("maintenance:trends.compliance")} hint={tr("maintenance:trends.compliance_hint")} empty={!hasValues(rows, "compliance")}>
          <TrendLines rows={rows} format={pct} percent series={[{ key: "compliance", label: tr("maintenance:trends.compliance"), color: C1 }]} />
        </TrendCard>
        <TrendCard id="availability" title={tr("maintenance:trends.availability")} hint={tr("maintenance:trends.availability_hint")} empty={!hasValues(rows, "availability")}>
          <TrendLines rows={rows} format={pct} percent zoom series={[{ key: "availability", label: tr("maintenance:trends.availability"), color: C1 }]} />
        </TrendCard>
        <TrendCard id="costs" title={tr("maintenance:trends.costs")} hint={tr("maintenance:trends.costs_hint")} empty={!hasCosts(rows)}
          note={unrated > 0 ? tr("maintenance:trends.unrated", { hours: formatNumber(unrated, { maximumFractionDigits: 2 }) }) : undefined}>
          <CostBars rows={rows} />
        </TrendCard>
        {full && <>
          <TrendCard id="mttr" title={tr("maintenance:trends.mttr")} hint={tr("maintenance:messages.duree_moyenne_de_reparation")} empty={!hasValues(rows, "mttr")}>
            <TrendLines rows={rows} format={(v) => formatHours(Number(v))} series={[{ key: "mttr", label: "MTTR", color: C1 }]} />
          </TrendCard>
          <TrendCard id="mtbf" title={tr("maintenance:trends.mtbf")} hint={tr("maintenance:messages.temps_moyen_entre_pannes")} empty={!hasValues(rows, "mtbf")}>
            <TrendLines rows={rows} format={(v) => formatHours(Number(v))} series={[{ key: "mtbf", label: "MTBF", color: C1 }]} />
          </TrendCard>
        </>}
      </div>
      {rows.some((r) => r.partial) && <p className="text-xs text-muted-foreground">* {tr("maintenance:trends.partial")}</p>}
      <TrendTable rows={rows} canExport={canExport} exportable={full} />
    </>}
  </section>;
}

function TrendCard({ id, title, hint, empty, note, children }: { id: string; title: string; hint: string; empty: boolean; note?: string; children: ReactNode }) {
  return <Card data-testid={`eam-trend-${id}`}>
    <CardHeader className="pb-2">
      <CardTitle className="text-sm font-medium">{title}</CardTitle>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </CardHeader>
    <CardContent className="space-y-2">
      {empty ? <p className="py-8 text-center text-sm text-muted-foreground">{tr("maintenance:trends.no_data")}</p> : children}
      {note && <p role="note" className="text-xs text-muted-foreground">{note}</p>}
    </CardContent>
  </Card>;
}

type Row = TrendRow & { label: string };
type Series = { key: keyof TrendRow; label: string; color: string | { light: string; dark: string } };
const configOf = (series: Series[]): ChartConfig => Object.fromEntries(series.map((s): [string, ChartConfig[string]] => [s.key,
  typeof s.color === "string" ? { label: s.label, color: s.color } : { label: s.label, theme: s.color }]));

// `zoom` : la disponibilité vit entre 90 et 100 % ; une échelle depuis 0 l'écraserait en ligne plate. Le bas de l'axe
// suit alors la plus petite valeur (arrondie à 5 sous elle), et l'axe garde ses graduations pour ne pas tromper.
function TrendLines({ rows, series, format, percent, zoom }: { rows: Row[]; series: Series[]; format: (v: unknown) => string; percent?: boolean; zoom?: boolean }) {
  return <ChartContainer config={configOf(series)} className="aspect-auto h-52 w-full">
    <LineChart data={rows} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
      <CartesianGrid vertical={false} />
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} interval="preserveStartEnd" />
      <YAxis tickLine={false} axisLine={false} width={44} domain={percent ? [zoom ? (min: number) => Math.max(0, Math.floor((min - 1) / 5) * 5) : 0, 100] : [0, "auto"]} allowDecimals={!percent} tickCount={6}
        tickFormatter={(v) => (percent ? `${v}` : formatNumber(Number(v), { notation: "compact" }))} />
      <ChartTooltip content={<ChartTooltipContent formatter={(v, name) => <TooltipLine name={String(name)} value={format(v)} series={series} />} />} />
      {series.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
      {series.map((s) => <Line key={s.key} dataKey={s.key} name={s.key} type="linear" stroke={`var(--color-${s.key})`} strokeWidth={2}
        dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls={false} isAnimationActive={false} />)}
    </LineChart>
  </ChartContainer>;
}

function CostBars({ rows }: { rows: Row[] }) {
  const series: Series[] = [
    { key: "labour", label: tr("maintenance:trends.labour"), color: C1 },
    { key: "parts", label: tr("maintenance:trends.parts"), color: C2 },
    { key: "services", label: tr("maintenance:trends.services"), color: C3 }];
  return <ChartContainer config={configOf(series)} className="aspect-auto h-52 w-full">
    <BarChart data={rows} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
      <CartesianGrid vertical={false} />
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} interval="preserveStartEnd" />
      <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v) => formatNumber(Number(v), { notation: "compact" })} />
      <ChartTooltip content={<ChartTooltipContent formatter={(v, name) => <TooltipLine name={String(name)} value={formatMoney(Number(v))} series={series} />} />} />
      <ChartLegend content={<ChartLegendContent />} />
      {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.key} stackId="cost" fill={`var(--color-${s.key})`}
        stroke="hsl(var(--card))" strokeWidth={2} radius={i === series.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />)}
    </BarChart>
  </ChartContainer>;
}

function TooltipLine({ name, value, series }: { name: string; value: string; series: Series[] }) {
  const s = series.find((x) => x.key === name);
  return <div className="flex w-full items-center justify-between gap-3">
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: `var(--color-${name})` }} />{s?.label ?? name}
    </span>
    <span className="font-mono font-medium tabular-nums text-foreground">{value}</span>
  </div>;
}

/** Les mêmes lignes servent au tableau (alternative au graphique) et à l'export. */
function TrendTable({ rows, canExport, exportable }: { rows: Row[]; canExport: boolean; exportable: boolean }) {
  const na = tr("maintenance:audit.kpi_not_available");
  const data = rows.map((r) => ({
    mois: r.label, carnet: r.backlog, crees: r.created, clos: r.closed, appels_echus: r.due,
    respect_preventif_pct: r.compliance ?? "", pannes: r.failures, disponibilite_pct: r.availability ?? "",
    mttr_h: r.mttr ?? "", mtbf_h: r.mtbf ?? "", main_oeuvre: r.labour, pieces: r.parts, prestations: r.services, total: r.total,
    recupere_garantie: r.recovered,
  }));
  const cols = [
    { key: "mois", header: tr("maintenance:trends.month") }, { key: "carnet", header: tr("maintenance:trends.backlog_open") },
    { key: "crees", header: tr("maintenance:trends.created") }, { key: "clos", header: tr("maintenance:trends.closed") },
    { key: "appels_echus", header: tr("maintenance:trends.due") }, { key: "respect_preventif_pct", header: `${tr("maintenance:trends.compliance")} (%)` },
    { key: "pannes", header: tr("maintenance:trends.failures") }, { key: "disponibilite_pct", header: `${tr("maintenance:trends.availability")} (%)` },
    { key: "mttr_h", header: "MTTR (h)" }, { key: "mtbf_h", header: "MTBF (h)" }, { key: "main_oeuvre", header: tr("maintenance:trends.labour") },
    { key: "pieces", header: tr("maintenance:trends.parts") }, { key: "prestations", header: tr("maintenance:trends.services") },
    { key: "total", header: tr("maintenance:trends.total") }, { key: "recupere_garantie", header: tr("maintenance:claims.recovered") },
  ] as const;
  const show = (v: unknown, f: (x: number) => string) => (v === "" || v == null ? na : f(Number(v)));
  return <details className="rounded-md border p-3">
    <summary className="cursor-pointer text-sm font-medium">{tr("maintenance:trends.show_table")}</summary>
    <div className="mt-3 space-y-3">
      {exportable && <ExportButtons label={tr("maintenance:trends.export")} rows={data} filename="tendances-maintenance" disabled={!canExport} columns={[...cols]} />}
      <div className="overflow-x-auto">
        <Table aria-label={tr("maintenance:trends.title")} mobileColumns={cols.map((c) => ({ label: c.header, kind: c.key === "mois" ? "primary" as const : undefined }))}>
          <TableHeader><TableRow>{cols.map((c) => <TableHead key={c.key} className={c.key === "mois" ? "" : "text-right"}>{c.header}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{data.map((d) => <TableRow key={d.mois}>
            <TableCell>{d.mois}</TableCell>
            <TableCell className="md:text-right">{count(d.carnet)}</TableCell><TableCell className="md:text-right">{count(d.crees)}</TableCell>
            <TableCell className="md:text-right">{count(d.clos)}</TableCell><TableCell className="md:text-right">{count(d.appels_echus)}</TableCell>
            <TableCell className="md:text-right">{show(d.respect_preventif_pct, pct)}</TableCell><TableCell className="md:text-right">{count(d.pannes)}</TableCell>
            <TableCell className="md:text-right">{show(d.disponibilite_pct, pct)}</TableCell>
            <TableCell className="md:text-right">{show(d.mttr_h, formatHours)}</TableCell><TableCell className="md:text-right">{show(d.mtbf_h, formatHours)}</TableCell>
            <TableCell className="md:text-right">{formatMoney(d.main_oeuvre)}</TableCell><TableCell className="md:text-right">{formatMoney(d.pieces)}</TableCell>
            <TableCell className="md:text-right">{formatMoney(d.prestations)}</TableCell><TableCell className="md:text-right">{formatMoney(d.total)}</TableCell>
            <TableCell className="md:text-right">{formatMoney(d.recupere_garantie)}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </div>
    </div>
  </details>;
}
