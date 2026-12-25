import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { RankedBars, VarianceBars, Waterfall } from "@/components/charts/lazy";
import { formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { topN, waterfall } from "@/lib/charts";
import { formatNumber } from "@/lib/locale-format";
import { CRITICALITY_LABEL, type MaintenanceCostRow, type MaintenanceReliability } from "@/lib/maintenance";
import { availabilityGaps, costBridge, criticalityMatrix, downtimeRanking, FAILURE_BANDS, LEVELS, type ReliabilitySettings } from "@/lib/maintenance-reliability";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:reliability.${key}`, values);
const cut = (shown: number, total: number) => (total > shown ? tr("maintenance:charts.top_n", { shown, total }) : undefined);
type Rows = MaintenanceReliability["equipment"];

/** Du prévu au réel, nature par nature, sur les ordres de la période. */
export function CostBridge({ orders }: { orders: MaintenanceCostRow[] }) {
  const steps = waterfall(costBridge(orders, { planned: t("bridge_planned"), labour: t("bridge_labour"), parts: t("bridge_parts"), services: t("bridge_services"), actual: t("bridge_actual") }));
  if (steps.every((s) => s.amount === 0)) return null;
  const gap = steps[steps.length - 1].amount - steps[0].amount;
  return <ChartFrame id="eam-chart-bridge" label={t("bridge_title")}
    note={gap === 0 ? t("bridge_even") : t(gap > 0 ? "bridge_over" : "bridge_under", { amount: formatMoney(Math.abs(gap)) })}>
    <p className="text-sm font-medium">{t("bridge_title")}</p>
    <Waterfall rows={steps.map((s) => ({ ...s, text: `${!s.total && s.amount > 0 ? "+" : ""}${formatMoney(s.amount)}` }))} />
  </ChartFrame>;
}

/** Où l'arrêt se concentre ; avec un objectif de disponibilité, à combien de points chacun en est. */
export function DowntimeCard({ tenantId, rows }: { tenantId: string; rows: Rows }) {
  const navigate = useNavigate();
  const target = useMaintenanceRead<ReliabilitySettings>(tenantId, "read_reliability_settings").data?.targets.availability;
  const open = (id: string) => navigate(`/maintenance/master-data?tab=equipment&equipment=${id}`);
  const down = topN(downtimeRanking(rows)), gaps = target == null ? null : topN(availabilityGaps(rows, target));
  return <Card>
    <CardHeader><CardTitle>{t("downtime_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-6">
      {down.bars.length === 0 ? <p className="text-sm text-muted-foreground">{t("downtime_empty")}</p>
        : <ChartFrame id="eam-chart-downtime" label={t("downtime_title")} note={[cut(down.bars.length, down.total), t("open_sheet")].filter(Boolean).join(" ")}>
          <RankedBars valueLabel={tr("maintenance:indicators.arret")} format={formatHours} onOpen={open} axisWidth={104}
            rows={down.bars.map((e) => ({ key: e.equipment_id, label: e.equipment_code, title: `${e.equipment_code} — ${e.equipment_name}`, value: Number(e.downtime_hours),
              tip: [{ label: tr("maintenance:indicators.pannes"), value: String(e.failures) }] }))} />
        </ChartFrame>}
      {gaps && gaps.bars.length > 0 && <ChartFrame id="eam-chart-availability-gap" label={t("gap_title")} note={cut(gaps.bars.length, gaps.total)}>
        <p className="text-sm font-medium">{t("gap_title_target", { target: `${formatNumber(target!)} %` })}</p>
        <VarianceBars better="higher" valueLabel={t("gap_label")} format={(v) => t("points", { n: formatNumber(v, { maximumFractionDigits: 1 }) })} onOpen={open}
          rows={gaps.bars.map((g) => ({ key: g.row.equipment_id, label: g.row.equipment_code, title: `${g.row.equipment_code} — ${g.row.equipment_name}`, value: g.gap,
            tip: [{ label: tr("maintenance:indicators.disponibilite"), value: `${formatNumber(Number(g.row.availability_pct), { maximumFractionDigits: 1 })} %` }] }))} />
      </ChartFrame>}
    </CardContent>
  </Card>;
}

// Une seule teinte, plus dense quand la criticité et les pannes montent ensemble ; le nombre et les codes sont écrits.
const TINT = ["", "bg-destructive/5", "bg-destructive/10", "bg-destructive/20", "bg-destructive/30", "bg-destructive/40"];

/** Matrice criticité × pannes de la période : le coin haut droit est la priorité de fiabilisation. */
export function RiskMatrix({ rows }: { rows: Rows }) {
  const matrix = criticalityMatrix(rows);
  const placed = matrix.reduce((s, r) => s + r.cells.reduce((n, c) => n + c.equipment.length, 0), 0);
  return <Card data-testid="eam-risk-matrix">
    <CardHeader><CardTitle>{t("matrix_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-2">
      {placed === 0 ? <p className="text-sm text-muted-foreground">{t("matrix_empty")}</p> : <>
        <Table aria-label={t("matrix_title")} className="table-fixed" mobileColumns={[{ label: tr("maintenance:master_data.criticite"), kind: "primary" }, ...FAILURE_BANDS.map((b) => ({ label: t("matrix_failures", { n: b }) }))]}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:master_data.criticite")}</TableHead>
            {FAILURE_BANDS.map((b) => <TableHead key={b} className="text-center">{t("matrix_failures", { n: b })}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{matrix.map((r) => <TableRow key={r.level}>
            <TableCell className="font-medium">{CRITICALITY_LABEL[r.level]}</TableCell>
            {r.cells.map((c, i) => { const codes = c.equipment.map((e) => e.equipment_code); return <TableCell key={c.band}
              className={cn("md:text-center md:align-top", codes.length > 0 && i > 0 && TINT[LEVELS.indexOf(r.level) + i])}>
              <span className="font-semibold">{codes.length || "—"}</span>
              {codes.length > 0 && <div className="break-words text-xs text-muted-foreground">{codes.slice(0, 3).join(", ")}{codes.length > 3 ? ` +${codes.length - 3}` : ""}</div>}
            </TableCell>; })}
          </TableRow>)}</TableBody>
        </Table>
        <p className="text-xs text-muted-foreground">{t("matrix_note")}{rows.length > placed ? ` ${t("matrix_missing", { n: rows.length - placed })}` : ""}</p>
      </>}
    </CardContent>
  </Card>;
}
