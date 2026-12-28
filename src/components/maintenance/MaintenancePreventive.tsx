import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatDate, formatMoment, useTabsInView, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { CodeField, FormDialog, SidePanel, TextField } from "@/components/maintenance/MaintenanceForms";
import { parseAmount, personName } from "@/lib/maintenance";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  ALERT_STATUS_LABEL,
  type MaintenanceAlert, type MaintenanceMeasurement, type MaintenanceDue, type MaintenancePoint,
  type MaintenancePreventive as Preventive, type MaintenanceSetup,
} from "@/lib/maintenance";
import { PlansCard } from "@/components/maintenance/PreventivePlans";
import { StrategiesCard } from "@/components/maintenance/MaintenanceStrategies";
import { shiftedDay } from "@/lib/maintenance-plan-forecast";
import { formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
/**
 * Préventif et conditionnel (V267) : points de mesure et relevés, plans calendaires ou par compteur, lancement de la
 * planification (appels → ordres préventifs), alertes de seuil à qualifier, échéancier simulé.
 * R5 : une rubrique par sous-onglet (?section=) au lieu de cinq blocs empilés ; les fenêtres restent au niveau du parent.
 */
const SECTIONS = ["plans", "points", "alerts", "forecast"] as const;

export function MaintenancePreventive({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const data = useMaintenanceRead<Preventive>(tenantId, "read_preventive");
  const [days, setDays] = useState("90");
  const simulation = useMaintenanceRead<{ dues: MaintenanceDue[]; truncated?: boolean }>(tenantId, "read_simulation", { days: Number(days) });
  const { run, busy } = useMaintenanceRun(tenantId);
  const can = (code: string) => setup.permissions[`maintenance.${code}`] === true;
  const [dialog, setDialog] = useState<null | "point" | { reading: MaintenancePoint } | { alert: MaintenanceAlert }>(null);
  const [readings, setReadings] = useState<MaintenancePoint | null>(null);
  const close = () => setDialog(null);
  const [params, setParams] = useSearchParams();
  const asked = params.get("section");
  const section = (SECTIONS as readonly string[]).includes(asked ?? "") ? asked! : "plans";
  useTabsInView(`${section}|${Boolean(data.data)}`);
  const gridPoints = useGrid<MaintenancePoint>("measuring-points", [
    { key: "equipment", label: tr("maintenance:preventive.equipement"), kind: "primary", text: (p) => p.equipment_code, cell: (p) => <>{p.equipment_code}</> },
    { key: "point", label: tr("maintenance:preventive.point"), text: (p) => `${p.code} — ${p.label}`, cell: (p) => <>{p.code} — {p.label}</> },
    { key: "type", label: tr("maintenance:preventive.type"), filter: "values", text: (p) => p.kind === "counter" ? tr("maintenance:preventive.compteur") : tr("maintenance:preventive.mesure"), cell: (p) => <>{p.kind === "counter" ? tr("maintenance:preventive.compteur") : tr("maintenance:preventive.mesure")} ({p.unit})</> },
    { key: "limits", label: tr("maintenance:preventive.seuils"), text: (p) => limits(p), cell: (p) => <>{limits(p)}</> },
    { key: "last", label: tr("maintenance:preventive.dernier_releve"), text: (p) => p.last ? formatMoment(p.last.reading_at) : "", sort: (p) => p.last?.reading_at, cell: (p) => <>{p.last ? `${formatNumber(Number(p.kind === "counter" ? p.last.total_value ?? p.last.value : p.last.value))} ${p.unit} · ${formatMoment(p.last.reading_at)}` : "—"}</> },
    { key: "actions", label: tr("maintenance:preventive.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "space-x-1 whitespace-nowrap md:text-right", cell: (p) => <><Button size="sm" variant="outline" disabled={!can("measure") || !p.active}
        onClick={() => setDialog({ reading: p })}>{tr("maintenance:preventive.saisir_un_releve")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setReadings(p)}>{tr("maintenance:preventive.releves")}</Button></> },
  ], data.data?.points ?? []);
  const pagedPoints = usePaged(gridPoints.rows);
  const gridAlerts = useGrid<MaintenanceAlert>("threshold-alerts", [
    { key: "reading", label: tr("maintenance:preventive.releve"), kind: "primary", text: (a) => formatMoment(a.reading_at), sort: (a) => a.reading_at, cell: (a) => <>{formatMoment(a.reading_at)}</> },
    { key: "equipment", label: tr("maintenance:preventive.equipement"), text: (a) => a.equipment_code, cell: (a) => <>{a.equipment_code}</> },
    { key: "point", label: tr("maintenance:preventive.point"), text: (a) => `${a.point_code} — ${a.point_label}`, cell: (a) => <>{a.point_code} — {a.point_label}</> },
    { key: "value", label: tr("maintenance:preventive.valeur"), text: (a) => formatNumber(Number(a.value)), sort: (a) => Number(a.value), cell: (a) => <>{formatNumber(Number(a.value))} {a.unit} ({a.direction === "above" ? tr("maintenance:preventive.au_dessus_de") : tr("maintenance:preventive.en_dessous_de")} {formatNumber(Number(a.limit_value))})</> },
    { key: "status", label: tr("maintenance:preventive.statut"), filter: "values", text: (a) => ALERT_STATUS_LABEL[a.status], cell: (a) => <><MaintenanceStatus status={a.status} label={ALERT_STATUS_LABEL[a.status]} /></> },
    { key: "actions", label: tr("maintenance:preventive.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "md:text-right", cell: (a) => <>{(a.status === "open" || a.status === "acknowledged") &&
        <Button size="sm" variant="outline" disabled={!can("notify") && !can("plan")} onClick={() => setDialog({ alert: a })}>{tr("maintenance:preventive.traiter")}</Button>}</> },
  ], data.data?.alerts ?? []);
  const pagedAlerts = usePaged(gridAlerts.rows);
  const gridDues = useGrid<MaintenanceDue>("forecast-dues", [
    { key: "due", label: tr("maintenance:preventive.echeance"), kind: "primary", text: (d) => d.waiting_completion ? tr("maintenance:plan.waiting") : d.due_date ? formatDate(d.due_date) : tr("maintenance:tpl.at_counter", { value: formatNumber(Number(d.due_counter)) }), sort: (d) => d.due_date, cell: (d) => <>{d.waiting_completion ? tr("maintenance:plan.waiting")
        : d.due_date ? formatDate(d.due_date) : tr("maintenance:tpl.at_counter", { value: formatNumber(Number(d.due_counter)) })}
        {d.due_date && d.due_counter != null &&
        <span className="text-xs text-muted-foreground"> · {tr("maintenance:tpl.at_counter", { value: formatNumber(Number(d.due_counter)) })}</span>}
        {d.estimated && !d.waiting_completion && <span className="text-xs text-muted-foreground"> {tr("maintenance:preventive.estimee")}</span>}
        {shiftedDay(d, setup.today) && <div className="text-xs text-muted-foreground">{tr("maintenance:plan.planned_on", { date: formatDate(shiftedDay(d, setup.today)) })}</div>}</> },
    { key: "plan", label: tr("maintenance:preventive.plan"), text: (d) => `${d.plan_code} — ${d.plan_name}`, cell: (d) => <>{d.plan_code} — {d.plan_name}</> },
    { key: "cycle", label: tr("maintenance:preventive.cycle"), filter: "values", text: (d) => d.cycle ?? "", cell: (d) => <>{d.cycle ?? "—"}
        {d.cycle_due && <div className="text-xs text-muted-foreground">{tr("maintenance:plan.own_due", { date: formatDate(d.cycle_due) })}</div>}</> },
  ], simulation.data?.dues ?? []);
  const pagedDues = usePaged(gridDues.rows);

  if (data.isPending) return <p className="text-sm text-muted-foreground">{tr("maintenance:preventive.chargement")}</p>;
  if (!data.data) return <p role="alert" className="text-sm text-destructive">{data.error?.message}</p>;
  const { plans, points, alerts } = data.data;
  const openAlerts = alerts.filter((a) => a.status === "open" || a.status === "acknowledged");

  return <div className="space-y-4">
    <Tabs value={section} onValueChange={(value) => setParams((prev) => { const next = new URLSearchParams(prev); next.set("section", value); return next; }, { replace: true })}>
    <TabsList aria-label={tr("maintenance:preventive.sections")}>
      <TabsTrigger value="plans">{tr("maintenance:preventive.tab_plans")}</TabsTrigger>
      <TabsTrigger value="points">{tr("maintenance:preventive.tab_points")}</TabsTrigger>
      {/* Les alertes ne sont plus visibles d'un coup d'œil : leur nombre à traiter reste sur l'onglet. */}
      <TabsTrigger value="alerts" data-testid="eam-preventive-alerts-tab">{tr("maintenance:preventive.tab_alerts")}{openAlerts.length > 0 ? ` (${openAlerts.length})` : ""}</TabsTrigger>
      <TabsTrigger value="forecast">{tr("maintenance:preventive.tab_forecast")}</TabsTrigger>
    </TabsList>
    <TabsContent value="plans" className="space-y-4">
    <PlansCard tenantId={tenantId} setup={setup} plans={plans} points={points} strategies={data.data.strategies ?? []} />

    <StrategiesCard strategies={data.data.strategies ?? []} canEdit={can("preventive")} busy={busy}
      onSave={(d) => run("save_strategy", d, tr("maintenance:messages.strategie_enregistree"))} />
    </TabsContent>

    <TabsContent value="points">
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:preventive.points_de_mesure_et_compteurs")}</CardTitle>
        <Button variant="outline" disabled={!can("master_data") || setup.equipment.length === 0} onClick={() => setDialog("point")}>
          {tr("maintenance:preventive.nouveau_point")}</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <GridStatus grid={gridPoints} />
        {pagedPoints.search}
        <Table aria-label={tr("maintenance:preventive.points_de_mesure_et_compteurs")} mobileColumns={gridPoints.mobileColumns}>
          <TableHeader><TableRow>{gridPoints.heads()}</TableRow></TableHeader>
          <TableBody>
            {pagedPoints.rows.map((p) => <TableRow key={p.id}>{gridPoints.cells(p)}</TableRow>)}
            <GridNoMatch grid={gridPoints} />
            {points.length === 0 && <TableRow><TableCell colSpan={gridPoints.span} className="text-center text-muted-foreground">{tr("maintenance:preventive.aucun_point_de_mesure")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {pagedPoints.bar}
      </CardContent>
    </Card>
    </TabsContent>

    <TabsContent value="alerts">
    <Card>
      <CardHeader><CardTitle>{tr("maintenance:preventive.alertes_de_seuil_2")}{openAlerts.length} {tr("maintenance:preventive.a_traiter")}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <GridStatus grid={gridAlerts} />
        {pagedAlerts.search}
        <Table aria-label={tr("maintenance:preventive.alertes_de_seuil")} mobileColumns={gridAlerts.mobileColumns}>
          <TableHeader><TableRow>{gridAlerts.heads()}</TableRow></TableHeader>
          <TableBody>
            {pagedAlerts.rows.map((a) => <TableRow key={a.id}>{gridAlerts.cells(a)}</TableRow>)}
            <GridNoMatch grid={gridAlerts} />
            {alerts.length === 0 && <TableRow><TableCell colSpan={gridAlerts.span} className="text-center text-muted-foreground">{tr("maintenance:preventive.aucune_alerte")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {pagedAlerts.bar}
      </CardContent>
    </Card>
    </TabsContent>

    <TabsContent value="forecast">
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-2"><CardTitle>{tr("maintenance:load.forecast")}</CardTitle>
        <div className="w-52"><FieldSelect id="eam-forecast-days" label={tr("maintenance:load.forecast_period")} value={days} onChange={setDays}
          options={["30", "90", "180", "365"].map((n) => ({ value: n, label: tr("maintenance:load.days", { n }) }))} /></div></CardHeader>
      <CardContent className="overflow-x-auto">
        <p className="mb-2 text-xs text-muted-foreground">{tr("maintenance:plan.simulation_help")}</p>
        {simulation.data?.truncated && <p className="mb-2 text-xs text-muted-foreground">{tr("maintenance:plan.simulation_truncated")}</p>}
        <LoadError query={simulation} />
        <GridStatus grid={gridDues} />
        {pagedDues.search}
        <Table aria-label={tr("maintenance:load.forecast")} mobileColumns={gridDues.mobileColumns}>
          <TableHeader><TableRow>{gridDues.heads()}</TableRow></TableHeader>
          <TableBody>
            {pagedDues.rows.map((d, i) => <TableRow key={i}>{gridDues.cells(d)}</TableRow>)}
            <GridNoMatch grid={gridDues} />
            {simulation.data?.dues.length === 0 && <TableRow><TableCell colSpan={gridDues.span} className="text-center text-muted-foreground">
              {tr("maintenance:preventive.aucune_echeance_prevue_sur_la_periode")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {pagedDues.bar}
      </CardContent>
    </Card>
    </TabsContent>
    </Tabs>

    {dialog === "point" && <PointDialog setup={setup} busy={busy} onClose={close}
      onSubmit={async (d) => { if (await run("save_measuring_point", d, tr("maintenance:messages.point_de_mesure_cree"))) close(); }} />}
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

function PointDialog({ setup, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [equipment, setEquipment] = useState(setup.equipment[0]?.id ?? "");
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<"measurement" | "counter">("measurement");
  const [unit, setUnit] = useState("");
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [estimate, setEstimate] = useState("");
  return <FormDialog title={tr("maintenance:preventive.nouveau_point_de_mesure")} busy={busy} onClose={onClose}
    canSubmit={Boolean(equipment && label.trim() && unit.trim())}
    onSubmit={() => onSubmit({
      equipment_id: equipment, label, kind, unit,
      ...(kind === "measurement" ? { lower_limit: parseAmount(lower), upper_limit: parseAmount(upper) } : { annual_estimate: parseAmount(estimate) }),
    })}>
    <FieldSelect id="eam-point-equipment" label={tr("maintenance:preventive.equipement")} value={equipment} onChange={setEquipment}
      options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <CodeField id="eam-point-code" />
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
  return <SidePanel busy={busy} onClose={onClose} cancelLabel={tr("maintenance:transactions.fermer")} title={`${tr("maintenance:preventive.releves")} ${point.code} — ${point.label}`}>
    <LoadError query={list} />
    <div>
      <Table aria-label={tr("maintenance:preventive.releves_du_point_de_mesure")} mobileColumns={[{ label: tr("maintenance:preventive.date"), kind: "primary" }, { label: tr("maintenance:preventive.valeur") }, { label: tr("maintenance:preventive.saisi_par") }, { label: tr("maintenance:preventive.etat") }]}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:preventive.date")}</TableHead><TableHead>{tr("maintenance:preventive.valeur")}</TableHead><TableHead>{tr("maintenance:preventive.saisi_par")}</TableHead>
          <TableHead className="md:text-right">{tr("maintenance:preventive.etat")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map((m) => <TableRow key={m.id} className={m.cancelled_at ? "text-muted-foreground line-through" : ""}>
            <TableCell>{formatMoment(m.reading_at)}</TableCell>
            <TableCell>{formatNumber(Number(m.value))} {point.unit}{m.counter_replaced && <div className="text-xs">{tr("maintenance:preventive.compteur_remplace")}</div>}</TableCell>
            <TableCell>{personName(m.created_by_name)}</TableCell>
            <TableCell className="md:text-right">{m.cancelled_at ? <span title={m.cancel_reason ?? ""}>{tr("maintenance:preventive.annule")}</span>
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
  </SidePanel>;
}
