import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMaintenanceCalendars } from "@/hooks/use-maintenance";
import { FieldSelect, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { parseAmount } from "@/lib/maintenance";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { type MaintenanceEngineering, type MaintenanceSetup, type MaintenanceWorkCenter, type MaintenanceCalendar } from "@/lib/maintenance";
import { tr } from "@/i18n";

/** Postes de travail (V266) : capacité journalière et taux horaire, qui valorise la main-d'œuvre des ordres. */
export function WorkCentersTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const data = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering");
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<MaintenanceWorkCenter | "new" | null>(null);
  const canEdit = setup.permissions["maintenance.engineering"] === true || setup.permissions["maintenance.master_data"] === true;
  const centers = data.data?.work_centers ?? [];
  const { calendars } = useMaintenanceCalendars(tenantId);
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between">
      <CardTitle>{tr("maintenance:master_data.postes_de_travail")}</CardTitle>
      <Button disabled={!canEdit} onClick={() => setEditing("new")}>{tr("maintenance:master_data.nouveau_poste")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {data.error && <p role="alert" className="text-sm text-destructive">{data.error.message}</p>}
      <Table aria-label={tr("maintenance:master_data.postes_de_travail")} mobileColumns={[{ label: tr("maintenance:master_data.code"), kind: "primary" }, { label: tr("maintenance:master_data.nom") }, { label: tr("maintenance:master_data.heures_par_jour") }, { label: tr("maintenance:master_data.effectif") }, { label: tr("maintenance:master_data.taux_horaire") }, { label: tr("maintenance:master_data.calendrier") }, { label: tr("maintenance:master_data.etat") }, { label: tr("maintenance:master_data.actions"), kind: "actions" }]}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:master_data.code")}</TableHead><TableHead>{tr("maintenance:master_data.nom")}</TableHead><TableHead className="md:text-right">{tr("maintenance:master_data.heures_par_jour")}</TableHead>
          <TableHead className="md:text-right">{tr("maintenance:master_data.effectif")}</TableHead><TableHead className="md:text-right">{tr("maintenance:master_data.taux_horaire")}</TableHead><TableHead>{tr("maintenance:master_data.calendrier")}</TableHead><TableHead>{tr("maintenance:master_data.etat")}</TableHead>
          <TableHead className="md:text-right">{tr("maintenance:master_data.actions")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {centers.map((c) => <TableRow key={c.id}>
            <TableCell className="font-mono text-xs">{c.code}</TableCell><TableCell>{c.name}</TableCell>
            <TableCell className="md:text-right">{formatHours(c.hours_per_day)}</TableCell><TableCell className="md:text-right">{c.headcount}</TableCell>
            <TableCell className="md:text-right">{c.hourly_rate === null ? "—" : formatMoney(c.hourly_rate)}</TableCell>
            <TableCell>{calendars.find((x) => x.id === c.calendar_id)?.code ?? <span className="text-muted-foreground">{tr("maintenance:master_data.lunven")}</span>}</TableCell>
            <TableCell><Badge variant="outline">{c.active ? tr("maintenance:master_data.actif") : tr("maintenance:master_data.inactif")}</Badge></TableCell>
            <TableCell className="md:text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(c)}>{tr("maintenance:master_data.modifier")}</Button></TableCell>
          </TableRow>)}
          {data.data && centers.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">{tr("maintenance:master_data.aucun_poste_de_travail")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <WorkCenterDialog center={editing === "new" ? null : editing} calendars={calendars} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("save_work_center", d, tr("maintenance:messages.poste_de_travail_enregistre"))) setEditing(null); }} />}
  </Card>;
}

function WorkCenterDialog({ center, calendars, busy, onClose, onSubmit }: {
  center: MaintenanceWorkCenter | null; calendars: MaintenanceCalendar[]; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(center?.code ?? "");
  const [name, setName] = useState(center?.name ?? "");
  const [hours, setHours] = useState(String(center?.hours_per_day ?? 8));
  const [headcount, setHeadcount] = useState(String(center?.headcount ?? 1));
  const [rate, setRate] = useState(center?.hourly_rate === null || center?.hourly_rate === undefined ? "" : String(center.hourly_rate));
  const [active, setActive] = useState(center?.active ?? true);
  const [calendar, setCalendar] = useState(center?.calendar_id ?? "");
  return <FormDialog title={center ? tr("maintenance:tpl.center_code", { code: center.code }) : tr("maintenance:master_data.nouveau_poste_de_travail")} busy={busy} onClose={onClose}
    canSubmit={Boolean(code.trim() && name.trim() && parseAmount(hours) && parseAmount(headcount))}
    onSubmit={() => onSubmit({
      ...(center ? { id: center.id, expected_version: center.version } : { code }),
      name, hours_per_day: parseAmount(hours), headcount: parseAmount(headcount), hourly_rate: parseAmount(rate), active, calendar_id: calendar || null,
    })}>
    <TextField id="eam-center-code" label={tr("maintenance:master_data.code")} value={code} onChange={setCode} required disabled={Boolean(center)} />
    <TextField id="eam-center-name" label={tr("maintenance:master_data.nom")} value={name} onChange={setName} required />
    <TextField id="eam-center-hours" label={tr("maintenance:master_data.heures_par_jour")} value={hours} onChange={setHours} required />
    <TextField id="eam-center-headcount" label={tr("maintenance:master_data.effectif")} value={headcount} onChange={setHeadcount} required />
    <TextField id="eam-center-rate" label={tr("maintenance:master_data.taux_horaire_xof")} value={rate} onChange={setRate} />
    <FieldSelect id="eam-center-calendar" label={tr("maintenance:master_data.calendrier")} value={calendar} onChange={setCalendar} placeholder={tr("maintenance:master_data.lundi_a_vendredi")}
      options={calendars.filter((c) => c.active || c.id === calendar).map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))} />
    <div className="flex items-center gap-2"><Switch id="eam-center-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-center-active">{tr("maintenance:master_data.actif")}</Label></div>
  </FormDialog>;
}
