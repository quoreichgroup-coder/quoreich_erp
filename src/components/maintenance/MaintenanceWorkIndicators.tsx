import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButtons } from "@/components/ExportButtons";
import { formatHours, LoadError } from "@/components/maintenance/MaintenanceCommon";
import type { ReportPeriod } from "@/components/maintenance/MaintenanceIndicators";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { formatNumber } from "@/lib/locale-format";
import { orNa, type WorkCenterBacklog, type WorkKpis } from "@/lib/maintenance";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:quick_work.${key}`, values);
const pct = (n: number) => `${formatNumber(n, { maximumFractionDigits: 1 })} %`;
const weeks = (n: number) => t("weeks", { n: formatNumber(Number(n), { maximumFractionDigits: 1 }) });

/** Conduite du travail (V486) : a-t-on trop de travail, tient-on le planning, prépare-t-on assez ? */
export function WorkIndicators({ tenantId, period, canExport }: { tenantId: string; period: ReportPeriod; canExport: boolean }) {
  const query = useMaintenanceRead<WorkKpis>(tenantId, "read_work_kpis", { from: period.from, to: period.to });
  const k = query.data;
  const right = { headClassName: "md:text-right", cellClassName: "md:text-right" };
  const grid = useGrid<WorkCenterBacklog>("work-backlog", [
    { key: "code", label: t("col_center"), kind: "primary", text: (c) => `${c.code} — ${c.name}` },
    { key: "hours", label: t("col_hours"), text: (c) => formatHours(c.hours), sort: (c) => Number(c.hours), ...right },
    { key: "capacity", label: t("col_capacity"), text: (c) => formatHours(c.weekly_capacity), sort: (c) => Number(c.weekly_capacity), ...right },
    { key: "weeks", label: t("col_weeks"), text: (c) => orNa(c.weeks, weeks), sort: (c) => Number(c.weeks ?? -1), ...right },
  ], k?.work_centers ?? []);
  const paged = usePaged(grid.rows);
  const gaps = k ? [
    k.operations_without_hours > 0 ? t("gap_hours", { n: k.operations_without_hours }) : "",
    Number(k.backlog_without_center) > 0 ? t("gap_center", { hours: formatHours(k.backlog_without_center) }) : "",
  ].filter(Boolean) : [];
  return <div className="space-y-4" data-testid="eam-work-kpis">
    <LoadError query={query} />
    {k && <>
      <div className="grid gap-3 md:grid-cols-3">
        <Tile label={t("backlog")} value={orNa(k.backlog_weeks, weeks)}
          hint={t("backlog_hint", { hours: formatHours(k.backlog_hours), capacity: formatHours(k.weekly_capacity) })} help={t("backlog_help")} />
        <Tile label={t("schedule")} value={orNa(k.schedule_compliance_pct, pct)}
          hint={t("schedule_hint", { done: k.scheduled_done, due: k.scheduled_operations, moved: k.postponed_orders })} help={t("schedule_help")} />
        <Tile label={t("planned")} value={orNa(k.planned_work_pct, pct)}
          hint={t("planned_hint", { planned: formatHours(k.planned_hours), total: formatHours(k.total_hours), emergency: formatHours(k.emergency_hours), minor: formatHours(k.minor_hours) })}
          help={t("planned_help")} />
      </div>
      {gaps.length > 0 && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" data-testid="eam-work-gaps">{gaps.join(" ")}</p>}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{t("by_center")}</CardTitle>
          {canExport && <ExportButtons label={tr("maintenance:transactions.exporter")} filename="carnet-par-poste"
            rows={grid.rows.map((c) => ({ poste: c.code, nom: c.name, heures: Number(c.hours), capacite: Number(c.weekly_capacity), semaines: c.weeks === null ? "" : Number(c.weeks) }))}
            columns={[{ key: "poste", header: t("col_center") }, { key: "nom", header: t("col_name") }, { key: "heures", header: t("col_hours") },
              { key: "capacite", header: t("col_capacity") }, { key: "semaines", header: t("col_weeks") }]} />}
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {paged.search}<GridStatus grid={grid} />
          <Table aria-label={t("by_center")} mobileColumns={grid.mobileColumns}>
            <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
            <TableBody>
              {paged.rows.map((c) => <TableRow key={c.id}>{grid.cells(c)}</TableRow>)}
              <GridNoMatch grid={grid} />
              {k.work_centers.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t("no_center")}</TableCell></TableRow>}
            </TableBody>
          </Table>
          {paged.bar}
        </CardContent>
      </Card>
    </>}
  </div>;
}

function Tile({ label, value, hint, help }: { label: string; value: string; hint: string; help: string }) {
  return <Card><CardContent className="space-y-1 pt-4">
    <p className="text-sm text-muted-foreground">{label}</p>
    <p className="text-2xl font-semibold">{value}</p>
    <p className="text-sm">{hint}</p>
    <p className="text-xs text-muted-foreground">{help}</p>
  </CardContent></Card>;
}
