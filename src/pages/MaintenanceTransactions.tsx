import { useState } from "react";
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
import { exportTable, type ExportFormat } from "@/lib/table-export";
import {
  maintenanceAction, maintenanceErrorMessage, useMaintenanceMutation, useMaintenanceNotifications, useMaintenanceOrder, useMaintenanceOrders,
  useMaintenanceRun,
} from "@/hooks/use-maintenance";
import {
  CONDITION_LABEL, NOTIFICATION_STATUS_LABEL, ORDER_STATUS_LABEL, PRIORITY_LABEL, bulkOrderTargets, orderActions, parsePositive, returnable,
  pendingChecks, reversibleConfirmations, toLocalInput,
  type EquipmentCondition, type MaintenanceNotification, type MaintenanceOrder, type MaintenanceOrderSummary, type MaintenancePriority, type MaintenanceSetup,
  type MaintenanceWriteAction,
} from "@/lib/maintenance";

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
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab = requested === "orders" || requested === "preventive" || requested === "planning" ? requested : "notifications";
  return <MaintenancePage title="Transactions de maintenance"
    description="Déclarez une anomalie sur un équipement, qualifiez-la, puis traitez-la par un ordre de travail : pièces sorties du stock, temps réels, clôture technique.">
    {({ tenantId, setup }) => <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
      <TabsList>
        <TabsTrigger value="notifications">Notifications</TabsTrigger>
        <TabsTrigger value="orders">Ordres de travail</TabsTrigger>
        <TabsTrigger value="preventive">Préventif</TabsTrigger>
        <TabsTrigger value="planning">Planification</TabsTrigger>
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

// ─── Notifications ───

function Notifications({ tenantId, setup, onOrder }: { tenantId: string; setup: MaintenanceSetup; onOrder: (id: string) => void }) {
  const list = useMaintenanceNotifications(tenantId);
  const { run, busy: running } = useRun(tenantId);
  const { run: runWithReply, busy: creatingOrder } = useMaintenanceRun(tenantId);
  const busy = running || creatingOrder;
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<MaintenanceNotification | null>(null);
  const [qualifying, setQualifying] = useState<MaintenanceNotification | null>(null);
  const can = (code: string) => setup.permissions[`maintenance.${code}`] === true;

  const createOrder = async (n: MaintenanceNotification) => {
    const reply = await runWithReply("create_order", { notification_id: n.id, expected_version: n.version }, "Ordre de travail créé") as
      { order?: { id?: string } } | null;
    // L'ordre créé s'ouvre aussitôt : on le prépare dans la foulée.
    if (reply) onOrder(reply.order?.id ?? "");
  };

  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>Notifications de maintenance</CardTitle>
      <Button disabled={!can("notify") || setup.equipment.length === 0} onClick={() => setCreating(true)}>Déclarer une anomalie</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {setup.equipment.length === 0 && <p className="mb-3 text-sm text-muted-foreground">
        Aucun équipement : enregistrez d'abord les équipements dans Stocks → Données de base → Matériel.</p>}
      {list.error && <p role="alert" className="text-sm text-destructive">{list.error.message}</p>}
      <Table aria-label="Notifications de maintenance">
        <TableHeader><TableRow>
          <TableHead>N°</TableHead><TableHead>Équipement</TableHead><TableHead>Objet</TableHead><TableHead>Priorité</TableHead>
          <TableHead>Statut</TableHead><TableHead>Déclarée par</TableHead><TableHead className="text-right">Actions</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {(list.data ?? []).map((n) => <TableRow key={n.id}>
            <TableCell className="font-mono text-xs">{n.number}</TableCell>
            <TableCell>{n.equipment_code} — {n.equipment_name}</TableCell>
            <TableCell>{n.title}{n.rejection_reason && <div className="text-xs text-muted-foreground">Refus : {n.rejection_reason}</div>}</TableCell>
            <TableCell>{PRIORITY_LABEL[n.priority]}</TableCell>
            <TableCell><Badge variant="outline">{NOTIFICATION_STATUS_LABEL[n.status]}</Badge>
              {n.breakdown && <div className="text-xs text-destructive">Panne{n.breakdown_end ? "" : " en cours"}</div>}
              {n.work_order_number && <div className="text-xs text-muted-foreground">{n.work_order_number}</div>}</TableCell>
            <TableCell>{n.reported_by_name}<div className="text-xs text-muted-foreground">{formatDate(n.reported_at)}</div></TableCell>
            <TableCell className="space-x-1 text-right whitespace-nowrap">
              {n.status === "new" && <Button size="sm" variant="outline" disabled={busy || !can("plan")}
                onClick={() => run("qualify_notification", { id: n.id, expected_version: n.version }, "Notification qualifiée")}>Qualifier</Button>}
              {(n.status === "new" || n.status === "qualified") && <>
                <Button size="sm" disabled={busy || !can("plan")} onClick={() => createOrder(n)}>Créer l'ordre</Button>
                <Button size="sm" variant="ghost" disabled={busy || !can("plan")} onClick={() => setRejecting(n)}>Refuser</Button>
              </>}
              {n.status !== "rejected" && <Button size="sm" variant="ghost" disabled={busy || (!can("execute") && !can("plan"))}
                onClick={() => setQualifying(n)}>Défaillance</Button>}
            </TableCell>
          </TableRow>)}
          {list.data?.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Aucune notification.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {qualifying && <FailureDialog setup={setup} notification={qualifying} busy={busy} onClose={() => setQualifying(null)}
      onSubmit={async (data) => {
        if (await run("qualify_failure", { id: qualifying.id, expected_version: qualifying.version, ...data }, "Défaillance qualifiée")) setQualifying(null);
      }} />}
    {creating && <NotifyDialog setup={setup} busy={busy} onClose={() => setCreating(false)}
      onSubmit={async (data) => { if (await run("notify", data, "Anomalie déclarée")) setCreating(false); }} />}
    {rejecting && <RejectDialog setup={setup} busy={busy} notification={rejecting} onClose={() => setRejecting(null)}
      onSubmit={async (data) => { if (await run("reject_notification", data, "Notification refusée")) setRejecting(null); }} />}
  </Card>;
}

/** Qualification d'une défaillance (V254) : dommage, partie touchée, cause et période d'arrêt de l'équipement. */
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
      <DialogHeader><DialogTitle>Défaillance — {notification.number}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-failure-damage" label="Dommage" value={damage} onChange={setDamage} placeholder="—" options={refs("damage")} />
        <FieldSelect id="eam-failure-part" label="Partie de l'équipement" value={part} onChange={setPart} placeholder="—" options={refs("object_part")} />
        <FieldSelect id="eam-failure-cause" label="Cause" value={cause} onChange={setCause} placeholder="—" options={refs("cause")} />
        {refs("damage").length + refs("object_part").length === 0 && <p className="text-xs text-muted-foreground">
          Dommages et parties d'équipement se définissent dans Paramètres → Référentiels.</p>}
        <div className="flex items-center gap-2"><Switch id="eam-failure-breakdown" checked={breakdown} onCheckedChange={setBreakdown} />
          <Label htmlFor="eam-failure-breakdown">L'équipement est tombé en panne (arrêt)</Label></div>
        {breakdown && <>
          <div className="space-y-1"><Label htmlFor="eam-failure-start">Début de l'arrêt *</Label>
            <Input id="eam-failure-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-failure-end">Remise en service</Label>
            <Input id="eam-failure-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
        </>}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || !valid} onClick={() => onSubmit({
          damage_id: damage || null, object_part_id: part || null, cause_id: cause || null, breakdown,
          breakdown_start: breakdown && start ? new Date(start).toISOString() : null,
          breakdown_end: breakdown && end ? new Date(end).toISOString() : null,
        })}>Enregistrer</Button>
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
      <DialogHeader><DialogTitle>Déclarer une anomalie</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-notify-equipment" label="Équipement *" value={equipment} onChange={setEquipment} placeholder="Choisir…"
          options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
        <div className="space-y-1"><Label htmlFor="eam-notify-title">Objet *</Label>
          <Input id="eam-notify-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-notify-description">Description</Label>
          <Textarea id="eam-notify-description" value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></div>
        <FieldSelect id="eam-notify-priority" label="Priorité" value={priority}
          onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
        {symptoms.length > 0 && <FieldSelect id="eam-notify-symptom" label="Symptôme" value={symptom} onChange={setSymptom}
          placeholder="—" options={symptoms.map((s) => ({ value: s.id, label: s.label }))} />}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || !equipment || !title.trim()} onClick={() => onSubmit({
          equipment_id: equipment, title, description: description || null, priority, symptom_id: symptom || null,
        })}>Déclarer</Button>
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
      <DialogHeader><DialogTitle>Refuser la notification {notification.number}</DialogTitle></DialogHeader>
      {reasons.length > 0 && <FieldSelect id="eam-reject-reason-id" label="Motif" value={reasonId} onChange={setReasonId}
        placeholder="—" options={reasons.map((r) => ({ value: r.id, label: r.label }))} />}
      <div className="space-y-1"><Label htmlFor="eam-reject-reason">Commentaire du refus</Label>
        <Textarea id="eam-reject-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || (!reasonId && !reason.trim())} onClick={() => onSubmit({
          id: notification.id, expected_version: notification.version, reason_id: reasonId || null, reason: reason || null,
        })}>Refuser</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

// ─── Ordres de travail ───

const orderId = (o: MaintenanceOrderSummary) => o.id;
const ORDER_EXPORT_COLUMNS: { key: keyof MaintenanceOrderSummary; header: string }[] = [
  { key: "number", header: "N°" }, { key: "title", header: "Objet" }, { key: "equipment_code", header: "Équipement" },
  { key: "status", header: "Statut" }, { key: "priority", header: "Priorité" }, { key: "planned_start", header: "Début prévu" },
  { key: "planned_hours", header: "Heures prévues" }, { key: "actual_hours", header: "Heures réelles" }, { key: "parts_value", header: "Pièces (XOF)" },
];

function Orders({ tenantId, setup, selected, onSelect }: {
  tenantId: string; setup: MaintenanceSetup; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const { user } = useAuth();
  const list = useMaintenanceOrders(tenantId);
  const rows = list.data ?? [];
  const sel = useSelection(rows, orderId);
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
    ORDER_EXPORT_COLUMNS, "ordres-de-travail", "Ordres de travail");
  return <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
    <Card>
      <CardHeader><CardTitle>Ordres de travail</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto p-0 pb-4">
        {list.error && <p role="alert" className="px-6 text-sm text-destructive">{list.error.message}</p>}
        <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="eam-orders-bulk">
          <BulkButton count={targets.release.length} label="Libérer" disabled={bulk.isPending}
            onClick={() => runBulk(targets.release, "release_order", {}, "ordre(s) libéré(s)")} />
          <BulkButton count={targets.cancel.length} label="Annuler" danger disabled={bulk.isPending} onClick={() => setCancelling(true)} />
          <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={exportRows}>Exporter</ExportMenu>
        </BulkBar>
        <Table aria-label="Ordres de travail">
          <TableHeader><TableRow>
            <SelectAllHead sel={sel} pageIds={rows.map(orderId)} label="Sélectionner tous les ordres" />
            <TableHead>N°</TableHead><TableHead>Équipement</TableHead><TableHead>Statut</TableHead>
            <TableHead className="text-right">Heures</TableHead><TableHead className="text-right">Pièces</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.map((o) => <TableRow key={o.id} data-state={o.id === selected ? "selected" : undefined}
              className="cursor-pointer" onClick={() => onSelect(o.id)}>
              <SelectCell sel={sel} id={o.id} label={`Sélectionner l'ordre ${o.number}`} />
              <TableCell className="font-mono text-xs">{o.number}<div className="font-sans text-muted-foreground">{o.title}</div></TableCell>
              <TableCell>{o.equipment_code}</TableCell>
              <TableCell><Badge variant="outline">{ORDER_STATUS_LABEL[o.status]}</Badge></TableCell>
              <TableCell className="text-right">{formatHours(o.actual_hours)}</TableCell>
              <TableCell className="text-right">{formatMoney(o.parts_value)}</TableCell>
            </TableRow>)}
            {list.data?.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
              Aucun ordre : créez-en un depuis une notification.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
    {selected
      ? <OrderPanel tenantId={tenantId} setup={setup} id={selected} onClose={() => onSelect(null)} />
      : <Card><CardContent className="pt-6 text-sm text-muted-foreground">Sélectionnez un ordre pour le traiter.</CardContent></Card>}
    {cancelling && <ReasonDialog title={`Annuler ${targets.cancel.length} ordre(s)`} busy={bulk.isPending} onClose={() => setCancelling(false)}
      onSubmit={(reason) => runBulk(targets.cancel, "cancel_order", { reason }, "ordre(s) annulé(s)").then(() => setCancelling(false))} />}
  </div>;
}

function OrderPanel({ tenantId, setup, id, onClose }: { tenantId: string; setup: MaintenanceSetup; id: string; onClose: () => void }) {
  const { user } = useAuth();
  const order = useMaintenanceOrder(tenantId, id);
  const { run, busy } = useRun(tenantId);
  const [dialog, setDialog] = useState<null | "edit" | "issue" | "return" | "confirm" | "close" | "cancel" | "reverse" | "apply" | "checks" | "services" | "analytics">(null);
  if (order.isPending) return <Card><CardContent className="pt-6 text-sm text-muted-foreground">Chargement…</CardContent></Card>;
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
        <p className="text-sm text-muted-foreground">{o.equipment_code} {o.equipment_name} · {ORDER_STATUS_LABEL[o.status]} ·
          priorité {PRIORITY_LABEL[o.priority].toLowerCase()}{o.notification_number ? ` · notification ${o.notification_number}` : ""}</p>
      </div>
      <Button variant="ghost" size="sm" onClick={onClose}>Fermer</Button>
    </CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {actions.edit && <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>Préparer</Button>}
        {o.status === "draft" && <Button size="sm" disabled={busy || !actions.release}
          title={actions.releaseBlockedBySod ? "Séparation des tâches : une autre personne doit libérer l'ordre que vous avez créé" : undefined}
          onClick={() => run("release_order", base, "Ordre libéré")}>Libérer</Button>}
        {(o.status === "draft" || o.status === "released") && <Button size="sm" variant="outline"
          disabled={busy || setup.permissions["maintenance.plan"] !== true} onClick={() => setDialog("apply")}>Appliquer une gamme</Button>}
        {(o.status === "released" || o.status === "in_progress") && o.operations.some((op) => (op.checks ?? []).length > 0) &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.execute"] !== true}
            onClick={() => setDialog("checks")}>Saisir les contrôles</Button>}
        {(o.status === "draft" || o.status === "released" || o.status === "in_progress") && <Button size="sm" variant="outline"
          disabled={busy || setup.permissions["maintenance.plan"] !== true} onClick={() => setDialog("services")}>Prestations</Button>}
        {["draft", "released", "in_progress", "technically_closed"].includes(o.status) && !o.financially_closed_at &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.plan"] !== true}
            onClick={() => setDialog("analytics")}>Section analytique</Button>}
        {actions.issue && o.materials.length > 0 && <Button size="sm" variant="outline" onClick={() => setDialog("issue")}>Sortir des pièces</Button>}
        {actions.returnParts && o.materials.some((m) => returnable(m) > 0) &&
          <Button size="sm" variant="outline" onClick={() => setDialog("return")}>Retourner des pièces</Button>}
        {actions.confirm && <Button size="sm" variant="outline" onClick={() => setDialog("confirm")}>Saisir du temps</Button>}
        {o.status === "in_progress" && reversibleConfirmations(o.confirmations).length > 0 && actions.confirm &&
          <Button size="sm" variant="ghost" onClick={() => setDialog("reverse")}>Contre-passer un temps</Button>}
        {o.status === "in_progress" && <Button size="sm" disabled={!actions.close}
          title={actions.close ? undefined : "Une confirmation finale et le droit de clôture sont requis"}
          onClick={() => setDialog("close")}>Clôture technique</Button>}
        {actions.cancel && <Button size="sm" variant="ghost" onClick={() => setDialog("cancel")}>Annuler l'ordre</Button>}
        {(o.status === "draft" || o.status === "released" || o.status === "in_progress") && (residual > 0 || (o.extra?.services ?? []).length > 0) &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.plan"] !== true}
            title="Crée une demande d'achat brouillon pour les pièces manquantes et les prestations pas encore demandées (module Achats actif et droit de demande d'achat requis)"
            onClick={() => run("request_purchase", base, "Demande d'achat créée")}>Demander l'achat</Button>}
        {o.status === "technically_closed" && !o.financially_closed_at &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.financial_close"] !== true}
            onClick={() => run("financial_close", base, "Ordre clôturé financièrement")}>Clôture financière</Button>}
      </div>
      {pendingChecks(o.operations) > 0 && <p className="text-xs text-muted-foreground">
        {pendingChecks(o.operations)} contrôle(s) à saisir avant la confirmation finale (si le paramètre de la société l'exige).</p>}
      {actions.releaseBlockedBySod && <p className="text-xs text-muted-foreground">
        Vous avez créé cet ordre : la libération revient à une autre personne (Paramètres → séparation des tâches).</p>}

      <Section title="Opérations">
        {o.operations.map((op) => <li key={op.id}>{op.seq}. {op.description} — prévu {formatHours(op.planned_hours)}, réel {formatHours(op.actual_hours)}
          {op.work_center_code && <span className="text-muted-foreground"> · poste {op.work_center_code}</span>}
          {(op.checks ?? []).length > 0 && <ul className="ml-4 text-xs" data-testid="eam-order-checks">{op.checks!.map((k) => <li key={k.id}>
            {k.label} : {k.result === "pass" ? "conforme" : k.result === "fail" ? `non conforme (${k.notes ?? ""})` : "à saisir"}
            {k.measured_value != null && ` — ${k.measured_value}${k.unit ? ` ${k.unit}` : ""}`}</li>)}</ul>}</li>)}
        {o.operations.length === 0 && <li className="text-muted-foreground">Aucune opération : préparez l'ordre.</li>}
      </Section>
      <Section title="Pièces">
        {o.materials.map((m) => <li key={m.id}>{m.item_code} {m.item_name} ({m.warehouse_name}) — prévu {m.planned_quantity},
          sorti {m.issued_quantity}, retourné {m.returned_quantity}, disponible {m.available}</li>)}
        {o.materials.length === 0 && <li className="text-muted-foreground">Aucune pièce prévue.</li>}
      </Section>
      <Section title="Prestations externes">
        {(o.extra?.services ?? []).map((v) => <li key={v.id}>{v.description}{v.supplier_name ? ` — ${v.supplier_name}` : ""} ·{" "}
          {v.quantity} × {formatMoney(v.estimated_unit_cost)} XOF</li>)}
        {(o.extra?.services ?? []).length === 0 && <li className="text-muted-foreground">Aucune prestation.</li>}
      </Section>
      {o.extra && <Section title="Approvisionnement et coûts">
        {o.extra.availability.filter((a) => Number(a.shortage) > 0).map((a) => <li key={a.material_id}>{a.item_code} : manque {a.shortage},
          déjà demandé {a.requested}, reste à demander {a.residual}</li>)}
        {o.extra.requisitions.map((r) => <li key={r.id}>Demande d'achat {r.pr_number} ({r.status})</li>)}
        <li>Prévu {formatMoney(o.extra.costs.planned_total)} · réel {formatMoney(o.extra.costs.actual_total)} ·
          écart {formatMoney(o.extra.costs.variance)}{o.extra.analytic_code ? ` · section ${o.extra.analytic_code}` : ""}</li>
        {o.financially_closed_at && <li>Clôture financière le {formatDate(o.financially_closed_at)}
          {o.extra.labour_entry_piece ? ` · écriture ${o.extra.labour_entry_piece}` : ""}</li>}
      </Section>}
      <Section title="Temps saisis">
        {o.confirmations.map((c) => <li key={c.id}>{formatDate(c.work_date)} · {c.technician_name} · {formatHours(c.hours)}
          {c.is_final ? " · finale" : ""}{c.notes ? ` · ${c.notes}` : ""}</li>)}
        {o.confirmations.length === 0 && <li className="text-muted-foreground">Aucun temps saisi.</li>}
      </Section>
      {o.status === "technically_closed" && <p className="text-sm">Clôture : {o.closing_notes} ·
        {o.equipment_condition ? ` ${CONDITION_LABEL[o.equipment_condition]}` : ""}</p>}
      {o.status === "cancelled" && <p className="text-sm">Annulé : {o.cancel_reason}</p>}
      <Attachments docType="eam_work_order" docId={o.id} />
      <Section title="Historique">
        {o.events.map((e) => <li key={e.seq}>{formatMoment(e.occurred_at)} · {e.actor_name} · {e.action}</li>)}
      </Section>
    </CardContent>

    {dialog === "analytics" && <OrderAnalyticsDialog current={{ code: o.extra?.analytic_code ?? null, name: o.extra?.analytic_name ?? null }} busy={busy} onClose={close}
      onSubmit={(data) => submit("set_order_analytics", data, "Section analytique enregistrée")} />}
    {dialog === "services" && <ServicesDialog services={o.extra?.services ?? []} busy={busy} onClose={close}
      onSubmit={(data) => submit("save_services", data, "Prestations enregistrées")} />}
    {dialog === "edit" && <PrepareDialog setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("save_order", data, "Ordre préparé")} />}
    {(dialog === "issue" || dialog === "return") && <PartsDialog order={o} mode={dialog} busy={busy} onClose={close}
      onSubmit={(data) => submit(dialog === "issue" ? "issue_parts" : "return_parts", data,
        dialog === "issue" ? "Pièces sorties du stock" : "Pièces retournées au stock")} />}
    {dialog === "confirm" && <ConfirmDialog order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("confirm", data, "Temps enregistré")} />}
    {dialog === "reverse" && <ReverseDialog order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("reverse_confirmation", data, "Temps contre-passé")} />}
    {dialog === "apply" && <ApplyTaskListDialog tenantId={tenantId} setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(d) => submit("apply_task_list", d, "Gamme appliquée")} />}
    {dialog === "checks" && <ChecksDialog order={o} busy={busy} onClose={close}
      onSubmit={(d) => submit("record_checks", d, "Contrôles enregistrés")} />}
    {dialog === "close" && <CloseDialog setup={setup} busy={busy} onClose={close}
      onSubmit={(data) => submit("close_technical", data, "Ordre clôturé techniquement")} />}
    {dialog === "cancel" && <ReasonDialog title={`Annuler l'ordre ${o.number}`} busy={busy} onClose={close}
      onSubmit={(reason) => submit("cancel_order", { reason }, "Ordre annulé")} />}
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
      <DialogHeader><DialogTitle>Préparer l'ordre {order.number}</DialogTitle></DialogHeader>
      <div className="max-h-[70vh] space-y-3 overflow-y-auto">
        <div className="space-y-1"><Label htmlFor="eam-order-title">Objet</Label>
          <Input id="eam-order-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldSelect id="eam-order-priority" label="Priorité" value={priority} onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
          <div className="space-y-1"><Label htmlFor="eam-order-start">Début prévu</Label>
            <Input id="eam-order-start" type="date" value={plannedStart} onChange={(e) => setPlannedStart(e.target.value)} /></div>
        </div>
        <h3 className="text-sm font-semibold">Opérations</h3>
        {operations.map((op, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_7rem_auto]">
          <Input aria-label={`Opération ${i + 1}`} value={op.description} maxLength={500}
            onChange={(e) => setOperations(operations.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
          <Input aria-label={`Heures prévues ${i + 1}`} inputMode="decimal" value={op.hours}
            onChange={(e) => setOperations(operations.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)))} />
          <Button variant="ghost" size="sm" onClick={() => setOperations(operations.filter((_, j) => j !== i))}>Retirer</Button>
        </div>)}
        <Button variant="outline" size="sm" onClick={() => setOperations([...operations, { description: "", hours: "", checks: 0 }])}>Ajouter une opération</Button>
        {operations.some((op) => op.checks > 0) && <p className="text-xs text-muted-foreground">
          Retirer une opération supprime aussi ses contrôles de fin d'intervention.</p>}
        <h3 className="text-sm font-semibold">Pièces prévues</h3>
        {materials.map((m, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_6rem_auto]">
          <FieldSelect id={`eam-mat-item-${i}`} label={`Article ${i + 1}`} value={m.item} placeholder="Choisir…"
            onChange={(v) => setMaterials(materials.map((x, j) => (j === i ? { ...x, item: v } : x)))}
            options={setup.items.map((it) => ({ value: it.id, label: `${it.code} — ${it.name}` }))} />
          <FieldSelect id={`eam-mat-wh-${i}`} label="Dépôt" value={m.warehouse} placeholder="Choisir…"
            onChange={(v) => setMaterials(materials.map((x, j) => (j === i ? { ...x, warehouse: v } : x)))}
            options={setup.warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          <div className="space-y-1"><Label htmlFor={`eam-mat-qty-${i}`}>Quantité</Label>
            <Input id={`eam-mat-qty-${i}`} inputMode="decimal" value={m.quantity}
              onChange={(e) => setMaterials(materials.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} /></div>
          <Button className="self-end" variant="ghost" size="sm" onClick={() => setMaterials(materials.filter((_, j) => j !== i))}>Retirer</Button>
        </div>)}
        <Button variant="outline" size="sm" onClick={() => setMaterials([...materials, { item: "", warehouse: "", quantity: "" }])}>Ajouter une pièce</Button>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || !title.trim() || !opsValid || !matsValid} onClick={() => onSubmit({
          title, priority, planned_start: plannedStart || null,
          operations: operations.map((op) => ({ ...(op.id ? { id: op.id } : {}), description: op.description,
            planned_hours: parsePositive(op.hours) ?? 0, instructions: op.instructions ?? null, work_center_id: op.work_center_id ?? null })),
          materials: materials.map((m) => ({ item_id: m.item, warehouse_id: m.warehouse, planned_quantity: parsePositive(m.quantity) })),
        })}>Enregistrer</Button>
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
      <DialogHeader><DialogTitle>{mode === "issue" ? "Sortir des pièces du stock" : "Retourner des pièces au stock"}</DialogTitle></DialogHeader>
      <div className="space-y-2">
        {rows.map((m) => <div key={m.id} className="grid grid-cols-[1fr_6rem] items-end gap-2">
          <Label htmlFor={`eam-parts-${m.id}`}>{m.item_code} {m.item_name} ({m.warehouse_name}) ·
            {mode === "issue" ? ` disponible ${m.available}` : ` retournable ${returnable(m)}`}</Label>
          <Input id={`eam-parts-${m.id}`} inputMode="decimal" value={quantities[m.id] ?? ""}
            onChange={(e) => setQuantities({ ...quantities, [m.id]: e.target.value })} />
        </div>)}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || !valid} onClick={() => onSubmit({ lines })}>{mode === "issue" ? "Sortir" : "Retourner"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ConfirmDialog({ order, busy, onClose, onSubmit }: {
  order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [operation, setOperation] = useState("");
  const [hours, setHours] = useState("");
  const [technician, setTechnician] = useState("");
  const [workDate, setWorkDate] = useState("");
  const [final, setFinal] = useState(false);
  const [notes, setNotes] = useState("");
  const parsed = parsePositive(hours);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>Saisir du temps réel</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-confirm-op" label="Opération" value={operation} onChange={setOperation} placeholder="Ordre entier"
          options={order.operations.map((op) => ({ value: op.id, label: `${op.seq}. ${op.description}` }))} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="eam-confirm-hours">Durée réelle (heures) *</Label>
            <Input id="eam-confirm-hours" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-confirm-date">Date des travaux</Label>
            <Input id="eam-confirm-date" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} /></div>
        </div>
        <div className="space-y-1"><Label htmlFor="eam-confirm-tech">Technicien</Label>
          <Input id="eam-confirm-tech" value={technician} maxLength={200} placeholder="Vous, par défaut" onChange={(e) => setTechnician(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-confirm-notes">Notes</Label>
          <Textarea id="eam-confirm-notes" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="flex items-center gap-2"><Switch id="eam-confirm-final" checked={final} onCheckedChange={setFinal} />
          <Label htmlFor="eam-confirm-final">Travaux terminés (confirmation finale)</Label></div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || parsed === null || parsed > 24} onClick={() => onSubmit({
          operation_id: operation || null, hours: parsed, technician_name: technician || null, work_date: workDate || null,
          final, notes: notes || null,
        })}>Enregistrer</Button>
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
      <DialogHeader><DialogTitle>Contre-passer un temps saisi</DialogTitle></DialogHeader>
      <FieldSelect id="eam-reverse-confirmation" label="Temps à contre-passer" value={confirmation} onChange={setConfirmation} placeholder="Choisir…"
        options={options.map((c) => ({ value: c.id, label: `${formatDate(c.work_date)} · ${c.technician_name} · ${formatHours(c.hours)}` }))} />
      <div className="space-y-1"><Label htmlFor="eam-reverse-reason">Motif *</Label>
        <Textarea id="eam-reverse-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || !confirmation || !reason.trim()} onClick={() => onSubmit({ confirmation_id: confirmation, reason })}>Contre-passer</Button>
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
      <DialogHeader><DialogTitle>Clôture technique</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1"><Label htmlFor="eam-close-notes">Compte rendu *</Label>
          <Textarea id="eam-close-notes" value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} /></div>
        <FieldSelect id="eam-close-condition" label="État de l'équipement *" value={condition} placeholder="Choisir…"
          onChange={(v) => setCondition(v as EquipmentCondition)}
          options={Object.entries(CONDITION_LABEL).map(([value, label]) => ({ value, label }))} />
        {causes.length > 0 && <FieldSelect id="eam-close-cause" label="Cause" value={cause} onChange={setCause} placeholder="—"
          options={causes.map((c) => ({ value: c.id, label: c.label }))} />}
        <p className="text-xs text-muted-foreground">La clôture technique ne modifie ni la garde de l'équipement ni la comptabilité.</p>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || !notes.trim() || !condition} onClick={() => onSubmit({
          closing_notes: notes, equipment_condition: condition, ...(cause ? { cause_id: cause } : {}),
        })}>Clôturer</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ReasonDialog({ title, busy, onClose, onSubmit }: { title: string; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      <div className="space-y-1"><Label htmlFor="eam-reason">Motif *</Label>
        <Textarea id="eam-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Retour</Button>
        <Button disabled={busy || !reason.trim()} onClick={() => onSubmit(reason)}>Confirmer</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
