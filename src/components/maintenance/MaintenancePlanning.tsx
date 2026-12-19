import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { ShutdownsCard } from "@/components/maintenance/MaintenanceShutdowns";
import { BaselinesCard } from "@/components/maintenance/MaintenanceBaselines";
import { GanttCard } from "@/components/maintenance/MaintenanceGantt";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  CONFLICT_LABEL, ORDER_STATUS_LABEL, PRIORITY_LABEL, conflictText, shiftDates,
  type MaintenancePlanning as Planning, type MaintenancePlanningOrder, type MaintenanceSetup,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

/**
 * Planification (V268) : carnet d'ordres ouverts, charge par poste de travail et conflits calculés par la base sur la
 * fenêtre choisie. Replanifier une date déjà fixée exige un motif de report (référence « Motif de report »).
 */
export function MaintenancePlanning({ tenantId, setup, onOpenOrder }: {
  tenantId: string; setup: MaintenanceSetup; onOpenOrder: (id: string) => void;
}) {
  const [from, setFrom] = useState(iso(new Date()));
  const [weeks, setWeeks] = useState("4");
  const to = addDays(from, Number(weeks) * 7 - 1);
  const planning = useMaintenanceRead<Planning>(tenantId, "read_planning", { from, to });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<{ order: MaintenancePlanningOrder; start?: string; end?: string | null } | null>(null);
  const canPlan = setup.permissions["maintenance.plan"] === true;

  return <div className="space-y-4">
    <Card>
      <CardContent className="flex flex-wrap items-end gap-3 pt-6">
        <div className="w-44"><TextField id="eam-planning-from" label={tr("maintenance:planning.du")} type="date" value={from} onChange={(v) => v && setFrom(v)} /></div>
        <div className="w-44"><FieldSelect id="eam-planning-weeks" label={tr("maintenance:planning.fenetre")} value={weeks} onChange={setWeeks}
          options={["1", "2", "4", "8", "13"].map((w) => ({ value: w, label: tr("maintenance:tpl.weeks_n", { n: w }) }))} /></div>
        <p className="text-sm text-muted-foreground">au {formatDate(to)}</p>
      </CardContent>
    </Card>
    {planning.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:planning.chargement")}</p>
      : planning.error || !planning.data ? <p role="alert" className="text-sm text-destructive">{planning.error?.message}</p>
      : <>
        <Card>
          <CardHeader><CardTitle>{tr("maintenance:planning.conflits")}{planning.data.conflicts.length})</CardTitle></CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm" data-testid="eam-planning-conflicts">
              {planning.data.conflicts.map((c, i) => <li key={i}><Badge variant="outline" className="mr-2">{CONFLICT_LABEL[c.kind]}</Badge>{conflictText(c)}</li>)}
              {planning.data.conflicts.length === 0 && <li className="text-muted-foreground">{tr("maintenance:planning.aucun_conflit_sur_la_fenetre")}</li>}
            </ul>
          </CardContent>
        </Card>
        <GanttCard from={from} to={to} orders={planning.data.orders} shutdowns={planning.data.shutdowns ?? []} onOpenOrder={onOpenOrder}
          onMove={canPlan ? (o, days) => o.planned_start && setEditing({ order: o, ...shiftDates(o.planned_start, o.planned_end, days) }) : undefined} />
        <ShutdownsCard setup={setup} shutdowns={planning.data.shutdowns ?? []} orders={planning.data.orders} canPlan={canPlan} busy={busy} run={run} />
        <Card>
          <CardHeader><CardTitle>{tr("maintenance:planning.ordres_ouverts")}</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <Table aria-label={tr("maintenance:planning.ordres_ouverts")}>
              <TableHeader><TableRow><TableHead>{tr("maintenance:planning.n")}</TableHead><TableHead>{tr("maintenance:planning.objet")}</TableHead><TableHead>{tr("maintenance:planning.equipement")}</TableHead>
                <TableHead>{tr("maintenance:planning.statut")}</TableHead><TableHead>{tr("maintenance:planning.priorite")}</TableHead><TableHead>{tr("maintenance:planning.debut")}</TableHead><TableHead>{tr("maintenance:planning.fin")}</TableHead><TableHead>{tr("maintenance:planning.arret")}</TableHead>
                <TableHead className="text-right">{tr("maintenance:planning.charge")}</TableHead><TableHead className="text-right">{tr("maintenance:planning.actions")}</TableHead></TableRow></TableHeader>
              <TableBody>
                {planning.data.orders.map((o) => <TableRow key={o.id}>
                  <TableCell className="font-mono text-xs">{o.number}</TableCell><TableCell>{o.title}</TableCell>
                  <TableCell>{o.equipment_code}</TableCell><TableCell>{ORDER_STATUS_LABEL[o.status]}</TableCell>
                  <TableCell>{PRIORITY_LABEL[o.priority]}</TableCell>
                  <TableCell>{o.planned_start ? formatDate(o.planned_start) : <span className="text-muted-foreground">{tr("maintenance:planning.a_planifier")}</span>}</TableCell>
                  <TableCell>{formatDate(o.planned_end)}</TableCell>
                  <TableCell>{planning.data.shutdowns?.find((x) => x.id === o.shutdown_id)?.code
                    ?? (o.requires_shutdown ? <span className="text-destructive">{tr("maintenance:planning.a_rattacher")}</span> : "—")}</TableCell>
                  <TableCell className="text-right">{formatHours(o.planned_hours)}</TableCell>
                  <TableCell className="space-x-1 whitespace-nowrap text-right">
                    <Button size="sm" variant="outline" disabled={!canPlan} onClick={() => setEditing({ order: o })}>{tr("maintenance:planning.planifier")}</Button>
                    <Button size="sm" variant="ghost" onClick={() => onOpenOrder(o.id)}>{tr("maintenance:planning.ouvrir")}</Button>
                  </TableCell>
                </TableRow>)}
                {planning.data.orders.length === 0 && <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground">
                  {tr("maintenance:planning.aucun_ordre_ouvert_sur_la_fenetre")}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <BaselinesCard tenantId={tenantId} baselines={planning.data.baselines ?? []} from={from} to={to} canPlan={canPlan} busy={busy} run={run}
          permissions={setup.permissions} secondPerson={setup.settings.baseline_second_person ?? true} />
        <Card>
          <CardHeader><CardTitle>{tr("maintenance:planning.charge_des_postes_de_travail_heures_prevues")}</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            {planning.data.work_centers.length === 0 ? <p className="text-sm text-muted-foreground">
              {tr("maintenance:planning.aucun_poste_de_travail_actif_creez_les_dans")}</p>
              : <Table aria-label={tr("maintenance:planning.charge_des_postes_de_travail")}>
                <TableHeader><TableRow><TableHead>{tr("maintenance:planning.poste")}</TableHead><TableHead className="text-right">{tr("maintenance:planning.capacite")}</TableHead>
                  <TableHead className="text-right">{tr("maintenance:planning.charge")}</TableHead><TableHead className="text-right">{tr("maintenance:planning.jours_surcharges")}</TableHead></TableRow></TableHeader>
                <TableBody>
                  {planning.data.work_centers.map((c) => {
                    const capacity = c.days.reduce((s, d) => s + Number(d.capacity), 0);
                    const load = c.days.reduce((s, d) => s + Number(d.load), 0);
                    const over = c.days.filter((d) => Number(d.load) > Number(d.capacity)).length;
                    return <TableRow key={c.work_center_id}>
                      <TableCell>{c.code} — {c.name}</TableCell>
                      <TableCell className="text-right">{formatHours(capacity)}</TableCell>
                      <TableCell className="text-right">{formatHours(load)}</TableCell>
                      <TableCell className={`text-right ${over > 0 ? "font-semibold text-destructive" : ""}`}>{over}</TableCell>
                    </TableRow>;
                  })}
                </TableBody>
              </Table>}
          </CardContent>
        </Card>
      </>}
    {editing && <ScheduleDialog setup={setup} order={editing.order} start={editing.start} end={editing.end} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("schedule_order", { id: editing.order.id, expected_version: editing.order.version, ...d }, tr("maintenance:messages.ordre_planifie"))) setEditing(null); }} />}
  </div>;
}

function ScheduleDialog({ setup, order, start: proposedStart, end: proposedEnd, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; order: MaintenancePlanningOrder; busy: boolean; onClose: () => void;
  /** Dates proposées par un glissement dans le Gantt ; sinon les dates actuelles. */
  start?: string; end?: string | null;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [start, setStart] = useState(proposedStart ?? order.planned_start ?? "");
  const [end, setEnd] = useState((proposedStart ? proposedEnd : order.planned_end) ?? "");
  const [shutdown, setShutdown] = useState(order.requires_shutdown);
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const reasons = setup.references.filter((r) => r.kind === "postponement_reason" && r.active);
  const moved = Boolean(order.planned_start) && start !== order.planned_start;
  return <FormDialog title={tr("maintenance:tpl.schedule_order", { number: order.number })} busy={busy} onClose={onClose}
    canSubmit={Boolean(start) && (!end || end >= start) && (!moved || Boolean(reason))}
    onSubmit={() => onSubmit({ planned_start: start, planned_end: end || null, requires_shutdown: shutdown,
      ...(moved ? { reason_id: reason, comment: comment || null } : {}) })}>
    <TextField id="eam-schedule-start" label={tr("maintenance:planning.debut")} type="date" value={start} onChange={setStart} required />
    <TextField id="eam-schedule-end" label={tr("maintenance:planning.fin")} type="date" value={end} onChange={setEnd} />
    <div className="flex items-center gap-2"><Switch id="eam-schedule-shutdown" checked={shutdown} onCheckedChange={setShutdown} />
      <Label htmlFor="eam-schedule-shutdown">{tr("maintenance:planning.exige_l_arret_de_l_equipement")}</Label></div>
    {moved && <>
      <FieldSelect id="eam-schedule-reason" label={tr("maintenance:planning.motif_de_report")} value={reason} onChange={setReason} placeholder="—"
        options={reasons.map((r) => ({ value: r.id, label: r.label }))} />
      {reasons.length === 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:planning.aucun_motif_de_report_ajoutez_en_dans")}</p>}
      <TextField id="eam-schedule-comment" label={tr("maintenance:planning.commentaire")} value={comment} onChange={setComment} />
    </>}
  </FormDialog>;
}
