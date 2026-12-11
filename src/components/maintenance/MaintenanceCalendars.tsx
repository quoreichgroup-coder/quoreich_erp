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

/**
 * Calendriers industriels (V253) : jours ouvrés de la semaine et exceptions datées (heures du jour, 0 = chômé). Un poste
 * de travail rattaché à un calendrier voit sa capacité journalière calculée par la base à partir de ces règles.
 */
export function CalendarsTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const { calendars, error, isPending } = useMaintenanceCalendars(tenantId);
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<MaintenanceCalendar | "new" | null>(null);
  const canEdit = setup.permissions["maintenance.engineering"] === true;
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>Calendriers</CardTitle>
      <Button disabled={!canEdit} onClick={() => setEditing("new")}>Nouveau calendrier</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      <Table aria-label="Calendriers">
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Nom</TableHead><TableHead>Jours ouvrés</TableHead>
          <TableHead>Exceptions</TableHead><TableHead>État</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
        <TableBody>
          {calendars.map((c) => <TableRow key={c.id}>
            <TableCell className="font-mono text-xs">{c.code}</TableCell><TableCell>{c.name}</TableCell>
            <TableCell>{workingDaysText(c.working_days)}</TableCell>
            <TableCell className="text-xs">{c.exceptions.map((x) => `${formatDate(x.day)} : ${x.hours} h${x.label ? ` (${x.label})` : ""}`).join(" ; ") || "—"}</TableCell>
            <TableCell><Badge variant="outline">{c.active ? "Actif" : "Inactif"}</Badge></TableCell>
            <TableCell className="text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(c)}>Modifier</Button></TableCell>
          </TableRow>)}
          {!isPending && calendars.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
            Aucun calendrier : sans calendrier, un poste travaille du lundi au vendredi.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <CalendarDialog item={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("save_calendar", d, "Calendrier enregistré")) setEditing(null); }} />}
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
  return <FormDialog title={item ? `Calendrier ${item.code}` : "Nouveau calendrier"} busy={busy} onClose={onClose}
    canSubmit={Boolean(code.trim() && name.trim() && days.length > 0 && rowsOk)}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : { code }), name, active, working_days: days,
      exceptions: rows.map((r) => ({ day: r.day, hours: parseAmount(r.hours), label: r.label.trim() || null })),
    })}>
    <TextField id="eam-cal-code" label="Code *" value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-cal-name" label="Nom *" value={name} onChange={setName} />
    <fieldset className="space-y-2"><legend className="text-sm font-medium">Jours ouvrés *</legend>
      <div className="flex flex-wrap gap-3">
        {WEEKDAY_LABEL.map((l, i) => <label key={l} className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={days.includes(i + 1)}
            onChange={() => setDays(days.includes(i + 1) ? days.filter((d) => d !== i + 1) : [...days, i + 1].sort((a, b) => a - b))} />{l}
        </label>)}
      </div>
    </fieldset>
    <div className="flex items-center gap-2"><Switch id="eam-cal-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-cal-active">Actif</Label></div>
    <h3 className="text-sm font-semibold">Exceptions datées (0 h = jour chômé)</h3>
    {rows.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[10rem_6rem_1fr_auto] sm:items-end">
      <TextField id={`eam-cal-day-${i}`} label={`Date ${i + 1} *`} type="date" value={r.day} onChange={(v) => set(i, { day: v })} />
      <TextField id={`eam-cal-hours-${i}`} label="Heures" value={r.hours} onChange={(v) => set(i, { hours: v })} />
      <TextField id={`eam-cal-label-${i}`} label="Libellé" value={r.label} onChange={(v) => set(i, { label: v })} />
      <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Retirer</Button>
    </div>)}
    <Button size="sm" variant="outline" onClick={() => setRows([...rows, { day: "", hours: "0", label: "" }])}>Ajouter une exception</Button>
  </FormDialog>;
}
