import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { DowntimeChecks } from "@/components/downtime/DowntimeChecks";
import { DowntimeStopPanel } from "@/components/downtime/DowntimeStopPanel";
import { ExportMenu } from "@/components/ExportMenu";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { allStops, downtimeStopsKey, useDowntimeRegister, type StopFilter } from "@/hooks/use-downtime-stops";
import { duration, exportRows, reasonsFor, showSiteTime, siteNow, type DowntimeRights, type DowntimeStop } from "@/lib/downtime-stops";
import { exportTable, type ExportFormat } from "@/lib/table-export";

const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";
const NO_FILTER: StopFilter = { status: "", point_id: "", from: "", to: "", to_qualify: false };
type Declaration = { request_key: string; point_id: string; started: string; ended: string; reason_id: string; observation: string };

/** Arrêts réels : état des points (Contrôle), registre et déclaration (Transactions). */
export function DowntimeStops({ tenant, view, rights, pointId = "" }: {
  tenant: string; view: "control" | "transactions"; rights: DowntimeRights; pointId?: string;
}) {
  const { t, i18n } = useTranslation("downtime");
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState({ ...NO_FILTER, point_id: pointId });
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState<Declaration>();
  const [opened, setOpened] = useState<string>();
  const [checked, setChecked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const register = useDowntimeRegister(tenant, filter, offset);
  const master = useDowntimeMaster(tenant);
  const data = register.data;
  if (register.isPending) return <p role="status">{t("loading")}</p>;
  if (register.isError || !data) return <div role="alert" className="space-y-2"><p>{register.error?.message}</p>
    <Button variant="outline" onClick={() => void register.refetch()}>{t("retry")}</Button></div>;

  const points = data.points;
  const when = (value: string | null) => showSiteTime(value, i18n.language);
  const narrow = (values: Partial<StopFilter>) => { setOffset(0); setFilter({ ...filter, ...values }); };
  const change = (values: Partial<Declaration>) => setDraft((current) => current && { ...current, ...values });
  const reasonsOf = (stop: DowntimeStop) => [...new Set(stop.segments.map((part) => part.reason_name ?? t("stops.toQualify")))].join(", ");
  const reasons = reasonsFor(master.data?.reasons ?? [], draft?.point_id ?? "");
  const start = (pointId: string) => {
    const point = points.find((one) => one.id === pointId);
    setError("");
    // La clé reste la même tant que le formulaire est ouvert : un renvoi après coupure ne crée pas un second arrêt.
    setDraft({ request_key: crypto.randomUUID(), point_id: pointId, started: point ? siteNow(point.timezone) : "", ended: "", reason_id: "", observation: "" });
  };

  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (refusal) {
      setError(refusal instanceof Error ? refusal.message : t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }
  const send = (action: string, payload: Record<string, unknown>) => run(async () => {
    await downtimeStopRequest(tenant, action, payload);
    await queryClient.invalidateQueries({ queryKey: downtimeStopsKey(tenant) });
    setDraft(undefined);
  });
  const declare = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (draft) void send("declare", draft); };
  const download = (format: ExportFormat) => run(async () => {
    const rows = exportRows(await allStops(tenant, filter))
      .map((row) => ({ ...row, status: t(`stops.statuses.${row.status}`), timeElement: t(`master.elements.${row.timeElement}`) }));
    const keys = ["number", "status", "line", "point", "equipment", "start", "end", "minutes", "reason", "timeElement", "observation", "notice"] as const;
    exportTable(format, rows, keys.map((key) => ({ key, header: t(`stops.columns.${key}`) })), "downtime-stops", t("stops.title"));
  });

  return <section aria-label={t(view === "control" ? "stops.pointsTitle" : "stops.title")} className="space-y-4">
    {error && !draft && <p role="alert" className="text-destructive">{error}</p>}
    {points.length === 0 && <p>{t("stops.noPoint")}</p>}
    {view === "control" && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{points.map((point) => <Card key={point.id} data-testid={`dt-state-${point.code}`}>
      <CardHeader className="pb-2"><CardTitle className="text-base">{point.code} · {point.name}</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="font-semibold">{t(`states.${point.state}`)}{point.open_stop && ` · ${point.open_stop}`}</p>
        <p className="text-muted-foreground">{point.state === "UNKNOWN" ? t("stops.unknownHelp") : t("stops.since", { at: when(point.state_since) })}</p>
        <div className="flex flex-wrap gap-2">
          {rights.observe && point.state !== "STOPPED" && <Button size="sm" variant="outline" disabled={busy} aria-label={t("stops.confirmRunningOf", { code: point.code })}
            onClick={() => void send("confirm_running", { point_id: point.id })}>{t("stops.confirmRunning")}</Button>}
          {rights.declare && point.state !== "STOPPED" && <Button size="sm" disabled={busy} aria-label={t("stops.declareOf", { code: point.code })}
            onClick={() => start(point.id)}>{t("stops.declare")}</Button>}
          <Button size="sm" variant="ghost" aria-label={t("checks.openOf", { code: point.code })} onClick={() => setChecked(point.id)}>{t("checks.open")}</Button>
        </div>
      </CardContent></Card>)}</div>}

    {view === "transactions" && <>
      <div className="flex flex-wrap items-end gap-3">
        <div><Label htmlFor="dt-f-status">{t("stops.filterStatus")}</Label>
          <select id="dt-f-status" className={FIELD} value={filter.status} onChange={(event) => narrow({ status: event.target.value })}>
            <option value="">{t("stops.all")}</option>
            {(["OPEN", "CLOSED", "CANCELLED"] as const).map((status) => <option key={status} value={status}>{t(`stops.statuses.${status}`)}</option>)}</select></div>
        <div><Label htmlFor="dt-f-point">{t("stops.filterPoint")}</Label>
          <select id="dt-f-point" className={FIELD} value={filter.point_id} onChange={(event) => narrow({ point_id: event.target.value })}>
            <option value="">{t("stops.all")}</option>
            {points.map((point) => <option key={point.id} value={point.id}>{point.code} · {point.name}</option>)}</select></div>
        <div><Label htmlFor="dt-f-from">{t("stops.from")}</Label><Input id="dt-f-from" type="date" value={filter.from} onChange={(event) => narrow({ from: event.target.value })} /></div>
        <div><Label htmlFor="dt-f-to">{t("stops.to")}</Label><Input id="dt-f-to" type="date" value={filter.to} onChange={(event) => narrow({ to: event.target.value })} /></div>
        <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={filter.to_qualify} onChange={(event) => narrow({ to_qualify: event.target.checked })} />
          {t("stops.onlyToQualify", { count: data.to_qualify })}</label>
        <div className="ml-auto flex flex-wrap gap-2">
          <ExportMenu variant="outline" disabled={busy || data.total === 0} onPick={(format) => void download(format)}>{t("master.export")}</ExportMenu>
          {rights.declare && <Button disabled={busy || points.length === 0} onClick={() => start(points.length === 1 ? points[0].id : "")}>{t("stops.declare")}</Button>}
        </div>
      </div>
      {data.stops.length === 0 ? <p>{t("stops.empty")}</p> : <Table aria-label={t("stops.title")} mobileColumns={[
        { label: t("stops.columns.number"), kind: "primary" }, { label: t("stops.columns.point") }, { label: t("stops.columns.start") }, { label: t("stops.columns.end") },
        { label: t("stops.columns.duration") }, { label: t("stops.columns.reason"), wide: true }, { label: t("stops.columns.status") }]}>
        <TableHeader><TableRow>{(["number", "point", "start", "end", "duration", "reason", "status"] as const)
          .map((key) => <TableHead key={key}>{t(`stops.columns.${key}`)}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{data.stops.map((stop) => <TableRow key={stop.id}>
          <TableCell><Button variant="link" className="h-auto p-0" onClick={() => setOpened(stop.id)}>{stop.number}</Button></TableCell>
          <TableCell>{stop.line_code} · {stop.point_code}</TableCell><TableCell>{when(stop.started)}</TableCell><TableCell>{when(stop.ended)}</TableCell>
          <TableCell className="tabular-nums">{duration(stop.minutes)}</TableCell><TableCell>{reasonsOf(stop)}</TableCell>
          <TableCell>{t(`stops.statuses.${stop.status}`)}</TableCell>
        </TableRow>)}</TableBody></Table>}
      {data.total > 25 && <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>{t("previous")}</Button>
        <span>{`${offset + 1}–${offset + data.stops.length} / ${data.total}`}</span>
        <Button variant="outline" disabled={offset + 25 >= data.total} onClick={() => setOffset(offset + 25)}>{t("next")}</Button></div>}
    </>}

    <Dialog open={Boolean(draft)} onOpenChange={(open) => { if (!open && !busy) { setDraft(undefined); setError(""); } }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>{t("stops.declare")}</DialogTitle><DialogDescription>{t("stops.declareHelp")}</DialogDescription></DialogHeader>
        {draft && <form onSubmit={declare} className="space-y-3">
          <div><Label htmlFor="dt-s-point">{t("stops.columns.point")}</Label>
            <select id="dt-s-point" className={FIELD} required value={draft.point_id} onChange={(event) => {
              const point = points.find((one) => one.id === event.target.value);
              change({ point_id: event.target.value, reason_id: "", ...(point && !draft.started && { started: siteNow(point.timezone) }) });
            }}><option value="">{t("master.choose")}</option>
              {points.map((point) => <option key={point.id} value={point.id}>{point.code} · {point.name}</option>)}</select></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="dt-s-start">{t("stops.start")}</Label>
              <Input id="dt-s-start" type="datetime-local" required value={draft.started} onChange={(event) => change({ started: event.target.value })} /></div>
            <div><Label htmlFor="dt-s-end">{t("stops.end")}</Label>
              <Input id="dt-s-end" type="datetime-local" value={draft.ended} onChange={(event) => change({ ended: event.target.value })} /></div>
          </div>
          <div><Label htmlFor="dt-s-reason">{t("stops.reason")}</Label>
            <select id="dt-s-reason" className={FIELD} value={draft.reason_id} onChange={(event) => change({ reason_id: event.target.value })}>
              <option value="">{t("stops.toQualify")}</option>
              {reasons.map((reason) => <option key={reason.id} value={reason.id}>{reason.code} · {reason.name}</option>)}</select></div>
          <div><Label htmlFor="dt-s-note">{t("stops.observation")}</Label>
            <Input id="dt-s-note" maxLength={500} value={draft.observation} onChange={(event) => change({ observation: event.target.value })} /></div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(undefined); setError(""); }}>{t("cancel")}</Button>
            <Button type="submit" disabled={busy}>{t("master.save")}</Button></DialogFooter>
        </form>}
      </DialogContent>
    </Dialog>
    {opened && <DowntimeStopPanel key={opened} tenant={tenant} id={opened} rights={rights} reasons={master.data?.reasons ?? []} onClose={() => setOpened(undefined)} />}
    {points.filter((point) => point.id === checked).map((point) => <DowntimeChecks key={point.id} tenant={tenant} point={point} rights={rights} onClose={() => setChecked(undefined)} />)}
  </section>;
}
