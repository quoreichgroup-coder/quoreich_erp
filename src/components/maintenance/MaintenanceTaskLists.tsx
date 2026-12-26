import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useState } from "react";
import { Attachments } from "@/components/Attachments";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, formatHours, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { CodeField, FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  TASK_LIST_STATUS_LABEL, applicableTaskLists, parseAmount,
  type MaintenanceEngineering, type MaintenanceOrder, type MaintenanceOrderCheck, type MaintenanceSetup, type MaintenanceTaskList,
} from "@/lib/maintenance";

import { crewOf } from "@/lib/maintenance-job-card";
import { tr } from "@/i18n";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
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
  const grid = useGrid<MaintenanceTaskList>("task-lists", [
    { key: "code", label: tr("maintenance:task_lists.code_2"), kind: "primary", text: (t) => `${t.code} v${t.revision}`, cellClassName: "font-mono text-xs", cell: (t) => <>{t.code} v{t.revision}</> },
    { key: "name", label: tr("maintenance:task_lists.nom_2"), text: (t) => t.name, cell: (t) => <>{t.name}</> },
    { key: "scope", label: tr("maintenance:task_lists.portee"), text: (t) => t.kind === "specific" ? `${t.equipment_code} — ${t.equipment_name}` : t.class_code ? tr("maintenance:tpl.class_code", { code: t.class_code }) : tr("maintenance:task_lists.generique"), cell: (t) => <>{t.kind === "specific" ? `${t.equipment_code} — ${t.equipment_name}` : t.class_code ? tr("maintenance:tpl.class_code", { code: t.class_code }) : tr("maintenance:task_lists.generique")}</> },
    { key: "operations", label: tr("maintenance:task_lists.operations"), text: (t) => formatHours(t.planned_hours), sort: (t) => Number(t.planned_hours), cell: (t) => <>{t.operations.length} · {formatHours(t.planned_hours)} · {t.operations.reduce((n, o) => n + o.checks.length, 0)} {tr("maintenance:task_lists.controle_s")}</> },
    { key: "status", label: tr("maintenance:task_lists.etat"), filter: "values", text: (t) => TASK_LIST_STATUS_LABEL[t.status], cell: (t) => <><MaintenanceStatus status={t.status} label={TASK_LIST_STATUS_LABEL[t.status]} /></> },
    { key: "actions", label: tr("maintenance:task_lists.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "space-x-1 whitespace-nowrap md:text-right", cell: (t) => <>{t.status === "draft" && <>
        <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(t)}>{tr("maintenance:task_lists.modifier")}</Button>
        <Button size="sm" disabled={!canEdit || busy || t.operations.length === 0}
        onClick={() => run("release_task_list", base(t), tr("maintenance:messages.gamme_liberee"))}>{tr("maintenance:task_lists.liberer")}</Button>
        </>}
        {t.status === "released" && !lists.some((x) => x.code === t.code && x.status === "draft") &&
        <Button size="sm" variant="outline" disabled={!canEdit || busy}
        onClick={() => run("new_task_list_revision", base(t), tr("maintenance:messages.nouvelle_version_creee"))}>{tr("maintenance:task_lists.nouvelle_version")}</Button>}</> },
  ], lists);
  const pagedLists = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:task_lists.gammes_d_entretien")}</CardTitle>
      <Button disabled={!canEdit} onClick={() => setEditing("new")}>{tr("maintenance:task_lists.nouvelle_gamme")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <LoadError query={engineering} />
      <GridStatus grid={grid} />
      {pagedLists.search}
      <Table aria-label={tr("maintenance:task_lists.gammes_d_entretien")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {pagedLists.rows.map((t) => <TableRow key={t.id}>{grid.cells(t)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {!engineering.isPending && lists.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {tr("maintenance:task_lists.aucune_gamme")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedLists.bar}
    </CardContent>
    {editing && <TaskListDialog setup={setup} centers={centers} list={editing === "new" ? null : editing} busy={busy}
      onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await run("save_task_list", data, tr("maintenance:messages.gamme_enregistree"))) setEditing(null); }} />}
  </Card>;
}

interface CheckRow { label: string; kind: "pass_fail" | "value"; unit: string; min: string; max: string }
interface OpRow { description: string; hours: string; crew: string; center: string; instructions: string; checks: CheckRow[] }

/** `equipmentId` : gamme demandée depuis un plan, proposée d'office pour l'équipement de ce plan. */
export function TaskListDialog({ setup, centers, list, busy, onClose, onSubmit, equipmentId, submitLabel }: {
  setup: MaintenanceSetup; centers: { id: string; code: string; name: string }[]; list: MaintenanceTaskList | null; busy: boolean;
  onClose: () => void; onSubmit: (data: Record<string, unknown>) => void; equipmentId?: string; submitLabel?: string;
}) {
  const [name, setName] = useState(list?.name ?? "");
  const [kind, setKind] = useState<"generic" | "specific">(list?.kind ?? (equipmentId ? "specific" : "generic"));
  const [equipment, setEquipment] = useState(list?.equipment_id ?? equipmentId ?? "");
  const [ops, setOps] = useState<OpRow[]>(list?.operations.map((o) => ({
    description: o.description, hours: String(o.planned_hours), crew: o.crew_size ? String(o.crew_size) : "", center: o.work_center_id ?? "", instructions: o.instructions ?? "",
    checks: o.checks.map((k) => ({ label: k.label, kind: k.kind, unit: k.unit ?? "", min: k.min_value == null ? "" : String(k.min_value),
      max: k.max_value == null ? "" : String(k.max_value) })),
  })) ?? [{ description: "", hours: "", crew: "", center: "", instructions: "", checks: [] }]);
  const [mats, setMats] = useState(list?.materials.map((m) => ({ item: m.item_id, quantity: String(m.quantity) })) ?? []);
  const setOp = (i: number, patch: Partial<OpRow>) => setOps(ops.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const setCheck = (i: number, c: number, patch: Partial<CheckRow>) =>
    setOp(i, { checks: ops[i].checks.map((k, j) => (j === c ? { ...k, ...patch } : k)) });
  const valid = name.trim() && (kind === "generic" || equipment)
    && ops.every((o) => o.description.trim() && (o.hours.trim() === "" || (parseAmount(o.hours) ?? -1) >= 0) && crewOf(o.crew) !== undefined
      && o.checks.every((k) => k.label.trim()))
    && mats.every((m) => m.item && (parseAmount(m.quantity) ?? 0) > 0);
  const num = (v: string) => (v.trim() === "" ? null : parseAmount(v));
  return <FormDialog title={list ? tr("maintenance:tpl.task_list_version", { code: list.code, revision: list.revision }) : tr("maintenance:task_lists.nouvelle_gamme")} busy={busy} canSubmit={Boolean(valid)} submitLabel={submitLabel}
    onClose={onClose} onSubmit={() => onSubmit({
      ...(list ? { id: list.id, expected_version: list.version } : { kind, equipment_id: kind === "specific" ? equipment : null }),
      name,
      operations: ops.map((o) => ({ description: o.description, planned_hours: num(o.hours) ?? 0, crew_size: crewOf(o.crew) ?? null, work_center_id: o.center || null,
        instructions: o.instructions.trim() || null,
        checks: o.checks.map((k) => ({ label: k.label, kind: k.kind, ...(k.kind === "value"
          ? { unit: k.unit.trim() || null, min_value: num(k.min), max_value: num(k.max) } : {}) })) })),
      materials: mats.map((m) => ({ item_id: m.item, quantity: parseAmount(m.quantity) })),
    })}>
    <CodeField id="eam-tl-code" code={list?.code} />
    <TextField id="eam-tl-name" label={tr("maintenance:task_lists.nom")} value={name} onChange={setName} />
    <FieldSelect id="eam-tl-kind" label={tr("maintenance:task_lists.portee")} value={kind} onChange={(v) => setKind(v as "generic" | "specific")} disabled={Boolean(list)}
      options={[{ value: "generic", label: tr("maintenance:messages.generique_tout_equipement") }, { value: "specific", label: tr("maintenance:messages.propre_a_un_equipement") }]} />
    {kind === "specific" && <FieldSelect id="eam-tl-equipment" label={tr("maintenance:task_lists.equipement")} value={equipment} onChange={setEquipment}
      disabled={Boolean(list)} placeholder={tr("maintenance:task_lists.choisir")}
      options={setup.equipment.filter((e) => e.object_version > 0).map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />}
    <h3 className="text-sm font-semibold">{tr("maintenance:task_lists.operations")}</h3>
    {ops.map((o, i) => <div key={i} className="space-y-2 rounded-md border p-2">
      <div className="grid gap-2 sm:grid-cols-[1fr_6rem_6rem]">
        <TextField id={`eam-tl-op-${i}`} label={tr("maintenance:tpl.operation_n_req", { n: i + 1 })} value={o.description} onChange={(v) => setOp(i, { description: v })} />
        <TextField id={`eam-tl-op-hours-${i}`} label={tr("maintenance:task_lists.heures")} value={o.hours} onChange={(v) => setOp(i, { hours: v })} />
        <TextField id={`eam-tl-op-crew-${i}`} label={tr("maintenance:job_card.crew_size")} value={o.crew} onChange={(v) => setOp(i, { crew: v })} />
      </div>
      <FieldSelect id={`eam-tl-op-center-${i}`} label={tr("maintenance:task_lists.poste_de_travail")} value={o.center} onChange={(v) => setOp(i, { center: v })}
        placeholder="—" options={centers.map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))} />
      {o.checks.map((k, c) => <div key={c} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
        <TextField id={`eam-tl-check-${i}-${c}`} label={tr("maintenance:tpl.check_n", { n: c + 1 })} value={k.label} onChange={(v) => setCheck(i, c, { label: v })} />
        <FieldSelect id={`eam-tl-check-kind-${i}-${c}`} label={tr("maintenance:task_lists.type")} value={k.kind}
          onChange={(v) => setCheck(i, c, { kind: v as CheckRow["kind"] })}
          options={[{ value: "pass_fail", label: tr("maintenance:messages.conforme_non_conforme") }, { value: "value", label: tr("maintenance:messages.valeur_mesuree") }]} />
        <Button size="sm" variant="ghost" onClick={() => setOp(i, { checks: o.checks.filter((_, j) => j !== c) })}>{tr("maintenance:task_lists.retirer")}</Button>
        {k.kind === "value" && <div className="grid grid-cols-3 gap-2 sm:col-span-3">
          <TextField id={`eam-tl-check-unit-${i}-${c}`} label={tr("maintenance:task_lists.unite")} value={k.unit} onChange={(v) => setCheck(i, c, { unit: v })} />
          <TextField id={`eam-tl-check-min-${i}-${c}`} label={tr("maintenance:task_lists.minimum")} value={k.min} onChange={(v) => setCheck(i, c, { min: v })} />
          <TextField id={`eam-tl-check-max-${i}-${c}`} label={tr("maintenance:task_lists.maximum")} value={k.max} onChange={(v) => setCheck(i, c, { max: v })} />
        </div>}
      </div>)}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => setOp(i, { checks: [...o.checks, { label: "", kind: "pass_fail", unit: "", min: "", max: "" }] })}>
          {tr("maintenance:task_lists.ajouter_un_controle")}</Button>
        {ops.length > 1 && <Button size="sm" variant="ghost" onClick={() => setOps(ops.filter((_, j) => j !== i))}>{tr("maintenance:task_lists.retirer_l_operation")}</Button>}
      </div>
    </div>)}
    <Button size="sm" variant="outline" onClick={() => setOps([...ops, { description: "", hours: "", crew: "", center: "", instructions: "", checks: [] }])}>
      {tr("maintenance:task_lists.ajouter_une_operation")}</Button>
    <h3 className="text-sm font-semibold">{tr("maintenance:task_lists.pieces")}</h3>
    {mats.map((m, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_6rem_auto] sm:items-end">
      <FieldSelect id={`eam-tl-mat-${i}`} label={tr("maintenance:tpl.item_n", { n: i + 1 })} value={m.item} placeholder={tr("maintenance:task_lists.choisir")}
        onChange={(v) => setMats(mats.map((x, j) => (j === i ? { ...x, item: v } : x)))}
        options={setup.items.map((it) => ({ value: it.id, label: `${it.code} — ${it.name}` }))} />
      <TextField id={`eam-tl-mat-qty-${i}`} label={tr("maintenance:task_lists.quantite")} value={m.quantity}
        onChange={(v) => setMats(mats.map((x, j) => (j === i ? { ...x, quantity: v } : x)))} />
      <Button size="sm" variant="ghost" onClick={() => setMats(mats.filter((_, j) => j !== i))}>{tr("maintenance:task_lists.retirer")}</Button>
    </div>)}
    <Button size="sm" variant="outline" onClick={() => setMats([...mats, { item: "", quantity: "" }])}>{tr("maintenance:task_lists.ajouter_une_piece")}</Button>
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
  return <FormDialog title={tr("maintenance:tpl.apply_task_list", { number: order.number })} busy={busy} canSubmit={Boolean(chosen) && (!needsWarehouse || Boolean(warehouse))}
    submitLabel={tr("maintenance:messages.appliquer")} onClose={onClose}
    onSubmit={() => onSubmit({ task_list_id: listId, ...(needsWarehouse ? { warehouse_id: warehouse } : {}) })}>
    <FieldSelect id="eam-apply-list" label={tr("maintenance:task_lists.gamme_liberee")} value={listId} onChange={setListId} placeholder={tr("maintenance:task_lists.choisir")}
      options={lists.map((t) => ({ value: t.id, label: `${t.code} v${t.revision} — ${t.name}` }))} />
    {!engineering.isPending && lists.length === 0 && <p className="text-sm text-muted-foreground">
      {tr("maintenance:task_lists.aucune_gamme_liberee_pour_cet_equipement")}</p>}
    {chosen && <p className="text-xs text-muted-foreground">{chosen.operations.length} {tr("maintenance:task_lists.operation_s")} {formatHours(chosen.planned_hours)},
      {tr("maintenance:tpl.checks_parts", { checks: chosen.operations.reduce((n, o) => n + o.checks.length, 0), parts: chosen.materials.length })}.</p>}
    {needsWarehouse && <FieldSelect id="eam-apply-warehouse" label={tr("maintenance:task_lists.depot_de_sortie_des_pieces")} value={warehouse} onChange={setWarehouse}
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
  return <FormDialog title={tr("maintenance:tpl.checks_title", { number: order.number })} busy={busy} canSubmit={valid} onClose={onClose}
    onSubmit={() => onSubmit({ results: filled.map(({ k }) => ({ check_id: k.id,
      ...(k.kind === "value" ? { value: parseAmount(values[k.id].value) } : { result: values[k.id].result }),
      notes: values[k.id].notes.trim() || null })) })}>
    {checks.map(({ op, k }) => <div key={k.id} className="space-y-2 rounded-md border p-2">
      <p className="text-sm font-medium">{op.seq}. {k.label}
        {k.kind === "value" && <span className="text-muted-foreground"> ({[k.min_value != null ? `min ${k.min_value}` : "",
          k.max_value != null ? `max ${k.max_value}` : ""].filter(Boolean).join(", ") || tr("maintenance:task_lists.sans_limite")}{k.unit ? ` ${k.unit}` : ""})</span>}</p>
      {k.kind === "value"
        ? <div className="space-y-1"><Label htmlFor={`eam-check-value-${k.id}`}>{tr("maintenance:task_lists.valeur_mesuree")} {k.label}</Label>
          <Input id={`eam-check-value-${k.id}`} inputMode="decimal" value={values[k.id].value} onChange={(e) => set(k.id, { value: e.target.value })} /></div>
        : <FieldSelect id={`eam-check-result-${k.id}`} label={tr("maintenance:tpl.result_label", { label: k.label })} value={values[k.id].result} placeholder="—"
          onChange={(v) => set(k.id, { result: v })} options={[{ value: "pass", label: tr("maintenance:messages.conforme") }, { value: "fail", label: tr("maintenance:messages.non_conforme") }]} />}
      {failing(k) && <TextField id={`eam-check-notes-${k.id}`} label={tr("maintenance:tpl.finding_label", { label: k.label })} value={values[k.id].notes}
        onChange={(v) => set(k.id, { notes: v })} />}
    </div>)}
  </FormDialog>;
}
