/*
 * Registre transverse des numérotations (V340, CODIF-1) : même mise en forme et mêmes contrôles que la base
 * (next_document_number, contraintes ar_numbering_series_*), pour l'aperçu et les messages de l'écran.
 */
export type ResetFrequency = "never" | "yearly" | "monthly";

export interface NumberingSeries {
  doc_type: string;
  module: string;
  label: string;
  sort_order: number;
  series_id: string | null;
  configured: boolean;
  prefix: string;
  format: string;
  reset_frequency: ResetFrequency;
  next_number: number;
  /** Prochain numéro selon la remise à zéro choisie (V816), calculé par la base. */
  next_by_reset?: Partial<Record<ResetFrequency, number>>;
}

export const RESET_FREQUENCIES: ResetFrequency[] = ["never", "yearly", "monthly"];

/** Clé du message (settings:numbering.issues.*) quand la base refuserait la série. */
export type SeriesIssue = "required" | "hash" | "year" | "month";

/** Numéro que la base attribuera : jetons YYYY, YY, MM, suite de # complétée par des zéros, puis PREFIX en dernier. */
export function previewNumber(prefix: string, format: string, next: number, date = new Date()): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  let out = format.split("YYYY").join(yyyy).split("YY").join(yyyy.slice(2)).split("MM").join(mm);
  const hashes = out.match(/#+/);
  const n = String(Math.max(1, Math.trunc(next)));
  out = hashes ? out.replace(/#+/, n.padStart(hashes[0].length, "0")) : out + n;
  return out.split("PREFIX").join(prefix.replace(/-+$/, ""));
}

/** Motif de refus de la série, ou null si la base l'acceptera. */
export function seriesIssue(format: string, reset: ResetFrequency): SeriesIssue | null {
  if (!format.trim()) return "required";
  if (!format.includes("#")) return "hash";
  if (reset !== "never" && !format.includes("YY")) return "year";
  if (reset === "monthly" && !format.includes("MM")) return "month";
  return null;
}

/** Séries regroupées par module, dans l'ordre du catalogue des types. */
export function groupByModule(rows: NumberingSeries[]): { module: string; rows: NumberingSeries[] }[] {
  const groups = new Map<string, NumberingSeries[]>();
  for (const r of [...rows].sort((a, b) => a.sort_order - b.sort_order || a.doc_type.localeCompare(b.doc_type))) {
    groups.set(r.module, [...(groups.get(r.module) ?? []), r]);
  }
  return [...groups].map(([module, list]) => ({ module, rows: list }));
}
