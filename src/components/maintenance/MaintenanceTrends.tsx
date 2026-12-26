import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TimeColumns, TimeLines } from "@/components/charts/Charts";
import { ExportButtons } from "@/components/ExportButtons";
import { FieldSelect, formatHours, formatMoney, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { ReadingLine } from "@/components/maintenance/reliability/ReadingLine";
import { TrendsWait } from "@/components/maintenance/reliability/TrendsWait";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { getFormatLocale, formatNumber } from "@/lib/locale-format";
import type { ReliabilitySettings } from "@/lib/maintenance-reliability";
import {
  TREND_MONTHS, hasCosts, hasValues, monthLabel, trendSeries, unratedHours,
  type MaintenanceTrends as Trends, type TrendMonths, type TrendRow,
} from "@/lib/maintenance-trends";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:trends.${key}`, values);
const pct = (v: number) => `${formatNumber(v, { maximumFractionDigits: 1 })} %`;
const count = (v: number) => formatNumber(v, { maximumFractionDigits: 0 });

export type TrendTopic = "dashboard" | "work" | "reliability" | "costs";
type ChartId = "backlog" | "compliance" | "availability" | "failures" | "mttr" | "mtbf" | "costs";
const CHARTS: Record<TrendTopic, ChartId[]> = {
  dashboard: ["backlog", "compliance", "availability", "costs"],
  work: ["backlog", "compliance"],
  reliability: ["availability", "failures", "mttr", "mtbf"],
  costs: ["costs"],
};
/** Le tableau de bord résume ; chaque graphe mène au rapport qui explique son sujet. */
const REPORT_OF: Partial<Record<ChartId, string>> = { backlog: "work", compliance: "work", availability: "reliability", costs: "costs" };

/**
 * Évolution mensuelle, rangée par sujet : chaque onglet des Rapports montre celle de ses propres chiffres, le tableau de
 * bord en garde quatre. Sous chaque graphe, une phrase donne le dernier mois complet, son écart et l'objectif de la société.
 */
export default function MaintenanceTrends({ tenantId, topic, canExport = false }: { tenantId: string; topic: TrendTopic; canExport?: boolean }) {
  const dashboard = topic === "dashboard";
  const [months, setMonths] = useState<TrendMonths>(dashboard ? 6 : 12);
  const settings = useMaintenanceRead<ReliabilitySettings>(tenantId, "read_reliability_settings");
  const q = useMaintenanceRead<Trends>(tenantId, "read_trends", { months });
  const locale = getFormatLocale();
  const rows = trendSeries(q.data?.points ?? []).map((r) => ({ ...r, label: monthLabel(r.month, locale) + (r.partial ? "*" : "") }));
  const targets = settings.data?.targets ?? {};
  const unrated = unratedHours(rows);

  const line = (id: "compliance" | "availability", zoom: boolean) => {
    const target = targets[id];
    return { empty: !hasValues(rows, id), body: <>
      <TimeLines rows={rows} format={pct} percent zoom={zoom} series={[{ key: id, label: t(id) }]}
        target={target == null ? undefined : { value: target, label: tr("maintenance:reliability.target_line", { value: pct(target) }) }} />
      <ReadingLine rows={rows} pick={(r) => r[id]} format={pct} points target={target} better="higher" />
    </> };
  };
  const hours = (id: "mttr" | "mtbf", label: string) => ({ empty: !hasValues(rows, id), body: <>
    <TimeLines rows={rows} format={formatHours} series={[{ key: id, label }]} />
    <ReadingLine rows={rows} pick={(r) => r[id]} format={formatHours} /></> });
  const view: Record<ChartId, () => { empty: boolean; body: ReactNode; note?: string }> = {
    backlog: () => ({ empty: !rows.some((r) => r.backlog || r.created || r.closed), body: <>
      <TimeLines rows={rows} format={count} series={[{ key: "backlog", label: t("backlog_open") }, { key: "created", label: t("created") }, { key: "closed", label: t("closed") }]} />
      <ReadingLine rows={rows} pick={(r) => r.backlog} format={count} /></> }),
    compliance: () => line("compliance", false),
    availability: () => line("availability", true),
    failures: () => ({ empty: !rows.some((r) => r.failures > 0), body: <>
      <TimeColumns rows={rows} format={count} series={[{ key: "failures", label: t("failures") }]} />
      <ReadingLine rows={rows} pick={(r) => r.failures} format={count} /></> }),
    mttr: () => hours("mttr", "MTTR"),
    mtbf: () => hours("mtbf", "MTBF"),
    costs: () => ({ empty: !hasCosts(rows), body: <>
      <TimeColumns rows={rows} format={formatMoney} series={[{ key: "labour", label: t("labour") }, { key: "parts", label: t("parts") }, { key: "services", label: t("services") }]} />
      <ReadingLine rows={rows} pick={(r) => r.total} format={formatMoney} /></>,
      note: unrated > 0 ? t("unrated", { hours: formatNumber(unrated, { maximumFractionDigits: 2 }) }) : undefined }),
  };

  return <section aria-labelledby={`eam-trends-title-${topic}`} className="space-y-3" data-testid={`eam-trends-${topic}`}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id={`eam-trends-title-${topic}`} className="text-lg font-semibold">{t(dashboard ? "title" : "title_topic")}</h2>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <div className="w-36"><FieldSelect id="eam-trends-months" label={t("period")} value={String(months)}
        onChange={(v) => setMonths(Number(v) as TrendMonths)}
        options={TREND_MONTHS.map((n) => ({ value: String(n), label: t("months", { n }) }))} /></div>
    </div>
    <LoadError query={q} />
    {q.isPending && <TrendsWait cards={CHARTS[topic].length} />}
    {q.data && <>
      <div className={CHARTS[topic].length > 1 ? "grid gap-3 md:grid-cols-2" : "grid gap-3"}>
        {CHARTS[topic].map((id) => { const v = view[id](); const report = dashboard ? REPORT_OF[id] : undefined; return <Card key={id} data-testid={`eam-trend-${id}`}>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{report
              ? <Link className="underline decoration-1 underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center" to={`/maintenance/reporting?tab=${report}`}>{t(id)}</Link> : t(id)}</CardTitle>
            <p className="text-xs text-muted-foreground">{t(`${id}_hint`)}</p>
          </CardHeader>
          <CardContent className="space-y-2">
            {v.empty ? <p className="py-8 text-center text-sm text-muted-foreground">{t("no_data")}</p> : v.body}
            {v.note && <p role="note" className="text-xs text-muted-foreground">{v.note}</p>}
          </CardContent>
        </Card>; })}
      </div>
      {rows.some((r) => r.partial) && <p className="text-xs text-muted-foreground">* {t("partial")}</p>}
      <TrendTable rows={rows} topic={topic} canExport={canExport} />
    </>}
  </section>;
}

type Row = TrendRow & { label: string };
/** Les mêmes lignes servent au tableau (alternative au graphique) et à l'export : seulement les colonnes du sujet. */
function TrendTable({ rows, topic, canExport }: { rows: Row[]; topic: TrendTopic; canExport: boolean }) {
  const na = tr("maintenance:audit.kpi_not_available");
  const all: { key: string; header: string; value: (r: Row) => number | null; show: (v: number) => string; charts: ChartId[] }[] = [
    { key: "carnet", header: t("backlog_open"), value: (r) => r.backlog, show: count, charts: ["backlog"] },
    { key: "crees", header: t("created"), value: (r) => r.created, show: count, charts: ["backlog"] },
    { key: "clos", header: t("closed"), value: (r) => r.closed, show: count, charts: ["backlog"] },
    { key: "appels_echus", header: t("due"), value: (r) => r.due, show: count, charts: ["compliance"] },
    { key: "respect_preventif_pct", header: `${t("compliance")} (%)`, value: (r) => r.compliance, show: pct, charts: ["compliance"] },
    { key: "pannes", header: t("failures"), value: (r) => r.failures, show: count, charts: ["failures", "availability"] },
    { key: "disponibilite_pct", header: `${t("availability")} (%)`, value: (r) => r.availability, show: pct, charts: ["availability"] },
    { key: "mttr_h", header: "MTTR (h)", value: (r) => r.mttr, show: formatHours, charts: ["mttr"] },
    { key: "mtbf_h", header: "MTBF (h)", value: (r) => r.mtbf, show: formatHours, charts: ["mtbf"] },
    { key: "main_oeuvre", header: t("labour"), value: (r) => r.labour, show: formatMoney, charts: ["costs"] },
    { key: "pieces", header: t("parts"), value: (r) => r.parts, show: formatMoney, charts: ["costs"] },
    { key: "prestations", header: t("services"), value: (r) => r.services, show: formatMoney, charts: ["costs"] },
    { key: "total", header: t("total"), value: (r) => r.total, show: formatMoney, charts: ["costs"] },
    { key: "recupere_garantie", header: tr("maintenance:claims.recovered"), value: (r) => r.recovered, show: formatMoney, charts: ["costs"] },
  ];
  const cols = all.filter((c) => c.charts.some((x) => CHARTS[topic].includes(x)));
  const columns = [{ key: "mois", header: t("month") }, ...cols.map(({ key, header }) => ({ key, header }))];
  return <details className="rounded-md border p-3">
    <summary className="cursor-pointer text-sm font-medium">{t("show_table")}</summary>
    <div className="mt-3 space-y-3">
      {topic !== "dashboard" && <ExportButtons label={t("export")} filename={`tendances-maintenance-${topic}`} disabled={!canExport} columns={columns}
        rows={rows.map((r): Record<string, string | number> => ({ mois: r.label, ...Object.fromEntries(cols.map((c) => [c.key, c.value(r) ?? ""])) }))} />}
      <div className="overflow-x-auto">
        <Table aria-label={t("title")} mobileColumns={columns.map((c) => ({ label: c.header, kind: c.key === "mois" ? "primary" as const : undefined }))}>
          <TableHeader><TableRow>{columns.map((c) => <TableHead key={c.key} className={c.key === "mois" ? "" : "text-right"}>{c.header}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{rows.map((r) => <TableRow key={r.month}>
            <TableCell>{r.label}</TableCell>
            {cols.map((c) => { const v = c.value(r); return <TableCell key={c.key} className="md:text-right">{v == null ? na : c.show(v)}</TableCell>; })}
          </TableRow>)}</TableBody>
        </Table>
      </div>
    </div>
  </details>;
}
