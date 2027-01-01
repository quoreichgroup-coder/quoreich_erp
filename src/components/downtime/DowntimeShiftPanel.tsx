import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeShiftRequest } from "@/api/downtime";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { DowntimeReason as ReasonWindow, DowntimeSheet, FIELD, ShiftStatusBadge, useDowntimeAction } from "@/components/downtime/common";
import { DowntimeStopPanel } from "@/components/downtime/DowntimeStopPanel";
import { LedgerList, text } from "@/components/ledger-grid";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PartTabs } from "@/components/maintenance/orders/LineTabs";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDowntimeShift } from "@/hooks/use-downtime-shifts";
import type { DowntimeReason } from "@/lib/downtime-master";
import { availabilityText, bottleneckText } from "@/lib/downtime-report";
import { carriedText, reasonsText, shiftDocument, type ShiftDetail, type ShiftKey, type ShiftRights, type ShiftSheet } from "@/lib/downtime-shifts";
import { duration, showSiteTime } from "@/lib/downtime-stops";
import { formatDate } from "@/lib/locale-format";

type Asked = "acknowledge" | "return" | "reopen";
type Send = (action: Asked | "save_notes" | "submit" | "approve", payload?: Record<string, unknown>) => Promise<boolean>;

/** Relevé d'un quart en panneau : ce qui s'est passé, les consignes, puis soumettre, accuser réception, approuver ou renvoyer. */
export function DowntimeShiftPanel({ tenant, shift, rights, reasons, onClose }: { tenant: string; shift: ShiftKey; rights: ShiftRights; reasons: DowntimeReason[]; onClose: () => void }) {
  const { t } = useTranslation("downtime");
  const [revision, setRevision] = useState("");
  const [asked, setAsked] = useState<Asked>();
  const [stop, setStop] = useState<string>();
  const { busy, run } = useDowntimeAction(tenant);
  const detail = useDowntimeShift(tenant, shift, revision);
  const data = detail.data, sheet = data?.sheet, record = data?.record;
  const when = (value: string | null) => showSiteTime(value);
  const send: Send = async (action, payload = {}) => {
    if (!data) return false;
    // La version et l'empreinte sont celles de l'écran : on n'approuve jamais ce qu'on n'a pas vu.
    return run(() => downtimeShiftRequest(tenant, action, { ...shift, version: record?.version ?? 0, seen: sheet?.seen, ...payload }), t(`done.${action}`),
      [sheet?.shift_code, formatDate(shift.day), sheet?.line_code].filter(Boolean).join(" · "));
  };
  const live = revision === "";
  const editable = live && rights.declare && (!record || record.status === "OPEN" || record.status === "RETURNED");
  const canAcknowledge = live && rights.declare && !data?.same_submitter && !record?.acknowledged_at && (record?.status === "SUBMITTED" || record?.status === "APPROVED");
  const deciding = live && rights.approve && record?.status === "SUBMITTED";
  const maintenance = (data?.maintenance?.notices.length ?? 0) + (data?.maintenance?.permits.length ?? 0);

  return <DowntimeSheet title={sheet ? `${sheet.shift_code} · ${formatDate(shift.day)} · ${sheet.line_code}` : `${t("shifts.document")} · ${formatDate(shift.day)}`} busy={busy} onClose={onClose}
    description={data ? <span className="flex flex-wrap items-center gap-2"><ShiftStatusBadge row={{ status: record?.status ?? "OPEN", ended: sheet?.ended ?? true }} />{sheet && `${when(sheet.from)} → ${when(sheet.until)}`}</span> : t("loading")}>
      <LoadError query={detail} />
      {data && !sheet && <p role="alert">{t("shifts.blockers.no_shift")}</p>}
      {data && <div className="space-y-5 text-sm">
        {live && record?.status === "RETURNED" && <p className="rounded-md border border-warning bg-warning/10 p-3">{t("shifts.returnedFor", { reason: record.return_reason })}</p>}
        <p className="text-muted-foreground">{data.shown_revision === null ? t("shifts.provisional")
          : t("shifts.frozen", { n: data.shown_revision, name: sheet?.approved_name ?? "—", at: when(data.revisions.find((one) => one.revision === data.shown_revision)?.approved_at ?? null) })}</p>
        <div className="flex flex-wrap items-center gap-2">
          {canAcknowledge && <Button variant={deciding ? "outline" : "default"} disabled={busy} onClick={() => setAsked("acknowledge")}>{t("shifts.acknowledge")}</Button>}
          {deciding && <><Button disabled={busy || data.blockers.length > 0} aria-describedby={data.blockers.length > 0 ? "dt-q-blockers" : undefined} onClick={() => void send("approve")}>{t("shifts.approve")}</Button>
            <Button variant="outline" disabled={busy} onClick={() => setAsked("return")}>{t("shifts.return")}</Button></>}
          {live && rights.reopen && record?.status === "APPROVED" && <Button variant="outline" disabled={busy} onClick={() => setAsked("reopen")}>{t("shifts.reopen")}</Button>}
          {sheet && <div className="ml-auto"><DocumentPrintButtons testId="dt-quart-print" build={() => shiftDocument(data, sheet, t)} /></div>}
        </div>
        {live && data.blockers.length > 0 && <ul id="dt-q-blockers" aria-label={t("shifts.beforeApproval")} className="list-disc space-y-1 pl-5">{data.blockers.map((one) => <li key={one}>{t(`shifts.blockers.${one}`)}</li>)}</ul>}
        {editable && sheet ? <UnsavedZone version={record?.version ?? 0}><Notes notes={record?.notes ?? ""} ended={sheet.ended} until={when(sheet.until)} busy={busy} send={send} /></UnsavedZone>
          : <section aria-label={t("shifts.notes")}><h3 className="font-semibold">{t("shifts.notes")}</h3>
            <p className="whitespace-pre-wrap">{(data.shown_revision === null ? record?.notes : sheet?.notes) || t("shifts.noNotes")}</p>
            {live && record?.ack_note && <p className="text-muted-foreground">{t("shifts.ackNote", { note: record.ack_note })}</p>}</section>}
        {data.revisions.length > 0 && <div className="max-w-sm"><Label htmlFor="dt-q-rev">{t("shifts.shown")}</Label>
          <select id="dt-q-rev" className={FIELD} value={revision} onChange={(event) => setRevision(event.target.value)}><option value="">{t("shifts.current")}</option>
            {data.revisions.map((one) => <option key={one.revision} value={one.revision}>{t("shifts.revision", { n: one.revision })} · {when(one.approved_at)} · {one.approved_name}</option>)}</select></div>}
        {sheet && <dl className={`grid grid-cols-2 gap-3 ${sheet.line ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>{sheet.line && <div data-testid="dt-quart-line" className="rounded-md border p-3 max-sm:col-span-2"><dt className="text-muted-foreground">{t("lines.one")}</dt>
          <dd><span className="text-lg font-semibold">{availabilityText(sheet.line, t)}</span><p className="text-xs text-muted-foreground">{t("lines.bottlenecks")} : {bottleneckText(sheet.line, t)}</p></dd></div>}{([["availability", availabilityText(sheet.totals, t)], ["required", duration(sheet.totals.required)], ["stopped", duration(sheet.stopped)], ["unknown", duration(sheet.totals.unknown)]] as const)
          .map(([key, value]) => <div key={key} data-testid={`dt-quart-${key}`} className="rounded-md border p-3"><dt className="text-muted-foreground">{t(`shifts.cards.${key}`)}</dt><dd className="text-lg font-semibold">{value}</dd></div>)}</dl>}
        <PartTabs label={t("stops.details")} tabs={[
          ...(sheet ? [{ key: "stops", label: t("shifts.journal"), count: sheet.stops_total, content: <Journal sheet={sheet} onOpen={setStop} /> },
            { key: "points", label: t("report.byPoint"), count: sheet.points.length, content: <Points sheet={sheet} /> }] : []),
          ...(maintenance > 0 ? [{ key: "maintenance", label: t("shifts.maintenance"), count: maintenance, content: <Maintenance detail={data} when={when} /> }] : []),
          { key: "history", label: t("stops.history"), count: data.history.length, content: <section aria-label={t("stops.history")}>{data.history.length === 0 ? <p>{t("shifts.noHistory")}</p>
            : <ol className="space-y-1">{data.history.map((one) => <li key={one.version}>{[when(one.at), t(`shifts.actions.${one.action}`), one.actor, one.reason].filter(Boolean).join(" · ")}</li>)}</ol>}</section> }]} />
      </div>}
      {asked && <ReasonWindow title={t(`shifts.${asked}`)} help={t(`shifts.help.${asked}`)} optional={asked === "acknowledge"} busy={busy} onClose={() => setAsked(undefined)}
        onSend={async (reason) => { if (await send(asked, { reason })) setAsked(undefined); }} />}
      {stop && <DowntimeStopPanel key={stop} tenant={tenant} id={stop} rights={rights} reasons={reasons} onClose={() => setStop(undefined)} />}
  </DowntimeSheet>;
}

function Notes({ notes, ended, until, busy, send }: { notes: string; ended: boolean; until: string; busy: boolean; send: Send }) {
  const { t } = useTranslation("downtime");
  const { saved } = useUnsavedZone();
  const [text, setText] = useState(notes);
  const save = async (action: "submit" | "save_notes") => { if (await send(action, { notes: text })) saved(); };
  return <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void save("submit"); }}>
    <Label htmlFor="dt-q-notes">{t("shifts.notes")}</Label>
    <Textarea id="dt-q-notes" rows={3} maxLength={2000} placeholder={t("shifts.notesHint")} value={text} onChange={(event) => setText(event.target.value)} />
    <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={busy || !ended}>{t("shifts.submit")}</Button>
      <Button type="button" variant="outline" disabled={busy || text.trim() === notes} onClick={() => void save("save_notes")}>{t("shifts.saveNotes")}</Button>
      {!ended && <span className="text-muted-foreground">{t("shifts.submitAfter", { at: until })}</span>}</div></form>;
}

function Journal({ sheet, onOpen }: { sheet: ShiftSheet; onOpen: (id: string) => void }) {
  const { t } = useTranslation("downtime");
  return <><LedgerList<ShiftSheet["stops"][number]> id="downtime-shift-stops" label={t("shifts.journal")} empty={t("shifts.empty")} rows={sheet.stops} rowKey={(stop) => stop.id} onRow={(stop) => onOpen(stop.id)} columns={[
    { key: "number", label: t("stops.columns.number"), kind: "primary", text: (stop) => stop.number, cell: (stop) => <Button variant="link" className="h-auto p-0" onClick={(event) => { event.stopPropagation(); onOpen(stop.id); }}>{stop.number}</Button> },
    text("point", t("stops.columns.point"), (stop) => stop.point_code),
    { key: "start", label: t("stops.columns.start"), text: (stop) => showSiteTime(stop.started), sort: (stop) => stop.started },
    { key: "end", label: t("stops.columns.end"), text: (stop) => showSiteTime(stop.ended), sort: (stop) => stop.ended },
    { key: "portion", label: t("shifts.portion"), cellClassName: "whitespace-nowrap tabular-nums", text: (stop) => duration(stop.minutes), sort: (stop) => stop.minutes },
    { key: "reason", label: t("stops.columns.reason"), wide: true, text: (stop) => [reasonsText(stop, t), carriedText(stop, t)].filter(Boolean).join(" · ") }]} />
    {sheet.stops_total > sheet.stops.length && <p>{t("report.contributionsLimit", { shown: sheet.stops.length })}</p>}</>;
}

function Points({ sheet }: { sheet: ShiftSheet }) {
  const { t } = useTranslation("downtime");
  const time = (key: "required" | "retained" | "unknown") => ({ key, label: t(`report.columns.${key}`), cellClassName: "whitespace-nowrap tabular-nums", text: (point: ShiftSheet["points"][number]) => duration(point[key]), sort: (point: ShiftSheet["points"][number]) => point[key] });
  return <LedgerList<ShiftSheet["points"][number]> id="downtime-shift-points" label={t("report.byPoint")} empty={t("stops.noPoint")} rows={sheet.points} rowKey={(point) => point.id} columns={[
    { key: "point", label: t("report.columns.point"), kind: "primary", text: (point) => `${point.code} · ${point.name}` }, time("required"), time("retained"), time("unknown"),
    { key: "availability", label: t("report.columns.availability"), text: (point) => availabilityText(point, t), sort: (point) => point.availability_low }]} />;
}

/** Lecture seule, à l'instant présent : la Maintenance garde ses avis et ses permis. */
function Maintenance({ detail, when }: { detail: ShiftDetail; when: (value: string | null) => string }) {
  const { t } = useTranslation("downtime");
  const { notices = [], permits = [] } = detail.maintenance ?? {};
  if (notices.length + permits.length === 0) return null;
  return <section aria-label={t("shifts.maintenance")}>
    <ul className="space-y-1">{permits.map((one) => <li key={one.number}><Link className="text-primary underline-offset-4 hover:underline" to="/maintenance/control?tab=permits">{one.number}</Link>
      {` · ${t(`shifts.permits.${one.status}`)} · ${one.equipment_code} · ${t("stops.order", { number: one.order_number })} · ${t("shifts.validTo", { at: when(one.valid_to) })}`}</li>)}
      {notices.map((one) => <li key={one.number}><Link className="text-primary underline-offset-4 hover:underline" to={`/maintenance/transactions?tab=notifications&search=${encodeURIComponent(one.number)}`}>{one.number}</Link>
        {` · ${[one.type_code, one.equipment_code, one.title, one.breakdown && t("notice.stillOn"), one.order_number && t("stops.order", { number: one.order_number })].filter(Boolean).join(" · ")}`}</li>)}</ul></section>;
}

