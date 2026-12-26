import { lastReading, targetMet, type Better } from "@/lib/charts";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:reliability.${key}`, values);

/** Ce que le graphe dit, en une phrase : dernier mois complet, écart avec le mois d'avant, objectif tenu ou non. */
export function ReadingLine<T extends { label: string; partial?: boolean }>({ rows, pick, format, points, target, better = "higher" }: {
  rows: readonly T[]; pick: (row: T) => number | null | undefined; format: (v: number) => string;
  /** Écart d'un pourcentage : en points, jamais en %. */
  points?: boolean; target?: number | null; better?: Better;
}) {
  const r = lastReading(rows, pick);
  if (!r) return null;
  const gap = r.delta == null ? null : Math.abs(r.delta) < 0.005 ? t("reading_stable", { month: r.previousLabel })
    : t("reading_delta", { delta: `${r.delta > 0 ? "+" : "−"}${points ? t("points", { n: formatNumber(Math.abs(r.delta), { maximumFractionDigits: 1 }) }) : format(Math.abs(r.delta))}`, month: r.previousLabel });
  const met = targetMet(r.value, target, better);
  return <p className="text-sm" data-testid="chart-reading"><span className="font-medium">{r.label} : {format(r.value)}</span>{gap ? `, ${gap}` : ""}.
    {met !== null && <span className={met ? "text-success dark:text-foreground" : "text-destructive dark:font-semibold dark:text-foreground"}> {t(met ? "target_met" : "target_missed", { target: format(target!) })}</span>}</p>;
}
