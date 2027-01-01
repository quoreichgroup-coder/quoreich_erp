import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeMasterRequest } from "@/api/downtime";
import { downtimeMasterKey, useDowntimeMaster } from "@/hooks/use-downtime-master";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { FIELD } from "@/components/downtime/common";
import { ExportMenu } from "@/components/ExportMenu";
import { LedgerList } from "@/components/ledger-grid";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog } from "@/components/maintenance/MaintenanceForms";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { appConfirm } from "@/lib/app-dialogs";
import { clearDialogError, notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
import { formatDate, localIsoDate } from "@/lib/locale-format";
import { exportTable } from "@/lib/table-export";
import { formatBreaks, parseBreaks, reasonTree, shiftMinutes, type DowntimeMaster } from "@/lib/downtime-master";

const TABS = ["lines", "points", "reasons", "shifts"] as const;
type Tab = (typeof TABS)[number];
/** Colonnes à peu de valeurs : filtre par cases à cocher. */
const FEW = new Set(["site", "status", "line", "bottleneck", "level", "timeElement", "calendar", "breakdown"]);
const ACTION = { lines: "save_line", points: "save_point", reasons: "save_reason", shifts: "save_shift" } as const;
/** Valeurs du formulaire : tout est texte, sauf les cases et la liste de points. */
type Draft = { id?: string; version?: number; active: boolean; bottleneck: boolean; breakdown: boolean; point_ids: string[]; text: Record<string, string> };
type Row = { id: string; active: boolean; values: string[]; indent: number; sorts: Record<string, string | number>; draft: Draft };
const idOf = (row: Row) => row.id;

const today = () => localIsoDate();
export function DowntimeMasterData({ tenant, canManage, canExport }: { tenant: string; canManage: boolean; canExport: boolean }) {
  const { t } = useTranslation("downtime");
  const queryClient = useQueryClient();
  const master = useDowntimeMaster(tenant);
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((value) => value === params.get("tab")) ?? "lines";
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const bulk = useBulkRun();
  const equipmentText = draft?.text.equipment_code?.trim() ?? "";
  const equipment = useQuery({
    queryKey: [...downtimeMasterKey(tenant), "equipment", equipmentText], enabled: tab === "points" && equipmentText.length >= 2, retry: false,
    queryFn: () => downtimeMasterRequest<{ equipment: { code: string; name: string }[] }>(tenant, "search_equipment", { q: equipmentText }),
  });
  const data = master.data;

  const code = (rows: { id: string; code: string }[], id: string | null) => rows.find((row) => row.id === id)?.code ?? "";
  const day = (value: string | null) => value ? formatDate(value) : "";
  const validity = (row: { valid_from: string; valid_to: string | null }) => `${day(row.valid_from)} → ${day(row.valid_to) || t("master.noEnd")}`;
  const status = (active: boolean) => t(active ? "master.active" : "master.inactive");
  const base = (row: { id: string; version: number; active: boolean }, text: Record<string, string | null>, extra: Partial<Draft> = {}): Draft => ({
    id: row.id, version: row.version, active: row.active, bottleneck: false, breakdown: false, point_ids: [],
    text: Object.fromEntries(Object.entries(text).map(([key, value]) => [key, value ?? ""])), ...extra });
  const row = (item: { id: string; active: boolean }, values: string[], draftOf: Draft, indent = 0, sorts: Row["sorts"] = {}): Row => ({ id: item.id, active: item.active, values: [...values, status(item.active)], indent, sorts, draft: draftOf });

  const viewsOf = (data: DowntimeMaster) => ({
    lines: { columns: ["code", "name", "site", "status"], rows: data.lines.map((line) => row(line, [line.code, line.name, code(data.sites, line.site_id)],
      base(line, { code: line.code, name: line.name, site_id: line.site_id }))) },
    points: { columns: ["code", "name", "line", "workCenter", "equipment", "bottleneck", "validity", "status"], rows: data.points.map((point) => row(point,
      [point.code, point.name, code(data.lines, point.line_id), code(data.work_centers, point.work_center_id), point.equipment_code ?? "", t(point.bottleneck ? "master.yes" : "master.no"), validity(point)],
      base(point, { code: point.code, name: point.name, line_id: point.line_id, work_center_id: point.work_center_id, equipment_code: point.equipment_code, valid_from: point.valid_from, valid_to: point.valid_to, line_from: today() },
        { bottleneck: point.bottleneck }), 0, { validity: point.valid_from })) },
    reasons: { columns: ["code", "name", "level", "timeElement", "breakdown", "limitedTo", "status"], rows: reasonTree(data.reasons).map((reason) => row(reason,
      [reason.code, reason.name, t(`master.levels.${reason.level}`), reason.time_element ? t(`master.elements.${reason.time_element}`) : "", reason.level < 3 ? "" : t(reason.breakdown ? "master.yes" : "master.no"),
        reason.level < 3 ? "" : reason.point_ids.map((id) => code(data.points, id)).join(", ") || t("master.everyPoint")],
      base(reason, { code: reason.code, name: reason.name, parent_id: reason.parent_id, time_element: reason.time_element }, { point_ids: reason.point_ids, breakdown: reason.breakdown ?? false }), reason.level - 1)) },
    shifts: { columns: ["code", "name", "site", "line", "calendar", "schedule", "presence", "validity", "status"], rows: data.shifts.map((shift) => row(shift,
      [shift.code, shift.name, code(data.sites, shift.site_id), code(data.lines, shift.line_id) || t("master.everyLine"), code(data.calendars, shift.calendar_id) || t("master.everyDay"),
        `${shift.start_time} – ${shift.end_time}`, t("master.minutes", { count: shiftMinutes(shift) }), validity(shift)],
      base(shift, { code: shift.code, name: shift.name, site_id: shift.site_id, line_id: shift.line_id, calendar_id: shift.calendar_id, start_time: shift.start_time, end_time: shift.end_time,
        breaks: formatBreaks(shift.breaks), valid_from: shift.valid_from, valid_to: shift.valid_to }), 0, { validity: shift.valid_from, presence: shiftMinutes(shift) })) },
  }) satisfies Record<Tab, { columns: string[]; rows: Row[] }>;
  const { columns, rows } = data ? viewsOf(data)[tab] : { columns: [], rows: [] };
  const sel = useSelection(rows, idOf);
  if (!data) return master.isPending ? <p role="status">{t("loading")}</p> : <LoadError query={master} />;
  const labels = columns.map((column) => t(`master.columns.${column}`));
  const missing = tab === "lines" || tab === "shifts" ? (data.sites.length === 0 ? "needSite" : "")
    : tab === "points" ? (data.lines.length === 0 ? "needLine" : data.work_centers.length === 0 ? "needWorkCenter" : "") : "";

  const change = (values: Record<string, string>) => setDraft((current) => current && { ...current, text: { ...current.text, ...values } });
  const create = () => setDraft({ active: true, bottleneck: tab === "points", breakdown: false, point_ids: [], text: { valid_from: today(),
    site_id: data.sites.filter((site) => site.active).length === 1 ? data.sites.find((site) => site.active)!.id : "" } });

  const refresh = () => queryClient.invalidateQueries({ queryKey: downtimeMasterKey(tenant) });
  async function run(action: string, payload: Record<string, unknown>, done: string, reference?: string) {
    if (busy) return;
    setBusy(true); clearDialogError();
    try {
      await downtimeMasterRequest(tenant, action, payload);
      await refresh();
      setDraft(undefined);
      notifyDone(done, reference && { piece: { code: reference } });
    } catch (refusal) {
      notifyRefused(refusal instanceof Error ? refusal.message : t("actionFailed"));
    } finally { setBusy(false); }
  }
  const payloadOf = (one: Draft, breaks: unknown) => ({ ...one.text, id: one.id, version: one.version, active: one.active,
    ...(tab === "points" && { bottleneck: one.bottleneck }), ...(tab === "reasons" && { point_ids: one.point_ids, breakdown: one.breakdown && one.text.time_element === "unscheduled" }), ...(tab === "shifts" && { breaks }) });
  function save() {
    if (!draft) return;
    const breaks = parseBreaks(draft.text.breaks ?? "");
    if (!breaks) { notifyRefused(t("master.badBreaks")); return; }
    void run(ACTION[tab], payloadOf(draft, breaks), t("done.master"), draft.text.code);
  }
  /** Une fiche à la fois, avec les contrôles de la base : une ligne encore employée est refusée et le motif est affiché. */
  const setActive = async (list: Row[], active: boolean) => {
    if (!await appConfirm(t(active ? "master.enableAsk" : "master.disableAsk", { count: list.length }))) return;
    bulk.mutate({ ids: list.map(idOf), done: t(active ? "done.enabled" : "done.disabled"), invalidate: ["downtime-master"], run: async (id) => {
      const one = list.find((item) => item.id === id)!.draft;
      await downtimeMasterRequest(tenant, ACTION[tab], { ...payloadOf(one, parseBreaks(one.text.breaks ?? "")), active });
    } }, { onSettled: sel.clear });
  };

  const text = draft?.text ?? {};
  const input = (name: string, props: { type?: string; required?: boolean; maxLength?: number; list?: string; placeholder?: string } = {}) => <div key={name}>
    <Label htmlFor={`dt-m-${name}`}>{t(`master.fields.${name}`)}</Label>
    <Input id={`dt-m-${name}`} value={text[name] ?? ""} onChange={(event) => change({ [name]: event.target.value })} {...props} /></div>;
  const select = (name: string, options: { value: string; label: string }[], empty?: string, resets: Record<string, string> = {}) => <div key={name}>
    <Label htmlFor={`dt-m-${name}`}>{t(`master.fields.${name}`)}</Label>
    <select id={`dt-m-${name}`} className={FIELD} value={text[name] ?? ""} required={empty === undefined} onChange={(event) => change({ ...resets, [name]: event.target.value })}>
      <option value="">{empty ?? t("master.choose")}</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>;
  const check = (name: "active" | "bottleneck" | "breakdown") => <label key={name} className="flex min-h-10 items-center gap-2 text-sm">
    <input type="checkbox" checked={draft?.[name] ?? false} onChange={(event) => setDraft((current) => current && { ...current, [name]: event.target.checked })} />{t(`master.fields.${name}`)}</label>;
  /** Les valeurs actives, plus celle déjà enregistrée même si elle est devenue inactive. */
  const options = (items: { id: string; code: string; name: string; active: boolean }[], current?: string) =>
    items.filter((item) => item.active || item.id === current).map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }));
  const parent = data.reasons.find((reason) => reason.id === text.parent_id);
  const edited = data.reasons.find((reason) => reason.id === draft?.id);
  const savedPoint = tab === "points" ? data.points.find((point) => point.id === draft?.id) : undefined;
  const savedFrom = savedPoint?.valid_from ?? data.shifts.find((shift) => shift.id === draft?.id)?.valid_from;
  // Les quarts déjà passés n'ont aucun constat : ils compteront comme du temps sans preuve.
  const backdated = Boolean(text.valid_from) && text.valid_from < today() && text.valid_from !== savedFrom;
  const pastWarning = backdated && <p role="note" className="text-sm sm:col-span-2">{t("master.pastWarning", { day: day(text.valid_from) })}</p>;
  const lineSite = data.lines.find((line) => line.id === text.line_id)?.site_id;

  const form: Record<Tab, () => ReactNode> = {
    lines: () => select("site_id", options(data.sites, text.site_id)),
    points: () => <>
      {select("line_id", options(data.lines, text.line_id), undefined, { work_center_id: "" })}
      {select("work_center_id", options(data.work_centers.filter((center) => center.site_id === lineSite), text.work_center_id))}
      {input("equipment_code", { list: "dt-m-equipment", maxLength: 80 })}
      <datalist id="dt-m-equipment">{equipment.data?.equipment.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}</datalist>
      {input("valid_from", { type: "date", required: true })}{input("valid_to", { type: "date" })}{pastWarning}
      {check("bottleneck")}
      {savedPoint?.active && draft?.active && text.line_id && (text.line_id !== savedPoint.line_id || draft.bottleneck !== savedPoint.bottleneck || (text.equipment_code ?? "").trim().toUpperCase() !== (savedPoint.equipment_code ?? "").toUpperCase()) && <>{input("line_from", { type: "date", required: true })}
        <p className="text-xs text-muted-foreground sm:col-span-2">{t("master.lineFromHelp")}</p></>}
    </>,
    reasons: () => <>
      {edited?.level === 1 ? null : select("parent_id", options(reasonTree(data.reasons).filter((reason) => edited ? reason.level === edited.level - 1 : reason.level < 3), text.parent_id),
        edited ? undefined : t("master.newFamily"), { time_element: "" })}
      {parent?.level === 2 && <>
        {select("time_element", (["unscheduled", "scheduled", "flow"] as const).map((value) => ({ value, label: t(`master.elements.${value}`) })))}
        {text.time_element === "unscheduled" && <div className="self-end">{check("breakdown")}<p className="text-xs text-muted-foreground">{t("master.breakdownHelp")}</p></div>}
        <fieldset className="sm:col-span-2"><legend className="text-sm font-medium">{t("master.fields.point_ids")}</legend>
          <p className="text-xs text-muted-foreground">{t("master.pointsHelp")}</p>
          <div className="flex flex-wrap gap-x-4">{data.points.filter((point) => point.active || draft?.point_ids.includes(point.id)).map((point) => <label key={point.id} className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" checked={draft?.point_ids.includes(point.id) ?? false} onChange={(event) => setDraft((current) => current && { ...current,
              point_ids: event.target.checked ? [...current.point_ids, point.id] : current.point_ids.filter((id) => id !== point.id) })} />{point.code}</label>)}</div></fieldset>
      </>}
    </>,
    shifts: () => <>
      {select("site_id", options(data.sites, text.site_id), undefined, { line_id: "" })}
      {select("line_id", options(data.lines.filter((line) => line.site_id === text.site_id), text.line_id), t("master.everyLine"))}
      {input("start_time", { type: "time", required: true })}{input("end_time", { type: "time", required: true })}
      {select("calendar_id", options(data.calendars, text.calendar_id), t("master.everyDay"))}
      {input("breaks", { placeholder: t("master.breaksExample") })}
      {input("valid_from", { type: "date", required: true })}{input("valid_to", { type: "date" })}{pastWarning}
      <p className="text-xs text-muted-foreground sm:col-span-2">{t("master.shiftHelp", { zone: data.sites.find((site) => site.id === text.site_id)?.timezone ?? "—" })}</p>
    </>,
  };

  const required = { lines: ["site_id"], points: ["line_id", "work_center_id", "valid_from"], reasons: parent?.level === 2 ? ["time_element"] : [], shifts: ["site_id", "start_time", "end_time", "valid_from"] }[tab];
  const complete = ["code", "name", ...required].every((name) => text[name]?.trim());
  return <section className="min-w-0 space-y-4">
    <LoadError query={master} />
    <Tabs value={tab} onValueChange={(value) => { sel.clear(); setParams({ tab: value }, { replace: true }); }}>
      <TabsList className="h-auto flex-wrap justify-start">{TABS.map((value) => <TabsTrigger key={value} value={value} className="max-md:min-h-11">{t(`master.tabs.${value}`)}</TabsTrigger>)}</TabsList>
      <TabsContent value={tab} className="space-y-3">
        <p className="text-sm text-muted-foreground">{t(`master.help.${tab}`)}</p>
        {missing && <p role="note" className="text-sm">{t(`master.${missing}`)} {missing !== "needLine" && <Link className="underline" to={`/production/master-data?tab=${missing === "needSite" ? "sites" : "resources"}`}>{t("master.openProduction")}</Link>}</p>}
        {canManage && <div className="flex flex-wrap items-center gap-2">
          <Button disabled={Boolean(missing)} onClick={create}>{t(`master.add.${tab}`)}</Button>
          {tab === "reasons" && rows.length === 0 && <Button variant="outline" disabled={busy} onClick={() => void run("propose_reasons", {}, t("done.master"))}>{t("master.propose")}</Button>}
        </div>}
        <BulkBar count={sel.chosen.length} onClear={sel.clear}>{canManage && <>
          <BulkButton count={sel.chosen.filter((item) => item.active).length} label={t("master.disable")} disabled={bulk.isPending} onClick={() => void setActive(sel.chosen.filter((item) => item.active), false)} />
          <BulkButton count={sel.chosen.filter((item) => !item.active).length} label={t("master.enable")} disabled={bulk.isPending} onClick={() => void setActive(sel.chosen.filter((item) => !item.active), true)} /></>}</BulkBar>
        <LedgerList<Row> key={tab} id={`downtime-${tab}`} label={t(`master.tabs.${tab}`)} empty={t("master.empty")} rows={rows} rowKey={idOf} onFilter={sel.clear}
          onRow={canManage ? (item) => setDraft(item.draft) : undefined} rowClass={(item) => item.active ? undefined : "text-muted-foreground"}
          heads={(_, page) => ({ select: <SelectAllHead sel={sel} pageIds={page.map(idOf)} label={t("list.selectAll")} /> })}
          tools={(shown) => canExport && <ExportMenu variant="outline" size="sm" disabled={shown.length === 0} onPick={(format) => exportTable(format, (sel.chosen.length > 0 ? sel.chosen : shown).map((item) => Object.fromEntries(item.values.map((value, index) => [columns[index], value]))),
            columns.map((column, index) => ({ key: column, header: labels[index] })), `downtime-${tab}`, t(`master.tabs.${tab}`))}>{t("master.export")}</ExportMenu>}
          columns={[
            { key: "select", label: "", kind: "selection", pin: "start", render: (item) => <SelectCell sel={sel} id={item.id} label={t("list.select", { number: item.values[0] })} /> },
            ...columns.map((column, index) => ({ key: column, label: labels[index], ...(index === 0 && { kind: "primary" as const }), ...(FEW.has(column) && { filter: "values" as const }), text: (item: Row) => item.values[index],
              ...(column in (rows[0]?.sorts ?? {}) && { sort: (item: Row) => item.sorts[column] }),
              cell: (item: Row) => column === "status" ? <StatusBadge status={item.active ? "success" : "Draft"} label={item.values[index]} />
                : index === 0 ? <span className="font-medium" style={{ paddingInlineStart: `${item.indent}rem` }}>{item.values[0]}</span> : item.values[index] || "—" })),
            ...(canManage ? [{ key: "actions", label: t("actions"), pin: "end" as const, wide: true, cell: (item: Row) => <Button size="sm" variant="outline" aria-label={t("master.editOf", { code: item.values[0] })}
              onClick={(event) => { event.stopPropagation(); setDraft(item.draft); }}>{t("master.edit")}</Button> }] : [])]} />
      </TabsContent>
    </Tabs>
    {draft && <FormDialog title={draft.id ? t("master.editOf", { code: text.code }) : t(`master.add.${tab}`)} busy={busy} canSubmit={complete} submitLabel={t("master.save")} onClose={() => setDraft(undefined)} onSubmit={save}>
      <p className="text-sm text-muted-foreground">{t(`master.help.${tab}`)}</p>
      <div className="grid gap-3 sm:grid-cols-2">{input("code", { required: true, maxLength: 30 })}{input("name", { required: true, maxLength: 160 })}{form[tab]()}{check("active")}</div>
    </FormDialog>}
  </section>;
}
