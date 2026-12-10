import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  ORDER_STATUS_LABEL, baselineShift,
  type MaintenanceBaseline, type MaintenanceBaselineDetail,
} from "@/lib/maintenance";

type Run = (action: "create_baseline", data: Record<string, unknown>, done: string) => Promise<unknown>;

/**
 * Références de planning (V233) : photographie immuable des ordres planifiés sur une période (dates et charge). La
 * comparaison montre, ordre par ordre, le décalage depuis la référence et les ordres ajoutés depuis.
 */
export function BaselinesCard({ tenantId, baselines, from, to, canPlan, busy, run }: {
  tenantId: string; baselines: MaintenanceBaseline[]; from: string; to: string; canPlan: boolean; busy: boolean; run: Run;
}) {
  const [creating, setCreating] = useState(false);
  const [comparing, setComparing] = useState<MaintenanceBaseline | null>(null);
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>Références de planning</CardTitle>
      <Button variant="outline" disabled={!canPlan} onClick={() => setCreating(true)}>Figer le planning</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <Table>
        <TableHeader><TableRow><TableHead>Nom</TableHead><TableHead>Période</TableHead><TableHead className="text-right">Ordres</TableHead>
          <TableHead>Figée par</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
        <TableBody>
          {baselines.map((b) => <TableRow key={b.id}>
            <TableCell>{b.name}</TableCell><TableCell>{formatDate(b.period_from)} → {formatDate(b.period_to)}</TableCell>
            <TableCell className="text-right">{b.orders}</TableCell>
            <TableCell>{b.created_by_name}, {formatDate(b.created_at)}</TableCell>
            <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => setComparing(b)}>Comparer</Button></TableCell>
          </TableRow>)}
          {baselines.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">
            Aucune référence : figez le planning pour suivre ses écarts.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {creating && <CreateDialog from={from} to={to} busy={busy} onClose={() => setCreating(false)}
      onSubmit={async (d) => { if (await run("create_baseline", d, "Planning figé")) setCreating(false); }} />}
    {comparing && <CompareDialog tenantId={tenantId} baseline={comparing} onClose={() => setComparing(null)} />}
  </Card>;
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
          <div className="overflow-x-auto"><Table data-testid="eam-baseline-items">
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
