import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DowntimeStopPanel } from "@/components/downtime/DowntimeStopPanel";
import { ExportMenu } from "@/components/ExportMenu";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { useDowntimeContributions, useDowntimeReport } from "@/hooks/use-downtime-report";
import { useDowntimeRegister } from "@/hooks/use-downtime-stops";
import { availabilityText, lastSevenDays, paretoRows, percentText, type DowntimeCause, type DowntimeMeasures, type ReportFilter } from "@/lib/downtime-report";
import { duration, showSiteTime, type DowntimeRights } from "@/lib/downtime-stops";
import { formatDate, formatDateTime } from "@/lib/locale-format";
import { exportTable, type ExportFormat } from "@/lib/table-export";

const DowntimeTrend = lazy(() => import("@/components/downtime/DowntimeTrend"));
const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";
const EVERYTHING = { status: "", point_id: "", from: "", to: "", to_qualify: false };
const MEASURES = ["required", "retained", "minor", "scheduled", "flow", "unknown"] as const;

/** Indicateurs provisoires (V434) : les sept derniers jours au tableau de bord, période et filtres au rapport. */
export function DowntimeReport({ tenant, view, rights }: { tenant: string; view: "overview" | "reporting"; rights: DowntimeRights }) {
  const { t, i18n } = useTranslation("downtime");
  const [filter, setFilter] = useState(() => lastSevenDays());
  const [cause, setCause] = useState<DowntimeCause>();
  const [opened, setOpened] = useState<string>();
  const report = useDowntimeReport(tenant, filter);
  const master = useDowntimeMaster(tenant);
  const register = useDowntimeRegister(tenant, EVERYTHING, 0);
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
    <div role="alert" className="space-y-2"><p>{report.error?.message}</p><Button variant="outline" onClick={() => void report.refetch()}>{t("retry")}</Button></div></section>;
  if (data.points.length === 0 && view === "overview") return <section aria-label={t("report.title")}><p>{t("stops.noPoint")}</p></section>;

  const causes = paretoRows(data.pareto);
  const computable = data.points.filter((point) => point.status === "ok").length;
  const count = (state: string) => (register.data?.points ?? []).filter((point) => point.state === state).length;
  const period = `${day(data.from)} – ${day(data.to)} · ${t("report.provisional")}`;
  const file = (name: string) => `downtime-${name}-${data.from}-${data.to}`;
  const exportPoints = (format: ExportFormat) => {
    const row = (measures: DowntimeMeasures, site: string, line: string, point: string, stops: number) => ({ from: data.from, to: data.to, site, line, point, stops,
      required: measures.required, retained: measures.retained, minor: measures.minor, scheduled: measures.scheduled, flow: measures.flow, unknown: measures.unknown,
      coverage: measures.coverage ?? "", availability: measures.availability ?? t("notCalculable"),
      availabilityLow: measures.availability_low ?? "", availabilityHigh: measures.availability_high ?? "", figure: `${t("report.provisional")} · ${why(measures)}` });
    const rows = [...data.points.map((point) => row(point, point.site_code, point.line_code, `${point.code} · ${point.name}`, point.stops)),
      row(data.totals, "", "", t("report.total"), data.counts.active)];
    const keys = ["from", "to", "site", "line", "point", "stops", ...MEASURES, "coverage", "availability", "availabilityLow", "availabilityHigh", "figure"] as const;
    exportTable<(typeof rows)[number]>(format, rows, keys.map((key) => ({ key, header: t(`report.columns.${key}`) })), file("availability"), `${t("report.byPoint")} · ${period}`);
  };
  const exportCauses = (format: ExportFormat) => {
    const rows = causes.map((one) => ({ from: data.from, to: data.to, reason: causeName(one), category: one.category ?? "", timeElement: t(`master.elements.${one.time_element}`),
      stops: one.stops, minutes: one.minutes, minor: one.minor_minutes, share: Number(one.share.toFixed(2)), cumulative: Number(one.cumulative.toFixed(2)), figure: t("report.provisional") }));
    const keys = ["from", "to", "reason", "category", "timeElement", "stops", "minutes", "minor", "share", "cumulative", "figure"] as const;
    exportTable<(typeof rows)[number]>(format, rows, keys.map((key) => ({ key, header: t(`report.columns.${key}`) })), file("causes"), `${t("report.pareto")} · ${period}`);
  };
  const cards = [
    ["availability", availabilityText(data.totals, t), why(data.totals)],
    ["required", duration(data.totals.required), t(data.rules.exclude_scheduled ? "report.requiredHelp" : "report.requiredAllHelp")],
    ["retained", duration(data.totals.retained), t("report.minorHelp", { minutes: duration(data.totals.minor), limit: data.rules.minor_stop_minutes })],
    ["unknown", duration(data.totals.unknown), t("report.pointsComputable", { n: computable, total: data.points.length })],
    ["started", String(data.counts.started), t("report.activeHelp", { active: data.counts.active, ended: data.counts.ended })],
    ["open", String(data.counts.open), t("report.nowHelp")],
    ["to_qualify", String(data.counts.to_qualify), t("report.toQualifyHelp")],
    ["mean", data.counts.mean_minutes === null ? t("notCalculable") : duration(Math.round(data.counts.mean_minutes)), t("report.meanHelp")],
  ];
  const right = "whitespace-nowrap text-right tabular-nums";

  return <section aria-label={t("report.title")} className="space-y-4">
    {filters}
    <p className="text-sm"><strong>{t("report.provisional")}</strong> · {t("report.scope", { from: day(data.from), to: day(data.to),
      at: formatDateTime(data.as_of) })}</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{cards.map(([key, value, help]) => <Card key={key} data-testid={`dt-kpi-${key}`}>
      <CardHeader className="pb-1"><CardTitle className="text-sm">{t(`report.cards.${key}`)}</CardTitle></CardHeader>
      <CardContent><strong className="text-2xl">{value}</strong><p className="text-xs text-muted-foreground">{help}</p></CardContent></Card>)}</div>
    {view === "overview" && <div className="flex flex-wrap items-center gap-3 text-sm">
      {register.data && <span>{t("report.states", { running: count("RUNNING"), stopped: count("STOPPED"), unknown: count("UNKNOWN") })}</span>}
      <Button size="sm" variant="outline" asChild><Link to="/downtime/control">{t("report.toControl")}</Link></Button>
      <Button size="sm" variant="outline" asChild><Link to="/downtime/reporting">{t("report.toReport")}</Link></Button></div>}

    <Card><CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2"><CardTitle className="text-base">{t("report.byPoint")}</CardTitle>
      {view === "reporting" && <ExportMenu variant="outline" disabled={data.points.length === 0} data-testid="dt-export-points" onPick={exportPoints}>{t("report.exportPoints")}</ExportMenu>}</CardHeader>
      <CardContent><Table aria-label={t("report.byPoint")} mobileColumns={[{ label: t("report.columns.point"), kind: "primary" }, { label: t("report.columns.availability") },
        { label: t("report.columns.coverage") }, ...MEASURES.map((key) => ({ label: t(`report.columns.${key}`) })), { label: t("report.columns.stops") }]}>
        <TableHeader><TableRow><TableHead>{t("report.columns.point")}</TableHead>{(["availability", "coverage", ...MEASURES, "stops"] as const)
          .map((key) => <TableHead key={key} className="text-right">{t(`report.columns.${key}`)}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{data.points.map((point) => <TableRow key={`${point.id}:${point.line_code}`}>
          <TableCell><Link className="text-primary underline-offset-4 hover:underline" to={`/downtime/transactions?point=${point.id}`}>{point.line_code} · {point.code}</Link></TableCell>
          <TableCell className={`font-medium ${right}`}>{availabilityText(point, t)}</TableCell><TableCell className={right}>{point.coverage === null ? "—" : percentText(point.coverage)}</TableCell>
          {MEASURES.map((key) => <TableCell key={key} className={right}>{duration(point[key])}</TableCell>)}<TableCell className={right}>{point.stops}</TableCell>
        </TableRow>)}</TableBody></Table></CardContent></Card>

    {view === "reporting" && <>
      <Card><CardHeader><CardTitle className="text-base">{t("report.trend")}</CardTitle></CardHeader><CardContent className="space-y-3">
        {data.days.some((one) => one.availability_low !== null)
          ? <Suspense fallback={<div className="h-[260px]" />}><DowntimeTrend days={data.days} label={t("report.columns.availability")} rangeLabel={t("report.rangeLabel")} showDay={day} /></Suspense>
          : <p className="text-sm">{t("report.noTrend")}</p>}
        <p className="text-xs text-muted-foreground">{t("report.trendHelp")}</p>
        {data.days.length > 0 && <details><summary className="cursor-pointer text-sm">{t("report.dayTable")}</summary><Table aria-label={t("report.trend")} mobileColumns={[{ label: t("report.columns.day"), kind: "primary" },
          ...(["availability", "required", "retained", "unknown"] as const).map((key) => ({ label: t(`report.columns.${key}`) }))]}>
          <TableHeader><TableRow><TableHead>{t("report.columns.day")}</TableHead>{(["availability", "required", "retained", "unknown"] as const)
            .map((key) => <TableHead key={key} className="text-right">{t(`report.columns.${key}`)}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{data.days.map((one) => <TableRow key={one.day}><TableCell>{day(one.day)}</TableCell><TableCell className={right}>{availabilityText(one, t)}</TableCell>
            {(["required", "retained", "unknown"] as const).map((key) => <TableCell key={key} className={right}>{duration(one[key])}</TableCell>)}</TableRow>)}</TableBody></Table></details>}
      </CardContent></Card>

      <Card><CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2"><CardTitle className="text-base">{t("report.pareto")}</CardTitle>
        <ExportMenu variant="outline" disabled={causes.length === 0} data-testid="dt-export-causes" onPick={exportCauses}>{t("report.exportCauses")}</ExportMenu></CardHeader>
        <CardContent className="space-y-3">{causes.length === 0 ? <p className="text-sm">{t("report.noCause")}</p> : <>
          <p className="text-xs text-muted-foreground">{t("report.paretoHelp")}</p>
          <Table aria-label={t("report.pareto")} mobileColumns={[{ label: t("report.columns.reason"), kind: "primary" }, { label: t("report.columns.timeElement") },
            { label: t("report.columns.minutes") }, { label: t("report.columns.minor") }, { label: t("report.columns.share") }, { label: t("report.columns.cumulative") }, { label: t("report.columns.stops") }]}>
            <TableHeader><TableRow><TableHead>{t("report.columns.reason")}</TableHead><TableHead>{t("report.columns.timeElement")}</TableHead><TableHead>{t("report.columns.minutes")}</TableHead>
              {(["minor", "share", "cumulative", "stops"] as const).map((key) => <TableHead key={key} className="text-right">{t(`report.columns.${key}`)}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{causes.map((one) => <TableRow key={one.key}>
              <TableCell><Button variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={() => setCause(one)}>{causeName(one)}</Button></TableCell>
              <TableCell>{t(`master.elements.${one.time_element}`)}</TableCell>
              <TableCell className="min-w-40"><span className="flex items-center gap-2 tabular-nums"><span aria-hidden className="hidden h-3 flex-1 md:block">
                <span className="block h-3 min-w-px rounded-r bg-primary" style={{ width: `${one.width}%` }} /></span>{duration(one.minutes)}</span></TableCell>
              <TableCell className={right}>{duration(one.minor_minutes)}</TableCell><TableCell className={right}>{percentText(Number(one.share.toFixed(1)))}</TableCell>
              <TableCell className={right}>{percentText(Number(one.cumulative.toFixed(1)))}</TableCell><TableCell className={right}>{one.stops}</TableCell>
            </TableRow>)}</TableBody></Table></>}</CardContent></Card>
    </>}

    <Sheet open={Boolean(cause) && !opened} onOpenChange={(open) => { if (!open) setCause(undefined); }}>
      <SheetContent className="w-full space-y-4 sm:max-w-3xl">
        <SheetHeader><SheetTitle>{cause && causeName(cause)}</SheetTitle><SheetDescription>{t("report.contributionsHelp")}</SheetDescription></SheetHeader>
        {contributions.isPending && <p role="status">{t("loading")}</p>}
        {contributions.isError && <p role="alert" className="text-destructive">{contributions.error.message}</p>}
        {contributions.data && <><p className="text-sm font-medium">{t("report.contributionsTotal", { total: contributions.data.total, minutes: duration(contributions.data.minutes) })}</p>
          <Table aria-label={t("report.contributions")} mobileColumns={(["number", "point", "start", "end", "minutes"] as const)
            .map((key, index) => ({ label: t(`stops.columns.${key}`), ...(index === 0 && { kind: "primary" as const }) }))}><TableHeader><TableRow>{(["number", "point", "start", "end", "minutes"] as const)
            .map((key) => <TableHead key={key}>{t(`stops.columns.${key}`)}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{contributions.data.stops.map((stop) => <TableRow key={stop.id}>
              <TableCell><Button variant="link" className="h-auto p-0" onClick={() => setOpened(stop.id)}>{stop.number}</Button></TableCell>
              <TableCell>{stop.line_code} · {stop.point_code}</TableCell><TableCell>{showSiteTime(stop.started, i18n.language)}</TableCell>
              <TableCell>{showSiteTime(stop.ended, i18n.language)}</TableCell><TableCell className="whitespace-nowrap tabular-nums">{duration(stop.minutes)}</TableCell></TableRow>)}</TableBody></Table>
          {contributions.data.total > contributions.data.stops.length && <p className="text-sm">{t("report.contributionsLimit", { shown: contributions.data.stops.length })}</p>}</>}
      </SheetContent></Sheet>
    {opened && <DowntimeStopPanel key={opened} tenant={tenant} id={opened} rights={rights} reasons={master.data?.reasons ?? []} onClose={() => setOpened(undefined)} />}
  </section>;
}
