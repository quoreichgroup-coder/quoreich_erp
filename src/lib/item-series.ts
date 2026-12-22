/*
 * Codes articles structurés (V374, ST-32) : format à segments d'une série d'articles, comme les compteurs à
 * segments de Sage X3. La base vérifie le format et attribue le code ; ces fonctions servent l'aperçu à l'écran.
 */

const FORMAT = /^([A-Z0-9._/-]|\{PREFIX\}|\{CAT\}|\{SEQ([1-9]|1[0-5])\})+$/;

/** Format normalisé (majuscules, sans espaces autour), ou "" si vide. */
export const normalizeSeriesFormat = (format: string) => format.trim().toUpperCase();

/** Motif de refus du format (clé common:inventoryCatalogue.formatIssues.*), ou null s'il est vide ou valide. */
export function seriesFormatIssue(format: string): "syntax" | "sequence" | null {
  const f = normalizeSeriesFormat(format);
  if (!f) return null;
  if (!FORMAT.test(f)) return "syntax";
  return (f.match(/\{SEQ/g) ?? []).length === 1 ? null : "sequence";
}

/** Le format numérote par catégorie (un compteur par catégorie). */
export const formatByCategory = (format: string | null | undefined) => normalizeSeriesFormat(format ?? "").includes("{CAT}");

/** Code produit par la série pour un numéro donné (format vide : préfixe + numéro sur la largeur). */
export function seriesCode(s: { prefix: string; width: number; format?: string | null }, n: number, categoryCode = "CAT"): string {
  const f = normalizeSeriesFormat(s.format ?? "");
  if (!f) return `${s.prefix}${String(n).padStart(Math.max(1, s.width), "0")}`;
  return f.replace(/\{SEQ(\d+)\}/, (_m, w: string) => String(n).padStart(Number(w), "0"))
    .split("{PREFIX}").join(s.prefix.trim()).split("{CAT}").join(categoryCode.trim().toUpperCase());
}
