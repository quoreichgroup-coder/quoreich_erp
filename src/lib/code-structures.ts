/*
 * Structures de codification (V341, CODIF-2 ; indicateur de structure SAP) : mêmes règles que la base
 * (code_mask_level, guard_code_structure, apply_location_structure), pour guider la saisie avant l'envoi.
 */

export interface CodeStructure {
  id: string;
  /** Objet codifié : postes techniques (EAM) ou emplacements de dépôt (V342). */
  object_kind: "functional_location" | "warehouse_bin";
  code: string;
  label: string;
  edit_mask: string;
  level_ends: number[];
  level_names: string[];
  is_default: boolean;
  active: boolean;
  used?: boolean;
}

const CODE_CHAR: Record<string, RegExp> = { N: /^[0-9]$/, A: /^[A-Z]$/, X: /^[A-Z0-9]$/ };
const isCodeChar = (m: string) => m === "N" || m === "A" || m === "X";

/** Niveau (1..n) atteint par un code, ou null s'il ne respecte pas le masque ou ne finit pas à une fin de niveau. */
export function maskLevel(mask: string, ends: number[], code: string): number | null {
  const c = code.trim().toUpperCase();
  if (!c || !ends.includes(c.length)) return null;
  for (let i = 0; i < c.length; i += 1) {
    const m = mask[i];
    if (isCodeChar(m) ? !CODE_CHAR[m].test(c[i]) : c[i] !== m) return null;
  }
  return ends.indexOf(c.length) + 1;
}

/** Code du poste supérieur déduit du code (null au premier niveau ou si le code est hors masque). */
export function parentCode(mask: string, ends: number[], code: string): string | null {
  const level = maskLevel(mask, ends, code);
  return level && level > 1 ? code.trim().toUpperCase().slice(0, ends[level - 2]) : null;
}

/** Exemple lisible du masque : N → 0, A → A, X → A (ex. « XXXX-XXX-NN » → « AAAA-AAA-00 »). */
export function maskExample(mask: string): string {
  return [...mask].map((m) => (m === "N" ? "0" : m === "A" || m === "X" ? "A" : m)).join("");
}

/** Clé du refus (settings:structures.issues.*) quand la base refuserait la structure, sinon null. */
export type StructureIssue = "code" | "mask" | "levels" | "levelEnd" | "levelName";

export function structureIssue(s: Pick<CodeStructure, "code" | "edit_mask" | "level_ends" | "level_names">): StructureIssue | null {
  if (!/^[A-Z0-9_]{1,20}$/.test(s.code.trim().toUpperCase())) return "code";
  if (!/^[NAX][NAX.\-/_=+;:]{0,39}$/.test(s.edit_mask)) return "mask";
  if (s.level_ends.length < 1 || s.level_ends.length > 10 || s.level_names.length !== s.level_ends.length) return "levels";
  for (let i = 0; i < s.level_ends.length; i += 1) {
    const end = s.level_ends[i];
    if (!Number.isInteger(end) || end < 1 || end > s.edit_mask.length || (i > 0 && end <= s.level_ends[i - 1])) return "levels";
    if (!isCodeChar(s.edit_mask[end - 1]) || (end < s.edit_mask.length && isCodeChar(s.edit_mask[end]))) return "levelEnd";
    if (!s.level_names[i]?.trim()) return "levelName";
  }
  return null;
}

/** Fins de niveau proposées pour un masque : une par bloc entre séparateurs (ex. « XXXX-XXX-NN » → 4, 8, 11). */
export function suggestLevelEnds(mask: string): number[] {
  const ends: number[] = [];
  for (let i = 0; i < mask.length; i += 1) {
    if (isCodeChar(mask[i]) && (i === mask.length - 1 || !isCodeChar(mask[i + 1]))) ends.push(i + 1);
  }
  return ends;
}

/** Niveaux lisibles : « Site (4) › Zone (8) › Poste (11) ». */
export function levelsSummary(s: Pick<CodeStructure, "level_ends" | "level_names">): string {
  return s.level_names.map((n, i) => `${n} (${s.level_ends[i]})`).join(" › ");
}
