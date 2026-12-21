import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { Attachments } from "@/components/Attachments";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { downtimeStopsKey, useDowntimeStop } from "@/hooks/use-downtime-stops";
import type { DowntimeReason } from "@/lib/downtime-master";
import { duration, partDrafts, partsPayload, reasonsFor, showSiteTime, siteNow, splitLast, type DowntimeStop, type DowntimeStopDetail, type PartDraft } from "@/lib/downtime-stops";

const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";
type Send = (action: string, payload?: Record<string, unknown>) => Promise<void>;
type WorkProps = { tenant: string; stop: DowntimeStop; editable: boolean; busy: boolean; send: Send };

/** Un arrêt : reprise, parts de motif, avis de maintenance, découpe par quart, pièces et historique. */
export function DowntimeStopDialog({ tenant, id, canDeclare, reasons, onClose }: { tenant: string; id: string; canDeclare: boolean; reasons: DowntimeReason[]; onClose: () => void }) {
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
  const work = stop && { tenant, stop, editable: canDeclare && stop.status !== "CANCELLED", busy, send };
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
      <DialogHeader><DialogTitle>{stop ? `${stop.number} · ${stop.point_code}` : t("stops.title")}</DialogTitle>
        <DialogDescription>{stop ? `${t(`stops.statuses.${stop.status}`)} · ${when(stop.started)} → ${when(stop.ended)} · ${duration(stop.minutes)}` : t("loading")}</DialogDescription></DialogHeader>
      {detail.isError && <p role="alert">{detail.error.message}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {detail.data && work && <div className="space-y-5 text-sm">
        {work.stop.observation && <p>{work.stop.observation}</p>}
        {work.stop.cancel_reason && <p>{t("stops.cancelledFor", { reason: work.stop.cancel_reason })}</p>}
        {/* La clé suit la version : une correction faite ailleurs remplace la saisie devenue périmée. */}
        <Qualification key={work.stop.version} {...work} reasons={reasons} />
        <MaintenanceNotice {...work} />
        <Facts detail={detail.data} when={when} />
        <Attachments docType="downtime_stop" docId={work.stop.id} compact />
        {work.editable && <Cancellation busy={busy} send={send} />}
      </div>}
    </DialogContent>
  </Dialog>;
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

function MaintenanceNotice({ tenant, stop, editable, busy, send }: WorkProps) {
  const { t } = useTranslation("downtime");
  const [notice, setNotice] = useState("");
  const searchable = editable && Boolean(stop.equipment_code) && !stop.notice_number;
  const notices = useQuery({
    queryKey: [...downtimeStopsKey(tenant), "notices", stop.id], enabled: searchable, retry: false,
    queryFn: () => downtimeStopRequest<{ notices: { number: string; title: string; status: string }[] }>(tenant, "search_notices", { stop_id: stop.id }),
  });
  const found = notices.data?.notices ?? [];
  return <section aria-label={t("stops.notice")} className="space-y-2"><h3 className="font-semibold">{t("stops.notice")}</h3>
    {stop.notice_number && <div className="flex flex-wrap items-center gap-2"><span>{stop.notice_number}</span>
      {editable && <Button variant="outline" size="sm" disabled={busy} onClick={() => void send("link_notice", { notice_number: "" })}>{t("stops.unlink")}</Button>}</div>}
    {!stop.notice_number && !searchable && <p className="text-muted-foreground">{t(stop.equipment_code ? "stops.noNotice" : "stops.noEquipment")}</p>}
    {searchable && notices.isError && <p className="text-muted-foreground">{notices.error.message}</p>}
    {searchable && !notices.isError && <div className="flex flex-wrap items-end gap-2">
      {found.length > 0 && <><div className="min-w-0"><Label htmlFor="dt-n">{t("stops.existingNotice")}</Label>
        <select id="dt-n" className={FIELD} value={notice} onChange={(event) => setNotice(event.target.value)}><option value="">{t("master.choose")}</option>
          {found.map((one) => <option key={one.number} value={one.number}>{one.number} · {one.title}</option>)}</select></div>
        <Button variant="outline" disabled={busy || !notice} onClick={() => void send("link_notice", { notice_number: notice })}>{t("stops.link")}</Button></>}
      <Button variant="outline" disabled={busy || notices.isPending} onClick={() => void send("create_notice")}>{t("stops.createNotice")}</Button></div>}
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
  return <>
    <section aria-label={t("stops.shifts")} className="space-y-1"><h3 className="font-semibold">{t("stops.shifts")}</h3>
      <ul>{detail.shifts.map((shift) => <li key={`${shift.code}:${shift.from}`}>{shift.code} · {when(shift.from)} → {when(shift.until)} · {duration(shift.minutes)}</li>)}
        {(detail.off_shift_minutes > 0 || detail.shifts.length === 0) && <li>{t("stops.offShift")} · {duration(detail.off_shift_minutes)}</li>}</ul></section>
    <section aria-label={t("stops.history")} className="space-y-1"><h3 className="font-semibold">{t("stops.history")}</h3>
      <ol>{detail.history.map((entry) => <li key={entry.version}>{when(entry.at)} · {t(`stops.actions.${entry.action}`)}{entry.actor && ` · ${entry.actor}`}</li>)}</ol></section>
  </>;
}
