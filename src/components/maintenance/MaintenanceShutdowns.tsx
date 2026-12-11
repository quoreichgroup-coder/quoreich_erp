import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatDate } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import {
  SHUTDOWN_STATUS_LABEL, groupableOrders,
  type MaintenancePlanningOrder, type MaintenanceSetup, type MaintenanceShutdown, type ShutdownStatus,
} from "@/lib/maintenance";

type Run = (action: "save_shutdown" | "group_shutdown", data: Record<string, unknown>, done: string) => Promise<unknown>;

/**
 * Arrêts planifiés (V253) : fenêtres datées, éventuellement sur un emplacement, où l'on regroupe les ordres qui exigent
 * l'arrêt de l'équipement. La base refuse un ordre prévu hors de la fenêtre (le report reste motivé) et une fenêtre
 * raccourcie qui laisserait un ordre dehors ; annuler l'arrêt détache ses ordres ouverts.
 */
export function ShutdownsCard({ setup, shutdowns, orders, canPlan, busy, run }: {
  setup: MaintenanceSetup; shutdowns: MaintenanceShutdown[]; orders: MaintenancePlanningOrder[]; canPlan: boolean; busy: boolean; run: Run;
}) {
  const [editing, setEditing] = useState<MaintenanceShutdown | "new" | null>(null);
  const [grouping, setGrouping] = useState<MaintenanceShutdown | null>(null);
  const open = (s: MaintenanceShutdown) => s.status === "planned" || s.status === "in_progress";
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>Arrêts planifiés</CardTitle>
      <Button disabled={!canPlan} onClick={() => setEditing("new")}>Nouvel arrêt</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <Table aria-label="Arrêts planifiés">
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Nom</TableHead><TableHead>Du</TableHead><TableHead>Au</TableHead>
          <TableHead>Statut</TableHead><TableHead className="text-right">Ordres</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
        <TableBody>
          {shutdowns.map((s) => <TableRow key={s.id}>
            <TableCell className="font-mono text-xs">{s.code}</TableCell><TableCell>{s.name}</TableCell>
            <TableCell>{formatDate(s.start_date)}</TableCell><TableCell>{formatDate(s.end_date)}</TableCell>
            <TableCell><Badge variant="outline">{SHUTDOWN_STATUS_LABEL[s.status]}</Badge></TableCell>
            <TableCell className="text-right">{s.orders}</TableCell>
            <TableCell className="space-x-1 whitespace-nowrap text-right">
              <Button size="sm" variant="outline" disabled={!canPlan || !open(s)} onClick={() => setGrouping(s)}>Regrouper des ordres</Button>
              <Button size="sm" variant="ghost" disabled={!canPlan || !open(s)} onClick={() => setEditing(s)}>Modifier</Button>
            </TableCell>
          </TableRow>)}
          {shutdowns.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Aucun arrêt planifié.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <ShutdownDialog setup={setup} item={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("save_shutdown", d, "Arrêt enregistré")) setEditing(null); }} />}
    {grouping && <GroupDialog shutdown={grouping} orders={groupableOrders(orders, grouping)} busy={busy} onClose={() => setGrouping(null)}
      onSubmit={async (ids) => {
        const list = orders.filter((o) => ids.includes(o.id)).map((o) => ({ id: o.id, expected_version: o.version }));
        if (await run("group_shutdown", { shutdown_id: grouping.id, orders: list }, "Ordres regroupés dans l'arrêt")) setGrouping(null);
      }} />}
  </Card>;
}

function ShutdownDialog({ setup, item, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; item: MaintenanceShutdown | null; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(item?.code ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [location, setLocation] = useState(item?.functional_location_id ?? "");
  const [start, setStart] = useState(item?.start_date ?? "");
  const [end, setEnd] = useState(item?.end_date ?? "");
  const [status, setStatus] = useState<ShutdownStatus>(item?.status ?? "planned");
  const [notes, setNotes] = useState(item?.notes ?? "");
  return <FormDialog title={item ? `Arrêt ${item.code}` : "Nouvel arrêt"} busy={busy}
    canSubmit={Boolean(code.trim() && name.trim() && start && end && end >= start)} onClose={onClose}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version, status } : { code }),
      name, functional_location_id: location || null, start_date: start, end_date: end, notes: notes.trim() || null,
    })}>
    <TextField id="eam-shutdown-code" label="Code *" value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-shutdown-name" label="Nom *" value={name} onChange={setName} />
    <FieldSelect id="eam-shutdown-location" label="Emplacement fonctionnel" value={location} onChange={setLocation} placeholder="—"
      options={setup.locations.map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
    <TextField id="eam-shutdown-start" label="Début *" type="date" value={start} onChange={setStart} />
    <TextField id="eam-shutdown-end" label="Fin *" type="date" value={end} onChange={setEnd} />
    {item && <FieldSelect id="eam-shutdown-status" label="Statut" value={status} onChange={(v) => setStatus(v as ShutdownStatus)}
      options={Object.entries(SHUTDOWN_STATUS_LABEL).map(([value, label]) => ({ value, label }))} />}
    {status === "cancelled" && item?.status !== "cancelled" && <p className="text-xs text-muted-foreground">
      Annuler l'arrêt détache ses ordres encore ouverts.</p>}
    <TextField id="eam-shutdown-notes" label="Notes" value={notes} onChange={setNotes} />
  </FormDialog>;
}

function GroupDialog({ shutdown, orders, busy, onClose, onSubmit }: {
  shutdown: MaintenanceShutdown; orders: MaintenancePlanningOrder[]; busy: boolean; onClose: () => void; onSubmit: (ids: string[]) => void;
}) {
  const [chosen, setChosen] = useState<string[]>(() => orders.filter((o) => o.requires_shutdown).map((o) => o.id));
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  return <FormDialog title={`Regrouper dans ${shutdown.code}`} busy={busy} canSubmit={chosen.length > 0} onClose={onClose}
    onSubmit={() => onSubmit(chosen)}>
    <p className="text-sm text-muted-foreground">Ordres brouillon ou libérés, sans arrêt, prévus du {formatDate(shutdown.start_date)} au{" "}
      {formatDate(shutdown.end_date)} ou sans date (ils prendront le début de l'arrêt).</p>
    {orders.length === 0 ? <p className="text-sm">Aucun ordre à regrouper sur la fenêtre affichée.</p>
      : <ul className="space-y-2" data-testid="eam-shutdown-orders">
        {orders.map((o) => <li key={o.id} className="flex items-center gap-2">
          <input type="checkbox" id={`eam-group-${o.id}`} className="h-5 w-5" checked={chosen.includes(o.id)} onChange={() => toggle(o.id)} />
          <label htmlFor={`eam-group-${o.id}`} className="text-sm">{o.number} — {o.title}
            {o.requires_shutdown && <span className="text-muted-foreground"> (exige l'arrêt)</span>}</label>
        </li>)}
      </ul>}
  </FormDialog>;
}
