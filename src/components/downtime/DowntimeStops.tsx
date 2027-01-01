import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { DowntimeReason, FIELD, Refreshing, Situations, StopStatus, Truncated } from "@/components/downtime/common";
import { DowntimeDeclaration } from "@/components/downtime/DowntimeDeclaration";
import { DowntimePlanned } from "@/components/downtime/DowntimePlanned";
import { DowntimeStopPanel } from "@/components/downtime/DowntimeStopPanel";
import { ExportMenu } from "@/components/ExportMenu";
import { LedgerList, text } from "@/components/ledger-grid";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { allStops, plannedPeriod, useDowntimePlans, useDowntimeRegister, type StopFilter } from "@/hooks/use-downtime-stops";
import type { DowntimeReason as Reason } from "@/lib/downtime-master";
import { duration, exportRows, noticeLabel, reasonsFor, showSiteTime, type DowntimeRights, type DowntimeStop } from "@/lib/downtime-stops";
import { notifyRefused } from "@/lib/maintenance-feedback";
import { exportTable, type ExportFormat } from "@/lib/table-export";

const SITUATIONS = { "": {}, open: { status: "OPEN" }, qualify: { to_qualify: true }, review: { to_review: true }, closed: { status: "CLOSED" }, cancelled: { status: "CANCELLED" }, planned: {} } satisfies Record<string, Partial<StopFilter>>;
type Situation = keyof typeof SITUATIONS;
const idOf = (stop: DowntimeStop) => stop.id;
/** Un arrêt d'une seule part, encore sans motif : le seul qu'un motif commun ne risque pas d'écraser. */
const unqualified = (stop: DowntimeStop) => stop.status !== "CANCELLED" && stop.segments.length === 1 && !stop.segments[0].reason_id;

/** Registre des arrêts. Filtres et arrêt ouvert vivent dans l'adresse : un lien rouvre la même vue, Retour ferme la fiche. */
export function DowntimeStops({ tenant, rights }: { tenant: string; rights: DowntimeRights }) {
  const { t } = useTranslation("downtime");
  const [params, setParams] = useSearchParams();
  const asked = params.get("situation") ?? "";
  const situation: Situation = asked in SITUATIONS ? asked as Situation : "";
  const filter: StopFilter = { status: "", to_qualify: false, point_id: params.get("point") ?? "", from: params.get("from") ?? "", to: params.get("to") ?? "", search: params.get("search") ?? "", ...(params.get("equipment") ? { equipment_id: params.get("equipment")! } : {}), ...SITUATIONS[situation] };
  const register = useDowntimeRegister(tenant, filter);
  const plans = useDowntimePlans(tenant, plannedPeriod());
  const master = useDowntimeMaster(tenant);
  const [query, setQuery] = useState(filter.search);
  const [declaring, setDeclaring] = useState(false);
  const [asking, setAsking] = useState<"qualify" | "cancel">();
  const [exporting, setExporting] = useState(false);
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(typing.current), []);
  const data = register.data, stops = data?.stops ?? [], points = data?.points ?? [], reasons = master.data?.reasons ?? [];
  const sel = useSelection(stops, idOf);
  const bulk = useBulkRun();
  const opened = params.get("stop");

  const narrow = (values: Record<string, string>) => {
    sel.clear();
    setParams((current) => { const next = new URLSearchParams(current); for (const [key, value] of Object.entries(values)) { if (value) next.set(key, value); else next.delete(key); } return next; }, { replace: true });
  };
  const open = (id: string | null) => setParams((current) => { const next = new URLSearchParams(current); if (id) next.set("stop", id); else next.delete("stop"); return next; }, { replace: !id });
  const reasonsOf = (stop: DowntimeStop) => [...new Set(stop.segments.map((part) => part.reason_name ?? t("stops.toQualify")))].join(", ");

  const download = async (format: ExportFormat, shown: DowntimeStop[]) => {
    setExporting(true);
    try {
      // Des lignes cochées, sinon tout ce que montrent les filtres ; une liste bornée est relue en entier.
      const rows = sel.chosen.length > 0 ? sel.chosen : shown.length < stops.length || !data || data.total <= stops.length ? shown : await allStops(tenant, filter);
      const keys = ["number", "status", "line", "point", "equipment", "start", "end", "minutes", "reason", "timeElement", "observation", "notice"] as const;
      exportTable(format, exportRows(rows).map((row) => ({ ...row, status: t(`stops.statuses.${row.status}`), timeElement: t(`master.elements.${row.timeElement}`) })),
        keys.map((key) => ({ key, header: t(`stops.columns.${key}`) })), "downtime-stops", t("stops.title"));
    } catch (refusal) { notifyRefused(refusal instanceof Error ? refusal.message : t("actionFailed")); } finally { setExporting(false); }
  };
  const qualifiable = sel.chosen.filter(unqualified), cancellable = sel.chosen.filter((stop) => stop.status !== "CANCELLED" && (rights.correct || stop.own !== false || master.data?.settings.cancel_own_only === false));
  const act = (list: DowntimeStop[], done: string, send: (stop: DowntimeStop) => [string, Record<string, unknown>]) => bulk.mutate({
    ids: list.map(idOf), done, invalidate: ["downtime-stops"],
    run: async (id) => { const stop = list.find((one) => one.id === id)!, [action, payload] = send(stop); await downtimeStopRequest(tenant, action, { ...payload, stop_id: id, version: stop.version }); },
  }, { onSettled: () => { setAsking(undefined); sel.clear(); } });

  return <section aria-label={t("stops.title")} className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <Situations value={situation} onPick={(key) => narrow({ situation: key })} options={[{ key: "", label: t("stops.all") }, { key: "open", label: t("list.open"), count: data?.open },
        { key: "qualify", label: t("list.qualify"), count: data?.to_qualify }, { key: "review", label: t("list.review"), count: data?.to_review }, { key: "closed", label: t("list.closed") }, { key: "cancelled", label: t("list.cancelled") },
        ...(plans.data?.available || situation === "planned" ? [{ key: "planned" as const, label: t("planned.title"), count: plans.data?.late }] : [])]} />
      {rights.declare && <Button className="ml-auto" disabled={points.length === 0} onClick={() => setDeclaring(true)}>{t("stops.declare")}</Button>}
    </div>
    {situation === "planned" ? <DowntimePlanned tenant={tenant} points={points} reasons={reasons} canDeclare={rights.declare} /> : <>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div><Label htmlFor="dt-f-search">{t("list.search")}</Label><Input id="dt-f-search" type="search" maxLength={100} placeholder={t("list.searchHint")} value={query} onChange={(event) => {
        const value = event.target.value;
        setQuery(value); clearTimeout(typing.current); typing.current = setTimeout(() => narrow({ search: value }), 300);
      }} /></div>
      <div><Label htmlFor="dt-f-point">{t("stops.filterPoint")}</Label>
        <select id="dt-f-point" className={FIELD} value={filter.point_id} onChange={(event) => narrow({ point: event.target.value })}><option value="">{t("stops.all")}</option>
          {points.map((point) => <option key={point.id} value={point.id}>{point.code} · {point.name}</option>)}</select></div>
      <div><Label htmlFor="dt-f-from">{t("stops.from")}</Label><Input id="dt-f-from" type="date" value={filter.from} onChange={(event) => narrow({ from: event.target.value })} /></div>
      <div><Label htmlFor="dt-f-to">{t("stops.to")}</Label><Input id="dt-f-to" type="date" value={filter.to} onChange={(event) => narrow({ to: event.target.value })} /></div>
    </div>
    {filter.equipment_id && <p className="flex flex-wrap items-center gap-2 text-sm">{t("equipment.filtered", { code: stops[0]?.equipment_code ?? "" })}<Button variant="outline" size="sm" onClick={() => narrow({ equipment: "" })}>{t("equipment.clear")}</Button></p>}
    <LoadError query={register} />
    {register.isPending && <p role="status">{t("loading")}</p>}
    {data && points.length === 0 && <p>{t("stops.noPoint")}</p>}
    {data && <Truncated shown={stops.length} total={data.total} />}
    <BulkBar count={sel.chosen.length} onClear={sel.clear}>
      {rights.declare && <><BulkButton count={qualifiable.length} label={t("list.qualifyAction")} disabled={bulk.isPending} onClick={() => setAsking("qualify")} />
        <BulkButton danger count={cancellable.length} label={t("stops.cancelStop")} disabled={bulk.isPending} onClick={() => setAsking("cancel")} /></>}
    </BulkBar>
    {data && <Refreshing stale={register.isPlaceholderData}><LedgerList<DowntimeStop> id="downtime-stops" label={t("stops.title")} empty={t("stops.empty")} rows={stops} rowKey={idOf} scope={JSON.stringify(filter)} onFilter={sel.clear} onRow={(stop) => open(stop.id)}
      heads={(_, page) => ({ select: <SelectAllHead sel={sel} pageIds={page.map(idOf)} label={t("list.selectAll")} /> })}
      tools={(shown) => rights.export && <ExportMenu variant="outline" size="sm" disabled={exporting || shown.length === 0} onPick={(format) => void download(format, shown)}>{t("master.export")}</ExportMenu>}
      columns={[
        { key: "select", label: "", kind: "selection", pin: "start", render: (stop) => <SelectCell sel={sel} id={stop.id} label={t("list.select", { number: stop.number })} /> },
        { key: "number", label: t("stops.columns.number"), kind: "primary", text: (stop) => stop.number,
          cell: (stop) => <Button variant="link" className="h-auto p-0" onClick={(event) => { event.stopPropagation(); open(stop.id); }}>{stop.number}</Button> },
        text("point", t("stops.columns.point"), (stop) => `${stop.line_code} · ${stop.point_code}`),
        { key: "start", label: t("stops.columns.start"), text: (stop) => showSiteTime(stop.started), sort: (stop) => stop.started },
        { key: "end", label: t("stops.columns.end"), text: (stop) => showSiteTime(stop.ended), sort: (stop) => stop.ended },
        { key: "duration", label: t("stops.columns.duration"), cellClassName: "whitespace-nowrap tabular-nums", text: (stop) => duration(stop.minutes), sort: (stop) => stop.minutes },
        { key: "reason", label: t("stops.columns.reason"), wide: true, text: reasonsOf },
        text("equipment", t("stops.columns.equipment"), (stop) => stop.equipment_code ? `${stop.equipment_code} · ${t(`notice.short.${stop.criticality ?? "none"}`)}` : ""),
        text("notice", t("stops.columns.notice"), noticeLabel),
        { key: "status", label: t("stops.columns.status"), filter: "values", text: (stop) => t(`stops.statuses.${stop.status}`), cell: (stop) => <StopStatus status={stop.status} /> },
      ]} /></Refreshing>}</>}

    {declaring && <DowntimeDeclaration tenant={tenant} points={points} rules={master.data?.settings} reasons={reasons} pointId={filter.point_id || (points.length === 1 ? points[0].id : "")} onClose={() => setDeclaring(false)} />}
    {asking === "qualify" && <CommonReason stops={qualifiable} reasons={reasons} busy={bulk.isPending} onClose={() => setAsking(undefined)}
      onSend={(reason) => act(qualifiable, t("done.bulkQualify"), (stop) => ["qualify", { segments: [{ reason_id: reason, note: stop.segments[0].note ?? "" }] }])} />}
    {asking === "cancel" && <DowntimeReason title={t("stops.cancelStop")} help={t("list.cancelHelp", { count: cancellable.length })} busy={bulk.isPending} onClose={() => setAsking(undefined)}
      onSend={(reason) => act(cancellable, t("done.bulkCancel"), () => ["cancel", { reason }])} />}
    {opened && <DowntimeStopPanel key={opened} tenant={tenant} id={opened} rights={rights} reasons={reasons} rules={master.data?.settings} onClose={() => open(null)} />}
  </section>;
}

/** Un motif pour plusieurs arrêts : seulement ceux que tous leurs points acceptent. */
function CommonReason({ stops, reasons, busy, onClose, onSend }: { stops: DowntimeStop[]; reasons: Reason[]; busy: boolean; onClose: () => void; onSend: (reason: string) => void }) {
  const { t } = useTranslation("downtime");
  const [reason, setReason] = useState("");
  const common = [...new Set(stops.map((stop) => stop.point_id))].map((point) => reasonsFor(reasons, point)).reduce((kept, one) => kept.filter((item) => one.includes(item)));
  return <GuardedDialog busy={busy} onClose={onClose}><DialogContent>
    <DialogHeader><DialogTitle>{t("list.qualifyAction")}</DialogTitle><DialogDescription>{t("list.qualifyHelp", { count: stops.length })}</DialogDescription></DialogHeader>
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); onSend(reason); }}>
      <Label htmlFor="dt-b-reason">{t("stops.reason")}</Label>
      <select id="dt-b-reason" className={FIELD} required value={reason} onChange={(event) => setReason(event.target.value)}><option value="">{t("master.choose")}</option>
        {common.map((one) => <option key={one.id} value={one.id}>{one.code} · {one.name}</option>)}</select>
      <DialogError />
      <DialogFooter className="gap-2"><GuardedCancel>{t("back")}</GuardedCancel><Button type="submit" disabled={busy || !reason}>{t("list.qualifyAction")}</Button></DialogFooter></form>
  </DialogContent></GuardedDialog>;
}
