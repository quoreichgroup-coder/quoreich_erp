import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useInventorySettings, useWarehouses } from "@/hooks/use-inventory-data";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { CYCLE_BASIS_LABEL, CYCLE_CLASS_LABEL, inventoryCycleAnalysis, type CycleClass } from "@/lib/inventory-cycle-count";

const fmt = (amount: number) => formatNumber(amount);
/** Libellés du classement : clés de la base traduites, libellé de `inventory-cycle-count` en repli. */
const classLabel = (key: CycleClass) => tr(`inventory:abc.class_${key}`, { defaultValue: CYCLE_CLASS_LABEL[key] });
const basisLabel = (key: keyof typeof CYCLE_BASIS_LABEL) => tr(`inventory:abc.basis_${key}`, { defaultValue: CYCLE_BASIS_LABEL[key] });

export function InventoryCycleAnalysisCard({ tenantId, canPlan }: { tenantId: string; canPlan: boolean }) {
  useTranslation("inventory");
  const { data: warehouses = [], isError: warehousesError } = useWarehouses();
  const { data: settings } = useInventorySettings();
  const [selected, setSelected] = useState<string>();
  const suggested = typeof settings?.default_warehouse_id === "string" ? settings.default_warehouse_id : undefined;
  const warehouse = selected ?? suggested ?? (warehouses.length === 1 ? warehouses[0].id : "");
  const analysis = useQuery({
    queryKey: ["inventory-cycle-analysis", tenantId, warehouse],
    enabled: Boolean(warehouse), retry: false, queryFn: () => inventoryCycleAnalysis(tenantId, warehouse),
  });
  const report = analysis.data?.configured ? analysis.data : undefined;

  return <Card className="border-border">
    <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("inventory:abc.title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3 p-4 pt-2">
      <div className="space-y-1">
        <Label htmlFor="inventory-abc-depot">{tr("inventory:abc.depot")}</Label>
        <select id="inventory-abc-depot" className="min-w-0 max-w-full block h-9 w-full rounded-md border border-input bg-background px-2"
          value={warehouse} onChange={(event) => setSelected(event.target.value)}>
          <option value="">{tr("inventory:abc.choose")}</option>
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
        </select>
      </div>
      {warehousesError && <p role="alert" className="text-sm text-destructive">{tr("inventory:abc.depots_error")}</p>}
      {analysis.isFetching && <p role="status" className="text-sm">{tr("inventory:abc.computing")}</p>}
      {analysis.isError && <div role="alert" className="text-sm text-destructive">{analysis.error.message}{" "}
        <Button size="sm" variant="outline" onClick={() => void analysis.refetch()}>{tr("inventory:control.retry")}</Button></div>}
      {analysis.isSuccess && !report && <p className="text-sm">
        {tr("inventory:abc.needs_rule")}{" "}
        <Link className="text-primary underline" to="/inventory/settings?tab=inventaires">{tr("inventory:abc.settings_link")}</Link>.
      </p>}
      {report && <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {basisLabel(report.basis)}{report.lookback_months !== null ? ` · ${tr("inventory:abc.months", { count: report.lookback_months })}` : ""}
            {" · "}{tr("inventory:abc.summary", { total: report.total_articles, due: report.due_total })}
          </p>
          {canPlan && <Button asChild size="sm" variant="outline">
            <Link to={`/inventory/transactions?${new URLSearchParams({ tab: "inventory-cycle", depot: warehouse })}`}>
              {tr("inventory:abc.prepare")}
            </Link>
          </Button>}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(Object.keys(CYCLE_CLASS_LABEL) as CycleClass[]).map((key) => {
            const total = report.classes.find((row) => row.class === key);
            return <div key={key} className="space-y-1 rounded-md border p-2 text-sm">
              <p className="font-medium">{classLabel(key)}</p>
              <p>{tr("inventory:abc.articles", { count: total?.articles ?? 0 })}</p>
              <p className="text-xs text-muted-foreground">{tr("inventory:abc.due", { count: total?.due ?? 0 })}</p>
              <p className="text-xs text-muted-foreground">
                {tr("inventory:abc.share", { percent: report.total_weight ? fmt((total?.weight ?? 0) * 100 / report.total_weight) : "0" })}
              </p>
            </div>;
          })}
        </div>
        {!!report.top.length && <>
          <p className="text-xs text-muted-foreground">{tr("inventory:abc.top")}</p>
          <Table aria-label={tr("inventory:abc.table")}>
            <TableHeader><TableRow>{[tr("inventory:reporting.c_item"), tr("inventory:abc.h_value"), tr("inventory:abc.h_cumul"), tr("inventory:abc.h_class")].map((label) =>
              <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{report.top.map((row) => <TableRow key={row.item_id}>
              <TableCell>{row.code} — {row.name}</TableCell><TableCell>{fmt(row.weight)}</TableCell>
              <TableCell>{row.cumulative_percent === null ? "—" : `${fmt(row.cumulative_percent)} %`}</TableCell>
              <TableCell><Badge variant="secondary">{classLabel(row.class)}</Badge></TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </>}
      </>}
    </CardContent>
  </Card>;
}
