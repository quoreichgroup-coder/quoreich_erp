import { useState } from "react";
import { WarrantyNotice } from "@/components/maintenance/MaintenanceWarranties";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FieldSelect, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { confirmOperationChoice } from "@/lib/maintenance-audit";
import {
  CONDITION_LABEL, operationIsFinal, parsePositive, returnable, reversibleConfirmations, type EquipmentCondition, type MaintenanceEngineering, type MaintenanceOrder,
  type MaintenancePriority, type MaintenanceSetup, type MaintenanceNotification, toLocalInput,
} from "@/lib/maintenance";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
import { crewOf } from "@/lib/maintenance-job-card";
import { PRIORITIES } from "@/components/maintenance/common/lists";
import { useAuth } from "@/contexts/AuthContext";
import { WorkSpanFields } from "@/components/maintenance/orders/WorkSpan";
import { EMPTY_SPAN, liveCloseFindings, releaseVerdict, spanHours, spanPayload, type ReleaseChecksData, type WorkSpan } from "@/lib/maintenance-release";
import { useTechnicians } from "@/components/maintenance/MaintenanceTechnicians";
import { personLabel } from "@/lib/maintenance-technicians";

/** Poste de travail et consignes d'une opération : saisis à la préparation, lus par l'exécutant sur l'ordre. */
function OperationDetails({ tenantId, id, n, center, instructions, onCenter, onInstructions }: {
  tenantId: string; id: string; n: number; center: string; instructions: string; onCenter: (v: string) => void; onInstructions: (v: string) => void;
}) {
  const engineering = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering");
  // Un poste désactivé depuis reste montré sur l'opération qui le porte déjà.
  const centers = (engineering.data?.work_centers ?? []).filter((c) => c.active || c.id === center);
  return <div className="grid gap-2 sm:grid-cols-2">
    <FieldSelect id={`${id}-center`} label={tr("maintenance:tpl.operation_center_n", { n })} value={center} onChange={onCenter} placeholder="—"
      options={centers.map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))} />
    <div className="space-y-1"><Label htmlFor={`${id}-instructions`}>{tr("maintenance:tpl.operation_instructions_n", { n })}</Label>
      <Textarea id={`${id}-instructions`} rows={2} value={instructions} maxLength={4000} onChange={(e) => onInstructions(e.target.value)} /></div>
  </div>;
}

/** Ordre libéré : l'objet, la description et la priorité se corrigent encore ; la préparation, elle, est figée. */
export function OrderHeaderDialog({ order, busy, onClose, onSubmit }: {
  order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [title, setTitle] = useState(order.title);
  const [description, setDescription] = useState(order.description ?? "");
  const [priority, setPriority] = useState<MaintenancePriority>(order.priority);
  const changed = title.trim() !== order.title || description.trim() !== (order.description ?? "") || priority !== order.priority;
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:order_header.dialog_title", { number: order.number })}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{tr("maintenance:order_header.hint")}</p>
        <div className="space-y-1"><Label htmlFor="eam-order-header-title">{tr("maintenance:transactions.objet")}</Label>
          <Input id="eam-order-header-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-order-header-description">{tr("maintenance:notice_types.field_description")}</Label>
          <Textarea id="eam-order-header-description" value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></div>
        <FieldSelect id="eam-order-header-priority" label={tr("maintenance:transactions.priorite")} value={priority}
          onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !title.trim() || !changed}
          onClick={() => onSubmit({ title: title.trim(), description: description.trim() || null, priority })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

export function PrepareDialog({ tenantId, setup, order, busy, onClose, onSubmit }: {
  tenantId: string; setup: MaintenanceSetup; order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [title, setTitle] = useState(order.title);
  const [priority, setPriority] = useState<MaintenancePriority>(order.priority);
  const [description, setDescription] = useState(order.description ?? "");
  const [equipment, setEquipment] = useState(order.equipment_id);
  const [type, setType] = useState<string>(order.order_type ?? "corrective");
  // L'équipement vient de l'avis ou du plan : il ne se choisit ici que pour un ordre créé directement.
  const fromPlan = type === "preventive";
  const freeEquipment = !fromPlan && !order.notification_number && setup.equipment.some((e) => e.id === order.equipment_id);
  const [plannedStart, setPlannedStart] = useState(order.planned_start ?? "");
  const [plannedEnd, setPlannedEnd] = useState(order.extra?.planned_end ?? "");
  // WM-2 : jour et personne de chaque opération. La liste des personnes ne se lit qu'avec le droit de planifier.
  const people = useTechnicians(tenantId, setup.permissions["maintenance.plan"] === true);
  const me = useAuth().user?.id;
  const endBeforeStart = Boolean(plannedStart && plannedEnd && plannedEnd < plannedStart);
  // L'identifiant et les champs venus d'une gamme repartent tels quels : sans id, la base recrée l'opération et perd ses
  // contrôles, ses instructions et son poste de travail.
  const [operations, setOperations] = useState<{ id?: string; description: string; hours: string; crew: string; instructions?: string | null;
    work_center_id?: string | null; checks: number; day: string; person: string }[]>(order.operations.map((op) => ({ id: op.id, description: op.description,
    day: op.scheduled_on ?? "", person: op.assigned_to ?? "",
    hours: String(op.planned_hours), crew: op.crew_size ? String(op.crew_size) : "", instructions: op.instructions ?? null,
    work_center_id: op.work_center_id ?? null, checks: op.checks?.length ?? 0 })));
  const [materials, setMaterials] = useState(order.materials.map((m) => ({ item: m.item_id, warehouse: m.warehouse_id, quantity: String(m.planned_quantity) })));
  const opsValid = operations.every((op) => op.description.trim() && (op.hours.trim() === "" || parsePositive(op.hours) !== null || op.hours.trim() === "0")
    && crewOf(op.crew) !== undefined);
  const matsValid = materials.every((m) => m.item && m.warehouse && parsePositive(m.quantity) !== null);
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent className="max-w-2xl">
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.preparer_l_ordre")} {order.number}</DialogTitle></DialogHeader>
      <div className="max-h-[70vh] space-y-3 overflow-y-auto">
        <div className="space-y-1"><Label htmlFor="eam-order-title">{tr("maintenance:transactions.objet")}</Label>
          <Input id="eam-order-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-order-description">{tr("maintenance:notice_types.field_description")}</Label>
          <Textarea id="eam-order-description" rows={2} value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></div>
        {!fromPlan && <div className="grid gap-3 sm:grid-cols-2">
          {freeEquipment && <FieldSelect id="eam-order-equipment" label={tr("maintenance:notice_types.field_equipment")} value={equipment} onChange={setEquipment}
            options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />}
          <FieldSelect id="eam-order-type" label={tr("maintenance:order_header.type")} value={type} onChange={setType}
            options={["corrective", "inspection"].map((x) => ({ value: x, label: tr(`maintenance:notice_types.order_${x}`) }))} />
        </div>}
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldSelect id="eam-order-priority" label={tr("maintenance:transactions.priorite")} value={priority} onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
          <div className="space-y-1"><Label htmlFor="eam-order-start">{tr("maintenance:transactions.debut_prevu")}</Label>
            <Input id="eam-order-start" type="date" value={plannedStart} onChange={(e) => setPlannedStart(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-order-end">{tr("maintenance:release.planned_end")}</Label>
            <Input id="eam-order-end" type="date" value={plannedEnd} min={plannedStart || undefined} aria-invalid={endBeforeStart}
              onChange={(e) => setPlannedEnd(e.target.value)} /></div>
        </div>
        <h3 className="text-sm font-semibold">{tr("maintenance:transactions.operations")}</h3>
        {operations.map((op, i) => <div key={i} className="space-y-2 border-b pb-3"><div className="grid gap-2 sm:grid-cols-[1fr_7rem_6rem_auto]">
          <Input aria-label={tr("maintenance:tpl.operation_n", { n: i + 1 })} value={op.description} maxLength={500}
            onChange={(e) => setOperations(operations.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
          <Input aria-label={tr("maintenance:tpl.planned_hours_n", { n: i + 1 })} inputMode="decimal" value={op.hours}
            onChange={(e) => setOperations(operations.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)))} />
          <Input aria-label={`${tr("maintenance:job_card.crew_size")} ${i + 1}`} title={tr("maintenance:job_card.crew_size_hint")}
            placeholder={tr("maintenance:job_card.crew_size")} inputMode="numeric" value={op.crew} aria-invalid={crewOf(op.crew) === undefined}
            onChange={(e) => setOperations(operations.map((x, j) => (j === i ? { ...x, crew: e.target.value } : x)))} />
          <Button variant="ghost" size="sm" onClick={() => setOperations(operations.filter((_, j) => j !== i))}>{tr("maintenance:transactions.retirer")}</Button>
        </div>
          <OperationDetails tenantId={tenantId} id={`eam-op-${i}`} n={i + 1} center={op.work_center_id ?? ""} instructions={op.instructions ?? ""}
            onCenter={(v) => setOperations(operations.map((x, j) => (j === i ? { ...x, work_center_id: v || null } : x)))}
            onInstructions={(v) => setOperations(operations.map((x, j) => (j === i ? { ...x, instructions: v } : x)))} />
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor={`eam-op-${i}-day`}>{tr("maintenance:release.day_n", { n: i + 1 })}</Label>
              <Input id={`eam-op-${i}-day`} type="date" value={op.day} min={plannedStart || undefined} max={plannedEnd || undefined}
                onChange={(e) => setOperations(operations.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)))} /></div>
            <FieldSelect id={`eam-op-${i}-person`} label={tr("maintenance:release.person_n", { n: i + 1 })} value={op.person}
              placeholder={tr("maintenance:release.nobody")}
              onChange={(v) => setOperations(operations.map((x, j) => (j === i ? { ...x, person: v } : x)))}
              options={(people.data?.technicians ?? []).map((t) => ({ value: t.id,
                label: t.id === me ? `${personLabel(t.name)} (${tr("maintenance:technicians.worker_me")})` : personLabel(t.name) }))} />
          </div>
        </div>)}
        <Button variant="outline" size="sm" onClick={() => setOperations([...operations, { description: "", hours: "", crew: "", checks: 0, day: "", person: "" }])}>{tr("maintenance:transactions.ajouter_une_operation")}</Button>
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
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !title.trim() || !opsValid || !matsValid || endBeforeStart} onClick={() => onSubmit({
          title, description: description.trim() || null, priority,
          ...(freeEquipment && equipment !== order.equipment_id ? { equipment_id: equipment } : {}),
          ...(!fromPlan && order.order_type && type !== order.order_type ? { order_type: type } : {}),
          planned_start: plannedStart || null, planned_end: plannedEnd || null,
          operations: operations.map((op) => ({ ...(op.id ? { id: op.id } : {}), description: op.description,
            planned_hours: parsePositive(op.hours) ?? 0, crew_size: crewOf(op.crew) ?? null, instructions: op.instructions?.trim() || null,
            work_center_id: op.work_center_id ?? null, scheduled_on: op.day || null,
            // Sans la liste des personnes, l'affectation en place n'est pas touchée.
            ...(people.data ? { assigned_to: op.person || null } : {}) })),
          materials: materials.map((m) => ({ item_id: m.item, warehouse_id: m.warehouse, planned_quantity: parsePositive(m.quantity) })),
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

export function PartsDialog({ order, mode, busy, onClose, onSubmit }: {
  order: MaintenanceOrder; mode: "issue" | "return"; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const lines = Object.entries(quantities).filter(([, q]) => q.trim() !== "").map(([material_id, q]) => ({ material_id, quantity: parsePositive(q) }));
  const valid = lines.length > 0 && lines.every((l) => l.quantity !== null);
  const rows = mode === "issue" ? order.materials : order.materials.filter((m) => returnable(m) > 0);
  return <GuardedDialog busy={busy} onClose={onClose}>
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
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !valid} onClick={() => onSubmit({ lines })}>{mode === "issue" ? tr("maintenance:transactions.sortir") : tr("maintenance:transactions.retourner")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

export function ConfirmDialog({ order, busy, onClose, onSubmit, me, people, assigneeOnly = false }: {
  order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
  /** Lot E2 : utilisateur connecté, techniciens de la société, réglage « seul l'affecté saisit son temps ». */
  me?: string; people?: { id: string; name: string }[]; assigneeOnly?: boolean;
}) {
  const choice = confirmOperationChoice(order);
  const [operation, setOperation] = useState(choice.initial);
  const assignee = (id: string) => order.operations.find((op) => op.id === id)?.assigned_to ?? null;
  // Réglage actif : sur une opération affectée, le temps va à l'affecté.
  const locked = assigneeOnly && operation !== "" && assignee(operation) !== null;
  const [chosen, setChosen] = useState(me ?? "");
  const worker = locked ? assignee(operation)! : chosen;
  const [hours, setHours] = useState("");
  const [technician, setTechnician] = useState("");
  const [workDate, setWorkDate] = useState("");
  const [final, setFinal] = useState(false);
  const [notes, setNotes] = useState("");
  const [span, setSpan] = useState<WorkSpan>(EMPTY_SPAN);
  // Opération déjà terminée : un temps oublié reste saisissable, une deuxième confirmation finale non.
  const done = operation !== "" && operationIsFinal(operation, order.confirmations);
  const isFinal = final && !done;
  // Terminer sans temps supplémentaire : zéro heure, avec la raison en note.
  const noHours = isFinal && ["", "0"].includes(hours.trim());
  // V468 : début et fin saisis sans durée, la durée s'en déduit (la base fait le même calcul).
  const fromSpan = hours.trim() === "" ? spanHours(span.start, span.end) : null;
  const extra = spanPayload(span, isFinal);
  const parsed = fromSpan !== null ? fromSpan : noHours ? 0 : parsePositive(hours);
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.saisir_du_temps_reel")}</DialogTitle></DialogHeader>
      <div className="max-h-[70vh] space-y-3 overflow-y-auto">
        <FieldSelect id="eam-confirm-op" label={tr("maintenance:transactions.operation")} value={operation} onChange={setOperation}
          placeholder={choice.required ? tr("maintenance:audit.choose_operation") : tr("maintenance:transactions.ordre_entier")}
          options={order.operations.map((op) => ({ value: op.id, label: `${op.seq}. ${op.description}${operationIsFinal(op.id, order.confirmations) ? ` (${tr("maintenance:ui.operation_done")})` : ""}` }))} />
        {choice.required && !operation && <p className="text-xs text-muted-foreground">{tr("maintenance:audit.operation_required")}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="eam-confirm-hours">{tr("maintenance:transactions.duree_reelle_heures")}</Label>
            <Input id="eam-confirm-hours" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-confirm-date">{tr("maintenance:transactions.date_des_travaux")}</Label>
            <Input id="eam-confirm-date" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} /></div>
        </div>
        <WorkSpanFields id="eam-confirm-span" span={span} onChange={setSpan} final={isFinal} />
        {people && people.length > 0 && <FieldSelect id="eam-confirm-worker" label={tr("maintenance:technicians.worker")} value={worker} onChange={setChosen}
          disabled={locked} options={people.map((p) => ({ value: p.id, label: p.id === me ? `${personLabel(p.name)} (${tr("maintenance:technicians.worker_me")})` : personLabel(p.name) }))} />}
        {locked && <p className="text-xs text-muted-foreground">{tr("maintenance:technicians.worker_assignee_only")}</p>}
        <div className="space-y-1"><Label htmlFor="eam-confirm-tech">{people && people.length > 0 ? tr("maintenance:technicians.display_name") : tr("maintenance:transactions.technicien")}</Label>
          <Input id="eam-confirm-tech" value={technician} maxLength={200} placeholder={tr("maintenance:transactions.vous_par_defaut")} onChange={(e) => setTechnician(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-confirm-notes">{tr("maintenance:transactions.notes")}</Label>
          <Textarea id="eam-confirm-notes" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="flex items-center gap-2"><Switch id="eam-confirm-final" checked={isFinal} disabled={done} onCheckedChange={setFinal} />
          <Label htmlFor="eam-confirm-final">{tr("maintenance:transactions.travaux_termines_confirmation_finale")}</Label></div>
        {done && <p className="text-xs text-muted-foreground">{tr("maintenance:ui.operation_already_done")}</p>}
        {noHours && <p className="text-xs text-muted-foreground">{tr("maintenance:ui.final_without_hours")}</p>}
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || extra === null || parsed === null || parsed > 24 || (noHours && fromSpan === null && !notes.trim()) || (choice.required && !operation)} onClick={() => onSubmit({
          operation_id: operation || null, ...(fromSpan !== null ? {} : { hours: parsed }), ...extra, technician_name: technician || null, work_date: workDate || null,
          ...(worker && worker !== me ? { technician_id: worker } : {}),
          final: isFinal, notes: notes || null,
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

export function ReverseDialog({ order, busy, onClose, onSubmit }: {
  order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const options = reversibleConfirmations(order.confirmations);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.contre_passer_un_temps_saisi")}</DialogTitle></DialogHeader>
      <FieldSelect id="eam-reverse-confirmation" label={tr("maintenance:transactions.temps_a_contre_passer")} value={confirmation} onChange={setConfirmation} placeholder={tr("maintenance:transactions.choisir")}
        options={options.map((c) => ({ value: c.id, label: `${formatDate(c.work_date)} · ${c.technician_name} · ${formatHours(c.hours)}` }))} />
      <div className="space-y-1"><Label htmlFor="eam-reverse-reason">{tr("maintenance:transactions.motif")}</Label>
        <Textarea id="eam-reverse-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !confirmation || !reason.trim()} onClick={() => onSubmit({ confirmation_id: confirmation, reason })}>{tr("maintenance:transactions.contre_passer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

export function CloseDialog({ tenantId, order, setup, busy, onClose, onSubmit }: {
  tenantId: string; order: { id?: string; notification_number?: string | null }; setup: MaintenanceSetup; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  // V466 : si l'avis de l'ordre signale une panne encore ouverte, la remise en service se donne ici et l'avis se clôt avec l'ordre.
  const lookup = useMaintenanceRead<{ notifications: MaintenanceNotification[] }>(tenantId, "read_notifications",
    { search: order.notification_number ?? "" }, Boolean(order.notification_number));
  const notice = lookup.data?.notifications.find((n) => n.number === order.notification_number);
  const openBreakdown = notice?.breakdown === true && !notice.breakdown_end;
  const [backInService, setBackInService] = useState(() => toLocalInput(new Date().toISOString()));
  const backOk = !openBreakdown || backInService === "" || (new Date(backInService).getTime() <= Date.now() + 5 * 60_000
    && (!notice?.breakdown_start || new Date(backInService).getTime() >= new Date(notice.breakdown_start).getTime()));
  const [notes, setNotes] = useState("");
  const [condition, setCondition] = useState<EquipmentCondition | "">("");
  const [cause, setCause] = useState("");
  const causes = setup.references.filter((r) => r.kind === "cause" && r.active);
  // V468 : dommage d'une panne, et contrôles de clôture choisis par la société (pièces, achats, dommage et cause).
  const [damage, setDamage] = useState("");
  const damages = setup.references.filter((r) => r.kind === "damage" && r.active);
  const checks = useMaintenanceRead<ReleaseChecksData>(tenantId, "read_release_checks", { id: order.id ?? "" }, Boolean(order.id));
  const { blocked, warnings } = releaseVerdict(liveCloseFindings(checks.data?.close_findings ?? [],
    { cause: cause !== "" || Boolean(notice?.cause_id), damage: damage !== "" || Boolean(notice?.damage_id) }));
  return <GuardedDialog busy={busy} onClose={onClose}>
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
        {notice?.breakdown === true && damages.length > 0 && <FieldSelect id="eam-close-damage" label={tr("maintenance:work.damage")} value={damage}
          onChange={setDamage} placeholder="—" options={damages.map((c) => ({ value: c.id, label: c.label }))} />}
        {blocked.length > 0 && <ul role="alert" className="space-y-1 rounded-md border border-destructive/40 p-3 text-sm" data-testid="eam-close-blocked">
          {blocked.map((f) => <li key={f.check}><span className="font-semibold">{tr("maintenance:work.close_blocked")} : </span>{f.message}</li>)}</ul>}
        {warnings.length > 0 && <ul className="space-y-1 rounded-md border border-border p-3 text-sm" data-testid="eam-close-warnings">
          {warnings.map((f) => <li key={f.check}><span className="font-semibold">{tr("maintenance:release.mode_warn")} : </span>{f.message}</li>)}</ul>}
        {openBreakdown && <div className="space-y-1"><Label htmlFor="eam-close-back-in-service">{tr("maintenance:notice_types.breakdown_end")}</Label>
          <Input id="eam-close-back-in-service" type="datetime-local" value={backInService} aria-describedby="eam-close-back-hint"
            onChange={(e) => setBackInService(e.target.value)} />
          <p id="eam-close-back-hint" className="text-xs text-muted-foreground">{tr("maintenance:notice_types.breakdown_end_hint", { number: notice?.number ?? "" })}</p></div>}
        <p className="text-xs text-muted-foreground">{tr("maintenance:transactions.la_cloture_technique_ne_modifie_ni_la_garde_de")}</p>
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !notes.trim() || !condition || !backOk || blocked.length > 0} onClick={() => onSubmit({
          closing_notes: notes, equipment_condition: condition, ...(cause ? { cause_id: cause } : {}), ...(damage ? { damage_id: damage } : {}),
          ...(openBreakdown && backInService ? { breakdown_end: new Date(backInService).toISOString() } : {}),
        })}>{tr("maintenance:transactions.cloturer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

export function ReasonDialog({ title, busy, onClose, onSubmit, maxLength = 1000, help }: {
  title: string; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void; maxLength?: number; help?: string;
}) {
  const [reason, setReason] = useState("");
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      <div className="space-y-1"><Label htmlFor="eam-reason">{tr("maintenance:transactions.motif")}</Label>
        <Textarea id="eam-reason" value={reason} maxLength={maxLength} aria-describedby={help ? "eam-reason-help" : undefined}
          onChange={(e) => setReason(e.target.value)} />
        {help && <p id="eam-reason-help" className="text-xs text-muted-foreground">{help}</p>}</div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.retour")}</GuardedCancel>
        <Button disabled={busy || !reason.trim()} onClick={() => onSubmit(reason)}>{tr("maintenance:transactions.confirmer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

/** Audit M-01 : ordre correctif ou d'inspection créé directement sur un équipement, sans avis. */
export function DirectOrderDialog({ tenantId, setup, busy, onClose, onSubmit }: {
  tenantId: string; setup: MaintenanceSetup; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [equipment, setEquipment] = useState("");
  const [title, setTitle] = useState("");
  const [type, setType] = useState("corrective");
  const [priority, setPriority] = useState<MaintenancePriority>("medium");
  const [description, setDescription] = useState("");
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:audit.direct_order_title")}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-direct-equipment" label={tr("maintenance:audit.direct_order_equipment")} value={equipment} onChange={setEquipment}
          placeholder="—"
          options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
        <WarrantyNotice tenantId={tenantId} equipmentId={equipment} />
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
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !equipment || !title.trim()} onClick={() => onSubmit({
          equipment_id: equipment, title: title.trim(), order_type: type, priority, description: description.trim() || null,
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

/**
 * Audit M-01 : opération ou pièce découverte en cours d'intervention, ajoutée à un ordre libéré avec son motif.
 * Le prévu d'origine reste la référence : l'ajout apparaît en écart, et la pièce ajoutée entre dans la réservation.
 */
export function AddLinesDialog({ tenantId, setup, busy, onClose, onSubmit }: {
  tenantId: string; setup: MaintenanceSetup; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [reason, setReason] = useState("");
  const [operation, setOperation] = useState("");
  const [hours, setHours] = useState("");
  const [center, setCenter] = useState("");
  const [instructions, setInstructions] = useState("");
  const [item, setItem] = useState("");
  const [warehouse, setWarehouse] = useState(setup.warehouses[0]?.id ?? "");
  const [quantity, setQuantity] = useState("");
  const parsedHours = hours.trim() ? parsePositive(hours) : 0;
  const parsedQty = quantity.trim() ? parsePositive(quantity) : null;
  const hasOperation = operation.trim() !== "";
  const hasPart = item !== "";
  const valid = reason.trim() !== "" && (hasOperation || hasPart) && parsedHours !== null
    && (!hasPart || (parsedQty !== null && warehouse !== ""));
  return <GuardedDialog busy={busy} onClose={onClose}>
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
        {hasOperation && <OperationDetails tenantId={tenantId} id="eam-add" n={1} center={center} instructions={instructions} onCenter={setCenter} onInstructions={setInstructions} />}
        <div className="grid gap-3 sm:grid-cols-3">
          <FieldSelect id="eam-add-item" label={tr("maintenance:audit.part_item")} value={item} onChange={setItem} placeholder="—"
            options={setup.items.map((i) => ({ value: i.id, label: `${i.code} — ${i.name}` }))} />
          <FieldSelect id="eam-add-warehouse" label={tr("maintenance:audit.part_warehouse")} value={warehouse} onChange={setWarehouse}
            options={setup.warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          <div className="space-y-1"><Label htmlFor="eam-add-quantity">{tr("maintenance:audit.part_quantity")}</Label>
            <Input id="eam-add-quantity" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></div>
        </div>
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !valid} onClick={() => onSubmit({
          reason: reason.trim(),
          operations: hasOperation ? [{ description: operation.trim(), planned_hours: parsedHours ?? 0,
            work_center_id: center || null, instructions: instructions.trim() || null }] : [],
          materials: hasPart ? [{ item_id: item, warehouse_id: warehouse, planned_quantity: parsedQty }] : [],
        })}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
