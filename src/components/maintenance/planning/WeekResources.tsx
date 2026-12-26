import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { LoadColumns, RankedBars } from "@/components/charts/lazy";
import { ExportButtons } from "@/components/ExportButtons";
import { FieldSelect, formatDate, formatHours, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { LinesTable } from "@/components/maintenance/common/lines";
import { usePaged } from "@/components/maintenance/common/lists";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { formatNumber, getFormatLocale } from "@/lib/locale-format";
import type { MaintenanceSetup } from "@/lib/maintenance";
import { LOAD_CLASS, LoadLegend, loadText, useLoadFloor } from "@/components/maintenance/planning/LoadLegend";
import { addDaysIso, calendarPeriod, isoWeek, loadLevel, type LoadLevel } from "@/lib/maintenance-gantt";
import { dayOverload, personTotals, weekTotals, type PersonDay, type WeekPending, type WeekPerson, type WeekResources as Week } from "@/lib/maintenance-week";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:week.${key}`, vars);
const monday = (day: string) => calendarPeriod(day, "week").from;
const pct = (n: number | null) => (n === null ? "—" : `${formatNumber(n, { maximumFractionDigits: 1 })} %`);
const hours = (n: number) => (Number(n) > 0 ? formatHours(n) : "—");
const right = { headClassName: "md:text-right", cellClassName: "whitespace-nowrap md:text-right" };
const weekday = (day: string) => `${new Intl.DateTimeFormat(getFormatLocale(), { weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`))} ${day.slice(8)}/${day.slice(5, 7)}`;

/**
 * Semaine des ressources (V500), tirée du planning hebdomadaire de l'atelier : ce qui est disponible, prévu, terminé et
 * ajouté chaque jour, qui travaille quand, ce qui n'est pas fait, et pourquoi des ordres ont été reportés.
 */
export function WeekResources({ tenantId, setup, centers, canExport, onOpenOrder }: {
  tenantId: string; setup: MaintenanceSetup; centers: { id: string; code: string; name: string }[]; canExport: boolean; onOpenOrder: (id: string) => void;
}) {
  const [week, setWeek] = useState(() => monday(setup.today));
  const [center, setCenter] = useState("");
  const query = useMaintenanceRead<Week>(tenantId, "read_week_resources", { week, work_center_id: center || null }, true, true);
  const low = useLoadFloor(tenantId);
  const data = query.data, total = data && weekTotals(data.days);
  const level = total ? loadLevel(total.planned, total.available, low) : "none";
  return <div className="space-y-4" data-testid="eam-week">
    <Card><CardContent className="flex flex-wrap items-end gap-3 pt-6">
      <Button type="button" size="icon" variant="outline" className="max-md:size-11" aria-label={t("previous")} onClick={() => setWeek(addDaysIso(week, -7))}><ChevronLeft className="size-4" aria-hidden /></Button>
      <div className="w-44"><TextField id="eam-week-day" type="date" label={t("week_n", { n: isoWeek(week) })} value={week} onChange={(v) => { if (v) setWeek(monday(v)); }} /></div>
      <Button type="button" size="icon" variant="outline" className="max-md:size-11" aria-label={t("next")} onClick={() => setWeek(addDaysIso(week, 7))}><ChevronRight className="size-4" aria-hidden /></Button>
      <Button type="button" variant="outline" className="max-md:min-h-11" onClick={() => setWeek(monday(setup.today))}>{t("this_week")}</Button>
      <div className="w-64 max-w-full"><FieldSelect id="eam-week-center" label={tr("maintenance:ui.center")} value={center} onChange={setCenter} placeholder={tr("maintenance:ui.all")}
        options={centers.map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))} /></div>
      {data && <p className="text-sm text-muted-foreground md:pb-2" data-testid="eam-week-range">{formatDate(data.from)} → {formatDate(data.to)}</p>}
    </CardContent></Card>
    <LoadError query={query} />
    {!data || !total ? query.isPending && <p className="text-sm text-muted-foreground">{tr("maintenance:planning.chargement")}</p> : <>
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Figure label={t("load")} value={pct(total.load)} hint={t("load_hint", { planned: formatHours(total.planned), available: formatHours(total.available) })}
          goal={loadText(level, low)} level={level} />
        <Figure label={t("completed")} value={pct(total.completed)} hint={t("completed_hint", { done: formatHours(total.done), planned: formatHours(total.planned) })} />
        <Figure label={t("extra")} value={pct(total.unplanned)} hint={t("extra_hint", { extra: formatHours(total.extra), actual: formatHours(total.actual) })} />
        <Figure label={t("unassigned")} value={formatHours(data.unassigned)} hint={t("unassigned_hint")} />
      </dl>
      <LoadLegend low={low} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="min-w-0"><CardHeader><CardTitle>{t("by_day")}</CardTitle></CardHeader>
          <CardContent>
            {total.available > 0 || total.planned > 0 ? <ChartFrame id="eam-chart-week" label={t("by_day")}>
              <LoadColumns loadLabel={t("planned")} overLabel={tr("maintenance:load.over")} capacityLabel={t("available")} format={formatHours}
                rows={data.days.map((d) => ({ key: d.day, label: weekday(d.day), title: formatDate(d.day), load: Number(d.planned), capacity: Number(d.available) }))} /></ChartFrame>
              : <p className="text-sm text-muted-foreground">{t("no_day")}</p>}
          </CardContent></Card>
        <Card className="min-w-0"><CardHeader><CardTitle>{t("reasons")}</CardTitle></CardHeader>
          <CardContent>{data.reasons.length === 0 ? <p className="text-sm text-muted-foreground">{t("reasons_none")}</p>
            : <ChartFrame id="eam-chart-week-reasons" label={t("reasons")} note={t("reasons_note")}><RankedBars valueLabel={t("orders")} format={(v) => formatNumber(v)} axisWidth={160}
              rows={data.reasons.map((r) => ({ key: r.label ?? "", label: r.label ?? t("no_reason"), value: Number(r.orders) }))} /></ChartFrame>}</CardContent></Card>
      </div>
      <Card><CardContent className="pt-6">
        <LinesTable label={t("by_day")} testId="eam-week-days" empty={t("no_day")}
          columns={[{ label: t("day"), primary: true }, ...["available", "planned", "done", "actual", "extra_short"].map((k) => ({ label: t(k), numeric: true }))]}
          rows={data.days.map((d) => ({ key: d.day, cells: [weekday(d.day), hours(d.available), hours(d.planned), hours(d.done), hours(d.actual), hours(d.extra)] }))}
          total={[tr("maintenance:ui.total"), hours(total.available), hours(total.planned), hours(total.done), hours(total.actual), hours(total.extra)]} />
      </CardContent></Card>
      <People key={week} week={data} canExport={canExport} />
      <Pending rows={data.pending} canExport={canExport} onOpenOrder={onOpenOrder} />
    </>}
  </div>;
}

function Figure({ label, value, hint, goal, level = "none" }: { label: string; value: string; hint: string; goal?: string; level?: LoadLevel }) {
  return <Card><CardContent className="space-y-1 pt-6">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className={cn("text-2xl font-semibold tabular-nums", level === "over" && "text-destructive")}>{value}</dd>
    <dd className="text-xs text-muted-foreground">{hint}</dd>{goal && <dd className={cn("w-fit rounded-sm text-xs font-medium", level !== "none" && "px-2 py-0.5", LOAD_CLASS[level])}>{goal}</dd>}
  </CardContent></Card>;
}

const dayText = (d: PersonDay) => (Number(d.planned) > 0 ? `${formatHours(d.planned)}${d.capacity === null ? "" : ` / ${formatHours(d.capacity)}`}`
  : d.capacity !== null && Number(d.capacity) > 0 ? `0 h / ${formatHours(d.capacity)}` : d.state === "unknown" ? "—" : tr(`maintenance:crews.state_${d.state}`));

/** Une ligne par personne, une colonne par jour : prévu sur présence, et le réalisé dessous. */
function People({ week, canExport }: { week: Week; canExport: boolean }) {
  const grid = useGrid<WeekPerson>("week-people", [
    { key: "name", label: t("person"), kind: "primary", text: (p) => p.name, cell: (p) => <>{p.name}{!p.in_crew && <span className="block text-xs font-normal text-muted-foreground">{t("no_crew")}</span>}</> },
    ...week.days.map((d, i) => ({ key: `d${i}`, label: weekday(d.day), text: (p: WeekPerson) => dayText(p.days[i]), sort: (p: WeekPerson) => Number(p.days[i].planned),
      cellClassName: "whitespace-nowrap", cell: (p: WeekPerson) => { const x = p.days[i], over = dayOverload(x); return <>
        <span className={over ? "font-semibold text-destructive" : Number(x.planned) > 0 ? "font-medium" : "text-muted-foreground"} title={over ? t("overload") : undefined}>{dayText(x)}{over && <span className="sr-only"> {t("overload")}</span>}</span>
        {Number(x.actual) > 0 && <span className="block text-xs text-muted-foreground">{t("actual_n", { hours: formatHours(x.actual) })}</span>}</>; } })),
    { key: "total", label: tr("maintenance:ui.total"), ...right, sort: (p) => personTotals(p).planned, text: (p) => { const x = personTotals(p); return `${formatHours(x.planned)} / ${formatHours(x.capacity)}`; } },
  ], week.people);
  const paged = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
      <div className="space-y-1"><CardTitle>{t("people")}</CardTitle><p className="text-sm text-muted-foreground">{t("people_help")}</p></div>
      <ExportButtons label={tr("maintenance:transactions.exporter")} filename="semaine-par-personne" disabled={!canExport}
        rows={grid.rows.map((p) => ({ person: p.name, ...Object.fromEntries(p.days.map((d, i) => [`d${i}`, dayText(d)])), planned: personTotals(p).planned, capacity: personTotals(p).capacity, actual: personTotals(p).actual }) as Record<string, string | number>)}
        columns={[{ key: "person", header: t("person") }, ...week.days.map((d, i) => ({ key: `d${i}`, header: weekday(d.day) })),
          { key: "planned", header: `${t("planned")} (h)` }, { key: "capacity", header: `${t("available")} (h)` }, { key: "actual", header: `${t("actual")} (h)` }]} />
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <GridStatus grid={grid} />{paged.search}
      <Table aria-label={t("people")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>{paged.rows.map((p) => <TableRow key={p.id}>{grid.cells(p)}</TableRow>)}<GridNoMatch grid={grid} />
          {week.people.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t("people_none")}</TableCell></TableRow>}</TableBody>
      </Table>{paged.bar}
    </CardContent>
  </Card>;
}

/** Ce qui était prévu avant aujourd'hui et n'est pas terminé : la liste à reprendre en réunion de planning. */
function Pending({ rows, canExport, onOpenOrder }: { rows: WeekPending[]; canExport: boolean; onOpenOrder: (id: string) => void }) {
  const grid = useGrid<WeekPending>("week-pending", [
    { key: "order", label: t("order"), kind: "primary", text: (o) => `${o.number} ${o.title}`, sort: (o) => o.number, cell: (o) => <>
      <button type="button" className="font-mono text-xs text-primary underline-offset-2 hover:underline max-md:min-h-11" onClick={() => onOpenOrder(o.order_id)}>{o.number}</button><div className="font-normal">{o.title}</div></> },
    { key: "operation", label: tr("maintenance:ui.operation"), wide: true, text: (o) => `${o.seq}. ${o.description}` },
    { key: "day", label: t("planned_on"), text: (o) => formatDate(o.day), sort: (o) => o.day },
    { key: "center", label: tr("maintenance:ui.center"), filter: "values", text: (o) => o.center ?? "—" },
    { key: "person", label: t("person"), filter: "values", text: (o) => o.person ?? tr("maintenance:technicians.unassigned") },
    { key: "hours", label: t("planned"), text: (o) => formatHours(o.hours), sort: (o) => Number(o.hours), ...right },
  ], rows);
  const paged = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0"><CardTitle>{t("pending")}</CardTitle>
      <ExportButtons label={tr("maintenance:transactions.exporter")} filename="operations-non-terminees" disabled={!canExport}
        rows={grid.rows.map((o) => ({ number: o.number, title: o.title, operation: `${o.seq}. ${o.description}`, day: formatDate(o.day), center: o.center ?? "", person: o.person ?? "", hours: Number(o.hours) }))}
        columns={[{ key: "number", header: t("order") }, { key: "title", header: tr("maintenance:transactions.objet") }, { key: "operation", header: tr("maintenance:ui.operation") }, { key: "day", header: t("planned_on") },
          { key: "center", header: tr("maintenance:ui.center") }, { key: "person", header: t("person") }, { key: "hours", header: `${t("planned")} (h)` }]} /></CardHeader>
    <CardContent className="overflow-x-auto">
      <GridStatus grid={grid} />{paged.search}
      <Table aria-label={t("pending")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>{paged.rows.map((o) => <TableRow key={o.id}>{grid.cells(o)}</TableRow>)}<GridNoMatch grid={grid} />
          {rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t("pending_none")}</TableCell></TableRow>}</TableBody>
      </Table>{paged.bar}
    </CardContent>
  </Card>;
}
