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

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

/**
 * Planification (V253) : carnet d'ordres ouverts, charge par poste de travail et conflits calculés par la base sur la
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
        <div className="w-44"><TextField id="eam-planning-from" label="Du" type="date" value={from} onChange={(v) => v && setFrom(v)} /></div>
        <div className="w-44"><FieldSelect id="eam-planning-weeks" label="Fenêtre" value={weeks} onChange={setWeeks}
          options={["1", "2", "4", "8", "13"].map((w) => ({ value: w, label: `${w} semaine(s)` }))} /></div>
        <p className="text-sm text-muted-foreground">au {formatDate(to)}</p>
      </CardContent>
    </Card>
    {planning.isPending ? <p className="text-sm text-muted-foreground">Chargement…</p>
      : planning.error || !planning.data ? <p role="alert" className="text-sm text-destructive">{planning.error?.message}</p>
      : <>
        <Card>
          <CardHeader><CardTitle>Conflits ({planning.data.conflicts.length})</CardTitle></CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm" data-testid="eam-planning-conflicts">
              {planning.data.conflicts.map((c, i) => <li key={i}><Badge variant="outline" className="mr-2">{CONFLICT_LABEL[c.kind]}</Badge>{conflictText(c)}</li>)}
              {planning.data.conflicts.length === 0 && <li className="text-muted-foreground">Aucun conflit sur la fenêtre.</li>}
            </ul>
          </CardContent>
        </Card>
        <GanttCard from={from} to={to} orders={planning.data.orders} shutdowns={planning.data.shutdowns ?? []} onOpenOrder={onOpenOrder}
          onMove={canPlan ? (o, days) => o.planned_start && setEditing({ order: o, ...shiftDates(o.planned_start, o.planned_end, days) }) : undefined} />
        <ShutdownsCard setup={setup} shutdowns={planning.data.shutdowns ?? []} orders={planning.data.orders} canPlan={canPlan} busy={busy} run={run} />
        <Card>
          <CardHeader><CardTitle>Ordres ouverts</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <Table aria-label="Ordres ouverts">
              <TableHeader><TableRow><TableHead>N°</TableHead><TableHead>Objet</TableHead><TableHead>Équipement</TableHead>
                <TableHead>Statut</TableHead><TableHead>Priorité</TableHead><TableHead>Début</TableHead><TableHead>Fin</TableHead><TableHead>Arrêt</TableHead>
                <TableHead className="text-right">Charge</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {planning.data.orders.map((o) => <TableRow key={o.id}>
                  <TableCell className="font-mono text-xs">{o.number}</TableCell><TableCell>{o.title}</TableCell>
                  <TableCell>{o.equipment_code}</TableCell><TableCell>{ORDER_STATUS_LABEL[o.status]}</TableCell>
                  <TableCell>{PRIORITY_LABEL[o.priority]}</TableCell>
                  <TableCell>{o.planned_start ? formatDate(o.planned_start) : <span className="text-muted-foreground">À planifier</span>}</TableCell>
                  <TableCell>{formatDate(o.planned_end)}</TableCell>
                  <TableCell>{planning.data.shutdowns?.find((x) => x.id === o.shutdown_id)?.code
                    ?? (o.requires_shutdown ? <span className="text-destructive">à rattacher</span> : "—")}</TableCell>
                  <TableCell className="text-right">{formatHours(o.planned_hours)}</TableCell>
                  <TableCell className="space-x-1 whitespace-nowrap text-right">
                    <Button size="sm" variant="outline" disabled={!canPlan} onClick={() => setEditing({ order: o })}>Planifier</Button>
                    <Button size="sm" variant="ghost" onClick={() => onOpenOrder(o.id)}>Ouvrir</Button>
                  </TableCell>
                </TableRow>)}
                {planning.data.orders.length === 0 && <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground">
                  Aucun ordre ouvert sur la fenêtre.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <BaselinesCard tenantId={tenantId} baselines={planning.data.baselines ?? []} from={from} to={to} canPlan={canPlan} busy={busy} run={run}
          permissions={setup.permissions} secondPerson={setup.settings.baseline_second_person ?? true} />
        <Card>
          <CardHeader><CardTitle>Charge des postes de travail (heures prévues / capacité)</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            {planning.data.work_centers.length === 0 ? <p className="text-sm text-muted-foreground">
              Aucun poste de travail actif : créez-les dans Données de base → Postes de travail.</p>
              : <Table aria-label="Charge des postes de travail">
                <TableHeader><TableRow><TableHead>Poste</TableHead><TableHead className="text-right">Capacité</TableHead>
                  <TableHead className="text-right">Charge</TableHead><TableHead className="text-right">Jours surchargés</TableHead></TableRow></TableHeader>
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
      onSubmit={async (d) => { if (await run("schedule_order", { id: editing.order.id, expected_version: editing.order.version, ...d }, "Ordre planifié")) setEditing(null); }} />}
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
  return <FormDialog title={`Planifier ${order.number}`} busy={busy} onClose={onClose}
    canSubmit={Boolean(start) && (!end || end >= start) && (!moved || Boolean(reason))}
    onSubmit={() => onSubmit({ planned_start: start, planned_end: end || null, requires_shutdown: shutdown,
      ...(moved ? { reason_id: reason, comment: comment || null } : {}) })}>
    <TextField id="eam-schedule-start" label="Début" type="date" value={start} onChange={setStart} required />
    <TextField id="eam-schedule-end" label="Fin" type="date" value={end} onChange={setEnd} />
    <div className="flex items-center gap-2"><Switch id="eam-schedule-shutdown" checked={shutdown} onCheckedChange={setShutdown} />
      <Label htmlFor="eam-schedule-shutdown">Exige l'arrêt de l'équipement</Label></div>
    {moved && <>
      <FieldSelect id="eam-schedule-reason" label="Motif de report *" value={reason} onChange={setReason} placeholder="—"
        options={reasons.map((r) => ({ value: r.id, label: r.label }))} />
      {reasons.length === 0 && <p className="text-xs text-muted-foreground">Aucun motif de report : ajoutez-en dans Paramètres → Références.</p>}
      <TextField id="eam-schedule-comment" label="Commentaire" value={comment} onChange={setComment} />
    </>}
  </FormDialog>;
}
