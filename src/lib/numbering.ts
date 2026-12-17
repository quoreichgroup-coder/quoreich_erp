/*
 * Registre transverse des numérotations (V340, CODIF-1) : même mise en forme et mêmes contrôles que la base
 * (next_document_number, contraintes ar_numbering_series_*), pour l'aperçu et les messages de l'écran.
 */
import { MODULE_CATALOG } from "@/lib/module-catalog";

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
}

export const RESET_LABELS: Record<ResetFrequency, string> = {
  never: "Jamais (numérotation continue)",
  yearly: "Chaque année",
  monthly: "Chaque mois",
};

/** Numéro que la base attribuera : jetons PREFIX, YYYY, YY, MM, puis la suite de # complétée par des zéros. */
export function previewNumber(prefix: string, format: string, next: number, date = new Date()): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  let out = format.split("PREFIX").join(prefix.replace(/-+$/, ""));
  out = out.split("YYYY").join(yyyy).split("YY").join(yyyy.slice(2)).split("MM").join(mm);
  const hashes = out.match(/#+/);
  const n = String(Math.max(1, Math.trunc(next)));
  return hashes ? out.replace(/#+/, n.padStart(hashes[0].length, "0")) : out + n;
}

/** Message d'erreur de la série, ou null si la base l'acceptera. */
export function seriesIssue(format: string, reset: ResetFrequency): string | null {
  if (!format.trim()) return "Le format est obligatoire.";
  if (!format.includes("#")) return "Le format doit contenir au moins un # pour le numéro (ex. BT-YYYY-#####).";
  if (reset !== "never" && !format.includes("YY"))
    return "Une remise à zéro annuelle ou mensuelle exige l'année (YYYY ou YY) dans le format, sinon le même numéro reviendrait.";
  if (reset === "monthly" && !format.includes("MM"))
    return "Une remise à zéro mensuelle exige le mois (MM) dans le format.";
  return null;
}

/** Libellé du module propriétaire, tel que le catalogue des modules le nomme. */
export function moduleLabel(code: string): string {
  return MODULE_CATALOG.find((m) => m.code === code)?.label ?? code;
}

/** Séries regroupées par module, dans l'ordre du catalogue des types. */
export function groupByModule(rows: NumberingSeries[]): { module: string; label: string; rows: NumberingSeries[] }[] {
  const groups = new Map<string, NumberingSeries[]>();
  for (const r of [...rows].sort((a, b) => a.sort_order - b.sort_order || a.doc_type.localeCompare(b.doc_type))) {
    groups.set(r.module, [...(groups.get(r.module) ?? []), r]);
  }
  return [...groups].map(([module, list]) => ({ module, label: moduleLabel(module), rows: list }));
}
