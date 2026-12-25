import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { RankedBars } from "@/components/charts/lazy";
import { ExportButtons } from "@/components/ExportButtons";
import { formatDate, formatMoney, LoadError } from "@/components/maintenance/MaintenanceCommon";
import type { ReportPeriod } from "@/components/maintenance/MaintenanceIndicators";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { targetMet, topN } from "@/lib/charts";
import { formatNumber } from "@/lib/locale-format";
import { CRITICALITY_LABEL } from "@/lib/maintenance";
import type { EquipmentCostRow, EquipmentCosts, ReliabilitySettings } from "@/lib/maintenance-reliability";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:reliability.${key}`, values);
const pct = (n: number) => `${formatNumber(Number(n), { maximumFractionDigits: 2 })} %`;
const right = { headClassName: "md:text-right", cellClassName: "md:text-right" };

/** Coût de douze mois par équipement, rapporté à sa valeur de remplacement : garder, réviser ou remplacer ? */
export function EquipmentCostsReport({ tenantId, period, canExport }: { tenantId: string; period: ReportPeriod; canExport: boolean }) {
  const q = useMaintenanceRead<EquipmentCosts>(tenantId, "read_equipment_costs", { to: period.to });
  const target = useMaintenanceRead<ReliabilitySettings>(tenantId, "read_reliability_settings").data?.targets.cost_ratio;
  const d = q.data;
  const grid = useGrid<EquipmentCostRow>("equipment-costs", [
    { key: "equipment", label: tr("maintenance:indicators.equipement"), kind: "primary", text: (e) => `${e.equipment_code} — ${e.equipment_name}`,
      cell: (e) => <Link className="underline underline-offset-4" to={`/maintenance/master-data?tab=equipment&equipment=${e.equipment_id}`}>{e.equipment_code} — {e.equipment_name}</Link> },
    { key: "criticality", label: tr("maintenance:master_data.criticite"), filter: "values", text: (e) => (e.criticality ? CRITICALITY_LABEL[e.criticality] : "—") },
    { key: "labour", label: tr("maintenance:trends.labour"), text: (e) => formatMoney(e.labour), sort: (e) => Number(e.labour), ...right },
    { key: "parts", label: tr("maintenance:trends.parts"), text: (e) => formatMoney(e.parts), sort: (e) => Number(e.parts), ...right },
    { key: "services", label: tr("maintenance:trends.services"), text: (e) => formatMoney(e.services), sort: (e) => Number(e.services), ...right },
    { key: "total", label: tr("maintenance:trends.total"), text: (e) => formatMoney(e.total), sort: (e) => Number(e.total), ...right },
    { key: "value", label: t("replacement_value"), text: (e) => (e.replacement_value == null ? "—" : formatMoney(e.replacement_value)), sort: (e) => e.replacement_value, ...right },
    { key: "ratio", label: t("ratio"), text: (e) => (e.ratio_pct == null ? "—" : pct(e.ratio_pct)), sort: (e) => e.ratio_pct, ...right },
  ], d?.equipment ?? []);
  const paged = usePaged(grid.rows);
  const ranked = topN((d?.equipment ?? []).filter((e) => Number(e.ratio_pct) > 0).sort((a, b) => Number(b.ratio_pct) - Number(a.ratio_pct)));
  const met = targetMet(d?.ratio_pct, target, "lower");
  return <Card data-testid="eam-equipment-costs">
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle>{t("ratio_title")}</CardTitle>
      <ExportButtons label={t("export")} filename="couts-par-equipement" disabled={!canExport}
        rows={grid.rows.map((e): Record<string, string | number> => ({ code: e.equipment_code, equipement: e.equipment_name, criticite: e.criticality ? CRITICALITY_LABEL[e.criticality] : "",
          main_oeuvre: Number(e.labour), pieces: Number(e.parts), prestations: Number(e.services), total: Number(e.total), valeur: e.replacement_value ?? "", ratio_pct: e.ratio_pct ?? "" }))}
        columns={[{ key: "code", header: tr("maintenance:indicators.code") }, { key: "equipement", header: tr("maintenance:indicators.equipement") }, { key: "criticite", header: tr("maintenance:master_data.criticite") },
          { key: "main_oeuvre", header: tr("maintenance:trends.labour") }, { key: "pieces", header: tr("maintenance:trends.parts") }, { key: "prestations", header: tr("maintenance:trends.services") },
          { key: "total", header: tr("maintenance:trends.total") }, { key: "valeur", header: t("replacement_value") }, { key: "ratio_pct", header: `${t("ratio")} (%)` }]} />
    </CardHeader>
    <CardContent className="space-y-3 overflow-x-auto">
      <LoadError query={q} />
      {d && <>
        <p className="text-sm" data-testid="eam-cost-ratio"><span className="font-medium">{d.ratio_pct == null ? t("ratio_none") : t("ratio_total", { ratio: pct(d.ratio_pct) })}</span>{" "}
          {t("ratio_scope", { from: formatDate(d.from), to: formatDate(d.to), valued: d.valued_count, total: d.equipment_count })}
          {met !== null && <span className={met ? "text-success dark:text-foreground" : "text-destructive dark:font-semibold dark:text-foreground"}> {t(met ? "target_met" : "target_missed", { target: pct(target!) })}</span>}</p>
        {ranked.bars.length > 0 && <ChartFrame id="eam-chart-cost-ratio" label={t("ratio_title")}
          note={ranked.total > ranked.bars.length ? tr("maintenance:charts.top_n", { shown: ranked.bars.length, total: ranked.total }) : undefined}>
          <RankedBars valueLabel={t("ratio")} format={pct} axisWidth={104} target={target == null ? undefined : { value: target, label: t("max_line", { value: pct(target) }) }}
            rows={ranked.bars.map((e) => ({ key: e.equipment_id, label: e.equipment_code, title: `${e.equipment_code} — ${e.equipment_name}`, value: Number(e.ratio_pct),
              tip: [{ label: tr("maintenance:trends.total"), value: formatMoney(e.total) }, { label: t("replacement_value"), value: formatMoney(e.replacement_value!) }] }))} />
        </ChartFrame>}
        <GridStatus grid={grid} />{paged.search}
        <Table aria-label={t("ratio_title")} mobileColumns={grid.mobileColumns}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((e) => <TableRow key={e.equipment_id}>{grid.cells(e)}</TableRow>)}
            <GridNoMatch grid={grid} />
            {d.equipment.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t("ratio_empty")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {paged.bar}
      </>}
    </CardContent>
  </Card>;
}
