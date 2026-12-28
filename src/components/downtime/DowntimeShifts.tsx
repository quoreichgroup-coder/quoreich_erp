import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DowntimeStopPanel } from "@/components/downtime/DowntimeStopPanel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { useDowntimeContributions, useDowntimeReport } from "@/hooks/use-downtime-report";
import type { DowntimeMaster } from "@/lib/downtime-master";
import { availabilityText } from "@/lib/downtime-report";
import { currentShift, shiftBounds } from "@/lib/downtime-shifts";
import { duration, showSiteTime, type DowntimeRights } from "@/lib/downtime-stops";

const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";
type Props = { tenant: string; rights: DowntimeRights };

/** Relève : un quart réel de la société, un jour, et ce qui s'y est passé. Mêmes calculs que le rapport. */
export function DowntimeShifts(props: Props) {
  const { t } = useTranslation("downtime");
  const master = useDowntimeMaster(props.tenant);
  if (master.isPending) return <p role="status">{t("loading")}</p>;
  if (master.isError) return <div role="alert" className="space-y-2"><p>{master.error.message}</p>
    <Button variant="outline" onClick={() => void master.refetch()}>{t("retry")}</Button></div>;
  if (!master.data.shifts.some((shift) => shift.active)) return <p>{t("shifts.noShift")}</p>;
  return <Handover {...props} master={master.data} />;
}

function Handover({ tenant, rights, master }: Props & { master: DowntimeMaster }) {
  const { t, i18n } = useTranslation("downtime");
  const [chosen, setChosen] = useState(() => ({ ...currentShift(master), line_id: "" }));
  const [opened, setOpened] = useState<string>();
  const filter = { from: chosen.day, to: chosen.day, site_id: "", line_id: chosen.line_id, point_id: "", shift_id: chosen.shift_id };
  const report = useDowntimeReport(tenant, filter);
  const stops = useDowntimeContributions(tenant, filter, "all");
  const shift = master.shifts.find((one) => one.id === chosen.shift_id);
  const lines = master.lines.filter((line) => line.site_id === shift?.site_id && (!shift.line_id || shift.line_id === line.id));
  const bounds = shift && shiftBounds(chosen.day, shift);
  const when = (value: string | null) => showSiteTime(value, i18n.language);
  const failed = report.error ?? stops.error;
  const totals = report.data?.totals;
  const rows = stops.data?.stops ?? [];
  const carried = (stop: (typeof rows)[number]) => bounds ? [stop.started < bounds.from && t("shifts.before"),
    (stop.ended === null || stop.ended > bounds.until) && t("shifts.after")].filter(Boolean).join(" · ") : "";

  return <section aria-label={t("shifts.title")} className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-3">
      <div><Label htmlFor="dt-q-day">{t("shifts.day")}</Label>
        <Input id="dt-q-day" type="date" required value={chosen.day} onChange={(event) => { if (event.target.value) setChosen({ ...chosen, day: event.target.value }); }} /></div>
      <div><Label htmlFor="dt-q-shift">{t("report.filters.shift_id")}</Label>
        <select id="dt-q-shift" className={FIELD} value={chosen.shift_id} onChange={(event) => setChosen({ ...chosen, shift_id: event.target.value, line_id: "" })}>
          {master.shifts.filter((one) => one.active || one.id === chosen.shift_id).map((one) => <option key={one.id} value={one.id}>{one.code} · {one.name}</option>)}</select></div>
      <div><Label htmlFor="dt-q-line">{t("report.filters.line_id")}</Label>
        <select id="dt-q-line" className={FIELD} value={chosen.line_id} onChange={(event) => setChosen({ ...chosen, line_id: event.target.value })}>
          <option value="">{t("stops.all")}</option>{lines.map((line) => <option key={line.id} value={line.id}>{line.code} · {line.name}</option>)}</select></div>
    </div>
    {bounds && <p className="text-sm">{when(bounds.from)} → {when(bounds.until)} · <strong>{t("report.provisional")}</strong></p>}
    {failed && <div role="alert" className="space-y-2"><p>{failed.message}</p>
      <Button variant="outline" onClick={() => { void report.refetch(); void stops.refetch(); }}>{t("retry")}</Button></div>}
    {!failed && (report.isPending || stops.isPending) && <p role="status">{t("loading")}</p>}
    {!failed && totals && stops.data && <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{([["availability", availabilityText(totals, t)], ["required", duration(totals.required)],
        ["stopped", duration(stops.data.minutes)], ["unknown", duration(totals.unknown)]] as const)
        .map(([key, value]) => <Card key={key} data-testid={`dt-quart-${key}`}><CardHeader className="pb-1"><CardTitle className="text-sm">{t(`shifts.cards.${key}`)}</CardTitle></CardHeader>
          <CardContent><strong className="text-2xl">{value}</strong></CardContent></Card>)}</div>
      <Card><CardHeader><CardTitle className="text-base">{t("shifts.journal")}</CardTitle></CardHeader><CardContent className="space-y-3">
        {rows.length === 0 ? <p className="text-sm">{t("shifts.empty")}</p> : <Table aria-label={t("shifts.journal")} mobileColumns={[{ label: t("stops.columns.number"), kind: "primary" },
          { label: t("stops.columns.point") }, { label: t("stops.columns.start") }, { label: t("stops.columns.end") }, { label: t("shifts.portion") }, { label: t("stops.columns.status"), wide: true }]}>
          <TableHeader><TableRow>{(["number", "point", "start", "end"] as const).map((key) => <TableHead key={key}>{t(`stops.columns.${key}`)}</TableHead>)}
            <TableHead>{t("shifts.portion")}</TableHead><TableHead>{t("stops.columns.status")}</TableHead></TableRow></TableHeader>
          <TableBody>{rows.map((stop) => <TableRow key={stop.id}>
            <TableCell><Button variant="link" className="h-auto p-0" onClick={() => setOpened(stop.id)}>{stop.number}</Button></TableCell>
            <TableCell>{stop.line_code} · {stop.point_code}</TableCell><TableCell>{when(stop.started)}</TableCell><TableCell>{when(stop.ended)}</TableCell>
            <TableCell className="whitespace-nowrap tabular-nums">{duration(stop.minutes)}</TableCell>
            <TableCell>{[t(`stops.statuses.${stop.status}`), carried(stop)].filter(Boolean).join(" · ")}</TableCell></TableRow>)}</TableBody></Table>}
        {stops.data.total > rows.length && <p className="text-sm">{t("report.contributionsLimit", { shown: rows.length })}</p>}
      </CardContent></Card></>}
    {opened && <DowntimeStopPanel key={opened} tenant={tenant} id={opened} rights={rights} reasons={master.reasons} onClose={() => setOpened(undefined)} />}
  </section>;
}
