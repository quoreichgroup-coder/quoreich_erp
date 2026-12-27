import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CodeField, FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { FieldSelect, formatDate, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import type { MaintenanceEngineering, MaintenanceSetup } from "@/lib/maintenance";
import {
  availabilityLabel, availabilityLetter, crewTurn, cycleFromDates, cyclePattern, CYCLE_PRESETS, describeCycle, formatCycle, isUnavailable,
  overlappingMembers, parseCycle, presetLabel, simpleCycle, turnDates, withDown, type Crew, type SimpleCycle, type TurnDates,
  type CrewCalendar, type CrewsData, type RotationPattern,
} from "@/lib/maintenance-crews";
import { OFF_CLASS } from "@/components/maintenance/planning/LoadLegend";
import { getFormatLocale, localIsoDate } from "@/lib/locale-format";
import { useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
import { usePaged } from "@/components/maintenance/common/lists";

/**
 * Lot E6 (V443) : équipes des postes de travail et cycles de rotation, onglet « Équipes » des Données de base (R5).
 * Les deux règles de disponibilité sont un paramètre de la société : elles restent dans Paramètres (CrewAvailabilityRules).
 * Les personnes et leurs
 * congés restent à la RH ; la Maintenance ne voit que l'état d'un jour (travail, repos, férié, absent), jamais le motif.
 */
export function MaintenanceCrews({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const canRead = setup.permissions["maintenance.engineering"] === true || setup.permissions["maintenance.plan"] === true;
  const canEdit = setup.permissions["maintenance.engineering"] === true;
  const data = useMaintenanceRead<CrewsData>(tenantId, "read_crews", {}, canRead);
  const engineering = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering", {}, canEdit);
  const { run, busy } = useMaintenanceRun(tenantId);
  const [rotation, setRotation] = useState<RotationPattern | "new" | null>(null);
  const [crew, setCrew] = useState<Crew | "new" | null>(null);
  const rotations = data.data?.rotations ?? [];
  const crews = data.data?.crews ?? [];
  const pagedRotations = usePaged(rotations);
  const pagedCrews = usePaged(crews);
  return <section aria-labelledby="eam-crews-title" className="space-y-4" data-testid="eam-crews">
    <div>
      <h2 id="eam-crews-title" className="text-lg font-semibold">{tr("maintenance:crews.title")}</h2>
      <p className="text-sm text-muted-foreground">{tr("maintenance:crews.subtitle")}</p>
    </div>
    {!canRead && <p className="text-sm text-muted-foreground">{tr("maintenance:crews.no_right")}</p>}
    <LoadError query={data} />
    {canRead && <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>{tr("maintenance:crews.rotations")}</CardTitle>
          <Button disabled={!canEdit} onClick={() => setRotation("new")}>{tr("maintenance:crews.new_rotation")}</Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {pagedRotations.search}
          <Table aria-label={tr("maintenance:crews.rotations")} mobileColumns={[{ label: tr("maintenance:crews.code"), kind: "primary" }, { label: tr("maintenance:crews.name") }, { label: tr("maintenance:crews.cycle") }, { label: tr("maintenance:crews.actions"), kind: "actions" }]}>
            <TableHeader><TableRow><TableHead>{tr("maintenance:crews.code")}</TableHead><TableHead>{tr("maintenance:crews.name")}</TableHead>
              <TableHead>{tr("maintenance:crews.cycle")}</TableHead><TableHead className="md:text-right">{tr("maintenance:crews.actions")}</TableHead></TableRow></TableHeader>
            <TableBody>
              {pagedRotations.rows.map((r) => <TableRow key={r.id}>
                <TableCell className="font-mono text-xs">{r.code}</TableCell>
                <TableCell>{r.name}{!r.active && <Badge variant="outline" className="ml-2">{tr("maintenance:crews.inactive")}</Badge>}</TableCell>
                <TableCell className="text-sm">{describeCycle(r.day_hours)}</TableCell>
                <TableCell className="md:text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setRotation(r)}>
                  {tr("maintenance:crews.edit")}</Button></TableCell>
              </TableRow>)}
              {data.data && rotations.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
                {tr("maintenance:crews.no_rotation")}</TableCell></TableRow>}
            </TableBody>
          </Table>
          {pagedRotations.bar}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>{tr("maintenance:crews.crews")}</CardTitle>
          <Button disabled={!canEdit} onClick={() => setCrew("new")}>{tr("maintenance:crews.new_crew")}</Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {pagedCrews.search}
          <Table aria-label={tr("maintenance:crews.crews")} mobileColumns={[{ label: tr("maintenance:crews.code"), kind: "primary" }, { label: tr("maintenance:crews.work_center") }, { label: tr("maintenance:crews.members") }, { label: tr("maintenance:crews.actions"), kind: "actions" }]}>
            <TableHeader><TableRow><TableHead>{tr("maintenance:crews.code")}</TableHead><TableHead>{tr("maintenance:crews.work_center")}</TableHead>
              <TableHead>{tr("maintenance:crews.members")}</TableHead><TableHead className="md:text-right">{tr("maintenance:crews.actions")}</TableHead></TableRow></TableHeader>
            <TableBody>
              {pagedCrews.rows.map((c) => <TableRow key={c.id}>
                <TableCell><span className="font-mono text-xs">{c.code}</span> {c.name}
                  {!c.active && <Badge variant="outline" className="ml-2">{tr("maintenance:crews.inactive")}</Badge>}
                  <CrewTurn crew={c} rotations={rotations} /></TableCell>
                <TableCell>{c.work_center_code}</TableCell>
                <TableCell>{c.members.length > 0 && <span className="block text-xs text-muted-foreground">{c.members.map(memberTitle).join(", ")}</span>}{c.members.length || (c.headcount ? tr("maintenance:crews.headcount_only", { count: c.headcount }) : 0)}</TableCell>
                <TableCell className="md:text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setCrew(c)}>
                  {tr("maintenance:crews.edit")}</Button></TableCell>
              </TableRow>)}
              {data.data && crews.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
                {tr("maintenance:crews.no_crew")}</TableCell></TableRow>}
            </TableBody>
          </Table>
          {pagedCrews.bar}
        </CardContent>
      </Card>
    </div>}
    {canRead && setup.permissions["maintenance.plan"] === true && crews.length > 0 && <CrewCalendarCard tenantId={tenantId} crews={crews} />}
    {rotation && <RotationDialog item={rotation === "new" ? null : rotation} busy={busy} onClose={() => setRotation(null)}
      onSubmit={async (d) => { if (await run("save_rotation", d, tr("maintenance:crews.rotation_saved"))) setRotation(null); }} />}
    {crew && <CrewDialog item={crew === "new" ? null : crew} data={data.data} workCenters={engineering.data?.work_centers ?? []} busy={busy}
      onClose={() => setCrew(null)}
      onSubmit={async (d) => { if (await run("save_crew", d, tr("maintenance:crews.crew_saved"))) setCrew(null); }} />}
  </section>;
}

/** Deux réglages de la société : fériés RH retirés de la capacité des équipes, blocage d'une affectation un jour d'indisponibilité. */
export function CrewAvailabilityRules({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const [holidays, setHolidays] = useState(setup.settings.hr_holidays_off !== false);
  const [block, setBlock] = useState(setup.settings.block_unavailable_assignment === true);
  const changed = holidays !== (setup.settings.hr_holidays_off !== false) || block !== (setup.settings.block_unavailable_assignment === true);
  return <Card>
    <CardHeader><CardTitle>{tr("maintenance:crews.rules")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <div className="flex items-start gap-2">
        <Switch id="eam-crews-holidays" checked={holidays} disabled={!canEdit} onCheckedChange={setHolidays} />
        <Label htmlFor="eam-crews-holidays" className="leading-snug">{tr("maintenance:crews.holidays_off")}</Label>
      </div>
      <div className="flex items-start gap-2">
        <Switch id="eam-crews-block" checked={block} disabled={!canEdit} onCheckedChange={setBlock} />
        <Label htmlFor="eam-crews-block" className="leading-snug">{tr("maintenance:crews.block_unavailable")}</Label>
      </div>
      <p className="text-xs text-muted-foreground">{tr("maintenance:crews.privacy_note")}</p>
      <p className="text-xs text-muted-foreground">{tr("maintenance:crews.moved")} <Link className="underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center"
        to="/maintenance/master-data?tab=crews">{tr("maintenance:crews.open_tab")}</Link></p>
      <Button size="sm" disabled={!canEdit || busy || !changed}
        onClick={async () => {
          if (await run("save_settings", { hr_holidays_off: holidays, block_unavailable_assignment: block, expected_version: setup.settings.version },
            tr("maintenance:messages.parametres_enregistres"))) zone.saved();
        }}>{tr("maintenance:crews.save_rules")}</Button>
    </CardContent>
  </Card>;
}

function RotationDialog({ item, busy, onClose, onSubmit }: {
  item: RotationPattern | null; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(item?.code ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [cycle, setCycle] = useState(item ? formatCycle(item.day_hours) : "");
  const [active, setActive] = useState(item?.active ?? true);
  const hours = parseCycle(cycle);
  return <FormDialog title={item ? tr("maintenance:crews.rotation_title", { code: item.code }) : tr("maintenance:crews.new_rotation")} busy={busy}
    onClose={onClose} canSubmit={Boolean(name.trim() && hours)}
    onSubmit={() => onSubmit({ ...(item ? { id: item.id, expected_version: item.version } : code.trim() ? { code } : {}), name, day_hours: hours, active })}>
    <CodeField id="eam-rot-code" code={item?.code} value={code} onChange={setCode} />
    <TextField id="eam-rot-name" label={tr("maintenance:crews.name")} value={name} onChange={setName} required />
    <TextField id="eam-rot-cycle" label={tr("maintenance:crews.cycle_input")} value={cycle} onChange={setCycle} required />
    <p className="text-xs text-muted-foreground" id="eam-rot-cycle-help">
      {hours ? describeCycle(hours) : cycle.trim() ? tr("maintenance:crews.cycle_invalid") : tr("maintenance:crews.cycle_help")}</p>
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={tr("maintenance:crews.presets")}>
      <span className="text-xs text-muted-foreground">{tr("maintenance:crews.presets")}</span>
      {CYCLE_PRESETS.map((p) => <Button key={p} type="button" size="sm" variant="outline" className="h-8 max-md:min-h-11" aria-pressed={cycle === p} onClick={() => setCycle(p)}>{presetLabel(p)}</Button>)}
    </div>
    <div className="flex items-center gap-2"><Switch id="eam-rot-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-rot-active">{tr("maintenance:crews.active")}</Label></div>
  </FormDialog>;
}

const memberTitle = (m: { matricule: string | null; name: string }) => (m.matricule && m.matricule !== m.name ? `${m.matricule} · ${m.name}` : m.name);

/** Où en est l'équipe aujourd'hui : en service jusqu'à sa descente, ou de repos jusqu'à sa montée. */
function CrewTurn({ crew, rotations }: { crew: Crew; rotations: RotationPattern[] }) {
  const pattern = rotations.find((r) => r.id === crew.rotation_id)?.day_hours;
  const turn = crew.active && pattern && crew.cycle_start ? crewTurn(pattern, crew.cycle_start, localIsoDate()) : null;
  return turn && <span className="block text-xs text-muted-foreground" data-testid="eam-crew-turn">
    {tr(turn.on ? "maintenance:crews.turn_on" : "maintenance:crews.turn_off", { day: dayName(turn.until) })}</span>;
}

/** Choix « dates au choix » de la liste des cycles : l'équipe apporte ses propres jours. */
const CUSTOM = "custom";
const NO_DATES: TurnDates = { up: "", down: "", next: "" };
const dayName = (iso: string) => `${new Intl.DateTimeFormat(getFormatLocale(), { weekday: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))} ${formatDate(iso)}`;

interface MemberRow { employee_id: string; valid_from: string; valid_to: string }

function CrewDialog({ item, data, workCenters, busy, onClose, onSubmit }: {
  item: Crew | null; data: CrewsData | undefined; workCenters: { id: string; code: string; name: string; active: boolean }[];
  busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(item?.code ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [wc, setWc] = useState(item?.work_center_id ?? "");
  const [rotation, setRotation] = useState(item?.rotation_id ?? "");
  const rotations = data?.rotations ?? [];
  const pattern = rotations.find((r) => r.id === rotation)?.day_hours;
  // Montée, descente et montée suivante : trois dates libres, n'importe quel jour de la semaine. Un cycle plus composé garde sa seule montée.
  const [cycle, setCycle] = useState<SimpleCycle>((pattern && simpleCycle(pattern)) ?? { work: 7, rest: 7, hours: 12 });
  const [dates, setDates] = useState<TurnDates>(item?.cycle_start ? turnDates(item.cycle_start, cycle) : NO_DATES);
  const [hours, setHours] = useState(String(cycle.hours));
  const byDates = rotation === CUSTOM || Boolean(pattern && simpleCycle(pattern));
  const chosen = byDates ? cycleFromDates(dates, Number(hours.replace(",", "."))) : null;
  const chosenPattern = chosen && cyclePattern(chosen);
  const own = chosenPattern && formatCycle(chosenPattern) !== (pattern && formatCycle(pattern)) ? chosenPattern : null;
  const pickRotation = (id: string) => {
    setRotation(id);
    const found = rotations.find((r) => r.id === id), next = found && simpleCycle(found.day_hours);
    if (!next) return;
    setCycle(next); setHours(String(next.hours));
    if (dates.up) setDates(turnDates(dates.up, next));
  };
  // Changer la montée déplace le tour entier ; changer la descente garde la durée du repos ; changer la montée suivante change le repos.
  const setUp = (up: string) => setDates(up ? turnDates(up, cycle) : { ...dates, up });
  const setDown = (down: string) => {
    const next = withDown(cycle, dates.up, down);
    if (!next) return setDates({ ...dates, down });
    setCycle(next); setDates(turnDates(dates.up, next));
  };
  const setNext = (day: string) => {
    const found = cycleFromDates({ ...dates, next: day }, 1);
    if (found) setCycle({ ...cycle, rest: found.rest });
    setDates({ ...dates, next: day });
  };
  const [headcount, setHeadcount] = useState(item?.headcount ? String(item.headcount) : "");
  const countOk = !headcount.trim() || (/^\d+$/.test(headcount.trim()) && Number(headcount) >= 1 && Number(headcount) <= 500);
  const [active, setActive] = useState(item?.active ?? true);
  const [rows, setRows] = useState<MemberRow[]>(item?.members.map((m) => ({ employee_id: m.employee_id, valid_from: m.valid_from, valid_to: m.valid_to ?? "" })) ?? []);
  const set = (i: number, patch: Partial<MemberRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const members = rows.map((r) => ({ employee_id: r.employee_id, valid_from: r.valid_from, valid_to: r.valid_to || null }));
  const clash = overlappingMembers(members);
  const rowsOk = rows.every((r) => r.employee_id && r.valid_from && (!r.valid_to || r.valid_to >= r.valid_from)) && clash.length === 0;
  const employees = data?.employees ?? [];
  // Un ancien membre devenu inactif à la RH reste lisible dans la liste.
  const known = new Map(employees.map((e) => [e.id, memberTitle(e)]));
  item?.members.forEach((m) => { if (!known.has(m.employee_id)) known.set(m.employee_id, memberTitle(m)); });
  const employeeOptions = [...known].map(([value, label]) => ({ value, label }));
  return <FormDialog title={item ? tr("maintenance:crews.crew_title", { code: item.code }) : tr("maintenance:crews.new_crew")} busy={busy}
    onClose={onClose} canSubmit={Boolean(name.trim() && wc && (!rotation || (byDates ? chosen : dates.up)) && rowsOk && countOk)}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : code.trim() ? { code } : {}), name, work_center_id: wc,
      ...(own ? { cycle: { name: presetLabel(formatCycle(own)), day_hours: own } } : { rotation_id: rotation || null }), cycle_start: rotation ? dates.up : null, headcount: headcount.trim() ? Number(headcount) : null, active, members,
    })}>
    <div className="grid gap-3 sm:grid-cols-2">
      <CodeField id="eam-crew-code" code={item?.code} value={code} onChange={setCode} />
      <TextField id="eam-crew-name" label={tr("maintenance:crews.name")} value={name} onChange={setName} required />
      <FieldSelect id="eam-crew-wc" label={tr("maintenance:crews.work_center")} value={wc} onChange={setWc} placeholder="—"
        options={workCenters.filter((w) => w.active || w.id === wc).map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
      <FieldSelect id="eam-crew-rotation" label={tr("maintenance:crews.rotation")} value={rotation} onChange={pickRotation}
        placeholder={tr("maintenance:crews.no_rotation_choice")}
        options={[...rotations.filter((r) => r.active || r.id === rotation).map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` })), { value: CUSTOM, label: tr("maintenance:crews.custom_rotation") }]} />
      {rotation && <TextField id="eam-crew-start" label={tr("maintenance:crews.turn_up")} type="date" value={dates.up} onChange={setUp} required />}
      {byDates && <>
        <TextField id="eam-crew-down" label={tr("maintenance:crews.turn_down")} type="date" value={dates.down} onChange={setDown} disabled={!dates.up} min={dates.up || undefined} required />
        <TextField id="eam-crew-next" label={tr("maintenance:crews.turn_next")} type="date" value={dates.next} onChange={setNext} disabled={!dates.up} min={dates.down || undefined} required />
        <TextField id="eam-crew-hours" label={tr("maintenance:crews.turn_hours")} type="number" step="0.5" min="0" value={hours} onChange={setHours} required />
      </>}
    </div>
    {byDates && <p className="text-xs text-muted-foreground" data-testid="eam-crew-turn-summary" role="status">
      {chosen ? `${tr("maintenance:crews.turn_summary", { up: dayName(dates.up), down: dayName(dates.down), next: dayName(dates.next) })} ${describeCycle(cyclePattern(chosen))}`
        : dates.up ? tr("maintenance:crews.turn_invalid") : tr("maintenance:crews.turn_help")}</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField id="eam-crew-headcount" label={tr("maintenance:crews.headcount")} type="number" value={headcount} onChange={setHeadcount} />
    </div>
    <p className="text-xs text-muted-foreground">{tr("maintenance:crews.headcount_help")}</p>
    {!rotation && <p className="text-xs text-muted-foreground">{tr("maintenance:crews.no_rotation_help")}</p>}
    <div className="flex items-center gap-2"><Switch id="eam-crew-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-crew-active">{tr("maintenance:crews.active")}</Label></div>
    <h3 className="text-sm font-semibold">{tr("maintenance:crews.members")}</h3>
    {employees.length === 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:crews.no_employee")}</p>}
    {rows.map((r, i) => <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_9rem_9rem_auto] sm:items-end sm:border-0 sm:p-0">
      <FieldSelect id={`eam-crew-member-${i}`} label={tr("maintenance:crews.member_n", { n: i + 1 })} value={r.employee_id}
        onChange={(v) => set(i, { employee_id: v })} placeholder="—" options={employeeOptions} />
      <TextField id={`eam-crew-from-${i}`} label={tr("maintenance:crews.valid_from")} type="date" value={r.valid_from} onChange={(v) => set(i, { valid_from: v })} />
      <TextField id={`eam-crew-to-${i}`} label={tr("maintenance:crews.valid_to")} type="date" value={r.valid_to} onChange={(v) => set(i, { valid_to: v })} />
      <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-9" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
        {tr("maintenance:crews.remove")}</Button>
    </div>)}
    {clash.length > 0 && <p role="alert" className="text-sm text-destructive">{tr("maintenance:crews.overlap")}</p>}
    <Button size="sm" variant="outline" disabled={employees.length === 0}
      onClick={() => setRows([...rows, { employee_id: "", valid_from: new Date().toISOString().slice(0, 10), valid_to: "" }])}>
      {tr("maintenance:crews.add_member")}</Button>
  </FormDialog>;
}

/** Calendrier du mois : grille jour par jour sur grand écran, liste des jours non travaillés sur téléphone (pas de grille imposée). */
function CrewCalendarCard({ tenantId, crews }: { tenantId: string; crews: Crew[] }) {
  const [crewId, setCrewId] = useState(crews[0].id);
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const q = useMaintenanceRead<CrewCalendar>(tenantId, "read_crew_calendar", { crew_id: crewId, month }, valid && crews.some((c) => c.id === crewId));
  const crew = crews.find((c) => c.id === crewId);
  // Première ligne : l'équipe elle-même, lisible avant de nommer les personnes.
  const members = [...(q.data?.shift ? [{ employee_id: "shift", name: tr("maintenance:crews.shift_row", { name: crew?.name ?? "" }), days: q.data.shift }] : []), ...(q.data?.members ?? [])];
  const days = members[0]?.days.map((d) => d.day) ?? [];
  return <Card data-testid="eam-crew-calendar">
    <CardHeader className="space-y-3">
      <CardTitle>{tr("maintenance:crews.calendar")}</CardTitle>
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <FieldSelect id="eam-crew-cal-crew" label={tr("maintenance:crews.crew")} value={crewId} onChange={setCrewId}
          options={crews.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))} />
        <TextField id="eam-crew-cal-month" label={tr("maintenance:crews.month")} type="month" value={month} onChange={setMonth} />
      </div>
      <p className="text-xs text-muted-foreground">{tr("maintenance:crews.legend")}</p>
    </CardHeader>
    <CardContent>
      <LoadError query={q} />
      {q.data && members.length === 0 && <p className="text-sm text-muted-foreground">{tr("maintenance:crews.calendar_empty")}</p>}
      {members.length > 0 && <>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-xs" aria-label={tr("maintenance:crews.calendar")}>
            <thead><tr><th scope="col" className="sticky left-0 bg-card p-1 text-left">{tr("maintenance:crews.member")}</th>
              {days.map((d) => <th key={d} scope="col" className="p-1 text-center font-normal text-muted-foreground">{Number(d.slice(8, 10))}</th>)}</tr></thead>
            <tbody>{members.map((m) => <tr key={m.employee_id} className="border-t">
              <th scope="row" className="sticky left-0 whitespace-nowrap bg-card p-1 text-left font-medium">{m.name}</th>
              {m.days.map((d) => <td key={d.day} title={`${formatDate(d.day)} : ${availabilityLabel(d.state)}`}
                className={`p-1 text-center ${isUnavailable(d.state) ? OFF_CLASS : d.state === "work" || d.state === "partial" ? "bg-primary/15 font-semibold" : "text-muted-foreground"}`}>
                {availabilityLetter(d.state)}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
        <ul className="space-y-3 md:hidden">{members.map((m) => {
          const off = m.days.filter((d) => d.state === "absent" || d.state === "holiday" || d.state === "partial");
          return <li key={m.employee_id} className="rounded-md border p-3 text-sm">
            <p className="font-medium">{m.name}</p>
            <p className="text-muted-foreground">{tr("maintenance:crews.month_summary", {
              worked: m.days.filter((d) => d.state === "work" || d.state === "partial").length,
              rest: m.days.filter((d) => d.state === "rest").length })}</p>
            {off.length > 0 && <ul className="mt-1 flex flex-wrap gap-1">{off.map((d) => <li key={d.day}>
              <Badge variant="outline">{formatDate(d.day)} · {availabilityLabel(d.state)}</Badge></li>)}</ul>}
          </li>;
        })}</ul>
      </>}
    </CardContent>
  </Card>;
}
