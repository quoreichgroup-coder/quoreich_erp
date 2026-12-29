import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeOfficialRequest } from "@/api/downtime";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { DowntimeReason, DowntimeSheet, FIELD, NOTE_LINK, OfficialStatus, Refreshing, Situations, Truncated, useDowntimeAction } from "@/components/downtime/common";
import { ExportMenu } from "@/components/ExportMenu";
import { LedgerList, text } from "@/components/ledger-grid";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PartTabs } from "@/components/maintenance/orders/LineTabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDowntimeMaster } from "@/hooks/use-downtime-master";
import { useOfficialPreview, useOfficialReport, useOfficialReports } from "@/hooks/use-downtime-official";
import {
  causeText, lastMonth, longText, OFFICIAL_SITUATIONS, officialBottlenecks, officialDocument, officialStatus, periodText, ruleText, scopeText, shiftLink, validPeriod,
  type OfficialBlockers, type OfficialContent, type OfficialDetail, type OfficialLine, type OfficialRow, type OfficialScope, type OfficialShift,
} from "@/lib/downtime-official";
import { availabilityText, type DowntimeMeasures } from "@/lib/downtime-report";
import type { ShiftRights } from "@/lib/downtime-shifts";
import { duration, showSiteTime } from "@/lib/downtime-stops";
import { formatDate } from "@/lib/locale-format";
import { exportTable, type ExportFormat } from "@/lib/table-export";

const LINK = "text-primary underline-offset-4 hover:underline";

/** Rapports officiels : ce qui a été publié, ce qui est à réviser. Filtre et rapport ouvert vivent dans l'adresse. */
export function DowntimeOfficial({ tenant, rights }: { tenant: string; rights: ShiftRights }) {
  const { t } = useTranslation("downtime");
  const [params, setParams] = useSearchParams();
  const status = OFFICIAL_SITUATIONS.find((one) => one === params.get("status")) ?? "";
  const list = useOfficialReports(tenant, status);
  const [prepared, setPrepared] = useState<OfficialScope>();
  const data = list.data, rows = data?.reports ?? [], opened = params.get("official");
  const go = (key: string, value: string | null, replace: boolean) => setParams((current) => { const next = new URLSearchParams(current); if (value) next.set(key, value); else next.delete(key); return next; }, { replace });
  const open = (id: string | null) => go("official", id, !id);
  const download = (format: ExportFormat, shown: OfficialRow[]) => exportTable(format, shown.map((row) => ({ number: row.number, scope: scopeText(row, t), from: row.from_day, to: row.to_day, version: row.version,
    status: t(`official.statuses.${officialStatus(row)}`), line: row.line_totals ? row.line_totals.availability ?? t("notCalculable") : "", availability: row.totals.availability ?? t("notCalculable"), published: `${row.published_name ?? "—"} · ${showSiteTime(row.published_at)}` })),
  (["number", "scope", "from", "to", "version", "status", "line", "availability", "published"] as const).map((key) => ({ key, header: key === "line" ? t("lines.total") : t(`official.columns.${key}`) })), "downtime-official-reports", t("official.title"));

  return <section aria-label={t("official.title")} className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <Situations value={status} onPick={(key) => go("status", key, true)} options={OFFICIAL_SITUATIONS.map((key) => ({ key, label: key ? t(`official.statuses.${key}`) : t("stops.all"), count: key === "TO_REVISE" ? data?.to_revise : undefined }))} />
      {rights.publish && <Button className="ml-auto" onClick={() => setPrepared({ site_id: "", line_id: "", ...lastMonth() })}>{t("official.prepare")}</Button>}</div>
    <LoadError query={list} />
    {list.isPending && <p role="status">{t("loading")}</p>}
    {data && <Truncated shown={rows.length} total={data.total} />}
    {data && <Refreshing stale={list.isPlaceholderData}><LedgerList<OfficialRow> id="downtime-official-reports" label={t("official.title")} empty={t("official.empty")} rows={rows} rowKey={(row) => row.id} scope={status} onRow={(row) => open(row.id)}
      tools={(shown) => rights.export && <ExportMenu variant="outline" size="sm" disabled={shown.length === 0} onPick={(format) => download(format, shown)}>{t("master.export")}</ExportMenu>}
      columns={[
        { key: "number", label: t("official.columns.number"), kind: "primary", text: (row) => row.number, cell: (row) => <Button variant="link" className="h-auto p-0" onClick={(event) => { event.stopPropagation(); open(row.id); }}>{row.number}</Button> },
        text("scope", t("official.columns.scope"), (row) => scopeText(row, t)),
        { key: "period", label: t("official.columns.period"), text: (row) => periodText(row.from_day, row.to_day), sort: (row) => row.to_day },
        { key: "version", label: t("official.columns.version"), headClassName: "text-right", cellClassName: "tabular-nums md:text-right", text: (row) => String(row.version), sort: (row) => row.version },
        { key: "line", label: t("lines.total"), headClassName: "text-right", cellClassName: "font-medium tabular-nums md:text-right", text: (row) => row.line_totals ? availabilityText(row.line_totals, t) : "—", sort: (row) => row.line_totals?.availability ?? null },
        { key: "availability", label: t("official.columns.availability"), headClassName: "text-right", cellClassName: "font-medium tabular-nums md:text-right", text: (row) => availabilityText(row.totals, t), sort: (row) => row.totals.availability },
        text("published", t("official.columns.published"), (row) => [row.published_name, showSiteTime(row.published_at)].filter(Boolean).join(" · ")),
        { key: "status", label: t("official.columns.status"), filter: "values", text: (row) => t(`official.statuses.${officialStatus(row)}`), cell: (row) => <OfficialStatus status={officialStatus(row)} /> }]} /></Refreshing>}
    {opened && !prepared && <Published key={opened} tenant={tenant} id={opened} rights={rights} onClose={() => open(null)} onRevise={setPrepared} />}
    {prepared && <Preparation tenant={tenant} start={prepared} onClose={() => setPrepared(undefined)} onPublished={(id) => { setPrepared(undefined); open(id); }} />}
  </section>;
}

/** Préparer : choisir le périmètre, lire ce qui bloque et ce qui sera figé, puis publier. */
function Preparation({ tenant, start, onClose, onPublished }: { tenant: string; start: OfficialScope; onClose: () => void; onPublished: (id: string) => void }) {
  const { t } = useTranslation("downtime");
  const master = useDowntimeMaster(tenant);
  const [picked, setScope] = useState(start);
  const [asking, setAsking] = useState(false);
  const { busy, run } = useDowntimeAction(tenant);
  const sites = master.data?.sites ?? [];
  // Un seul site : rien à choisir.
  const scope = { ...picked, site_id: picked.site_id || (sites.length === 1 ? sites[0].id : "") };
  const preview = useOfficialPreview(tenant, scope);
  const data = preview.data, blocked = data && Object.keys(data.blockers).length > 0;
  const publish = async (reason?: string) => {
    if (!data) return;
    let id = "";
    const done = await run(async () => { id = (await downtimeOfficialRequest<OfficialDetail>(tenant, "publish", { ...scope, version: data.current?.version ?? 0, seen: data.seen, reason })).id; }, t("done.publish"), data.current?.number);
    setAsking(false);
    if (done) onPublished(id);
  };
  const date = (key: "from" | "to") => <div><Label htmlFor={`dt-o-${key}`}>{t(`stops.${key}`)}</Label>
    <Input id={`dt-o-${key}`} type="date" required value={scope[key]} onChange={(event) => { if (event.target.value) setScope({ ...scope, [key]: event.target.value }); }} /></div>;
  return <DowntimeSheet title={t("official.prepare")} description={t("official.prepareHelp")} busy={busy} onClose={onClose}>
    <div className="grid gap-3 sm:grid-cols-2">
      <div><Label htmlFor="dt-o-site">{t("report.filters.site_id")}</Label><select id="dt-o-site" className={FIELD} value={scope.site_id} onChange={(event) => setScope({ ...scope, site_id: event.target.value, line_id: "" })}>
        <option value="">{t("master.choose")}</option>{sites.map((one) => <option key={one.id} value={one.id}>{one.code} · {one.name}</option>)}</select></div>
      <div><Label htmlFor="dt-o-line">{t("report.filters.line_id")}</Label><select id="dt-o-line" className={FIELD} value={scope.line_id} onChange={(event) => setScope({ ...scope, line_id: event.target.value })}>
        <option value="">{t("shifts.allLines")}</option>{master.data?.lines.filter((one) => one.site_id === scope.site_id).map((one) => <option key={one.id} value={one.id}>{one.code} · {one.name}</option>)}</select></div>
      {date("from")}{date("to")}</div>
    <LoadError query={preview} />
    {!validPeriod(scope) && <p role="status" className="text-sm">{t("official.badPeriod")}</p>}
    {preview.isFetching && !data && <p role="status">{t("loading")}</p>}
    {data && <div className="space-y-5 text-sm">
      {data.current && <p>{t(data.current.unchanged && !blocked ? "official.unchanged" : "official.nextVersion", { number: data.current.number, n: data.current.version })}</p>}
      {blocked && <Blockers blockers={data.blockers} />}
      <Button disabled={busy || blocked} aria-describedby={blocked ? "dt-o-blockers" : undefined} onClick={() => data.current ? setAsking(true) : void publish()}>{t(data.current ? "official.publishVersion" : "official.publish")}</Button>
      <Content content={data.content} /></div>}
    {asking && <DowntimeReason title={t("official.publishVersion")} help={t("official.versionHelp")} busy={busy} onClose={() => setAsking(false)} onSend={(reason) => void publish(reason)} />}
  </DowntimeSheet>;
}

/** Ce qui empêche de publier, avec le lien vers ce qu'il faut corriger. */
function Blockers({ blockers }: { blockers: OfficialBlockers }) {
  const { t } = useTranslation("downtime");
  const shifts = (list: OfficialShift[]) => <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto pl-4" tabIndex={0}>{list.map((one) => <li key={`${one.day}${one.line_id}${one.shift_id}`}>
    <Link className={NOTE_LINK} to={shiftLink(one)}>{formatDate(one.day)} · {one.shift_code} · {one.line_code}</Link></li>)}</ul>;
  const { missing, no_shift, replaced, no_causes, long_stops } = blockers;
  return <section id="dt-o-blockers" aria-label={t("official.before")} className="rounded-md border border-warning bg-warning/10 p-3"><h3 className="font-semibold">{t("official.before")}</h3>
    <ul className="list-disc space-y-2 pl-5">
      {blockers.empty && <li>{t("official.blockers.empty")}</li>}
      {no_shift?.map((line) => <li key={line.id}>{t("official.blockers.no_shift", { line: line.code })} <Link className={NOTE_LINK} to="/downtime/master-data?tab=shifts">{t("control.toShifts")}</Link></li>)}
      {missing && <li>{t("official.blockers.missing", { count: missing.total })}{shifts(missing.shifts)}{missing.total > missing.shifts.length && t("official.firstOnly", { shown: missing.shifts.length })}</li>}
      {replaced && <li>{t("official.blockers.replaced")}{shifts(replaced)}</li>}
      {no_causes && <li>{t("official.blockers.no_causes")}{shifts(no_causes)}</li>}
      {long_stops && <li>{t("official.blockers.long_stops")}<ul className="mt-1 space-y-1 pl-4">{long_stops.map((one) => <li key={one.id}><Link className={NOTE_LINK} to={`/downtime/transactions?stop=${one.id}`}>{one.number} · {one.point_code}</Link></li>)}</ul></li>}
      {blockers.same_person && <li>{t("official.blockers.same_person")}</li>}</ul></section>;
}

/** Un rapport publié : il ne change plus. Une correction passe par une nouvelle version, une erreur de périmètre par le retrait. */
function Published({ tenant, id, rights, onClose, onRevise }: { tenant: string; id: string; rights: ShiftRights; onClose: () => void; onRevise: (scope: OfficialScope) => void }) {
  const { t } = useTranslation("downtime");
  const [version, setVersion] = useState("");
  const [asking, setAsking] = useState(false);
  const detail = useOfficialReport(tenant, id, version);
  const { busy, run } = useDowntimeAction(tenant);
  const data = detail.data, revise = Boolean(data && data.status === "PUBLISHED" && version === "" && data.shifts.some((one) => one.changed));
  return <DowntimeSheet title={data ? `${data.number} · ${t("official.version", { n: data.shown_version })}` : t("official.document")} busy={busy} onClose={onClose}
    description={data ? <span className="flex flex-wrap items-center gap-2"><OfficialStatus status={officialStatus({ status: data.status, to_revise: revise })} />{`${scopeText(data, t)} · ${periodText(data.from, data.to)}`}</span> : t("loading")}>
    <LoadError query={detail} />
    {data && <div className="space-y-5 text-sm">
      <p className="text-muted-foreground">{t("official.publishedBy", { name: data.published_name ?? "—", at: showSiteTime(data.published_at) })}{data.reason && ` · ${data.reason}`}</p>
      {data.withdraw_reason && <p role="note" className="rounded-md border border-warning bg-warning/10 p-3">{t("official.withdrawnFor", { name: data.withdrawn_name ?? "—", at: showSiteTime(data.withdrawn_at), reason: data.withdraw_reason })}</p>}
      {revise && <p role="note" className="rounded-md border border-warning bg-warning/10 p-3">{t("official.reviseHelp")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {rights.publish && data.status === "PUBLISHED" && version === "" && <>
          <Button variant={revise ? "default" : "outline"} disabled={busy} onClick={() => onRevise({ site_id: data.site_id, line_id: data.line_id ?? "", from: data.from, to: data.to })}>{t("official.newVersion")}</Button>
          <Button variant="outline" className="text-destructive" disabled={busy} onClick={() => setAsking(true)}>{t("official.withdraw")}</Button></>}
        <div className="ml-auto"><DocumentPrintButtons testId="dt-official-print" build={() => officialDocument(data, t)} /></div></div>
      {data.versions.length > 1 && <div className="max-w-sm"><Label htmlFor="dt-o-version">{t("shifts.shown")}</Label><select id="dt-o-version" className={FIELD} value={version} onChange={(event) => setVersion(event.target.value)}>
        {data.versions.map((one) => <option key={one.version} value={one.version === data.version ? "" : one.version}>{t("official.version", { n: one.version })} · {showSiteTime(one.published_at)}</option>)}</select></div>}
      <Content content={data.content} shifts={data.shifts} /></div>}
    {data && asking && <DowntimeReason title={t("official.withdraw")} help={t("official.withdrawHelp")} busy={busy} onClose={() => setAsking(false)}
      onSend={async (reason) => { if (await run(() => downtimeOfficialRequest(tenant, "withdraw", { report_id: id, version: data.version, reason }), t("done.withdraw"), data.number)) setAsking(false); }} />}
  </DowntimeSheet>;
}

/** Même lecture avant et après publication : total, points, jours, causes, quarts, règles et réserves. */
function Content({ content, shifts }: { content: OfficialContent; shifts?: OfficialDetail["shifts"] }) {
  const { t } = useTranslation("downtime");
  const { totals } = content, right = { headClassName: "text-right", cellClassName: "whitespace-nowrap tabular-nums md:text-right" };
  const time = <R,>(key: "required" | "retained" | "unknown", of: (row: R) => Pick<DowntimeMeasures, "required" | "retained" | "unknown">) => ({ key, label: t(`report.columns.${key}`), ...right, text: (row: R) => duration(of(row)[key]), sort: (row: R) => of(row)[key] });
  const times = <R extends DowntimeMeasures>() => [...(["required", "retained", "unknown"] as const).map((key) => time<R>(key, (row) => row)),
    { key: "availability", label: t("report.columns.availability"), ...right, text: (row: R) => availabilityText(row, t), sort: (row: R) => row.availability }];
  const count = <R extends { stops: number }>() => ({ key: "stops", label: t("report.columns.stops"), ...right, text: (row: R) => String(row.stops), sort: (row: R) => row.stops });
  type Shift = OfficialDetail["shifts"][number];
  return <>
    <dl className={`grid grid-cols-2 gap-3 ${content.line_totals ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>{content.line_totals && <div data-testid="dt-official-line" className="rounded-md border p-3 max-sm:col-span-2"><dt className="text-muted-foreground">{t("lines.total")}</dt><dd className="text-lg font-semibold">{availabilityText(content.line_totals, t)}</dd></div>}{([["availability", availabilityText(totals, t)], ["required", duration(totals.required)], ["retained", duration(totals.retained)], ["unknown", duration(totals.unknown)]] as const)
      .map(([key, value]) => <div key={key} data-testid={`dt-official-${key}`} className="rounded-md border p-3"><dt className="text-muted-foreground">{t(key === "availability" && content.line_totals ? "report.cards.availability" : `report.columns.${key}`)}</dt><dd className="text-lg font-semibold">{value}</dd></div>)}</dl>
    {totals.status === "unknown" && <p>{t("official.noProof")}</p>}
    <PartTabs label={t("stops.details")} tabs={[
      ...(content.lines ? [{ key: "lines", label: t("lines.title"), count: content.lines.length, content: <LedgerList<OfficialLine> id="downtime-official-lines" label={t("lines.title")} empty={t("stops.noPoint")} rows={content.lines} rowKey={(row) => row.id}
        columns={[{ key: "line", label: t("report.columns.line"), kind: "primary", text: (row) => `${row.code} · ${row.name}` }, ...times<OfficialLine>(), text("bottlenecks", t("lines.bottlenecks"), (row) => officialBottlenecks(row, t), { wide: true })]} /> }] : []),
      { key: "points", label: t("report.byPoint"), count: content.points.length, content: <LedgerList<OfficialContent["points"][number]> id="downtime-official-points" label={t("report.byPoint")} empty={t("stops.noPoint")} rows={content.points} rowKey={(row) => `${row.id}:${row.line_id}`}
        columns={[{ key: "point", label: t("report.columns.point"), kind: "primary", text: (row) => `${row.line_code} · ${row.code} · ${row.name}` }, ...times<OfficialContent["points"][number]>(), count()]} /> },
      { key: "days", label: t("report.trend"), count: content.days.length, content: <LedgerList<OfficialContent["days"][number]> id="downtime-official-days" label={t("report.trend")} empty={t("report.noTrend")} rows={content.days} rowKey={(row) => row.day}
        columns={[{ key: "day", label: t("report.columns.day"), kind: "primary", text: (row) => formatDate(row.day), sort: (row) => row.day }, ...times<OfficialContent["days"][number]>()]} /> },
      { key: "causes", label: t("report.pareto"), count: content.causes.length, content: <LedgerList<OfficialContent["causes"][number]> id="downtime-official-causes" label={t("report.pareto")} empty={t("report.noCause")} rows={content.causes} rowKey={(row) => `${row.reason_id}:${row.time_element}`}
        columns={[{ key: "reason", label: t("report.columns.reason"), kind: "primary", text: (row) => causeText(row, t) }, text("timeElement", t("report.columns.timeElement"), (row) => t(`master.elements.${row.time_element}`)),
          { key: "minutes", label: t("report.columns.minutes"), ...right, text: (row) => duration(row.minutes), sort: (row) => row.minutes }, count()]} /> },
      ...(shifts ? [{ key: "shifts", label: t("tabs.shifts"), count: shifts.length, content: <LedgerList<Shift> id="downtime-official-shifts" label={t("tabs.shifts")} empty={t("shifts.none")} rows={shifts} rowKey={shiftLink}
        columns={[{ key: "shift", label: t("shifts.columns.shift"), kind: "primary", text: (row) => `${formatDate(row.day)} · ${row.shift_code} · ${row.line_code}`, sort: (row) => `${row.day} ${row.shift_code}`,
          cell: (row) => <Link className={LINK} to={shiftLink(row)}>{formatDate(row.day)} · {row.shift_code} · {row.line_code}</Link> },
        ...(["required", "retained", "unknown"] as const).map((key) => time<Shift>(key, (row) => row.totals)), text("approved", t("shifts.approvedBy"), (row) => row.approved_name),
        { key: "state", label: t("shifts.columns.status"), filter: "values", text: (row) => row.changed ? t("official.changed") : t("shifts.revision", { n: row.revision }) }]} /> }] : [])]} />
    {content.long_stops.length > 0 && <section aria-label={t("official.longStops")}><h3 className="font-semibold">{t("official.longStops")}</h3><ul className="space-y-1">{content.long_stops.map((one) => <li key={one.number}>{longText(one, t)}</li>)}</ul></section>}
    {content.rules.length > 0 && <section aria-label={t("official.rules.title")}><h3 className="font-semibold">{t("official.rules.title")}</h3><ul className="space-y-1">{content.rules.map((rule) => <li key={ruleText(rule, t)}>{ruleText(rule, t)}</li>)}</ul></section>}
  </>;
}
