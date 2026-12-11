import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatDate, formatMoment } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { parseAmount } from "@/lib/maintenance";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  ALERT_STATUS_LABEL, CYCLE_UNIT_LABEL, PRIORITY_LABEL,
  type CycleUnit, type MaintenanceAlert, type MaintenanceMeasurement, type MaintenanceDue, type MaintenancePlan, type MaintenancePoint,
  type MaintenancePreventive as Preventive, type MaintenanceSetup, type MaintenanceStrategy, compatibleStrategies,
} from "@/lib/maintenance";
import { StrategiesCard } from "@/components/maintenance/MaintenanceStrategies";
import { formatNumber } from "@/lib/locale-format";

const PLAN_STATUS_LABEL: Record<string, string> = { active: "Actif", inactive: "Inactif", draft: "Brouillon" };
const CALL_STATUS_LABEL: Record<string, string> = { called: "Appelé", completed: "Réalisé", skipped: "Sauté" };

/**
 * Préventif et conditionnel (V252) : points de mesure et relevés, plans calendaires ou par compteur, lancement de la
 * planification (appels → ordres préventifs), alertes de seuil à qualifier, échéancier simulé.
 */
export function MaintenancePreventive({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const data = useMaintenanceRead<Preventive>(tenantId, "read_preventive");
  const simulation = useMaintenanceRead<{ dues: MaintenanceDue[] }>(tenantId, "read_simulation", { days: 90 });
  const { run, busy } = useMaintenanceRun(tenantId);
  const can = (code: string) => setup.permissions[`maintenance.${code}`] === true;
  const [dialog, setDialog] = useState<null | "point" | "plan" | { reading: MaintenancePoint } | { alert: MaintenanceAlert }>(null);
  const [readings, setReadings] = useState<MaintenancePoint | null>(null);
  const close = () => setDialog(null);

  if (data.isPending) return <p className="text-sm text-muted-foreground">Chargement…</p>;
  if (data.error || !data.data) return <p role="alert" className="text-sm text-destructive">{data.error?.message}</p>;
  const { plans, points, alerts } = data.data;
  const openAlerts = alerts.filter((a) => a.status === "open" || a.status === "acknowledged");

  return <div className="space-y-4">
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>Plans de maintenance</CardTitle>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!can("preventive") || busy} onClick={async () => {
            const reply = await run("run_scheduling", {});
            if (reply) {
              const calls = (reply.calls as unknown[] | undefined)?.length ?? 0;
              toast.success(calls > 0 ? `${calls} ordre(s) préventif(s) créé(s)` : "Aucune échéance à appeler");
            }
          }}>Lancer la planification</Button>
          <Button disabled={!can("preventive") || setup.equipment.length === 0} onClick={() => setDialog("plan")}>Nouveau plan</Button>
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table aria-label="Plans de maintenance">
          <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Plan</TableHead><TableHead>Équipement</TableHead>
            <TableHead>Cycle</TableHead><TableHead>Statut</TableHead><TableHead>Derniers appels</TableHead></TableRow></TableHeader>
          <TableBody>
            {plans.map((p) => <PlanRow key={p.id} plan={p} />)}
            {plans.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
              Aucun plan : créez-en un pour générer des ordres préventifs.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <StrategiesCard strategies={data.data.strategies ?? []} canEdit={can("preventive")} busy={busy}
      onSave={(d) => run("save_strategy", d, "Stratégie enregistrée")} />

    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>Points de mesure et compteurs</CardTitle>
        <Button variant="outline" disabled={!can("master_data") || setup.equipment.length === 0} onClick={() => setDialog("point")}>
          Nouveau point</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table aria-label="Points de mesure et compteurs">
          <TableHeader><TableRow><TableHead>Équipement</TableHead><TableHead>Point</TableHead><TableHead>Type</TableHead>
            <TableHead>Seuils</TableHead><TableHead>Dernier relevé</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {points.map((p) => <TableRow key={p.id}>
              <TableCell>{p.equipment_code}</TableCell>
              <TableCell>{p.code} — {p.label}</TableCell>
              <TableCell>{p.kind === "counter" ? "Compteur" : "Mesure"} ({p.unit})</TableCell>
              <TableCell>{limits(p)}</TableCell>
              <TableCell>{p.last ? `${formatNumber(Number(p.kind === "counter" ? p.last.total_value ?? p.last.value : p.last.value))} ${p.unit} · ${formatMoment(p.last.reading_at)}` : "—"}</TableCell>
              <TableCell className="space-x-1 whitespace-nowrap text-right"><Button size="sm" variant="outline" disabled={!can("measure") || !p.active}
                onClick={() => setDialog({ reading: p })}>Saisir un relevé</Button>
                <Button size="sm" variant="ghost" onClick={() => setReadings(p)}>Relevés</Button></TableCell>
            </TableRow>)}
            {points.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Aucun point de mesure.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <Card>
      <CardHeader><CardTitle>Alertes de seuil ({openAlerts.length} à traiter)</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <Table aria-label="Alertes de seuil">
          <TableHeader><TableRow><TableHead>Relevé</TableHead><TableHead>Équipement</TableHead><TableHead>Point</TableHead>
            <TableHead>Valeur</TableHead><TableHead>Statut</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {alerts.map((a) => <TableRow key={a.id}>
              <TableCell>{formatMoment(a.reading_at)}</TableCell><TableCell>{a.equipment_code}</TableCell>
              <TableCell>{a.point_code} — {a.point_label}</TableCell>
              <TableCell>{formatNumber(Number(a.value))} {a.unit} ({a.direction === "above" ? "au-dessus de" : "en dessous de"} {formatNumber(Number(a.limit_value))})</TableCell>
              <TableCell><Badge variant="outline">{ALERT_STATUS_LABEL[a.status]}</Badge></TableCell>
              <TableCell className="text-right">{(a.status === "open" || a.status === "acknowledged") &&
                <Button size="sm" variant="outline" disabled={!can("notify") && !can("plan")} onClick={() => setDialog({ alert: a })}>Traiter</Button>}</TableCell>
            </TableRow>)}
            {alerts.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Aucune alerte.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <Card>
      <CardHeader><CardTitle>Échéancier des 90 prochains jours</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        {simulation.error && <p role="alert" className="text-sm text-destructive">{simulation.error.message}</p>}
        <Table aria-label="Échéancier des 90 prochains jours">
          <TableHeader><TableRow><TableHead>Échéance</TableHead><TableHead>Plan</TableHead><TableHead>Cycle</TableHead></TableRow></TableHeader>
          <TableBody>
            {(simulation.data?.dues ?? []).map((d, i) => <TableRow key={i}>
              <TableCell>{d.due_date ? formatDate(d.due_date) : `Au compteur ${formatNumber(Number(d.due_counter))}`}
                {d.estimated && <span className="text-xs text-muted-foreground"> (estimée)</span>}</TableCell>
              <TableCell>{d.plan_code} — {d.plan_name}</TableCell><TableCell>{d.cycle ?? "—"}</TableCell>
            </TableRow>)}
            {simulation.data?.dues.length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">
              Aucune échéance prévue sur la période.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    {dialog === "point" && <PointDialog setup={setup} busy={busy} onClose={close}
      onSubmit={async (d) => { if (await run("save_measuring_point", d, "Point de mesure créé")) close(); }} />}
    {dialog === "plan" && <PlanDialog setup={setup} points={points} strategies={data.data.strategies ?? []} busy={busy} onClose={close}
      onSubmit={async (d) => { if (await run("save_plan", d, "Plan enregistré")) close(); }} />}
    {dialog && typeof dialog === "object" && "reading" in dialog && <ReadingDialog point={dialog.reading} busy={busy} onClose={close}
      onSubmit={async (d) => {
        const reply = await run("record_measurement", d, "Relevé enregistré");
        if (reply) {
          close();
          if (reply.alert) toast.warning("Seuil franchi : une alerte est à traiter");
          const calls = (reply.calls as unknown[] | undefined)?.length ?? 0;
          if (calls > 0) toast.info(`${calls} ordre(s) préventif(s) créé(s) par ce relevé`);
        }
      }} />}
    {readings && <ReadingsDialog tenantId={tenantId} point={readings} canCancel={can("measure")} onClose={() => setReadings(null)} />}
    {dialog && typeof dialog === "object" && "alert" in dialog && <AlertDialog alert={dialog.alert} busy={busy} onClose={close}
      onSubmit={async (d) => { if (await run("handle_alert", { id: dialog.alert.id, expected_version: dialog.alert.version, ...d }, "Alerte traitée")) close(); }} />}
  </div>;
}

function limits(p: MaintenancePoint) {
  if (p.kind === "counter") return p.annual_estimate ? `≈ ${formatNumber(Number(p.annual_estimate))} ${p.unit}/an` : "—";
  const parts = [p.lower_limit !== null ? `min ${formatNumber(Number(p.lower_limit))}` : null,
    p.upper_limit !== null ? `max ${formatNumber(Number(p.upper_limit))}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

function PlanRow({ plan }: { plan: MaintenancePlan }) {
  const cycles = plan.cycles.map((c) => `${formatNumber(Number(c.interval_value))} ${CYCLE_UNIT_LABEL[c.unit]}`).join(" + ");
  return <TableRow>
    <TableCell className="font-mono text-xs">{plan.code}</TableCell>
    <TableCell>{plan.name}{plan.kind === "counter" && plan.point_code &&
      <div className="text-xs text-muted-foreground">Compteur {plan.point_code} : {plan.current_counter !== null
        ? `${formatNumber(Number(plan.current_counter))} ${plan.point_unit ?? ""}` : "aucun relevé"}</div>}</TableCell>
    <TableCell>{plan.equipment_code}</TableCell>
    <TableCell>{cycles}{plan.scheduling === "from_completion" ? " (depuis réalisation)" : ""}</TableCell>
    <TableCell>{PLAN_STATUS_LABEL[plan.status] ?? plan.status}</TableCell>
    <TableCell className="text-xs">{plan.calls.slice(0, 3).map((c) => <div key={c.id}>
      {c.due_date ? formatDate(c.due_date) : formatNumber(Number(c.due_counter))} · {CALL_STATUS_LABEL[c.status] ?? c.status}
      {c.order_number ? ` · ${c.order_number}` : ""}</div>)}
      {plan.calls.length === 0 && <span className="text-muted-foreground">Aucun</span>}</TableCell>
  </TableRow>;
}

function PointDialog({ setup, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [equipment, setEquipment] = useState(setup.equipment[0]?.id ?? "");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<"measurement" | "counter">("measurement");
  const [unit, setUnit] = useState("");
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [estimate, setEstimate] = useState("");
  return <FormDialog title="Nouveau point de mesure" busy={busy} onClose={onClose}
    canSubmit={Boolean(equipment && code.trim() && label.trim() && unit.trim())}
    onSubmit={() => onSubmit({
      equipment_id: equipment, code, label, kind, unit,
      ...(kind === "measurement" ? { lower_limit: parseAmount(lower), upper_limit: parseAmount(upper) } : { annual_estimate: parseAmount(estimate) }),
    })}>
    <FieldSelect id="eam-point-equipment" label="Équipement" value={equipment} onChange={setEquipment}
      options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <TextField id="eam-point-code" label="Code" value={code} onChange={setCode} required />
    <TextField id="eam-point-label" label="Libellé" value={label} onChange={setLabel} required />
    <FieldSelect id="eam-point-kind" label="Type" value={kind} onChange={(v) => setKind(v as "measurement" | "counter")}
      options={[{ value: "measurement", label: "Mesure (température, pression…)" }, { value: "counter", label: "Compteur (heures, kilomètres…)" }]} />
    <TextField id="eam-point-unit" label="Unité" value={unit} onChange={setUnit} required />
    {kind === "measurement" ? <>
      <TextField id="eam-point-lower" label="Seuil bas" value={lower} onChange={setLower} />
      <TextField id="eam-point-upper" label="Seuil haut" value={upper} onChange={setUpper} />
    </> : <TextField id="eam-point-estimate" label="Utilisation annuelle estimée" value={estimate} onChange={setEstimate} />}
  </FormDialog>;
}

function ReadingDialog({ point, busy, onClose, onSubmit }: {
  point: MaintenancePoint; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [value, setValue] = useState("");
  const [replaced, setReplaced] = useState(false);
  const [notes, setNotes] = useState("");
  return <FormDialog title={`Relevé — ${point.equipment_code} ${point.label}`} busy={busy} onClose={onClose}
    canSubmit={parseAmount(value) !== null}
    onSubmit={() => onSubmit({ point_id: point.id, value: parseAmount(value), notes: notes || null,
      ...(point.kind === "counter" ? { counter_replaced: replaced } : {}) })}>
    <TextField id="eam-reading-value" label={`Valeur (${point.unit})`} value={value} onChange={setValue} required />
    {point.kind === "counter" && <div className="flex items-center gap-2">
      <Switch id="eam-reading-replaced" checked={replaced} onCheckedChange={setReplaced} />
      <Label htmlFor="eam-reading-replaced">Compteur remplacé (repart de cette valeur)</Label></div>}
    <TextField id="eam-reading-notes" label="Observation" value={notes} onChange={setNotes} />
  </FormDialog>;
}

function PlanDialog({ setup, points, strategies, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; points: MaintenancePoint[]; strategies: MaintenanceStrategy[]; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [equipment, setEquipment] = useState(setup.equipment[0]?.id ?? "");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"time" | "counter">("time");
  const [point, setPoint] = useState("");
  const [interval, setInterval] = useState("");
  const [unit, setUnit] = useState<CycleUnit>("month");
  const [start, setStart] = useState(new Date().toISOString().slice(0, 10));
  const [startCounter, setStartCounter] = useState("0");
  const [scheduling, setScheduling] = useState("fixed");
  const [priority, setPriority] = useState("medium");
  const counters = points.filter((p) => p.kind === "counter" && p.equipment_id === equipment && p.active);
  const value = parseAmount(interval);
  const [strategy, setStrategy] = useState("");
  const usable = compatibleStrategies(strategies, kind);
  const chosen = usable.find((s) => s.id === strategy);
  return <FormDialog title="Nouveau plan de maintenance" busy={busy} onClose={onClose}
    canSubmit={Boolean(equipment && code.trim() && name.trim() && (chosen || (value && value > 0)) && (kind === "time" || point))}
    onSubmit={() => onSubmit({
      code, name, equipment_id: equipment, kind, scheduling, priority,
      ...(kind === "time" ? { start_date: start } : { point_id: point, start_counter: parseAmount(startCounter) ?? 0 }),
      ...(chosen ? { strategy_id: chosen.id } : { cycles: [{ interval_value: value, unit: kind === "counter" ? "counter" : unit }] }),
    })}>
    <FieldSelect id="eam-plan-equipment" label="Équipement" value={equipment} onChange={(v) => { setEquipment(v); setPoint(""); }}
      options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <TextField id="eam-plan-code" label="Code" value={code} onChange={setCode} required />
    <TextField id="eam-plan-name" label="Nom" value={name} onChange={setName} required />
    <FieldSelect id="eam-plan-kind" label="Déclenchement" value={kind} onChange={(v) => { setKind(v as "time" | "counter"); setStrategy(""); }}
      options={[{ value: "time", label: "Calendaire" }, { value: "counter", label: "Compteur" }]} />
    <FieldSelect id="eam-plan-strategy" label="Stratégie" value={strategy} onChange={setStrategy} placeholder="— Cycle unique saisi ci-dessous —"
      options={usable.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))} />
    {chosen && <p className="text-xs text-muted-foreground">Cycles copiés de la stratégie : {chosen.packages
      .map((p) => `${p.label} tous les ${formatNumber(Number(p.interval_value))} ${CYCLE_UNIT_LABEL[chosen.unit]}`).join(" ; ")}</p>}
    {kind === "counter" ? <>
      <FieldSelect id="eam-plan-point" label="Compteur" value={point} onChange={setPoint} placeholder="—"
        options={counters.map((p) => ({ value: p.id, label: `${p.code} — ${p.label} (${p.unit})` }))} />
      {counters.length === 0 && <p className="text-xs text-muted-foreground">Créez d'abord un point de type compteur sur cet équipement.</p>}
      <TextField id="eam-plan-start-counter" label="Compteur de départ" value={startCounter} onChange={setStartCounter} />
      {!chosen && <TextField id="eam-plan-interval" label="Intervalle (unités du compteur)" value={interval} onChange={setInterval} required />}
    </> : <>
      <TextField id="eam-plan-start" label="Début" type="date" value={start} onChange={setStart} required />
      {!chosen && <>
        <TextField id="eam-plan-interval" label="Intervalle" value={interval} onChange={setInterval} required />
        <FieldSelect id="eam-plan-unit" label="Unité" value={unit} onChange={(v) => setUnit(v as CycleUnit)}
          options={(["day", "week", "month"] as const).map((u) => ({ value: u, label: CYCLE_UNIT_LABEL[u] }))} />
      </>}
    </>}
    <FieldSelect id="eam-plan-scheduling" label="Échéance suivante calculée" value={scheduling} onChange={setScheduling}
      options={[{ value: "fixed", label: "Sur un rythme fixe" }, { value: "from_completion", label: "Depuis la réalisation précédente" }]} />
    <FieldSelect id="eam-plan-priority" label="Priorité des ordres" value={priority} onChange={setPriority}
      options={Object.entries(PRIORITY_LABEL).map(([v, l]) => ({ value: v, label: l }))} />
  </FormDialog>;
}

function AlertDialog({ alert, busy, onClose, onSubmit }: {
  alert: MaintenanceAlert; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [decision, setDecision] = useState("convert");
  const [comment, setComment] = useState("");
  return <FormDialog title={`Alerte ${alert.equipment_code} — ${alert.point_label}`} busy={busy} onClose={onClose}
    canSubmit={decision !== "dismiss" || comment.trim() !== ""} submitLabel="Valider"
    onSubmit={() => onSubmit({ decision, comment: comment || null })}>
    <FieldSelect id="eam-alert-decision" label="Décision" value={decision} onChange={setDecision} options={[
      { value: "convert", label: "Créer une notification de maintenance" },
      ...(alert.status === "open" ? [{ value: "acknowledge", label: "Prendre en compte (surveiller)" }] : []),
      { value: "dismiss", label: "Écarter (motif requis)" },
    ]} />
    <TextField id="eam-alert-comment" label={decision === "dismiss" ? "Motif" : "Commentaire"} value={comment} onChange={setComment}
      required={decision === "dismiss"} />
  </FormDialog>;
}

/** Historique des relevés d'un point ; seul le dernier relevé valide d'un compteur s'annule (motif obligatoire, V252). */
function ReadingsDialog({ tenantId, point, canCancel, onClose }: {
  tenantId: string; point: MaintenancePoint; canCancel: boolean; onClose: () => void;
}) {
  const list = useMaintenanceRead<{ measurements: MaintenanceMeasurement[] }>(tenantId, "read_measurements", { point_id: point.id });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [cancelling, setCancelling] = useState<MaintenanceMeasurement | null>(null);
  const [reason, setReason] = useState("");
  const rows = list.data?.measurements ?? [];
  const lastValid = rows.find((m) => !m.cancelled_at)?.id;
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent className="max-w-2xl">
    <DialogHeader><DialogTitle>Relevés {point.code} — {point.label}</DialogTitle></DialogHeader>
    {list.error && <p role="alert" className="text-sm text-destructive">{list.error.message}</p>}
    <div className="max-h-[50vh] overflow-y-auto">
      <Table aria-label="Relevés du point de mesure">
        <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Valeur</TableHead><TableHead>Saisi par</TableHead>
          <TableHead className="text-right">État</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map((m) => <TableRow key={m.id} className={m.cancelled_at ? "text-muted-foreground line-through" : ""}>
            <TableCell>{formatMoment(m.reading_at)}</TableCell>
            <TableCell>{formatNumber(Number(m.value))} {point.unit}{m.counter_replaced && <div className="text-xs">Compteur remplacé</div>}</TableCell>
            <TableCell>{m.created_by_name}</TableCell>
            <TableCell className="text-right">{m.cancelled_at ? <span title={m.cancel_reason ?? ""}>Annulé</span>
              : m.id === lastValid && canCancel ? <Button size="sm" variant="ghost" onClick={() => { setCancelling(m); setReason(""); }}>Annuler</Button>
              : "Valide"}</TableCell>
          </TableRow>)}
          {!list.isPending && rows.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
            Aucun relevé.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    {cancelling && <div className="space-y-2 rounded-md border p-3">
      <TextField id="eam-reading-cancel-reason" label="Motif de l'annulation *" value={reason} onChange={setReason} />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !reason.trim()} onClick={async () => {
          if (await run("cancel_measurement", { id: cancelling.id, reason }, "Relevé annulé")) setCancelling(null);
        }}>Confirmer l'annulation</Button>
        <Button size="sm" variant="outline" onClick={() => setCancelling(null)}>Retour</Button>
      </div>
    </div>}
  </DialogContent></Dialog>;
}
