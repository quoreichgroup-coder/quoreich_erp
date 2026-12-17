import { useState } from "react";
import { Attachments } from "@/components/Attachments";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  TASK_LIST_STATUS_LABEL, applicableTaskLists, parseAmount,
  type MaintenanceEngineering, type MaintenanceOrder, type MaintenanceOrderCheck, type MaintenanceSetup, type MaintenanceTaskList,
} from "@/lib/maintenance";

/**
 * Gammes (V266) : une gamme en préparation se modifie, se libère (la version libérée précédente devient obsolète), puis
 * ne change plus — on en crée une nouvelle version. Un ordre reçoit la version libérée : opérations, contrôles et pièces.
 */
export function TaskListsTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const engineering = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering");
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<MaintenanceTaskList | "new" | null>(null);
  const canEdit = setup.permissions["maintenance.engineering"] === true;
  const lists = engineering.data?.task_lists ?? [];
  const centers = (engineering.data?.work_centers ?? []).filter((c) => c.active);
  const base = (t: MaintenanceTaskList) => ({ id: t.id, expected_version: t.version });
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>Gammes d'entretien</CardTitle>
      <Button disabled={!canEdit} onClick={() => setEditing("new")}>Nouvelle gamme</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {engineering.error && <p role="alert" className="text-sm text-destructive">{engineering.error.message}</p>}
      <Table aria-label="Gammes d'entretien">
        <TableHeader><TableRow>
          <TableHead>Code</TableHead><TableHead>Nom</TableHead><TableHead>Portée</TableHead><TableHead>Opérations</TableHead>
          <TableHead>État</TableHead><TableHead className="text-right">Actions</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {lists.map((t) => <TableRow key={t.id}>
            <TableCell className="font-mono text-xs">{t.code} v{t.revision}</TableCell>
            <TableCell>{t.name}</TableCell>
            <TableCell>{t.kind === "specific" ? `${t.equipment_code} — ${t.equipment_name}` : t.class_code ? `Classe ${t.class_code}` : "Générique"}</TableCell>
            <TableCell>{t.operations.length} · {formatHours(t.planned_hours)} · {t.operations.reduce((n, o) => n + o.checks.length, 0)} contrôle(s)</TableCell>
            <TableCell><Badge variant="outline">{TASK_LIST_STATUS_LABEL[t.status]}</Badge></TableCell>
            <TableCell className="space-x-1 whitespace-nowrap text-right">
              {t.status === "draft" && <>
                <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(t)}>Modifier</Button>
                <Button size="sm" disabled={!canEdit || busy || t.operations.length === 0}
                  onClick={() => run("release_task_list", base(t), "Gamme libérée")}>Libérer</Button>
              </>}
              {t.status === "released" && !lists.some((x) => x.code === t.code && x.status === "draft") &&
                <Button size="sm" variant="outline" disabled={!canEdit || busy}
                  onClick={() => run("new_task_list_revision", base(t), "Nouvelle version créée")}>Nouvelle version</Button>}
            </TableCell>
          </TableRow>)}
          {!engineering.isPending && lists.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
            Aucune gamme.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <TaskListDialog setup={setup} centers={centers} list={editing === "new" ? null : editing} busy={busy}
      onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await run("save_task_list", data, "Gamme enregistrée")) setEditing(null); }} />}
  </Card>;
}

interface CheckRow { label: string; kind: "pass_fail" | "value"; unit: string; min: string; max: string }
interface OpRow { description: string; hours: string; center: string; instructions: string; checks: CheckRow[] }

function TaskListDialog({ setup, centers, list, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; centers: { id: string; code: string; name: string }[]; list: MaintenanceTaskList | null; busy: boolean;
  onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(list?.code ?? "");
  const [name, setName] = useState(list?.name ?? "");
  const [kind, setKind] = useState<"generic" | "specific">(list?.kind ?? "generic");
  const [equipment, setEquipment] = useState(list?.equipment_id ?? "");
  const [ops, setOps] = useState<OpRow[]>(list?.operations.map((o) => ({
    description: o.description, hours: String(o.planned_hours), center: o.work_center_id ?? "", instructions: o.instructions ?? "",
    checks: o.checks.map((k) => ({ label: k.label, kind: k.kind, unit: k.unit ?? "", min: k.min_value == null ? "" : String(k.min_value),
      max: k.max_value == null ? "" : String(k.max_value) })),
  })) ?? [{ description: "", hours: "", center: "", instructions: "", checks: [] }]);
  const [mats, setMats] = useState(list?.materials.map((m) => ({ item: m.item_id, quantity: String(m.quantity) })) ?? []);
  const setOp = (i: number, patch: Partial<OpRow>) => setOps(ops.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const setCheck = (i: number, c: number, patch: Partial<CheckRow>) =>
    setOp(i, { checks: ops[i].checks.map((k, j) => (j === c ? { ...k, ...patch } : k)) });
  const valid = code.trim() && name.trim() && (kind === "generic" || equipment)
    && ops.every((o) => o.description.trim() && (o.hours.trim() === "" || (parseAmount(o.hours) ?? -1) >= 0)
      && o.checks.every((k) => k.label.trim()))
    && mats.every((m) => m.item && (parseAmount(m.quantity) ?? 0) > 0);
  const num = (v: string) => (v.trim() === "" ? null : parseAmount(v));
  return <FormDialog title={list ? `Gamme ${list.code} v${list.revision}` : "Nouvelle gamme"} busy={busy} canSubmit={Boolean(valid)}
    onClose={onClose} onSubmit={() => onSubmit({
      ...(list ? { id: list.id, expected_version: list.version } : { code, kind, equipment_id: kind === "specific" ? equipment : null }),
      name,
      operations: ops.map((o) => ({ description: o.description, planned_hours: num(o.hours) ?? 0, work_center_id: o.center || null,
        instructions: o.instructions.trim() || null,
        checks: o.checks.map((k) => ({ label: k.label, kind: k.kind, ...(k.kind === "value"
          ? { unit: k.unit.trim() || null, min_value: num(k.min), max_value: num(k.max) } : {}) })) })),
      materials: mats.map((m) => ({ item_id: m.item, quantity: parseAmount(m.quantity) })),
    })}>
    <TextField id="eam-tl-code" label="Code *" value={code} onChange={setCode} disabled={Boolean(list)} />
    <TextField id="eam-tl-name" label="Nom *" value={name} onChange={setName} />
    <FieldSelect id="eam-tl-kind" label="Portée" value={kind} onChange={(v) => setKind(v as "generic" | "specific")} disabled={Boolean(list)}
      options={[{ value: "generic", label: "Générique (tout équipement)" }, { value: "specific", label: "Propre à un équipement" }]} />
    {kind === "specific" && <FieldSelect id="eam-tl-equipment" label="Équipement *" value={equipment} onChange={setEquipment}
      disabled={Boolean(list)} placeholder="— Choisir —"
      options={setup.equipment.filter((e) => e.object_version > 0).map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />}
    <h3 className="text-sm font-semibold">Opérations</h3>
    {ops.map((o, i) => <div key={i} className="space-y-2 rounded-md border p-2">
      <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
        <TextField id={`eam-tl-op-${i}`} label={`Opération ${i + 1} *`} value={o.description} onChange={(v) => setOp(i, { description: v })} />
        <TextField id={`eam-tl-op-hours-${i}`} label="Heures" value={o.hours} onChange={(v) => setOp(i, { hours: v })} />
      </div>
      <FieldSelect id={`eam-tl-op-center-${i}`} label="Poste de travail" value={o.center} onChange={(v) => setOp(i, { center: v })}
        placeholder="—" options={centers.map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))} />
      {o.checks.map((k, c) => <div key={c} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
        <TextField id={`eam-tl-check-${i}-${c}`} label={`Contrôle ${c + 1} *`} value={k.label} onChange={(v) => setCheck(i, c, { label: v })} />
        <FieldSelect id={`eam-tl-check-kind-${i}-${c}`} label="Type" value={k.kind}
          onChange={(v) => setCheck(i, c, { kind: v as CheckRow["kind"] })}
          options={[{ value: "pass_fail", label: "Conforme / non conforme" }, { value: "value", label: "Valeur mesurée" }]} />
        <Button size="sm" variant="ghost" onClick={() => setOp(i, { checks: o.checks.filter((_, j) => j !== c) })}>Retirer</Button>
        {k.kind === "value" && <div className="grid grid-cols-3 gap-2 sm:col-span-3">
          <TextField id={`eam-tl-check-unit-${i}-${c}`} label="Unité" value={k.unit} onChange={(v) => setCheck(i, c, { unit: v })} />
          <TextField id={`eam-tl-check-min-${i}-${c}`} label="Minimum" value={k.min} onChange={(v) => setCheck(i, c, { min: v })} />
          <TextField id={`eam-tl-check-max-${i}-${c}`} label="Maximum" value={k.max} onChange={(v) => setCheck(i, c, { max: v })} />
        </div>}
      </div>)}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => setOp(i, { checks: [...o.checks, { label: "", kind: "pass_fail", unit: "", min: "", max: "" }] })}>
          Ajouter un contrôle</Button>
        {ops.length > 1 && <Button size="sm" variant="ghost" onClick={() => setOps(ops.filter((_, j) => j !== i))}>Retirer l'opération</Button>}
      </div>
    </div>)}
    <Button size="sm" variant="outline" onClick={() => setOps([...ops, { description: "", hours: "", center: "", instructions: "", checks: [] }])}>
      Ajouter une opération</Button>
    <h3 className="text-sm font-semibold">Pièces</h3>
    {mats.map((m, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_6rem_auto] sm:items-end">
      <FieldSelect id={`eam-tl-mat-${i}`} label={`Article ${i + 1}`} value={m.item} placeholder="— Choisir —"
        onChange={(v) => setMats(mats.map((x, j) => (j === i ? { ...x, item: v } : x)))}
        options={setup.items.map((it) => ({ value: it.id, label: `${it.code} — ${it.name}` }))} />
      <TextField id={`eam-tl-mat-qty-${i}`} label="Quantité" value={m.quantity}
        onChange={(v) => setMats(mats.map((x, j) => (j === i ? { ...x, quantity: v } : x)))} />
      <Button size="sm" variant="ghost" onClick={() => setMats(mats.filter((_, j) => j !== i))}>Retirer</Button>
    </div>)}
    <Button size="sm" variant="outline" onClick={() => setMats([...mats, { item: "", quantity: "" }])}>Ajouter une pièce</Button>
    {list && <Attachments docType="eam_task_list" docId={list.id} />}
  </FormDialog>;
}

/** Application d'une gamme libérée à un ordre : opérations, contrôles et pièces (dépôt de sortie requis s'il y a des pièces). */
export function ApplyTaskListDialog({ tenantId, setup, order, busy, onClose, onSubmit }: {
  tenantId: string; setup: MaintenanceSetup; order: MaintenanceOrder; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const engineering = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering");
  const lists = applicableTaskLists(engineering.data?.task_lists ?? [], order.equipment_id);
  const [listId, setListId] = useState("");
  const [warehouse, setWarehouse] = useState(setup.warehouses[0]?.id ?? "");
  const chosen = lists.find((t) => t.id === listId);
  const needsWarehouse = (chosen?.materials.length ?? 0) > 0;
  return <FormDialog title={`Appliquer une gamme — ${order.number}`} busy={busy} canSubmit={Boolean(chosen) && (!needsWarehouse || Boolean(warehouse))}
    submitLabel="Appliquer" onClose={onClose}
    onSubmit={() => onSubmit({ task_list_id: listId, ...(needsWarehouse ? { warehouse_id: warehouse } : {}) })}>
    <FieldSelect id="eam-apply-list" label="Gamme libérée *" value={listId} onChange={setListId} placeholder="— Choisir —"
      options={lists.map((t) => ({ value: t.id, label: `${t.code} v${t.revision} — ${t.name}` }))} />
    {!engineering.isPending && lists.length === 0 && <p className="text-sm text-muted-foreground">
      Aucune gamme libérée pour cet équipement : Données de base → Gammes.</p>}
    {chosen && <p className="text-xs text-muted-foreground">{chosen.operations.length} opération(s), {formatHours(chosen.planned_hours)},
      {` ${chosen.operations.reduce((n, o) => n + o.checks.length, 0)} contrôle(s), ${chosen.materials.length} pièce(s)`}.</p>}
    {needsWarehouse && <FieldSelect id="eam-apply-warehouse" label="Dépôt de sortie des pièces *" value={warehouse} onChange={setWarehouse}
      options={setup.warehouses.map((w) => ({ value: w.id, label: w.name }))} />}
  </FormDialog>;
}

/** Saisie des contrôles de fin d'intervention : une valeur hors plage ou « non conforme » exige un constat. */
export function ChecksDialog({ order, busy, onClose, onSubmit }: {
  order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const checks = order.operations.flatMap((op) => (op.checks ?? []).map((k) => ({ op, k })));
  const [values, setValues] = useState<Record<string, { result: string; value: string; notes: string }>>(() =>
    Object.fromEntries(checks.map(({ k }) => [k.id, { result: k.result ?? "", value: k.measured_value == null ? "" : String(k.measured_value),
      notes: k.notes ?? "" }])));
  const set = (id: string, patch: Partial<{ result: string; value: string; notes: string }>) =>
    setValues({ ...values, [id]: { ...values[id], ...patch } });
  const failing = (k: MaintenanceOrderCheck) => {
    const v = values[k.id];
    if (k.kind === "pass_fail") return v.result === "fail";
    const n = parseAmount(v.value);
    return n !== null && ((k.min_value != null && n < Number(k.min_value)) || (k.max_value != null && n > Number(k.max_value)));
  };
  const filled = checks.filter(({ k }) => (k.kind === "value" ? parseAmount(values[k.id].value) !== null : Boolean(values[k.id].result)));
  const valid = filled.length > 0 && filled.every(({ k }) => !failing(k) || values[k.id].notes.trim());
  return <FormDialog title={`Contrôles — ${order.number}`} busy={busy} canSubmit={valid} onClose={onClose}
    onSubmit={() => onSubmit({ results: filled.map(({ k }) => ({ check_id: k.id,
      ...(k.kind === "value" ? { value: parseAmount(values[k.id].value) } : { result: values[k.id].result }),
      notes: values[k.id].notes.trim() || null })) })}>
    {checks.map(({ op, k }) => <div key={k.id} className="space-y-2 rounded-md border p-2">
      <p className="text-sm font-medium">{op.seq}. {k.label}
        {k.kind === "value" && <span className="text-muted-foreground"> ({[k.min_value != null ? `min ${k.min_value}` : "",
          k.max_value != null ? `max ${k.max_value}` : ""].filter(Boolean).join(", ") || "sans limite"}{k.unit ? ` ${k.unit}` : ""})</span>}</p>
      {k.kind === "value"
        ? <div className="space-y-1"><Label htmlFor={`eam-check-value-${k.id}`}>Valeur mesurée — {k.label}</Label>
          <Input id={`eam-check-value-${k.id}`} inputMode="decimal" value={values[k.id].value} onChange={(e) => set(k.id, { value: e.target.value })} /></div>
        : <FieldSelect id={`eam-check-result-${k.id}`} label={`Résultat — ${k.label}`} value={values[k.id].result} placeholder="—"
          onChange={(v) => set(k.id, { result: v })} options={[{ value: "pass", label: "Conforme" }, { value: "fail", label: "Non conforme" }]} />}
      {failing(k) && <TextField id={`eam-check-notes-${k.id}`} label={`Constat — ${k.label} *`} value={values[k.id].notes}
        onChange={(v) => set(k.id, { notes: v })} />}
    </div>)}
  </FormDialog>;
}
