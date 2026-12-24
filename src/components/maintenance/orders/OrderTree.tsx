import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { DialogError, GuardedCancel, GuardedDialog, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { PRIORITIES, useRun } from "@/components/maintenance/common/lists";
import { FieldSelect, formatDate, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceOrderList, useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, type MaintenanceOrder, type MaintenancePriority, type MaintenanceSetup } from "@/lib/maintenance";
import { depthValid, parentCandidates, treeActions, type OrderTree as Tree } from "@/lib/maintenance-order-tree";
import { tr } from "@/i18n";

const t = (key: string, options?: Record<string, unknown>) => tr(`maintenance:tree.${key}`, options);
const orderLink = (id: string) => ({ search: `?tab=orders&order=${id}` });
const LINK = "underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center";

/**
 * V462 : ordre supérieur, sous-ordres directs et coût de l'intervention complète, dans la fiche de l'ordre.
 * Rien n'est affiché tant que l'ordre n'a ni ordre supérieur ni sous-ordre et qu'aucune action n'est possible.
 */
export function OrderTree({ tenantId, setup, order }: { tenantId: string; setup: MaintenanceSetup; order: MaintenanceOrder }) {
  const tree = useMaintenanceRead<Tree>(tenantId, "read_order_tree", { id: order.id });
  const { run, busy } = useRun(tenantId);
  const [dialog, setDialog] = useState<"create" | "attach" | "detach" | null>(null);
  if (!tree.data) return tree.error ? <p role="alert" className="text-sm text-destructive">{tree.error.message}</p> : null;
  const data = tree.data;
  const can = treeActions(order, data, setup.permissions);
  if (!data.parent && data.children.length === 0 && !can.create && !can.attach && !can.blocked) return null;
  const close = () => setDialog(null);
  const costs = data.tree_costs;
  const showCost = data.children.some((c) => c.actual_total !== null);
  return <Section title={t("title")}>
    <div className="space-y-3" data-testid="eam-order-tree">
      <p className="text-sm" data-testid="eam-order-parent">{t("parent")} : {data.parent
        ? <Link className={LINK} to={orderLink(data.parent.id)} aria-label={t("open_parent", { number: data.parent.number })}>
          {data.parent.number} — {data.parent.title}</Link>
        : t("parent_none")}</p>
      <LinesTable label={t("sub_orders")} testId="eam-order-children" empty={t("none")}
        columns={[{ label: t("col_order"), primary: true }, { label: t("col_status") }, { label: t("col_dates"), wide: true },
          ...(showCost ? [{ label: t("col_cost"), numeric: true }] : [])]}
        rows={data.children.map((c) => ({ key: c.id, cells: [
          <><Link className={LINK} to={orderLink(c.id)} aria-label={t("open_child", { number: c.number })}>{c.number}</Link>
            <span className="block font-normal text-muted-foreground">{c.title} · {c.equipment_code}</span>
            {c.children > 0 && <span className="block text-xs font-normal text-muted-foreground">{t("more_levels", { n: c.children })}</span>}</>,
          <MaintenanceStatus status={c.status} label={ORDER_STATUS_LABEL[c.status]} />,
          c.planned_start ? `${formatDate(c.planned_start)} → ${formatDate(c.planned_end ?? c.planned_start)}` : "—",
          ...(showCost ? [c.actual_total === null ? "—" : formatMoney(c.actual_total)] : []),
        ] }))} />
      {costs && costs.orders > 1 && <p className="text-sm" data-testid="eam-order-tree-cost">
        <span className="font-semibold">{t("tree_cost")} : {formatMoney(costs.actual_total)}</span>
        <span className="block text-xs text-muted-foreground">
          {t("tree_cost_detail", { n: costs.orders, planned: formatMoney(costs.planned_total), actual: formatMoney(costs.actual_total) })}</span></p>}
      {data.open_descendants > 0 && ["released", "in_progress"].includes(order.status) && <p className="text-xs text-muted-foreground"
        data-testid="eam-order-tree-open">{t("open_left", { n: data.open_descendants })}</p>}
      {can.blocked && <p className="text-xs text-muted-foreground">{can.blocked === "disabled" ? t("disabled") : t("depth_reached", { n: data.max_depth })}</p>}
      {order.order_type === "preventive" && !order.parent_id && setup.permissions["maintenance.plan"] === true && data.max_depth > 1
        && <p className="text-xs text-muted-foreground">{t("preventive")}</p>}
      {(can.create || can.attach || can.detach) && <div className="flex flex-wrap gap-2">
        {can.create && <Button size="sm" variant="outline" disabled={busy} data-testid="eam-sub-order-create" onClick={() => setDialog("create")}>{t("create")}</Button>}
        {can.attach && <Button size="sm" variant="outline" disabled={busy} data-testid="eam-order-attach" onClick={() => setDialog("attach")}>{t("attach")}</Button>}
        {can.detach && <Button size="sm" variant="outline" disabled={busy} data-testid="eam-order-detach" onClick={() => setDialog("detach")}>{t("detach")}</Button>}
      </div>}
    </div>
    {dialog === "create" && <SubOrderDialog setup={setup} parent={order} busy={busy} onClose={close}
      onSubmit={async (values) => { if (await run("create_sub_order", { parent_id: order.id, ...values }, t("create_done"))) close(); }} />}
    {dialog === "attach" && <AttachDialog tenantId={tenantId} order={order} busy={busy} onClose={close}
      onSubmit={async (parentId, reason) => {
        if (await run("set_order_parent", { id: order.id, expected_version: order.version, parent_id: parentId, reason }, t("attach_done"))) close();
      }} />}
    {dialog === "detach" && data.parent && <ReasonOnlyDialog title={t("detach_title", { number: order.number, parent: data.parent.number })}
      busy={busy} onClose={close}
      onSubmit={async (reason) => {
        if (await run("set_order_parent", { id: order.id, expected_version: order.version, parent_id: null, reason }, t("detach_done"))) close();
      }} />}
  </Section>;
}

function ReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <div className="space-y-1"><Label htmlFor="eam-tree-reason">{t("reason")} *</Label>
    <Textarea id="eam-tree-reason" value={value} maxLength={1000} aria-describedby="eam-tree-reason-help" onChange={(e) => onChange(e.target.value)} />
    <p id="eam-tree-reason-help" className="text-xs text-muted-foreground">{t("reason_help")}</p></div>;
}

function ReasonOnlyDialog({ title, busy, onClose, onSubmit }: { title: string; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      <ReasonField value={reason} onChange={setReason} />
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.retour")}</GuardedCancel>
        <Button disabled={busy || !reason.trim()} onClick={() => onSubmit(reason.trim())}>{tr("maintenance:transactions.confirmer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

function SubOrderDialog({ setup, parent, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; parent: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [title, setTitle] = useState("");
  const [equipment, setEquipment] = useState(parent.equipment_id);
  const [type, setType] = useState("corrective");
  const [priority, setPriority] = useState<MaintenancePriority>(parent.priority);
  const [start, setStart] = useState(parent.planned_start?.slice(0, 10) ?? "");
  const [end, setEnd] = useState(parent.extra?.planned_end?.slice(0, 10) ?? "");
  const [description, setDescription] = useState("");
  const datesOk = !end || (Boolean(start) && end >= start);
  // L'équipement de l'ordre supérieur reste proposé même s'il n'est plus dans la liste active.
  const options = setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }));
  if (!options.some((o) => o.value === parent.equipment_id)) options.unshift({ value: parent.equipment_id, label: `${parent.equipment_code} — ${parent.equipment_name}` });
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("create_title", { number: parent.number })}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">{t("create_help")}</p>
        <TextField id="eam-sub-title" label={t("field_title")} value={title} onChange={setTitle} required />
        <FieldSelect id="eam-sub-equipment" label={t("field_equipment")} value={equipment} onChange={setEquipment} options={options} />
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldSelect id="eam-sub-type" label={tr("maintenance:audit.direct_order_type")} value={type} onChange={setType}
            options={[{ value: "corrective", label: tr("maintenance:audit.type_corrective") }, { value: "inspection", label: tr("maintenance:audit.type_inspection") }]} />
          <FieldSelect id="eam-sub-priority" label={tr("maintenance:transactions.priorite")} value={priority}
            onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
          <TextField id="eam-sub-start" type="date" label={t("field_start")} value={start} onChange={setStart} />
          <TextField id="eam-sub-end" type="date" label={t("field_end")} value={end} onChange={setEnd} min={start || undefined} />
        </div>
        {!datesOk && <p role="alert" className="text-xs text-destructive">{t("dates_invalid")}</p>}
        <div className="space-y-1"><Label htmlFor="eam-sub-description">{t("field_description")}</Label>
          <Textarea id="eam-sub-description" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} /></div>
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !title.trim() || !datesOk} onClick={() => onSubmit({
          title: title.trim().slice(0, 200), equipment_id: equipment, order_type: type, priority,
          planned_start: start || null, planned_end: start ? end || null : null, description: description.trim() || null,
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

function AttachDialog({ tenantId, order, busy, onClose, onSubmit }: {
  tenantId: string; order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (parentId: string, reason: string) => void;
}) {
  const list = useMaintenanceOrderList(tenantId, { status: "draft,released,in_progress" });
  const candidates = parentCandidates(list.data?.rows ?? [], order.id);
  const [parent, setParent] = useState("");
  const [reason, setReason] = useState("");
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("attach_title", { number: order.number })}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-attach-parent" label={t("attach_parent")} value={parent} onChange={setParent} placeholder="—"
          options={candidates.map((o) => ({ value: o.id, label: `${o.number} — ${o.title} (${o.equipment_code})` }))} />
        {list.data && candidates.length === 0 && <p className="text-xs text-muted-foreground">{t("attach_none")}</p>}
        <ReasonField value={reason} onChange={setReason} />
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !parent || !reason.trim()} onClick={() => onSubmit(parent, reason.trim())}>{tr("maintenance:transactions.confirmer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

/** Paramètre « niveaux d'ordres admis » : 1 désactive les sous-ordres. */
export function OrderDepthSettingsCard({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const stored = String(setup.settings.order_max_depth ?? 3);
  const [depth, setDepth] = useState(stored);
  const valid = depthValid(depth);
  return <Card data-testid="eam-order-depth-settings">
    <CardHeader><CardTitle>{t("settings_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <TextField id="eam-order-depth" label={t("settings_depth")} value={depth} onChange={setDepth} disabled={!canEdit} />
      <p className="text-xs text-muted-foreground">{valid ? t("settings_help") : t("settings_invalid")}</p>
      <Button size="sm" disabled={!canEdit || busy || !valid || depth.trim() === stored}
        onClick={async () => {
          if (await run("save_settings", { order_max_depth: Number(depth.trim()), expected_version: setup.settings.version },
            tr("maintenance:messages.parametres_enregistres"))) zone.saved();
        }}>{t("settings_save")}</Button>
    </CardContent>
  </Card>;
}
