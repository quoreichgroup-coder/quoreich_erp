import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { formatDate } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceCalendars, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  WEEKDAY_LABEL, parseAmount, workingDaysText,
  type MaintenanceCalendar, type MaintenanceSetup,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { usePaged } from "@/components/maintenance/common/lists";
/**
 * Calendriers industriels (V268) : jours ouvrés de la semaine et exceptions datées (heures du jour, 0 = chômé). Un poste
 * de travail rattaché à un calendrier voit sa capacité journalière calculée par la base à partir de ces règles.
 */
export function CalendarsTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const { calendars, error, isPending } = useMaintenanceCalendars(tenantId);
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<MaintenanceCalendar | "new" | null>(null);
  const canEdit = setup.permissions["maintenance.engineering"] === true;
  const pagedCalendars = usePaged(calendars);
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:calendars.calendriers")}</CardTitle>
      <Button disabled={!canEdit} onClick={() => setEditing("new")}>{tr("maintenance:calendars.nouveau_calendrier")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      {pagedCalendars.search}
      <Table aria-label={tr("maintenance:calendars.calendriers")} mobileColumns={[{ label: tr("maintenance:calendars.code_2"), kind: "primary" }, { label: tr("maintenance:calendars.nom_2") }, { label: tr("maintenance:calendars.jours_ouvres_2") }, { label: tr("maintenance:calendars.exceptions") }, { label: tr("maintenance:calendars.etat") }, { label: tr("maintenance:calendars.actions"), kind: "actions" }]}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:calendars.code_2")}</TableHead><TableHead>{tr("maintenance:calendars.nom_2")}</TableHead><TableHead>{tr("maintenance:calendars.jours_ouvres_2")}</TableHead>
          <TableHead>{tr("maintenance:calendars.exceptions")}</TableHead><TableHead>{tr("maintenance:calendars.etat")}</TableHead><TableHead className="md:text-right">{tr("maintenance:calendars.actions")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {pagedCalendars.rows.map((c) => <TableRow key={c.id}>
            <TableCell className="font-mono text-xs">{c.code}</TableCell><TableCell>{c.name}</TableCell>
            <TableCell>{workingDaysText(c.working_days)}</TableCell>
            <TableCell className="text-xs">{c.exceptions.map((x) => `${formatDate(x.day)} : ${x.hours} h${x.label ? ` (${x.label})` : ""}`).join(" ; ") || "—"}</TableCell>
            <TableCell><Badge variant="outline">{c.active ? tr("maintenance:calendars.actif") : tr("maintenance:calendars.inactif")}</Badge></TableCell>
            <TableCell className="md:text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(c)}>{tr("maintenance:calendars.modifier")}</Button></TableCell>
          </TableRow>)}
          {!isPending && calendars.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
            {tr("maintenance:calendars.aucun_calendrier_sans_calendrier_un_poste")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {pagedCalendars.bar}
    </CardContent>
    {editing && <CalendarDialog item={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("save_calendar", d, tr("maintenance:messages.calendrier_enregistre"))) setEditing(null); }} />}
  </Card>;
}

function CalendarDialog({ item, busy, onClose, onSubmit }: {
  item: MaintenanceCalendar | null; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(item?.code ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [days, setDays] = useState<number[]>(item?.working_days ?? [1, 2, 3, 4, 5]);
  const [active, setActive] = useState(item?.active ?? true);
  const [rows, setRows] = useState(item?.exceptions.map((x) => ({ day: x.day, hours: String(x.hours), label: x.label ?? "" })) ?? []);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const rowsOk = rows.every((r) => r.day && parseAmount(r.hours) !== null);
  return <FormDialog title={item ? tr("maintenance:tpl.calendar_code", { code: item.code }) : tr("maintenance:calendars.nouveau_calendrier")} busy={busy} onClose={onClose}
    canSubmit={Boolean(code.trim() && name.trim() && days.length > 0 && rowsOk)}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : { code }), name, active, working_days: days,
      exceptions: rows.map((r) => ({ day: r.day, hours: parseAmount(r.hours), label: r.label.trim() || null })),
    })}>
    <TextField id="eam-cal-code" label={tr("maintenance:calendars.code")} value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-cal-name" label={tr("maintenance:calendars.nom")} value={name} onChange={setName} />
    <fieldset className="space-y-2"><legend className="text-sm font-medium">{tr("maintenance:calendars.jours_ouvres")}</legend>
      <div className="flex flex-wrap gap-3">
        {WEEKDAY_LABEL.map((l, i) => <label key={l} className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={days.includes(i + 1)}
            onChange={() => setDays(days.includes(i + 1) ? days.filter((d) => d !== i + 1) : [...days, i + 1].sort((a, b) => a - b))} />{l}
        </label>)}
      </div>
    </fieldset>
    <div className="flex items-center gap-2"><Switch id="eam-cal-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-cal-active">{tr("maintenance:calendars.actif")}</Label></div>
    <h3 className="text-sm font-semibold">{tr("maintenance:calendars.exceptions_datees_0_h_jour_chome")}</h3>
    {rows.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[10rem_6rem_1fr_auto] sm:items-end">
      <TextField id={`eam-cal-day-${i}`} label={tr("maintenance:tpl.date_n_req", { n: i + 1 })} type="date" value={r.day} onChange={(v) => set(i, { day: v })} />
      <TextField id={`eam-cal-hours-${i}`} label={tr("maintenance:calendars.heures")} value={r.hours} onChange={(v) => set(i, { hours: v })} />
      <TextField id={`eam-cal-label-${i}`} label={tr("maintenance:calendars.libelle")} value={r.label} onChange={(v) => set(i, { label: v })} />
      <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{tr("maintenance:calendars.retirer")}</Button>
    </div>)}
    <Button size="sm" variant="outline" onClick={() => setRows([...rows, { day: "", hours: "0", label: "" }])}>{tr("maintenance:calendars.ajouter_une_exception")}</Button>
  </FormDialog>;
}
