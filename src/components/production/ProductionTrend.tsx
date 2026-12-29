import { useTranslation } from "react-i18next";
import { TimeColumns } from "@/components/charts/Charts";
import { ReadingLine } from "@/components/maintenance/reliability/ReadingLine";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNumber, getFormatLocale } from "@/lib/locale-format";
import { monthLabel } from "@/lib/maintenance-trends";
import type { ProductionMonth } from "@/lib/production-orders";

const count = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
const pct = (value: number) => `${formatNumber(value, { maximumFractionDigits: 1 })} %`;

/** Ordres finis par mois, à temps ou en retard sur la date de besoin. Un ordre sans date de besoin n'est jugé ni l'un ni l'autre. */
export default function ProductionTrend({ months }: { months: ProductionMonth[] }) {
  const { t } = useTranslation("production");
  useTranslation("maintenance"); // phrase de lecture commune
  const rows = months.map(m => ({ ...m, label: monthLabel(m.month, getFormatLocale()) + (m.partial ? "*" : ""),
    rate: m.on_time + m.late > 0 ? (100 * m.on_time) / (m.on_time + m.late) : null }));
  const undated = months.reduce((sum, m) => sum + m.no_due, 0);
  return <Card data-testid="production-trend">
    <CardHeader><CardTitle>{t("pilot.trend")}</CardTitle><p className="text-sm text-muted-foreground">{t("pilot.trendHelp")}</p></CardHeader>
    <CardContent className="space-y-3">
      {!rows.some(r => r.on_time || r.late) ? <p className="text-sm text-muted-foreground">{t("pilot.trendEmpty")}</p> : <>
        <TimeColumns rows={rows} format={count} series={[{ key: "on_time", label: t("pilot.onTime") }, { key: "late", label: t("pilot.lateDone") }]} />
        <ReadingLine rows={rows} pick={r => r.rate} format={pct} points better="higher" />
        <details><summary className="cursor-pointer text-sm max-md:min-h-11">{t("pilot.trendTable")}</summary>
          <div className="overflow-x-auto"><Table aria-label={t("pilot.trend")} mobileColumns={[{ label: t("pilot.month"), kind: "primary" }, { label: t("pilot.onTime") }, { label: t("pilot.lateDone") }, { label: t("pilot.noDue") }]}>
            <TableHeader><TableRow><TableHead>{t("pilot.month")}</TableHead>{["onTime", "lateDone", "noDue"].map(k => <TableHead key={k} className="text-right">{t(`pilot.${k}`)}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{rows.map(r => <TableRow key={r.month}><TableCell>{r.label}</TableCell>
              {[r.on_time, r.late, r.no_due].map((v, i) => <TableCell key={i} className="tabular-nums md:text-right">{count(v)}</TableCell>)}</TableRow>)}</TableBody>
          </Table></div></details>
      </>}
      {undated > 0 && <p className="text-xs text-muted-foreground">{t("pilot.undated", { count: undated })}</p>}
      <p className="text-xs text-muted-foreground">{t("pilot.partial")}</p>
    </CardContent>
  </Card>;
}
