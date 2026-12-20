import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MaintenancePlanning } from "@/components/maintenance/MaintenancePlanning";
import { OrderAnalyticsDialog, ServicesDialog } from "@/components/maintenance/MaintenanceServicesBom";
import { MaintenancePreventive } from "@/components/maintenance/MaintenancePreventive";
import { ApplyTaskListDialog, ChecksDialog } from "@/components/maintenance/MaintenanceTaskLists";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/contexts/AuthContext";
import { FieldSelect, MaintenancePage, formatDate, formatHours, formatMoment, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { PaginationBar } from "@/components/DataTableControls";
import { useTableFeatures } from "@/hooks/use-table-features";
import { confirmOperationChoice, workOrderDocument } from "@/lib/maintenance-audit";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import {
  maintenanceAction, maintenanceErrorMessage, useMaintenanceMutation, useMaintenanceNotificationList, useMaintenanceOrder,
  useMaintenanceOrderList, useMaintenanceRun, type MaintenanceListFilter,
} from "@/hooks/use-maintenance";
import {
  CONDITION_LABEL, NOTIFICATION_STATUS_LABEL, ORDER_STATUS_LABEL, PRIORITY_LABEL, bulkOrderTargets, orderActions, parsePositive, returnable,
  pendingChecks, reversibleConfirmations, toLocalInput,
  type EquipmentCondition, type MaintenanceNotification, type MaintenanceOrder, type MaintenanceOrderSummary, type MaintenancePriority, type MaintenanceSetup,
  type MaintenanceWriteAction,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
const PRIORITIES = Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label }));
type Run = (action: MaintenanceWriteAction, data: Record<string, unknown>, done?: string) => Promise<boolean>;

function useRun(tenantId: string): { run: Run; busy: boolean } {
  const mutation = useMaintenanceMutation(tenantId);
  const run: Run = async (action, data, done) => {
    try {
      await mutation.mutateAsync({ action, data });
      if (done) toast.success(done);
      return true;
    } catch (error) {
      toast.error(maintenanceErrorMessage(error));
      return false;
    }
  };
  return { run, busy: mutation.isPending };
}

export default function MaintenanceTransactions() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab = requested === "orders" || requested === "preventive" || requested === "planning" ? requested : "notifications";
  return <MaintenancePage title={tr("maintenance:transactions.transactions_de_maintenance")}
    description={tr("maintenance:transactions.declarez_une_anomalie_sur_un_equipement")}>
    {({ tenantId, setup }) => <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
      <TabsList>
        <TabsTrigger value="notifications">{tr("maintenance:transactions.notifications")}</TabsTrigger>
        <TabsTrigger value="orders">{tr("maintenance:transactions.ordres_de_travail")}</TabsTrigger>
        <TabsTrigger value="preventive">{tr("maintenance:transactions.preventif")}</TabsTrigger>
        <TabsTrigger value="planning">{tr("maintenance:transactions.planification")}</TabsTrigger>
      </TabsList>
      <TabsContent value="notifications"><Notifications tenantId={tenantId} setup={setup}
        onOrder={(id) => setParams({ tab: "orders", order: id })} /></TabsContent>
      <TabsContent value="orders"><Orders tenantId={tenantId} setup={setup} selected={params.get("order")}
        onSelect={(id) => setParams(id ? { tab: "orders", order: id } : { tab: "orders" })} /></TabsContent>
      <TabsContent value="preventive"><MaintenancePreventive tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="planning"><MaintenancePlanning tenantId={tenantId} setup={setup}
        onOpenOrder={(id) => setParams({ tab: "orders", order: id })} /></TabsContent>
    </Tabs>}
  </MaintenancePage>;
}

// ─── Listes bornées (audit M-12) : recherche et statut côté base, 15 lignes par page à l'écran ───

const PAGE_SIZE = 15;

function useDebounced(value: string, ms = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => { const t = setTimeout(() => setDebounced(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return debounced;
}

function useListFilter(): [MaintenanceListFilter, { search: string; status: string; setSearch: (v: string) => void; setStatus: (v: string) => void }] {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const applied = useDebounced(search);
  return [{ search: applied, status }, { search, status, setSearch, setStatus }];
}

function ListToolbar({ prefix, state, statuses, shown, total }: {
  prefix: string; state: ReturnType<typeof useListFilter>[1]; statuses: { value: string; label: string }[];
  shown: number; total: number;
}) {
  return <div className="mb-3 space-y-1">
    <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="space-y-1"><Label htmlFor={`${prefix}-search`}>{tr("maintenance:audit.search")}</Label>
        <Input id={`${prefix}-search`} value={state.search} maxLength={100} onChange={(e) => state.setSearch(e.target.value)} /></div>
      <FieldSelect id={`${prefix}-status`} label={tr("maintenance:audit.status_filter")} value={state.status} onChange={state.setStatus}
        placeholder={tr("maintenance:audit.all_statuses")} options={statuses} />
    </div>
    {total > shown && <p className="text-xs text-muted-foreground" data-testid={`${prefix}-truncated`}>
      {tr("maintenance:tpl.list_truncated", { shown, total })}</p>}
  </div>;
}

// ─── Notifications ───

function Notifications({ tenantId, setup, onOrder }: { tenantId: string; setup: MaintenanceSetup; onOrder: (id: string) => void }) {
  const [filter, filterState] = useListFilter();
  const list = useMaintenanceNotificationList(tenantId, filter);
  const rows = list.data?.rows ?? [];
  const table = useTableFeatures({ data: rows, pageSize: PAGE_SIZE });
  const { run, busy: running } = useRun(tenantId);
  const { run: runWithReply, busy: creatingOrder } = useMaintenanceRun(tenantId);
  const busy = running || creatingOrder;
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<MaintenanceNotification | null>(null);
  const [qualifying, setQualifying] = useState<MaintenanceNotification | null>(null);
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
      {list.error && <p role="alert" className="text-sm text-destructive">{list.error.message}</p>}
      <ListToolbar prefix="eam-notifications" state={filterState} shown={rows.length} total={list.data?.total ?? 0}
        statuses={Object.entries(NOTIFICATION_STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
      <Table aria-label={tr("maintenance:transactions.notifications_de_maintenance")}>
        <TableHeader><TableRow>
          <TableHead>{tr("maintenance:transactions.n")}</TableHead><TableHead>{tr("maintenance:transactions.equipement")}</TableHead><TableHead>{tr("maintenance:transactions.objet")}</TableHead><TableHead>{tr("maintenance:transactions.priorite")}</TableHead>
          <TableHead>{tr("maintenance:transactions.statut")}</TableHead><TableHead>{tr("maintenance:transactions.declaree_par")}</TableHead><TableHead className="text-right">{tr("maintenance:transactions.actions")}</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {table.pagedData.map((n) => <TableRow key={n.id}>
            <TableCell className="font-mono text-xs">{n.number}</TableCell>
            <TableCell>{n.equipment_code} — {n.equipment_name}</TableCell>
            <TableCell>{n.title}{n.rejection_reason && <div className="text-xs text-muted-foreground">{tr("maintenance:transactions.refus")} {n.rejection_reason}</div>}</TableCell>
            <TableCell>{PRIORITY_LABEL[n.priority]}</TableCell>
            <TableCell><Badge variant="outline">{NOTIFICATION_STATUS_LABEL[n.status]}</Badge>
              {n.breakdown && <div className="text-xs text-destructive">{tr("maintenance:transactions.panne")}{n.breakdown_end ? "" : tr("maintenance:transactions.en_cours")}</div>}
              {n.work_order_number && <div className="text-xs text-muted-foreground">{n.work_order_number}</div>}</TableCell>
            <TableCell>{n.reported_by_name}<div className="text-xs text-muted-foreground">{formatDate(n.reported_at)}</div></TableCell>
            <TableCell className="space-x-1 text-right whitespace-nowrap">
              {n.status === "new" && <Button size="sm" variant="outline" disabled={busy || !can("plan")}
                onClick={() => run("qualify_notification", { id: n.id, expected_version: n.version }, tr("maintenance:messages.notification_qualifiee"))}>{tr("maintenance:transactions.qualifier")}</Button>}
              {(n.status === "new" || n.status === "qualified") && <>
                <Button size="sm" disabled={busy || !can("plan")} onClick={() => createOrder(n)}>{tr("maintenance:transactions.creer_l_ordre")}</Button>
                <Button size="sm" variant="ghost" disabled={busy || !can("plan")} onClick={() => setRejecting(n)}>{tr("maintenance:transactions.refuser")}</Button>
              </>}
              {n.status !== "rejected" && <Button size="sm" variant="ghost" disabled={busy || (!can("execute") && !can("plan"))}
                onClick={() => setQualifying(n)}>{tr("maintenance:transactions.defaillance_2")}</Button>}
            </TableCell>
          </TableRow>)}
          {list.data?.rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{tr("maintenance:transactions.aucune_notification")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={PAGE_SIZE}
        onPageChange={table.setPage} />
    </CardContent>
    {qualifying && <FailureDialog setup={setup} notification={qualifying} busy={busy} onClose={() => setQualifying(null)}
      onSubmit={async (data) => {
        if (await run("qualify_failure", { id: qualifying.id, expected_version: qualifying.version, ...data }, tr("maintenance:messages.defaillance_qualifiee"))) setQualifying(null);
      }} />}
    {creating && <NotifyDialog setup={setup} busy={busy} onClose={() => setCreating(false)}
      onSubmit={async (data) => { if (await run("notify", data, tr("maintenance:messages.anomalie_declaree"))) setCreating(false); }} />}
    {rejecting && <RejectDialog setup={setup} busy={busy} notification={rejecting} onClose={() => setRejecting(null)}
      onSubmit={async (data) => { if (await run("reject_notification", data, tr("maintenance:messages.notification_refusee"))) setRejecting(null); }} />}
  </Card>;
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
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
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
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || !valid} onClick={() => onSubmit({
          damage_id: damage || null, object_part_id: part || null, cause_id: cause || null, breakdown,
          breakdown_start: breakdown && start ? new Date(start).toISOString() : null,
          breakdown_end: breakdown && end ? new Date(end).toISOString() : null,
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function NotifyDialog({ setup, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [equipment, setEquipment] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<MaintenancePriority>("medium");
  const [symptom, setSymptom] = useState("");
  const symptoms = setup.references.filter((r) => r.kind === "symptom" && r.active);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.declarer_une_anomalie")}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-notify-equipment" label={tr("maintenance:transactions.equipement_2")} value={equipment} onChange={setEquipment} placeholder={tr("maintenance:transactions.choisir")}
          options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
        <div className="space-y-1"><Label htmlFor="eam-notify-title">{tr("maintenance:transactions.objet_2")}</Label>
          <Input id="eam-notify-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-notify-description">{tr("maintenance:transactions.description")}</Label>
          <Textarea id="eam-notify-description" value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></div>
        <FieldSelect id="eam-notify-priority" label={tr("maintenance:transactions.priorite")} value={priority}
          onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
        {symptoms.length > 0 && <FieldSelect id="eam-notify-symptom" label={tr("maintenance:transactions.symptome")} value={symptom} onChange={setSymptom}
          placeholder="—" options={symptoms.map((s) => ({ value: s.id, label: s.label }))} />}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || !equipment || !title.trim()} onClick={() => onSubmit({
          equipment_id: equipment, title, description: description || null, priority, symptom_id: symptom || null,
        })}>{tr("maintenance:transactions.declarer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function RejectDialog({ setup, busy, notification, onClose, onSubmit }: {
  setup: MaintenanceSetup; busy: boolean; notification: MaintenanceNotification; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [reasonId, setReasonId] = useState("");
  const [reason, setReason] = useState("");
  const reasons = setup.references.filter((r) => r.kind === "rejection_reason" && r.active);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.refuser_la_notification")} {notification.number}</DialogTitle></DialogHeader>
      {reasons.length > 0 && <FieldSelect id="eam-reject-reason-id" label={tr("maintenance:transactions.motif_2")} value={reasonId} onChange={setReasonId}
        placeholder="—" options={reasons.map((r) => ({ value: r.id, label: r.label }))} />}
      <div className="space-y-1"><Label htmlFor="eam-reject-reason">{tr("maintenance:transactions.commentaire_du_refus")}</Label>
        <Textarea id="eam-reject-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || (!reasonId && !reason.trim())} onClick={() => onSubmit({
          id: notification.id, expected_version: notification.version, reason_id: reasonId || null, reason: reason || null,
        })}>{tr("maintenance:transactions.refuser")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

// ─── Ordres de travail ───

const orderId = (o: MaintenanceOrderSummary) => o.id;
const ORDER_EXPORT_COLUMNS: { key: keyof MaintenanceOrderSummary; header: string }[] = [
  { key: "number", header: "N°" }, { key: "title", header: tr("maintenance:messages.objet") }, { key: "equipment_code", header: tr("maintenance:messages.equipement") },
  { key: "status", header: tr("maintenance:messages.statut") }, { key: "priority", header: tr("maintenance:messages.priorite") }, { key: "planned_start", header: tr("maintenance:messages.debut_prevu") },
  { key: "planned_hours", header: tr("maintenance:messages.heures_prevues") }, { key: "actual_hours", header: tr("maintenance:messages.heures_reelles") }, { key: "parts_value", header: tr("maintenance:messages.pieces_xof") },
];

function Orders({ tenantId, setup, selected, onSelect }: {
  tenantId: string; setup: MaintenanceSetup; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const { user } = useAuth();
  const [filter, filterState] = useListFilter();
  const list = useMaintenanceOrderList(tenantId, filter);
  const rows = list.data?.rows ?? [];
  const table = useTableFeatures({ data: rows, pageSize: PAGE_SIZE });
  const sel = useSelection(rows, orderId);
  const { run: runWithReply, busy: creating } = useMaintenanceRun(tenantId);
  const [direct, setDirect] = useState(false);
  const bulk = useBulkRun();
  const [cancelling, setCancelling] = useState(false);
  const targets = bulkOrderTargets(sel.chosen, user?.id, setup.permissions, setup.settings.release_second_person);
  const versionOf = (id: string) => rows.find((o) => o.id === id)?.version;
  const runBulk = (ids: string[], action: MaintenanceWriteAction, extra: Record<string, unknown>, done: string) =>
    bulk.mutateAsync({ ids, done, invalidate: ["maintenance"],
      run: async (id) => { await maintenanceAction(tenantId, action, { id, expected_version: versionOf(id), ...extra }); } })
      .then(() => sel.clear());
  const exportRows = (format: ExportFormat) => exportTable(format,
    sel.chosen.map((o) => ({ ...o, status: ORDER_STATUS_LABEL[o.status], priority: PRIORITY_LABEL[o.priority] })),
    ORDER_EXPORT_COLUMNS, "ordres-de-travail", tr("maintenance:messages.ordres_de_travail"));
  return <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:transactions.ordres_de_travail")}</CardTitle>
        <Button size="sm" variant="outline" data-testid="eam-direct-order"
          disabled={setup.permissions["maintenance.plan"] !== true || setup.equipment.length === 0}
          onClick={() => setDirect(true)}>{tr("maintenance:audit.direct_order")}</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0 pb-4">
        {list.error && <p role="alert" className="px-6 text-sm text-destructive">{list.error.message}</p>}
        <div className="px-6"><ListToolbar prefix="eam-orders" state={filterState} shown={rows.length} total={list.data?.total ?? 0}
          statuses={Object.entries(ORDER_STATUS_LABEL).map(([value, label]) => ({ value, label }))} /></div>
        <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="eam-orders-bulk">
          <BulkButton count={targets.release.length} label={tr("maintenance:transactions.liberer")} disabled={bulk.isPending}
            onClick={() => runBulk(targets.release, "release_order", {}, tr("maintenance:messages.ordre_s_libere_s"))} />
          <BulkButton count={targets.cancel.length} label={tr("maintenance:transactions.annuler")} danger disabled={bulk.isPending} onClick={() => setCancelling(true)} />
          <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={exportRows}>{tr("maintenance:transactions.exporter")}</ExportMenu>
        </BulkBar>
        <Table aria-label={tr("maintenance:transactions.ordres_de_travail")}>
          <TableHeader><TableRow>
            <SelectAllHead sel={sel} pageIds={table.pagedData.map(orderId)} label={tr("maintenance:transactions.selectionner_tous_les_ordres")} />
            <TableHead>{tr("maintenance:transactions.n")}</TableHead><TableHead>{tr("maintenance:transactions.equipement")}</TableHead><TableHead>{tr("maintenance:transactions.statut")}</TableHead>
            <TableHead className="text-right">{tr("maintenance:transactions.heures")}</TableHead><TableHead className="text-right">{tr("maintenance:transactions.pieces")}</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {table.pagedData.map((o) => <TableRow key={o.id} data-state={o.id === selected ? "selected" : undefined}
              className="cursor-pointer" onClick={() => onSelect(o.id)}>
              <SelectCell sel={sel} id={o.id} label={tr("maintenance:tpl.select_order", { number: o.number })} />
              <TableCell className="font-mono text-xs">{o.number}<div className="font-sans text-muted-foreground">{o.title}</div></TableCell>
              <TableCell>{o.equipment_code}</TableCell>
              <TableCell><Badge variant="outline">{ORDER_STATUS_LABEL[o.status]}</Badge></TableCell>
              <TableCell className="text-right">{formatHours(o.actual_hours)}</TableCell>
              <TableCell className="text-right">{formatMoney(o.parts_value)}</TableCell>
            </TableRow>)}
            {list.data?.rows.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
              {tr("maintenance:transactions.aucun_ordre_creez_en_un_depuis_une_notification")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={PAGE_SIZE}
          onPageChange={table.setPage} />
      </CardContent>
    </Card>
    {selected
      ? <OrderPanel tenantId={tenantId} setup={setup} id={selected} onClose={() => onSelect(null)} />
      : <Card><CardContent className="pt-6 text-sm text-muted-foreground">{tr("maintenance:transactions.selectionnez_un_ordre_pour_le_traiter")}</CardContent></Card>}
    {direct && <DirectOrderDialog setup={setup} busy={creating} onClose={() => setDirect(false)} onSubmit={async (data) => {
      const reply = await runWithReply("create_direct_order", data, tr("maintenance:audit.direct_order_done")) as { order?: { id?: string } } | null;
      if (reply) { setDirect(false); onSelect(reply.order?.id ?? null); }
    }} />}
    {cancelling && <ReasonDialog title={tr("maintenance:tpl.cancel_n", { n: targets.cancel.length })} busy={bulk.isPending} onClose={() => setCancelling(false)}
      onSubmit={(reason) => runBulk(targets.cancel, "cancel_order", { reason }, tr("maintenance:messages.ordre_s_annule_s")).then(() => setCancelling(false))} />}
  </div>;
}

function OrderPanel({ tenantId, setup, id, onClose }: { tenantId: string; setup: MaintenanceSetup; id: string; onClose: () => void }) {
  const { user } = useAuth();
  const order = useMaintenanceOrder(tenantId, id);
  const { run, busy } = useRun(tenantId);
  const [dialog, setDialog] = useState<null | "edit" | "issue" | "return" | "confirm" | "close" | "cancel" | "reverse" | "apply" | "checks" | "services" | "analytics" | "add">(null);
  if (order.isPending) return <Card><CardContent className="pt-6 text-sm text-muted-foreground">{tr("maintenance:transactions.chargement")}</CardContent></Card>;
  if (order.error || !order.data) return <Card><CardContent className="pt-6 text-sm text-destructive">{order.error?.message}</CardContent></Card>;
  const o = order.data;
  const actions = orderActions(o, user?.id, setup.permissions, setup.settings.release_second_person);
  const base = { id: o.id, expected_version: o.version };
  const residual = (o.extra?.availability ?? []).reduce((sum, a) => sum + Number(a.residual), 0);
  const close = () => setDialog(null);
  const submit = async (action: MaintenanceWriteAction, data: Record<string, unknown>, done: string) => {
    if (await run(action, { ...base, ...data }, done)) close();
  };

  return <Card>
    <CardHeader className="flex flex-row items-start justify-between gap-2">
      <div>
        <CardTitle>{o.number} — {o.title}</CardTitle>
        <p className="text-sm text-muted-foreground">{o.equipment_code} {o.equipment_name} · {ORDER_STATUS_LABEL[o.status]} {tr("maintenance:transactions.priorite_2")} {PRIORITY_LABEL[o.priority].toLowerCase()}{o.notification_number ? tr("maintenance:tpl.from_notification", { number: o.notification_number }) : ""}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <DocumentPrintButtons testId="eam-order-print" build={() => workOrderDocument(o)} />
        <Button variant="ghost" size="sm" onClick={onClose}>{tr("maintenance:transactions.fermer")}</Button>
      </div>
    </CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {actions.edit && <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>{tr("maintenance:transactions.preparer")}</Button>}
        {o.status === "draft" && <Button size="sm" disabled={busy || !actions.release}
          title={actions.releaseBlockedBySod ? tr("maintenance:transactions.separation_des_taches_une_autre_personne_doit") : undefined}
          onClick={() => run("release_order", base, tr("maintenance:messages.ordre_libere"))}>{tr("maintenance:transactions.liberer")}</Button>}
        {(o.status === "draft" || o.status === "released") && <Button size="sm" variant="outline"
          disabled={busy || setup.permissions["maintenance.plan"] !== true} onClick={() => setDialog("apply")}>{tr("maintenance:transactions.appliquer_une_gamme")}</Button>}
        {(o.status === "released" || o.status === "in_progress") && <Button size="sm" variant="outline" data-testid="eam-add-lines"
          disabled={busy || setup.permissions["maintenance.plan"] !== true} onClick={() => setDialog("add")}>{tr("maintenance:audit.add_lines")}</Button>}
        {(o.status === "released" || o.status === "in_progress") && o.operations.some((op) => (op.checks ?? []).length > 0) &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.execute"] !== true}
            onClick={() => setDialog("checks")}>{tr("maintenance:transactions.saisir_les_controles")}</Button>}
        {(o.status === "draft" || o.status === "released" || o.status === "in_progress") && <Button size="sm" variant="outline"
          disabled={busy || setup.permissions["maintenance.plan"] !== true} onClick={() => setDialog("services")}>{tr("maintenance:transactions.prestations")}</Button>}
        {["draft", "released", "in_progress", "technically_closed"].includes(o.status) && !o.financially_closed_at &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.plan"] !== true}
            onClick={() => setDialog("analytics")}>{tr("maintenance:transactions.section_analytique")}</Button>}
        {actions.issue && o.materials.length > 0 && <Button size="sm" variant="outline" onClick={() => setDialog("issue")}>{tr("maintenance:transactions.sortir_des_pieces")}</Button>}
        {actions.returnParts && o.materials.some((m) => returnable(m) > 0) &&
          <Button size="sm" variant="outline" onClick={() => setDialog("return")}>{tr("maintenance:transactions.retourner_des_pieces")}</Button>}
        {actions.confirm && <Button size="sm" variant="outline" onClick={() => setDialog("confirm")}>{tr("maintenance:transactions.saisir_du_temps")}</Button>}
        {o.status === "in_progress" && reversibleConfirmations(o.confirmations).length > 0 && actions.confirm &&
          <Button size="sm" variant="ghost" onClick={() => setDialog("reverse")}>{tr("maintenance:transactions.contre_passer_un_temps")}</Button>}
        {o.status === "in_progress" && <Button size="sm" disabled={!actions.close}
          title={actions.close ? undefined : tr("maintenance:transactions.une_confirmation_finale_et_le_droit_de_cloture")}
          onClick={() => setDialog("close")}>{tr("maintenance:transactions.cloture_technique")}</Button>}
        {actions.cancel && <Button size="sm" variant="ghost" onClick={() => setDialog("cancel")}>{tr("maintenance:transactions.annuler_l_ordre")}</Button>}
        {(o.status === "draft" || o.status === "released" || o.status === "in_progress") && (residual > 0 || (o.extra?.services ?? []).length > 0) &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.plan"] !== true}
            title={tr("maintenance:transactions.cree_une_demande_d_achat_brouillon_pour_les")}
            onClick={() => run("request_purchase", base, tr("maintenance:messages.demande_d_achat_creee"))}>{tr("maintenance:transactions.demander_l_achat")}</Button>}
        {o.status === "technically_closed" && !o.financially_closed_at &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.financial_close"] !== true}
            onClick={() => run("financial_close", base, tr("maintenance:messages.ordre_cloture_financierement"))}>{tr("maintenance:transactions.cloture_financiere")}</Button>}
      </div>
      {pendingChecks(o.operations) > 0 && <p className="text-xs text-muted-foreground">
        {pendingChecks(o.operations)} {tr("maintenance:transactions.controle_s_a_saisir_avant_la_confirmation")}</p>}
      {actions.releaseBlockedBySod && <p className="text-xs text-muted-foreground">
        {tr("maintenance:transactions.vous_avez_cree_cet_ordre_la_liberation_revient")}</p>}

      <Section title={tr("maintenance:transactions.operations")}>
        {o.operations.map((op) => <li key={op.id}>{op.seq}. {op.description}{op.added_after_release ? ` (${tr("maintenance:audit.add_lines").toLowerCase()})` : ""} {tr("maintenance:transactions.prevu_3")} {formatHours(op.planned_hours)}{tr("maintenance:transactions.reel_2")} {formatHours(op.actual_hours)}
          {op.work_center_code && <span className="text-muted-foreground"> {tr("maintenance:transactions.poste")} {op.work_center_code}</span>}
          {(op.checks ?? []).length > 0 && <ul className="ml-4 text-xs" data-testid="eam-order-checks">{op.checks!.map((k) => <li key={k.id}>
            {k.label} : {k.result === "pass" ? tr("maintenance:tpl.pass_lower") : k.result === "fail" ? tr("maintenance:tpl.fail_notes", { notes: k.notes ?? "" }) : tr("maintenance:transactions.a_saisir")}
            {k.measured_value != null && ` — ${k.measured_value}${k.unit ? ` ${k.unit}` : ""}`}</li>)}</ul>}</li>)}
        {o.operations.length === 0 && <li className="text-muted-foreground">{tr("maintenance:transactions.aucune_operation_preparez_l_ordre")}</li>}
      </Section>
      <Section title={tr("maintenance:transactions.pieces")}>
        {o.materials.map((m) => <li key={m.id}>{m.item_code} {m.item_name} ({m.warehouse_name}{tr("maintenance:transactions.prevu_2")} {m.planned_quantity}{tr("maintenance:transactions.sorti")} {m.issued_quantity}{tr("maintenance:transactions.retourne")} {m.returned_quantity}{tr("maintenance:transactions.disponible")} {m.available}</li>)}
        {o.materials.length === 0 && <li className="text-muted-foreground">{tr("maintenance:transactions.aucune_piece_prevue")}</li>}
      </Section>
      <Section title={tr("maintenance:transactions.prestations_externes")}>
        {(o.extra?.services ?? []).map((v) => <li key={v.id}>{v.description}{v.supplier_name ? ` — ${v.supplier_name}` : ""} ·{" "}
          {v.quantity} × {formatMoney(v.estimated_unit_cost)} XOF</li>)}
        {(o.extra?.services ?? []).length === 0 && <li className="text-muted-foreground">{tr("maintenance:transactions.aucune_prestation")}</li>}
      </Section>
      {o.extra && <Section title={tr("maintenance:transactions.approvisionnement_et_couts")}>
        {o.extra.availability.filter((a) => Number(a.shortage) > 0).map((a) => <li key={a.material_id}>{a.item_code} {tr("maintenance:transactions.manque")} {a.shortage}{tr("maintenance:transactions.deja_demande")} {a.requested}{tr("maintenance:transactions.reste_a_demander")} {a.residual}</li>)}
        {o.extra.requisitions.map((r) => <li key={r.id}>{tr("maintenance:transactions.demande_d_achat")} {r.pr_number} ({r.status})</li>)}
        <li>{tr("maintenance:transactions.prevu")} {formatMoney(o.extra.costs.planned_total)} {tr("maintenance:transactions.reel")} {formatMoney(o.extra.costs.actual_total)} {tr("maintenance:transactions.ecart")} {formatMoney(o.extra.costs.variance)}{o.extra.analytic_code ? tr("maintenance:tpl.section_code", { code: o.extra.analytic_code }) : ""}</li>
        {o.financially_closed_at && <li>{tr("maintenance:transactions.cloture_financiere_le")} {formatDate(o.financially_closed_at)}
          {o.extra.labour_entry_piece ? tr("maintenance:tpl.entry_piece", { piece: o.extra.labour_entry_piece }) : ""}</li>}
      </Section>}
      <Section title={tr("maintenance:transactions.temps_saisis")}>
        {o.confirmations.map((c) => <li key={c.id}>{formatDate(c.work_date)} · {c.technician_name} · {formatHours(c.hours)}
          {c.is_final ? tr("maintenance:transactions.finale") : ""}{c.notes ? ` · ${c.notes}` : ""}</li>)}
        {o.confirmations.length === 0 && <li className="text-muted-foreground">{tr("maintenance:transactions.aucun_temps_saisi")}</li>}
      </Section>
      {o.status === "technically_closed" && <p className="text-sm">{tr("maintenance:transactions.cloture")} {o.closing_notes} ·
        {o.equipment_condition ? ` ${CONDITION_LABEL[o.equipment_condition]}` : ""}</p>}
      {o.status === "cancelled" && <p className="text-sm">{tr("maintenance:transactions.annule")} {o.cancel_reason}</p>}
      <Attachments docType="eam_work_order" docId={o.id} />
      <Section title={tr("maintenance:transactions.historique")}>
        {o.events.map((e) => <li key={e.seq}>{formatMoment(e.occurred_at)} · {e.actor_name} · {e.action}</li>)}
      </Section>
    </CardContent>

    {dialog === "add" && <AddLinesDialog setup={setup} busy={busy} onClose={close}
      onSubmit={(data) => submit("add_order_lines", data, tr("maintenance:audit.add_lines_done"))} />}
    {dialog === "analytics" && <OrderAnalyticsDialog current={{ code: o.extra?.analytic_code ?? null, name: o.extra?.analytic_name ?? null }} busy={busy} onClose={close}
      onSubmit={(data) => submit("set_order_analytics", data, tr("maintenance:messages.section_analytique_enregistree"))} />}
    {dialog === "services" && <ServicesDialog services={o.extra?.services ?? []} busy={busy} onClose={close}
      onSubmit={(data) => submit("save_services", data, tr("maintenance:messages.prestations_enregistrees"))} />}
    {dialog === "edit" && <PrepareDialog setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("save_order", data, tr("maintenance:messages.ordre_prepare"))} />}
    {(dialog === "issue" || dialog === "return") && <PartsDialog order={o} mode={dialog} busy={busy} onClose={close}
      onSubmit={(data) => submit(dialog === "issue" ? "issue_parts" : "return_parts", data,
        dialog === "issue" ? tr("maintenance:messages.pieces_sorties_du_stock") : tr("maintenance:messages.pieces_retournees_au_stock"))} />}
    {dialog === "confirm" && <ConfirmDialog order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("confirm", data, tr("maintenance:messages.temps_enregistre"))} />}
    {dialog === "reverse" && <ReverseDialog order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("reverse_confirmation", data, tr("maintenance:messages.temps_contre_passe"))} />}
    {dialog === "apply" && <ApplyTaskListDialog tenantId={tenantId} setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(d) => submit("apply_task_list", d, tr("maintenance:messages.gamme_appliquee"))} />}
    {dialog === "checks" && <ChecksDialog order={o} busy={busy} onClose={close}
      onSubmit={(d) => submit("record_checks", d, tr("maintenance:messages.controles_enregistres"))} />}
    {dialog === "close" && <CloseDialog setup={setup} busy={busy} onClose={close}
      onSubmit={(data) => submit("close_technical", data, tr("maintenance:messages.ordre_cloture_techniquement"))} />}
    {dialog === "cancel" && <ReasonDialog title={tr("maintenance:tpl.cancel_order", { number: o.number })} busy={busy} onClose={close}
      onSubmit={(reason) => submit("cancel_order", { reason }, tr("maintenance:messages.ordre_annule"))} />}
  </Card>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <div><h3 className="mb-1 text-sm font-semibold">{title}</h3><ul className="space-y-0.5 text-sm">{children}</ul></div>;
}

function PrepareDialog({ setup, order, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [title, setTitle] = useState(order.title);
  const [priority, setPriority] = useState<MaintenancePriority>(order.priority);
  const [plannedStart, setPlannedStart] = useState(order.planned_start ?? "");
  // L'identifiant et les champs venus d'une gamme repartent tels quels : sans id, la base recrée l'opération et perd ses
  // contrôles, ses instructions et son poste de travail.
  const [operations, setOperations] = useState<{ id?: string; description: string; hours: string; instructions?: string | null;
    work_center_id?: string | null; checks: number }[]>(order.operations.map((op) => ({ id: op.id, description: op.description,
    hours: String(op.planned_hours), instructions: op.instructions ?? null, work_center_id: op.work_center_id ?? null,
    checks: op.checks?.length ?? 0 })));
  const [materials, setMaterials] = useState(order.materials.map((m) => ({ item: m.item_id, warehouse: m.warehouse_id, quantity: String(m.planned_quantity) })));
  const opsValid = operations.every((op) => op.description.trim() && (op.hours.trim() === "" || parsePositive(op.hours) !== null || op.hours.trim() === "0"));
  const matsValid = materials.every((m) => m.item && m.warehouse && parsePositive(m.quantity) !== null);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="max-w-2xl">
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.preparer_l_ordre")} {order.number}</DialogTitle></DialogHeader>
      <div className="max-h-[70vh] space-y-3 overflow-y-auto">
        <div className="space-y-1"><Label htmlFor="eam-order-title">{tr("maintenance:transactions.objet")}</Label>
          <Input id="eam-order-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldSelect id="eam-order-priority" label={tr("maintenance:transactions.priorite")} value={priority} onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
          <div className="space-y-1"><Label htmlFor="eam-order-start">{tr("maintenance:transactions.debut_prevu")}</Label>
            <Input id="eam-order-start" type="date" value={plannedStart} onChange={(e) => setPlannedStart(e.target.value)} /></div>
        </div>
        <h3 className="text-sm font-semibold">{tr("maintenance:transactions.operations")}</h3>
        {operations.map((op, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_7rem_auto]">
          <Input aria-label={tr("maintenance:tpl.operation_n", { n: i + 1 })} value={op.description} maxLength={500}
            onChange={(e) => setOperations(operations.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
          <Input aria-label={tr("maintenance:tpl.planned_hours_n", { n: i + 1 })} inputMode="decimal" value={op.hours}
            onChange={(e) => setOperations(operations.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)))} />
          <Button variant="ghost" size="sm" onClick={() => setOperations(operations.filter((_, j) => j !== i))}>{tr("maintenance:transactions.retirer")}</Button>
        </div>)}
        <Button variant="outline" size="sm" onClick={() => setOperations([...operations, { description: "", hours: "", checks: 0 }])}>{tr("maintenance:transactions.ajouter_une_operation")}</Button>
        {operations.some((op) => op.checks > 0) && <p className="text-xs text-muted-foreground">
          {tr("maintenance:transactions.retirer_une_operation_supprime_aussi_ses")}</p>}
        <h3 className="text-sm font-semibold">{tr("maintenance:transactions.pieces_prevues")}</h3>
        {materials.map((m, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_6rem_auto]">
          <FieldSelect id={`eam-mat-item-${i}`} label={tr("maintenance:tpl.item_n", { n: i + 1 })} value={m.item} placeholder={tr("maintenance:transactions.choisir")}
            onChange={(v) => setMaterials(materials.map((x, j) => (j === i ? { ...x, item: v } : x)))}
            options={setup.items.map((it) => ({ value: it.id, label: `${it.code} — ${it.name}` }))} />
          <FieldSelect id={`eam-mat-wh-${i}`} label={tr("maintenance:transactions.depot")} value={m.warehouse} placeholder={tr("maintenance:transactions.choisir")}
            onChange={(v) => setMaterials(materials.map((x, j) => (j === i ? { ...x, warehouse: v } : x)))}
            options={setup.warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          <div className="space-y-1"><Label htmlFor={`eam-mat-qty-${i}`}>{tr("maintenance:transactions.quantite")}</Label>
            <Input id={`eam-mat-qty-${i}`} inputMode="decimal" value={m.quantity}
              onChange={(e) => setMaterials(materials.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} /></div>
          <Button className="self-end" variant="ghost" size="sm" onClick={() => setMaterials(materials.filter((_, j) => j !== i))}>{tr("maintenance:transactions.retirer")}</Button>
        </div>)}
        <Button variant="outline" size="sm" onClick={() => setMaterials([...materials, { item: "", warehouse: "", quantity: "" }])}>{tr("maintenance:transactions.ajouter_une_piece")}</Button>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || !title.trim() || !opsValid || !matsValid} onClick={() => onSubmit({
          title, priority, planned_start: plannedStart || null,
          operations: operations.map((op) => ({ ...(op.id ? { id: op.id } : {}), description: op.description,
            planned_hours: parsePositive(op.hours) ?? 0, instructions: op.instructions ?? null, work_center_id: op.work_center_id ?? null })),
          materials: materials.map((m) => ({ item_id: m.item, warehouse_id: m.warehouse, planned_quantity: parsePositive(m.quantity) })),
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function PartsDialog({ order, mode, busy, onClose, onSubmit }: {
  order: MaintenanceOrder; mode: "issue" | "return"; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const lines = Object.entries(quantities).filter(([, q]) => q.trim() !== "").map(([material_id, q]) => ({ material_id, quantity: parsePositive(q) }));
  const valid = lines.length > 0 && lines.every((l) => l.quantity !== null);
  const rows = mode === "issue" ? order.materials : order.materials.filter((m) => returnable(m) > 0);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{mode === "issue" ? tr("maintenance:transactions.sortir_des_pieces_du_stock") : tr("maintenance:transactions.retourner_des_pieces_au_stock")}</DialogTitle></DialogHeader>
      <div className="space-y-2">
        {rows.map((m) => <div key={m.id} className="grid grid-cols-[1fr_6rem] items-end gap-2">
          <Label htmlFor={`eam-parts-${m.id}`}>{m.item_code} {m.item_name} ({m.warehouse_name}{tr("maintenance:transactions.texte")}
            {mode === "issue" ? tr("maintenance:tpl.available_n", { n: m.available }) : tr("maintenance:tpl.returnable_n", { n: returnable(m) })}</Label>
          <Input id={`eam-parts-${m.id}`} inputMode="decimal" value={quantities[m.id] ?? ""}
            onChange={(e) => setQuantities({ ...quantities, [m.id]: e.target.value })} />
        </div>)}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || !valid} onClick={() => onSubmit({ lines })}>{mode === "issue" ? tr("maintenance:transactions.sortir") : tr("maintenance:transactions.retourner")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ConfirmDialog({ order, busy, onClose, onSubmit }: {
  order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const choice = confirmOperationChoice(order);
  const [operation, setOperation] = useState(choice.initial);
  const [hours, setHours] = useState("");
  const [technician, setTechnician] = useState("");
  const [workDate, setWorkDate] = useState("");
  const [final, setFinal] = useState(false);
  const [notes, setNotes] = useState("");
  const parsed = parsePositive(hours);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.saisir_du_temps_reel")}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-confirm-op" label={tr("maintenance:transactions.operation")} value={operation} onChange={setOperation}
          placeholder={choice.required ? tr("maintenance:audit.choose_operation") : tr("maintenance:transactions.ordre_entier")}
          options={order.operations.map((op) => ({ value: op.id, label: `${op.seq}. ${op.description}` }))} />
        {choice.required && !operation && <p className="text-xs text-muted-foreground">{tr("maintenance:audit.operation_required")}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="eam-confirm-hours">{tr("maintenance:transactions.duree_reelle_heures")}</Label>
            <Input id="eam-confirm-hours" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-confirm-date">{tr("maintenance:transactions.date_des_travaux")}</Label>
            <Input id="eam-confirm-date" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} /></div>
        </div>
        <div className="space-y-1"><Label htmlFor="eam-confirm-tech">{tr("maintenance:transactions.technicien")}</Label>
          <Input id="eam-confirm-tech" value={technician} maxLength={200} placeholder={tr("maintenance:transactions.vous_par_defaut")} onChange={(e) => setTechnician(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-confirm-notes">{tr("maintenance:transactions.notes")}</Label>
          <Textarea id="eam-confirm-notes" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="flex items-center gap-2"><Switch id="eam-confirm-final" checked={final} onCheckedChange={setFinal} />
          <Label htmlFor="eam-confirm-final">{tr("maintenance:transactions.travaux_termines_confirmation_finale")}</Label></div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || parsed === null || parsed > 24 || (choice.required && !operation)} onClick={() => onSubmit({
          operation_id: operation || null, hours: parsed, technician_name: technician || null, work_date: workDate || null,
          final, notes: notes || null,
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ReverseDialog({ order, busy, onClose, onSubmit }: {
  order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const options = reversibleConfirmations(order.confirmations);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.contre_passer_un_temps_saisi")}</DialogTitle></DialogHeader>
      <FieldSelect id="eam-reverse-confirmation" label={tr("maintenance:transactions.temps_a_contre_passer")} value={confirmation} onChange={setConfirmation} placeholder={tr("maintenance:transactions.choisir")}
        options={options.map((c) => ({ value: c.id, label: `${formatDate(c.work_date)} · ${c.technician_name} · ${formatHours(c.hours)}` }))} />
      <div className="space-y-1"><Label htmlFor="eam-reverse-reason">{tr("maintenance:transactions.motif")}</Label>
        <Textarea id="eam-reverse-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || !confirmation || !reason.trim()} onClick={() => onSubmit({ confirmation_id: confirmation, reason })}>{tr("maintenance:transactions.contre_passer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function CloseDialog({ setup, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [notes, setNotes] = useState("");
  const [condition, setCondition] = useState<EquipmentCondition | "">("");
  const [cause, setCause] = useState("");
  const causes = setup.references.filter((r) => r.kind === "cause" && r.active);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.cloture_technique")}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1"><Label htmlFor="eam-close-notes">{tr("maintenance:transactions.compte_rendu")}</Label>
          <Textarea id="eam-close-notes" value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} /></div>
        <FieldSelect id="eam-close-condition" label={tr("maintenance:transactions.etat_de_l_equipement")} value={condition} placeholder={tr("maintenance:transactions.choisir")}
          onChange={(v) => setCondition(v as EquipmentCondition)}
          options={Object.entries(CONDITION_LABEL).map(([value, label]) => ({ value, label }))} />
        {causes.length > 0 && <FieldSelect id="eam-close-cause" label={tr("maintenance:transactions.cause")} value={cause} onChange={setCause} placeholder="—"
          options={causes.map((c) => ({ value: c.id, label: c.label }))} />}
        <p className="text-xs text-muted-foreground">{tr("maintenance:transactions.la_cloture_technique_ne_modifie_ni_la_garde_de")}</p>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || !notes.trim() || !condition} onClick={() => onSubmit({
          closing_notes: notes, equipment_condition: condition, ...(cause ? { cause_id: cause } : {}),
        })}>{tr("maintenance:transactions.cloturer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ReasonDialog({ title, busy, onClose, onSubmit }: { title: string; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      <div className="space-y-1"><Label htmlFor="eam-reason">{tr("maintenance:transactions.motif")}</Label>
        <Textarea id="eam-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.retour")}</Button>
        <Button disabled={busy || !reason.trim()} onClick={() => onSubmit(reason)}>{tr("maintenance:transactions.confirmer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Audit M-01 : ordre correctif ou d'inspection créé directement sur un équipement, sans avis. */
function DirectOrderDialog({ setup, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [equipment, setEquipment] = useState("");
  const [title, setTitle] = useState("");
  const [type, setType] = useState("corrective");
  const [priority, setPriority] = useState<MaintenancePriority>("medium");
  const [description, setDescription] = useState("");
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:audit.direct_order_title")}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-direct-equipment" label={tr("maintenance:audit.direct_order_equipment")} value={equipment} onChange={setEquipment}
          placeholder="—"
          options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
        <div className="space-y-1"><Label htmlFor="eam-direct-title">{tr("maintenance:audit.direct_order_subject")}</Label>
          <Input id="eam-direct-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldSelect id="eam-direct-type" label={tr("maintenance:audit.direct_order_type")} value={type} onChange={setType}
            options={[{ value: "corrective", label: tr("maintenance:audit.type_corrective") },
              { value: "inspection", label: tr("maintenance:audit.type_inspection") }]} />
          <FieldSelect id="eam-direct-priority" label={tr("maintenance:transactions.priorite")} value={priority}
            onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
        </div>
        <div className="space-y-1"><Label htmlFor="eam-direct-description">{tr("maintenance:audit.description")}</Label>
          <Textarea id="eam-direct-description" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} /></div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || !equipment || !title.trim()} onClick={() => onSubmit({
          equipment_id: equipment, title: title.trim(), order_type: type, priority, description: description.trim() || null,
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/**
 * Audit M-01 : opération ou pièce découverte en cours d'intervention, ajoutée à un ordre libéré avec son motif.
 * Le prévu d'origine reste la référence : l'ajout apparaît en écart, et la pièce ajoutée entre dans la réservation.
 */
function AddLinesDialog({ setup, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [reason, setReason] = useState("");
  const [operation, setOperation] = useState("");
  const [hours, setHours] = useState("");
  const [item, setItem] = useState("");
  const [warehouse, setWarehouse] = useState(setup.warehouses[0]?.id ?? "");
  const [quantity, setQuantity] = useState("");
  const parsedHours = hours.trim() ? parsePositive(hours) : 0;
  const parsedQty = quantity.trim() ? parsePositive(quantity) : null;
  const hasOperation = operation.trim() !== "";
  const hasPart = item !== "";
  const valid = reason.trim() !== "" && (hasOperation || hasPart) && parsedHours !== null
    && (!hasPart || (parsedQty !== null && warehouse !== ""));
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:audit.add_lines_title")}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">{tr("maintenance:audit.add_lines_hint")}</p>
        <div className="space-y-1"><Label htmlFor="eam-add-reason">{tr("maintenance:audit.add_lines_reason")} *</Label>
          <Textarea id="eam-add-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="space-y-1"><Label htmlFor="eam-add-operation">{tr("maintenance:audit.operation_description")}</Label>
            <Input id="eam-add-operation" value={operation} maxLength={500} onChange={(e) => setOperation(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-add-hours">{tr("maintenance:audit.operation_hours")}</Label>
            <Input id="eam-add-hours" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} /></div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <FieldSelect id="eam-add-item" label={tr("maintenance:audit.part_item")} value={item} onChange={setItem} placeholder="—"
            options={setup.items.map((i) => ({ value: i.id, label: `${i.code} — ${i.name}` }))} />
          <FieldSelect id="eam-add-warehouse" label={tr("maintenance:audit.part_warehouse")} value={warehouse} onChange={setWarehouse}
            options={setup.warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          <div className="space-y-1"><Label htmlFor="eam-add-quantity">{tr("maintenance:audit.part_quantity")}</Label>
            <Input id="eam-add-quantity" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></div>
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:transactions.annuler")}</Button>
        <Button disabled={busy || !valid} onClick={() => onSubmit({
          reason: reason.trim(),
          operations: hasOperation ? [{ description: operation.trim(), planned_hours: parsedHours ?? 0 }] : [],
          materials: hasPart ? [{ item_id: item, warehouse_id: warehouse, planned_quantity: parsedQty }] : [],
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
