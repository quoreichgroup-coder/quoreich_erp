import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { CYCLE_UNIT_LABEL, parseAmount, type CycleUnit, type MaintenanceStrategy } from "@/lib/maintenance";
import { formatNumber } from "@/lib/locale-format";

/**
 * Stratégies de maintenance (V252) : une unité (jour, semaine, mois ou compteur) et des packages (A tous les 3 mois,
 * B tous les 12…). Un plan qui cite la stratégie reçoit ses packages comme cycles ; code et unité ne changent plus.
 */
export function StrategiesCard({ strategies, canEdit, busy, onSave }: {
  strategies: MaintenanceStrategy[]; canEdit: boolean; busy: boolean; onSave: (d: Record<string, unknown>) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState<MaintenanceStrategy | "new" | null>(null);
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle>Stratégies</CardTitle>
      <Button variant="outline" disabled={!canEdit} onClick={() => setEditing("new")}>Nouvelle stratégie</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <Table aria-label="Stratégies">
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Nom</TableHead><TableHead>Packages</TableHead>
          <TableHead>État</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
        <TableBody>
          {strategies.map((s) => <TableRow key={s.id}>
            <TableCell className="font-mono text-xs">{s.code}</TableCell><TableCell>{s.name}</TableCell>
            <TableCell className="text-xs">{s.packages.map((p) => `${p.code} ${p.label} : ${formatNumber(Number(p.interval_value))} ${CYCLE_UNIT_LABEL[s.unit]}`).join(" ; ") || "—"}</TableCell>
            <TableCell><Badge variant="outline">{s.active ? "Active" : "Inactive"}</Badge></TableCell>
            <TableCell className="text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(s)}>Modifier</Button></TableCell>
          </TableRow>)}
          {strategies.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">
            Aucune stratégie : un plan peut aussi porter un cycle unique.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <StrategyDialog item={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await onSave(d)) setEditing(null); }} />}
  </Card>;
}

function StrategyDialog({ item, busy, onClose, onSubmit }: {
  item: MaintenanceStrategy | null; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(item?.code ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [unit, setUnit] = useState<CycleUnit>(item?.unit ?? "month");
  const [active, setActive] = useState(item?.active ?? true);
  const [rows, setRows] = useState(item?.packages.map((p) => ({ code: p.code, label: p.label, interval: String(p.interval_value) }))
    ?? [{ code: "", label: "", interval: "" }]);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const valid = code.trim() && name.trim() && rows.length > 0 && rows.every((r) => r.code.trim() && r.label.trim() && (parseAmount(r.interval) ?? 0) > 0);
  return <FormDialog title={item ? `Stratégie ${item.code}` : "Nouvelle stratégie"} busy={busy} canSubmit={Boolean(valid)} onClose={onClose}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : { code, unit }), name, active,
      packages: rows.map((r) => ({ code: r.code.trim(), label: r.label.trim(), interval_value: parseAmount(r.interval) })),
    })}>
    <TextField id="eam-strategy-code" label="Code *" value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-strategy-name" label="Nom *" value={name} onChange={setName} />
    <FieldSelect id="eam-strategy-unit" label="Unité" value={unit} onChange={(v) => setUnit(v as CycleUnit)} disabled={Boolean(item)}
      options={(["day", "week", "month", "counter"] as const).map((u) => ({ value: u, label: CYCLE_UNIT_LABEL[u] }))} />
    <div className="flex items-center gap-2"><Switch id="eam-strategy-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-strategy-active">Active</Label></div>
    <h3 className="text-sm font-semibold">Packages</h3>
    {rows.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[6rem_1fr_7rem_auto] sm:items-end">
      <TextField id={`eam-pkg-code-${i}`} label={`Package ${i + 1} *`} value={r.code} onChange={(v) => set(i, { code: v })} />
      <TextField id={`eam-pkg-label-${i}`} label="Libellé" value={r.label} onChange={(v) => set(i, { label: v })} />
      <TextField id={`eam-pkg-interval-${i}`} label="Intervalle" value={r.interval} onChange={(v) => set(i, { interval: v })} />
      <Button size="sm" variant="ghost" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Retirer</Button>
    </div>)}
    <Button size="sm" variant="outline" onClick={() => setRows([...rows, { code: "", label: "", interval: "" }])}>Ajouter un package</Button>
  </FormDialog>;
}
