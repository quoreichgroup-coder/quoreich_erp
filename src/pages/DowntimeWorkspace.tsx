import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Breadcrumb } from "@/components/Breadcrumb";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downtimeEventsBetween, downtimePilotRequest, type DowntimeEvent, type DowntimePilotSnapshot, type DowntimePoint } from "@/api/downtime";
import { DowntimeMasterData } from "@/components/downtime/DowntimeMasterData";
import { DowntimeReport } from "@/components/downtime/DowntimeReport";
import { DowntimeRulesCard } from "@/components/downtime/DowntimeRulesCard";
import { DowntimeStops } from "@/components/downtime/DowntimeStops";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { currentShift, portionsForShift, shiftWindow, type ShiftCode } from "@/lib/downtime-shifts";

export type DowntimeView = "overview" | "control" | "transactions" | "master-data" | "reporting" | "settings" | "shifts";
const STATES = ["RUNNING", "STOPPED", "DEGRADED", "IDLE", "STANDBY", "UNKNOWN"] as const;
const EVENT_STATES = STATES.filter((state) => state !== "RUNNING");

/** Valeur d'un champ date-heure local, à la minute. */
function localInput(value = new Date()) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";

function pointLabel(point: DowntimePoint) { return `${point.point_ref} · ${point.label}`; }

export default function DowntimeWorkspace({ view }: { view: DowntimeView }) {
  const { t, i18n } = useTranslation("downtime");
  const [params] = useSearchParams();
  const tenant = useTenantId();
  const access = useMyAccess();
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [pointRef, setPointRef] = useState("");
  const [observedState, setObservedState] = useState<(typeof STATES)[number]>("UNKNOWN");
  const [eventState, setEventState] = useState<(typeof EVENT_STATES)[number]>("STOPPED");
  const [observation, setObservation] = useState("");
  const [startedLocal, setStartedLocal] = useState(() => localInput());
  const [planned, setPlanned] = useState(false);
  const [shiftDay, setShiftDay] = useState(() => currentShift().day);
  const [shiftCode, setShiftCode] = useState<ShiftCode>(() => currentShift().code);
  const can = (permission: string) => access.data?.permissions.includes(permission) ?? false;
  const canDeclare = can("downtime.declare");
  const canObserve = can("downtime.observe");
  const snapshot = useQuery({
    queryKey: ["downtime-pilot", tenant.data, offset],
    enabled: Boolean(tenant.data), retry: false,
    queryFn: () => downtimePilotRequest<DowntimePilotSnapshot>(tenant.data!, "snapshot", { limit: 25, offset }),
  });
  const selectedShift = shiftWindow(shiftDay, shiftCode);
  const shiftEvents = useQuery({
    queryKey: ["downtime-pilot", tenant.data, "shift", shiftDay, shiftCode],
    enabled: Boolean(tenant.data && view === "shifts" && selectedShift), retry: false,
    queryFn: () => downtimeEventsBetween(tenant.data!, selectedShift!.startsAt, selectedShift!.endsAt),
  });
  const [resuming, setResuming] = useState<DowntimeEvent>();
  const [endedLocal, setEndedLocal] = useState("");
  const data = snapshot.data;
  const selectedPoint = pointRef || data?.points[0]?.point_ref || "";
  const date = (value: string | null) => value ? new Date(value).toLocaleString(i18n.language) : "—";

  async function act(action: string, payload: Record<string, unknown> = {}): Promise<boolean> {
    if (!tenant.data || busy) return false;
    setBusy(true); setActionError("");
    try {
      await downtimePilotRequest(tenant.data, action, payload);
      if (action === "declare_event") setOffset(0);
      await queryClient.invalidateQueries({ queryKey: ["downtime-pilot", tenant.data] });
      return true;
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("actionFailed"));
      return false;
    } finally { setBusy(false); }
  }

  function declare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = new Date(startedLocal);
    if (!selectedPoint || !Number.isFinite(parsed.getTime())) { setActionError(t("invalidStart")); return; }
    void act("declare_event", { point_ref: selectedPoint, event_state: eventState,
      started_at: parsed.toISOString(), planned, observation }).then((done) => {
      if (done) { setObservation(""); setPlanned(false); setStartedLocal(localInput()); }
    });
  }

  function askResumption(event: DowntimeEvent) {
    setActionError(""); setEndedLocal(localInput()); setResuming(event);
  }

  function confirmResumption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ended = new Date(endedLocal);
    if (!resuming || !Number.isFinite(ended.getTime())) { setActionError(t("invalidEnd")); return; }
    void act("confirm_resumption", { event_id: resuming.id, version: resuming.version, ended_at: ended.toISOString() })
      .then((done) => { if (done) setResuming(undefined); });
  }

  function observe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedPoint) return;
    void act("observe_point", { point_ref: selectedPoint, state: observedState, observation }).then((done) => { if (done) setObservation(""); });
  }

  const title = t(`views.${view}.title`);
  const description = t(`views.${view}.description`);
  const pointOptions = data?.points.map((point) => <option key={point.point_ref} value={point.point_ref}>{pointLabel(point)}</option>);
  const empty = data && data.points.length === 0;
  const metrics = data?.summary;
  const shiftPortions = selectedShift ? portionsForShift(shiftEvents.data ?? [], selectedShift) : [];
  // Minutes d'arrêt : comme au tableau de bord, seul l'état STOPPED est un arrêt.
  const shiftSeconds = shiftPortions.filter((portion) => portion.event.event_state === "STOPPED").reduce((sum, portion) => sum + portion.seconds, 0);

  return <PageShell>
    <Breadcrumb items={view === "overview" ? [{ label: "Downtime" }] : [{ label: "Downtime", href: "/downtime" }, { label: title.replace(/^Downtime — /, "") }]} />
    <PageHeader title={title} description={description} actions={<Button variant="outline" asChild><Link to="/downtime/import">{t("importCsv")}</Link></Button>} />
    {tenant.data && view === "master-data" && <DowntimeMasterData tenant={tenant.data} canManage={can("downtime.master")} />}
    {tenant.data && view === "settings" && <DowntimeRulesCard tenant={tenant.data} canEdit={can("downtime.settings")} />}
    {tenant.data && can("downtime.read") && (view === "control" || view === "transactions")
      && <DowntimeStops tenant={tenant.data} view={view} canDeclare={canDeclare} canObserve={canObserve} pointId={params.get("point") ?? ""} />}
    {tenant.data && can("downtime.read") && (view === "overview" || view === "reporting")
      && <DowntimeReport key={view} tenant={tenant.data} view={view} canDeclare={canDeclare} />}
    {view !== "shifts" && <h2 className="text-xl font-semibold">{t("pilotData")}</h2>}
    <p className="text-sm text-muted-foreground">{t("pilotNotice")}</p>
    {tenant.isError && <p role="alert">{tenant.error?.message}</p>}
    {snapshot.isLoading && <p role="status">{t("loading")}</p>}
    {snapshot.isError && <div role="alert" className="space-y-2"><p>{snapshot.error.message}</p><Button variant="outline" onClick={() => void snapshot.refetch()}>{t("retry")}</Button></div>}
    {actionError && !resuming && <p role="alert" className="text-destructive">{actionError}</p>}
    {empty && <Card><CardContent className="space-y-3 pt-6"><p>{t("emptyPilot")}</p>
      {canDeclare && <Button disabled={busy} onClick={() => void act("initialize_synthetic_points")}>{t("initialize")}</Button>}
    </CardContent></Card>}

    {data && !empty && (view === "overview" || view === "reporting") && <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {([
          ["openEvents", metrics?.open_events], ["closedStopMinutes", Math.round((metrics?.closed_stop_seconds ?? 0) / 60)],
          ["plannedEvents", metrics?.planned_events], ["unknownPoints", metrics?.unknown_points],
        ] as const).map(([key, value]) => <Card key={key}><CardHeader className="pb-1"><CardTitle className="text-sm">{t(`metrics.${key}`)}</CardTitle></CardHeader><CardContent><strong className="text-2xl">{value}</strong></CardContent></Card>)}
      </div>
      <Card><CardContent className="space-y-2 pt-6"><p className="font-medium">{t("availability")}: {t("notCalculable")}</p>
        <p className="text-sm text-muted-foreground">{t("availabilityReason")}</p></CardContent></Card>
    </>}

    {data && !empty && (view === "overview" || view === "control" || view === "master-data") && <>
      <h2 className="text-xl font-semibold">{t("points")}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{data.points.map((point) => <Card key={point.point_ref}>
        <CardHeader className="pb-2"><CardTitle className="text-base">{pointLabel(point)}</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm"><p className="font-semibold">{t(`states.${point.state}`)}</p>
          <p>{t("observedAt")}: {date(point.observed_at)}</p>
          <p className="text-muted-foreground">{point.observation || t("noObservation")}</p>
        </CardContent></Card>)}</div>
    </>}

    {data && !empty && view === "control" && <Card><CardHeader><CardTitle>{t("observeTitle")}</CardTitle></CardHeader>
      <CardContent><form onSubmit={observe} className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="dt-observe-point">{t("point")}</Label><select id="dt-observe-point" className={FIELD} value={selectedPoint} onChange={(event) => setPointRef(event.target.value)}>{pointOptions}</select></div>
        <div><Label htmlFor="dt-observe-state">{t("state")}</Label><select id="dt-observe-state" className={FIELD} value={observedState} onChange={(event) => setObservedState(event.target.value as typeof observedState)}>{STATES.map((state) => <option key={state} value={state}>{t(`states.${state}`)}</option>)}</select></div>
        <div className="sm:col-span-2"><Label htmlFor="dt-observe-note">{t("observation")}</Label><Input id="dt-observe-note" maxLength={500} value={observation} onChange={(event) => setObservation(event.target.value)} /></div>
        <div><Button type="submit" disabled={!canObserve || busy}>{t("recordObservation")}</Button></div>
      </form></CardContent></Card>}

    {data && !empty && view === "transactions" && <Card><CardHeader><CardTitle>{t("declareTitle")}</CardTitle></CardHeader>
      <CardContent><form onSubmit={declare} className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="dt-declare-point">{t("point")}</Label><select id="dt-declare-point" className={FIELD} value={selectedPoint} onChange={(event) => setPointRef(event.target.value)}>{pointOptions}</select></div>
        <div><Label htmlFor="dt-declare-state">{t("state")}</Label><select id="dt-declare-state" className={FIELD} value={eventState} onChange={(event) => setEventState(event.target.value as typeof eventState)}>{EVENT_STATES.map((state) => <option key={state} value={state}>{t(`states.${state}`)}</option>)}</select></div>
        <div><Label htmlFor="dt-start">{t("start")}</Label><Input id="dt-start" type="datetime-local" value={startedLocal} onChange={(event) => setStartedLocal(event.target.value)} required /></div>
        <div className="flex items-center gap-2 pt-6"><input id="dt-planned" type="checkbox" checked={planned} onChange={(event) => setPlanned(event.target.checked)} /><Label htmlFor="dt-planned">{t("planned")}</Label></div>
        <div className="sm:col-span-2"><Label htmlFor="dt-declare-note">{t("observation")}</Label><Input id="dt-declare-note" maxLength={500} value={observation} onChange={(event) => setObservation(event.target.value)} /></div>
        <div><Button type="submit" disabled={!canDeclare || busy}>{t("declare")}</Button></div>
      </form></CardContent></Card>}

    {data && !empty && (view === "overview" || view === "control" || view === "transactions") && <>
      <h2 className="text-xl font-semibold">{t("events")}</h2>
      <Table aria-label={t("events")} mobileColumns={[{ label: t("number"), kind: "primary" }, { label: t("point") }, { label: t("state") }, { label: t("start") }, { label: t("end") }, { label: t("actions"), wide: true }]}>
        <TableHeader><TableRow><TableHead>{t("number")}</TableHead><TableHead>{t("point")}</TableHead><TableHead>{t("state")}</TableHead><TableHead>{t("start")}</TableHead><TableHead>{t("end")}</TableHead><TableHead>{t("actions")}</TableHead></TableRow></TableHeader>
        <TableBody>{data.events.map((event: DowntimeEvent) => <TableRow key={event.id}>
          <TableCell>{event.event_no}</TableCell><TableCell>{event.point_ref}</TableCell><TableCell>{t(`states.${event.event_state}`)} · {t(`statuses.${event.status}`)}</TableCell>
          <TableCell>{date(event.started_at)}</TableCell><TableCell>{date(event.ended_at)}</TableCell>
          <TableCell>{event.status === "OPEN" && <Button size="sm" variant="outline" disabled={!canDeclare || busy}
            onClick={() => askResumption(event)}>{t("confirmResumption")}</Button>}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
      {data.events.length === 0 && <p>{t("noEvents")}</p>}
      {data.events.length > 0 && <div className="flex flex-wrap items-center gap-3"><Button variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>{t("previous")}</Button>
        <span>{offset + 1}–{Math.min(offset + data.events.length, data.summary.total_events)} / {data.summary.total_events}</span>
        <Button variant="outline" disabled={offset + data.events.length >= data.summary.total_events} onClick={() => setOffset(offset + 25)}>{t("next")}</Button></div>}
    </>}

    {data && !empty && view === "settings" && <Card><CardHeader><CardTitle>{t("pilotSettings")}</CardTitle></CardHeader>
      <CardContent className="space-y-3"><p>{t("pilotScope")}</p>
        <Button variant="outline" disabled={!canDeclare || busy} onClick={() => void act("initialize_synthetic_points")}>{t("initialize")}</Button>
      </CardContent></Card>}

    {data && !empty && view === "shifts" && <>
      <Card><CardHeader><CardTitle>{t("views.shifts.schedule")}</CardTitle></CardHeader><CardContent className="grid gap-3 sm:grid-cols-3">
        <div><Label htmlFor="dt-shift-day">{t("shiftDay")}</Label><Input id="dt-shift-day" type="date" value={shiftDay} onChange={event => setShiftDay(event.target.value)} /></div>
        <div><Label htmlFor="dt-shift-code">{t("shift")}</Label><select id="dt-shift-code" className={FIELD} value={shiftCode} onChange={event => setShiftCode(event.target.value as ShiftCode)}><option value="Q1">Q1 · 06:00–18:00</option><option value="Q2">Q2 · 18:00–06:00</option></select></div>
        {selectedShift && <div className="self-end text-sm">{selectedShift.startsAt.toLocaleString(i18n.language)} — {selectedShift.endsAt.toLocaleString(i18n.language)}</div>}
      </CardContent></Card>
      {shiftEvents.isLoading && <p role="status">{t("loading")}</p>}
      {shiftEvents.isError && <div role="alert" className="space-y-2"><p>{shiftEvents.error.message}</p><Button variant="outline" onClick={() => void shiftEvents.refetch()}>{t("retry")}</Button></div>}
      {shiftEvents.data && <Card><CardHeader><CardTitle>{t("shiftHandover")}</CardTitle></CardHeader><CardContent className="space-y-2">
        <p>{t("shiftEvents")}: {shiftPortions.length} · {t("shiftMinutes")}: {Math.round(shiftSeconds / 60)}</p>
        <p>{t("openEvents")}: {shiftPortions.filter(portion => portion.event.status === "OPEN").length}</p>
        {shiftPortions.length === 0 ? <p className="text-sm text-muted-foreground">{t("noShiftEvents")}</p> : <Table aria-label={t("shiftHandover")} mobileColumns={[{label:t("number"),kind:"primary"},{label:t("point")},{label:t("shiftPortion")},{label:t("state")},{label:t("actions")}]}>
          <TableHeader><TableRow><TableHead>{t("number")}</TableHead><TableHead>{t("point")}</TableHead><TableHead>{t("shiftPortion")}</TableHead><TableHead>{t("state")}</TableHead><TableHead>{t("actions")}</TableHead></TableRow></TableHeader>
          <TableBody>{shiftPortions.map(portion => <TableRow key={`${portion.event.id}:${selectedShift?.code}:${selectedShift?.startsAt.toISOString()}`}><TableCell>{portion.event.event_no}</TableCell><TableCell>{portion.event.point_ref}</TableCell><TableCell>{date(portion.startsAt.toISOString())} – {date(portion.endsAt.toISOString())}{portion.continuesFromPrevious || portion.continuesToNext ? ` · ${portion.continuesFromPrevious ? t("continuesFromPrevious") : ""}${portion.continuesFromPrevious && portion.continuesToNext ? " / " : ""}${portion.continuesToNext ? t("continuesToNext") : ""}` : ""}</TableCell><TableCell>{t(`states.${portion.event.event_state}`)} · {t(`statuses.${portion.event.status}`)}</TableCell><TableCell>{portion.event.status === "OPEN" && <Button size="sm" variant="outline" disabled={!canDeclare || busy} onClick={() => askResumption(portion.event)}>{t("confirmResumption")}</Button>}</TableCell></TableRow>)}</TableBody>
        </Table>}
      </CardContent></Card>}
    </>}
    <Dialog open={Boolean(resuming)} onOpenChange={(open) => { if (!open && !busy) setResuming(undefined); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("resumeTitle", { number: resuming?.event_no })}</DialogTitle>
          <DialogDescription>{t("resumeHelp", { start: date(resuming?.started_at ?? null) })}</DialogDescription></DialogHeader>
        <form onSubmit={confirmResumption} className="space-y-4">
          <div><Label htmlFor="dt-end">{t("resumedAt")}</Label><Input id="dt-end" type="datetime-local" value={endedLocal} onChange={(event) => setEndedLocal(event.target.value)} required /></div>
          {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
          <DialogFooter className="gap-2"><Button type="button" variant="outline" disabled={busy} onClick={() => setResuming(undefined)}>{t("cancel")}</Button>
            <Button type="submit" disabled={busy}>{t("confirmResumption")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </PageShell>;
}
