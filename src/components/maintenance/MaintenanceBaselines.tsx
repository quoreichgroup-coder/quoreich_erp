import { useState } from "react";
import { Badge } from "@/components/ui/badge";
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
} from "@/lib/maintenance";

type Run = (action: "create_baseline" | "decide_baseline", data: Record<string, unknown>, done: string) => Promise<unknown>;

/**
 * Références de planning (V253) : photographie immuable des ordres planifiés sur une période (dates et charge). La
 * comparaison montre, ordre par ordre, le décalage depuis la référence et les ordres ajoutés depuis. Depuis V255, quand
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
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>Références de planning</CardTitle>
      <Button variant="outline" disabled={!canPlan} onClick={() => setCreating(true)}>Figer le planning</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <Table aria-label="Références de planning">
        <TableHeader><TableRow><TableHead>Nom</TableHead><TableHead>Période</TableHead><TableHead className="text-right">Ordres</TableHead>
          <TableHead>Figée par</TableHead><TableHead>État</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
        <TableBody>
          {baselines.map((b) => <TableRow key={b.id}>
            <TableCell>{b.name}</TableCell><TableCell>{formatDate(b.period_from)} → {formatDate(b.period_to)}</TableCell>
            <TableCell className="text-right">{b.orders}</TableCell>
            <TableCell>{b.created_by_name}, {formatDate(b.created_at)}</TableCell>
            <TableCell><DecisionState b={b} /></TableCell>
            <TableCell className="text-right"><div className="flex flex-wrap justify-end gap-2">
              <DecisionButtons b={b} decision={baselineDecision(b, user?.id, permissions, secondPerson)} busy={busy}
                onApprove={() => run("decide_baseline", { id: b.id, approve: true }, "Planning figé approuvé")}
                onReject={() => setRejecting(b)} />
              <Button size="sm" variant="outline" onClick={() => setComparing(b)}>Comparer</Button></div></TableCell>
          </TableRow>)}
          {baselines.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
            Aucune référence : figez le planning pour suivre ses écarts.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {creating && <CreateDialog from={from} to={to} busy={busy} onClose={() => setCreating(false)}
      onSubmit={async (d) => { if (await run("create_baseline", d, "Planning figé")) setCreating(false); }} />}
    {rejecting && <RejectDialog name={rejecting.name} busy={busy} onClose={() => setRejecting(null)}
      onSubmit={async (comment) => {
        if (await run("decide_baseline", { id: rejecting.id, approve: false, comment }, "Planning figé refusé")) setRejecting(null);
      }} />}
    {comparing && <CompareDialog tenantId={tenantId} baseline={comparing} onClose={() => setComparing(null)} />}
  </Card>;
}

function DecisionState({ b }: { b: MaintenanceBaseline }) {
  const status = b.status ?? "approved";
  return <div>
    <Badge variant={status === "rejected" ? "destructive" : status === "pending" ? "outline" : "secondary"}>{BASELINE_STATUS_LABEL[status]}</Badge>
    {b.decided_by_name && status !== "pending" && <div className="text-xs text-muted-foreground">
      {b.decided_by_name}{b.decided_at ? `, ${formatDate(b.decided_at)}` : ""}</div>}
    {b.decision_comment && <div className="text-xs text-muted-foreground">Motif : {b.decision_comment}</div>}
  </div>;
}

function DecisionButtons({ b, decision, busy, onApprove, onReject }: {
  b: MaintenanceBaseline; decision: { allowed: boolean; reason: string | null }; busy: boolean;
  onApprove: () => void; onReject: () => void;
}) {
  if ((b.status ?? "approved") !== "pending") return null;
  if (!decision.allowed) return <span className="self-center text-xs text-muted-foreground">{decision.reason}</span>;
  return <>
    <Button size="sm" disabled={busy} onClick={onApprove}>Approuver</Button>
    <Button size="sm" variant="outline" disabled={busy} onClick={onReject}>Refuser</Button>
  </>;
}

function RejectDialog({ name, busy, onClose, onSubmit }: { name: string; busy: boolean; onClose: () => void; onSubmit: (c: string) => void }) {
  const [comment, setComment] = useState("");
  return <FormDialog title={`Refuser « ${name} »`} busy={busy} canSubmit={Boolean(comment.trim())} onClose={onClose}
    onSubmit={() => onSubmit(comment.trim())}>
    <TextField id="eam-baseline-reject" label="Motif du refus *" value={comment} onChange={setComment} />
  </FormDialog>;
}

function CreateDialog({ from, to, busy, onClose, onSubmit }: {
  from: string; to: string; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [name, setName] = useState("");
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  return <FormDialog title="Figer le planning" busy={busy} canSubmit={Boolean(name.trim() && start && end && end >= start)} onClose={onClose}
    onSubmit={() => onSubmit({ name, period_from: start, period_to: end })}>
    <p className="text-sm text-muted-foreground">Les ordres dont le début tombe dans la période sont photographiés ; la référence ne change plus.</p>
    <TextField id="eam-baseline-name" label="Nom *" value={name} onChange={setName} />
    <TextField id="eam-baseline-from" label="Du *" type="date" value={start} onChange={setStart} />
    <TextField id="eam-baseline-to" label="Au *" type="date" value={end} onChange={setEnd} />
  </FormDialog>;
}

function CompareDialog({ tenantId, baseline, onClose }: { tenantId: string; baseline: MaintenanceBaseline; onClose: () => void }) {
  const detail = useMaintenanceRead<MaintenanceBaselineDetail>(tenantId, "read_baseline", { id: baseline.id });
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
    <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
      <DialogHeader><DialogTitle>Écarts à la référence « {baseline.name} »</DialogTitle></DialogHeader>
      {detail.isPending ? <p className="text-sm text-muted-foreground">Chargement…</p>
        : detail.error || !detail.data ? <p role="alert" className="text-sm text-destructive">{detail.error?.message}</p>
        : <div className="space-y-4">
          <div className="overflow-x-auto"><Table aria-label="Écarts à la référence" data-testid="eam-baseline-items">
            <TableHeader><TableRow><TableHead>Ordre</TableHead><TableHead>Prévu (référence)</TableHead><TableHead>Prévu (actuel)</TableHead>
              <TableHead>Écart</TableHead><TableHead>Statut</TableHead><TableHead className="text-right">Charge figée</TableHead></TableRow></TableHeader>
            <TableBody>
              {detail.data.items.map((i) => <TableRow key={i.work_order_id}>
                <TableCell className="font-mono text-xs">{i.number}</TableCell>
                <TableCell>{formatDate(i.baseline_start)}</TableCell><TableCell>{formatDate(i.current_start)}</TableCell>
                <TableCell className={i.shift_days ? "font-semibold" : ""}>{baselineShift(i)}</TableCell>
                <TableCell>{ORDER_STATUS_LABEL[i.current_status] ?? i.current_status}</TableCell>
                <TableCell className="text-right">{formatHours(i.baseline_hours)}</TableCell>
              </TableRow>)}
            </TableBody>
          </Table></div>
          <div>
            <h3 className="text-sm font-semibold">Ordres ajoutés depuis la référence</h3>
            <ul className="text-sm" data-testid="eam-baseline-added">
              {detail.data.added.map((a) => <li key={a.number}>{a.number} — {formatDate(a.planned_start)}</li>)}
              {detail.data.added.length === 0 && <li className="text-muted-foreground">Aucun.</li>}
            </ul>
          </div>
        </div>}
    </DialogContent>
  </Dialog>;
}
