import { rowsHeight } from "@/lib/charts";
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { formatNumber } from "@/lib/locale-format";

// Socle des graphes QERP, commun à tous les modules (docs/standard-graphes.md). À charger à la demande : ce fichier
// porte la bibliothèque de graphiques. Aucun texte ici : chaque écran donne ses libellés et ses formats.
//
// Notation des scénarios, la même partout : réalisé = plein ; prévu ou référence = contour ; prévision = hachures ;
// période antérieure = gris. Un seul axe des valeurs ; barres depuis zéro.
// Couleurs validées (script dataviz) : bleu, orange, violet ; en sombre, l'orange et le violet ont leur propre pas.
export const ACTUAL = "hsl(var(--chart-1))";
const TOTAL = "hsl(var(--muted-foreground))";
const OUTLINE = { fill: "hsl(var(--card))", stroke: ACTUAL, strokeWidth: 1.5 };
const THEMED = [{ light: ACTUAL, dark: ACTUAL }, { light: "hsl(var(--chart-2))", dark: "#f06f30" }, { light: "hsl(var(--chart-5))", dark: "#9d87cc" }];
const configOf = (series: { key: string; label: string }[]) => Object.fromEntries(series.map((s, i) => [s.key, { label: s.label, theme: THEMED[i % 3] }]));

export type Format = (value: number) => string;
export type ChartSeries = { key: string; label: string };
type Mark = "solid" | "outline" | "line";
const compact = (v: unknown) => formatNumber(Number(v), { notation: "compact" });
const grid = { stroke: "hsl(var(--border))" };
const noFocusRing = "[&_.recharts-surface]:outline-none";

function Swatch({ mark, color }: { mark: Mark; color: string }) {
  return <span aria-hidden className={mark === "line" ? "inline-block h-0.5 w-4" : "inline-block h-2.5 w-2.5 rounded-sm border"}
    style={mark === "outline" ? { borderColor: color } : { background: color, borderColor: color }} />;
}
function Legend({ items }: { items: { label: string; mark: Mark; color: string }[] }) {
  return <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {items.map((i) => <li key={i.label} className="flex items-center gap-1.5"><Swatch mark={i.mark} color={i.color} />{i.label}</li>)}</ul>;
}
type TipRow = { label: string; value: string; mark?: Mark; color?: string };
function Tip({ rows }: { rows: TipRow[] }) {
  return <div className="grid w-full gap-1">{rows.map((r) => <div key={r.label} className="flex items-center justify-between gap-3">
    <span className="flex items-center gap-1.5 text-muted-foreground">{r.mark && <Swatch mark={r.mark} color={r.color ?? ACTUAL} />}{r.label}</span>
    <span className="font-mono font-medium tabular-nums text-foreground">{r.value}</span></div>)}</div>;
}
/** Une seule bulle par position, avec toutes ses valeurs : on lit la ligne entière, pas une barre à la fois. */
function tooltip<T>(rowsOf: (row: T) => TipRow[], title?: (row: T) => string) {
  return <ChartTooltip content={({ active, payload, label }) => {
    const row = payload?.[0]?.payload as T | undefined;
    if (!active || !row) return null;
    return <ChartTooltipContent active payload={payload!.slice(0, 1)} label={title ? title(row) : label} formatter={() => <Tip rows={rowsOf(row)} />} />;
  }} />;
}

const targetLine = (axis: "x" | "y", target: { value: number; label: string } | undefined) => target &&
  <ReferenceLine {...{ [axis]: target.value }} stroke="hsl(var(--foreground))" strokeDasharray="4 3" ifOverflow="extendDomain"
    label={{ value: target.label, position: axis === "y" ? "insideBottomRight" : "insideTopRight", fontSize: 11, fill: "hsl(var(--foreground))" }} />;

/** Évolution : le temps à l'horizontale. `zoom` réduit l'axe d'un pourcentage ; l'écran doit alors le dire. */
export function TimeLines<T extends { label: string }>({ rows, series, format, percent, zoom, target }: {
  rows: T[]; series: ChartSeries[]; format: Format; percent?: boolean; zoom?: boolean; target?: { value: number; label: string };
}) {
  const floor = (min: number) => Math.max(0, Math.floor((Math.min(min, target?.value ?? min) - 1) / 5) * 5);
  return <><ChartContainer config={configOf(series)} className={`aspect-auto h-52 w-full ${noFocusRing}`}>
    <LineChart data={rows} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
      <CartesianGrid vertical={false} {...grid} />
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} interval="preserveStartEnd" />
      <YAxis tickLine={false} axisLine={false} width={44} domain={percent ? [zoom ? floor : 0, 100] : [0, "auto"]} allowDecimals={!percent} tickCount={6}
        tickFormatter={(v) => (percent ? `${v}` : compact(v))} />
      {tooltip<Record<string, unknown>>((row) => series.map((s) => ({ label: s.label, mark: "line", color: `var(--color-${s.key})`, value: row[s.key] == null ? "—" : format(Number(row[s.key])) })))}
      {targetLine("y", target)}
      {series.map((s) => <Line key={s.key} dataKey={s.key} name={s.key} type="linear" stroke={`var(--color-${s.key})`} strokeWidth={2}
        dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls={false} isAnimationActive={false} />)}
    </LineChart>
  </ChartContainer>
  {series.length > 1 && <ThemedLegend series={series} mark="line" />}</>;
}
/** Légende des séries colorées : lit les couleurs du thème, comme le graphe. */
function ThemedLegend({ series, mark }: { series: ChartSeries[]; mark: Mark }) {
  return <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">{series.map((s, i) => <li key={s.key} className="flex items-center gap-1.5">
    <span className="inline-flex dark:hidden"><Swatch mark={mark} color={THEMED[i % 3].light} /></span><span className="hidden dark:inline-flex"><Swatch mark={mark} color={THEMED[i % 3].dark} /></span>{s.label}</li>)}</ul>;
}

/** Valeurs par période : une série, ou les parts d'un total (trois au plus). */
export function TimeColumns<T extends { label: string }>({ rows, series, format }: { rows: T[]; series: ChartSeries[]; format: Format }) {
  return <><ChartContainer config={configOf(series)} className={`aspect-auto h-52 w-full ${noFocusRing}`}>
    <BarChart data={rows} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
      <CartesianGrid vertical={false} {...grid} />
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} interval="preserveStartEnd" />
      <YAxis tickLine={false} axisLine={false} width={44} allowDecimals={false} tickFormatter={compact} />
      {tooltip<Record<string, unknown>>((row) => series.map((s) => ({ label: s.label, mark: "solid", color: `var(--color-${s.key})`, value: format(Number(row[s.key] ?? 0)) })))}
      {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.key} stackId="total" fill={`var(--color-${s.key})`} stroke="hsl(var(--card))"
        strokeWidth={series.length > 1 ? 2 : 0} maxBarSize={32} radius={i === series.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />)}
    </BarChart>
  </ChartContainer>
  {series.length > 1 && <ThemedLegend series={series} mark="solid" />}</>;
}

export type PlanRow = { key: string; label: string; title?: string; plan: number; actual: number };
/** Prévu (contour) contre réalisé (plein). Horizontal pour des éléments, vertical (`time`) pour des périodes. */
export function PlanActual({ rows, planLabel, actualLabel, format, time, onOpen, axisWidth = 104 }: {
  rows: PlanRow[]; planLabel: string; actualLabel: string; format: Format; time?: boolean; onOpen?: (key: string) => void; axisWidth?: number;
}) {
  const radius: [number, number, number, number] = time ? [4, 4, 0, 0] : [0, 4, 4, 0];
  const click = onOpen ? { className: "cursor-pointer", onClick: (d: { payload?: PlanRow }) => d?.payload && onOpen(d.payload.key) } : {};
  return <><ChartContainer config={{}} className={`aspect-auto w-full ${time ? "h-52" : ""} ${noFocusRing}`} style={time ? undefined : rowsHeight(rows.length, 44)}>
    <BarChart data={rows} layout={time ? "horizontal" : "vertical"} margin={{ left: 4, right: 12, top: 4 }} barGap={2} accessibilityLayer>
      <CartesianGrid vertical={!time} horizontal={Boolean(time)} {...grid} />
      {time ? <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} interval="preserveStartEnd" />
        : <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={compact} />}
      {time ? <YAxis tickLine={false} axisLine={false} width={36} allowDecimals={false} tickFormatter={compact} />
        : <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={axisWidth} interval={0} />}
      {tooltip<PlanRow>((r) => [{ label: planLabel, value: format(r.plan), mark: "outline" }, { label: actualLabel, value: format(r.actual), mark: "solid" }], (r) => r.title ?? r.label)}
      <Bar dataKey="plan" {...OUTLINE} maxBarSize={18} radius={radius} isAnimationActive={false} {...click} />
      <Bar dataKey="actual" fill={ACTUAL} maxBarSize={18} radius={radius} isAnimationActive={false} {...click} />
    </BarChart>
  </ChartContainer>
  <Legend items={[{ label: planLabel, mark: "outline", color: ACTUAL }, { label: actualLabel, mark: "solid", color: ACTUAL }]} /></>;
}

export type ValueRow = { key: string; label: string; title?: string; value: number; tip?: { label: string; value: string }[] };
/** Classement : une mesure, une couleur, la valeur écrite au bout de la barre. */
export function RankedBars({ rows, valueLabel, format, target, onOpen, axisWidth = 120 }: {
  rows: ValueRow[]; valueLabel: string; format: Format; target?: { value: number; label: string }; onOpen?: (key: string) => void; axisWidth?: number;
}) {
  return <ChartContainer config={{}} className={`aspect-auto w-full ${noFocusRing}`} style={rowsHeight(rows.length, 34)}>
    <BarChart data={rows} layout="vertical" margin={{ left: 4, right: 64, top: target ? 16 : 4 }} accessibilityLayer>
      <XAxis type="number" hide domain={[0, "dataMax"]} />
      <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={axisWidth} interval={0} />
      {tooltip<ValueRow>((r) => [{ label: valueLabel, value: format(r.value), mark: "solid" }, ...(r.tip ?? [])], (r) => r.title ?? r.label)}
      <Bar dataKey="value" fill={ACTUAL} maxBarSize={18} radius={[0, 4, 4, 0]} isAnimationActive={false}
        {...(onOpen ? { className: "cursor-pointer", onClick: (d: { payload?: ValueRow }) => d?.payload && onOpen(d.payload.key) } : {})}>
        <LabelList dataKey="value" position="right" formatter={(v: number) => format(v)} className="fill-foreground" fontSize={11} />
      </Bar>
      {targetLine("x", target)}
    </BarChart>
  </ChartContainer>;
}

/** Écarts autour de zéro. Le signe est écrit : la couleur ne porte jamais seule le jugement. */
export function VarianceBars({ rows, valueLabel, format, better, onOpen, axisWidth = 104 }: {
  rows: ValueRow[]; valueLabel: string; format: Format; better: "higher" | "lower"; onOpen?: (key: string) => void; axisWidth?: number;
}) {
  const signed = (v: number) => `${v > 0 ? "+" : ""}${format(v)}`;
  const good = (v: number) => (better === "higher" ? v >= 0 : v <= 0);
  const max = Math.max(1e-9, ...rows.map((r) => Math.abs(r.value)));
  return <ChartContainer config={{}} className={`aspect-auto w-full ${noFocusRing}`} style={rowsHeight(rows.length, 44)}>
    <BarChart data={rows} layout="vertical" margin={{ left: 4, right: 8, top: 4 }} accessibilityLayer>
      {/* La marge de l'axe laisse la place du chiffre au bout de la barre, des deux côtés. */}
      <XAxis type="number" domain={[-max * 1.6, max * 1.6]} tick={false} tickLine={false} axisLine={false} />
      <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={axisWidth} interval={0} />
      {tooltip<ValueRow>((r) => [{ label: valueLabel, value: signed(r.value) }, ...(r.tip ?? [])], (r) => r.title ?? r.label)}
      <ReferenceLine x={0} stroke="hsl(var(--foreground))" />
      <Bar dataKey="value" maxBarSize={18} radius={2} isAnimationActive={false}
        {...(onOpen ? { className: "cursor-pointer", onClick: (d: { payload?: ValueRow }) => d?.payload && onOpen(d.payload.key) } : {})}>
        {rows.map((r) => <Cell key={r.key} className={good(r.value) ? "fill-success dark:fill-[hsl(var(--chart-3))]" : "fill-destructive dark:fill-[#d9626a]"} />)}
        <LabelList dataKey="value" content={({ x, y, width, height, value }) => {
          const v = Number(value), left = Math.min(Number(x), Number(x) + Number(width)), right = Math.max(Number(x), Number(x) + Number(width));
          return <text x={v < 0 ? left - 4 : right + 4} y={Number(y) + Number(height) / 2} dy="0.35em" textAnchor={v < 0 ? "end" : "start"} fontSize={11} className="fill-foreground">{signed(v)}</text>;
        }} />
      </Bar>
    </BarChart>
  </ChartContainer>;
}

export type LoadRow = { key: string; label: string; title?: string; load: number; capacity: number };
/** Charge contre capacité dans le temps : colonnes sous un palier de capacité. Ce qui dépasse le palier change de couleur. */
export function LoadColumns({ rows, loadLabel, overLabel, capacityLabel, format }: { rows: LoadRow[]; loadLabel: string; overLabel: string; capacityLabel: string; format: Format }) {
  const line = "hsl(var(--foreground))", over = "hsl(var(--destructive))";
  const data = rows.map((r) => ({ ...r, within: Math.min(r.load, r.capacity), over: Math.max(0, r.load - r.capacity) }));
  return <><ChartContainer config={{}} className={`aspect-auto h-52 w-full ${noFocusRing}`}>
    <ComposedChart data={data} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
      <CartesianGrid vertical={false} {...grid} />
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} interval="preserveStartEnd" />
      <YAxis tickLine={false} axisLine={false} width={36} allowDecimals={false} tickFormatter={compact} />
      {tooltip<(typeof data)[number]>((r) => [{ label: loadLabel, value: format(r.load), mark: "solid" }, { label: capacityLabel, value: format(r.capacity), mark: "line", color: line },
        ...(r.over > 0 ? [{ label: overLabel, value: format(r.over), mark: "solid" as const, color: over }] : [])], (r) => r.title ?? r.label)}
      <Bar dataKey="within" stackId="load" fill={ACTUAL} maxBarSize={24} isAnimationActive={false} />
      <Bar dataKey="over" stackId="load" fill={over} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
      <Line dataKey="capacity" type="step" stroke={line} strokeWidth={2} dot={false} isAnimationActive={false} />
    </ComposedChart>
  </ChartContainer>
  <Legend items={[{ label: loadLabel, mark: "solid", color: ACTUAL }, { label: overLabel, mark: "solid", color: over }, { label: capacityLabel, mark: "line", color: line }]} /></>;
}

export type ParetoRow = { key: string; label: string; title: string; share: number; cumulative: number; value: string };
/** Pareto sur un seul axe en % : la part de chacun et le cumul se lisent à la même échelle. */
export function Pareto({ rows, shareLabel, cumulativeLabel, valueLabel }: { rows: ParetoRow[]; shareLabel: string; cumulativeLabel: string; valueLabel: string }) {
  const pct = (v: number) => `${formatNumber(v, { maximumFractionDigits: 1 })} %`;
  const line = "hsl(var(--foreground))";
  return <><ChartContainer config={{}} className={`aspect-auto h-64 w-full ${noFocusRing}`}>
    <ComposedChart data={rows} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
      <CartesianGrid vertical={false} {...grid} />
      {/* Au-delà de cinq codes, les libellés à plat se chevauchent au téléphone : ils sont inclinés, aucun n'est sauté. */}
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} interval={0}
        {...(rows.length > 5 ? { angle: -45, textAnchor: "end" as const, height: 64 } : {})} />
      <YAxis tickLine={false} axisLine={false} width={52} domain={[0, 100]} ticks={[0, 20, 40, 60, 80, 100]} tickFormatter={(v) => `${v} %`} />
      {tooltip<ParetoRow>((r) => [{ label: valueLabel, value: r.value }, { label: shareLabel, value: pct(r.share), mark: "solid" }, { label: cumulativeLabel, value: pct(r.cumulative), mark: "line", color: line }], (r) => r.title)}
      <ReferenceLine y={80} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 3" />
      <Bar dataKey="share" fill={ACTUAL} maxBarSize={48} radius={[4, 4, 0, 0]} isAnimationActive={false} />
      <Line dataKey="cumulative" type="linear" stroke={line} strokeWidth={2} dot={{ r: 3, fill: line }} isAnimationActive={false} />
    </ComposedChart>
  </ChartContainer>
  <Legend items={[{ label: shareLabel, mark: "solid", color: ACTUAL }, { label: cumulativeLabel, mark: "line", color: line }]} /></>;
}

export type WaterfallRow = { key: string; label: string; amount: number; total?: boolean; span: [number, number]; /** Montant écrit au bout de la barre, avec son signe pour un écart. */ text: string };
/** Cascade : comment des parts font un total. Les totaux sont gris, les parts bleues ; chaque montant est écrit. */
export function Waterfall({ rows, axisWidth = 120 }: { rows: WaterfallRow[]; axisWidth?: number }) {
  return <ChartContainer config={{}} className={`aspect-auto w-full ${noFocusRing}`} style={rowsHeight(rows.length, 34)}>
    <BarChart data={rows} layout="vertical" margin={{ left: 4, right: 88, top: 4 }} accessibilityLayer>
      <XAxis type="number" hide domain={[(min: number) => Math.min(0, min), "dataMax"]} />
      <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={axisWidth} interval={0} />
      {tooltip<WaterfallRow>((r) => [{ label: r.label, value: r.text }])}
      <Bar dataKey="span" maxBarSize={18} radius={2} isAnimationActive={false}>
        {rows.map((r) => <Cell key={r.key} fill={r.total ? TOTAL : ACTUAL} />)}
        <LabelList dataKey="text" position="right" className="fill-foreground" fontSize={11} />
      </Bar>
    </BarChart>
  </ChartContainer>;
}
