import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeShiftRequest } from "@/api/downtime";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { DowntimeStopPanel } from "@/components/downtime/DowntimeStopPanel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useDowntimeShift } from "@/hooks/use-downtime-shifts";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import type { DowntimeReason } from "@/lib/downtime-master";
import { availabilityText } from "@/lib/downtime-report";
import { carriedText, reasonsText, shiftDocument, statusText, type ShiftDetail, type ShiftKey, type ShiftRights, type ShiftSheet } from "@/lib/downtime-shifts";
import { duration, showSiteTime } from "@/lib/downtime-stops";
import { formatDate } from "@/lib/locale-format";

const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";
type Asked = "acknowledge" | "return" | "reopen";
type Send = (action: string, payload?: Record<string, unknown>) => Promise<boolean>;

/** Relevé d'un quart en panneau : ce qui s'est passé, les consignes, puis soumettre, accuser réception, approuver ou renvoyer. */
export function DowntimeShiftPanel({ tenant, shift, rights, reasons, onClose }: { tenant: string; shift: ShiftKey; rights: ShiftRights; reasons: DowntimeReason[]; onClose: () => void }) {
  const { t } = useTranslation("downtime");
  const queryClient = useQueryClient();
  const [revision, setRevision] = useState("");
  const [asked, setAsked] = useState<Asked>();
  const [stop, setStop] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const detail = useDowntimeShift(tenant, shift, revision);
  const data = detail.data, sheet = data?.sheet, record = data?.record;
  const when = (value: string | null) => showSiteTime(value);
  const send: Send = async (action, payload = {}) => {
    if (!data || busy) return false;
    setBusy(true); setError("");
    try {
      // La version et l'empreinte sont celles de l'écran : on n'approuve jamais ce qu'on n'a pas vu.
      await downtimeShiftRequest(tenant, action, { ...shift, version: record?.version ?? 0, seen: sheet?.seen, ...payload });
      return true;
    } catch (refusal) {
      setError(refusal instanceof Error ? refusal.message : t("actionFailed"));
      return false;
    } finally {
      // Même après un refus : le motif est souvent un changement fait ailleurs.
      await queryClient.invalidateQueries({ queryKey: downtimeStopsKey(tenant) });
      setBusy(false);
    }
  };
  const live = revision === "";
  const editable = live && rights.declare && (!record || record.status === "OPEN" || record.status === "RETURNED");
  const canAcknowledge = live && rights.declare && !data?.same_submitter && !record?.acknowledged_at && (record?.status === "SUBMITTED" || record?.status === "APPROVED");
  const deciding = live && rights.approve && record?.status === "SUBMITTED";

  return <Sheet open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <SheetContent className="w-full space-y-4 sm:max-w-3xl">
      <SheetHeader className="pr-8"><SheetTitle>{sheet ? `${sheet.shift_code} · ${formatDate(shift.day)} · ${sheet.line_code}` : `${t("shifts.document")} · ${formatDate(shift.day)}`}</SheetTitle>
        <SheetDescription>{data ? [statusText({ status: record?.status ?? "OPEN", ended: sheet?.ended ?? true }, t), sheet && `${when(sheet.from)} → ${when(sheet.until)}`].filter(Boolean).join(" · ") : t("loading")}</SheetDescription></SheetHeader>
      {detail.isError && <div role="alert" className="space-y-2"><p>{detail.error.message}</p><Button variant="outline" onClick={() => void detail.refetch()}>{t("retry")}</Button></div>}
      {error && !asked && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {data && !sheet && <p role="alert">{t("shifts.blockers.no_shift")}</p>}
      {data && <div className="space-y-5 text-sm">
        {live && record?.status === "RETURNED" && <p className="rounded-md border border-warning bg-warning/10 p-3">{t("shifts.returnedFor", { reason: record.return_reason })}</p>}
        <p className="text-muted-foreground">{data.shown_revision === null ? t("shifts.provisional")
          : t("shifts.frozen", { n: data.shown_revision, name: sheet?.approved_name ?? "—", at: when(data.revisions.find((one) => one.revision === data.shown_revision)?.approved_at ?? null) })}</p>
        <div className="flex flex-wrap items-center gap-2">
          {canAcknowledge && <Button variant={deciding ? "outline" : "default"} disabled={busy} onClick={() => { setError(""); setAsked("acknowledge"); }}>{t("shifts.acknowledge")}</Button>}
          {deciding && <><Button disabled={busy || data.blockers.length > 0} onClick={() => void send("approve")}>{t("shifts.approve")}</Button>
            <Button variant="outline" disabled={busy} onClick={() => { setError(""); setAsked("return"); }}>{t("shifts.return")}</Button></>}
          {live && rights.reopen && record?.status === "APPROVED" && <Button variant="outline" disabled={busy} onClick={() => { setError(""); setAsked("reopen"); }}>{t("shifts.reopen")}</Button>}
          {sheet && <div className="ml-auto"><DocumentPrintButtons testId="dt-quart-print" build={() => shiftDocument(data, sheet, t)} /></div>}
        </div>
        {live && data.blockers.length > 0 && <ul aria-label={t("shifts.beforeApproval")} className="list-disc space-y-1 pl-5">{data.blockers.map((one) => <li key={one}>{t(`shifts.blockers.${one}`)}</li>)}</ul>}
        {/* La clé suit la version : des consignes enregistrées ailleurs remplacent la saisie devenue périmée. */}
        {editable && sheet ? <Notes key={record?.version ?? 0} notes={record?.notes ?? ""} ended={sheet.ended} until={when(sheet.until)} busy={busy} send={send} />
          : <section aria-label={t("shifts.notes")}><h3 className="font-semibold">{t("shifts.notes")}</h3>
            <p className="whitespace-pre-wrap">{(data.shown_revision === null ? record?.notes : sheet?.notes) || t("shifts.noNotes")}</p>
            {live && record?.ack_note && <p className="text-muted-foreground">{t("shifts.ackNote", { note: record.ack_note })}</p>}</section>}
        {sheet && <Figures sheet={sheet} when={when} onOpen={setStop} />}
        <Maintenance detail={data} when={when} />
        {data.revisions.length > 0 && <div className="max-w-sm"><Label htmlFor="dt-q-rev">{t("shifts.shown")}</Label>
          <select id="dt-q-rev" className={FIELD} value={revision} onChange={(event) => setRevision(event.target.value)}><option value="">{t("shifts.current")}</option>
            {data.revisions.map((one) => <option key={one.revision} value={one.revision}>{t("shifts.revision", { n: one.revision })} · {when(one.approved_at)} · {one.approved_name}</option>)}</select></div>}
        {data.history.length > 0 && <section aria-label={t("stops.history")} className="space-y-1"><h3 className="font-semibold">{t("stops.history")}</h3>
          <ol>{data.history.map((one) => <li key={one.version}>{[when(one.at), t(`shifts.actions.${one.action}`), one.actor, one.reason].filter(Boolean).join(" · ")}</li>)}</ol></section>}
      </div>}
      {asked && <Reason action={asked} busy={busy} error={error} onClose={() => { setAsked(undefined); setError(""); }} onSend={async (reason) => { if (await send(asked, { reason })) setAsked(undefined); }} />}
      {stop && <DowntimeStopPanel key={stop} tenant={tenant} id={stop} rights={rights} reasons={reasons} onClose={() => setStop(undefined)} />}
    </SheetContent>
  </Sheet>;
}

function Notes({ notes, ended, until, busy, send }: { notes: string; ended: boolean; until: string; busy: boolean; send: Send }) {
  const { t } = useTranslation("downtime");
  const [text, setText] = useState(notes);
  return <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void send("submit", { notes: text }); }}>
    <Label htmlFor="dt-q-notes">{t("shifts.notes")}</Label>
    <Textarea id="dt-q-notes" rows={3} maxLength={2000} placeholder={t("shifts.notesHint")} value={text} onChange={(event) => setText(event.target.value)} />
    <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={busy || !ended}>{t("shifts.submit")}</Button>
      <Button type="button" variant="outline" disabled={busy || text.trim() === notes} onClick={() => void send("save_notes", { notes: text })}>{t("shifts.saveNotes")}</Button>
      {!ended && <span className="text-muted-foreground">{t("shifts.submitAfter", { at: until })}</span>}</div></form>;
}

function Figures({ sheet, when, onOpen }: { sheet: ShiftSheet; when: (value: string | null) => string; onOpen: (id: string) => void }) {
  const { t } = useTranslation("downtime");
  return <>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([["availability", availabilityText(sheet.totals, t)], ["required", duration(sheet.totals.required)], ["stopped", duration(sheet.stopped)], ["unknown", duration(sheet.totals.unknown)]] as const)
      .map(([key, value]) => <div key={key} data-testid={`dt-quart-${key}`} className="rounded-md border p-3"><dt className="text-muted-foreground">{t(`shifts.cards.${key}`)}</dt><dd className="text-lg font-semibold">{value}</dd></div>)}</dl>
    <section aria-label={t("shifts.journal")} className="space-y-2"><h3 className="font-semibold">{t("shifts.journal")}</h3>
      {sheet.stops.length === 0 ? <p>{t("shifts.empty")}</p> : <Table aria-label={t("shifts.journal")} mobileColumns={[{ label: t("stops.columns.number"), kind: "primary" }, { label: t("stops.columns.point") },
        { label: t("stops.columns.start") }, { label: t("stops.columns.end") }, { label: t("shifts.portion") }, { label: t("stops.columns.reason"), wide: true }]}>
        <TableHeader><TableRow>{(["number", "point", "start", "end"] as const).map((key) => <TableHead key={key}>{t(`stops.columns.${key}`)}</TableHead>)}<TableHead>{t("shifts.portion")}</TableHead><TableHead>{t("stops.columns.reason")}</TableHead></TableRow></TableHeader>
        <TableBody>{sheet.stops.map((stop) => <TableRow key={stop.id}><TableCell><Button variant="link" className="h-auto p-0" onClick={() => onOpen(stop.id)}>{stop.number}</Button></TableCell>
          <TableCell>{stop.point_code}</TableCell><TableCell>{when(stop.started)}</TableCell><TableCell>{when(stop.ended)}</TableCell><TableCell className="whitespace-nowrap tabular-nums">{duration(stop.minutes)}</TableCell>
          <TableCell>{[reasonsText(stop, t), carriedText(stop, t)].filter(Boolean).join(" · ")}</TableCell></TableRow>)}</TableBody></Table>}
      {sheet.stops_total > sheet.stops.length && <p>{t("report.contributionsLimit", { shown: sheet.stops.length })}</p>}</section>
    <section aria-label={t("report.byPoint")} className="space-y-2"><h3 className="font-semibold">{t("report.byPoint")}</h3>
      <Table aria-label={t("report.byPoint")} mobileColumns={[{ label: t("report.columns.point"), kind: "primary" }, { label: t("report.columns.required") }, { label: t("report.columns.retained") }, { label: t("report.columns.unknown") }, { label: t("report.columns.availability") }]}>
        <TableHeader><TableRow>{(["point", "required", "retained", "unknown", "availability"] as const).map((key) => <TableHead key={key}>{t(`report.columns.${key}`)}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{sheet.points.map((point) => <TableRow key={point.id}><TableCell>{point.code} · {point.name}</TableCell><TableCell>{duration(point.required)}</TableCell><TableCell>{duration(point.retained)}</TableCell>
          <TableCell>{duration(point.unknown)}</TableCell><TableCell>{availabilityText(point, t)}</TableCell></TableRow>)}</TableBody></Table></section>
  </>;
}

/** Lecture seule, à l'instant présent : la Maintenance garde ses avis et ses permis. */
function Maintenance({ detail, when }: { detail: ShiftDetail; when: (value: string | null) => string }) {
  const { t } = useTranslation("downtime");
  const { notices = [], permits = [] } = detail.maintenance ?? {};
  if (notices.length + permits.length === 0) return null;
  return <section aria-label={t("shifts.maintenance")} className="space-y-1"><h3 className="font-semibold">{t("shifts.maintenance")}</h3>
    <ul className="space-y-1">{permits.map((one) => <li key={one.number}><Link className="text-primary underline-offset-4 hover:underline" to="/maintenance/control?tab=permits">{one.number}</Link>
      {` · ${t(`shifts.permits.${one.status}`)} · ${one.equipment_code} · ${t("stops.order", { number: one.order_number })} · ${t("shifts.validTo", { at: when(one.valid_to) })}`}</li>)}
      {notices.map((one) => <li key={one.number}><Link className="text-primary underline-offset-4 hover:underline" to={`/maintenance/transactions?tab=notifications&search=${encodeURIComponent(one.number)}`}>{one.number}</Link>
        {` · ${one.equipment_code} · ${one.title}`}</li>)}</ul></section>;
}

function Reason({ action, busy, error, onClose, onSend }: { action: Asked; busy: boolean; error: string; onClose: () => void; onSend: (reason: string) => Promise<void> }) {
  const { t } = useTranslation("downtime");
  const [reason, setReason] = useState("");
  const optional = action === "acknowledge";
  const send = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void onSend(reason); };
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}><DialogContent>
    <DialogHeader><DialogTitle>{t(`shifts.${action}`)}</DialogTitle><DialogDescription>{t(`shifts.help.${action}`)}</DialogDescription></DialogHeader>
    <form className="space-y-3" onSubmit={send}><Label htmlFor="dt-q-reason">{t(optional ? "shifts.remark" : "stops.reason")}</Label>
      <Textarea id="dt-q-reason" rows={2} required={!optional} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter className="gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>{t("cancel")}</Button><Button type="submit" disabled={busy}>{t(`shifts.${action}`)}</Button></DialogFooter></form>
  </DialogContent></Dialog>;
}
