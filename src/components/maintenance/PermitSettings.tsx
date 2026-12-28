import { useState } from "react";
import { Link } from "react-router-dom";
import { ExportButtons } from "@/components/ExportButtons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ControlTable, controlLink } from "@/components/maintenance/common/control-table";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { FieldSelect, formatMoment, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import type { MaintenanceSetup } from "@/lib/maintenance";
import { lockIsOn, permitStatusLabel, precautionLines, type Permit, type PermitsData, type PermitType } from "@/lib/maintenance-permits";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:permits.${key}`, vars);
export const usePermitSetup = (tenantId: string) => useMaintenanceRead<PermitsData>(tenantId, "read_permits");
export const useOpenPermits = (tenantId: string) => useMaintenanceRead<PermitsData>(tenantId, "read_permits", { open: true });

/** Paramètres → Permis de travail : allumer la fonction, la deuxième personne, les types de la société. */
export function PermitSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const query = usePermitSetup(tenantId);
  const { run, busy } = useMaintenanceRun(tenantId);
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const [editing, setEditing] = useState<PermitType | "new" | null>(null);
  const d = query.data;
  const save = (patch: { enabled?: boolean; second_person?: boolean }) => run("save_permit_settings", { ...patch, expected_version: d!.version }, tr("maintenance:messages.parametres_enregistres"));
  return <>
    <Card data-testid="eam-permit-settings">
      <CardHeader><CardTitle>{t("settings_title")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <LoadError query={query} />
        <p className="text-sm text-muted-foreground">{t("settings_help")}</p>
        <div className="flex min-h-11 items-center gap-2"><Switch id="eam-permit-enabled" checked={d?.enabled === true} disabled={!canEdit || busy || !d} onCheckedChange={(enabled) => void save({ enabled })} />
          <Label htmlFor="eam-permit-enabled">{t("settings_enabled")}</Label></div>
        <div className="flex min-h-11 items-center gap-2"><Switch id="eam-permit-second" checked={d?.second_person !== false} disabled={!canEdit || busy || !d?.enabled} onCheckedChange={(second_person) => void save({ second_person })} />
          <Label htmlFor="eam-permit-second">{t("settings_second")}</Label></div>
        {!canEdit && <p className="text-sm text-muted-foreground">{tr("maintenance:settings.le_droit_parametrer_la_maintenance_est_requis")}</p>}
      </CardContent>
    </Card>
    {d && (d.enabled || d.types.length > 0) && <Card className="lg:col-span-2" data-testid="eam-permit-types">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2"><CardTitle>{t("types_title")}</CardTitle>
        <Button size="sm" disabled={!canEdit || busy} onClick={() => setEditing("new")}>{t("type_add")}</Button></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{t("types_help")}</p>
        <LinesTable label={t("types_title")} empty={t("types_none")} columns={[{ label: t("type"), primary: true }, { label: t("requires_isolation") }, { label: t("max_hours"), numeric: true }, { label: t("precautions"), wide: true }, { label: t("action") }]}
          rows={d.types.map((x) => ({ key: x.id, cells: [<>{x.name} {!x.active && <Badge variant="outline">{t("inactive")}</Badge>}<div className="font-mono text-xs font-normal text-muted-foreground">{x.code}</div></>,
            t(x.requires_isolation ? "yes" : "no"), x.max_hours ?? "—", x.precautions.join(", ") || "—",
            <Button key="e" size="sm" variant="outline" className="max-md:min-h-11" disabled={!canEdit || busy} aria-label={`${t("edit")} ${x.name}`} onClick={() => setEditing(x)}>{t("edit")}</Button>] }))} />
      </CardContent>
    </Card>}
    {editing && <TypeForm type={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await run("save_permit_type", data, t("type_saved"))) setEditing(null); }} />}
  </>;
}

function TypeForm({ type, busy, onClose, onSubmit }: { type: PermitType | null; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void }) {
  const [code, setCode] = useState(type?.code ?? "");
  const [name, setName] = useState(type?.name ?? "");
  const [isolation, setIsolation] = useState(type?.requires_isolation ?? false);
  const [hours, setHours] = useState(type?.max_hours == null ? "" : String(type.max_hours));
  const [lines, setLines] = useState((type?.precautions ?? []).join("\n"));
  const [active, setActive] = useState(type?.active ?? true);
  const hoursOk = hours.trim() === "" || (/^\d{1,3}$/.test(hours.trim()) && Number(hours) >= 1 && Number(hours) <= 720);
  return <FormDialog title={type ? t("type_edit", { name: type.name }) : t("type_add")} busy={busy} canSubmit={/^[A-Za-z0-9_]{1,10}$/.test(code.trim()) && name.trim() !== "" && hoursOk} onClose={onClose}
    onSubmit={() => onSubmit({ ...(type ? { id: type.id, expected_version: type.version } : {}), code: code.trim(), name: name.trim(), requires_isolation: isolation,
      max_hours: hours.trim() === "" ? null : Number(hours), precautions: precautionLines(lines), active })}>
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField id="eam-permit-type-code" label={t("code")} value={code} onChange={setCode} required />
      <TextField id="eam-permit-type-hours" label={t("max_hours")} value={hours} onChange={setHours} />
    </div>
    <TextField id="eam-permit-type-name" label={t("name")} value={name} onChange={setName} required />
    <div className="flex min-h-11 items-center gap-2"><Switch id="eam-permit-type-isolation" checked={isolation} onCheckedChange={setIsolation} /><Label htmlFor="eam-permit-type-isolation">{t("isolation_label")}</Label></div>
    <div className="space-y-1"><Label htmlFor="eam-permit-type-lines">{t("precautions_lines")}</Label>
      <Textarea id="eam-permit-type-lines" rows={5} value={lines} onChange={(e) => setLines(e.target.value)} /></div>
    <div className="flex min-h-11 items-center gap-2"><Switch id="eam-permit-type-active" checked={active} onCheckedChange={setActive} /><Label htmlFor="eam-permit-type-active">{t("active")}</Label></div>
  </FormDialog>;
}

/** Fiche d'un équipement : le permis exigé pour tout travail dessus. Invisible tant que la société n'utilise pas les permis. */
export function EquipmentPermit({ tenantId, equipmentId, value, canEdit }: { tenantId: string; equipmentId: string; value: string | null; canEdit: boolean }) {
  const { data } = usePermitSetup(tenantId);
  const { run, busy } = useMaintenanceRun(tenantId);
  if (!data?.enabled) return null;
  return <Section id="eam-sheet-permit" title={t("title")}>
    <div className="max-w-sm space-y-1">
      <FieldSelect id="eam-equipment-permit" label={t("equipment_label")} value={value ?? ""} disabled={!canEdit || busy} placeholder={t("equipment_none")}
        options={data.types.filter((x) => x.active || x.id === value).map((x) => ({ value: x.id, label: x.name }))}
        onChange={(type_id) => void run("set_permit_requirement", { equipment_id: equipmentId, type_id: type_id || null }, t("equipment_saved"))} />
      <p className="text-xs text-muted-foreground">{t("equipment_help")}</p>
    </div>
  </Section>;
}

/** Contrôle → Permis ouverts : qui travaille sous permis, jusqu'à quand, et ce qui reste cadenassé. */
export function OpenPermits({ rows, pending, canExport }: { rows: Permit[]; pending: boolean; canExport: boolean }) {
  const until = (p: Permit) => (p.valid_to ? formatMoment(p.valid_to) : "—");
  const locks = (p: Permit) => p.locks.filter(lockIsOn).length;
  return <ControlTable<Permit> id="control-permits" title={t("open_title")} help={t("open_help")} rows={rows} pending={pending} empty={t("open_none")}
    columns={[
      { key: "number", label: t("number"), kind: "primary", text: (p) => `${p.number} ${p.type_name}`, sort: (p) => p.number, cell: (p) => <><Link className={`${controlLink} font-mono text-xs`} to={`/maintenance/transactions?tab=orders&order=${p.work_order_id}`}>{p.number}</Link><div>{p.type_name}</div></> },
      { key: "order", label: t("order"), text: (p) => `${p.order_number} ${p.order_title}` },
      { key: "equipment", label: t("equipment"), wide: true, text: (p) => `${p.equipment_code} — ${p.equipment_name}` },
      { key: "status", label: t("status"), filter: "values", text: permitStatusLabel, cell: (p) => <Badge variant={p.expired ? "destructive" : "outline"}>{permitStatusLabel(p)}</Badge> },
      { key: "until", label: t("valid_to"), text: until, sort: (p) => p.valid_to },
      { key: "locks", label: t("locks_on"), text: (p) => String(locks(p)), sort: locks, headClassName: "md:text-right", cellClassName: "md:text-right" },
    ]}
    actions={(shown) => <ExportButtons label={tr("maintenance:control.export")} filename={t("open_file")} disabled={!canExport}
      columns={[t("number"), t("type"), t("order"), t("equipment"), t("status"), t("valid_to"), t("locks_on")].map((header, i) => ({ key: `c${i}`, header }))}
      rows={shown.map((p) => ({ c0: p.number, c1: p.type_name, c2: p.order_number, c3: `${p.equipment_code} ${p.equipment_name}`, c4: permitStatusLabel(p), c5: until(p), c6: locks(p) } as Record<string, string | number>))} />} />;
}
