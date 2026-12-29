import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DowntimeShiftPanel } from "@/components/downtime/DowntimeShiftPanel";
import { ExportMenu } from "@/components/ExportMenu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { allShifts, useDowntimeShifts } from "@/hooks/use-downtime-shifts";
import { lastSevenDays } from "@/lib/downtime-report";
import { SHIFT_STATUSES, statusText, todoText, type ShiftFilter, type ShiftKey, type ShiftRights } from "@/lib/downtime-shifts";
import { formatDate } from "@/lib/locale-format";
import { exportTable, type ExportFormat } from "@/lib/table-export";

const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";
const COLUMNS = ["shift", "line", "status", "acknowledged", "stops", "todo"] as const;

/** Quarts de la période : ce qui reste à soumettre, à approuver, et ce qui est figé. */
export function DowntimeShifts({ tenant, rights }: { tenant: string; rights: ShiftRights }) {
  const { t } = useTranslation("downtime");
  const [filter, setFilter] = useState<ShiftFilter>(() => { const { from, to } = lastSevenDays(); return { from, to, line_id: "", status: "" }; });
  const [offset, setOffset] = useState(0);
  const [opened, setOpened] = useState<ShiftKey>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const master = useDowntimeMaster(tenant);
  const list = useDowntimeShifts(tenant, filter, offset);
  const narrow = (values: Partial<ShiftFilter>) => { setOffset(0); setFilter({ ...filter, ...values }); };
  const acknowledged = (row: { status: string; acknowledged: boolean }) => row.acknowledged ? t("shifts.ackDone") : row.status === "SUBMITTED" || row.status === "APPROVED" ? t("shifts.ackMissing") : "—";
  const data = list.data;

  async function download(format: ExportFormat) {
    setBusy(true); setError("");
    try {
      const rows = (await allShifts(tenant, filter)).map((row) => ({ day: row.day, shift: `${row.shift_code} · ${row.shift_name}`, line: `${row.line_code} · ${row.line_name}`, status: statusText(row, t),
        acknowledged: acknowledged(row), stops: row.stops ?? "", todo: todoText(row, t) }));
      exportTable(format, rows, (["day", ...COLUMNS] as const).map((key) => ({ key, header: t(`shifts.columns.${key}`) })), "downtime-shift-records", t("shifts.title"));
    } catch (refusal) { setError(refusal instanceof Error ? refusal.message : t("actionFailed")); } finally { setBusy(false); }
  }

  return <section aria-label={t("shifts.title")} className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <div><Label htmlFor="dt-q-from">{t("stops.from")}</Label><Input id="dt-q-from" type="date" required value={filter.from} onChange={(event) => { if (event.target.value) narrow({ from: event.target.value }); }} /></div>
      <div><Label htmlFor="dt-q-to">{t("stops.to")}</Label><Input id="dt-q-to" type="date" required value={filter.to} onChange={(event) => { if (event.target.value) narrow({ to: event.target.value }); }} /></div>
      <div><Label htmlFor="dt-q-line">{t("report.filters.line_id")}</Label>
        <select id="dt-q-line" className={FIELD} value={filter.line_id} onChange={(event) => narrow({ line_id: event.target.value })}><option value="">{t("shifts.allLines")}</option>
          {master.data?.lines.map((line) => <option key={line.id} value={line.id}>{line.code} · {line.name}</option>)}</select></div>
      <div><Label htmlFor="dt-q-status">{t("shifts.columns.status")}</Label>
        <select id="dt-q-status" className={FIELD} value={filter.status} onChange={(event) => narrow({ status: event.target.value })}><option value="">{t("stops.all")}</option>
          {SHIFT_STATUSES.map((status) => <option key={status} value={status}>{t(status === "OPEN" ? "shifts.notSubmitted" : `shifts.statuses.${status}`)}{data && ` (${data.counts[status]})`}</option>)}</select></div>
      <div className="ml-auto"><ExportMenu variant="outline" disabled={busy || !data?.total} onPick={(format) => void download(format)}>{t("master.export")}</ExportMenu></div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {list.isError && <div role="alert" className="space-y-2"><p>{list.error.message}</p><Button variant="outline" onClick={() => void list.refetch()}>{t("retry")}</Button></div>}
    {list.isPending && <p role="status">{t("loading")}</p>}
    {!list.isError && data && (data.shifts.length === 0 ? <p>{t(master.data?.shifts.some((shift) => shift.active) === false ? "shifts.noShift" : "shifts.none")}</p> : <>
      <Table aria-label={t("shifts.title")} mobileColumns={[{ label: t("shifts.columns.shift"), kind: "primary" }, { label: t("shifts.columns.line") }, { label: t("shifts.columns.status") },
        { label: t("shifts.columns.acknowledged") }, { label: t("shifts.columns.stops") }, { label: t("shifts.columns.todo"), wide: true }]}>
        <TableHeader><TableRow>{COLUMNS.map((key) => <TableHead key={key} className={key === "stops" ? "text-right" : ""}>{t(`shifts.columns.${key}`)}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{data.shifts.map((row) => <TableRow key={`${row.line_id}${row.day}${row.shift_id}`}>
          <TableCell><Button variant="link" className="h-auto p-0" aria-label={t("shifts.openOf", { shift: row.shift_code, day: formatDate(row.day), line: row.line_code })}
            onClick={() => setOpened({ line_id: row.line_id, day: row.day, shift_id: row.shift_id })}>{formatDate(row.day)} · {row.shift_code}</Button></TableCell>
          <TableCell>{row.line_code} · {row.line_name}</TableCell><TableCell>{statusText(row, t)}</TableCell><TableCell>{acknowledged(row)}</TableCell>
          <TableCell className="tabular-nums md:text-right">{row.stops ?? "—"}</TableCell><TableCell>{todoText(row, t) || "—"}</TableCell></TableRow>)}</TableBody></Table>
      {data.total > 25 && <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>{t("previous")}</Button>
        <span>{`${offset + 1}–${offset + data.shifts.length} / ${data.total}`}</span>
        <Button variant="outline" disabled={offset + 25 >= data.total} onClick={() => setOffset(offset + 25)}>{t("next")}</Button></div>}</>)}
    {opened && <DowntimeShiftPanel tenant={tenant} shift={opened} rights={rights} reasons={master.data?.reasons ?? []} onClose={() => setOpened(undefined)} />}
  </section>;
}
