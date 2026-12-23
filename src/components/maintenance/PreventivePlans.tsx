import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { PlanDialog } from "@/components/maintenance/PreventivePlanForm";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { ListToolbar, useListFilter } from "@/components/maintenance/common/lists";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  CYCLE_UNIT_LABEL, PRIORITY_LABEL, callSkippable,
  type CycleUnit, type MaintenancePlan, type MaintenancePlanCall, type MaintenancePoint, type MaintenanceSetup, type MaintenanceStrategy,
} from "@/lib/maintenance";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { usePaged } from "@/components/maintenance/common/lists";

const PLAN_STATUS_LABEL: Record<string, string> = lazyValue(() => ({ active: tr("maintenance:labels.plan_status.active"), inactive: tr("maintenance:labels.plan_status.inactive"), draft: tr("maintenance:labels.plan_status.draft") }));
const CALL_STATUS_LABEL: Record<string, string> = lazyValue(() => ({ called: tr("maintenance:labels.call_status.called"), completed: tr("maintenance:labels.call_status.completed"), skipped: tr("maintenance:labels.call_status.skipped") }));

const link = "text-primary underline-offset-2 hover:underline";
const every = (c: { interval_value: number; unit: CycleUnit }) => `${formatNumber(Number(c.interval_value))} ${CYCLE_UNIT_LABEL[c.unit]}`;
const counter = (value: number | null | undefined, unit: string | null) => `${formatNumber(Number(value ?? 0))} ${unit ?? ""}`.trim();
/** Échéance d'un appel : date, ou valeur du compteur avec son unité. */
const due = (d: { due_date?: string | null; due_counter?: number | null }, unit: string | null) =>
  d.due_date ? formatDate(d.due_date) : counter(d.due_counter, unit);

function nextDue(plan: MaintenancePlan): string {
  if (plan.status !== "active") return tr("maintenance:plan.none_suspended");
  const next = plan.next ?? [];
  const known = next.filter((n) => !n.waiting_completion)
    .sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? "") || Number(a.due_counter ?? 0) - Number(b.due_counter ?? 0))[0];
  if (known) return due(known, plan.point_unit);
  return next.length ? tr("maintenance:plan.waiting") : "—";
}

/** Plans de maintenance : liste filtrée, création et modification, détail avec tout l'historique des appels. */
export function PlansCard({ tenantId, setup, plans, points, strategies }: {
  tenantId: string; setup: MaintenanceSetup; plans: MaintenancePlan[]; points: MaintenancePoint[]; strategies: MaintenanceStrategy[];
}) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState<MaintenancePlan | "new" | null>(null);
  const [filter, toolbar] = useListFilter();
  const can = setup.permissions["maintenance.preventive"] === true;
  const term = (filter.search ?? "").trim().toLocaleLowerCase();
  const shown = plans.filter((p) => (!filter.status || p.status === filter.status)
    && (!term || [p.code, p.name, p.equipment_code, p.equipment_name, p.strategy_code].some((v) => v?.toLocaleLowerCase().includes(term))));
  // Le plan ouvert est dans l'adresse : après avoir suivi le lien d'un ordre, « Précédent » y revient.
  const open = (id: string | null) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (id) next.set("plan", id); else next.delete("plan");
    return next;
  });
  const grid = useGrid<MaintenancePlan>("plans", [
    { key: "code", label: tr("maintenance:preventive.code"), kind: "primary", text: (p) => p.code, cell: (p) => <><button type="button" className={`${link} font-mono text-xs`} onClick={() => open(p.id)}
              aria-label={tr("maintenance:plan.open", { code: p.code })}>{p.code}</button></> },
    { key: "name", label: tr("maintenance:preventive.plan"), wide: true, text: (p) => p.name, cell: (p) => <>{p.name}{p.kind === "counter" && p.point_code &&
              <div className="text-xs text-muted-foreground">{tr("maintenance:preventive.compteur")} {p.point_code} : {p.current_counter !== null
                ? counter(p.current_counter, p.point_unit) : tr("maintenance:preventive.aucun_releve_2")}</div>}</> },
    { key: "equipment", label: tr("maintenance:preventive.equipement"), text: (p) => p.equipment_code, cell: (p) => <>{p.equipment_code}</> },
    { key: "cycle", label: tr("maintenance:preventive.cycle"), text: (p) => p.cycles.map(every).join(" + "), cell: (p) => <>{p.cycles.map(every).join(" + ")}{p.scheduling === "from_completion" ? tr("maintenance:preventive.depuis_realisation") : ""}
              <div className="text-xs text-muted-foreground">{tr("maintenance:plan.next")} : {nextDue(p)}</div></> },
    { key: "status", label: tr("maintenance:preventive.statut"), wide: true, filter: "values", text: (p) => PLAN_STATUS_LABEL[p.status] ?? p.status, cell: (p) => <>{PLAN_STATUS_LABEL[p.status] ?? p.status}
              {p.last_call_error && <div className="text-xs text-destructive" data-testid="eam-plan-error">
                {tr("maintenance:audit.plan_error")} : {p.last_call_error}</div>}</> },
    { key: "calls", label: tr("maintenance:preventive.derniers_appels"), wide: true, cellClassName: "text-xs", cell: (p) => <>{p.calls.slice(0, 3).map((c) => <div key={c.id}>
              {due(c, p.point_unit)} · {CALL_STATUS_LABEL[c.status] ?? c.status}{c.order_number ? ` · ${c.order_number}` : ""}</div>)}
              {p.calls.length > 3 && <button type="button" className={link} onClick={() => open(p.id)}>{tr("maintenance:plan.all_calls", { n: p.calls.length })}</button>}
              {p.calls.length === 0 && <span className="text-muted-foreground">{tr("maintenance:preventive.aucun")}</span>}</> },
  ], shown);
  const selected = plans.find((p) => p.id === params.get("plan"));

  const schedule = async (plan?: MaintenancePlan) => {
    const reply = await run("run_scheduling", plan ? { plan_id: plan.id } : {});
    if (!reply) return;
    const calls = (reply.calls as unknown[] | undefined)?.length ?? 0;
    // V401 (M-03) : un plan en échec n'arrête plus les autres ; il est signalé ici et sur sa ligne.
    const failures = ((reply.failures as { plan_id: string; plan_code: string; error: string }[] | undefined) ?? [])
      .filter((f) => !plan || f.plan_id === plan.id);
    if (calls > 0) toast.success(tr("maintenance:tpl.preventive_created", { n: calls }));
    else if (failures.length === 0) toast.success(tr("maintenance:messages.aucune_echeance_a_appeler"));
    if (failures.length > 0) toast.warning(`${tr("maintenance:audit.failures_title")} : ${failures.map((f) => `${f.plan_code} (${f.error})`).join(" ; ")}`);
  };

  const pagedGridRows = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:preventive.plans_de_maintenance")}</CardTitle>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!can || busy} onClick={() => schedule()}>{tr("maintenance:preventive.lancer_la_planification")}</Button>
        <Button disabled={!can || setup.equipment.length === 0} onClick={() => setForm("new")}>{tr("maintenance:preventive.nouveau_plan")}</Button>
      </div>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {plans.length > 0 && <ListToolbar prefix="eam-plans" state={toolbar} shown={shown.length} total={plans.length}
        statuses={["active", "inactive"].map((value) => ({ value, label: PLAN_STATUS_LABEL[value] }))} />}
      <GridStatus grid={grid} />
      {pagedGridRows.search}
      <Table aria-label={tr("maintenance:preventive.plans_de_maintenance")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {pagedGridRows.rows.map((p) => <TableRow key={p.id}>{grid.cells(p)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {shown.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {plans.length === 0 ? tr("maintenance:preventive.aucun_plan_creez_en_un_pour_generer_des_ordres") : tr("maintenance:plan.no_match")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedGridRows.bar}
    </CardContent>
    {selected && !form && <PlanPanel plan={selected} setup={setup} canEdit={can} busy={busy} onClose={() => open(null)} onEdit={() => setForm(selected)}
      onRetry={() => schedule(selected)} onRun={async (action, data, done) => Boolean(await run(action, data, done))} />}
    {form && <PlanDialog tenantId={tenantId} setup={setup} plan={form === "new" ? null : form} points={points} strategies={strategies} busy={busy}
      onClose={() => setForm(null)}
      onSubmit={async (d) => { if (await run("save_plan", d, tr("maintenance:messages.plan_enregistre"))) setForm(null); }} />}
  </Card>;
}

const HISTORY_PAGE = 15;

function PlanPanel({ plan, setup, canEdit, busy, onClose, onEdit, onRetry, onRun }: {
  plan: MaintenancePlan; setup: MaintenanceSetup; canEdit: boolean; busy: boolean; onClose: () => void; onEdit: () => void; onRetry: () => void;
  onRun: (action: "save_plan" | "skip_call", data: Record<string, unknown>, done: string) => Promise<boolean>;
}) {
  const [skipping, setSkipping] = useState<MaintenancePlanCall | null>(null);
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState(HISTORY_PAGE);
  const active = plan.status === "active";
  const byCounter = plan.kind === "counter";
  const unit = plan.point_unit;
  const done = plan.calls.filter((c) => c.status === "completed" && c.completed_on)
    .sort((a, b) => b.completed_on!.localeCompare(a.completed_on!))[0];
  const warehouse = setup.warehouses.find((w) => w.id === plan.warehouse_id)?.name;
  const facts: [string, string][] = [
    [tr("maintenance:preventive.equipement"), `${plan.equipment_code} — ${plan.equipment_name}`],
    [tr("maintenance:preventive.statut"), PLAN_STATUS_LABEL[plan.status] ?? plan.status],
    [tr("maintenance:plan.next"), nextDue(plan)],
    [tr("maintenance:plan.last_done"), done ? formatDate(done.completed_on) : "—"],
    [tr("maintenance:preventive.echeance_suivante_calculee"), plan.scheduling === "from_completion"
      ? tr("maintenance:messages.depuis_la_realisation_precedente") : tr("maintenance:messages.sur_un_rythme_fixe")],
    [tr("maintenance:plan.start"), byCounter ? counter(plan.start_counter, unit) : formatDate(plan.start_date)],
    [tr("maintenance:plan.horizon"), byCounter ? counter(plan.counter_call_offset, unit)
      : tr(plan.call_horizon_days == null ? "maintenance:plan.horizon_inherited" : "maintenance:plan.horizon_own",
        { n: plan.call_horizon_days ?? setup.settings.default_call_horizon_days ?? 14 })],
  ];
  if (byCounter) facts.push([tr("maintenance:preventive.compteur"), `${plan.point_code} : ${plan.current_counter !== null
    ? counter(plan.current_counter, unit) : tr("maintenance:preventive.aucun_releve_2")}`]);
  if (plan.strategy_code) facts.push([tr("maintenance:preventive.strategie"), plan.strategy_code]);
  facts.push([tr("maintenance:plan.warehouse"), warehouse ?? "—"], [tr("maintenance:preventive.priorite_des_ordres"), PRIORITY_LABEL[plan.priority ?? "medium"]]);

  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto" data-testid="eam-plan-panel">
    <DialogHeader><DialogTitle>{plan.code} — {plan.name}</DialogTitle></DialogHeader>
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap gap-2">
        <Button disabled={!canEdit || busy} onClick={onEdit}>{tr("maintenance:plan.edit")}</Button>
        <Button variant="outline" disabled={!canEdit || busy} onClick={() => onRun("save_plan",
          { id: plan.id, expected_version: plan.version, status: active ? "inactive" : "active" },
          active ? tr("maintenance:plan.suspended") : tr("maintenance:plan.resumed"))}>{active ? tr("maintenance:plan.suspend") : tr("maintenance:plan.resume")}</Button>
      </div>
      {plan.last_call_error && <div role="alert" className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm">
        <p className="text-destructive">{tr("maintenance:audit.plan_error")} : {plan.last_call_error}</p>
        <Button size="sm" variant="outline" disabled={!canEdit || busy || !active} onClick={onRetry}>{tr("maintenance:plan.retry")}</Button>
      </div>}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {facts.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <Section title={tr("maintenance:plan.cycles")}>
        <LinesTable label={tr("maintenance:plan.cycles")} empty="—" columns={[
          { label: tr("maintenance:preventive.libelle"), primary: true }, { label: tr("maintenance:preventive.intervalle") },
          { label: tr("maintenance:plan.task_list") }, { label: tr("maintenance:plan.next") }]}
          rows={plan.cycles.map((c) => {
            const next = active ? plan.next?.find((n) => n.cycle_id === c.id) : undefined;
            return { key: c.id, cells: [c.label, every(c), c.task_list_code ?? tr("maintenance:plan.no_task_list"),
              !next ? "—" : next.waiting_completion ? tr("maintenance:plan.waiting") : due(next, unit)] };
          })} />
      </Section>
      <Section title={tr("maintenance:plan.history", { n: plan.calls.length })}>
        <LinesTable testId="eam-plan-history" label={tr("maintenance:plan.history", { n: plan.calls.length })} empty={tr("maintenance:plan.no_call")} columns={[
          { label: tr("maintenance:preventive.echeance"), primary: true, whole: true }, { label: tr("maintenance:preventive.statut") },
          { label: tr("maintenance:plan.order"), whole: true }, { label: tr("maintenance:plan.done_on"), whole: true },
          { label: tr("maintenance:preventive.motif"), wide: true }, { label: tr("maintenance:preventive.actions"), wide: true }]}
          rows={plan.calls.slice(0, shown).map((c) => ({ key: c.id, cells: [
            due(c, unit),
            <MaintenanceStatus status={c.status} label={CALL_STATUS_LABEL[c.status] ?? c.status} />,
            c.work_order_id ? <Link className={link} to={`/maintenance/transactions?tab=orders&order=${c.work_order_id}`}>{c.order_number}</Link> : null,
            c.status === "completed" ? <>{formatDate(c.completed_on)}{c.completed_counter != null &&
              <div className="text-xs text-muted-foreground">{counter(c.completed_counter, unit)}</div>}</> : null,
            c.skip_reason ?? null,
            callSkippable(c) && canEdit ? <Button size="sm" variant="outline" disabled={busy} onClick={() => { setSkipping(c); setReason(""); }}
              aria-label={tr("maintenance:plan.skip_named", { due: due(c, unit) })}>{tr("maintenance:plan.skip")}</Button> : null] }))} />
        {plan.calls.length > shown && <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + HISTORY_PAGE)}>
          {tr("maintenance:plan.more", { n: plan.calls.length - shown })}</Button>}
      </Section>
    </div>
    {skipping && <FormDialog title={tr("maintenance:plan.skip_named", { due: due(skipping, unit) })} busy={busy} canSubmit={reason.trim() !== ""}
      submitLabel={tr("maintenance:plan.skip_confirm")} onClose={() => setSkipping(null)}
      onSubmit={async () => { if (await onRun("skip_call", { id: skipping.id, reason: reason.trim() }, tr("maintenance:plan.skipped"))) setSkipping(null); }}>
      <p className="text-sm text-muted-foreground">{skipping.order_number
        ? tr("maintenance:plan.skip_help_order", { number: skipping.order_number }) : tr("maintenance:plan.skip_help")}</p>
      <TextField id="eam-skip-reason" label={tr("maintenance:preventive.motif")} value={reason} onChange={setReason} required />
    </FormDialog>}
  </DialogContent></Dialog>;
}
