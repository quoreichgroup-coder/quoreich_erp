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

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** V181 : intitulé des cumuls, « Cumuls 2041 (janvier à avril) » ; une période illisible reste telle quelle. */
export function yearToDateTitle(ytd: { year: string; from_period: string; to_period: string }) {
  const month = (period: string) => MONTHS[Number(period.slice(5, 7)) - 1] ?? period;
  return ytd.from_period === ytd.to_period
    ? `Cumuls ${ytd.year} (${month(ytd.to_period)})`
    : `Cumuls ${ytd.year} (${month(ytd.from_period)} à ${month(ytd.to_period)})`;
}
