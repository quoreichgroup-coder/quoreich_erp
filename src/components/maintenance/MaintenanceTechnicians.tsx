import { TechnicianChart } from "@/components/maintenance/charts-lazy";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButtons } from "@/components/ExportButtons";
import { FieldSelect, formatDate, formatHours, formatMoment, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { useRun } from "@/components/maintenance/common/lists";
import { useMaintenanceOrder, useMaintenanceRead, useMaintenanceSetup } from "@/hooks/use-maintenance";
import { appConfirm } from "@/lib/app-dialogs";
import { toLocalInput } from "@/lib/maintenance";
import { EMPTY_SPAN, spanHours, spanPayload, type WorkSpan } from "@/lib/maintenance-release";
import { WorkSpanFields } from "@/components/maintenance/orders/WorkSpan";
import { PartsDialog } from "@/components/maintenance/orders/OrderDialogs";
import { ChecksDialog } from "@/components/maintenance/MaintenanceTaskLists";
import { JobCardPreview } from "@/components/maintenance/JobCard";
import { getFormatLocale } from "@/lib/locale-format";
import { TREND_MONTHS, monthLabel, type TrendMonths } from "@/lib/maintenance-trends";
import {
  groupByDay, remainingPlanned, type MaintenanceTechnician, type MyWorkItem, type TechnicianHours, personLabel } from "@/lib/maintenance-technicians";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { availabilityLabel, isUnavailable } from "@/lib/maintenance-crews";
import { tr } from "@/i18n";
import { usePaged } from "@/components/maintenance/common/lists";

/** Membres qui exécutent la maintenance : affectation et saisie pour un collègue. */
export function useTechnicians(tenantId: string, enabled = true, day?: string | null) {
  return useMaintenanceRead<{ technicians: MaintenanceTechnician[] }>(tenantId, "read_technicians", day ? { day } : {}, enabled);
}

/** Affecter une opération à un technicien, ou retirer l'affectation (« Personne »). */
export function AssignDialog({ tenantId, seq, day, current, me, busy, onClose, onSubmit }: {
  tenantId: string; seq: number; day?: string | null; current: string | null; me?: string; busy: boolean; onClose: () => void;
  onSubmit: (userId: string | null) => void;
}) {
  // E6 : avec le jour prévu, la base renvoie l'état de chacun (absent, repos, férié) à qui planifie ; jamais le motif.
  const people = useTechnicians(tenantId, true, day);
  const [user, setUser] = useState(current ?? "");
  const chosen = people.data?.technicians.find((t) => t.id === user);
  const optionLabel = (t: MaintenanceTechnician) => {
    const base = t.id === me ? `${personLabel(t.name)} (${tr("maintenance:technicians.worker_me")})` : personLabel(t.name);
    return isUnavailable(t.availability) ? `${base} · ${availabilityLabel(t.availability)}` : base;
  };
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:technicians.assign_title", { seq })}</DialogTitle></DialogHeader>
      <FieldSelect id="eam-assign-user" label={tr("maintenance:technicians.assignee")} value={user} onChange={setUser}
        placeholder={tr("maintenance:technicians.nobody")}
        options={(people.data?.technicians ?? []).map((t) => ({ value: t.id, label: optionLabel(t) }))} />
      {day && <p className="text-xs text-muted-foreground">{tr("maintenance:crews.assign_day", { day: formatDate(day) })}</p>}
      {chosen && isUnavailable(chosen.availability) && <p role="alert" className="rounded-md border border-destructive/40 p-2 text-sm" data-testid="eam-assign-unavailable">
        {tr("maintenance:crews.assign_warning", { name: personLabel(chosen.name), state: availabilityLabel(chosen.availability) })}</p>}
      <LoadError query={people} />
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || (user || null) === current} onClick={() => onSubmit(user || null)}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

/**
 * « Mes travaux » (onglet de Transactions) : cartes empilées, pensées d'abord pour le téléphone. Ni taux ni coût (D-D).
 * La saisie du temps reprend l'action « confirm » de l'ordre, sur l'opération affectée.
 */
export function MyWork({ tenantId, onOpenOrder }: { tenantId: string; onOpenOrder: (id: string) => void }) {
  const q = useMaintenanceRead<{ items: MyWorkItem[] }>(tenantId, "read_my_work");
  const { run, busy } = useRun(tenantId);
  const [entry, setEntry] = useState<{ item: MyWorkItem; finish: boolean } | null>(null);
  // V468 : outil ouvert depuis la carte (pièces, contrôles, job card) ; l'ordre n'est lu qu'à ce moment.
  const [tool, setTool] = useState<{ item: MyWorkItem; kind: "parts" | "checks" | "card" } | null>(null);
  const setup = useMaintenanceSetup(tenantId);
  const canClose = setup.data?.permissions["maintenance.close"] === true;
  const items = q.data?.items ?? [];
  const start = (item: MyWorkItem) => void run("start_operation", { id: item.order_id, expected_version: item.order_version,
    operation_id: item.operation_id }, tr("maintenance:work.started"));
  return <section aria-labelledby="eam-my-work-title" className="space-y-3" data-testid="eam-my-work">
    <div>
      <h2 id="eam-my-work-title" className="text-lg font-semibold">{tr("maintenance:technicians.title")}</h2>
      <p className="text-sm text-muted-foreground">{tr("maintenance:technicians.subtitle")}</p>
    </div>
    <LoadError query={q} />
    {q.isPending && <p className="text-sm text-muted-foreground">{tr("maintenance:transactions.chargement")}</p>}
    {q.data && items.length === 0 && <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{tr("maintenance:technicians.empty")}</p>}
    {groupByDay(items).map((g) => <div key={g.day ?? "none"} className="space-y-2">
      <h3 className="text-sm font-medium text-muted-foreground">{g.day ? formatDate(g.day) : tr("maintenance:technicians.no_date")}</h3>
      <ul className="grid gap-3 md:grid-cols-2">{g.items.map((item) => <li key={item.operation_id}>
        <Card data-testid="eam-my-work-item">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{item.order_number} · {item.seq}. {item.description}</CardTitle>
            <p className="text-sm text-muted-foreground">{[item.equipment_code, item.equipment_name].filter(Boolean).join(" ")}{item.title ? ` · ${item.title}` : ""}</p>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {item.instructions && <p className="whitespace-pre-line text-muted-foreground">{item.instructions}</p>}
            {item.requires_shutdown && <p className="font-medium">{tr("maintenance:technicians.shutdown")}</p>}
            {(item.notification_number || item.breakdown_open || item.started_at) && <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" data-testid="eam-my-work-facts">
              {item.notification_number && <span>{tr("maintenance:work.notice", { number: item.notification_number })}</span>}
              {item.breakdown_open && <span className="font-semibold text-foreground">{tr("maintenance:work.breakdown")}</span>}
              {item.started_at && <span>{tr("maintenance:work.started_since", { moment: formatMoment(item.started_at) })}</span>}
            </p>}
            {isUnavailable(item.availability) && <p className="font-medium" data-testid="eam-my-work-unavailable">
              {tr("maintenance:crews.my_work_warning", { state: availabilityLabel(item.availability) })}</p>}
            <dl className="grid grid-cols-3 gap-2">
              <div><dt className="text-xs text-muted-foreground">{tr("maintenance:technicians.planned")}</dt><dd>{formatHours(item.planned_hours)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{tr("maintenance:technicians.mine")}</dt><dd>{formatHours(item.my_hours)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{tr("maintenance:technicians.remaining")}</dt><dd>{formatHours(remainingPlanned(item))}</dd></div>
            </dl>
            <div className="flex flex-wrap gap-2">
              {/* Une seule action mise en avant : démarrer, puis terminer. */}
              {item.started_at
                ? <Button className="min-h-11" disabled={busy} onClick={() => setEntry({ item, finish: true })}>{tr("maintenance:work.finish")}</Button>
                : <Button className="min-h-11" disabled={busy} onClick={() => start(item)}>{tr("maintenance:work.start")}</Button>}
              <Button className="min-h-11" variant="outline" onClick={() => setEntry({ item, finish: false })}>{tr("maintenance:technicians.enter_time")}</Button>
              <Button className="min-h-11" variant="outline" onClick={() => onOpenOrder(item.order_id)}>{tr("maintenance:technicians.open_order")}</Button>
            </div>
            <div role="group" aria-label={tr("maintenance:work.tools", { number: item.order_number, seq: item.seq })} className="flex flex-wrap gap-2" data-testid="eam-my-work-tools">
              {Number(item.parts_to_issue) > 0 && <Button className="min-h-11" size="sm" variant="ghost" onClick={() => setTool({ item, kind: "parts" })}>
                {tr("maintenance:work.issue_parts", { count: Number(item.parts_to_issue) })}</Button>}
              {Number(item.pending_checks) > 0 && <Button className="min-h-11" size="sm" variant="ghost" onClick={() => setTool({ item, kind: "checks" })}>
                {tr("maintenance:work.enter_checks", { count: Number(item.pending_checks) })}</Button>}
              <Button className="min-h-11" size="sm" variant="ghost" onClick={() => setTool({ item, kind: "card" })}>{tr("maintenance:work.job_card")}</Button>
            </div>
          </CardContent>
        </Card>
      </li>)}</ul>
    </div>)}
    {entry && <MyTimeDialog item={entry.item} finish={entry.finish} busy={busy} onClose={() => setEntry(null)} onSubmit={async (data) => {
      const { item } = entry;
      if (!await run("confirm", { id: item.order_id, expected_version: item.order_version, operation_id: item.operation_id, ...data },
        tr("maintenance:messages.temps_enregistre"))) return;
      setEntry(null);
      // Dernière opération terminée : la clôture technique est proposée à qui en a le droit.
      if (data.final === true && Number(item.open_operations) === 1 && canClose
        && await appConfirm(tr("maintenance:work.close_now", { number: item.order_number }))) onOpenOrder(item.order_id);
    }} />}
    {tool && <MyWorkTool tenantId={tenantId} item={tool.item} kind={tool.kind} onClose={() => setTool(null)} />}
  </section>;
}

/** Outil d'une carte : l'ordre est lu, puis la fenêtre habituelle de l'ordre s'ouvre (pièces, contrôles) ou l'aperçu de la job card. */
function MyWorkTool({ tenantId, item, kind, onClose }: { tenantId: string; item: MyWorkItem; kind: "parts" | "checks" | "card"; onClose: () => void }) {
  const order = useMaintenanceOrder(tenantId, item.order_id);
  const { run, busy } = useRun(tenantId);
  if (!order.data) return order.error ? <LoadError query={order} /> : null;
  const o = order.data;
  const base = { id: o.id, expected_version: o.version };
  if (kind === "card") return <JobCardPreview tenantId={tenantId} order={o} onClose={onClose} />;
  if (kind === "parts") return <PartsDialog order={o} mode="issue" busy={busy} onClose={onClose} onSubmit={async (data) => {
    if (await run("issue_parts", { ...base, ...data }, tr("maintenance:messages.pieces_sorties_du_stock"))) onClose();
  }} />;
  return <ChecksDialog order={o} busy={busy} onClose={onClose} onSubmit={async (data) => {
    if (await run("record_checks", { ...base, ...data }, tr("maintenance:messages.controles_enregistres"))) onClose();
  }} />;
}

function MyTimeDialog({ item, finish = false, busy, onClose, onSubmit }: {
  item: MyWorkItem; finish?: boolean; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [hours, setHours] = useState("");
  const [workDate, setWorkDate] = useState("");
  const [notes, setNotes] = useState("");
  const [final, setFinal] = useState(finish);
  // « Terminer » : le début vient du démarrage, la fin de l'instant présent ; la durée s'en déduit.
  const [span, setSpan] = useState<WorkSpan>(() => finish && item.started_at
    ? { start: toLocalInput(item.started_at), end: toLocalInput(new Date().toISOString()), remaining: "" } : EMPTY_SPAN);
  const fromSpan = hours.trim() === "" ? spanHours(span.start, span.end) : null;
  const extra = spanPayload(span, final);
  const parsed = fromSpan !== null ? fromSpan : hours.trim() === "" && final ? 0 : Number(hours.replace(",", "."));
  const valid = extra !== null && Number.isFinite(parsed) && parsed >= 0 && parsed <= 24 && (parsed > 0 || (final && notes.trim() !== ""));
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr(finish ? "maintenance:work.finish_title" : "maintenance:technicians.time_title", { number: item.order_number, seq: item.seq })}</DialogTitle></DialogHeader>
      <div className="max-h-[70vh] space-y-3 overflow-y-auto">
        <WorkSpanFields id="eam-my-span" span={span} onChange={setSpan} final={final} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="eam-my-hours">{tr("maintenance:transactions.duree_reelle_heures")}</Label>
            <Input id="eam-my-hours" inputMode="decimal" className="text-base" value={hours} onChange={(e) => setHours(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-my-date">{tr("maintenance:transactions.date_des_travaux")}</Label>
            <Input id="eam-my-date" type="date" className="text-base" value={workDate} onChange={(e) => setWorkDate(e.target.value)} /></div>
        </div>
        <div className="space-y-1"><Label htmlFor="eam-my-notes">{tr("maintenance:transactions.notes")}</Label>
          <Textarea id="eam-my-notes" className="text-base" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="flex items-center gap-2"><Switch id="eam-my-final" checked={final} onCheckedChange={setFinal} />
          <Label htmlFor="eam-my-final">{tr("maintenance:transactions.travaux_termines_confirmation_finale")}</Label></div>
        {final && parsed === 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:ui.final_without_hours")}</p>}
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !valid} onClick={() => onSubmit({ ...(fromSpan !== null ? {} : { hours: parsed }), work_date: workDate || null,
          notes: notes || null, final, ...extra })}>
          {tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}

/** Rapports : heures par technicien et par mois (droit des rapports, vérifié par la base). */
export function TechnicianHoursReport({ tenantId, canExport }: { tenantId: string; canExport: boolean }) {
  const [months, setMonths] = useState<TrendMonths>(6);
  const q = useMaintenanceRead<TechnicianHours>(tenantId, "read_technician_hours", { months });
  const locale = getFormatLocale();
  const points = q.data?.points ?? [];
  const labels = points.map((p) => monthLabel(p.month, locale) + (p.partial ? "*" : ""));
  const people = q.data?.technicians ?? [];
  const name = (r: TechnicianHours["technicians"][number]) => r.attributed ? personLabel(r.name) : `${r.name} (${tr("maintenance:technicians.unattributed")})`;
  const data = people.map((r) => Object.fromEntries([["technicien", name(r)], ...labels.map((l, i) => [`m${i}`, Number(r.hours[i])]), ["total", Number(r.total)]]));
  const columns = [{ key: "technicien", header: tr("maintenance:technicians.hours_person") },
    ...labels.map((l, i) => ({ key: `m${i}`, header: l })), { key: "total", header: tr("maintenance:technicians.hours_total") }];
  const pagedPeople = usePaged(people);
  return <Card data-testid="eam-technician-hours">
    <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3 space-y-0">
      <div>
        <CardTitle>{tr("maintenance:technicians.hours_title")}</CardTitle>
        <p className="text-sm text-muted-foreground">{tr("maintenance:technicians.hours_subtitle")}</p>
      </div>
      <div className="w-36"><FieldSelect id="eam-tech-hours-months" label={tr("maintenance:trends.period")} value={String(months)}
        onChange={(v) => setMonths(Number(v) as TrendMonths)}
        options={TREND_MONTHS.map((n) => ({ value: String(n), label: tr("maintenance:trends.months", { n }) }))} /></div>
    </CardHeader>
    <CardContent className="space-y-3">
      <LoadError query={q} />
      {q.isPending && <p className="text-sm text-muted-foreground">…</p>}
      {q.data && people.length === 0 && <p className="text-sm text-muted-foreground">{tr("maintenance:technicians.hours_empty")}</p>}
      {people.length > 0 && <>
        <ExportButtons label={tr("maintenance:technicians.hours_export")} rows={data} filename="heures-par-technicien" disabled={!canExport} columns={columns} />
        <TechnicianChart rows={people} />
        <div className="overflow-x-auto">
          {pagedPeople.search}
          <Table aria-label={tr("maintenance:technicians.hours_title")} mobileColumns={[{ label: tr("maintenance:technicians.hours_person"), kind: "primary" },
            ...labels.map((label) => ({ label })), { label: tr("maintenance:technicians.hours_total") }]}>
            <TableHeader><TableRow>
              <TableHead>{tr("maintenance:technicians.hours_person")}</TableHead>
              {labels.map((l) => <TableHead key={l} className="md:text-right">{l}</TableHead>)}
              <TableHead className="md:text-right">{tr("maintenance:technicians.hours_total")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {pagedPeople.rows.map((r) => <TableRow key={`${r.technician_id ?? ""}|${r.name}`}>
                <TableCell>{name(r)}</TableCell>
                {r.hours.map((h, i) => <TableCell key={i} className="md:text-right">{formatHours(h)}</TableCell>)}
                <TableCell className="md:text-right font-medium">{formatHours(r.total)}</TableCell>
              </TableRow>)}
              <TableRow>
                <TableCell className="font-medium">{tr("maintenance:technicians.hours_total")}</TableCell>
                {(q.data?.totals ?? []).map((h, i) => <TableCell key={i} className="md:text-right font-medium">{formatHours(h)}</TableCell>)}
                <TableCell className="md:text-right font-medium">{formatHours((q.data?.totals ?? []).reduce((s, h) => s + Number(h), 0))}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          {pagedPeople.bar}
        </div>
        {points.some((p) => p.partial) && <p className="text-xs text-muted-foreground">{tr("maintenance:trends.partial")}</p>}
        {people.some((r) => !r.attributed) && <p className="text-xs text-muted-foreground">{tr("maintenance:technicians.unattributed_note")}</p>}
      </>}
    </CardContent>
  </Card>;
}
