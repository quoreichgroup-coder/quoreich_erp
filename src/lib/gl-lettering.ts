import { tr } from "@/i18n";
/**
 * V363 — lettrage manuel : ce que donne la sélection avant l'envoi. La base refait tous les contrôles ;
 * l'écran annonce seulement le résultat attendu (complet si débit = crédit, partiel sinon).
 */
export type LetterableLine = { line_id: string; debit: number; credit: number; lettering_code: string | null; lettering_kind: string | null; lettering_id: string | null };
export type SelectionSummary = { count: number; debit: number; credit: number; residual: number; kind: "full" | "partial" | null; reason: string | null };

const cents = (n: number) => Math.round((Number(n) || 0) * 100);

export function selectionSummary(lines: LetterableLine[], selected: Set<string>): SelectionSummary {
  const chosen = lines.filter((l) => selected.has(l.line_id));
  const debit = chosen.reduce((s, l) => s + cents(l.debit), 0);
  const credit = chosen.reduce((s, l) => s + cents(l.credit), 0);
  const base = { count: chosen.length, debit: debit / 100, credit: credit / 100, residual: (debit - credit) / 100 };
  if (chosen.length < 2) return { ...base, kind: null, reason: tr("gl:messages.select_two_lines") };
  if (debit === 0 || credit === 0) return { ...base, kind: null, reason: tr("gl:messages.select_both_sides") };
  // Un lettrage partiel en cours ne se reprend qu'en entier.
  const groups = new Set(chosen.map((l) => l.lettering_id).filter(Boolean) as string[]);
  for (const g of groups) {
    const missing = lines.some((l) => l.lettering_id === g && !selected.has(l.line_id));
    if (missing) return { ...base, kind: null, reason: tr("gl:messages.select_whole_partial") };
  }
  return { ...base, kind: debit === credit ? "full" : "partial", reason: null };
}

/** Lignes d'un même groupe partiel : sélectionnées ensemble. */
export function toggleLine(lines: LetterableLine[], selected: Set<string>, lineId: string): Set<string> {
  const next = new Set(selected);
  const line = lines.find((l) => l.line_id === lineId);
  const members = line?.lettering_id ? lines.filter((l) => l.lettering_id === line.lettering_id).map((l) => l.line_id) : [lineId];
  const on = !selected.has(lineId);
  for (const id of members) { if (on) next.add(id); else next.delete(id); }
  return next;
}
