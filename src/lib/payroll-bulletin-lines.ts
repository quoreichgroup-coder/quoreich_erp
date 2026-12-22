import { lazyValue, monthNames } from "@/i18n/lazy-value";
import { tr } from "@/i18n";
type BulletinLine = { source_type: string; definition_snapshot: Record<string, unknown> };

export function bulletinLines<T extends BulletinLine>(lines: readonly T[]): T[] {
  const visible = lines.filter(line => line.definition_snapshot.printable !== false);
  if (!visible.every(line => line.source_type === "base_salary"
      || Number.isInteger(line.definition_snapshot.sort_order))) return visible;
  return visible.map((line, index) => ({ line, index }))
    .sort((a, b) => (a.line.source_type === "base_salary" ? -1 : b.line.source_type === "base_salary" ? 1 : 0)
      || Number(a.line.definition_snapshot.sort_order ?? 0) - Number(b.line.definition_snapshot.sort_order ?? 0)
      || a.index - b.index)
    .map(({ line }) => line);
}

const MONTHS = lazyValue(() => monthNames());

/** V181 / V182 : « Cumuls 2041 (janvier à avril) », ou « Cumuls (octobre 2040 à mars 2041) » quand l'année des cumuls
 * commence ailleurs qu'en janvier ; une période illisible reste telle quelle. */
export function yearToDateTitle(ytd: { year: string; from_period: string; to_period: string }) {
  const month = (period: string) => MONTHS[Number(period.slice(5, 7)) - 1] ?? period;
  const fromYear = ytd.from_period.slice(0, 4);
  const toYear = ytd.to_period.slice(0, 4);
  if (fromYear !== toYear) return tr("hr:payroll_bulletin_lines.cumuls_v_fromyear_a_v2_toyear", { v: month(ytd.from_period), fromYear: fromYear, v2: month(ytd.to_period), toYear: toYear });
  if (!ytd.from_period.endsWith("-01")) return tr("hr:payroll_bulletin_lines.cumuls_toyear_v_a_v2", { toYear: toYear, v: month(ytd.from_period), v2: month(ytd.to_period) });
  return ytd.from_period === ytd.to_period
    ? tr("hr:payroll_bulletin_lines.cumuls_toyear_v", { toYear: toYear, v: month(ytd.to_period) })
    : tr("hr:payroll_bulletin_lines.cumuls_toyear_v_a_v2", { toYear: toYear, v: month(ytd.from_period), v2: month(ytd.to_period) });
}
