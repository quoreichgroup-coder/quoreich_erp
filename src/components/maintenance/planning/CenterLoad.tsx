import { useEffect, useRef, useState } from "react";
import { Bullet } from "@/components/charts/Bullet";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { LoadColumns } from "@/components/charts/lazy";
import { ExportButtons } from "@/components/ExportButtons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { centerOperations, isOverloaded, loadBars, loadColumns, type LoadBar } from "@/lib/maintenance-charts";
import { ORDER_STATUS_LABEL, type MaintenancePlanning, type MaintenancePlanningOrder, type uncountedLoad } from "@/lib/maintenance";
import { LOAD_CLASS, LoadLegend, loadText, useLoadFloor } from "@/components/maintenance/planning/LoadLegend";
import { loadLevel } from "@/lib/maintenance-gantt";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:load.${key}`, values);
const right = { headClassName: "md:text-right", cellClassName: "whitespace-nowrap md:text-right" };
const rateText = (rate: number | null) => (rate === null ? "—" : `${rate} %`);

/**
 * Charge des postes de travail : un poste par ligne, sa charge en % de sa capacité contre le trait des 100 %, son jour le
 * plus chargé et ses jours en surcharge. Un poste s'ouvre à côté : la charge dans le temps et les opérations qui la font.
 */
export function CenterLoad({ tenantId, centers, orders, partial, missing, canExport, onOpenOrder }: {
  tenantId: string; centers: MaintenancePlanning["work_centers"]; orders: MaintenancePlanningOrder[]; partial: boolean; missing: ReturnType<typeof uncountedLoad>;
  canExport: boolean; onOpenOrder: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const low = useLoadFloor(tenantId);
  const opener = useRef<HTMLElement | null>(null);
  const center = centers.find((c) => c.work_center_id === selected);
  const isOpen = Boolean(center);
  // Le focus revient sur le poste cliqué quand la fiche se ferme.
  useEffect(() => { if (!isOpen && opener.current) { opener.current.focus(); opener.current = null; } }, [isOpen]);
  const show = (id: string) => { opener.current = document.activeElement as HTMLElement | null; setSelected(id); };
  const listOnly = isOpen ? "md:hidden" : undefined;
  // Sans tri choisi : là où il faut agir d'abord.
  const bars = loadBars(centers).sort((a, b) => b.overDays - a.overDays || (b.rate ?? 0) - (a.rate ?? 0) || a.code.localeCompare(b.code));
  const grid = useGrid<LoadBar>("planning-load", [
    { key: "center", label: tr("maintenance:planning.poste"), kind: "primary", text: (b) => `${b.code} — ${b.name}`,
      cell: (b) => <button type="button" className="text-left text-primary underline-offset-2 hover:underline max-md:min-h-11" title={t("open", { code: b.code })} onClick={() => show(b.id)}>
        <span className="font-mono text-xs">{b.code}</span> — {b.name}</button> },
    { key: "rate", label: t("rate"), text: (b) => rateText(b.rate), sort: (b) => b.rate, wide: true, cell: (b) => <span className="flex items-center gap-3">
      <Bullet value={b.load} target={b.capacity} label={t("rate_label", { code: b.code, rate: rateText(b.rate) })} />
      <span className={cn("whitespace-nowrap tabular-nums", b.load > b.capacity && "font-semibold text-destructive")}>{rateText(b.rate)}</span></span> },
    { key: "level", label: t("level"), filter: "values", text: (b) => loadText(loadLevel(b.load, b.capacity, low), low),
      cell: (b) => { const level = loadLevel(b.load, b.capacity, low); return <span data-testid="eam-load-level" data-level={level} className={cn("whitespace-nowrap", level === "none" ? "text-muted-foreground" : "rounded-sm px-2 py-0.5 text-xs", LOAD_CLASS[level])}>{loadText(level, low)}</span>; } },
    { key: "load", label: tr("maintenance:planning.charge"), text: (b) => formatHours(b.load), sort: (b) => b.load, headClassName: cn(right.headClassName, listOnly), cellClassName: cn(right.cellClassName, listOnly) },
    { key: "capacity", label: tr("maintenance:planning.capacite"), text: (b) => formatHours(b.capacity), sort: (b) => b.capacity, headClassName: cn(right.headClassName, listOnly), cellClassName: cn(right.cellClassName, listOnly) },
    { key: "free", label: t("free"), text: (b) => formatHours(b.capacity - b.load), sort: (b) => b.capacity - b.load, headClassName: cn(right.headClassName, listOnly), cellClassName: cn(right.cellClassName, listOnly) },
    { key: "peak", label: t("peak"), text: (b) => (b.peak ? formatDate(b.peak.day) : "—"), sort: (b) => (b.peak ? b.peak.load : null), wide: true, headClassName: listOnly, cellClassName: listOnly,
      cell: (b) => <>{b.peak ? t("peak_value", { day: formatDate(b.peak.day), load: formatHours(b.peak.load), capacity: formatHours(b.peak.capacity) }) : "—"}</> },
    { key: "over", label: tr("maintenance:planning.jours_surcharges"), text: (b) => String(b.overDays), sort: (b) => b.overDays, ...right,
      cell: (b) => <span className={b.overDays > 0 ? "font-semibold text-destructive" : undefined}>{b.overDays}</span> },
  ], bars);
  const paged = usePaged(grid.rows);
  const over = bars.filter(isOverloaded), late = centers.reduce((s, c) => s + Number(c.late_hours ?? 0), 0);
  return <div className={isOpen ? "grid gap-4 xl:grid-cols-2" : undefined}>
    <Card className={cn("min-w-0", isOpen && "max-xl:hidden")}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:planning.charge_des_postes_de_travail")}</CardTitle>
        <ExportButtons label={t("export")} filename="charge-des-postes" disabled={!canExport}
          rows={grid.rows.map((b): Record<string, string | number> => ({ code: b.code, nom: b.name, charge: b.load, capacite: b.capacity, taux: b.rate ?? "", niveau: loadText(loadLevel(b.load, b.capacity, low), low), libre: Math.round((b.capacity - b.load) * 100) / 100,
            pic: b.peak ? formatDate(b.peak.day) : "", surcharge: b.overDays }))}
          columns={[{ key: "code", header: tr("maintenance:master_data.code") }, { key: "nom", header: tr("maintenance:planning.poste") }, { key: "charge", header: `${tr("maintenance:planning.charge")} (h)` },
            { key: "capacite", header: `${tr("maintenance:planning.capacite")} (h)` }, { key: "taux", header: `${t("rate")} (%)` }, { key: "niveau", header: t("level") }, { key: "libre", header: `${t("free")} (h)` },
            { key: "pic", header: t("peak") }, { key: "surcharge", header: tr("maintenance:planning.jours_surcharges") }]} />
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {partial && <p className="mb-2 text-xs text-muted-foreground">{tr("maintenance:ui.load_all_orders")}</p>}
        {missing.orders.length > 0 && <div className="mb-3 rounded-md border border-warning/50 p-3 text-sm" data-testid="eam-load-missing">
          <p className="font-medium">{t("title")}</p>
          <ul className="list-disc pl-5">
            {missing.noCenter.operations > 0 && <li>{t("no_center", { n: missing.noCenter.operations, hours: formatHours(missing.noCenter.hours) })}</li>}
            {missing.noDate.operations > 0 && <li>{t("no_date", { n: missing.noDate.operations, hours: formatHours(missing.noDate.hours) })}</li>}
          </ul>
          <details className="mt-1">
            <summary className="cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11">{t("orders", { n: missing.orders.length })}</summary>
            <div className="flex flex-wrap gap-1 pt-1">{missing.orders.map((o) => <Button key={o.id} size="sm" variant="ghost" className="font-mono text-xs"
              onClick={() => onOpenOrder(o.id)}>{o.number}</Button>)}</div>
          </details>
        </div>}
        {late > 0 && <p className="mb-3 text-sm font-medium text-destructive" data-testid="eam-load-late">{t("late", { hours: formatHours(late) })}</p>}
        {over.length > 0 && <ul className="mb-3 space-y-0.5 text-sm font-medium text-destructive" data-testid="eam-load-over">
          {over.map((b) => <li key={b.id}>{tr("maintenance:charts.overload", { code: b.code, load: formatHours(b.load), capacity: formatHours(b.capacity), days: b.overDays })}</li>)}</ul>}
        {bars.length > 0 && over.length === 0 && <p className="mb-3 text-sm text-muted-foreground">{tr("maintenance:charts.no_overload")}</p>}
        <LoadLegend low={low} className="mb-3" />
        <GridStatus grid={grid} />{paged.search}
        <Table aria-label={tr("maintenance:planning.charge_des_postes_de_travail")} mobileColumns={grid.mobileColumns}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((b) => <TableRow key={b.id} data-state={b.id === selected ? "selected" : undefined}>{grid.cells(b)}</TableRow>)}
            <GridNoMatch grid={grid} />
            {bars.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:planning.aucun_poste_de_travail_actif_creez_les_dans")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {paged.bar}
      </CardContent>
    </Card>
    {center && <CenterPanel key={center.work_center_id} center={center} orders={orders} onClose={() => setSelected(null)} onOpenOrder={onOpenOrder} />}
  </div>;
}

type Operation = ReturnType<typeof centerOperations>[number];

function CenterPanel({ center, orders, onClose, onOpenOrder }: {
  center: MaintenancePlanning["work_centers"][number]; orders: MaintenancePlanningOrder[]; onClose: () => void; onOpenOrder: (id: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const operations = centerOperations(orders, center);
  const grid = useGrid<Operation>("planning-load-operations", [
    { key: "order", label: tr("maintenance:planning.n"), kind: "primary", text: (o) => o.number,
      cell: (o) => <button type="button" className="font-mono text-xs text-primary underline-offset-2 hover:underline max-md:min-h-11" onClick={() => onOpenOrder(o.order_id)}>{o.number}</button> },
    { key: "description", label: tr("maintenance:ui.operation"), wide: true, text: (o) => o.description },
    { key: "day", label: t("day"), text: (o) => (o.day ? formatDate(o.day) : tr("maintenance:gantt.operation_undated")), sort: (o) => o.day },
    { key: "hours", label: tr("maintenance:planning.charge"), text: (o) => formatHours(o.hours), sort: (o) => o.hours, ...right },
    { key: "status", label: tr("maintenance:planning.statut"), filter: "values", text: (o) => ORDER_STATUS_LABEL[o.status] },
  ], operations);
  const paged = usePaged(grid.rows);
  const { rows, weekly } = loadColumns(center.days);
  const label = t("panel_title", { code: center.code, name: center.name });
  return <Card className="min-w-0" data-testid="eam-center-panel">
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
      <CardTitle ref={heading} tabIndex={-1} className="scroll-mt-4 break-words leading-tight outline-none max-md:text-xl">{label}</CardTitle>
      <Button variant="ghost" size="sm" className="max-md:min-h-11" onClick={onClose}>{tr("maintenance:notice_types.sheet_close")}</Button>
    </CardHeader>
    <CardContent className="space-y-4 overflow-x-auto">
      <ChartFrame id="eam-chart-load" label={label} note={t(weekly ? "by_week" : "by_day")}>
        <LoadColumns loadLabel={tr("maintenance:planning.charge")} overLabel={t("over")} capacityLabel={tr("maintenance:planning.capacite")} format={formatHours}
          rows={rows.map((r) => ({ key: r.day, label: `${r.day.slice(8)}/${r.day.slice(5, 7)}`, title: weekly ? t("week_of", { day: formatDate(r.day) }) : formatDate(r.day), load: r.load, capacity: r.capacity }))} />
      </ChartFrame>
      <div>
        <h4 className="mb-2 text-sm font-semibold">{t("operations")}</h4>
        <GridStatus grid={grid} />{paged.search}
        <Table aria-label={t("operations")} mobileColumns={grid.mobileColumns}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((o) => <TableRow key={o.key}>{grid.cells(o)}</TableRow>)}
            <GridNoMatch grid={grid} />
            {operations.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t("operations_none")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {paged.bar}
      </div>
    </CardContent>
  </Card>;
}
