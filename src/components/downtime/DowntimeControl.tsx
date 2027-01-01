import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { NOTE_LINK, PointStatus, Refreshing, ShiftStatusBadge, StopStatus, Truncated, useDowntimeAction } from "@/components/downtime/common";
import { DowntimeChecks } from "@/components/downtime/DowntimeChecks";
import { DowntimeDeclaration } from "@/components/downtime/DowntimeDeclaration";
import { DowntimeOeeControl } from "@/components/downtime/DowntimeOeeControl";
import { DowntimePlanned } from "@/components/downtime/DowntimePlanned";
import { LedgerList, text } from "@/components/ledger-grid";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PartTabs } from "@/components/maintenance/orders/LineTabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { useDowntimeShifts } from "@/hooks/use-downtime-shifts";
import { NO_FILTER, plannedPeriod, useDowntimeGaps, useDowntimePlans, useDowntimeRegister } from "@/hooks/use-downtime-stops";
import { lastSevenDays } from "@/lib/downtime-report";
import { awaits, shiftAddress, statusText, todoText, type ShiftRow } from "@/lib/downtime-shifts";
import { duration, noticeLabel, showSiteTime, type DowntimeGap, type DowntimePointState, type DowntimeRights, type DowntimeStop } from "@/lib/downtime-stops";
import { formatDate, localIsoDate } from "@/lib/locale-format";

const TODO = { ...NO_FILTER, todo: true };
const LINK = "text-primary underline-offset-4 hover:underline";

/** Contrôle : l'état des points, puis ce qui bloque les chiffres. Chaque ligne mène à la pièce. */
export function DowntimeControl({ tenant, rights }: { tenant: string; rights: DowntimeRights }) {
  const { t } = useTranslation("downtime");
  const [params, setParams] = useSearchParams();
  const [week, setWeek] = useState(() => { const { from, to } = lastSevenDays(); return { from, to, line_id: "", status: "" }; });
  const [month, setMonth] = useState(() => ({ from: localIsoDate(new Date(Date.now() - 30 * 86_400_000)), to: localIsoDate() }));
  const gaps = useDowntimeGaps(tenant, month);
  const [declared, setDeclared] = useState<string>();
  const [checked, setChecked] = useState<string>();
  const register = useDowntimeRegister(tenant, TODO);
  const shifts = useDowntimeShifts(tenant, week);
  const plans = useDowntimePlans(tenant, plannedPeriod());
  const master = useDowntimeMaster(tenant);
  const { busy, run } = useDowntimeAction(tenant);
  const points = register.data?.points ?? [], stops = register.data?.stops ?? [], waiting = shifts.data?.shifts.filter(awaits) ?? [];

  const state = (point: DowntimePointState) => <Card key={point.id} data-testid={`dt-state-${point.code}`}>
    <CardHeader className="pb-2"><CardTitle className="text-base">{point.code} · {point.name}</CardTitle></CardHeader>
    <CardContent className="space-y-2 text-sm">
      <p className="flex flex-wrap items-center gap-2 font-semibold"><PointStatus state={point.state} />{point.open_stop}</p>
      <p className="text-muted-foreground">{point.state === "UNKNOWN" ? t("stops.unknownHelp") : t("stops.since", { at: showSiteTime(point.state_since) })}</p>
      <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-11">
        {rights.observe && point.state !== "STOPPED" && <Button size="sm" variant="outline" disabled={busy} aria-label={t("stops.confirmRunningOf", { code: point.code })}
          onClick={() => void run(() => downtimeStopRequest(tenant, "confirm_running", { point_id: point.id }), t("done.confirm_running"), point.code)}>{t("stops.confirmRunning")}</Button>}
        {rights.declare && point.state !== "STOPPED" && <Button size="sm" disabled={busy} aria-label={t("stops.declareOf", { code: point.code })} onClick={() => setDeclared(point.id)}>{t("stops.declare")}</Button>}
        <Button size="sm" variant="ghost" aria-label={t("checks.openOf", { code: point.code })} onClick={() => setChecked(point.id)}>{t("checks.open")}</Button>
      </div>
    </CardContent></Card>;

  return <section aria-label={t("stops.pointsTitle")} className="space-y-4">
    <LoadError query={register} />
    {register.isPending && <p role="status">{t("loading")}</p>}
    {register.data && <PartTabs label={t("control.nav")} value={params.get("tab") ?? "points"} onValueChange={(tab) => setParams({ tab }, { replace: true })} tabs={[
      { key: "points", label: t("control.points"), count: points.filter((point) => point.state === "UNKNOWN").length + register.data.lines_without_shift.length + register.data.lines_without_bottleneck.length, content: <>
        {register.data.lines_without_shift.length > 0 && <div role="note" className="rounded-md border border-warning bg-warning/10 p-3 text-sm">
          {t("control.noShift", { count: register.data.lines_without_shift.length, lines: register.data.lines_without_shift.map((line) => line.code).join(", ") })}{" "}
          <Link className={NOTE_LINK} to="/downtime/master-data?tab=shifts">{t("control.toShifts")}</Link></div>}
        {register.data.lines_without_bottleneck.length > 0 && <div role="note" className="rounded-md border border-warning bg-warning/10 p-3 text-sm">
          {t("control.noBottleneck", { count: register.data.lines_without_bottleneck.length, lines: register.data.lines_without_bottleneck.map((line) => line.code).join(", ") })}{" "}
          <Link className={NOTE_LINK} to="/downtime/master-data?tab=points">{t("control.toPoints")}</Link></div>}
        <p className="text-sm text-muted-foreground">{t("control.pointsHelp")}</p>
        {points.length === 0 ? <p>{t("stops.noPoint")}</p> : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{points.map(state)}</div>}</> },
      { key: "stops", label: t("control.stops"), count: register.data.total, content: <>
        <p className="text-sm text-muted-foreground">{t("control.stopsHelp")}</p><Truncated shown={stops.length} total={register.data.total} />
        <LedgerList<DowntimeStop> id="downtime-control-stops" label={t("control.stops")} empty={t("control.stopsDone")} rows={stops} rowKey={(stop) => stop.id} columns={[
          { key: "number", label: t("stops.columns.number"), kind: "primary", text: (stop) => stop.number, cell: (stop) => <Link className={LINK} to={`/downtime/transactions?stop=${stop.id}`}>{stop.number}</Link> },
          text("point", t("stops.columns.point"), (stop) => `${stop.line_code} · ${stop.point_code}`),
          { key: "start", label: t("stops.columns.start"), text: (stop) => showSiteTime(stop.started), sort: (stop) => stop.started },
          { key: "duration", label: t("stops.columns.duration"), cellClassName: "whitespace-nowrap tabular-nums", text: (stop) => duration(stop.minutes), sort: (stop) => stop.minutes },
          { key: "todo", label: t("shifts.columns.todo"), filter: "values", text: (stop) => [stop.status === "OPEN" && t("control.toResume"), stop.segments.some((part) => !part.reason_id) && t("stops.toQualify"), stop.to_review && t("control.toReview")].filter(Boolean).join(" · ") },
          { key: "status", label: t("stops.columns.status"), filter: "values", text: (stop) => t(`stops.statuses.${stop.status}`), cell: (stop) => <StopStatus status={stop.status} /> }]} /></> },
      { key: "shifts", label: t("control.shifts"), count: shifts.data ? waiting.length : undefined, content: <>
        <p className="text-sm text-muted-foreground">{t("control.shiftsHelp")}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">{(["from", "to"] as const).map((key) => <div key={key}><Label htmlFor={`dt-c-${key}`}>{t(`stops.${key}`)}</Label>
          <Input id={`dt-c-${key}`} type="date" required value={week[key]} onChange={(event) => { if (event.target.value) setWeek({ ...week, [key]: event.target.value }); }} /></div>)}</div>
        <LoadError query={shifts} />
        {shifts.isPending && <p role="status">{t("loading")}</p>}
        {shifts.data && <Refreshing stale={shifts.isPlaceholderData}><Truncated shown={shifts.data.shifts.length} total={shifts.data.total} /><LedgerList<ShiftRow> id="downtime-control-shifts" label={t("control.shifts")} empty={t("control.shiftsDone")} rows={waiting} rowKey={shiftAddress} columns={[
          { key: "shift", label: t("shifts.columns.shift"), kind: "primary", text: (row) => `${formatDate(row.day)} · ${row.shift_code}`, sort: (row) => `${row.day} ${row.shift_code}`,
            cell: (row) => <Link className={LINK} to={`/downtime/shifts?record=${shiftAddress(row)}`}>{formatDate(row.day)} · {row.shift_code}</Link> },
          text("line", t("shifts.columns.line"), (row) => `${row.line_code} · ${row.line_name}`),
          { key: "status", label: t("shifts.columns.status"), filter: "values", text: (row) => statusText(row, t), cell: (row) => <ShiftStatusBadge row={row} /> },
          text("todo", t("shifts.columns.todo"), (row) => todoText(row, t), { wide: true })]} /></Refreshing>}</> },
      { key: "gaps", label: t("gaps.title"), count: gaps.data?.total, content: <>
        <p className="text-sm text-muted-foreground">{t("gaps.help")}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">{(["from", "to"] as const).map((key) => <div key={key}><Label htmlFor={`dt-g-${key}`}>{t(`stops.${key}`)}</Label>
          <Input id={`dt-g-${key}`} type="date" required value={month[key]} onChange={(event) => { if (event.target.value) setMonth({ ...month, [key]: event.target.value }); }} /></div>)}</div>
        <LoadError query={gaps} />
        {gaps.isPending && <p role="status">{t("loading")}</p>}
        {gaps.data && <Refreshing stale={gaps.isPlaceholderData}><Truncated shown={gaps.data.gaps.length} total={gaps.data.total} /><LedgerList<DowntimeGap> id="downtime-control-gaps" label={t("gaps.title")} empty={t("gaps.done")} rows={gaps.data.gaps}
          rowKey={(gap) => [gap.kind, gap.stop_id, gap.notice_number, gap.point_code].join(":")} columns={[
            { key: "kind", label: t("gaps.kind"), kind: "primary", filter: "values", text: (gap) => t(`gaps.kinds.${gap.kind}`) },
            { key: "equipment", label: t("stops.columns.equipment"), text: (gap) => `${gap.equipment_code ?? "—"} · ${t(`notice.short.${gap.criticality ?? "none"}`)}` },
            text("point", t("stops.columns.point"), (gap) => gap.point_code),
            { key: "stop", label: t("stops.columns.number"), text: (gap) => gap.stop_number ?? "", cell: (gap) => gap.stop_id ? <Link className={LINK} to={`/downtime/transactions?stop=${gap.stop_id}`}>{gap.stop_number}</Link> : "—" },
            { key: "notice", label: t("stops.columns.notice"), text: noticeLabel, cell: (gap) => gap.notice_id ? <Link className={LINK} to={`/maintenance/transactions?notification=${gap.notice_id}`}>{noticeLabel(gap)}</Link> : noticeLabel(gap) || "—" },
            { key: "start", label: t("stops.columns.start"), text: (gap) => showSiteTime(gap.started), sort: (gap) => gap.started },
            text("todo", t("gaps.todo"), (gap) => [t(`gaps.fixes.${gap.kind}`), gap.detail].filter(Boolean).join(" "), { wide: true })]} /></Refreshing>}</> },
      ...(plans.data?.available ? [{ key: "planned", label: t("planned.title"), count: plans.data.late, content: <DowntimePlanned tenant={tenant} points={points} reasons={master.data?.reasons ?? []} canDeclare={rights.declare} /> }] : []),
      ...(master.data?.settings?.oee_enabled ? [{ key: "oee", label: t("oee.title"), content: <DowntimeOeeControl tenant={tenant} /> }] : [])]} />}
    {declared && <DowntimeDeclaration tenant={tenant} points={points} rules={master.data?.settings} reasons={master.data?.reasons ?? []} pointId={declared} onClose={() => setDeclared(undefined)} />}
    {points.filter((point) => point.id === checked).map((point) => <DowntimeChecks key={point.id} tenant={tenant} point={point} rights={rights} onClose={() => setChecked(undefined)} />)}
  </section>;
}
