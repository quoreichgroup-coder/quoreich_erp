import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { Attachments } from "@/components/Attachments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { downtimeStopsKey, useDowntimeStop } from "@/hooks/use-downtime-stops";
import type { DowntimeReason } from "@/lib/downtime-master";
import { duration, partDrafts, partsPayload, reasonsFor, showSiteTime, siteNow, splitLast, type DowntimeRights, type DowntimeStop, type DowntimeStopDetail, type PartDraft } from "@/lib/downtime-stops";

const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";
type Send = (action: string, payload?: Record<string, unknown>) => Promise<void>;
type WorkProps = { tenant: string; stop: DowntimeStop; editable: boolean; busy: boolean; send: Send };

/** Un arrêt en panneau : reprise, heures corrigées, parts de motif, avis de maintenance, découpe par quart, pièces et historique. */
export function DowntimeStopPanel({ tenant, id, rights, reasons, onClose }: { tenant: string; id: string; rights: DowntimeRights; reasons: DowntimeReason[]; onClose: () => void }) {
  const { t, i18n } = useTranslation("downtime");
  const queryClient = useQueryClient();
  const detail = useDowntimeStop(tenant, id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stop = detail.data?.stop;
  const when = (value: string | null) => showSiteTime(value, i18n.language);
  const send: Send = async (action, payload = {}) => {
    if (!stop || busy) return;
    setBusy(true);
    setError("");
    try {
      await downtimeStopRequest(tenant, action, { ...payload, stop_id: stop.id, version: stop.version });
      await queryClient.invalidateQueries({ queryKey: downtimeStopsKey(tenant) });
    } catch (refusal) {
      setError(refusal instanceof Error ? refusal.message : t("actionFailed"));
    } finally {
      setBusy(false);
    }
  };
  const work = stop && { tenant, stop, editable: rights.declare && stop.status !== "CANCELLED", busy, send };
  return <Sheet open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <SheetContent className="w-full space-y-4 sm:max-w-3xl">
      <SheetHeader><SheetTitle>{stop ? `${stop.number} · ${stop.point_code}` : t("stops.title")}</SheetTitle>
        <SheetDescription>{stop ? `${t(`stops.statuses.${stop.status}`)} · ${when(stop.started)} → ${when(stop.ended)} · ${duration(stop.minutes)}` : t("loading")}</SheetDescription></SheetHeader>
      {detail.isError && <p role="alert">{detail.error.message}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {detail.data && work && <div className="space-y-5 text-sm">
        {work.stop.observation && <p>{work.stop.observation}</p>}
        {work.stop.cancel_reason && <p>{t("stops.cancelledFor", { reason: work.stop.cancel_reason })}</p>}
        {/* La clé suit la version : une correction faite ailleurs remplace la saisie devenue périmée. */}
        <Qualification key={work.stop.version} {...work} reasons={reasons} />
        {rights.correct && work.stop.status !== "CANCELLED" && <Correction key={`c${work.stop.version}`} stop={work.stop} busy={busy} send={send} />}
        <MaintenanceNotice {...work} canCreate={rights.notify} />
        <Facts detail={detail.data} when={when} />
        <Attachments docType="downtime_stop" docId={work.stop.id} compact />
        {work.editable && <Cancellation busy={busy} send={send} />}
      </div>}
    </SheetContent>
  </Sheet>;
}

function Qualification({ stop, reasons, editable, busy, send }: WorkProps & { reasons: DowntimeReason[] }) {
  const { t, i18n } = useTranslation("downtime");
  const [parts, setParts] = useState<PartDraft[]>(() => partDrafts(stop));
  const [ended, setEnded] = useState(() => siteNow(stop.timezone));
  const choices = reasonsFor(reasons, stop.point_id, stop.segments.map((part) => part.reason_id));
  const change = (index: number, values: Partial<PartDraft>) => setParts(parts.map((part, at) => at === index ? { ...part, ...values } : part));
  return <>
    {editable && stop.status === "OPEN" && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void send("resume", { ended }); }}>
      <div><Label htmlFor="dt-r-end">{t("resumedAt")}</Label><Input id="dt-r-end" type="datetime-local" required value={ended} onChange={(event) => setEnded(event.target.value)} /></div>
      <Button type="submit" disabled={busy}>{t("stops.resume")}</Button></form>}
    <section aria-label={t("stops.parts")} className="space-y-2"><h3 className="font-semibold">{t("stops.parts")}</h3>
      {!editable ? <ul className="space-y-1">{stop.segments.map((part) => <li key={part.from}>
        {showSiteTime(part.from, i18n.language)} → {showSiteTime(part.until, i18n.language)} · {duration(part.minutes)} · {part.reason_name ?? t("stops.toQualify")}
        {` (${t(`master.elements.${part.time_element}`)})`}{part.note && ` · ${part.note}`}</li>)}</ul>
        : <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void send("qualify", { segments: partsPayload(parts) }); }}>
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
        </form>}</section>
  </>;
}

/** Mêmes contrôles qu'à la déclaration, côté base ; l'ancien horaire reste dans l'historique. */
function Correction({ stop, busy, send }: Pick<WorkProps, "stop" | "busy" | "send">) {
  const { t } = useTranslation("downtime");
  const [form, setForm] = useState({ started: stop.started, ended: stop.ended ?? "", reason: "" });
  return <details><summary className="cursor-pointer font-semibold">{t("stops.correct")}</summary>
    <form className="mt-2 grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void send("correct", form); }}>
      <div><Label htmlFor="dt-h-start">{t("stops.start")}</Label><Input id="dt-h-start" type="datetime-local" required value={form.started} onChange={(event) => setForm({ ...form, started: event.target.value })} /></div>
      {stop.ended && <div><Label htmlFor="dt-h-end">{t("stops.end")}</Label><Input id="dt-h-end" type="datetime-local" required value={form.ended} onChange={(event) => setForm({ ...form, ended: event.target.value })} /></div>}
      <div className="sm:col-span-2"><Label htmlFor="dt-h-why">{t("stops.correctReason")}</Label><Input id="dt-h-why" required maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></div>
      <div><Button type="submit" variant="outline" disabled={busy}>{t("stops.saveCorrection")}</Button></div></form></details>;
}

function MaintenanceNotice({ tenant, stop, editable, busy, send, canCreate }: WorkProps & { canCreate: boolean }) {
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
  return <section aria-label={t("stops.notice")} className="space-y-2"><h3 className="font-semibold">{t("stops.notice")}</h3>
    {stop.notice_number && <div className="flex flex-wrap items-center gap-2"><Link className="text-primary underline-offset-4 hover:underline" to={`/maintenance/transactions?tab=notifications&search=${encodeURIComponent(stop.notice_number)}`}>{stop.notice_number}</Link>
      {stop.order_id && <Link className="text-primary underline-offset-4 hover:underline" to={`/maintenance/transactions?tab=orders&order=${stop.order_id}`}>{t("stops.order", { number: stop.order_number })}</Link>}
      {editable && <Button variant="outline" size="sm" disabled={busy} onClick={() => void send("link_notice", { notice_number: "" })}>{t("stops.unlink")}</Button>}</div>}
    {!stop.notice_number && !searchable && <p className="text-muted-foreground">{t(stop.equipment_code ? "stops.noNotice" : "stops.noEquipment")}</p>}
    {searchable && notices.isError && <p className="text-muted-foreground">{notices.error.message}</p>}
    {searchable && !notices.isError && <div className="space-y-3">
      {found.length > 0 && <div className="flex flex-wrap items-end gap-2"><div className="min-w-0"><Label htmlFor="dt-n">{t("stops.existingNotice")}</Label>
        <select id="dt-n" className={FIELD} value={notice} onChange={(event) => setNotice(event.target.value)}><option value="">{t("master.choose")}</option>
          {found.map((one) => <option key={one.number} value={one.number}>{one.number} · {one.title}{one.breakdown && ` · ${t("stops.breakdownNow")}`}</option>)}</select></div>
        <Button variant="outline" disabled={busy || !notice} onClick={() => void send("link_notice", { notice_number: notice })}>{t("stops.link")}</Button></div>}
      {canCreate ? <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={breakdown} onChange={(event) => setBreakdown(event.target.checked)} />{t("stops.asBreakdown")}</label>
        <Button variant="outline" disabled={busy || notices.isPending} onClick={() => void send("create_notice", breakdown ? { breakdown } : {})}>{t("stops.createNotice")}</Button></div>
        : <p className="text-muted-foreground">{t("stops.cannotNotify")}</p>}</div>}
  </section>;
}

function Cancellation({ busy, send }: { busy: boolean; send: Send }) {
  const { t } = useTranslation("downtime");
  const [reason, setReason] = useState("");
  return <form className="flex flex-wrap items-end gap-2 border-t pt-3" onSubmit={(event) => { event.preventDefault(); void send("cancel", { reason }); }}>
    <div className="min-w-0 flex-1"><Label htmlFor="dt-c">{t("stops.cancelReason")}</Label><Input id="dt-c" required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></div>
    <Button type="submit" variant="outline" disabled={busy}>{t("stops.cancelStop")}</Button></form>;
}

function Facts({ detail, when }: { detail: DowntimeStopDetail; when: (value: string | null) => string }) {
  const { t } = useTranslation("downtime");
  const span = (one: { started: string; ended: string | null }) => `${when(one.started)} → ${when(one.ended)}`;
  return <>
    <section aria-label={t("stops.shifts")} className="space-y-1"><h3 className="font-semibold">{t("stops.shifts")}</h3>
      <ul>{detail.shifts.map((shift) => <li key={`${shift.code}:${shift.from}`}>{shift.code} · {when(shift.from)} → {when(shift.until)} · {duration(shift.minutes)}</li>)}
        {(detail.off_shift_minutes > 0 || detail.shifts.length === 0) && <li>{t("stops.offShift")} · {duration(detail.off_shift_minutes)}</li>}</ul></section>
    <section aria-label={t("stops.history")} className="space-y-1"><h3 className="font-semibold">{t("stops.history")}</h3>
      <ol>{detail.history.map((entry, index) => <li key={entry.version}>{when(entry.at)} · {t(`stops.actions.${entry.action}`)}{entry.actor && ` · ${entry.actor}`}
        {entry.action === "correct" && index > 0 && ` · ${span(detail.history[index - 1])} ⇒ ${span(entry)}`}{entry.reason && ` · ${entry.reason}`}</li>)}</ol></section>
  </>;
}
