import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeShiftRequest } from "@/api/downtime";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { FIELD, Refreshing, ShiftStatusBadge, Situations, Truncated } from "@/components/downtime/common";
import { DowntimeShiftPanel } from "@/components/downtime/DowntimeShiftPanel";
import { ExportMenu } from "@/components/ExportMenu";
import { LedgerList, text } from "@/components/ledger-grid";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { allShifts, useDowntimeShifts } from "@/hooks/use-downtime-shifts";
import { appConfirm } from "@/lib/app-dialogs";
import { lastSevenDays } from "@/lib/downtime-report";
import { SHIFT_STATUSES, shiftAddress, shiftFromAddress, statusText, todoText, type ShiftDetail, type ShiftFilter, type ShiftRights, type ShiftRow } from "@/lib/downtime-shifts";
import { formatDate } from "@/lib/locale-format";
import { notifyRefused } from "@/lib/maintenance-feedback";
import { exportTable, type ExportFormat } from "@/lib/table-export";

/** Quarts de la période : ce qui reste à soumettre, à approuver, et ce qui est figé. Filtres et quart ouvert vivent dans l'adresse. */
export function DowntimeShifts({ tenant, rights }: { tenant: string; rights: ShiftRights }) {
  const { t } = useTranslation("downtime");
  const [params, setParams] = useSearchParams();
  const [week] = useState(() => lastSevenDays());
  const filter: ShiftFilter = { from: params.get("from") || week.from, to: params.get("to") || week.to, line_id: params.get("line") ?? "", status: SHIFT_STATUSES.find((status) => status === params.get("status")) ?? "" };
  const [exporting, setExporting] = useState(false);
  const master = useDowntimeMaster(tenant);
  const list = useDowntimeShifts(tenant, filter);
  const data = list.data, rows = data?.shifts ?? [];
  const sel = useSelection<ShiftRow>(rows, shiftAddress);
  const bulk = useBulkRun();
  const opened = shiftFromAddress(params.get("record"));
  const narrow = (values: Record<string, string>) => {
    sel.clear();
    setParams((current) => { const next = new URLSearchParams(current); for (const [key, value] of Object.entries(values)) { if (value) next.set(key, value); else next.delete(key); } return next; }, { replace: true });
  };
  const open = (record: string | null) => setParams((current) => { const next = new URLSearchParams(current); if (record) next.set("record", record); else next.delete("record"); return next; }, { replace: !record });
  const received = (row: ShiftRow) => row.status === "SUBMITTED" || row.status === "APPROVED";
  const acknowledged = (row: ShiftRow) => row.acknowledged ? t("shifts.ackDone") : received(row) ? t("shifts.ackMissing") : "—";

  const download = async (format: ExportFormat, shown: ShiftRow[]) => {
    setExporting(true);
    try {
      const kept = sel.chosen.length > 0 ? sel.chosen : shown.length < rows.length || !data || data.total <= rows.length ? shown : await allShifts(tenant, filter);
      exportTable(format, kept.map((row) => ({ day: row.day, shift: `${row.shift_code} · ${row.shift_name}`, line: `${row.line_code} · ${row.line_name}`, status: statusText(row, t),
        acknowledged: acknowledged(row), stops: row.stops ?? "", todo: todoText(row, t) })), (["day", "shift", "line", "status", "acknowledged", "stops", "todo"] as const).map((key) => ({ key, header: t(`shifts.columns.${key}`) })),
      "downtime-shift-records", t("shifts.title"));
    } catch (refusal) { notifyRefused(refusal instanceof Error ? refusal.message : t("actionFailed")); } finally { setExporting(false); }
  };
  const submittable = sel.chosen.filter((row) => row.ended && (row.status === "OPEN" || row.status === "RETURNED")), receivable = sel.chosen.filter((row) => received(row) && !row.acknowledged);
  // La version se lit juste avant le geste ; les consignes déjà écrites sont gardées. Approuver reste un geste par quart : il faut l'avoir lu.
  const act = async (list: ShiftRow[], action: "submit" | "acknowledge", ask: string, done: string) => {
    if (!await appConfirm(ask)) return;
    bulk.mutate({ ids: list.map(shiftAddress), done, invalidate: ["downtime-stops"], run: async (id) => {
      const shift = shiftFromAddress(id)!, { record } = await downtimeShiftRequest<ShiftDetail>(tenant, "detail", shift);
      await downtimeShiftRequest(tenant, action, { ...shift, version: record?.version ?? 0 });
    } }, { onSettled: sel.clear });
  };

  return <section aria-label={t("shifts.title")} className="space-y-4">
    <Situations value={filter.status} onPick={(status) => narrow({ status })} options={[{ key: "", label: t("stops.all") },
      ...SHIFT_STATUSES.map((status) => ({ key: status, label: t(status === "OPEN" ? "shifts.notSubmitted" : `shifts.statuses.${status}`), count: data?.counts[status] }))]} />
    <div className="grid gap-3 sm:grid-cols-3">
      <div><Label htmlFor="dt-q-from">{t("stops.from")}</Label><Input id="dt-q-from" type="date" required value={filter.from} onChange={(event) => { if (event.target.value) narrow({ from: event.target.value }); }} /></div>
      <div><Label htmlFor="dt-q-to">{t("stops.to")}</Label><Input id="dt-q-to" type="date" required value={filter.to} onChange={(event) => { if (event.target.value) narrow({ to: event.target.value }); }} /></div>
      <div><Label htmlFor="dt-q-line">{t("report.filters.line_id")}</Label>
        <select id="dt-q-line" className={FIELD} value={filter.line_id} onChange={(event) => narrow({ line: event.target.value })}><option value="">{t("shifts.allLines")}</option>
          {master.data?.lines.map((line) => <option key={line.id} value={line.id}>{line.code} · {line.name}</option>)}</select></div>
    </div>
    <LoadError query={list} />
    {list.isPending && <p role="status">{t("loading")}</p>}
    {data && <Truncated shown={rows.length} total={data.total} />}
    <BulkBar count={sel.chosen.length} onClear={sel.clear}>
      {rights.declare && <><BulkButton count={submittable.length} label={t("shifts.submit")} disabled={bulk.isPending} onClick={() => void act(submittable, "submit", t("list.submitAsk", { count: submittable.length }), t("done.bulkSubmit"))} />
        <BulkButton count={receivable.length} label={t("shifts.acknowledge")} disabled={bulk.isPending} onClick={() => void act(receivable, "acknowledge", t("list.acknowledgeAsk", { count: receivable.length }), t("done.bulkAcknowledge"))} /></>}
    </BulkBar>
    {data && <Refreshing stale={list.isPlaceholderData}><LedgerList<ShiftRow> id="downtime-shift-records" label={t("shifts.title")} empty={t(master.data?.shifts.some((shift) => shift.active) === false ? "shifts.noShift" : "shifts.none")} rows={rows} rowKey={shiftAddress}
      scope={JSON.stringify(filter)} onFilter={sel.clear} onRow={(row) => open(shiftAddress(row))}
      heads={(_, page) => ({ select: <SelectAllHead sel={sel} pageIds={page.map(shiftAddress)} label={t("list.selectAll")} /> })}
      tools={(shown) => rights.export && <ExportMenu variant="outline" size="sm" disabled={exporting || shown.length === 0} onPick={(format) => void download(format, shown)}>{t("master.export")}</ExportMenu>}
      columns={[
        { key: "select", label: "", kind: "selection", pin: "start", render: (row) => <SelectCell sel={sel} id={shiftAddress(row)} label={t("list.select", { number: `${formatDate(row.day)} ${row.shift_code} ${row.line_code}` })} /> },
        { key: "shift", label: t("shifts.columns.shift"), kind: "primary", text: (row) => `${formatDate(row.day)} · ${row.shift_code}`, sort: (row) => `${row.day} ${row.shift_code}`,
          cell: (row) => <Button variant="link" className="h-auto p-0" aria-label={t("shifts.openOf", { shift: row.shift_code, day: formatDate(row.day), line: row.line_code })}
            onClick={(event) => { event.stopPropagation(); open(shiftAddress(row)); }}>{formatDate(row.day)} · {row.shift_code}</Button> },
        text("line", t("shifts.columns.line"), (row) => `${row.line_code} · ${row.line_name}`),
        { key: "status", label: t("shifts.columns.status"), filter: "values", text: (row) => statusText(row, t), cell: (row) => <ShiftStatusBadge row={row} /> },
        { key: "acknowledged", label: t("shifts.columns.acknowledged"), filter: "values", text: acknowledged },
        { key: "stops", label: t("shifts.columns.stops"), headClassName: "text-right", cellClassName: "tabular-nums md:text-right", text: (row) => String(row.stops ?? "—"), sort: (row) => row.stops },
        text("todo", t("shifts.columns.todo"), (row) => todoText(row, t), { wide: true }),
      ]} /></Refreshing>}
    {opened && <DowntimeShiftPanel key={shiftAddress(opened)} tenant={tenant} shift={opened} rights={rights} reasons={master.data?.reasons ?? []} onClose={() => open(null)} />}
  </section>;
}
