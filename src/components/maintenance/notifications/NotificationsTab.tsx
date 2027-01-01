import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { WarrantyNotice } from "@/components/maintenance/MaintenanceWarranties";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { MinorWorkButton } from "@/components/maintenance/notifications/MinorWork";
import { useTechnicians } from "@/components/maintenance/MaintenanceTechnicians";
import { technicianOptions } from "@/lib/maintenance-technicians";
import { SidePanel, TextField } from "@/components/maintenance/MaintenanceForms";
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
import { maintenanceAction, useMaintenanceNotificationList, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  NOTIFICATION_STATUS_LABEL, PRIORITY_LABEL, toLocalInput, type MaintenanceNotification, type MaintenancePriority, type MaintenanceSetup,
  parseAmount, personName, defaultNotificationType, desiredWindow, type MaintenanceNotificationType, type MaintenancePriorityDelay, type MaintenanceWriteAction, criticalityLabel,
} from "@/lib/maintenance";
import { useNotificationTypes } from "@/components/maintenance/notifications/NotificationTypes";
import { EditNotificationDialog, NotificationSheet } from "@/components/maintenance/notifications/NotificationSheet";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { useAuth } from "@/contexts/AuthContext";
import { appConfirm } from "@/lib/app-dialogs";
import { bulkNotificationTargets, notificationExportColumns, missingText } from "@/lib/maintenance-notifications";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { ReasonDialog } from "@/components/maintenance/orders/OrderDialogs";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
import { PAGE_SIZE, PRIORITIES, ListToolbar, useListFilter, useRun } from "@/components/maintenance/common/lists";

// ─── Notifications ───

/** Entre 768 et 1279 px, ces colonnes passent sous l'objet : le statut et les actions restent à l'écran. */
const notificationId = (n: MaintenanceNotification) => n.id;

export function NotificationsTab({ tenantId, setup, onOrder, selected, onSelect }: {
  tenantId: string; setup: MaintenanceSetup; onOrder: (id: string) => void; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const [filter, filterState] = useListFilter();
  const list = useMaintenanceNotificationList(tenantId, filter);
  const rows = list.data?.rows ?? [];
  const typesQuery = useNotificationTypes(tenantId);
  const types = typesQuery.data?.types ?? [];
  const { user } = useAuth();
  const sel = useSelection(rows, notificationId);
  // Fiche ouverte à côté de la liste (comme un ordre) : la liste ne garde alors que numéro, objet et statut.
  // Elle vit dans l'adresse : une alerte ou un arrêt y mène directement.
  const opened = selected, setOpened = onSelect;
  const WIDE_ONLY = opened ? "md:hidden" : "md:max-xl:hidden";
  // Les actions d'un avis sont les mêmes dans la liste et dans sa fiche.
  const rowActions = (n: MaintenanceNotification) => <>
    {n.status === "new" && <Button size="sm" variant="outline" disabled={busy || !can("plan")}
      onClick={() => setAssessing(n)}>{tr("maintenance:transactions.qualifier")}</Button>}
    {(n.status === "new" || n.status === "qualified") && <>
      <Button size="sm" disabled={busy || !can("plan")} onClick={() => createOrder(n)}>{tr("maintenance:transactions.creer_l_ordre")}</Button>
      <Button size="sm" variant="outline" disabled={busy || !canEdit(n)} onClick={() => setEditing(n)}>{tr("maintenance:notice_types.notice_edit")}</Button>
      <Button size="sm" variant="ghost" disabled={busy || !can("plan")} onClick={() => setRejecting(n)}>{tr("maintenance:transactions.refuser")}</Button>
      <Button size="sm" variant="ghost" disabled={busy || !can("plan")} onClick={() => setClosing(n)}>{tr("maintenance:notice_types.close")}</Button>
    </>}
    {(n.status === "converted" || (n.status === "closed" && n.work_order_id)) && <Button size="sm" variant="outline" disabled={busy || !can("plan")}
      onClick={() => setEditing(n)}>{tr("maintenance:notice_types.notice_edit")}</Button>}
    {n.status === "converted" && <Button size="sm" variant="ghost" disabled={busy || !can("plan")} onClick={() => setClosing(n)}>{tr("maintenance:notice_types.close")}</Button>}
    {n.status === "rejected" && <Button size="sm" variant="outline" disabled={busy || !can("plan")} onClick={() => setReopening(n)}>{tr("maintenance:notice_types.reopen")}</Button>}
    {n.status !== "rejected" && <Button size="sm" variant="ghost" disabled={busy || (!can("execute") && !can("plan"))}
      onClick={() => setQualifying(n)}>{tr("maintenance:transactions.defaillance_2")}</Button>}
  </>;
  const grid = useGrid<MaintenanceNotification>("notifications", [
    { key: "select", label: "", kind: "selection", pin: "start",
      render: (n) => <SelectCell sel={sel} id={n.id} label={tr("maintenance:notice_types.select", { number: n.number })} /> },
    { key: "number", label: tr("maintenance:transactions.n"), text: (n) => n.number, cellClassName: "font-mono text-xs",
      cell: (n) => <button type="button" data-testid={`eam-notification-open-${n.number}`} title={tr("maintenance:notice_types.open", { number: n.number })}
        className="rounded-sm text-left underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
        onClick={(e) => { opener.current = e.currentTarget; setOpened(n.id); }}>{n.number}</button> },
    { key: "type", label: tr("maintenance:notice_types.column_type"), filter: "values", text: (n) => n.type_name ?? "—", headClassName: WIDE_ONLY, cellClassName: WIDE_ONLY, cell: (n) => <>{n.type_name ?? "—"}</> },
    { key: "equipment", label: tr("maintenance:transactions.equipement"), text: (n) => `${n.equipment_code} — ${n.equipment_name}`, headClassName: WIDE_ONLY, cellClassName: WIDE_ONLY, cell: (n) => <>{n.equipment_code} — {n.equipment_name}</> },
    { key: "title", label: tr("maintenance:transactions.objet"), kind: "primary", text: (n) => n.title, cell: (n) => <>{n.title}
              <div className="hidden text-xs text-muted-foreground md:max-xl:block">{n.equipment_code} · {PRIORITY_LABEL[n.priority]} · {formatDate(n.reported_at)}</div>{n.rejection_reason && <div className="text-xs text-muted-foreground">{tr("maintenance:transactions.refus")} {n.rejection_reason}</div>}
              {(n.desired_start || n.desired_end) && n.status !== "closed" && n.status !== "rejected" && <div className="text-xs text-muted-foreground" data-testid="eam-notification-desired">
                {tr("maintenance:notice_types.desired", { start: n.desired_start ? formatDate(n.desired_start) : "—", end: n.desired_end ? formatDate(n.desired_end) : "—" })}</div>}
              {missingText(n) && <div className="text-xs font-medium" data-testid="eam-notification-incomplete">{tr("maintenance:notice_types.incomplete", { fields: missingText(n) })}</div>}
              {n.closing_note && <div className="text-xs text-muted-foreground">{tr("maintenance:notice_types.closed_note", { note: n.closing_note })}</div>}</> },
    { key: "priority", label: tr("maintenance:transactions.priorite"), filter: "values", text: (n) => PRIORITY_LABEL[n.priority], headClassName: WIDE_ONLY, cellClassName: WIDE_ONLY, cell: (n) => <>{PRIORITY_LABEL[n.priority]}</> },
    { key: "status", label: tr("maintenance:transactions.statut"), text: (n) => NOTIFICATION_STATUS_LABEL[n.status], external: { value: filterState.status, set: filterState.setStatus, options: [{ value: "new,qualified", label: tr("maintenance:ui.todo_notifications") }, ...Object.entries(NOTIFICATION_STATUS_LABEL).map(([value, label]) => ({ value, label }))] }, cell: (n) => <><MaintenanceStatus status={n.status} label={NOTIFICATION_STATUS_LABEL[n.status]} />
              {n.breakdown && <div className="text-xs text-destructive">{tr("maintenance:transactions.panne")}{n.breakdown_end ? "" : tr("maintenance:transactions.en_cours")}</div>}
              {n.work_order_number && <div className="text-xs text-muted-foreground">{n.work_order_number}</div>}</> },
    { key: "reported", label: tr("maintenance:transactions.declaree_par"), wide: true, text: (n) => personName(n.reported_by_name), sort: (n) => n.reported_at, headClassName: WIDE_ONLY, cellClassName: WIDE_ONLY, cell: (n) => <>{personName(n.reported_by_name)}<div className="text-xs text-muted-foreground">{formatDate(n.reported_at)}</div></> },
    // Fiche ouverte : les actions sont dans la fiche, la colonne laisse la place.
    ...(opened ? [] : [{ key: "actions", label: tr("maintenance:transactions.actions"), kind: "actions" as const, pin: "end" as const, headClassName: "text-right", cellClassName: "text-right", cell: (n: MaintenanceNotification) => <div className="flex flex-wrap justify-end gap-1 max-md:justify-start">{rowActions(n)}</div> }]),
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
  const [reopening, setReopening] = useState<MaintenanceNotification | null>(null);
  const [closing, setClosing] = useState<MaintenanceNotification | null>(null);
  const [editing, setEditing] = useState<MaintenanceNotification | null>(null);
  // La fiche n'a pas de déclencheur Radix : à sa fermeture, le focus revient sur le numéro cliqué.
  const opener = useRef<HTMLButtonElement | null>(null);
  const closeSheet = () => setOpened(null);
  // Sur téléphone, la liste ne revient qu'une fois l'adresse changée : le focus attend ce moment.
  useEffect(() => { if (!selected) { opener.current?.focus(); opener.current = null; } }, [selected]);
  const can = (code: string) => setup.permissions[`maintenance.${code}`] === true;
  // Le préparateur corrige tout avis ouvert ; son auteur, seulement tant qu'il est nouveau (règle de la base).
  const canEdit = (n: MaintenanceNotification) => can("plan") || (can("notify") && n.status === "new" && Boolean(user?.id) && n.reported_by === user?.id);
  const canExport = can("export");
  const bulk = useBulkRun();
  const [bulkReason, setBulkReason] = useState<"reject" | "close" | null>(null);
  const targets = bulkNotificationTargets(sel.chosen, can("plan"));
  const versionOf = (id: string) => rows.find((n) => n.id === id)?.version;
  const runBulk = (ids: string[], action: MaintenanceWriteAction, extra: Record<string, unknown>, done: string, idKey = "id") =>
    bulk.mutateAsync({ ids, done, invalidate: ["maintenance"],
      run: async (id) => { await maintenanceAction(tenantId, action, { [idKey]: id, expected_version: versionOf(id), ...extra }); } })
      .then((result) => { if (result.echecs.length === 0) sel.clear(); return result; });
  const exportRows = (format: ExportFormat, source: MaintenanceNotification[] = sel.chosen) => exportTable(format,
    source.map((n) => ({ ...n, status: NOTIFICATION_STATUS_LABEL[n.status], priority: PRIORITY_LABEL[n.priority],
      reported_by_name: personName(n.reported_by_name), reported_at: formatDate(n.reported_at),
      desired_start: n.desired_start ? formatDate(n.desired_start) : "", desired_end: n.desired_end ? formatDate(n.desired_end) : "" })) as Record<string, unknown>[],
    notificationExportColumns(), tr("maintenance:notice_types.export_file"), tr("maintenance:notice_types.export_title"));
  // Une ligne masquée par un filtre de colonne ne doit pas rester dans une action groupée.
  const clearSelection = sel.clear;
  const filterKey = grid.filterKey;
  useEffect(() => { clearSelection(); }, [filterKey, clearSelection]);

  const createOrder = async (n: MaintenanceNotification) => {
    const reply = await runWithReply("create_order", { notification_id: n.id, expected_version: n.version }, tr("maintenance:messages.ordre_de_travail_cree")) as
      { order?: { id?: string } } | null;
    // L'ordre créé s'ouvre aussitôt : on le prépare dans la foulée.
    if (reply) onOrder(reply.order?.id ?? "");
  };

  // V486 : avis, ordre et libération en un geste. Une libération refusée n'est jamais contournée : l'ordre s'ouvre en brouillon, avec le motif.
  const launchEmergency = async (data: Record<string, unknown>) => {
    const reply = await runWithReply("emergency_order", data) as { order?: { id?: string; number?: string }; released?: boolean; release_refusal?: string | null } | null;
    if (!reply) return;
    setCreating(false);
    if (reply.released) toast.success(tr("maintenance:quick_work.emergency_done"), { description: reply.order?.number });
    else toast.warning(tr("maintenance:quick_work.emergency_held", { number: reply.order?.number ?? "" }), { description: reply.release_refusal ?? undefined, duration: 12_000 });
    onOrder(reply.order?.id ?? "");
  };

  return <div className={opened ? "grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]" : undefined}>
  <Card className={opened ? "max-xl:hidden" : undefined}>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:transactions.notifications_de_maintenance")}</CardTitle>
      <div className="flex flex-wrap items-center gap-2 max-md:w-full">
        {/* Sans ligne cochée, l'export porte sur toute la sélection filtrée et triée, pas sur la page affichée. */}
        {canExport && <span data-testid="eam-notifications-export"><ExportMenu size="sm" variant="outline" disabled={grid.rows.length === 0}
          onPick={(format) => exportRows(format, sel.chosen.length > 0 ? sel.chosen : grid.rows)}>
          {sel.chosen.length > 0 ? tr("maintenance:notice_types.export_checked", { n: sel.chosen.length }) : tr("maintenance:notice_types.export_all", { n: grid.rows.length })}</ExportMenu></span>}
        <MinorWorkButton tenantId={tenantId} setup={setup} />
        <Button disabled={!can("notify") || setup.equipment.length === 0} onClick={() => setCreating(true)}>{tr("maintenance:transactions.declarer_une_anomalie")}</Button>
      </div>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {setup.equipment.length === 0 && <p className="mb-3 text-sm text-muted-foreground">
        {tr("maintenance:transactions.aucun_equipement_enregistrez_d_abord_les")}</p>}
      <LoadError query={list} />
      <ListToolbar prefix="eam-notifications" state={filterState} shown={rows.length} total={list.data?.total ?? 0}
        statuses={[{ value: "new,qualified", label: tr("maintenance:ui.todo_notifications") },
          ...Object.entries(NOTIFICATION_STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
      <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="eam-notifications-bulk">
        <BulkButton count={targets.qualify.length} label={tr("maintenance:notice_types.bulk_qualify")} disabled={bulk.isPending}
          onClick={() => { void runBulk(targets.qualify, "qualify_notification", {}, tr("maintenance:notice_types.bulk_qualified")); }} />
        <BulkButton count={targets.order.length} label={tr("maintenance:notice_types.bulk_order")} disabled={bulk.isPending}
          onClick={async () => {
            if (await appConfirm(tr("maintenance:notice_types.confirm_bulk_order", { n: targets.order.length })))
              await runBulk(targets.order, "create_order", {}, tr("maintenance:notice_types.bulk_ordered"), "notification_id");
          }} />
        <BulkButton count={targets.reject.length} label={tr("maintenance:notice_types.bulk_reject")} danger disabled={bulk.isPending} onClick={() => setBulkReason("reject")} />
        <BulkButton count={targets.close.length} label={tr("maintenance:notice_types.bulk_close")} disabled={bulk.isPending} onClick={() => setBulkReason("close")} />
        {canExport && <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={exportRows}>{tr("maintenance:transactions.exporter")}</ExportMenu>}
      </BulkBar>
      <GridStatus grid={grid} total={list.data?.total} />
      <Table aria-label={tr("maintenance:transactions.notifications_de_maintenance")} className="md:max-xl:[&_:is(td,th)]:px-2" mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads({ select: <SelectAllHead sel={sel} pageIds={table.pagedData.map(notificationId)} label={tr("maintenance:notice_types.select_all")} /> })}</TableRow></TableHeader>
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
    {reopening && <ReasonDialog title={tr("maintenance:notice_types.reopen_title", { number: reopening.number })} busy={busy}
      help={tr("maintenance:notice_types.reopen_help")} onClose={() => setReopening(null)}
      onSubmit={async (reason) => {
        if (await run("reopen_notification", { id: reopening.id, expected_version: reopening.version, reason }, tr("maintenance:notice_types.reopened"))) setReopening(null);
      }} />}
    {closing && <ReasonDialog title={tr("maintenance:notice_types.close_title", { number: closing.number })} busy={busy}
      help={tr("maintenance:notice_types.close_help")} onClose={() => setClosing(null)}
      onSubmit={async (reason) => {
        if (await run("close_notification", { id: closing.id, expected_version: closing.version, closing_note: reason }, tr("maintenance:notice_types.closed_done"))) setClosing(null);
      }} />}
    {editing && <EditNotificationDialog tenantId={tenantId} setup={setup} types={types} notification={editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (data) => {
        if (await run("update_notification", { id: editing.id, expected_version: editing.version, ...data }, tr("maintenance:notice_types.edited"))) setEditing(null);
      }} />}
    {bulkReason && <ReasonDialog busy={bulk.isPending} onClose={() => setBulkReason(null)}
      title={tr(bulkReason === "reject" ? "maintenance:notice_types.bulk_reject_title" : "maintenance:notice_types.bulk_close_title", { n: targets[bulkReason].length })}
      onSubmit={async (reason) => {
        const result = bulkReason === "reject"
          ? await runBulk(targets.reject, "reject_notification", { reason }, tr("maintenance:notice_types.bulk_rejected"))
          : await runBulk(targets.close, "close_notification", { closing_note: reason }, tr("maintenance:notice_types.bulk_closed"));
        if (result.echecs.length === 0) setBulkReason(null);
      }} />}
    {creating && <NotifyDialog tenantId={tenantId} setup={setup} busy={busy || creatingOrder} types={types} delays={typesQuery.data?.delays ?? []} onClose={() => setCreating(false)}
      onEmergency={launchEmergency}
      onSubmit={async (data) => { if (await run("notify", data, tr("maintenance:messages.anomalie_declaree"))) setCreating(false); }} />}
    {rejecting && <RejectDialog setup={setup} busy={busy} notification={rejecting} onClose={() => setRejecting(null)}
      onSubmit={async (data) => { if (await run("reject_notification", data, tr("maintenance:messages.notification_refusee"))) setRejecting(null); }} />}
  </Card>
  {opened && <NotificationSheet tenantId={tenantId} id={opened} onClose={closeSheet} actions={rowActions} />}
  </div>;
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
  return <SidePanel busy={busy} onClose={onClose} title={<>{tr("maintenance:transactions.qualifier")} {notification.number}</>}
    footer={<Button disabled={busy} onClick={() => onSubmit({ priority, ...changed("symptom_id", symptom, notification.symptom_id), ...changed("cause_id", cause, notification.cause_id) })}>
          {tr("maintenance:transactions.enregistrer")}</Button>}>
    <div className="text-sm"><p className="font-medium">{notification.equipment_code} {notification.equipment_name}</p><p>{notification.title}</p>
      {notification.description && <p className="mt-1 whitespace-pre-line text-muted-foreground">{notification.description}</p>}</div>
    <FieldSelect id="eam-qualify-priority" label={tr("maintenance:transactions.priorite")} value={priority}
      onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
    <FieldSelect id="eam-qualify-symptom" label={tr("maintenance:transactions.symptome")} value={symptom} onChange={setSymptom} placeholder="—" options={refs("symptom", symptom)} />
    <FieldSelect id="eam-qualify-cause" label={tr("maintenance:transactions.cause")} value={cause} onChange={setCause} placeholder="—" options={refs("cause", cause)} />
  </SidePanel>;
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
  const [detection, setDetection] = useState(notification.detection_id ?? "");
  const [breakdown, setBreakdown] = useState(notification.breakdown ?? false);
  const [start, setStart] = useState(toLocalInput(notification.breakdown_start ?? notification.observed_at));
  const [end, setEnd] = useState(toLocalInput(notification.breakdown_end));
  const valid = !breakdown || (Boolean(start) && (!end || end >= start));
  return <SidePanel busy={busy} onClose={onClose} title={<>{tr("maintenance:transactions.defaillance")} {notification.number}</>}
    footer={<Button disabled={busy || !valid} onClick={() => onSubmit({
          damage_id: damage || null, object_part_id: part || null, cause_id: cause || null, detection_id: detection || null, breakdown,
          breakdown_start: breakdown && start ? new Date(start).toISOString() : null,
          breakdown_end: breakdown && end ? new Date(end).toISOString() : null,
        })}>{tr("maintenance:transactions.enregistrer")}</Button>}>
    <FieldSelect id="eam-failure-damage" label={tr("maintenance:transactions.dommage")} value={damage} onChange={setDamage} placeholder="—" options={refs("damage")} />
    <FieldSelect id="eam-failure-part" label={tr("maintenance:transactions.partie_de_l_equipement")} value={part} onChange={setPart} placeholder="—" options={refs("object_part")} />
    <FieldSelect id="eam-failure-cause" label={tr("maintenance:transactions.cause")} value={cause} onChange={setCause} placeholder="—" options={refs("cause")} />
    {/* Montré seulement si la société tient ce référentiel. */}
    {refs("detection").length > 0 && <FieldSelect id="eam-failure-detection" label={tr("maintenance:reliability.detection")} value={detection} onChange={setDetection} placeholder="—" options={refs("detection")} />}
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
  </SidePanel>;
}

function NotifyDialog({ tenantId, setup, busy, types, delays, onClose, onSubmit, onEmergency }: {
  tenantId: string; setup: MaintenanceSetup; busy: boolean; types: MaintenanceNotificationType[]; delays: MaintenancePriorityDelay[];
  onClose: () => void; onSubmit: (data: Record<string, unknown>) => void; onEmergency: (data: Record<string, unknown>) => void;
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
  const [chosenPriority, setPriority] = useState<MaintenancePriority | null>(null);
  const [breakdownEnd, setBreakdownEnd] = useState("");
  const machine = setup.equipment.find((e) => e.id === equipment);
  // Un avis déjà ouvert sur cette machine se complète, au lieu d'en créer un second.
  const open = useMaintenanceNotificationList(machine ? tenantId : undefined, { status: "new,qualified,converted", search: machine?.code ?? "" });
  const already = (machine ? open.data?.rows ?? [] : []).filter((n) => n.equipment_id === equipment);
  // Urgence : réservée à qui peut créer l'ordre ; un compte rendu d'activité ne lance pas d'ordre.
  const mayLaunch = setup.permissions["maintenance.plan"] === true && type?.category !== "activity";
  const [wantsLaunch, setWantsLaunch] = useState(false);
  const launch = mayLaunch && wantsLaunch;
  const priority: MaintenancePriority = launch ? "urgent" : chosenPriority
    ?? setup.settings.priority_by_class?.[breakdown ? "stopped" : "running"][machine?.criticality ?? "none"] ?? "medium";
  const [technician, setTechnician] = useState("");
  const [hours, setHours] = useState("");
  const people = useTechnicians(tenantId, launch);
  const planned = parseAmount(hours);
  const hoursOk = !launch || hours.trim() === "" || (planned !== null && planned >= 0);
  const [symptom, setSymptom] = useState("");
  const symptoms = setup.references.filter((r) => r.kind === "symptom" && r.active);
  const desired = observed ? desiredWindow(observed, priority, delays) : null;
  const inFuture = (value: string) => value !== "" && new Date(value).getTime() > Date.now() + 5 * 60_000;
  const datesOk = observed !== "" && !inFuture(observed) && !inFuture(breakdownStart)
    && (!breakdown || launch || !breakdownEnd || (!inFuture(breakdownEnd) && breakdownEnd >= (breakdownStart || observed)));
  return <SidePanel busy={busy} onClose={onClose} title={tr("maintenance:transactions.declarer_une_anomalie")}
    footer={<Button disabled={busy || !equipment || !title.trim() || !datesOk || !hoursOk} onClick={() => (launch ? onEmergency : onSubmit)({
          equipment_id: equipment, title, description: description || null,
          ...(launch ? { assigned_to: technician || null, planned_hours: planned } : { priority }), symptom_id: symptom || null,
          observed_at: new Date(observed).toISOString(),
          ...(type ? { type_id: type.id } : {}),
          ...(breakdown ? { breakdown: true, breakdown_start: new Date(breakdownStart || observed).toISOString() } : {}),
          ...(breakdown && !launch && breakdownEnd ? { breakdown_end: new Date(breakdownEnd).toISOString() } : {}),
        })}>{tr(launch ? "maintenance:quick_work.launch_button" : "maintenance:transactions.declarer")}</Button>}>
    {active.length > 1 && <FieldSelect id="eam-notify-type" label={tr("maintenance:notice_types.field_type")} value={type?.id ?? ""}
      onChange={(v) => { setTypeId(v); setBreakdownChoice(null); }} options={active.map((t) => ({ value: t.id, label: t.name }))} />}
    <FieldSelect id="eam-notify-equipment" label={tr("maintenance:transactions.equipement_2")} value={equipment} onChange={setEquipment} placeholder={tr("maintenance:transactions.choisir")}
      options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    {machine && <p className="text-xs text-muted-foreground">{tr("maintenance:notice_types.machine_class", { level: criticalityLabel(machine.criticality) })}</p>}
    {already.length > 0 && <p role="note" className="rounded-md border border-warning/40 bg-warning/10 p-2 text-sm" data-testid="eam-notify-already">
      {tr("maintenance:notice_types.already_open", { list: already.slice(0, 3).map((n) => `${n.number} (${n.title})`).join(", "), count: already.length })}</p>}
    <WarrantyNotice tenantId={tenantId} equipmentId={equipment} />
    {(type?.required_fields ?? []).length > 0 && <p className="text-xs text-muted-foreground" data-testid="eam-notify-expected">
      {tr("maintenance:notice_types.expected_later", { fields: type!.required_fields!.map((f) => tr(`maintenance:notice_types.need_${f}`)).join(", ") })}</p>}
    <div className="space-y-1"><Label htmlFor="eam-notify-title">{tr("maintenance:transactions.objet_2")}</Label>
      <Input id="eam-notify-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
    <div className="space-y-1"><Label htmlFor="eam-notify-description">{tr("maintenance:transactions.description")}</Label>
      <Textarea id="eam-notify-description" value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></div>
    {mayLaunch && <div className="space-y-3 rounded-md border border-border p-3" data-testid="eam-notify-emergency">
      <div className="flex items-center gap-2"><Switch id="eam-notify-launch" checked={launch} onCheckedChange={setWantsLaunch} />
        <Label htmlFor="eam-notify-launch">{tr("maintenance:quick_work.launch")}</Label></div>
      {launch && <><p className="text-xs text-muted-foreground">{tr("maintenance:quick_work.launch_help")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldSelect id="eam-notify-technician" label={tr("maintenance:technicians.assignee")} value={technician} onChange={setTechnician}
            placeholder={tr("maintenance:technicians.nobody")} options={technicianOptions(people.data?.technicians)} />
          <TextField id="eam-notify-hours" label={tr("maintenance:quick_work.launch_hours")} value={hours} onChange={setHours} />
        </div><LoadError query={people} /></>}
    </div>}
    <FieldSelect id="eam-notify-priority" label={tr("maintenance:transactions.priorite")} value={priority} disabled={launch}
      onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
    <div className="space-y-1"><Label htmlFor="eam-notify-observed">{tr("maintenance:notice_types.field_observed")}</Label>
      <Input id="eam-notify-observed" type="datetime-local" value={observed} onChange={(e) => setObserved(e.target.value)} /></div>
    {desired && (desired.start || desired.end) && <p className="text-xs text-muted-foreground" data-testid="eam-notify-desired">
      {tr("maintenance:notice_types.desired_preview", { start: desired.start ? formatDate(desired.start) : "—", end: desired.end ? formatDate(desired.end) : "—" })}</p>}
    {isMalfunction && <div className="flex items-center gap-2"><Switch id="eam-notify-breakdown" checked={breakdown} onCheckedChange={setBreakdownChoice} />
      <Label htmlFor="eam-notify-breakdown">{tr("maintenance:notice_types.field_breakdown")}</Label></div>}
    {breakdown && <div className="space-y-1"><Label htmlFor="eam-notify-breakdown-start">{tr("maintenance:notice_types.field_breakdown_start")}</Label>
      <Input id="eam-notify-breakdown-start" type="datetime-local" value={breakdownStart || observed} onChange={(e) => setBreakdownStart(e.target.value)} /></div>}
    {breakdown && !launch && <div className="space-y-1"><Label htmlFor="eam-notify-breakdown-end">{tr("maintenance:notice_types.breakdown_end_if_over")}</Label>
      <Input id="eam-notify-breakdown-end" type="datetime-local" value={breakdownEnd} onChange={(e) => setBreakdownEnd(e.target.value)} /></div>}
    {symptoms.length > 0 && <FieldSelect id="eam-notify-symptom" label={tr("maintenance:transactions.symptome")} value={symptom} onChange={setSymptom}
      placeholder="—" options={symptoms.map((s) => ({ value: s.id, label: s.label }))} />}
  </SidePanel>;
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
