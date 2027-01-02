import { lazy, Suspense, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DowntimeSheet, FIELD } from "@/components/downtime/common";
import { DowntimeStopPanel } from "@/components/downtime/DowntimeStopPanel";
import { ExportMenu } from "@/components/ExportMenu";
import { LedgerList, text } from "@/components/ledger-grid";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PartTabs } from "@/components/maintenance/orders/LineTabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { useOfficialReports } from "@/hooks/use-downtime-official";
import { useDowntimeContributions, useDowntimeReport } from "@/hooks/use-downtime-report";
import { useDowntimeShifts } from "@/hooks/use-downtime-shifts";
import { NO_FILTER, plannedPeriod, useDowntimePlans, useDowntimeRegister } from "@/hooks/use-downtime-stops";
import { availabilityText, bottleneckText, lastSevenDays, OEE_RATES, oeeText, oeeWhy, paretoRows, percentText, type DowntimeCause, type DowntimeMeasures, type DowntimeOee, type DowntimeReportData, type DowntimeReportPoint, type ReportFilter } from "@/lib/downtime-report";
import { duration, showSiteTime, type DowntimeRights } from "@/lib/downtime-stops";
import { formatDate, formatDateTime } from "@/lib/locale-format";
import { exportTable, type ExportFormat } from "@/lib/table-export";

const DowntimeTrend = lazy(() => import("@/components/downtime/DowntimeTrend"));
const MEASURES = ["required", "retained", "minor", "scheduled", "flow", "unknown"] as const;

/** Indicateurs provisoires (V434) : les sept derniers jours au tableau de bord, période et filtres au rapport. */
export function DowntimeReport({ tenant, view, rights }: { tenant: string; view: "overview" | "reporting"; rights: DowntimeRights }) {
  const { t } = useTranslation("downtime");
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState(() => lastSevenDays());
  const [cause, setCause] = useState<DowntimeCause>();
  const [opened, setOpened] = useState<string>();
  const report = useDowntimeReport(tenant, filter);
  const master = useDowntimeMaster(tenant);
  const register = useDowntimeRegister(tenant, NO_FILTER, 1);
  const contributions = useDowntimeContributions(tenant, filter, cause);
  const data = report.data;

  const day = (value: string) => formatDate(value);
  const causeName = (one: DowntimeCause) => one.code ? `${one.code} · ${one.name}` : t("stops.toQualify");
  const why = (measures: DowntimeMeasures) => measures.status === "no_required" ? t("report.noRequired")
    : measures.status === "unknown" ? t("report.missingProof", { coverage: percentText(measures.coverage ?? 0) }) : t("report.fullProof");
  // Changer de site ou de ligne retire les choix qui n'en dépendent plus.
  const narrow = (values: Partial<ReportFilter>) => setFilter({ ...filter, ...values });
  const lines = (master.data?.lines ?? []).filter((line) => !filter.site_id || line.site_id === filter.site_id);
  const points = (master.data?.points ?? []).filter((point) => (!filter.line_id || point.line_id === filter.line_id) && lines.some((line) => line.id === point.line_id));
  const shifts = (master.data?.shifts ?? []).filter((shift) => (!filter.site_id || shift.site_id === filter.site_id)
    && (!filter.line_id || !shift.line_id || shift.line_id === filter.line_id));
  const select = (key: "site_id" | "line_id" | "point_id" | "shift_id", options: { id: string; code: string; name: string }[], reset: Partial<ReportFilter> = {}) => <div>
    <Label htmlFor={`dt-i-${key}`}>{t(`report.filters.${key}`)}</Label>
    <select id={`dt-i-${key}`} className={FIELD} value={filter[key]} onChange={(event) => narrow({ ...reset, [key]: event.target.value })}>
      <option value="">{t("stops.all")}</option>{options.map((one) => <option key={one.id} value={one.id}>{one.code} · {one.name}</option>)}</select></div>;
  const date = (key: "from" | "to") => <div><Label htmlFor={`dt-i-${key}`}>{t(`stops.${key}`)}</Label>
    <Input id={`dt-i-${key}`} type="date" required value={filter[key]} onChange={(event) => { if (event.target.value) narrow({ [key]: event.target.value }); }} /></div>;
  const filters = view === "reporting" && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">{date("from")}{date("to")}
    {select("site_id", master.data?.sites ?? [], { line_id: "", point_id: "", shift_id: "" })}{select("line_id", lines, { point_id: "", shift_id: "" })}
    {select("point_id", points)}{select("shift_id", shifts)}</div>;

  if (report.isPending) return <p role="status">{t("loading")}</p>;
  if (report.isError || !data) return <section aria-label={t("report.title")} className="space-y-4">{filters}
    <LoadError query={report} /></section>;
  if (data.points.length === 0 && view === "overview") return <section aria-label={t("report.title")}><p>{t("stops.noPoint")}</p></section>;

  const oee = data.oee, causes = paretoRows(data.pareto);
  // Les taux de la même ligne de tableau ; rien tant que la société n'a pas activé le TRS.
  const ofPoint = (point: DowntimeReportPoint) => oee?.points.find((one) => one.id === point.id && one.line_id === point.line_id);
  const ofLine = (line: { id: string }) => oee?.lines.find((one) => one.id === line.id);
  const ofDay = (one: { day: string }) => oee?.days.find((rate) => rate.day === one.day);
  const oeeCells = (one: DowntimeOee | undefined) => ({ performance: one?.performance ?? "", quality: one?.quality ?? "", oee: one?.oee ?? t("notCalculable"), oeeFigure: one ? oeeWhy(one, t) : "" });
  const oeeKeys = oee ? ([...OEE_RATES, "oeeFigure"] as const) : [];
  const computable = data.points.filter((point) => point.status === "ok").length;
  const count = (state: string) => (register.data?.points ?? []).filter((point) => point.state === state).length;
  const period = `${day(data.from)} – ${day(data.to)} · ${t("report.provisional")}`;
  const file = (name: string) => `downtime-${name}-${data.from}-${data.to}`;
  const exportPoints = (format: ExportFormat, shown: DowntimeReportPoint[]) => {
    const row = (measures: DowntimeMeasures, site: string, line: string, point: string, stops: number, rates?: DowntimeOee) => ({ ...oeeCells(rates), from: data.from, to: data.to, site, line, point, stops,
      required: measures.required, retained: measures.retained, minor: measures.minor, scheduled: measures.scheduled, flow: measures.flow, unknown: measures.unknown,
      coverage: measures.coverage ?? "", availability: measures.availability ?? t("notCalculable"),
      availabilityLow: measures.availability_low ?? "", availabilityHigh: measures.availability_high ?? "", figure: `${t("report.provisional")} · ${why(measures)}` });
    // Le total est celui de tous les points : il disparaît d'une liste filtrée.
    const rows = [...shown.map((point) => row(point, point.site_code, point.line_code, `${point.code} · ${point.name}`, point.stops, ofPoint(point))),
      ...(shown.length === data.points.length ? [row(data.totals, "", "", t("report.total"), data.counts.active, oee?.basis === "point" ? oee.totals : undefined)] : [])];
    const keys = ["from", "to", "site", "line", "point", "stops", ...MEASURES, "coverage", "availability", "availabilityLow", "availabilityHigh", "figure", ...oeeKeys] as const;
    exportTable<(typeof rows)[number]>(format, rows, keys.map((key) => ({ key, header: t(`report.columns.${key}`) })), file("availability"), `${t("report.byPoint")} · ${period}`);
  };
  type Line = DowntimeReportData["lines"][number];
  const exportLines = (format: ExportFormat, shown: Line[]) => {
    const row = (one: DowntimeMeasures, site: string, line: string, bottlenecks: string, rates?: DowntimeOee) => ({ ...oeeCells(rates), from: data.from, to: data.to, site, line, bottlenecks,
      required: one.required, retained: one.retained, minor: one.minor, scheduled: one.scheduled, flow: one.flow, unknown: one.unknown, coverage: one.coverage ?? "",
      availability: one.availability ?? t("notCalculable"), availabilityLow: one.availability_low ?? "", availabilityHigh: one.availability_high ?? "", figure: `${t("report.provisional")} · ${t(`lines.rules.${data.rules.line_rule}`)} · ${why(one)}` });
    const rows = [...shown.map((line) => row(line, line.site_code, `${line.code} · ${line.name}`, bottleneckText(line, t), ofLine(line))),
      ...(shown.length === data.lines.length && data.line_totals ? [row(data.line_totals, "", t("report.total"), "", oee?.totals)] : [])];
    const keys = ["from", "to", "site", "line", "bottlenecks", ...MEASURES, "coverage", "availability", "availabilityLow", "availabilityHigh", "figure", ...oeeKeys] as const;
    exportTable<(typeof rows)[number]>(format, rows, keys.map((key) => ({ key, header: key === "bottlenecks" ? t("lines.bottlenecks") : t(`report.columns.${key}`) })), file("lines"), `${t("lines.title")} · ${period}`);
  };
  const exportCauses = (format: ExportFormat, shown: typeof causes) => {
    const rows = shown.map((one) => ({ from: data.from, to: data.to, reason: causeName(one), category: one.category ?? "", timeElement: t(`master.elements.${one.time_element}`),
      stops: one.stops, minutes: one.minutes, minor: one.minor_minutes, share: Number(one.share.toFixed(2)), cumulative: Number(one.cumulative.toFixed(2)), figure: t("report.provisional") }));
    const keys = ["from", "to", "reason", "category", "timeElement", "stops", "minutes", "minor", "share", "cumulative", "figure"] as const;
    exportTable<(typeof rows)[number]>(format, rows, keys.map((key) => ({ key, header: t(`report.columns.${key}`) })), file("causes"), `${t("report.pareto")} · ${period}`);
  };
  // Chaque chiffre mène aux lignes qui le composent. Le registre ne connaît que le point : un filtre plus large retire le lien.
  const stopsLink = (more: string) => filter.site_id || filter.line_id && !filter.point_id || filter.shift_id ? "" : `/downtime/transactions?from=${data.from}&to=${data.to}${filter.point_id && `&point=${filter.point_id}`}${more}`;
  const reportLink = (tab: string) => `/downtime/reporting?tab=${tab}`;
  const cards = [
    ...(data.line_totals ? [["line", availabilityText(data.line_totals, t), `${t(`lines.rules.${data.rules.line_rule}`)}. ${why(data.line_totals)}`, reportLink("lines")] as const] : []),
    ["availability", availabilityText(data.totals, t), why(data.totals), reportLink("availability")],
    // Tableau de bord : le TRS seul ; le rapport montre aussi ce qui le compose.
    ...(oee ? OEE_RATES.filter((rate) => view === "reporting" || rate === "oee").map((rate) => [rate, oeeText(oee.totals, rate, t),
      rate === "oee" || oee.totals.status !== "ok" ? `${oeeWhy(oee.totals, t)} ${oee.basis === "lines" ? t("oee.computable", { n: oee.totals.computable, total: oee.totals.parts }) : ""}`.trim() : t(`oee.${rate}Help`),
      oee.totals.status === "ok" ? reportLink(oee.basis === "lines" ? "lines" : "availability") : "/downtime/control?tab=oee"] as const) : []),
    ["required", duration(data.totals.required), t(data.rules.exclude_scheduled ? "report.requiredHelp" : "report.requiredAllHelp"), reportLink("availability")],
    ["retained", duration(data.totals.retained), t("report.minorHelp", { minutes: duration(data.totals.minor), limit: data.rules.minor_stop_minutes }), reportLink("causes")],
    ["unknown", duration(data.totals.unknown), t("report.pointsComputable", { n: computable, total: data.points.length }), "/downtime/control?tab=points"],
    ["started", String(data.counts.started), t("report.activeHelp", { active: data.counts.active, ended: data.counts.ended }), stopsLink("")],
    ["open", String(data.counts.open), t("report.nowHelp"), "/downtime/transactions?situation=open"],
    ["to_qualify", String(data.counts.to_qualify), t("report.toQualifyHelp"), stopsLink("&situation=qualify")],
    ["mean", data.counts.mean_minutes === null ? t("notCalculable") : duration(Math.round(data.counts.mean_minutes)), t("report.meanHelp"), reportLink("causes")],
  ] as const;
  const right = "whitespace-nowrap text-right tabular-nums";
  const measure = <T extends DowntimeMeasures>(key: (typeof MEASURES)[number]) => ({ key, label: t(`report.columns.${key}`), headClassName: "text-right", cellClassName: right, text: (row: T) => duration(row[key]), sort: (row: T) => row[key] });
  const availability = <T extends DowntimeMeasures>() => ({ key: "availability", label: t("report.columns.availability"), headClassName: "text-right", cellClassName: `font-medium ${right}`, text: (row: T) => availabilityText(row, t), sort: (row: T) => row.availability_low });

  const rates = <T,>(of: (row: T) => DowntimeOee | undefined) => oee ? OEE_RATES.map((rate) => ({ key: rate, label: t(`report.columns.${rate}`), headClassName: "text-right", cellClassName: right,
    text: (row: T) => { const one = of(row); return rate !== "oee" ? oeeText(one, rate, t) : one && one.status !== "ok" ? `${t("notCalculable")} : ${oeeWhy(one, t)}` : oeeText(one, rate, t); },
    cell: (row: T) => { const one = of(row); return rate === "oee" && one && (one.status !== "ok" || (one.performance ?? 0) > 100) ? <>{oeeText(one, rate, t)}<span className="block whitespace-normal text-xs text-muted-foreground">{oeeWhy(one, t)}</span></> : oeeText(one, rate, t); },
    sort: (row: T) => of(row)?.[rate] ?? null })) : [];

  const byPoint = <Card><CardHeader><CardTitle className="text-base">{t("report.byPoint")}</CardTitle></CardHeader>
    <CardContent><LedgerList<DowntimeReportPoint> id="downtime-report-points" label={t("report.byPoint")} empty={t("stops.noPoint")} rows={data.points} rowKey={(point) => `${point.id}:${point.line_code}`}
      tools={(shown) => view === "reporting" && rights.export && <ExportMenu variant="outline" size="sm" disabled={shown.length === 0} data-testid="dt-export-points" onPick={(format) => exportPoints(format, shown)}>{t("report.exportPoints")}</ExportMenu>}
      columns={[
        { key: "point", label: t("report.columns.point"), kind: "primary", cellClassName: "md:whitespace-nowrap", text: (point) => `${point.line_code} · ${point.code}`,
          cell: (point) => <Link className="text-primary underline-offset-4 hover:underline" to={`/downtime/transactions?point=${point.id}&from=${data.from}&to=${data.to}`}>{point.line_code} · {point.code}</Link> },
        availability(), { key: "coverage", label: t("report.columns.coverage"), headClassName: "text-right", cellClassName: right, text: (point) => point.coverage === null ? "—" : percentText(point.coverage), sort: (point) => point.coverage }, ...rates(ofPoint),
        ...MEASURES.map((key) => measure<DowntimeReportPoint>(key)),
        { key: "stops", label: t("report.columns.stops"), headClassName: "text-right", cellClassName: right, text: (point) => String(point.stops), sort: (point) => point.stops }]} /></CardContent></Card>;

  const byLine = <Card><CardHeader><CardTitle className="text-base">{t("lines.title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3"><p className="text-xs text-muted-foreground">{t(data.line_totals ? "lines.help" : "lines.pointChosen")}</p>
      {data.line_totals && <LedgerList<Line> id="downtime-report-lines" label={t("lines.title")} empty={t("stops.noPoint")} rows={data.lines} rowKey={(line) => line.id}
        tools={(shown) => view === "reporting" && rights.export && <ExportMenu variant="outline" size="sm" disabled={shown.length === 0} data-testid="dt-export-lines" onPick={(format) => exportLines(format, shown)}>{t("lines.export")}</ExportMenu>}
        columns={[text("line", t("report.columns.line"), (line) => `${line.code} · ${line.name}`, { kind: "primary" }), availability<Line>(), ...rates<Line>(ofLine),
          { key: "bottlenecks", label: t("lines.bottlenecks"), wide: true, text: (line) => bottleneckText(line, t),
            cell: (line) => line.undesignated > 0 ? <Link className="text-primary underline-offset-4 hover:underline" to="/downtime/master-data?tab=points">{bottleneckText(line, t)}</Link> : bottleneckText(line, t) },
          ...MEASURES.map((key) => measure<Line>(key))]} />}</CardContent></Card>;

  const trend = <Card><CardHeader><CardTitle className="text-base">{t("report.trend")}</CardTitle></CardHeader><CardContent className="space-y-3">
    {data.days.some((one) => one.availability_low !== null)
      ? <Suspense fallback={<div className="h-[260px]" />}><DowntimeTrend days={data.days} label={t("report.columns.availability")} rangeLabel={t("report.rangeLabel")} showDay={day} /></Suspense>
      : <p className="text-sm">{t("report.noTrend")}</p>}
    <p className="text-xs text-muted-foreground">{t("report.trendHelp")}{oee && ` ${t("oee.daysHelp")}`}</p>
    <LedgerList<(typeof data.days)[number]> id="downtime-report-days" label={t("report.trend")} empty={t("report.noTrend")} rows={data.days} rowKey={(one) => one.day} columns={[
      { key: "day", label: t("report.columns.day"), kind: "primary", text: (one) => day(one.day), sort: (one) => one.day }, availability(), ...rates<(typeof data.days)[number]>(ofDay),
      ...(["required", "retained", "unknown"] as const).map((key) => measure<(typeof data.days)[number]>(key))]} />
  </CardContent></Card>;

  const pareto = <Card><CardHeader><CardTitle className="text-base">{t("report.pareto")}</CardTitle></CardHeader>
    <CardContent className="space-y-3"><p className="text-xs text-muted-foreground">{t("report.paretoHelp")}</p>
      <LedgerList<(typeof causes)[number]> id="downtime-report-causes" label={t("report.pareto")} empty={t("report.noCause")} rows={causes} rowKey={(one) => one.key} onRow={(one) => setCause(one)}
        tools={(shown) => rights.export && <ExportMenu variant="outline" size="sm" disabled={shown.length === 0} data-testid="dt-export-causes" onPick={(format) => exportCauses(format, shown)}>{t("report.exportCauses")}</ExportMenu>}
        columns={[
          { key: "reason", label: t("report.columns.reason"), kind: "primary", text: causeName,
            cell: (one) => <Button variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={(event) => { event.stopPropagation(); setCause(one); }}>{causeName(one)}</Button> },
          { key: "timeElement", label: t("report.columns.timeElement"), filter: "values", text: (one) => t(`master.elements.${one.time_element}`) },
          { key: "minutes", label: t("report.columns.minutes"), cellClassName: "min-w-40", text: (one) => duration(one.minutes), sort: (one) => one.minutes,
            cell: (one) => <span className="flex items-center gap-2 tabular-nums"><span aria-hidden className="hidden h-3 flex-1 md:block"><span className="block h-3 min-w-px rounded-r bg-primary" style={{ width: `${one.width}%` }} /></span>{duration(one.minutes)}</span> },
          { key: "minor", label: t("report.columns.minor"), headClassName: "text-right", cellClassName: right, text: (one) => duration(one.minor_minutes), sort: (one) => one.minor_minutes },
          { key: "share", label: t("report.columns.share"), headClassName: "text-right", cellClassName: right, text: (one) => percentText(Number(one.share.toFixed(1))), sort: (one) => one.share },
          { key: "cumulative", label: t("report.columns.cumulative"), headClassName: "text-right", cellClassName: right, text: (one) => percentText(Number(one.cumulative.toFixed(1))), sort: (one) => one.cumulative },
          { key: "stops", label: t("report.columns.stops"), headClassName: "text-right", cellClassName: right, text: (one) => String(one.stops), sort: (one) => one.stops }]} /></CardContent></Card>;

  return <section aria-label={t("report.title")} className="space-y-4">
    {filters}
    <p className="text-sm"><strong>{t("report.provisional")}</strong> · {t("report.scope", { from: day(data.from), to: day(data.to),
      at: formatDateTime(data.as_of) })}</p>
    <div className={`grid gap-3 sm:grid-cols-2 ${data.line_totals ? "lg:grid-cols-3" : "lg:grid-cols-4"}`}>{cards.map(([key, value, help, to]) => <Card key={key} data-testid={`dt-kpi-${key}`}>
      <CardHeader className="pb-1"><CardTitle className="text-sm">{t(`report.cards.${key}`)}</CardTitle></CardHeader>
      <CardContent>{to ? <Link to={to} aria-label={`${t(`report.cards.${key}`)} : ${value}`} className="inline-flex items-center text-2xl font-bold underline-offset-4 hover:underline max-md:min-h-11">{value}</Link> : <strong className="text-2xl">{value}</strong>}
        <p className="text-xs text-muted-foreground">{help}</p></CardContent></Card>)}</div>
    {view === "overview" ? <>
      <Todo tenant={tenant} filter={filter} open={register.data?.open} toQualify={register.data?.to_qualify} review={register.data?.to_review} noShift={register.data?.lines_without_shift.length} noBottleneck={register.data?.lines_without_bottleneck.length} unknown={register.data && count("UNKNOWN")} oee={oee?.issues_total ?? 0} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {register.data && <span>{t("report.states", { running: count("RUNNING"), stopped: count("STOPPED"), unknown: count("UNKNOWN") })}</span>}
        <Button size="sm" variant="outline" asChild><Link to="/downtime/control">{t("report.toControl")}</Link></Button>
        <Button size="sm" variant="outline" asChild><Link to="/downtime/reporting">{t("report.toReport")}</Link></Button></div>
      {byLine}{byPoint}</>
      : <PartTabs label={t("report.nav")} value={params.get("tab") ?? "availability"} onValueChange={(tab) => setParams({ tab }, { replace: true })} tabs={[
        { key: "availability", label: t("report.byPoint"), content: byPoint }, { key: "lines", label: t("lines.title"), content: byLine }, { key: "causes", label: t("report.pareto"), content: pareto }, { key: "trend", label: t("report.trend"), content: trend }]} />}

    {cause && <DowntimeSheet title={causeName(cause)} description={t("report.contributionsHelp")} busy={false} onClose={() => setCause(undefined)}>
      {contributions.isPending && <p role="status">{t("loading")}</p>}
      <LoadError query={contributions} />
      {contributions.data && <><p className="text-sm font-medium">{t("report.contributionsTotal", { total: contributions.data.total, minutes: duration(contributions.data.minutes) })}</p>
        <LedgerList<(typeof contributions.data.stops)[number]> id="downtime-report-contributions" label={t("report.contributions")} empty={t("stops.empty")} rows={contributions.data.stops} rowKey={(stop) => stop.id} onRow={(stop) => setOpened(stop.id)} columns={[
          { key: "number", label: t("stops.columns.number"), kind: "primary", text: (stop) => stop.number, cell: (stop) => <Button variant="link" className="h-auto p-0" onClick={(event) => { event.stopPropagation(); setOpened(stop.id); }}>{stop.number}</Button> },
          text("point", t("stops.columns.point"), (stop) => `${stop.line_code} · ${stop.point_code}`),
          { key: "start", label: t("stops.columns.start"), text: (stop) => showSiteTime(stop.started), sort: (stop) => stop.started },
          { key: "end", label: t("stops.columns.end"), text: (stop) => showSiteTime(stop.ended), sort: (stop) => stop.ended },
          { key: "minutes", label: t("stops.columns.minutes"), cellClassName: "whitespace-nowrap tabular-nums", text: (stop) => duration(stop.minutes), sort: (stop) => stop.minutes }]} />
        {contributions.data.total > contributions.data.stops.length && <p className="text-sm">{t("report.contributionsLimit", { shown: contributions.data.stops.length })}</p>}</>}
      {opened && <DowntimeStopPanel key={opened} tenant={tenant} id={opened} rights={rights} reasons={master.data?.reasons ?? []} onClose={() => setOpened(undefined)} />}
    </DowntimeSheet>}
  </section>;
}

/** Ce qui attend quelqu'un, en un regard ; chaque ligne ouvre la liste filtrée. */
function Todo({ tenant, filter, open, toQualify, review, noShift, noBottleneck, unknown, oee }: { tenant: string; filter: ReportFilter; open?: number; toQualify?: number; review?: number; noShift?: number; noBottleneck?: number; unknown?: number; oee: number }) {
  const { t } = useTranslation("downtime");
  const shifts = useDowntimeShifts(tenant, { from: filter.from, to: filter.to, line_id: "", status: "" }).data;
  const revise = useOfficialReports(tenant, "", 1).data?.to_revise;
  const planned = useDowntimePlans(tenant, plannedPeriod()).data?.late;
  const ended = shifts?.shifts.filter((row) => row.status === "OPEN" && row.ended).length;
  const items = [["open", open, "/downtime/transactions?situation=open"], ["qualify", toQualify, "/downtime/transactions?situation=qualify"], ["review", review, "/downtime/transactions?situation=review"], ["unknown", unknown, "/downtime/control?tab=points"],
    ["noShift", noShift, "/downtime/control?tab=points"], ["noBottleneck", noBottleneck, "/downtime/master-data?tab=points"], ["planned", planned, "/downtime/transactions?situation=planned"], ["oee", oee, "/downtime/control?tab=oee"],
    ["submit", ended, "/downtime/control?tab=shifts"], ["returned", shifts?.counts.RETURNED, "/downtime/shifts?status=RETURNED"], ["approve", shifts?.counts.SUBMITTED, "/downtime/shifts?status=SUBMITTED"],
    ["revise", revise, "/downtime/reporting?tab=official&status=TO_REVISE"]] as const;
  const waiting = items.filter(([, count]) => count);
  return <Card><CardHeader className="pb-2"><CardTitle className="text-base">{t("todo.title")}</CardTitle></CardHeader><CardContent>
    {items.every(([, count]) => count !== undefined) && waiting.length === 0 ? <p className="text-sm">{t("todo.none")}</p>
      : <ul aria-label={t("todo.title")} className="divide-y text-sm">{waiting.map(([key, count, to]) => <li key={key}><Link to={to} className="flex min-h-11 items-center justify-between gap-3 hover:underline"><span>{t(`todo.${key}`)}</span><strong className="tabular-nums">{count}</strong></Link></li>)}</ul>}
  </CardContent></Card>;
}
