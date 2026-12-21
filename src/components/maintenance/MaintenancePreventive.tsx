import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatDate, formatMoment } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { parseAmount, personName } from "@/lib/maintenance";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  ALERT_STATUS_LABEL, CYCLE_UNIT_LABEL, PRIORITY_LABEL,
  type CycleUnit, type MaintenanceAlert, type MaintenanceMeasurement, type MaintenanceDue, type MaintenancePlan, type MaintenancePoint,
  type MaintenancePreventive as Preventive, type MaintenanceSetup, type MaintenanceStrategy, compatibleStrategies,
} from "@/lib/maintenance";
import { StrategiesCard } from "@/components/maintenance/MaintenanceStrategies";
import { formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
const PLAN_STATUS_LABEL: Record<string, string> = lazyValue(() => ({ active: tr("maintenance:labels.plan_status.active"), inactive: tr("maintenance:labels.plan_status.inactive"), draft: tr("maintenance:labels.plan_status.draft") }));
const CALL_STATUS_LABEL: Record<string, string> = lazyValue(() => ({ called: tr("maintenance:labels.call_status.called"), completed: tr("maintenance:labels.call_status.completed"), skipped: tr("maintenance:labels.call_status.skipped") }));

/**
 * Préventif et conditionnel (V267) : points de mesure et relevés, plans calendaires ou par compteur, lancement de la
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

  if (data.isPending) return <p className="text-sm text-muted-foreground">{tr("maintenance:preventive.chargement")}</p>;
  if (data.error || !data.data) return <p role="alert" className="text-sm text-destructive">{data.error?.message}</p>;
  const { plans, points, alerts } = data.data;
  const openAlerts = alerts.filter((a) => a.status === "open" || a.status === "acknowledged");

  return <div className="space-y-4">
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:preventive.plans_de_maintenance")}</CardTitle>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!can("preventive") || busy} onClick={async () => {
            const reply = await run("run_scheduling", {});
            if (reply) {
              const calls = (reply.calls as unknown[] | undefined)?.length ?? 0;
              toast.success(calls > 0 ? tr("maintenance:tpl.preventive_created", { n: calls }) : tr("maintenance:messages.aucune_echeance_a_appeler"));
              // V401 (M-03) : un plan en échec n'arrête plus les autres ; il est signalé ici et sur sa ligne.
              const failures = (reply.failures as { plan_code: string; error: string }[] | undefined) ?? [];
              if (failures.length > 0) {
                toast.warning(`${tr("maintenance:audit.failures_title")} : ${failures.map((f) => `${f.plan_code} (${f.error})`).join(" ; ")}`);
              }
            }
          }}>{tr("maintenance:preventive.lancer_la_planification")}</Button>
          <Button disabled={!can("preventive") || setup.equipment.length === 0} onClick={() => setDialog("plan")}>{tr("maintenance:preventive.nouveau_plan")}</Button>
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table aria-label={tr("maintenance:preventive.plans_de_maintenance")}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:preventive.code")}</TableHead><TableHead>{tr("maintenance:preventive.plan")}</TableHead><TableHead>{tr("maintenance:preventive.equipement")}</TableHead>
            <TableHead>{tr("maintenance:preventive.cycle")}</TableHead><TableHead>{tr("maintenance:preventive.statut")}</TableHead><TableHead>{tr("maintenance:preventive.derniers_appels")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {plans.map((p) => <PlanRow key={p.id} plan={p} />)}
            {plans.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
              {tr("maintenance:preventive.aucun_plan_creez_en_un_pour_generer_des_ordres")}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <StrategiesCard strategies={data.data.strategies ?? []} canEdit={can("preventive")} busy={busy}
      onSave={(d) => run("save_strategy", d, tr("maintenance:messages.strategie_enregistree"))} />

    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:preventive.points_de_mesure_et_compteurs")}</CardTitle>
        <Button variant="outline" disabled={!can("master_data") || setup.equipment.length === 0} onClick={() => setDialog("point")}>
          {tr("maintenance:preventive.nouveau_point")}</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table aria-label={tr("maintenance:preventive.points_de_mesure_et_compteurs")}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:preventive.equipement")}</TableHead><TableHead>{tr("maintenance:preventive.point")}</TableHead><TableHead>{tr("maintenance:preventive.type")}</TableHead>
            <TableHead>{tr("maintenance:preventive.seuils")}</TableHead><TableHead>{tr("maintenance:preventive.dernier_releve")}</TableHead><TableHead className="text-right">{tr("maintenance:preventive.actions")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {points.map((p) => <TableRow key={p.id}>
              <TableCell>{p.equipment_code}</TableCell>
              <TableCell>{p.code} — {p.label}</TableCell>
              <TableCell>{p.kind === "counter" ? tr("maintenance:preventive.compteur") : tr("maintenance:preventive.mesure")} ({p.unit})</TableCell>
              <TableCell>{limits(p)}</TableCell>
              <TableCell>{p.last ? `${formatNumber(Number(p.kind === "counter" ? p.last.total_value ?? p.last.value : p.last.value))} ${p.unit} · ${formatMoment(p.last.reading_at)}` : "—"}</TableCell>
              <TableCell className="space-x-1 whitespace-nowrap text-right"><Button size="sm" variant="outline" disabled={!can("measure") || !p.active}
                onClick={() => setDialog({ reading: p })}>{tr("maintenance:preventive.saisir_un_releve")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setReadings(p)}>{tr("maintenance:preventive.releves")}</Button></TableCell>
            </TableRow>)}
            {points.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{tr("maintenance:preventive.aucun_point_de_mesure")}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <Card>
      <CardHeader><CardTitle>{tr("maintenance:preventive.alertes_de_seuil_2")}{openAlerts.length} {tr("maintenance:preventive.a_traiter")}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <Table aria-label={tr("maintenance:preventive.alertes_de_seuil")}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:preventive.releve")}</TableHead><TableHead>{tr("maintenance:preventive.equipement")}</TableHead><TableHead>{tr("maintenance:preventive.point")}</TableHead>
            <TableHead>{tr("maintenance:preventive.valeur")}</TableHead><TableHead>{tr("maintenance:preventive.statut")}</TableHead><TableHead className="text-right">{tr("maintenance:preventive.actions")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {alerts.map((a) => <TableRow key={a.id}>
              <TableCell>{formatMoment(a.reading_at)}</TableCell><TableCell>{a.equipment_code}</TableCell>
              <TableCell>{a.point_code} — {a.point_label}</TableCell>
              <TableCell>{formatNumber(Number(a.value))} {a.unit} ({a.direction === "above" ? tr("maintenance:preventive.au_dessus_de") : tr("maintenance:preventive.en_dessous_de")} {formatNumber(Number(a.limit_value))})</TableCell>
              <TableCell><MaintenanceStatus status={a.status} label={ALERT_STATUS_LABEL[a.status]} /></TableCell>
              <TableCell className="text-right">{(a.status === "open" || a.status === "acknowledged") &&
                <Button size="sm" variant="outline" disabled={!can("notify") && !can("plan")} onClick={() => setDialog({ alert: a })}>{tr("maintenance:preventive.traiter")}</Button>}</TableCell>
            </TableRow>)}
            {alerts.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{tr("maintenance:preventive.aucune_alerte")}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <Card>
      <CardHeader><CardTitle>{tr("maintenance:preventive.echeancier_des_90_prochains_jours")}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        {simulation.error && <p role="alert" className="text-sm text-destructive">{simulation.error.message}</p>}
        <Table aria-label={tr("maintenance:preventive.echeancier_des_90_prochains_jours")}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:preventive.echeance")}</TableHead><TableHead>{tr("maintenance:preventive.plan")}</TableHead><TableHead>{tr("maintenance:preventive.cycle")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {(simulation.data?.dues ?? []).map((d, i) => <TableRow key={i}>
              <TableCell>{d.due_date ? formatDate(d.due_date) : tr("maintenance:tpl.at_counter", { value: formatNumber(Number(d.due_counter)) })}
                {d.estimated && <span className="text-xs text-muted-foreground"> {tr("maintenance:preventive.estimee")}</span>}</TableCell>
              <TableCell>{d.plan_code} — {d.plan_name}</TableCell><TableCell>{d.cycle ?? "—"}</TableCell>
            </TableRow>)}
            {simulation.data?.dues.length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">
              {tr("maintenance:preventive.aucune_echeance_prevue_sur_la_periode")}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    {dialog === "point" && <PointDialog setup={setup} busy={busy} onClose={close}
      onSubmit={async (d) => { if (await run("save_measuring_point", d, tr("maintenance:messages.point_de_mesure_cree"))) close(); }} />}
    {dialog === "plan" && <PlanDialog setup={setup} points={points} strategies={data.data.strategies ?? []} busy={busy} onClose={close}
      onSubmit={async (d) => { if (await run("save_plan", d, tr("maintenance:messages.plan_enregistre"))) close(); }} />}
    {dialog && typeof dialog === "object" && "reading" in dialog && <ReadingDialog point={dialog.reading} busy={busy} onClose={close}
      onSubmit={async (d) => {
        const reply = await run("record_measurement", d, tr("maintenance:messages.releve_enregistre"));
        if (reply) {
          close();
          if (reply.alert) toast.warning(tr("maintenance:messages.seuil_franchi_une_alerte_est_a_traiter"));
          const calls = (reply.calls as unknown[] | undefined)?.length ?? 0;
          if (calls > 0) toast.info(tr("maintenance:tpl.preventive_created_reading", { n: calls }));
        }
      }} />}
    {readings && <ReadingsDialog tenantId={tenantId} point={readings} canCancel={can("measure")} onClose={() => setReadings(null)} />}
    {dialog && typeof dialog === "object" && "alert" in dialog && <AlertDialog alert={dialog.alert} busy={busy} onClose={close}
      onSubmit={async (d) => { if (await run("handle_alert", { id: dialog.alert.id, expected_version: dialog.alert.version, ...d }, tr("maintenance:messages.alerte_traitee"))) close(); }} />}
  </div>;
}

function limits(p: MaintenancePoint) {
  if (p.kind === "counter") return p.annual_estimate ? tr("maintenance:tpl.per_year", { value: formatNumber(Number(p.annual_estimate)), unit: p.unit }) : "—";
  const parts = [p.lower_limit !== null ? `min ${formatNumber(Number(p.lower_limit))}` : null,
    p.upper_limit !== null ? `max ${formatNumber(Number(p.upper_limit))}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

function PlanRow({ plan }: { plan: MaintenancePlan }) {
  const cycles = plan.cycles.map((c) => `${formatNumber(Number(c.interval_value))} ${CYCLE_UNIT_LABEL[c.unit]}`).join(" + ");
  return <TableRow>
    <TableCell className="font-mono text-xs">{plan.code}</TableCell>
    <TableCell>{plan.name}{plan.kind === "counter" && plan.point_code &&
      <div className="text-xs text-muted-foreground">{tr("maintenance:preventive.compteur")} {plan.point_code} : {plan.current_counter !== null
        ? `${formatNumber(Number(plan.current_counter))} ${plan.point_unit ?? ""}` : tr("maintenance:preventive.aucun_releve_2")}</div>}</TableCell>
    <TableCell>{plan.equipment_code}</TableCell>
    <TableCell>{cycles}{plan.scheduling === "from_completion" ? tr("maintenance:preventive.depuis_realisation") : ""}</TableCell>
    <TableCell>{PLAN_STATUS_LABEL[plan.status] ?? plan.status}
      {plan.last_call_error && <div className="text-xs text-destructive" data-testid="eam-plan-error">
        {tr("maintenance:audit.plan_error")} : {plan.last_call_error}</div>}</TableCell>
    <TableCell className="text-xs">{plan.calls.slice(0, 3).map((c) => <div key={c.id}>
      {c.due_date ? formatDate(c.due_date) : formatNumber(Number(c.due_counter))} · {CALL_STATUS_LABEL[c.status] ?? c.status}
      {c.order_number ? ` · ${c.order_number}` : ""}</div>)}
      {plan.calls.length === 0 && <span className="text-muted-foreground">{tr("maintenance:preventive.aucun")}</span>}</TableCell>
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
  return <FormDialog title={tr("maintenance:preventive.nouveau_point_de_mesure")} busy={busy} onClose={onClose}
    canSubmit={Boolean(equipment && code.trim() && label.trim() && unit.trim())}
    onSubmit={() => onSubmit({
      equipment_id: equipment, code, label, kind, unit,
      ...(kind === "measurement" ? { lower_limit: parseAmount(lower), upper_limit: parseAmount(upper) } : { annual_estimate: parseAmount(estimate) }),
    })}>
    <FieldSelect id="eam-point-equipment" label={tr("maintenance:preventive.equipement")} value={equipment} onChange={setEquipment}
      options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <TextField id="eam-point-code" label={tr("maintenance:preventive.code")} value={code} onChange={setCode} required />
    <TextField id="eam-point-label" label={tr("maintenance:preventive.libelle")} value={label} onChange={setLabel} required />
    <FieldSelect id="eam-point-kind" label={tr("maintenance:preventive.type")} value={kind} onChange={(v) => setKind(v as "measurement" | "counter")}
      options={[{ value: "measurement", label: tr("maintenance:messages.mesure_temperature_pression") }, { value: "counter", label: tr("maintenance:messages.compteur_heures_kilometres") }]} />
    <TextField id="eam-point-unit" label={tr("maintenance:preventive.unite")} value={unit} onChange={setUnit} required />
    {kind === "measurement" ? <>
      <TextField id="eam-point-lower" label={tr("maintenance:preventive.seuil_bas")} value={lower} onChange={setLower} />
      <TextField id="eam-point-upper" label={tr("maintenance:preventive.seuil_haut")} value={upper} onChange={setUpper} />
    </> : <TextField id="eam-point-estimate" label={tr("maintenance:preventive.utilisation_annuelle_estimee")} value={estimate} onChange={setEstimate} />}
  </FormDialog>;
}

function ReadingDialog({ point, busy, onClose, onSubmit }: {
  point: MaintenancePoint; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [value, setValue] = useState("");
  const [replaced, setReplaced] = useState(false);
  const [notes, setNotes] = useState("");
  return <FormDialog title={tr("maintenance:tpl.reading_title", { code: point.equipment_code, label: point.label })} busy={busy} onClose={onClose}
    canSubmit={parseAmount(value) !== null}
    onSubmit={() => onSubmit({ point_id: point.id, value: parseAmount(value), notes: notes || null,
      ...(point.kind === "counter" ? { counter_replaced: replaced } : {}) })}>
    <TextField id="eam-reading-value" label={tr("maintenance:tpl.value_unit", { unit: point.unit })} value={value} onChange={setValue} required />
    {point.kind === "counter" && <div className="flex items-center gap-2">
      <Switch id="eam-reading-replaced" checked={replaced} onCheckedChange={setReplaced} />
      <Label htmlFor="eam-reading-replaced">{tr("maintenance:preventive.compteur_remplace_repart_de_cette_valeur")}</Label></div>}
    <TextField id="eam-reading-notes" label={tr("maintenance:preventive.observation")} value={notes} onChange={setNotes} />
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
  return <FormDialog title={tr("maintenance:preventive.nouveau_plan_de_maintenance")} busy={busy} onClose={onClose}
    canSubmit={Boolean(equipment && code.trim() && name.trim() && (chosen || (value && value > 0)) && (kind === "time" || point))}
    onSubmit={() => onSubmit({
      code, name, equipment_id: equipment, kind, scheduling, priority,
      ...(kind === "time" ? { start_date: start } : { point_id: point, start_counter: parseAmount(startCounter) ?? 0 }),
      ...(chosen ? { strategy_id: chosen.id } : { cycles: [{ interval_value: value, unit: kind === "counter" ? "counter" : unit }] }),
    })}>
    <FieldSelect id="eam-plan-equipment" label={tr("maintenance:preventive.equipement")} value={equipment} onChange={(v) => { setEquipment(v); setPoint(""); }}
      options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <TextField id="eam-plan-code" label={tr("maintenance:preventive.code")} value={code} onChange={setCode} required />
    <TextField id="eam-plan-name" label={tr("maintenance:preventive.nom")} value={name} onChange={setName} required />
    <FieldSelect id="eam-plan-kind" label={tr("maintenance:preventive.declenchement")} value={kind} onChange={(v) => { setKind(v as "time" | "counter"); setStrategy(""); }}
      options={[{ value: "time", label: tr("maintenance:messages.calendaire") }, { value: "counter", label: tr("maintenance:messages.compteur") }]} />
    <FieldSelect id="eam-plan-strategy" label={tr("maintenance:preventive.strategie")} value={strategy} onChange={setStrategy} placeholder={tr("maintenance:preventive.cycle_unique_saisi_ci_dessous")}
      options={usable.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))} />
    {chosen && <p className="text-xs text-muted-foreground">{tr("maintenance:preventive.cycles_copies_de_la_strategie")} {chosen.packages
      .map((p) => tr("maintenance:tpl.every", { label: p.label, value: formatNumber(Number(p.interval_value)), unit: CYCLE_UNIT_LABEL[chosen.unit] })).join(" ; ")}</p>}
    {kind === "counter" ? <>
      <FieldSelect id="eam-plan-point" label={tr("maintenance:preventive.compteur")} value={point} onChange={setPoint} placeholder="—"
        options={counters.map((p) => ({ value: p.id, label: `${p.code} — ${p.label} (${p.unit})` }))} />
      {counters.length === 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:preventive.creez_d_abord_un_point_de_type_compteur_sur_cet")}</p>}
      <TextField id="eam-plan-start-counter" label={tr("maintenance:preventive.compteur_de_depart")} value={startCounter} onChange={setStartCounter} />
      {!chosen && <TextField id="eam-plan-interval" label={tr("maintenance:preventive.intervalle_unites_du_compteur")} value={interval} onChange={setInterval} required />}
    </> : <>
      <TextField id="eam-plan-start" label={tr("maintenance:preventive.debut")} type="date" value={start} onChange={setStart} required />
      {!chosen && <>
        <TextField id="eam-plan-interval" label={tr("maintenance:preventive.intervalle")} value={interval} onChange={setInterval} required />
        <FieldSelect id="eam-plan-unit" label={tr("maintenance:preventive.unite")} value={unit} onChange={(v) => setUnit(v as CycleUnit)}
          options={(["day", "week", "month"] as const).map((u) => ({ value: u, label: CYCLE_UNIT_LABEL[u] }))} />
      </>}
    </>}
    <FieldSelect id="eam-plan-scheduling" label={tr("maintenance:preventive.echeance_suivante_calculee")} value={scheduling} onChange={setScheduling}
      options={[{ value: "fixed", label: tr("maintenance:messages.sur_un_rythme_fixe") }, { value: "from_completion", label: tr("maintenance:messages.depuis_la_realisation_precedente") }]} />
    <FieldSelect id="eam-plan-priority" label={tr("maintenance:preventive.priorite_des_ordres")} value={priority} onChange={setPriority}
      options={Object.entries(PRIORITY_LABEL).map(([v, l]) => ({ value: v, label: l }))} />
  </FormDialog>;
}

function AlertDialog({ alert, busy, onClose, onSubmit }: {
  alert: MaintenanceAlert; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [decision, setDecision] = useState("convert");
  const [comment, setComment] = useState("");
  return <FormDialog title={tr("maintenance:tpl.alert_title", { code: alert.equipment_code, label: alert.point_label })} busy={busy} onClose={onClose}
    canSubmit={decision !== "dismiss" || comment.trim() !== ""} submitLabel={tr("maintenance:messages.valider")}
    onSubmit={() => onSubmit({ decision, comment: comment || null })}>
    <FieldSelect id="eam-alert-decision" label={tr("maintenance:preventive.decision")} value={decision} onChange={setDecision} options={[
      { value: "convert", label: tr("maintenance:messages.creer_une_notification_de_maintenance") },
      ...(alert.status === "open" ? [{ value: "acknowledge", label: tr("maintenance:messages.prendre_en_compte_surveiller") }] : []),
      { value: "dismiss", label: tr("maintenance:messages.ecarter_motif_requis") },
    ]} />
    <TextField id="eam-alert-comment" label={decision === "dismiss" ? tr("maintenance:preventive.motif") : tr("maintenance:preventive.commentaire")} value={comment} onChange={setComment}
      required={decision === "dismiss"} />
  </FormDialog>;
}

/** Historique des relevés d'un point ; seul le dernier relevé valide d'un compteur s'annule (motif obligatoire, V267). */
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
    <DialogHeader><DialogTitle>{tr("maintenance:preventive.releves")} {point.code} — {point.label}</DialogTitle></DialogHeader>
    {list.error && <p role="alert" className="text-sm text-destructive">{list.error.message}</p>}
    <div className="max-h-[50vh] overflow-y-auto">
      <Table aria-label={tr("maintenance:preventive.releves_du_point_de_mesure")}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:preventive.date")}</TableHead><TableHead>{tr("maintenance:preventive.valeur")}</TableHead><TableHead>{tr("maintenance:preventive.saisi_par")}</TableHead>
          <TableHead className="text-right">{tr("maintenance:preventive.etat")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map((m) => <TableRow key={m.id} className={m.cancelled_at ? "text-muted-foreground line-through" : ""}>
            <TableCell>{formatMoment(m.reading_at)}</TableCell>
            <TableCell>{formatNumber(Number(m.value))} {point.unit}{m.counter_replaced && <div className="text-xs">{tr("maintenance:preventive.compteur_remplace")}</div>}</TableCell>
            <TableCell>{personName(m.created_by_name)}</TableCell>
            <TableCell className="text-right">{m.cancelled_at ? <span title={m.cancel_reason ?? ""}>{tr("maintenance:preventive.annule")}</span>
              : m.id === lastValid && canCancel ? <Button size="sm" variant="ghost" onClick={() => { setCancelling(m); setReason(""); }}>{tr("maintenance:preventive.annuler")}</Button>
              : tr("maintenance:preventive.valide")}</TableCell>
          </TableRow>)}
          {!list.isPending && rows.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
            {tr("maintenance:preventive.aucun_releve")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    {cancelling && <div className="space-y-2 rounded-md border p-3">
      <TextField id="eam-reading-cancel-reason" label={tr("maintenance:preventive.motif_de_l_annulation")} value={reason} onChange={setReason} />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !reason.trim()} onClick={async () => {
          if (await run("cancel_measurement", { id: cancelling.id, reason }, tr("maintenance:messages.releve_annule"))) setCancelling(null);
        }}>{tr("maintenance:preventive.confirmer_l_annulation")}</Button>
        <Button size="sm" variant="outline" onClick={() => setCancelling(null)}>{tr("maintenance:preventive.retour")}</Button>
      </div>
    </div>}
  </DialogContent></Dialog>;
}
