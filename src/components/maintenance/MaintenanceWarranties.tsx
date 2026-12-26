import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ExportButtons } from "@/components/ExportButtons";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { FieldSelect, formatDate, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { Section } from "@/components/maintenance/common/lines";
import { GridNoMatch, GridStatus, useGrid, type GridColumn } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { useEquipmentWarranties } from "@/hooks/use-maintenance-warranties";
import type { MaintenanceSetup } from "@/lib/maintenance";
import {
  WARRANTY_CHECKS, WARRANTY_COVERAGES, WARRANTY_FILTERS, WARRANTY_KINDS, checkLabel, counterText, coverageLabel, filterLabel,
  filterWarranties, kindLabel, stateLabel, warrantyExportColumns, warrantyExportRows, warrantyFormIssue, warrantyNotice, warrantyPayload,
  type Warranty, type WarrantiesData, type WarrantyCheck, type WarrantyCoverage, type WarrantyFilter, type WarrantyForm, type WarrantyKind,
} from "@/lib/maintenance-warranties";
import { tr } from "@/i18n";

const link = "underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center";

/**
 * Bandeau « sous garantie » : à la déclaration d'une anomalie, à la création d'un ordre et sur l'ordre ouvert.
 * role="status" et non "alert" : c'est une information, et une fenêtre ne porte qu'une alerte, celle du refus.
 */
export function WarrantyNotice({ tenantId, equipmentId }: { tenantId: string; equipmentId: string | null | undefined }) {
  const q = useEquipmentWarranties(tenantId, equipmentId);
  const text = equipmentId ? warrantyNotice(q.data) : null;
  if (!text) return null;
  return <div role="status" data-testid="eam-warranty-notice" className="rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
    <p className="font-medium">{tr("maintenance:warranties.notice_title")}</p>
    <p>{text}</p>
    <p className="text-xs text-muted-foreground">{q.data?.check === "reason" ? tr("maintenance:warranties.notice_reason") : tr("maintenance:warranties.notice_warn")}</p>
  </div>;
}

function StateBadge({ w }: { w: Warranty }) {
  return <span className="inline-flex flex-wrap items-center gap-1">
    <Badge variant={w.state === "active" ? "default" : "outline"}>{stateLabel(w.state)}</Badge>
    {w.expiring && <Badge variant="outline" className="border-warning/60">{tr("maintenance:warranties.expiring_in", { days: w.days_left ?? 0 })}</Badge>}
  </span>;
}

/**
 * Liste des garanties. Trois usages : onglet « Garanties » des Données de base (saisie), rapport des garanties arrivant à
 * terme (lecture et export), et section de la fiche d'un équipement (equipmentId fixé).
 */
export function MaintenanceWarranties({ tenantId, setup, mode = "master", equipmentId }: {
  tenantId: string; setup: MaintenanceSetup; mode?: "master" | "report"; equipmentId?: string;
}) {
  const canEdit = mode === "master" && setup.permissions["maintenance.master_data"] === true;
  const canExport = setup.permissions["maintenance.export"] === true;
  const data = useMaintenanceRead<WarrantiesData>(tenantId, "read_warranties",
    { ...(equipmentId ? { equipment_id: equipmentId } : {}), ...(canEdit ? { options: true } : {}) });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [chosen, setChosen] = useState<WarrantyFilter | null>(null);
  const [edited, setEdited] = useState<Warranty | "new" | null>(null);
  const all = data.data?.warranties ?? [];
  // Le rapport s'ouvre sur les garanties arrivant à terme quand la société a fixé un délai d'alerte, sinon sur celles en cours.
  const filter = chosen ?? (mode === "report" ? (data.data?.alert_days ? "expiring" : "active") : "all");
  const shown = filterWarranties(all, filter);
  // Sur la fiche d'un équipement, quatre colonnes au plus : type et garant ensemble, compteur sous la période (la fiche est étroite à 768 px).
  // Ses en-têtes restent simples : ni tri ni filtre pour quelques lignes.
  const own = (c: GridColumn<Warranty>): GridColumn<Warranty> => equipmentId ? { ...c, plain: true, text: undefined, sort: undefined } : c;
  const grid = useGrid<Warranty>(equipmentId ? "warranties-sheet" : mode === "report" ? "warranties-report" : "warranties", ([
    ...(equipmentId ? [] : [
      { key: "equipment", label: tr("maintenance:warranties.equipment"), kind: "primary", text: (w) => `${w.equipment_code} ${w.equipment_name}`,
        cell: (w) => <><Link className={link} to={`/maintenance/master-data?tab=equipment&equipment=${w.equipment_id}`}>
          <span className="font-mono text-xs">{w.equipment_code}</span></Link> {w.equipment_name}</> },
      { key: "kind", label: tr("maintenance:warranties.kind"), filter: "values", text: (w) => kindLabel(w.kind),
        cell: (w) => <>{kindLabel(w.kind)}<div className="text-xs text-muted-foreground">{coverageLabel(w.coverage)}</div></> },
    ] satisfies GridColumn<Warranty>[]),
    { key: "guarantor", label: tr("maintenance:warranties.guarantor"), kind: equipmentId ? "primary" : undefined, text: (w) => `${w.guarantor_name ?? ""} ${w.contract_ref ?? ""}`.trim(),
      cell: (w) => <>{w.guarantor_name ?? "—"}
        {equipmentId && <div className="text-xs text-muted-foreground">{kindLabel(w.kind)} · {coverageLabel(w.coverage)}</div>}
        {w.contract_ref && <div className="text-xs text-muted-foreground">{w.contract_ref}</div>}</> },
    // Triée par la date de fin : c'est l'échéance que l'on suit.
    { key: "period", label: tr("maintenance:warranties.period"), text: (w) => `${formatDate(w.starts_on)} → ${formatDate(w.ends_on)}`, sort: (w) => w.ends_on,
      cell: (w) => <><span className="whitespace-nowrap">{formatDate(w.starts_on)} →</span> <span className="whitespace-nowrap">{formatDate(w.ends_on)}</span>
        {equipmentId && w.counter_limit != null && <div className="text-xs text-muted-foreground">{counterText(w)}</div>}</> },
    ...(equipmentId ? [] : [{ key: "counter", label: tr("maintenance:warranties.counter"), text: (w) => counterText(w), cell: (w) => <>{counterText(w)}</> }] satisfies GridColumn<Warranty>[]),
    { key: "state", label: tr("maintenance:warranties.state"), filter: "values", text: (w) => stateLabel(w.state), cell: (w) => <StateBadge w={w} /> },
    ...(canEdit ? [{ key: "actions", label: tr("maintenance:warranties.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "md:text-right",
      cell: (w) => <Button size="sm" variant="outline" onClick={() => setEdited(w)}>
        {tr("maintenance:warranties.edit")}<span className="sr-only"> {w.equipment_code} {kindLabel(w.kind)}</span></Button> }] satisfies GridColumn<Warranty>[] : []),
  ] satisfies GridColumn<Warranty>[]).map(own), shown);
  const paged = usePaged(grid.rows);
  const title = mode === "report" ? tr("maintenance:warranties.report_title") : tr("maintenance:warranties.title");
  const body = <>
    <LoadError query={data} />
    {mode === "report" && data.data && data.data.alert_days == null && <p className="mb-2 text-sm text-muted-foreground">
      {tr("maintenance:warranties.no_alert_days")} <Link className={link} to="/maintenance/settings?tab=warranties">{tr("maintenance:warranties.open_settings")}</Link></p>}
    {equipmentId && data.data?.asset_warranty_expiry && all.length === 0 && <p className="mb-2 text-sm text-muted-foreground" data-testid="eam-warranty-asset">
      {tr("maintenance:warranties.asset_info", { date: formatDate(data.data.asset_warranty_expiry) })}</p>}
    {!equipmentId && <div className="mb-2 max-w-xs">
      <FieldSelect id={`eam-warranty-filter-${mode}`} label={tr("maintenance:warranties.filter")} value={filter}
        onChange={(v) => setChosen(v as WarrantyFilter)} options={WARRANTY_FILTERS.map((f) => ({ value: f, label: filterLabel(f) }))} /></div>}
    {!equipmentId && <GridStatus grid={grid} />}
    {paged.search}
    <div className="overflow-x-auto">
      <Table aria-label={title} className={equipmentId ? "md:[&_:is(td,th)]:px-2 md:[&_td]:py-2 md:[&_th]:h-9" : undefined} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {paged.rows.map((w) => <TableRow key={w.id}>{grid.cells(w)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {data.data && shown.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {all.length === 0 ? tr("maintenance:warranties.none") : tr("maintenance:warranties.none_filtered")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    {paged.bar}
    {edited && data.data && <WarrantyDialog item={edited === "new" ? null : edited} data={data.data} fixedEquipment={equipmentId} busy={busy}
      onClose={() => setEdited(null)}
      onSubmit={async (d) => { if (await run("save_warranty", d, tr("maintenance:warranties.saved"))) setEdited(null); }} />}
  </>;
  const add = canEdit ? <Button size={equipmentId ? "sm" : "default"} variant={equipmentId ? "outline" : "default"} disabled={!data.data}
    onClick={() => setEdited("new")}>{tr("maintenance:warranties.new")}</Button> : null;
  if (equipmentId) return <Section id="eam-sheet-warranties" title={tr("maintenance:warranties.title")} action={add}>
    <div data-testid="eam-equipment-warranties">{body}</div></Section>;
  return <Card data-testid={mode === "report" ? "eam-warranties-report" : "eam-warranties"}>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <div>
        <CardTitle>{title}</CardTitle>
        <p className="mt-1 text-sm text-muted-foreground">{mode === "report" ? tr("maintenance:warranties.report_subtitle") : tr("maintenance:warranties.subtitle")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ExportButtons label={tr("maintenance:warranties.export")} rows={warrantyExportRows(grid.rows)} columns={warrantyExportColumns()}
          filename="garanties-equipements" disabled={!canExport} />
        {add}
      </div>
    </CardHeader>
    <CardContent>{body}</CardContent>
  </Card>;
}

function WarrantyDialog({ item, data, fixedEquipment, busy, onClose, onSubmit }: {
  item: Warranty | null; data: WarrantiesData; fixedEquipment?: string; busy: boolean; onClose: () => void;
  onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [f, setF] = useState<WarrantyForm>({
    equipment_id: item?.equipment_id ?? fixedEquipment ?? "", kind: item?.kind ?? "supplier", supplier_id: item?.supplier_id ?? "",
    guarantor: item?.guarantor ?? "", starts_on: item?.starts_on ?? data.today, ends_on: item?.ends_on ?? "",
    point_id: item?.point_id ?? "", counter_limit: item?.counter_limit == null ? "" : String(item.counter_limit).replace(".", ","),
    coverage: item?.coverage ?? "both", contract_ref: item?.contract_ref ?? "", note: item?.note ?? "", active: item?.active ?? true,
  });
  const set = (patch: Partial<WarrantyForm>) => setF((old) => ({ ...old, ...patch }));
  const equipment = data.equipment ?? [];
  // Un équipement déclassé ou un compteur désactivé déjà choisi reste lisible dans sa liste.
  const equipmentOptions = equipment.some((e) => e.id === f.equipment_id) || !item ? equipment
    : [...equipment, { id: item.equipment_id, code: item.equipment_code, name: item.equipment_name }];
  const counters = (data.counters ?? []).filter((c) => c.equipment_id === f.equipment_id);
  const counterOptions = item?.point_id && !counters.some((c) => c.id === item.point_id)
    ? [...counters, { id: item.point_id, equipment_id: item.equipment_id, code: item.point_code ?? "", label: item.point_label ?? "", unit: item.unit }]
    : counters;
  const issue = warrantyFormIssue(f);
  return <FormDialog title={item ? tr("maintenance:warranties.edit_title", { code: item.equipment_code }) : tr("maintenance:warranties.new")} busy={busy}
    onClose={onClose} canSubmit={!issue} onSubmit={() => onSubmit(warrantyPayload(f, item))}>
    <FieldSelect id="eam-warranty-equipment" label={`${tr("maintenance:warranties.equipment")} *`} value={f.equipment_id}
      onChange={(v) => set({ equipment_id: v, point_id: "", counter_limit: "" })} placeholder="—" disabled={Boolean(item) || Boolean(fixedEquipment)}
      options={equipmentOptions.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <div className="grid gap-3 sm:grid-cols-2">
      <FieldSelect id="eam-warranty-kind" label={`${tr("maintenance:warranties.kind")} *`} value={f.kind} onChange={(v) => set({ kind: v as WarrantyKind })}
        options={WARRANTY_KINDS.map((k) => ({ value: k, label: kindLabel(k) }))} />
      <FieldSelect id="eam-warranty-coverage" label={tr("maintenance:warranties.coverage")} value={f.coverage}
        onChange={(v) => set({ coverage: v as WarrantyCoverage })} options={WARRANTY_COVERAGES.map((c) => ({ value: c, label: coverageLabel(c) }))} />
      <FieldSelect id="eam-warranty-supplier" label={`${tr("maintenance:warranties.supplier")}${f.kind === "manufacturer" ? "" : " *"}`} value={f.supplier_id}
        onChange={(v) => set({ supplier_id: v })} placeholder={f.kind === "manufacturer" ? tr("maintenance:warranties.no_supplier") : "—"}
        options={(data.suppliers ?? []).map((s) => ({ value: s.id, label: s.name }))} />
      {f.kind === "manufacturer" && !f.supplier_id && <TextField id="eam-warranty-guarantor" label={tr("maintenance:warranties.guarantor_name")}
        value={f.guarantor} onChange={(v) => set({ guarantor: v })} required />}
      <TextField id="eam-warranty-from" label={tr("maintenance:warranties.starts_on")} type="date" value={f.starts_on} onChange={(v) => set({ starts_on: v })} required />
      <TextField id="eam-warranty-to" label={tr("maintenance:warranties.ends_on")} type="date" value={f.ends_on} min={f.starts_on || undefined}
        onChange={(v) => set({ ends_on: v })} required />
      <FieldSelect id="eam-warranty-counter" label={tr("maintenance:warranties.counter_choice")} value={f.point_id}
        onChange={(v) => set({ point_id: v, ...(v ? {} : { counter_limit: "" }) })} placeholder={tr("maintenance:warranties.no_counter")}
        options={counterOptions.map((c) => ({ value: c.id, label: `${c.code} · ${c.label}${c.unit ? ` (${c.unit})` : ""}` }))} />
      {f.point_id && <TextField id="eam-warranty-limit" label={tr("maintenance:warranties.counter_limit")} value={f.counter_limit}
        onChange={(v) => set({ counter_limit: v })} required />}
      <TextField id="eam-warranty-ref" label={tr("maintenance:warranties.contract_ref")} value={f.contract_ref} onChange={(v) => set({ contract_ref: v })} />
    </div>
    <p className="text-xs text-muted-foreground">{f.equipment_id && counters.length === 0 ? tr("maintenance:warranties.counter_none_help") : tr("maintenance:warranties.counter_help")}</p>
    <div className="space-y-1"><Label htmlFor="eam-warranty-note">{tr("maintenance:warranties.note")}</Label>
      <Textarea id="eam-warranty-note" value={f.note} maxLength={1000} onChange={(e) => set({ note: e.target.value })} /></div>
    <div className="flex items-center gap-2"><Switch id="eam-warranty-active" checked={f.active} onCheckedChange={(v) => set({ active: v })} />
      <Label htmlFor="eam-warranty-active">{tr("maintenance:warranties.active")}</Label></div>
    {issue && <p className="text-xs text-muted-foreground" data-testid="eam-warranty-issue">{issue}</p>}
  </FormDialog>;
}

/** Paramètres de la société : comportement du contrôle de garantie et délai d'alerte avant l'échéance (vide = aucune alerte). */
export function WarrantySettingsCard({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const stored: WarrantyCheck = setup.settings.warranty_check ?? "warn";
  const storedDays = setup.settings.warranty_alert_days == null ? "" : String(setup.settings.warranty_alert_days);
  const [check, setCheck] = useState<WarrantyCheck>(stored);
  const [days, setDays] = useState(storedDays);
  const clean = days.trim();
  const valid = clean === "" || (/^\d{1,4}$/.test(clean) && Number(clean) >= 1 && Number(clean) <= 3650);
  const changed = check !== stored || clean !== storedDays;
  return <Card data-testid="eam-warranty-settings">
    <CardHeader><CardTitle>{tr("maintenance:warranties.settings_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <FieldSelect id="eam-warranty-check" label={tr("maintenance:warranties.check")} value={check} disabled={!canEdit}
        onChange={(v) => setCheck(v as WarrantyCheck)} options={WARRANTY_CHECKS.map((c) => ({ value: c, label: checkLabel(c) }))} />
      <TextField id="eam-warranty-days" label={tr("maintenance:warranties.alert_days")} value={days} onChange={setDays} disabled={!canEdit} />
      <p className="text-xs text-muted-foreground">{valid ? tr("maintenance:warranties.alert_days_help") : tr("maintenance:warranties.alert_days_invalid")}</p>
      <Button size="sm" disabled={!canEdit || busy || !changed || !valid}
        onClick={async () => {
          if (await run("save_settings", { warranty_check: check, warranty_alert_days: clean === "" ? null : Number(clean), expected_version: setup.settings.version },
            tr("maintenance:messages.parametres_enregistres"))) zone.saved();
        }}>{tr("maintenance:warranties.save_settings")}</Button>
    </CardContent>
  </Card>;
}
