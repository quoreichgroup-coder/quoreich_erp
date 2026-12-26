import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useAuth } from "@/contexts/AuthContext";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  BASELINE_STATUS_LABEL, ORDER_STATUS_LABEL, baselineDecision, baselineShift,
  type MaintenanceBaseline, type MaintenanceBaselineDetail,
  personName,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
type Run = (action: "create_baseline" | "decide_baseline", data: Record<string, unknown>, done: string) => Promise<unknown>;

/**
 * Références de planning (V268) : photographie immuable des ordres planifiés sur une période (dates et charge). La
 * comparaison montre, ordre par ordre, le décalage depuis la référence et les ordres ajoutés depuis. Depuis V270, quand
 * la société l'exige, une référence attend d'être approuvée (ou refusée avec motif) par un détenteur du droit.
 */
export function BaselinesCard({ tenantId, baselines, from, to, canPlan, busy, run, permissions, secondPerson }: {
  tenantId: string; baselines: MaintenanceBaseline[]; from: string; to: string; canPlan: boolean; busy: boolean; run: Run;
  permissions: Record<string, boolean>; secondPerson: boolean;
}) {
  const { user } = useAuth();
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<MaintenanceBaseline | null>(null);
  const [comparing, setComparing] = useState<MaintenanceBaseline | null>(null);
  const grid = useGrid<MaintenanceBaseline>("baselines", [
    { key: "name", label: tr("maintenance:baselines.nom_2"), kind: "primary", text: (b) => b.name, cell: (b) => <>{b.name}</> },
    { key: "period", label: tr("maintenance:baselines.periode"), text: (b) => `${formatDate(b.period_from)} → ${formatDate(b.period_to)}`, sort: (b) => b.period_from, cell: (b) => <>{formatDate(b.period_from)} → {formatDate(b.period_to)}</> },
    { key: "orders", label: tr("maintenance:baselines.ordres"), text: (b) => String(b.orders), sort: (b) => Number(b.orders), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (b) => <>{b.orders}</> },
    { key: "frozen", label: tr("maintenance:baselines.figee_par"), text: (b) => `${personName(b.created_by_name)}, ${formatDate(b.created_at)}`, sort: (b) => b.created_at, cell: (b) => <>{personName(b.created_by_name)}, {formatDate(b.created_at)}</> },
    { key: "state", label: tr("maintenance:baselines.etat"), cell: (b) => <><DecisionState b={b} /></> },
    { key: "actions", label: tr("maintenance:baselines.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "md:text-right", cell: (b) => <><div className="flex flex-wrap justify-end gap-2">
        <DecisionButtons b={b} decision={baselineDecision(b, user?.id, permissions, secondPerson)} busy={busy}
        onApprove={() => run("decide_baseline", { id: b.id, approve: true }, tr("maintenance:messages.planning_fige_approuve"))}
        onReject={() => setRejecting(b)} />
        <Button size="sm" variant="outline" onClick={() => setComparing(b)}>{tr("maintenance:baselines.comparer")}</Button></div></> },
  ], baselines);
  const pagedBaselines = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:baselines.references_de_planning")}</CardTitle>
      <Button variant="outline" disabled={!canPlan} onClick={() => setCreating(true)}>{tr("maintenance:baselines.figer_le_planning")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <GridStatus grid={grid} />
      {pagedBaselines.search}
      <Table aria-label={tr("maintenance:baselines.references_de_planning")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {pagedBaselines.rows.map((b) => <TableRow key={b.id}>{grid.cells(b)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {baselines.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {tr("maintenance:baselines.aucune_reference_figez_le_planning_pour_suivre")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedBaselines.bar}
    </CardContent>
    {creating && <CreateDialog from={from} to={to} busy={busy} onClose={() => setCreating(false)}
      onSubmit={async (d) => { if (await run("create_baseline", d, tr("maintenance:messages.planning_fige"))) setCreating(false); }} />}
    {rejecting && <RejectDialog name={rejecting.name} busy={busy} onClose={() => setRejecting(null)}
      onSubmit={async (comment) => {
        if (await run("decide_baseline", { id: rejecting.id, approve: false, comment }, tr("maintenance:messages.planning_fige_refuse"))) setRejecting(null);
      }} />}
    {comparing && <CompareDialog tenantId={tenantId} baseline={comparing} onClose={() => setComparing(null)} />}
  </Card>;
}

function DecisionState({ b }: { b: MaintenanceBaseline }) {
  const status = b.status ?? "approved";
  return <div>
    <MaintenanceStatus status={status} label={BASELINE_STATUS_LABEL[status]} />
    {b.decided_by_name && status !== "pending" && <div className="text-xs text-muted-foreground">
      {personName(b.decided_by_name)}{b.decided_at ? `, ${formatDate(b.decided_at)}` : ""}</div>}
    {b.decision_comment && <div className="text-xs text-muted-foreground">{tr("maintenance:baselines.motif")} {b.decision_comment}</div>}
  </div>;
}

function DecisionButtons({ b, decision, busy, onApprove, onReject }: {
  b: MaintenanceBaseline; decision: { allowed: boolean; reason: string | null }; busy: boolean;
  onApprove: () => void; onReject: () => void;
}) {
  if ((b.status ?? "approved") !== "pending") return null;
  if (!decision.allowed) return <span className="self-center text-xs text-muted-foreground">{decision.reason}</span>;
  return <>
    <Button size="sm" disabled={busy} onClick={onApprove}>{tr("maintenance:baselines.approuver")}</Button>
    <Button size="sm" variant="outline" disabled={busy} onClick={onReject}>{tr("maintenance:baselines.refuser")}</Button>
  </>;
}

function RejectDialog({ name, busy, onClose, onSubmit }: { name: string; busy: boolean; onClose: () => void; onSubmit: (c: string) => void }) {
  const [comment, setComment] = useState("");
  return <FormDialog title={tr("maintenance:tpl.reject_named", { name })} busy={busy} canSubmit={Boolean(comment.trim())} onClose={onClose}
    onSubmit={() => onSubmit(comment.trim())}>
    <TextField id="eam-baseline-reject" label={tr("maintenance:baselines.motif_du_refus")} value={comment} onChange={setComment} />
  </FormDialog>;
}

function CreateDialog({ from, to, busy, onClose, onSubmit }: {
  from: string; to: string; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [name, setName] = useState("");
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  return <FormDialog title={tr("maintenance:baselines.figer_le_planning")} busy={busy} canSubmit={Boolean(name.trim() && start && end && end >= start)} onClose={onClose}
    onSubmit={() => onSubmit({ name, period_from: start, period_to: end })}>
    <p className="text-sm text-muted-foreground">{tr("maintenance:baselines.les_ordres_dont_le_debut_tombe_dans_la_periode")}</p>
    <TextField id="eam-baseline-name" label={tr("maintenance:baselines.nom")} value={name} onChange={setName} />
    <TextField id="eam-baseline-from" label={tr("maintenance:baselines.du")} type="date" value={start} onChange={setStart} />
    <TextField id="eam-baseline-to" label={tr("maintenance:baselines.au")} type="date" value={end} onChange={setEnd} />
  </FormDialog>;
}

function CompareDialog({ tenantId, baseline, onClose }: { tenantId: string; baseline: MaintenanceBaseline; onClose: () => void }) {
  const detail = useMaintenanceRead<MaintenanceBaselineDetail>(tenantId, "read_baseline", { id: baseline.id });
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
      <DialogHeader><DialogTitle>{tr("maintenance:baselines.ecarts_a_la_reference_2")} {baseline.name} {tr("maintenance:baselines.texte")}</DialogTitle></DialogHeader>
      {detail.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:baselines.chargement")}</p>
        : detail.error || !detail.data ? <p role="alert" className="text-sm text-destructive">{detail.error?.message}</p>
        : <div className="space-y-4">
          <div className="overflow-x-auto"><Table aria-label={tr("maintenance:baselines.ecarts_a_la_reference")} data-testid="eam-baseline-items" mobileColumns={[{ label: tr("maintenance:baselines.ordre"), kind: "primary" }, { label: tr("maintenance:baselines.prevu_reference") }, { label: tr("maintenance:baselines.prevu_actuel") }, { label: tr("maintenance:baselines.ecart") }, { label: tr("maintenance:baselines.statut") }, { label: tr("maintenance:baselines.charge_figee") }, { label: tr("maintenance:load.actual_hours") }, { label: tr("maintenance:load.actual_days") }]}>
            <TableHeader><TableRow><TableHead>{tr("maintenance:baselines.ordre")}</TableHead><TableHead>{tr("maintenance:baselines.prevu_reference")}</TableHead><TableHead>{tr("maintenance:baselines.prevu_actuel")}</TableHead>
              <TableHead>{tr("maintenance:baselines.ecart")}</TableHead><TableHead>{tr("maintenance:baselines.statut")}</TableHead><TableHead className="md:text-right">{tr("maintenance:baselines.charge_figee")}</TableHead>
              <TableHead className="md:text-right">{tr("maintenance:load.actual_hours")}</TableHead><TableHead>{tr("maintenance:load.actual_days")}</TableHead></TableRow></TableHeader>
            <TableBody>
              {detail.data.items.map((i) => <TableRow key={i.work_order_id}>
                <TableCell className="font-mono text-xs">{i.number}</TableCell>
                <TableCell>{formatDate(i.baseline_start)}</TableCell><TableCell>{formatDate(i.current_start)}</TableCell>
                <TableCell className={i.shift_days ? "font-semibold" : ""}>{baselineShift(i)}</TableCell>
                <TableCell>{ORDER_STATUS_LABEL[i.current_status] ?? i.current_status}</TableCell>
                <TableCell className="md:text-right">{formatHours(i.baseline_hours)}</TableCell>
                <TableCell className="md:text-right">{formatHours(i.actual_hours ?? 0)}</TableCell>
                <TableCell>{!i.actual_start ? "—" : i.actual_end === i.actual_start ? formatDate(i.actual_start)
                  : `${formatDate(i.actual_start)} → ${formatDate(i.actual_end ?? null)}`}</TableCell>
              </TableRow>)}
              {detail.data.items.length > 0 && <TableRow className="font-semibold">
                <TableCell colSpan={5}>{tr("maintenance:load.total")}</TableCell>
                <TableCell className="md:text-right">{formatHours(detail.data.items.reduce((s, i) => s + Number(i.baseline_hours), 0))}</TableCell>
                <TableCell className="md:text-right">{formatHours(detail.data.items.reduce((s, i) => s + Number(i.actual_hours ?? 0), 0))}</TableCell><TableCell />
              </TableRow>}
            </TableBody>
          </Table></div>
          <div>
            <h3 className="text-sm font-semibold">{tr("maintenance:baselines.ordres_ajoutes_depuis_la_reference")}</h3>
            <ul className="text-sm" data-testid="eam-baseline-added">
              {detail.data.added.map((a) => <li key={a.number}>{a.number} — {formatDate(a.planned_start)}</li>)}
              {detail.data.added.length === 0 && <li className="text-muted-foreground">{tr("maintenance:baselines.aucun")}</li>}
            </ul>
          </div>
        </div>}
    </DialogContent>
  </Dialog>;
}
