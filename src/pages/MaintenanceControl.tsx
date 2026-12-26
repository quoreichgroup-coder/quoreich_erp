import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ExportButtons } from "@/components/ExportButtons";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ListTruncated, MaintenancePage, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { GridNoMatch, GridStatus, useGrid, type GridColumn } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { useMaintenanceNotifications, useMaintenanceOrders } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, PRIORITY_LABEL, hourVariances, overdueOrders, personName, type MaintenanceNotification, type MaintenanceOrderSummary, type MaintenanceSetup } from "@/lib/maintenance";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const TABS = ["late", "notices", "variances", "rules"] as const;
type Tab = (typeof TABS)[number];
const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:control.${key}`, values);
const right = { headClassName: "md:text-right", cellClassName: "whitespace-nowrap md:text-right" };
const link = "text-primary underline-offset-2 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center";
const daysSince = (day: string, today: string) => Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day.slice(0, 10)}T00:00:00Z`)) / 864e5));

export default function MaintenanceControl() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  return <MaintenancePage title={t("controle_de_la_maintenance")} description={t("points_a_surveiller_ordres_en_retard")}>
    {({ tenantId, setup }) => <Controls tenantId={tenantId} setup={setup} />}
  </MaintenancePage>;
}

/** Un contrôle par onglet, avec son nombre de cas : on voit où agir avant d'ouvrir. */
function Controls({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const orders = useMaintenanceOrders(tenantId);
  const notifications = useMaintenanceNotifications(tenantId);
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((x) => x === params.get("tab")) ?? "late";
  const change = (value: string) => setParams((prev) => { const next = new URLSearchParams(prev); next.set("tab", value); return next; }, { replace: true });
  const late = overdueOrders(orders.data?.rows ?? [], setup.today).sort((a, b) => a.planned_start!.localeCompare(b.planned_start!));
  const waiting = (notifications.data?.rows ?? []).filter((n) => n.status === "new").sort((a, b) => a.reported_at.localeCompare(b.reported_at));
  const variances = hourVariances(orders.data?.rows ?? []).filter((o) => o.variance !== 0);
  const count: Partial<Record<Tab, number>> = { late: orders.data && late.length, notices: notifications.data && waiting.length, variances: orders.data && variances.length };
  const canExport = setup.permissions["maintenance.export"] === true;
  const error = orders.error ?? notifications.error;
  return <div className="space-y-4">
    {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
    <ListTruncated lists={[orders.data, notifications.data]} />
    <Tabs value={tab} onValueChange={change}>
      <TabsList aria-label={t("tabs")}>
        {TABS.map((x) => <TabsTrigger key={x} value={x} className="gap-2">{t(`tab_${x}`)}
          {count[x] !== undefined && <Badge variant={count[x] ? "secondary" : "outline"} data-testid={`eam-control-count-${x}`}>{count[x]}</Badge>}</TabsTrigger>)}
      </TabsList>
      <TabsContent value="late"><LateOrders rows={late} pending={orders.isPending} today={setup.today} canExport={canExport} /></TabsContent>
      <TabsContent value="notices"><WaitingNotices rows={waiting} pending={notifications.isPending} today={setup.today} canExport={canExport} /></TabsContent>
      <TabsContent value="variances"><Variances rows={variances} pending={orders.isPending} canExport={canExport} /></TabsContent>
      <TabsContent value="rules"><Rules setup={setup} /></TabsContent>
    </Tabs>
  </div>;
}

/** Carte d'un contrôle : ce qu'il montre, son export, sa liste aux standards de l'application. */
function ControlTable<T extends { id: string }>({ id, title, help, rows, columns, empty, pending = false, actions }: {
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

const orderColumn = <T extends MaintenanceOrderSummary>(): GridColumn<T> => ({ key: "number", label: t("order"), kind: "primary", text: (o) => `${o.number} ${o.title}`, sort: (o) => o.number,
  cell: (o) => <><Link className={cn(link, "font-mono text-xs")} to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link><div>{o.title}</div></> });
const equipmentColumn = <T extends { equipment_code: string; equipment_name: string }>(): GridColumn<T> => ({ key: "equipment", label: tr("maintenance:planning.equipement"), wide: true, text: (o) => `${o.equipment_code} — ${o.equipment_name}` });
const priorityColumn = <T extends { priority: MaintenanceOrderSummary["priority"] }>(): GridColumn<T> => ({ key: "priority", label: tr("maintenance:planning.priorite"), filter: "values", text: (o) => PRIORITY_LABEL[o.priority] });
const equipmentText = (o: { equipment_code: string; equipment_name: string }) => `${o.equipment_code} — ${o.equipment_name}`;

function LateOrders({ rows, today, canExport, pending }: { rows: MaintenanceOrderSummary[]; today: string; canExport: boolean; pending: boolean }) {
  const delay = (o: MaintenanceOrderSummary) => daysSince(o.planned_start!, today);
  return <ControlTable<MaintenanceOrderSummary> id="control-late" title={t("tab_late")} help={t("late_help")} rows={rows} pending={pending} empty={t("late_empty")}
    columns={[orderColumn(), equipmentColumn(), priorityColumn(),
      { key: "status", label: tr("maintenance:planning.statut"), filter: "values", text: (o) => ORDER_STATUS_LABEL[o.status], cell: (o) => <MaintenanceStatus status={o.status} label={ORDER_STATUS_LABEL[o.status]} /> },
      { key: "start", label: t("planned_start"), text: (o) => formatDate(o.planned_start), sort: (o) => o.planned_start },
      { key: "delay", label: t("delay"), text: (o) => t("days", { n: delay(o) }), sort: delay, ...right, cell: (o) => <span className="font-semibold text-destructive">{t("days", { n: delay(o) })}</span> },
      { key: "author", label: t("author"), wide: true, text: (o) => personName(o.created_by_name) }]}
    actions={(shown) => <ExportButtons label={t("export")} filename="ordres-en-retard" disabled={!canExport}
      rows={shown.map((o): Record<string, string | number> => ({ n: o.number, objet: o.title, equipement: equipmentText(o), priorite: PRIORITY_LABEL[o.priority], statut: ORDER_STATUS_LABEL[o.status],
        debut: formatDate(o.planned_start), retard: delay(o), auteur: personName(o.created_by_name) }))}
      columns={[{ key: "n", header: tr("maintenance:planning.n") }, { key: "objet", header: tr("maintenance:planning.objet") }, { key: "equipement", header: tr("maintenance:planning.equipement") },
        { key: "priorite", header: tr("maintenance:planning.priorite") }, { key: "statut", header: tr("maintenance:planning.statut") }, { key: "debut", header: t("planned_start") },
        { key: "retard", header: t("delay_days") }, { key: "auteur", header: t("author") }]} />} />;
}

function WaitingNotices({ rows, today, canExport, pending }: { rows: MaintenanceNotification[]; today: string; canExport: boolean; pending: boolean }) {
  const age = (n: MaintenanceNotification) => daysSince(n.reported_at, today);
  return <ControlTable<MaintenanceNotification> id="control-notices" title={t("tab_notices")} help={t("notices_help")} rows={rows} pending={pending} empty={t("notices_empty")}
    columns={[{ key: "number", label: t("notice"), kind: "primary", text: (n) => `${n.number} ${n.title}`, sort: (n) => n.number,
      cell: (n) => <><Link className={cn(link, "font-mono text-xs")} to={`/maintenance/transactions?tab=notifications&search=${encodeURIComponent(n.number)}`}>{n.number}</Link><div>{n.title}</div></> },
    equipmentColumn(), priorityColumn(),
    { key: "type", label: t("type"), filter: "values", text: (n) => n.type_name ?? "—" },
    { key: "reported", label: t("reported"), text: (n) => formatDate(n.reported_at.slice(0, 10)), sort: (n) => n.reported_at },
    { key: "age", label: t("age"), text: (n) => t("days", { n: age(n) }), sort: age, ...right },
    { key: "author", label: t("reporter"), wide: true, text: (n) => personName(n.reported_by_name) }]}
    actions={(shown) => <ExportButtons label={t("export")} filename="avis-non-traites" disabled={!canExport}
      rows={shown.map((n): Record<string, string | number> => ({ n: n.number, objet: n.title, equipement: equipmentText(n), priorite: PRIORITY_LABEL[n.priority], type: n.type_name ?? "",
        signale: formatDate(n.reported_at.slice(0, 10)), attente: age(n), auteur: personName(n.reported_by_name) }))}
      columns={[{ key: "n", header: tr("maintenance:planning.n") }, { key: "objet", header: tr("maintenance:planning.objet") }, { key: "equipement", header: tr("maintenance:planning.equipement") },
        { key: "priorite", header: tr("maintenance:planning.priorite") }, { key: "type", header: t("type") }, { key: "signale", header: t("reported") }, { key: "attente", header: t("age_days") }, { key: "auteur", header: t("reporter") }]} />} />;
}

type Variance = ReturnType<typeof hourVariances>[number];
function Variances({ rows, canExport, pending }: { rows: Variance[]; canExport: boolean; pending: boolean }) {
  const share = (o: Variance) => (Number(o.planned_hours) > 0 ? Math.round((100 * o.variance) / Number(o.planned_hours)) : null);
  const signed = (n: number, text: string) => (n > 0 ? `+${text}` : text);
  return <ControlTable<Variance> id="control-variances" title={t("tab_variances")} help={t("variances_help")} rows={rows} pending={pending} empty={t("variances_empty")}
    columns={[orderColumn(), equipmentColumn(),
      { key: "closed", label: t("closed"), text: (o) => (o.closed_at ? formatDate(o.closed_at.slice(0, 10)) : "—"), sort: (o) => o.closed_at },
      { key: "planned", label: t("planned_hours"), text: (o) => formatHours(o.planned_hours), sort: (o) => Number(o.planned_hours), ...right },
      { key: "actual", label: t("actual_hours"), text: (o) => formatHours(o.actual_hours), sort: (o) => Number(o.actual_hours), ...right },
      { key: "variance", label: t("variance"), text: (o) => signed(o.variance, formatHours(o.variance)), sort: (o) => o.variance, ...right,
        cell: (o) => <span className={cn("font-semibold", o.variance > 0 && "text-destructive")}>{signed(o.variance, formatHours(o.variance))}</span> },
      { key: "share", label: t("variance_pct"), text: (o) => (share(o) === null ? "—" : signed(o.variance, `${share(o)} %`)), sort: share, ...right }]}
    actions={(shown) => <ExportButtons label={t("export")} filename="ecarts-d-heures" disabled={!canExport}
      rows={shown.map((o): Record<string, string | number> => ({ n: o.number, objet: o.title, equipement: equipmentText(o), cloture: o.closed_at ? formatDate(o.closed_at.slice(0, 10)) : "",
        prevu: Number(o.planned_hours), reel: Number(o.actual_hours), ecart: o.variance, pct: share(o) ?? "" }))}
      columns={[{ key: "n", header: tr("maintenance:planning.n") }, { key: "objet", header: tr("maintenance:planning.objet") }, { key: "equipement", header: tr("maintenance:planning.equipement") },
        { key: "cloture", header: t("closed") }, { key: "prevu", header: t("planned_hours") }, { key: "reel", header: t("actual_hours") }, { key: "ecart", header: t("variance") }, { key: "pct", header: t("variance_pct") }]} />} />;
}

/** Règles de séparation des tâches de la société, lues dans ses réglages : état, effet et endroit où les changer. */
function Rules({ setup }: { setup: MaintenanceSetup }) {
  const s = setup.settings;
  const rules = [
    { id: "release", on: s.release_second_person, tab: "orders" },
    { id: "baseline", on: (s.baseline_approval ?? true) && (s.baseline_second_person ?? true), tab: "planning" },
    { id: "claim", on: s.warranty_claim_second_person === true, tab: "warranties" },
    { id: "assignee", on: s.assignee_only_confirms === true, tab: "execution" },
  ];
  const state = (on: boolean) => t(on ? "rule_on" : "rule_off");
  return <ControlTable id="control-rules" title={t("separation_des_taches")} help={t("rules_help")} rows={rules} empty="—"
    columns={[{ key: "rule", label: t("rule"), kind: "primary", text: (r) => t(`rule_${r.id}`) },
      { key: "state", label: t("state"), filter: "values", text: (r) => state(r.on), cell: (r) => <Badge variant={r.on ? "secondary" : "outline"}>{state(r.on)}</Badge> },
      { key: "effect", label: t("effect"), wide: true, text: (r) => t(`rule_${r.id}_${r.on ? "on" : "off"}`) },
      { key: "where", label: t("where"), wide: true, text: (r) => tr(`maintenance:settings_nav.${r.tab}`), cell: (r) => <Link className={link} to={`/maintenance/settings?tab=${r.tab}`}>{tr(`maintenance:settings_nav.${r.tab}`)}</Link> }]} />;
}
