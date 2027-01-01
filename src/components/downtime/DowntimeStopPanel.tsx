import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { DowntimeReason as ReasonWindow, DowntimeSheet, FIELD, StopStatus, useDowntimeAction } from "@/components/downtime/common";
import { DialogError, GuardedCancel, GuardedDialog, UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PartTabs } from "@/components/maintenance/orders/LineTabs";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { downtimeStopsKey, useDowntimeStop } from "@/hooks/use-downtime-stops";
import type { DowntimeReason, DowntimeRules } from "@/lib/downtime-master";
import { duration, noticeLabel, partDrafts, partsPayload, reasonsFor, showSiteTime, siteNow, splitLast, stopDocument, type DowntimeRights, type DowntimeStop, type DowntimeStopDetail, type PartDraft } from "@/lib/downtime-stops";

type StopAction = "resume" | "qualify" | "correct" | "cancel" | "link_notice" | "notify_maintenance" | "end_breakdown" | "withdraw_notice" | "undo_resume" | "accept_duration";
type Send = (action: StopAction, payload?: Record<string, unknown>) => Promise<boolean>;
type WorkProps = { tenant: string; stop: DowntimeStop; editable: boolean; busy: boolean; send: Send };

/** Un arrêt en panneau : ce qui reste à saisir d'abord (reprise, motifs), puis l'avis, les quarts, les pièces et l'historique par onglets. */
export function DowntimeStopPanel({ tenant, id, rights, reasons, rules, onClose }: { tenant: string; id: string; rights: DowntimeRights; reasons: DowntimeReason[]; rules?: DowntimeRules; onClose: () => void }) {
  const { t } = useTranslation("downtime");
  const detail = useDowntimeStop(tenant, id);
  const { busy, run } = useDowntimeAction(tenant);
  const [asked, setAsked] = useState<"correct" | "cancel" | "accept" | "undo" | "withdraw">();
  const data = detail.data, stop = data?.stop;
  const send: Send = async (action, payload = {}) => {
    if (!stop) return false;
    const done = await run(() => downtimeStopRequest(tenant, action, { ...payload, stop_id: stop.id, version: stop.version }), t(`done.${action}`), stop.number);
    if (done) setAsked(undefined);
    return done;
  };
  const live = stop && stop.status !== "CANCELLED";
  const work = stop && { tenant, stop, editable: rights.declare && stop.status !== "CANCELLED", busy, send };
  // Chacun revient sur ses propres arrêts ; ceux des autres demandent le droit de correction.
  const cancellable = work?.editable && (rights.correct || stop?.own !== false || rules?.cancel_own_only === false);
  return <DowntimeSheet title={stop ? `${stop.number} · ${stop.point_code}` : t("stops.title")} busy={busy} onClose={onClose}
    description={stop ? <span className="flex flex-wrap items-center gap-2"><StopStatus status={stop.status} />{`${showSiteTime(stop.started)} → ${showSiteTime(stop.ended)} · ${duration(stop.minutes)}`}</span> : t("loading")}>
    <LoadError query={detail} />
    {data && work && <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {live && rights.correct && <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsked("correct")}>{t("stops.correct")}</Button>}
        {live && rights.correct && work.stop.status === "CLOSED" && <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsked("undo")}>{t("stops.undoResume")}</Button>}
        {cancellable && <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => setAsked("cancel")}>{t("stops.cancelStop")}</Button>}
        <div className="ml-auto"><DocumentPrintButtons testId="dt-arret-print" build={() => stopDocument(data, t)} /></div></div>
      {work.stop.to_review && <div role="note" className="space-y-2 rounded-md border border-warning bg-warning/10 p-3"><p>{t("stops.longDuration", { duration: duration(work.stop.minutes) })}</p>
        {rights.approve && <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsked("accept")}>{t("stops.acceptDuration")}</Button>}</div>}
      {work.stop.review && <p>{t("stops.durationAccepted", { name: work.stop.review.actor ?? "—", at: showSiteTime(work.stop.review.at), reason: work.stop.review.reason })}</p>}
      {work.stop.equipment_code && <p>{t("notice.machine", { code: [work.stop.equipment_code, work.stop.equipment_name].filter(Boolean).join(" · "), class: t(`notice.classes.${work.stop.criticality ?? "none"}`) })}</p>}
      {work.stop.notice_gap && <div role="note" className={`space-y-2 rounded-md border p-3 ${work.stop.notice_gap === "waiting" ? "" : "border-warning bg-warning/10"}`}><p>{t(`notice.gaps.${work.stop.notice_gap}`)}{work.stop.notice_error && ` ${work.stop.notice_error}`}</p>
        {work.editable && <div className="flex flex-wrap gap-2">
          {(work.stop.notice_gap === "missing" || work.stop.notice_gap === "waiting" || work.stop.notice_gap === "failed" || work.stop.notice_gap === "rejected") && <Button size="sm" disabled={busy} onClick={() => void send("notify_maintenance")}>{t("notice.send")}</Button>}
          {work.stop.notice_gap === "end_missing" && <Button size="sm" disabled={busy} onClick={() => void send("end_breakdown")}>{t("notice.giveEnd")}</Button>}
          {cancellable && <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsked("withdraw")}>{t(work.stop.notice_number ? "notice.withdraw" : "notice.notNeeded")}</Button>}</div>}</div>}
      {work.stop.shutdown && <p>{t("planned.confirms", { plan: work.stop.shutdown })}</p>}
      {work.stop.observation && <p>{work.stop.observation}</p>}
      {work.stop.cancel_reason && <p>{t("stops.cancelledFor", { reason: work.stop.cancel_reason })}</p>}
      {work.editable && work.stop.status === "OPEN" && <div><UnsavedZone version={work.stop.version}><Resume {...work} /></UnsavedZone></div>}
      {/* Une correction faite ailleurs ne remplace jamais une saisie en cours. */}
      <div><UnsavedZone version={work.stop.version}><Qualification {...work} reasons={reasons} /></UnsavedZone></div>
      <PartTabs label={t("stops.details")} tabs={[
        { key: "notice", label: t("stops.notice"), count: work.stop.notice_number ? 1 : 0, content: <MaintenanceNotice {...work} onWithdraw={cancellable ? () => setAsked("withdraw") : undefined} /> },
        { key: "shifts", label: t("stops.shifts"), count: data.shifts.length, content: <ShiftFacts detail={data} /> },
        { key: "files", label: t("stops.files"), content: <Attachments docType="downtime_stop" docId={work.stop.id} compact /> },
        { key: "history", label: t("stops.history"), count: data.history.length, content: <HistoryFacts detail={data} /> }]} />
    </div>}
    {stop && asked === "correct" && <Correction stop={stop} busy={busy} send={send} onClose={() => setAsked(undefined)} />}
    {stop && asked === "accept" && <ReasonWindow title={t("stops.acceptDuration")} help={t("stops.acceptHelp")} busy={busy} onClose={() => setAsked(undefined)} onSend={(reason) => void send("accept_duration", { reason })} />}
    {stop && asked === "undo" && <ReasonWindow title={t("stops.undoResume")} help={t("stops.undoHelp")} busy={busy} onClose={() => setAsked(undefined)} onSend={(reason) => void send("undo_resume", { reason })} />}
    {stop && asked === "withdraw" && <ReasonWindow title={t(stop.notice_number ? "notice.withdraw" : "notice.notNeeded")} help={t(stop.notice_created && stop.notice_status === "new" ? "notice.withdrawHelp" : stop.notice_number ? "notice.unlinkHelp" : "notice.notNeededHelp")} busy={busy} onClose={() => setAsked(undefined)} onSend={(reason) => void send("withdraw_notice", { reason })} />}
    {stop && asked === "cancel" && <ReasonWindow title={t("stops.cancelStop")} help={t("stops.cancelHelp")} busy={busy} onClose={() => setAsked(undefined)} onSend={(reason) => void send("cancel", { reason })} />}
  </DowntimeSheet>;
}

function Resume({ stop, busy, send }: WorkProps) {
  const { t } = useTranslation("downtime");
  const { saved } = useUnsavedZone();
  const [ended, setEnded] = useState(() => siteNow(stop.timezone));
  const [over, setOver] = useState(true);
  const running = Boolean(stop.notice_breakdown && !stop.notice_end);
  return <form className="flex flex-wrap items-end gap-2" onSubmit={async (event) => { event.preventDefault(); if (await send("resume", { ended, ...(running && { end_breakdown: over }) })) saved(); }}>
    <div><Label htmlFor="dt-r-end">{t("resumedAt")}</Label><Input id="dt-r-end" type="datetime-local" required value={ended} onChange={(event) => setEnded(event.target.value)} /></div>
    {running && <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={over} onChange={(event) => setOver(event.target.checked)} />{t("notice.over", { number: stop.notice_number })}</label>}
    <Button type="submit" disabled={busy}>{t("stops.resume")}</Button></form>;
}

function Qualification({ stop, reasons, editable, busy, send }: WorkProps & { reasons: DowntimeReason[] }) {
  const { t } = useTranslation("downtime");
  const [parts, setParts] = useState<PartDraft[]>(() => partDrafts(stop));
  const { saved } = useUnsavedZone();
  const choices = reasonsFor(reasons, stop.point_id, stop.segments.map((part) => part.reason_id));
  const change = (index: number, values: Partial<PartDraft>) => setParts(parts.map((part, at) => at === index ? { ...part, ...values } : part));
  return <section aria-label={t("stops.parts")} className="space-y-2"><h3 className="font-semibold">{t("stops.parts")}</h3>
      {!editable ? <ul className="space-y-1">{stop.segments.map((part) => <li key={part.from}>
        {showSiteTime(part.from)} → {showSiteTime(part.until)} · {duration(part.minutes)} · {part.reason_name ?? t("stops.toQualify")}
        {` (${t(`master.elements.${part.time_element}`)})`}{part.note && ` · ${part.note}`}</li>)}</ul>
        : <form className="space-y-2" onSubmit={async (event) => { event.preventDefault(); if (await send("qualify", { segments: partsPayload(parts) })) saved(); }}>
          {parts.map((part, index) => {
            const n = index + 1;
            return <div key={index} className="grid gap-2 sm:grid-cols-[1fr_12rem_1fr_auto]">
              <select aria-label={t("stops.partReason", { n })} className={FIELD} value={part.reason_id} onChange={(event) => change(index, { reason_id: event.target.value })}>
                <option value="">{t("stops.toQualify")}</option>
                {choices.map((reason) => <option key={reason.id} value={reason.id}>{reason.code} · {reason.name}</option>)}</select>
              {n === parts.length ? <span className="self-center">{stop.ended ? t("stops.untilResumed") : t("stops.untilNow")}</span>
                : <Input aria-label={t("stops.partUntil", { n })} type="datetime-local" required min={stop.started} max={stop.ended ?? undefined} value={part.until}
                  onChange={(event) => change(index, { until: event.target.value })} />}
              <Input aria-label={t("stops.partNote", { n })} placeholder={t("stops.note")} maxLength={500} value={part.note} onChange={(event) => change(index, { note: event.target.value })} />
              {parts.length > 1 && <Button type="button" variant="ghost" aria-label={t("stops.removePart", { n })} onClick={() => setParts(parts.filter((_, at) => at !== index))}>×</Button>}
            </div>;
          })}
          <p className="text-muted-foreground">{t("stops.partsHelp")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={busy || parts.length >= 50} onClick={() => setParts(splitLast(parts))}>{t("stops.split")}</Button>
            <Button type="submit" disabled={busy}>{t("stops.saveParts")}</Button></div>
        </form>}</section>;
}

/** Mêmes contrôles qu'à la déclaration, côté base ; l'ancien horaire reste dans l'historique. */
function Correction({ stop, busy, send, onClose }: Pick<WorkProps, "stop" | "busy" | "send"> & { onClose: () => void }) {
  const { t } = useTranslation("downtime");
  const [form, setForm] = useState({ started: stop.started, ended: stop.ended ?? "", reason: "" });
  return <GuardedDialog busy={busy} onClose={onClose}><DialogContent>
    <DialogHeader><DialogTitle>{t("stops.correct")}</DialogTitle><DialogDescription>{t("stops.correctHelp")}</DialogDescription></DialogHeader>
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void send("correct", form); }}>
      <div><Label htmlFor="dt-h-start">{t("stops.start")}</Label><Input id="dt-h-start" type="datetime-local" required value={form.started} onChange={(event) => setForm({ ...form, started: event.target.value })} /></div>
      {stop.ended && <div><Label htmlFor="dt-h-end">{t("stops.end")}</Label><Input id="dt-h-end" type="datetime-local" required value={form.ended} onChange={(event) => setForm({ ...form, ended: event.target.value })} /></div>}
      <div className="sm:col-span-2"><Label htmlFor="dt-h-why">{t("stops.correctReason")}</Label><Input id="dt-h-why" required maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></div>
      <div className="sm:col-span-2"><DialogError /></div>
      <DialogFooter className="gap-2 sm:col-span-2"><GuardedCancel>{t("back")}</GuardedCancel><Button type="submit" disabled={busy}>{t("stops.saveCorrection")}</Button></DialogFooter></form>
  </DialogContent></GuardedDialog>;
}

function MaintenanceNotice({ tenant, stop, editable, busy, send, onWithdraw }: WorkProps & { onWithdraw?: () => void }) {
  const { t } = useTranslation("downtime");
  const [picked, setNotice] = useState<string>();
  const [breakdown, setBreakdown] = useState(false);
  const searchable = editable && Boolean(stop.equipment_code) && !stop.notice_number;
  const notices = useQuery({
    queryKey: [...downtimeStopsKey(tenant), "notices", stop.id], enabled: searchable, retry: false,
    queryFn: () => downtimeStopRequest<{ notices: { number: string; title: string; status: string; breakdown: boolean }[] }>(tenant, "search_notices", { stop_id: stop.id }),
  });
  const found = notices.data?.notices ?? [];
  // Une panne déjà déclarée pendant l'arrêt : c'est l'avis à lier, il est proposé d'office.
  const notice = picked ?? found.find((one) => one.breakdown)?.number ?? "";
  return <section aria-label={t("stops.notice")} className="space-y-2">
    {stop.notice_number && <div className="flex flex-wrap items-center gap-2">{stop.notice_id ? <Link className="text-primary underline-offset-4 hover:underline" to={`/maintenance/transactions?notification=${stop.notice_id}`}>{noticeLabel(stop)}</Link> : <span className="font-medium">{noticeLabel(stop)}</span>}
      {stop.notice_status && <span>{t(`notice.statuses.${stop.notice_status}`)}</span>}{stop.notice_breakdown && <span className="text-muted-foreground">{t(stop.notice_end ? "notice.ended" : "notice.stillOn", { at: showSiteTime(stop.notice_end ?? null) })}</span>}
      {stop.order_id && <Link className="text-primary underline-offset-4 hover:underline" to={`/maintenance/transactions?tab=orders&order=${stop.order_id}`}>{t("stops.order", { number: stop.order_number })}</Link>}
      {onWithdraw && <Button variant="outline" size="sm" disabled={busy} onClick={onWithdraw}>{t("notice.withdraw")}</Button>}</div>}
    {!stop.notice_number && !searchable && <p className="text-muted-foreground">{t(stop.equipment_code ? "stops.noNotice" : "stops.noEquipment")}</p>}
    {searchable && <div className="space-y-3">
      {found.length > 0 && <div className="flex flex-wrap items-end gap-2"><div className="min-w-0"><Label htmlFor="dt-n">{t("stops.existingNotice")}</Label>
        <select id="dt-n" className={FIELD} value={notice} onChange={(event) => setNotice(event.target.value)}><option value="">{t("master.choose")}</option>
          {found.map((one) => <option key={one.number} value={one.number}>{one.number} · {one.title}{one.breakdown && ` · ${t("stops.breakdownNow")}`}</option>)}</select></div>
        <Button variant="outline" disabled={busy || !notice} onClick={() => void send("link_notice", { notice_number: notice })}>{t("stops.link")}</Button></div>}
      <div className="flex flex-wrap items-center gap-3">
        {!stop.breakdown && <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={breakdown} onChange={(event) => setBreakdown(event.target.checked)} />{t("stops.asBreakdown")}</label>}
        <Button variant="outline" disabled={busy || notices.isPending} onClick={() => void send("notify_maintenance", breakdown ? { breakdown } : {})}>{t("notice.send")}</Button></div>
      <p className="text-muted-foreground">{t("notice.noOrder")}</p></div>}
  </section>;
}

function ShiftFacts({ detail }: { detail: DowntimeStopDetail }) {
  const { t } = useTranslation("downtime");
  return <section aria-label={t("stops.shifts")}><ul className="space-y-1">{detail.shifts.map((shift) => <li key={`${shift.code}:${shift.from}`}>{shift.code} · {showSiteTime(shift.from)} → {showSiteTime(shift.until)} · {duration(shift.minutes)}</li>)}
    {(detail.off_shift_minutes > 0 || detail.shifts.length === 0) && <li>{t("stops.offShift")} · {duration(detail.off_shift_minutes)}</li>}</ul></section>;
}

function HistoryFacts({ detail }: { detail: DowntimeStopDetail }) {
  const { t } = useTranslation("downtime");
  const span = (one: { started: string; ended: string | null }) => `${showSiteTime(one.started)} → ${showSiteTime(one.ended)}`;
  return <section aria-label={t("stops.history")}><ol className="space-y-1">{detail.history.map((entry, index) => <li key={entry.version}>{showSiteTime(entry.at)} · {t(`stops.actions.${entry.action}`)}{entry.actor && ` · ${entry.actor}`}
    {entry.action === "correct" && index > 0 && ` · ${span(detail.history[index - 1])} ⇒ ${span(entry)}`}{entry.reason && ` · ${entry.reason}`}</li>)}</ol></section>;
}
