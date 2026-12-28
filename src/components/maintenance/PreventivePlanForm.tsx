import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { CodeField, FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { PlanForecastSection } from "@/components/maintenance/PlanForecast";
import { TaskListDialog } from "@/components/maintenance/MaintenanceTaskLists";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  CYCLE_UNIT_LABEL, PRIORITY_LABEL, applicableTaskLists, calledCycles, compatibleStrategies, cyclesInput, parseAmount, planCycleChecks,
  type CycleUnit, type MaintenanceEngineering, type MaintenancePlan, type MaintenancePoint, type MaintenanceSetup, type MaintenanceStrategy, type MaintenanceTaskList, type NonWorkingDay,
  type PlanCycleDraft,
} from "@/lib/maintenance";
import { cyclesReady, groupLimit, leadExceedsCycle } from "@/lib/maintenance-plan-forecast";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const EMPTY_CYCLE: PlanCycleDraft = { label: "", interval: "", unit: "month", task_list_code: "" };
type Lead = "company" | "own" | "percent";
const plain = (n: number) => formatNumber(Number(n), { useGrouping: false });

/**
 * Création et modification d'un plan : cycles, gamme de chaque cycle, dépôt des pièces, avance d'appel. La prévision des
 * appels suit la saisie : on voit le calendrier avant d'enregistrer, puis on programme le plan ou on le garde suspendu.
 */
export function PlanDialog({ tenantId, setup, plan, points, strategies, busy, onClose, onSubmit }: {
  tenantId: string; setup: MaintenanceSetup; plan: MaintenancePlan | null; points: MaintenancePoint[]; strategies: MaintenanceStrategy[]; busy: boolean;
  onClose: () => void; onSubmit: (data: Record<string, unknown>, schedule: boolean) => void;
}) {
  const engineering = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering");
  const { run, busy: saving } = useMaintenanceRun(tenantId);
  // Cycle pour lequel une gamme se crée sans quitter le plan.
  const [newList, setNewList] = useState<number | null>(null);
  // La base refuse un équipement non décrit en maintenance ou déclassé : il n'est pas proposé.
  const described = setup.equipment.filter((e) => e.object_version > 0 && e.technical_status !== "decommissioned");
  const [equipment, setEquipment] = useState(plan?.equipment_id ?? described[0]?.id ?? "");
  const [name, setName] = useState(plan?.name ?? "");
  const [kind, setKind] = useState<"time" | "counter">(plan?.kind ?? "time");
  const [point, setPoint] = useState("");
  const [cycles, setCycles] = useState<PlanCycleDraft[]>(plan
    ? plan.cycles.map((c) => ({ id: c.id, label: c.label, interval: plain(c.interval_value), unit: c.unit, task_list_code: c.task_list_code ?? "" }))
    : [EMPTY_CYCLE]);
  const [start, setStart] = useState(plan?.start_date ?? setup.today);
  const [startCounter, setStartCounter] = useState(plain(plan?.start_counter ?? 0));
  const [scheduling, setScheduling] = useState<string>(plan?.scheduling ?? "fixed");
  const [priority, setPriority] = useState<string>(plan?.priority ?? "medium");
  const [strategy, setStrategy] = useState("");
  const [warehouse, setWarehouse] = useState(plan?.warehouse_id ?? "");
  const [horizon, setHorizon] = useState(plan?.call_horizon_days != null ? String(plan.call_horizon_days) : "");
  const [offset, setOffset] = useState(plain(plan?.counter_call_offset ?? 0));
  // Avance de l'ordre : réglage de la société, jours (ou unités relevées), ou part du cycle écoulée (horizon d'appel de SAP).
  const [lead, setLead] = useState<Lead>(plan?.call_horizon_pct != null ? "percent" : plan?.call_horizon_days != null ? "own" : "company");
  const [percent, setPercent] = useState(String(plan?.call_horizon_pct ?? 80));
  const [wait, setWait] = useState(plan?.wait_previous === true);

  const [nonWorking, setNonWorking] = useState<NonWorkingDay>(plan?.non_working_day ?? "keep");
  const [group, setGroup] = useState(String(plan?.group_days ?? 0));

  const called = Boolean(plan && plan.calls.length > 0);
  const locked = calledCycles(plan);
  const counters = points.filter((p) => p.kind === "counter" && p.equipment_id === equipment && p.active);
  const usable = compatibleStrategies(strategies, kind);
  const chosen = usable.find((s) => s.id === strategy);
  const lists = applicableTaskLists(engineering.data?.task_lists ?? [], equipment);
  const checks = planCycleChecks(cycles, lists);
  const byCounter = kind === "counter";
  const elapsed = parseAmount(percent);
  const percentReady = elapsed !== null && Number.isInteger(elapsed) && elapsed >= 0 && elapsed <= 100;
  const companyDays = setup.settings.default_call_horizon_days ?? 14;
  const leadDays = lead === "own" ? parseAmount(horizon) : companyDays;
  // Regrouper n'a de sens qu'entre plusieurs cycles calendaires à rythme fixe, sans attendre l'ordre précédent.
  const canGroup = !byCounter && scheduling === "fixed" && cycles.length > 1;
  const groupMax = groupLimit(cycles);
  const groupDays = canGroup && !wait ? parseAmount(group) : 0;
  const groupReady = groupDays !== null && Number.isInteger(groupDays) && groupDays >= 0 && groupDays <= groupMax;
  const ready = groupReady && cyclesReady(cycles, kind) && (lead !== "percent" || percentReady) && (lead !== "own" || byCounter || leadDays !== null);

  const update = (i: number, part: Partial<PlanCycleDraft>) => setCycles((all) => all.map((c, n) => (n === i ? { ...c, ...part } : c)));
  /** Un seul cycle garde le libellé simple ; les suivants portent leur numéro. */
  const numbered = (base: string, i: number) => (i === 0 ? base : `${base} ${i + 1}`);
  const suffix = (i: number) => (i === 0 ? "" : `-${i}`);
  const pickStrategy = (id: string) => {
    const s = usable.find((x) => x.id === id);
    setStrategy(id);
    setCycles(s ? s.packages.map((p) => ({ label: p.label, interval: plain(p.interval_value), unit: s.unit, task_list_code: "" })) : [EMPTY_CYCLE]);
  };

  // Calendrier du plan : seul ce qui fait bouger les dates part au calcul (ni nom, ni dépôt ; la gamme
  // seulement si son poste de travail décide du jour des travaux).
  const timing = {
    call_horizon_pct: lead === "percent" ? elapsed : null,
    ...(byCounter ? { counter_call_offset: parseAmount(offset) ?? 0 } : { call_horizon_days: lead === "own" ? parseAmount(horizon) : null }),
    wait_previous: scheduling === "fixed" && wait,
    ...(byCounter ? {} : { non_working_day: nonWorking, group_days: groupDays }),
    // Une fois le plan appelé, départ et mode de calcul ne changent plus : ils ne sont même pas envoyés.
    ...(called ? {} : { scheduling, ...(byCounter ? { start_counter: parseAmount(startCounter) ?? 0 } : { start_date: start }) }),
  };
  const forecast = ready && equipment && (byCounter ? plan || point : start)
    ? { ...(plan ? { id: plan.id } : { kind, equipment_id: equipment, ...(byCounter ? { point_id: point } : {}) }), ...timing,
      cycles: cyclesInput(cycles, kind).map(({ task_list_code, ...c }) => (byCounter || nonWorking === "keep" ? c : { ...c, task_list_code })) } : null;
  const submit = (schedule: boolean) => onSubmit({
    ...(plan ? { id: plan.id, expected_version: plan.version }
      : { equipment_id: equipment, kind, ...(byCounter ? { point_id: point } : {}), ...(chosen ? { strategy_id: chosen.id } : {}),
        status: schedule ? "active" : "inactive" }),
    name, priority, warehouse_id: warehouse || null, cycles: cyclesInput(cycles, kind), ...timing,
  }, schedule);

  /** La gamme créée ici est libérée tout de suite : un plan n'applique qu'une gamme libérée. */
  const createList = async (cycle: number, data: Record<string, unknown>) => {
    const saved = await run("save_task_list", data) as { task_list?: MaintenanceTaskList } | null;
    if (!saved?.task_list) return;
    const { id, code, version } = saved.task_list;
    const done = await run("release_task_list", { id, expected_version: version }, tr("maintenance:plan.list_created", { code }));
    if (done) update(cycle, { task_list_code: code });
    setNewList(null);
  };
  const canCreateList = setup.permissions["maintenance.engineering"] === true && Boolean(setup.equipment.find((e) => e.id === equipment));

  return <><FormDialog title={plan ? tr("maintenance:plan.edit_title", { code: plan.code }) : tr("maintenance:preventive.nouveau_plan_de_maintenance")}
    busy={busy} onClose={onClose}
    canSubmit={Boolean(equipment && name.trim() && ready && (!byCounter || plan || point) && (!checks.parts || warehouse))}
    onSubmit={() => submit(!plan)} submitLabel={plan ? undefined : tr("maintenance:plan.save_and_schedule")}
    secondary={plan ? undefined : { label: tr("maintenance:plan.save_only"), onClick: () => submit(false) }}
    aside={<PlanForecastSection tenantId={tenantId} prefix="eam-plan" data={forecast}
      unit={plan?.point_unit ?? counters.find((p) => p.id === point)?.unit}
      note={plan ? undefined : tr("maintenance:plan.forecast_help")} />}>
    {plan ? <p className="text-sm text-muted-foreground">{plan.equipment_code} — {plan.equipment_name}</p> : <>
      <FieldSelect id="eam-plan-equipment" label={tr("maintenance:preventive.equipement")} value={equipment}
        onChange={(v) => { setEquipment(v); setPoint(""); setCycles((all) => all.map((c) => ({ ...c, task_list_code: "" }))); }}
        options={described.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
      {described.length < setup.equipment.length && <p className="text-xs text-muted-foreground">{tr("maintenance:plan.described_only")}</p>}
      <CodeField id="eam-plan-code" />
    </>}
    <TextField id="eam-plan-name" label={tr("maintenance:preventive.nom")} value={name} onChange={setName} required />
    {!plan && <>
      <FieldSelect id="eam-plan-kind" label={tr("maintenance:preventive.declenchement")} value={kind}
        onChange={(v) => { setKind(v as "time" | "counter"); setStrategy(""); setCycles([EMPTY_CYCLE]); }}
        options={[{ value: "time", label: tr("maintenance:messages.calendaire") }, { value: "counter", label: tr("maintenance:messages.compteur") }]} />
      <FieldSelect id="eam-plan-strategy" label={tr("maintenance:preventive.strategie")} value={strategy} onChange={pickStrategy}
        placeholder={tr("maintenance:plan.no_strategy")} options={usable.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))} />
      {chosen && <p className="text-xs text-muted-foreground">{tr("maintenance:preventive.cycles_copies_de_la_strategie")} {chosen.packages
        .map((p) => tr("maintenance:tpl.every", { label: p.label, value: formatNumber(Number(p.interval_value)), unit: CYCLE_UNIT_LABEL[chosen.unit] })).join(" ; ")}</p>}
      {byCounter && <>
        <FieldSelect id="eam-plan-point" label={tr("maintenance:preventive.compteur")} value={point} onChange={setPoint} placeholder="—"
          options={counters.map((p) => ({ value: p.id, label: `${p.code} — ${p.label} (${p.unit})` }))} />
        {counters.length === 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:preventive.creez_d_abord_un_point_de_type_compteur_sur_cet")}</p>}
      </>}
    </>}
    {byCounter
      ? <TextField id="eam-plan-start-counter" label={tr("maintenance:preventive.compteur_de_depart")} value={startCounter} onChange={setStartCounter} disabled={called} />
      : <TextField id="eam-plan-start" label={tr("maintenance:preventive.debut")} type="date" value={start} onChange={setStart} required disabled={called} />}

    <fieldset className="min-w-0 space-y-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{tr("maintenance:plan.cycles")}</legend>
      {cycles.map((c, i) => {
        const fixed = Boolean(chosen) || Boolean(c.id && locked.has(c.id));
        const orphan = c.task_list_code !== "" && Boolean(engineering.data) && !lists.some((t) => t.code === c.task_list_code);
        return <div key={c.id ?? `new-${i}`} className={`grid gap-3 sm:grid-cols-2 ${i > 0 ? "border-t pt-3" : ""}`} data-testid="eam-plan-cycle">
          {fixed
            ? <p className="text-sm sm:col-span-2">{tr("maintenance:tpl.every", { label: c.label, value: c.interval, unit: CYCLE_UNIT_LABEL[c.unit] })}</p>
            : <>
              <TextField id={`eam-plan-interval${suffix(i)}`} value={c.interval} onChange={(v) => update(i, { interval: v })} required
                label={numbered(byCounter ? tr("maintenance:preventive.intervalle_unites_du_compteur") : tr("maintenance:preventive.intervalle"), i)} />
              {!byCounter && <FieldSelect id={`eam-plan-unit${suffix(i)}`} label={numbered(tr("maintenance:preventive.unite"), i)} value={c.unit}
                onChange={(v) => update(i, { unit: v as CycleUnit })} options={(["day", "week", "month"] as const).map((u) => ({ value: u, label: CYCLE_UNIT_LABEL[u] }))} />}
            </>}
          <div className="min-w-0 space-y-1 sm:col-span-2"><FieldSelect id={`eam-plan-list${suffix(i)}`} label={numbered(tr("maintenance:plan.task_list"), i)}
            value={c.task_list_code} onChange={(v) => update(i, { task_list_code: v })} placeholder={tr("maintenance:plan.no_task_list")}
            options={[...(orphan ? [{ value: c.task_list_code, label: tr("maintenance:plan.list_unavailable", { code: c.task_list_code }) }] : []),
              ...lists.map((t) => ({ value: t.code, label: `${t.code} — ${t.name}${t.class_code ? ` (${t.class_code})` : ""}` }))]} />
            {canCreateList && <Button type="button" size="sm" variant="link" className="h-auto p-0 max-md:min-h-11" onClick={() => setNewList(i)}>{numbered(tr("maintenance:plan.new_list"), i)}</Button>}</div>
          {!fixed && cycles.length > 1 && <Button type="button" size="sm" variant="ghost" className="justify-self-start"
            onClick={() => setCycles((all) => all.filter((_, n) => n !== i))}>{tr("maintenance:plan.remove_cycle", { n: i + 1 })}</Button>}
        </div>;
      })}
      {!chosen && <Button type="button" size="sm" variant="outline" disabled={cycles.length >= 50}
        onClick={() => setCycles((all) => [...all, EMPTY_CYCLE])}>{tr("maintenance:plan.add_cycle")}</Button>}
      {locked.size > 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:plan.cycle_locked")}</p>}
      <p className="text-xs text-muted-foreground">{tr("maintenance:plan.task_list_help")}</p>
      {checks.withoutList && <p className="text-xs text-muted-foreground" data-testid="eam-plan-no-list">{tr("maintenance:plan.no_list_warning")}</p>}
      {engineering.error && <p role="alert" className="text-xs text-destructive">{engineering.error.message}</p>}
    </fieldset>
    <FieldSelect id="eam-plan-warehouse" label={`${tr("maintenance:plan.warehouse")}${checks.parts ? " *" : ""}`} value={warehouse} onChange={setWarehouse}
      placeholder="—" options={setup.warehouses.map((w) => ({ value: w.id, label: w.name }))} />
    {checks.parts && !warehouse && <p className="text-xs text-destructive">{tr("maintenance:plan.warehouse_required")}</p>}
    <FieldSelect id="eam-plan-lead" label={tr("maintenance:plan.horizon")} value={byCounter && lead === "company" ? "own" : lead} onChange={(v) => setLead(v as Lead)}
      options={[...(byCounter ? [] : [{ value: "company", label: tr("maintenance:plan.lead_company", { n: companyDays }) }]),
        { value: "own", label: tr(byCounter ? "maintenance:plan.lead_units" : "maintenance:plan.lead_days") },
        { value: "percent", label: tr("maintenance:plan.lead_percent") }]} />
    {lead === "percent" ? <>
      <TextField id="eam-plan-percent" type="number" min="0" value={percent} onChange={setPercent} required label={tr("maintenance:plan.percent_field")} />
      <p className={`text-xs ${percentReady ? "text-muted-foreground" : "text-destructive"}`}>{tr("maintenance:plan.percent_help")}</p></>
      : byCounter ? <TextField id="eam-plan-offset" label={tr("maintenance:plan.offset_field")} value={offset} onChange={setOffset} />
        : lead === "own" && <TextField id="eam-plan-horizon" type="number" min="0" value={horizon} onChange={setHorizon} required label={tr("maintenance:plan.horizon_field")} />}
    {!byCounter && lead !== "percent" && leadDays !== null && leadExceedsCycle(cycles, leadDays) &&
      <p className="text-xs text-muted-foreground" data-testid="eam-plan-lead-capped">{tr("maintenance:plan.lead_capped")}</p>}
    <FieldSelect id="eam-plan-scheduling" label={tr("maintenance:preventive.echeance_suivante_calculee")} value={scheduling} onChange={setScheduling} disabled={called}
      options={[{ value: "fixed", label: tr("maintenance:messages.sur_un_rythme_fixe") }, { value: "from_completion", label: tr("maintenance:messages.depuis_la_realisation_precedente") }]} />
    {called && <p className="text-xs text-muted-foreground">{tr("maintenance:plan.start_locked")}</p>}
    {scheduling === "fixed" && <div className="space-y-1">
      <div className="flex items-center gap-2 max-md:min-h-11"><Switch id="eam-plan-wait" checked={wait} onCheckedChange={setWait} aria-describedby="eam-plan-wait-help" />
        <Label htmlFor="eam-plan-wait">{tr("maintenance:plan.wait_previous")}</Label></div>
      <p id="eam-plan-wait-help" className="text-xs text-muted-foreground">{tr("maintenance:plan.wait_help")}</p></div>}
    {!byCounter && <div className="space-y-1">
      <FieldSelect id="eam-plan-non-working" label={tr("maintenance:plan.non_working")} value={nonWorking} onChange={(v) => setNonWorking(v as NonWorkingDay)}
        options={(["keep", "before", "after"] as const).map((v) => ({ value: v, label: tr(`maintenance:plan.nwd_${v}`) }))} />
      {nonWorking !== "keep" && <p className="text-xs text-muted-foreground">{tr("maintenance:plan.nwd_help")}</p>}</div>}
    {canGroup && <div className="space-y-1">
      <TextField id="eam-plan-group" type="number" min="0" label={tr("maintenance:plan.group_field")} value={wait ? "0" : group} onChange={setGroup} disabled={wait} />
      <p className={`text-xs ${groupReady || !cyclesReady(cycles, kind) ? "text-muted-foreground" : "text-destructive"}`} data-testid="eam-plan-group-help">{wait ? tr("maintenance:plan.group_wait")
        : groupReady || !cyclesReady(cycles, kind) ? tr("maintenance:plan.group_help") : tr("maintenance:plan.group_limit", { n: groupMax })}</p></div>}
    <FieldSelect id="eam-plan-priority" label={tr("maintenance:preventive.priorite_des_ordres")} value={priority} onChange={setPriority}
      options={Object.entries(PRIORITY_LABEL).map(([v, l]) => ({ value: v, label: l }))} />
  </FormDialog>
  {newList !== null && <TaskListDialog setup={setup} centers={(engineering.data?.work_centers ?? []).filter((c) => c.active)} list={null} busy={saving} submitLabel={tr("maintenance:plan.create_and_use")}
    equipmentId={(setup.equipment.find((e) => e.id === equipment)?.object_version ?? 0) > 0 ? equipment : undefined}
    onClose={() => setNewList(null)} onSubmit={(data) => { void createList(newList, data); }} />}</>;
}
