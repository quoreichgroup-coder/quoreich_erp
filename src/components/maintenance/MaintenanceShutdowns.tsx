import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatDate } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import {
  SHUTDOWN_STATUS_LABEL, groupableOrders,
  type MaintenancePlanningOrder, type MaintenanceSetup, type MaintenanceShutdown, type ShutdownStatus,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
type Run = (action: "save_shutdown" | "group_shutdown", data: Record<string, unknown>, done: string) => Promise<unknown>;

/**
 * Arrêts planifiés (V268) : fenêtres datées, éventuellement sur un emplacement, où l'on regroupe les ordres qui exigent
 * l'arrêt de l'équipement. La base refuse un ordre prévu hors de la fenêtre (le report reste motivé) et une fenêtre
 * raccourcie qui laisserait un ordre dehors ; annuler l'arrêt détache ses ordres ouverts.
 */
export function ShutdownsCard({ setup, shutdowns, orders, canPlan, busy, run }: {
  setup: MaintenanceSetup; shutdowns: MaintenanceShutdown[]; orders: MaintenancePlanningOrder[]; canPlan: boolean; busy: boolean; run: Run;
}) {
  const [editing, setEditing] = useState<MaintenanceShutdown | "new" | null>(null);
  const [grouping, setGrouping] = useState<MaintenanceShutdown | null>(null);
  const open = (s: MaintenanceShutdown) => s.status === "planned" || s.status === "in_progress";
  const grid = useGrid<MaintenanceShutdown>("shutdowns", [
    { key: "code", label: tr("maintenance:shutdowns.code_2"), kind: "primary", text: (s) => s.code, cellClassName: "font-mono text-xs", cell: (s) => <>{s.code}</> },
    { key: "name", label: tr("maintenance:shutdowns.nom_2"), text: (s) => s.name, cell: (s) => <>{s.name}</> },
    { key: "start", label: tr("maintenance:shutdowns.du"), text: (s) => formatDate(s.start_date), sort: (s) => s.start_date, cell: (s) => <>{formatDate(s.start_date)}</> },
    { key: "end", label: tr("maintenance:shutdowns.au"), text: (s) => formatDate(s.end_date), sort: (s) => s.end_date, cell: (s) => <>{formatDate(s.end_date)}</> },
    { key: "status", label: tr("maintenance:shutdowns.statut"), filter: "values", text: (s) => SHUTDOWN_STATUS_LABEL[s.status], cell: (s) => <><MaintenanceStatus status={s.status} label={SHUTDOWN_STATUS_LABEL[s.status]} /></> },
    { key: "orders", label: tr("maintenance:shutdowns.ordres"), text: (s) => String(s.orders), sort: (s) => Number(s.orders), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (s) => <>{s.orders}</> },
    { key: "actions", label: tr("maintenance:shutdowns.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "space-x-1 whitespace-nowrap md:text-right", cell: (s) => <><Button size="sm" variant="outline" disabled={!canPlan || !open(s)} onClick={() => setGrouping(s)}>{tr("maintenance:shutdowns.regrouper_des_ordres")}</Button>
        <Button size="sm" variant="ghost" disabled={!canPlan || !open(s)} onClick={() => setEditing(s)}>{tr("maintenance:shutdowns.modifier")}</Button></> },
  ], shutdowns);
  const pagedShutdowns = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:shutdowns.arrets_planifies")}</CardTitle>
      <Button disabled={!canPlan} onClick={() => setEditing("new")}>{tr("maintenance:shutdowns.nouvel_arret")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <GridStatus grid={grid} />
      {pagedShutdowns.search}
      <Table aria-label={tr("maintenance:shutdowns.arrets_planifies")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {pagedShutdowns.rows.map((s) => <TableRow key={s.id}>{grid.cells(s)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {shutdowns.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:shutdowns.aucun_arret_planifie")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedShutdowns.bar}
    </CardContent>
    {editing && <ShutdownDialog setup={setup} item={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("save_shutdown", d, tr("maintenance:messages.arret_enregistre"))) setEditing(null); }} />}
    {grouping && <GroupDialog shutdown={grouping} orders={groupableOrders(orders, grouping)} busy={busy} onClose={() => setGrouping(null)}
      onSubmit={async (ids) => {
        const list = orders.filter((o) => ids.includes(o.id)).map((o) => ({ id: o.id, expected_version: o.version }));
        if (await run("group_shutdown", { shutdown_id: grouping.id, orders: list }, tr("maintenance:messages.ordres_regroupes_dans_l_arret"))) setGrouping(null);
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
  return <FormDialog title={item ? tr("maintenance:tpl.shutdown_code", { code: item.code }) : tr("maintenance:shutdowns.nouvel_arret")} busy={busy}
    canSubmit={Boolean(code.trim() && name.trim() && start && end && end >= start)} onClose={onClose}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version, status } : { code }),
      name, functional_location_id: location || null, start_date: start, end_date: end, notes: notes.trim() || null,
    })}>
    <TextField id="eam-shutdown-code" label={tr("maintenance:shutdowns.code")} value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-shutdown-name" label={tr("maintenance:shutdowns.nom")} value={name} onChange={setName} />
    <FieldSelect id="eam-shutdown-location" label={tr("maintenance:shutdowns.emplacement_fonctionnel")} value={location} onChange={setLocation} placeholder="—"
      options={setup.locations.map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
    <TextField id="eam-shutdown-start" label={tr("maintenance:shutdowns.debut")} type="date" value={start} onChange={setStart} />
    <TextField id="eam-shutdown-end" label={tr("maintenance:shutdowns.fin")} type="date" value={end} onChange={setEnd} />
    {item && <FieldSelect id="eam-shutdown-status" label={tr("maintenance:shutdowns.statut")} value={status} onChange={(v) => setStatus(v as ShutdownStatus)}
      options={Object.entries(SHUTDOWN_STATUS_LABEL).map(([value, label]) => ({ value, label }))} />}
    {status === "cancelled" && item?.status !== "cancelled" && <p className="text-xs text-muted-foreground">
      {tr("maintenance:shutdowns.annuler_l_arret_detache_ses_ordres_encore")}</p>}
    <TextField id="eam-shutdown-notes" label={tr("maintenance:shutdowns.notes")} value={notes} onChange={setNotes} />
  </FormDialog>;
}

function GroupDialog({ shutdown, orders, busy, onClose, onSubmit }: {
  shutdown: MaintenanceShutdown; orders: MaintenancePlanningOrder[]; busy: boolean; onClose: () => void; onSubmit: (ids: string[]) => void;
}) {
  const [chosen, setChosen] = useState<string[]>(() => orders.filter((o) => o.requires_shutdown).map((o) => o.id));
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  return <FormDialog title={tr("maintenance:tpl.group_in", { code: shutdown.code })} busy={busy} canSubmit={chosen.length > 0} onClose={onClose}
    onSubmit={() => onSubmit(chosen)}>
    <p className="text-sm text-muted-foreground">{tr("maintenance:shutdowns.ordres_brouillon_ou_liberes_sans_arret_prevus_du")} {formatDate(shutdown.start_date)} au{" "}
      {formatDate(shutdown.end_date)} {tr("maintenance:shutdowns.ou_sans_date_ils_prendront_le_debut_de_l_arret")}</p>
    {orders.length === 0 ? <p className="text-sm">{tr("maintenance:shutdowns.aucun_ordre_a_regrouper_sur_la_fenetre_affichee")}</p>
      : <ul className="space-y-2" data-testid="eam-shutdown-orders">
        {orders.map((o) => <li key={o.id} className="flex items-center gap-2">
          <input type="checkbox" id={`eam-group-${o.id}`} className="h-5 w-5" checked={chosen.includes(o.id)} onChange={() => toggle(o.id)} />
          <label htmlFor={`eam-group-${o.id}`} className="text-sm">{o.number} — {o.title}
            {o.requires_shutdown && <span className="text-muted-foreground"> {tr("maintenance:shutdowns.exige_l_arret")}</span>}</label>
        </li>)}
      </ul>}
  </FormDialog>;
}
