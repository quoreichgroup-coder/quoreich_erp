import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { WarrantyNotice } from "@/components/maintenance/MaintenanceWarranties";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { FieldSelect, formatDate, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PaginationBar } from "@/components/DataTableControls";
import { useTableFeatures } from "@/hooks/use-table-features";
import { useMaintenanceNotificationList, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  NOTIFICATION_STATUS_LABEL, PRIORITY_LABEL, toLocalInput, type MaintenanceNotification, type MaintenancePriority, type MaintenanceSetup,
  personName, defaultNotificationType, desiredWindow, type MaintenanceNotificationType, type MaintenancePriorityDelay,
} from "@/lib/maintenance";
import { useNotificationTypes } from "@/components/maintenance/notifications/NotificationTypes";
import { ReasonDialog } from "@/components/maintenance/orders/OrderDialogs";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
import { PAGE_SIZE, PRIORITIES, ListToolbar, useListFilter, useRun } from "@/components/maintenance/common/lists";

// ─── Notifications ───

/** Entre 768 et 1279 px, ces colonnes passent sous l'objet : le statut et les actions restent à l'écran. */
const WIDE_ONLY = "md:max-xl:hidden";

export function NotificationsTab({ tenantId, setup, onOrder }: { tenantId: string; setup: MaintenanceSetup; onOrder: (id: string) => void }) {
  const [filter, filterState] = useListFilter();
  const list = useMaintenanceNotificationList(tenantId, filter);
  const rows = list.data?.rows ?? [];
  const typesQuery = useNotificationTypes(tenantId);
  const types = typesQuery.data?.types ?? [];
  const grid = useGrid<MaintenanceNotification>("notifications", [
    { key: "number", label: tr("maintenance:transactions.n"), text: (n) => n.number, cellClassName: "font-mono text-xs", cell: (n) => <>{n.number}</> },
    { key: "type", label: tr("maintenance:notice_types.column_type"), filter: "values", text: (n) => n.type_name ?? "—", headClassName: WIDE_ONLY, cellClassName: WIDE_ONLY, cell: (n) => <>{n.type_name ?? "—"}</> },
    { key: "equipment", label: tr("maintenance:transactions.equipement"), text: (n) => `${n.equipment_code} — ${n.equipment_name}`, headClassName: WIDE_ONLY, cellClassName: WIDE_ONLY, cell: (n) => <>{n.equipment_code} — {n.equipment_name}</> },
    { key: "title", label: tr("maintenance:transactions.objet"), kind: "primary", text: (n) => n.title, cell: (n) => <>{n.title}
              <div className="hidden text-xs text-muted-foreground md:max-xl:block">{n.equipment_code} · {PRIORITY_LABEL[n.priority]} · {formatDate(n.reported_at)}</div>{n.rejection_reason && <div className="text-xs text-muted-foreground">{tr("maintenance:transactions.refus")} {n.rejection_reason}</div>}
              {(n.desired_start || n.desired_end) && n.status !== "closed" && n.status !== "rejected" && <div className="text-xs text-muted-foreground" data-testid="eam-notification-desired">
                {tr("maintenance:notice_types.desired", { start: n.desired_start ? formatDate(n.desired_start) : "—", end: n.desired_end ? formatDate(n.desired_end) : "—" })}</div>}
              {n.closing_note && <div className="text-xs text-muted-foreground">{tr("maintenance:notice_types.closed_note", { note: n.closing_note })}</div>}</> },
    { key: "priority", label: tr("maintenance:transactions.priorite"), filter: "values", text: (n) => PRIORITY_LABEL[n.priority], headClassName: WIDE_ONLY, cellClassName: WIDE_ONLY, cell: (n) => <>{PRIORITY_LABEL[n.priority]}</> },
    { key: "status", label: tr("maintenance:transactions.statut"), text: (n) => NOTIFICATION_STATUS_LABEL[n.status], external: { value: filterState.status, set: filterState.setStatus, options: [{ value: "new,qualified", label: tr("maintenance:ui.todo_notifications") }, ...Object.entries(NOTIFICATION_STATUS_LABEL).map(([value, label]) => ({ value, label }))] }, cell: (n) => <><MaintenanceStatus status={n.status} label={NOTIFICATION_STATUS_LABEL[n.status]} />
              {n.breakdown && <div className="text-xs text-destructive">{tr("maintenance:transactions.panne")}{n.breakdown_end ? "" : tr("maintenance:transactions.en_cours")}</div>}
              {n.work_order_number && <div className="text-xs text-muted-foreground">{n.work_order_number}</div>}</> },
    { key: "reported", label: tr("maintenance:transactions.declaree_par"), wide: true, text: (n) => personName(n.reported_by_name), sort: (n) => n.reported_at, headClassName: WIDE_ONLY, cellClassName: WIDE_ONLY, cell: (n) => <>{personName(n.reported_by_name)}<div className="text-xs text-muted-foreground">{formatDate(n.reported_at)}</div></> },
    { key: "actions", label: tr("maintenance:transactions.actions"), kind: "actions", pin: "end", headClassName: "text-right", cellClassName: "text-right", cell: (n) => <><div className="flex flex-wrap justify-end gap-1 max-md:justify-start">
              {n.status === "new" && <Button size="sm" variant="outline" disabled={busy || !can("plan")}
                onClick={() => setAssessing(n)}>{tr("maintenance:transactions.qualifier")}</Button>}
              {(n.status === "new" || n.status === "qualified") && <>
                <Button size="sm" disabled={busy || !can("plan")} onClick={() => createOrder(n)}>{tr("maintenance:transactions.creer_l_ordre")}</Button>
                <Button size="sm" variant="ghost" disabled={busy || !can("plan")} onClick={() => setRejecting(n)}>{tr("maintenance:transactions.refuser")}</Button>
                <Button size="sm" variant="ghost" disabled={busy || !can("plan")} onClick={() => setClosing(n)}>{tr("maintenance:notice_types.close")}</Button>
              </>}
              {n.status !== "rejected" && <Button size="sm" variant="ghost" disabled={busy || (!can("execute") && !can("plan"))}
                onClick={() => setQualifying(n)}>{tr("maintenance:transactions.defaillance_2")}</Button>}
            </div></> },
  ], rows);
  const table = useTableFeatures({ data: grid.rows, pageSize: PAGE_SIZE });
  const firstPage = table.setPage;
  useEffect(() => { firstPage(0); }, [grid.viewKey, firstPage]);
  const { run, busy: running } = useRun(tenantId);
  const { run: runWithReply, busy: creatingOrder } = useMaintenanceRun(tenantId);
  const busy = running || creatingOrder;
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<MaintenanceNotification | null>(null);
  const [qualifying, setQualifying] = useState<MaintenanceNotification | null>(null);
  const [assessing, setAssessing] = useState<MaintenanceNotification | null>(null);
  const [closing, setClosing] = useState<MaintenanceNotification | null>(null);
  const can = (code: string) => setup.permissions[`maintenance.${code}`] === true;

  const createOrder = async (n: MaintenanceNotification) => {
    const reply = await runWithReply("create_order", { notification_id: n.id, expected_version: n.version }, tr("maintenance:messages.ordre_de_travail_cree")) as
      { order?: { id?: string } } | null;
    // L'ordre créé s'ouvre aussitôt : on le prépare dans la foulée.
    if (reply) onOrder(reply.order?.id ?? "");
  };

  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:transactions.notifications_de_maintenance")}</CardTitle>
      <Button disabled={!can("notify") || setup.equipment.length === 0} onClick={() => setCreating(true)}>{tr("maintenance:transactions.declarer_une_anomalie")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {setup.equipment.length === 0 && <p className="mb-3 text-sm text-muted-foreground">
        {tr("maintenance:transactions.aucun_equipement_enregistrez_d_abord_les")}</p>}
      <LoadError query={list} />
      <ListToolbar prefix="eam-notifications" state={filterState} shown={rows.length} total={list.data?.total ?? 0}
        statuses={[{ value: "new,qualified", label: tr("maintenance:ui.todo_notifications") },
          ...Object.entries(NOTIFICATION_STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
      <GridStatus grid={grid} total={list.data?.total} />
      <Table aria-label={tr("maintenance:transactions.notifications_de_maintenance")} className="md:max-xl:[&_:is(td,th)]:px-2" mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {table.pagedData.map((n) => <TableRow key={n.id}>{grid.cells(n)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {list.data?.rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:transactions.aucune_notification")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={PAGE_SIZE}
        onPageChange={table.setPage} />
    </CardContent>
    {qualifying && <FailureDialog setup={setup} notification={qualifying} busy={busy} onClose={() => setQualifying(null)}
      onSubmit={async (data) => {
        if (await run("qualify_failure", { id: qualifying.id, expected_version: qualifying.version, ...data }, tr("maintenance:messages.defaillance_qualifiee"))) setQualifying(null);
      }} />}
    {assessing && <QualifyDialog setup={setup} notification={assessing} busy={busy} onClose={() => setAssessing(null)}
      onSubmit={async (data) => {
        if (await run("qualify_notification", { id: assessing.id, expected_version: assessing.version, ...data }, tr("maintenance:messages.notification_qualifiee"))) setAssessing(null);
      }} />}
    {closing && <ReasonDialog title={tr("maintenance:notice_types.close_title", { number: closing.number })} busy={busy}
      help={tr("maintenance:notice_types.close_help")} onClose={() => setClosing(null)}
      onSubmit={async (reason) => {
        if (await run("close_notification", { id: closing.id, expected_version: closing.version, closing_note: reason }, tr("maintenance:notice_types.closed_done"))) setClosing(null);
      }} />}
    {creating && <NotifyDialog tenantId={tenantId} setup={setup} busy={busy} types={types} delays={typesQuery.data?.delays ?? []} onClose={() => setCreating(false)}
      onSubmit={async (data) => { if (await run("notify", data, tr("maintenance:messages.anomalie_declaree"))) setCreating(false); }} />}
    {rejecting && <RejectDialog setup={setup} busy={busy} notification={rejecting} onClose={() => setRejecting(null)}
      onSubmit={async (data) => { if (await run("reject_notification", data, tr("maintenance:messages.notification_refusee"))) setRejecting(null); }} />}
  </Card>;
}

/** Qualification d'un avis : le planificateur relit la déclaration, puis confirme priorité, symptôme et cause. */
function QualifyDialog({ setup, notification, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; notification: MaintenanceNotification; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [priority, setPriority] = useState<MaintenancePriority>(notification.priority);
  const [symptom, setSymptom] = useState(notification.symptom_id ?? "");
  const [cause, setCause] = useState(notification.cause_id ?? "");
  const refs = (kind: string, current: string) => setup.references.filter((r) => r.kind === kind && (r.active || r.id === current)).map((r) => ({ value: r.id, label: r.label }));
  // Seules les valeurs changées partent : une référence désactivée depuis serait refusée si on la renvoyait.
  const changed = (key: string, value: string, before: string | null) => ((value || null) === before ? {} : { [key]: value || null });
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.qualifier")} {notification.number}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <div className="text-sm"><p className="font-medium">{notification.equipment_code} {notification.equipment_name}</p><p>{notification.title}</p>
          {notification.description && <p className="mt-1 whitespace-pre-line text-muted-foreground">{notification.description}</p>}</div>
        <FieldSelect id="eam-qualify-priority" label={tr("maintenance:transactions.priorite")} value={priority}
          onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
        <FieldSelect id="eam-qualify-symptom" label={tr("maintenance:transactions.symptome")} value={symptom} onChange={setSymptom} placeholder="—" options={refs("symptom", symptom)} />
        <FieldSelect id="eam-qualify-cause" label={tr("maintenance:transactions.cause")} value={cause} onChange={setCause} placeholder="—" options={refs("cause", cause)} />
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy} onClick={() => onSubmit({ priority, ...changed("symptom_id", symptom, notification.symptom_id), ...changed("cause_id", cause, notification.cause_id) })}>
          {tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

/** Qualification d'une défaillance (V269) : dommage, partie touchée, cause et période d'arrêt de l'équipement. */
function FailureDialog({ setup, notification, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; notification: MaintenanceNotification; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const refs = (kind: string) => setup.references.filter((r) => r.kind === kind && r.active).map((r) => ({ value: r.id, label: r.label }));
  const [damage, setDamage] = useState(notification.damage_id ?? "");
  const [part, setPart] = useState(notification.object_part_id ?? "");
  const [cause, setCause] = useState(notification.cause_id ?? "");
  const [breakdown, setBreakdown] = useState(notification.breakdown ?? false);
  const [start, setStart] = useState(toLocalInput(notification.breakdown_start ?? notification.observed_at));
  const [end, setEnd] = useState(toLocalInput(notification.breakdown_end));
  const valid = !breakdown || (Boolean(start) && (!end || end >= start));
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.defaillance")} {notification.number}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-failure-damage" label={tr("maintenance:transactions.dommage")} value={damage} onChange={setDamage} placeholder="—" options={refs("damage")} />
        <FieldSelect id="eam-failure-part" label={tr("maintenance:transactions.partie_de_l_equipement")} value={part} onChange={setPart} placeholder="—" options={refs("object_part")} />
        <FieldSelect id="eam-failure-cause" label={tr("maintenance:transactions.cause")} value={cause} onChange={setCause} placeholder="—" options={refs("cause")} />
        {refs("damage").length + refs("object_part").length === 0 && <p className="text-xs text-muted-foreground">
          {tr("maintenance:transactions.dommages_et_parties_d_equipement_se_definissent")}</p>}
        <div className="flex items-center gap-2"><Switch id="eam-failure-breakdown" checked={breakdown} onCheckedChange={setBreakdown} />
          <Label htmlFor="eam-failure-breakdown">{tr("maintenance:transactions.l_equipement_est_tombe_en_panne_arret")}</Label></div>
        {breakdown && <>
          <div className="space-y-1"><Label htmlFor="eam-failure-start">{tr("maintenance:transactions.debut_de_l_arret")}</Label>
            <Input id="eam-failure-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-failure-end">{tr("maintenance:transactions.remise_en_service")}</Label>
            <Input id="eam-failure-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
        </>}
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !valid} onClick={() => onSubmit({
          damage_id: damage || null, object_part_id: part || null, cause_id: cause || null, breakdown,
          breakdown_start: breakdown && start ? new Date(start).toISOString() : null,
          breakdown_end: breakdown && end ? new Date(end).toISOString() : null,
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

function NotifyDialog({ tenantId, setup, busy, types, delays, onClose, onSubmit }: {
  tenantId: string; setup: MaintenanceSetup; busy: boolean; types: MaintenanceNotificationType[]; delays: MaintenancePriorityDelay[];
  onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  // Le type vient en premier : il dit ce que l'on déclare, et ce que l'écran demande ensuite.
  const active = types.filter((t) => t.active);
  const [typeId, setTypeId] = useState(() => defaultNotificationType(types)?.id ?? "");
  // Les types peuvent arriver après l'ouverture : sans choix, c'est le type par défaut.
  const type = active.find((t) => t.id === typeId) ?? defaultNotificationType(types);
  const isMalfunction = type?.category === "malfunction";
  const [breakdownChoice, setBreakdownChoice] = useState<boolean | null>(null);
  const breakdown = isMalfunction && (breakdownChoice ?? type?.breakdown_default ?? false);
  const [observed, setObserved] = useState(() => toLocalInput(new Date().toISOString()));
  const [breakdownStart, setBreakdownStart] = useState("");
  const [equipment, setEquipment] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<MaintenancePriority>("medium");
  const [symptom, setSymptom] = useState("");
  const symptoms = setup.references.filter((r) => r.kind === "symptom" && r.active);
  const desired = observed ? desiredWindow(observed, priority, delays) : null;
  const inFuture = (value: string) => value !== "" && new Date(value).getTime() > Date.now() + 5 * 60_000;
  const datesOk = observed !== "" && !inFuture(observed) && !inFuture(breakdownStart);
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.declarer_une_anomalie")}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        {active.length > 1 && <FieldSelect id="eam-notify-type" label={tr("maintenance:notice_types.field_type")} value={type?.id ?? ""}
          onChange={(v) => { setTypeId(v); setBreakdownChoice(null); }} options={active.map((t) => ({ value: t.id, label: t.name }))} />}
        <FieldSelect id="eam-notify-equipment" label={tr("maintenance:transactions.equipement_2")} value={equipment} onChange={setEquipment} placeholder={tr("maintenance:transactions.choisir")}
          options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
        <WarrantyNotice tenantId={tenantId} equipmentId={equipment} />
        <div className="space-y-1"><Label htmlFor="eam-notify-title">{tr("maintenance:transactions.objet_2")}</Label>
          <Input id="eam-notify-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-notify-description">{tr("maintenance:transactions.description")}</Label>
          <Textarea id="eam-notify-description" value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></div>
        <FieldSelect id="eam-notify-priority" label={tr("maintenance:transactions.priorite")} value={priority}
          onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
        <div className="space-y-1"><Label htmlFor="eam-notify-observed">{tr("maintenance:notice_types.field_observed")}</Label>
          <Input id="eam-notify-observed" type="datetime-local" value={observed} onChange={(e) => setObserved(e.target.value)} /></div>
        {desired && (desired.start || desired.end) && <p className="text-xs text-muted-foreground" data-testid="eam-notify-desired">
          {tr("maintenance:notice_types.desired_preview", { start: desired.start ? formatDate(desired.start) : "—", end: desired.end ? formatDate(desired.end) : "—" })}</p>}
        {isMalfunction && <div className="flex items-center gap-2"><Switch id="eam-notify-breakdown" checked={breakdown} onCheckedChange={setBreakdownChoice} />
          <Label htmlFor="eam-notify-breakdown">{tr("maintenance:notice_types.field_breakdown")}</Label></div>}
        {breakdown && <div className="space-y-1"><Label htmlFor="eam-notify-breakdown-start">{tr("maintenance:notice_types.field_breakdown_start")}</Label>
          <Input id="eam-notify-breakdown-start" type="datetime-local" value={breakdownStart || observed} onChange={(e) => setBreakdownStart(e.target.value)} /></div>}
        {symptoms.length > 0 && <FieldSelect id="eam-notify-symptom" label={tr("maintenance:transactions.symptome")} value={symptom} onChange={setSymptom}
          placeholder="—" options={symptoms.map((s) => ({ value: s.id, label: s.label }))} />}
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !equipment || !title.trim() || !datesOk} onClick={() => onSubmit({
          equipment_id: equipment, title, description: description || null, priority, symptom_id: symptom || null,
          observed_at: new Date(observed).toISOString(),
          ...(type ? { type_id: type.id } : {}),
          ...(breakdown ? { breakdown: true, breakdown_start: new Date(breakdownStart || observed).toISOString() } : {}),
        })}>{tr("maintenance:transactions.declarer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

function RejectDialog({ setup, busy, notification, onClose, onSubmit }: {
  setup: MaintenanceSetup; busy: boolean; notification: MaintenanceNotification; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [reasonId, setReasonId] = useState("");
  const [reason, setReason] = useState("");
  const reasons = setup.references.filter((r) => r.kind === "rejection_reason" && r.active);
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.refuser_la_notification")} {notification.number}</DialogTitle></DialogHeader>
      {reasons.length > 0 && <FieldSelect id="eam-reject-reason-id" label={tr("maintenance:transactions.motif_2")} value={reasonId} onChange={setReasonId}
        placeholder="—" options={reasons.map((r) => ({ value: r.id, label: r.label }))} />}
      <div className="space-y-1"><Label htmlFor="eam-reject-reason">{tr("maintenance:transactions.commentaire_du_refus")}</Label>
        <Textarea id="eam-reject-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || (!reasonId && !reason.trim())} onClick={() => onSubmit({
          id: notification.id, expected_version: notification.version, reason_id: reasonId || null, reason: reason || null,
        })}>{tr("maintenance:transactions.refuser")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
