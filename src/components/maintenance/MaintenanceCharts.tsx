import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import type { MaintenanceCostRow, MaintenanceParetoRow, MaintenancePlanning } from "@/lib/maintenance";
import { costBars, isOverloaded, loadBars, paretoBars, technicianBars } from "@/lib/maintenance-charts";
import { personLabel, type TechnicianHours } from "@/lib/maintenance-technicians";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

// Graphes de suivi (revue UX R3). Module chargé à la demande : la bibliothèque de graphiques ne pèse pas sur le premier
// écran. Chaque graphe double un tableau qui reste affiché : le tableau porte les valeurs exactes et l'export.
// Couleurs : celles des tendances (bleu, orange ; l'orange du thème sombre est remplacé par #f06f30, validé).
const C1 = "hsl(var(--chart-1))";
const C2 = { light: "hsl(var(--chart-2))", dark: "#f06f30" };
type Series = { key: string; label: string; color: string | { light: string; dark: string } };
const configOf = (series: Series[]): ChartConfig => Object.fromEntries(series.map((s): [string, ChartConfig[string]] => [s.key,
  typeof s.color === "string" ? { label: s.label, color: s.color } : { label: s.label, theme: s.color }]));
const compact = (v: unknown) => formatNumber(Number(v), { notation: "compact" });
const barsHeight = (n: number) => ({ height: Math.max(160, 56 + n * 44) });

function Frame({ id, label, shown, total, children }: { id: string; label: string; shown: number; total: number; children: ReactNode }) {
  if (shown === 0) return null;
  return <figure className="mb-4 space-y-1" data-testid={`eam-chart-${id}`} aria-label={label}>
    {children}
    {total > shown && <figcaption className="text-xs text-muted-foreground">{tr("maintenance:charts.top_n", { shown, total })}</figcaption>}
  </figure>;
}

function TooltipLine({ name, value, series }: { name: string; value: string; series: Series[] }) {
  return <div className="flex w-full items-center justify-between gap-3">
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: `var(--color-${name})` }} />{series.find((s) => s.key === name)?.label ?? name}
    </span>
    <span className="font-mono font-medium tabular-nums text-foreground">{value}</span>
  </div>;
}

/** Pareto des défaillances : barres = nombre d'événements (la mesure du classement en base), ligne = cumul en %. */
export function ParetoChart({ rows }: { rows: MaintenanceParetoRow[] }) {
  const { bars, total } = paretoBars(rows);
  const series: Series[] = [
    { key: "events", label: tr("maintenance:indicators.evenements"), color: C1 },
    { key: "cumulative", label: tr("maintenance:indicators.cumul"), color: C2 }];
  return <Frame id="pareto" label={tr("maintenance:indicators.pareto_des_defaillances")} shown={bars.length} total={total}>
    <ChartContainer config={configOf(series)} className="aspect-auto h-64 w-full">
      <ComposedChart data={bars} margin={{ left: 4, right: 4, top: 8 }} accessibilityLayer>
        <CartesianGrid vertical={false} />
        {/* Au-delà de cinq codes, les libellés à plat se chevauchent au téléphone : ils sont inclinés, aucun n'est sauté. */}
        <XAxis dataKey="code" tickLine={false} axisLine={false} tickMargin={6} interval={0}
          {...(bars.length > 5 ? { angle: -45, textAnchor: "end" as const, height: 64 } : {})} />
        <YAxis yAxisId="events" tickLine={false} axisLine={false} width={36} allowDecimals={false} />
        <YAxis yAxisId="pct" orientation="right" tickLine={false} axisLine={false} width={52} domain={[0, 100]} tickFormatter={(v) => `${v} %`} />
        <ChartTooltip content={<ChartTooltipContent labelFormatter={(code) => { const b = bars.find((x) => x.code === code); return b ? `${b.code} — ${b.label}` : String(code); }}
          formatter={(v, name) => <TooltipLine name={String(name)} series={series}
            value={name === "cumulative" ? `${formatNumber(Number(v), { maximumFractionDigits: 1 })} %` : formatNumber(Number(v), { maximumFractionDigits: 0 })} />} />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar yAxisId="events" dataKey="events" name="events" fill="var(--color-events)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
        <Line yAxisId="pct" dataKey="cumulative" name="cumulative" type="linear" stroke="var(--color-cumulative)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
      </ComposedChart>
    </ChartContainer>
  </Frame>;
}

/** Coûts par ordre, prévu contre réel. Une barre mène à l'ordre : c'est exactement la pièce chiffrée. */
export function CostChart({ orders }: { orders: MaintenanceCostRow[] }) {
  const navigate = useNavigate();
  const { bars, total } = costBars(orders);
  const series: Series[] = [
    { key: "planned", label: tr("maintenance:indicators.prevu"), color: C1 },
    { key: "actual", label: tr("maintenance:indicators.reel"), color: C2 }];
  const open = (payload: unknown) => { const id = (payload as { id?: string } | undefined)?.id; if (id) navigate(`/maintenance/transactions?tab=orders&order=${id}`); };
  return <Frame id="costs" label={tr("maintenance:indicators.couts_par_ordre")} shown={bars.length} total={total}>
    <ChartContainer config={configOf(series)} className="aspect-auto w-full" style={barsHeight(bars.length)}>
      <BarChart data={bars} layout="vertical" margin={{ left: 4, right: 12, top: 4 }} accessibilityLayer>
        <CartesianGrid horizontal={false} />
        <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={compact} />
        <YAxis type="category" dataKey="number" tickLine={false} axisLine={false} width={104} />
        <ChartTooltip content={<ChartTooltipContent labelFormatter={(number) => { const b = bars.find((x) => x.number === number); return b ? `${b.number} — ${b.title}` : String(number); }}
          formatter={(v, name) => <TooltipLine name={String(name)} series={series} value={formatMoney(Number(v))} />} />} />
        <ChartLegend content={<ChartLegendContent />} />
        {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.key} fill={`var(--color-${s.key})`} radius={[0, 4, 4, 0]} isAnimationActive={false}
          className="cursor-pointer" onClick={(data) => open(data?.payload)} />)}
      </BarChart>
    </ChartContainer>
    <p className="text-xs text-muted-foreground">{tr("maintenance:charts.cost_click")}</p>
  </Frame>;
}

/** Charge contre capacité par poste, sur la fenêtre de planification. La surcharge est aussi écrite, pas seulement colorée. */
export function LoadChart({ centers }: { centers: MaintenancePlanning["work_centers"] }) {
  const bars = loadBars(centers);
  const series: Series[] = [
    { key: "capacity", label: tr("maintenance:planning.capacite"), color: C1 },
    { key: "load", label: tr("maintenance:planning.charge"), color: C2 }];
  const over = bars.filter(isOverloaded);
  return <Frame id="load" label={tr("maintenance:planning.charge_des_postes_de_travail")} shown={bars.length} total={bars.length}>
    <ChartContainer config={configOf(series)} className="aspect-auto w-full" style={barsHeight(bars.length)}>
      <BarChart data={bars} layout="vertical" margin={{ left: 4, right: 12, top: 4 }} accessibilityLayer>
        <CartesianGrid horizontal={false} />
        <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={compact} />
        <YAxis type="category" dataKey="code" tickLine={false} axisLine={false} width={72} />
        <ChartTooltip content={<ChartTooltipContent labelFormatter={(code) => { const b = bars.find((x) => x.code === code); return b ? `${b.code} — ${b.name}` : String(code); }}
          formatter={(v, name) => <TooltipLine name={String(name)} series={series} value={formatHours(Number(v))} />} />} />
        <ChartLegend content={<ChartLegendContent />} />
        {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.key} fill={`var(--color-${s.key})`} radius={[0, 4, 4, 0]} isAnimationActive={false} />)}
      </BarChart>
    </ChartContainer>
    {over.length > 0
      ? <ul className="text-xs font-medium text-destructive" data-testid="eam-chart-load-over">{over.map((b) => <li key={b.id}>
        {tr("maintenance:charts.overload", { code: b.code, load: formatHours(b.load), capacity: formatHours(b.capacity), days: b.overDays })}</li>)}</ul>
      : <p className="text-xs text-muted-foreground">{tr("maintenance:charts.no_overload")}</p>}
  </Frame>;
}

/** Heures par technicien sur la période choisie (total). Le détail par mois reste dans le tableau. */
export function TechnicianChart({ rows }: { rows: TechnicianHours["technicians"] }) {
  const { bars, total } = technicianBars(rows);
  const data = bars.map((b) => ({ ...b, label: b.attributed ? personLabel(b.name) : `${b.name} (${tr("maintenance:technicians.unattributed")})` }));
  const series: Series[] = [{ key: "total", label: tr("maintenance:technicians.hours_total"), color: C1 }];
  return <Frame id="technicians" label={tr("maintenance:technicians.hours_title")} shown={data.length} total={total}>
    <ChartContainer config={configOf(series)} className="aspect-auto w-full" style={barsHeight(data.length)}>
      <BarChart data={data} layout="vertical" margin={{ left: 4, right: 12, top: 4 }} accessibilityLayer>
        <CartesianGrid horizontal={false} />
        <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={compact} />
        <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={120} />
        <ChartTooltip content={<ChartTooltipContent formatter={(v, name) => <TooltipLine name={String(name)} series={series} value={formatHours(Number(v))} />} />} />
        <Bar dataKey="total" name="total" fill="var(--color-total)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
      </BarChart>
    </ChartContainer>
  </Frame>;
}
