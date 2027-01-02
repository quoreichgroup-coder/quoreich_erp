import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMaintenanceCalendars } from "@/hooks/use-maintenance";
import { FieldSelect, formatHours, formatMoney, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { CodeField, FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { parseAmount } from "@/lib/maintenance";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { type MaintenanceEngineering, type MaintenanceSetup, type MaintenanceWorkCenter, type MaintenanceCalendar } from "@/lib/maintenance";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { tr } from "@/i18n";
import { usePaged } from "@/components/maintenance/common/lists";

/** Postes de travail (V266) : capacité journalière et taux horaire, qui valorise la main-d'œuvre des ordres. */
export function WorkCentersTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const data = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering");
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<MaintenanceWorkCenter | "new" | null>(null);
  const canEdit = setup.permissions["maintenance.engineering"] === true || setup.permissions["maintenance.master_data"] === true;
  const centers = data.data?.work_centers ?? [];
  const { calendars } = useMaintenanceCalendars(tenantId);
  const grid = useGrid<MaintenanceWorkCenter>("work-centers", [
    { key: "code", label: tr("maintenance:master_data.code"), kind: "primary", text: (c) => c.code, cellClassName: "font-mono text-xs", cell: (c) => <>{c.code}</> },
    { key: "name", label: tr("maintenance:master_data.nom"), text: (c) => c.name, cell: (c) => <>{c.name}</> },
    { key: "hours", label: tr("maintenance:master_data.heures_par_jour"), text: (c) => formatHours(c.hours_per_day), sort: (c) => c.hours_per_day, headClassName: "md:text-right", cellClassName: "md:text-right", cell: (c) => <>{formatHours(c.hours_per_day)}</> },
    { key: "headcount", label: tr("maintenance:master_data.effectif"), text: (c) => String(c.headcount), sort: (c) => c.headcount, headClassName: "md:text-right", cellClassName: "md:text-right", cell: (c) => <>{c.headcount}</> },
    { key: "rate", label: tr("maintenance:master_data.taux_horaire"), text: (c) => c.hourly_rate === null ? "" : formatMoney(c.hourly_rate), sort: (c) => c.hourly_rate, headClassName: "md:text-right", cellClassName: "md:text-right", cell: (c) => <>{c.hourly_rate === null ? "—" : formatMoney(c.hourly_rate)}</> },
    { key: "calendar", label: tr("maintenance:master_data.calendrier"), filter: "values", text: (c) => calendars.find((x) => x.id === c.calendar_id)?.code ?? tr("maintenance:master_data.lunven"), cell: (c) => <>{calendars.find((x) => x.id === c.calendar_id)?.code ?? <span className="text-muted-foreground">{tr("maintenance:master_data.lunven")}</span>}</> },
    { key: "state", label: tr("maintenance:master_data.etat"), filter: "values", text: (c) => c.active ? tr("maintenance:master_data.actif") : tr("maintenance:master_data.inactif"), cell: (c) => <><Badge variant="outline">{c.active ? tr("maintenance:master_data.actif") : tr("maintenance:master_data.inactif")}</Badge></> },
    { key: "actions", label: tr("maintenance:master_data.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "md:text-right", cell: (c) => <><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(c)}>{tr("maintenance:master_data.modifier")}</Button></> },
  ], centers);
  const pagedGridRows = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between">
      <CardTitle>{tr("maintenance:master_data.postes_de_travail")}</CardTitle>
      <Button disabled={!canEdit} onClick={() => setEditing("new")}>{tr("maintenance:master_data.nouveau_poste")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <LoadError query={data} />
      <GridStatus grid={grid} />
      {pagedGridRows.search}
      <Table aria-label={tr("maintenance:master_data.postes_de_travail")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {pagedGridRows.rows.map((c) => <TableRow key={c.id}>{grid.cells(c)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {data.data && centers.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:master_data.aucun_poste_de_travail")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedGridRows.bar}
    </CardContent>
    {editing && <WorkCenterDialog center={editing === "new" ? null : editing} calendars={calendars} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("save_work_center", d, tr("maintenance:messages.poste_de_travail_enregistre"))) setEditing(null); }} />}
  </Card>;
}

function WorkCenterDialog({ center, calendars, busy, onClose, onSubmit }: {
  center: MaintenanceWorkCenter | null; calendars: MaintenanceCalendar[]; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const currency = useTenantCurrency();
  const [code, setCode] = useState(center?.code ?? "");
  const [name, setName] = useState(center?.name ?? "");
  const [hours, setHours] = useState(String(center?.hours_per_day ?? 8));
  const [headcount, setHeadcount] = useState(String(center?.headcount ?? 1));
  const [rate, setRate] = useState(center?.hourly_rate === null || center?.hourly_rate === undefined ? "" : String(center.hourly_rate));
  const [active, setActive] = useState(center?.active ?? true);
  const [calendar, setCalendar] = useState(center?.calendar_id ?? "");
  return <FormDialog title={center ? tr("maintenance:tpl.center_code", { code: center.code }) : tr("maintenance:master_data.nouveau_poste_de_travail")} busy={busy} onClose={onClose}
    canSubmit={Boolean(name.trim() && parseAmount(hours) && parseAmount(headcount))}
    onSubmit={() => onSubmit({
      ...(center ? { id: center.id, expected_version: center.version } : code.trim() ? { code } : {}),
      name, hours_per_day: parseAmount(hours), headcount: parseAmount(headcount), hourly_rate: parseAmount(rate), active, calendar_id: calendar || null,
    })}>
    <CodeField id="eam-center-code" code={center?.code} value={code} onChange={setCode} />
    <TextField id="eam-center-name" label={tr("maintenance:master_data.nom")} value={name} onChange={setName} required />
    <TextField id="eam-center-hours" label={tr("maintenance:master_data.heures_par_jour")} value={hours} onChange={setHours} required />
    <TextField id="eam-center-headcount" label={tr("maintenance:master_data.effectif")} value={headcount} onChange={setHeadcount} required />
    <TextField id="eam-center-rate" label={tr("maintenance:master_data.taux_horaire_xof", { currency })} value={rate} onChange={setRate} />
    <FieldSelect id="eam-center-calendar" label={tr("maintenance:master_data.calendrier")} value={calendar} onChange={setCalendar} placeholder={tr("maintenance:master_data.lundi_a_vendredi")}
      options={calendars.filter((c) => c.active || c.id === calendar).map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))} />
    <div className="flex items-center gap-2"><Switch id="eam-center-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-center-active">{tr("maintenance:master_data.actif")}</Label></div>
  </FormDialog>;
}
