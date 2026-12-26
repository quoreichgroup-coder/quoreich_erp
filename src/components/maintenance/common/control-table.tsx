import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ExportButtons } from "@/components/ExportButtons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/components/maintenance/MaintenanceCommon";
import { GridNoMatch, GridStatus, useGrid, type GridColumn } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { ORDER_STATUS_LABEL, PRIORITY_LABEL, personName, type MaintenanceOrderSummary } from "@/lib/maintenance";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:control.${key}`, values);
export const numericColumn = { headClassName: "md:text-right", cellClassName: "whitespace-nowrap md:text-right" };
export const controlLink = "text-primary underline-offset-2 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center";
export const daysSince = (day: string, today: string) => Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day.slice(0, 10)}T00:00:00Z`)) / 864e5));

/** Carte d'un contrôle : ce qu'il montre, son export, sa liste aux standards de l'application. */
export function ControlTable<T extends { id: string }>({ id, title, help, rows, columns, empty, pending = false, actions }: {
  id: string; title: string; help: string; rows: T[]; columns: GridColumn<T>[]; empty: string; pending?: boolean; actions?: (rows: T[]) => ReactNode;
}) {
  const grid = useGrid<T>(id, columns, rows);
  const paged = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
      <div className="min-w-0 space-y-1"><CardTitle>{title}</CardTitle><p className="text-sm text-muted-foreground">{help}</p></div>
      {actions?.(grid.rows)}
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <GridStatus grid={grid} />{paged.search}
      <Table aria-label={title} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {paged.rows.map((row) => <TableRow key={row.id}>{grid.cells(row)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{pending ? tr("maintenance:planning.chargement") : empty}</TableCell></TableRow>}
        </TableBody>
      </Table>
      {paged.bar}
    </CardContent>
  </Card>;
}

export const orderColumn = <T extends MaintenanceOrderSummary>(): GridColumn<T> => ({ key: "number", label: t("order"), kind: "primary", text: (o) => `${o.number} ${o.title}`, sort: (o) => o.number,
  cell: (o) => <><Link className={cn(controlLink, "font-mono text-xs")} to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link><div>{o.title}</div></> });
export const equipmentColumn = <T extends { equipment_code: string; equipment_name: string }>(): GridColumn<T> => ({ key: "equipment", label: tr("maintenance:planning.equipement"), wide: true, text: (o) => `${o.equipment_code} — ${o.equipment_name}` });
export const priorityColumn = <T extends { priority: MaintenanceOrderSummary["priority"] }>(): GridColumn<T> => ({ key: "priority", label: tr("maintenance:planning.priorite"), filter: "values", text: (o) => PRIORITY_LABEL[o.priority] });
export const equipmentText = (o: { equipment_code: string; equipment_name: string }) => `${o.equipment_code} — ${o.equipment_name}`;

/** Ordres dont le début prévu est passé : même liste sur le tableau de bord et dans Contrôle. */
export function LateOrders({ rows, today, canExport, pending }: { rows: MaintenanceOrderSummary[]; today: string; canExport: boolean; pending: boolean }) {
  const delay = (o: MaintenanceOrderSummary) => daysSince(o.planned_start!, today);
  return <ControlTable<MaintenanceOrderSummary> id="control-late" title={t("tab_late")} help={t("late_help")} rows={rows} pending={pending} empty={t("late_empty")}
    columns={[orderColumn(), equipmentColumn(), priorityColumn(),
      { key: "status", label: tr("maintenance:planning.statut"), filter: "values", text: (o) => ORDER_STATUS_LABEL[o.status], cell: (o) => <MaintenanceStatus status={o.status} label={ORDER_STATUS_LABEL[o.status]} /> },
      { key: "start", label: t("planned_start"), text: (o) => formatDate(o.planned_start), sort: (o) => o.planned_start },
      { key: "delay", label: t("delay"), text: (o) => t("days", { n: delay(o) }), sort: delay, ...numericColumn, cell: (o) => <span className="font-semibold text-destructive">{t("days", { n: delay(o) })}</span> },
      { key: "author", label: t("author"), wide: true, text: (o) => personName(o.created_by_name) }]}
    actions={(shown) => <ExportButtons label={t("export")} filename="ordres-en-retard" disabled={!canExport}
      rows={shown.map((o): Record<string, string | number> => ({ n: o.number, objet: o.title, equipement: equipmentText(o), priorite: PRIORITY_LABEL[o.priority], statut: ORDER_STATUS_LABEL[o.status],
        debut: formatDate(o.planned_start), retard: delay(o), auteur: personName(o.created_by_name) }))}
      columns={[{ key: "n", header: tr("maintenance:planning.n") }, { key: "objet", header: tr("maintenance:planning.objet") }, { key: "equipement", header: tr("maintenance:planning.equipement") },
        { key: "priorite", header: tr("maintenance:planning.priorite") }, { key: "statut", header: tr("maintenance:planning.statut") }, { key: "debut", header: t("planned_start") },
        { key: "retard", header: t("delay_days") }, { key: "auteur", header: t("author") }]} />} />;
}
