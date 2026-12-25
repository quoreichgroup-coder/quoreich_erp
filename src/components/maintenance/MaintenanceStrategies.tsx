import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { CodeField, FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { CYCLE_UNIT_LABEL, parseAmount, type CycleUnit, type MaintenanceStrategy } from "@/lib/maintenance";
import { formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
import { usePaged } from "@/components/maintenance/common/lists";
/**
 * Stratégies de maintenance (V267) : une unité (jour, semaine, mois ou compteur) et des packages (A tous les 3 mois,
 * B tous les 12…). Un plan qui cite la stratégie reçoit ses packages comme cycles ; code et unité ne changent plus.
 */
export function StrategiesCard({ strategies, canEdit, busy, onSave }: {
  strategies: MaintenanceStrategy[]; canEdit: boolean; busy: boolean; onSave: (d: Record<string, unknown>) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState<MaintenanceStrategy | "new" | null>(null);
  const pagedStrategies = usePaged(strategies);
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:strategies.strategies")}</CardTitle>
      <Button variant="outline" disabled={!canEdit} onClick={() => setEditing("new")}>{tr("maintenance:strategies.nouvelle_strategie")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {pagedStrategies.search}
      <Table aria-label={tr("maintenance:strategies.strategies")} mobileColumns={[{ label: tr("maintenance:strategies.code_2"), kind: "primary" }, { label: tr("maintenance:strategies.nom_2") }, { label: tr("maintenance:strategies.packages") }, { label: tr("maintenance:strategies.etat") }, { label: tr("maintenance:strategies.actions"), kind: "actions" }]}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:strategies.code_2")}</TableHead><TableHead>{tr("maintenance:strategies.nom_2")}</TableHead><TableHead>{tr("maintenance:strategies.packages")}</TableHead>
          <TableHead>{tr("maintenance:strategies.etat")}</TableHead><TableHead className="md:text-right">{tr("maintenance:strategies.actions")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {pagedStrategies.rows.map((s) => <TableRow key={s.id}>
            <TableCell className="font-mono text-xs">{s.code}</TableCell><TableCell>{s.name}</TableCell>
            <TableCell className="text-xs">{s.packages.map((p) => `${p.code} ${p.label} : ${formatNumber(Number(p.interval_value))} ${CYCLE_UNIT_LABEL[s.unit]}`).join(" ; ") || "—"}</TableCell>
            <TableCell><Badge variant="outline">{s.active ? tr("maintenance:strategies.active") : tr("maintenance:strategies.inactive")}</Badge></TableCell>
            <TableCell className="md:text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(s)}>{tr("maintenance:strategies.modifier")}</Button></TableCell>
          </TableRow>)}
          {strategies.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">
            {tr("maintenance:strategies.aucune_strategie_un_plan_peut_aussi_porter_un")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedStrategies.bar}
    </CardContent>
    {editing && <StrategyDialog item={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await onSave(d)) setEditing(null); }} />}
  </Card>;
}

function StrategyDialog({ item, busy, onClose, onSubmit }: {
  item: MaintenanceStrategy | null; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [unit, setUnit] = useState<CycleUnit>(item?.unit ?? "month");
  const [active, setActive] = useState(item?.active ?? true);
  const [rows, setRows] = useState(item?.packages.map((p) => ({ code: p.code, label: p.label, interval: String(p.interval_value) }))
    ?? [{ code: "P1", label: "", interval: "" }]);
  // Le repère d'un package se déduit : le premier « P » suivi d'un numéro libre.
  const nextCode = () => { let n = rows.length + 1; while (rows.some((r) => r.code.toUpperCase() === `P${n}`)) n += 1; return `P${n}`; };
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const valid = name.trim() && rows.length > 0 && rows.every((r) => r.label.trim() && (parseAmount(r.interval) ?? 0) > 0);
  return <FormDialog title={item ? tr("maintenance:tpl.strategy_code", { code: item.code }) : tr("maintenance:strategies.nouvelle_strategie")} busy={busy} canSubmit={Boolean(valid)} onClose={onClose}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : { unit }), name, active,
      packages: rows.map((r) => ({ code: r.code, label: r.label.trim(), interval_value: parseAmount(r.interval) })),
    })}>
    <CodeField id="eam-strategy-code" code={item?.code} />
    <TextField id="eam-strategy-name" label={tr("maintenance:strategies.nom")} value={name} onChange={setName} />
    <FieldSelect id="eam-strategy-unit" label={tr("maintenance:strategies.unite")} value={unit} onChange={(v) => setUnit(v as CycleUnit)} disabled={Boolean(item)}
      options={(["day", "week", "month", "counter"] as const).map((u) => ({ value: u, label: CYCLE_UNIT_LABEL[u] }))} />
    <div className="flex items-center gap-2"><Switch id="eam-strategy-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-strategy-active">{tr("maintenance:strategies.active")}</Label></div>
    <h3 className="text-sm font-semibold">{tr("maintenance:strategies.packages")}</h3>
    {rows.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[6rem_1fr_7rem_auto] sm:items-end">
      <div className="space-y-1 self-start"><span className="text-sm font-medium">{tr("maintenance:tpl.package_n", { n: i + 1 })}</span><p className="flex h-10 items-center font-mono text-sm">{r.code}</p></div>
      <TextField id={`eam-pkg-label-${i}`} label={tr("maintenance:strategies.libelle")} value={r.label} onChange={(v) => set(i, { label: v })} />
      <TextField id={`eam-pkg-interval-${i}`} label={tr("maintenance:strategies.intervalle")} value={r.interval} onChange={(v) => set(i, { interval: v })} />
      <Button size="sm" variant="ghost" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>{tr("maintenance:strategies.retirer")}</Button>
    </div>)}
    <Button size="sm" variant="outline" onClick={() => setRows([...rows, { code: nextCode(), label: "", interval: "" }])}>{tr("maintenance:strategies.ajouter_un_package")}</Button>
  </FormDialog>;
}
