/*
 * Structures de codification (V341, CODIF-2 ; indicateur de structure SAP) : mêmes règles que la base
 * (code_mask_level, guard_code_structure, apply_location_structure), pour guider la saisie avant l'envoi.
 */

/** V790 : rôle stable d'un niveau, quel que soit le nom choisi par la société ; du plus large au plus précis. */
export const LEVEL_ROLES = ["site", "plant", "area", "system", "position"] as const;
export type LevelRole = (typeof LEVEL_ROLES)[number];
export type MachinePlaceRule = "off" | "warn" | "block";
export interface MachineType { code: string; label: string }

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
  /** null = structure antérieure à V790 : aucun contrôle de pose. */
  level_roles?: LevelRole[] | null;
  machine_place_rule?: MachinePlaceRule;
  single_machine?: boolean;
  machine_types?: MachineType[];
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
export type StructureIssue = "code" | "mask" | "levels" | "levelEnd" | "levelName" | "roles" | "rolesOrder" | "machineTypes";

export function structureIssue(s: Pick<CodeStructure, "code" | "edit_mask" | "level_ends" | "level_names" | "level_roles" | "machine_types">): StructureIssue | null {
  if (!/^[A-Z0-9_]{1,20}$/.test(s.code.trim().toUpperCase())) return "code";
  if (!/^[NAX][NAX.\-/_=+;:]{0,39}$/.test(s.edit_mask)) return "mask";
  if (s.level_ends.length < 1 || s.level_ends.length > 10 || s.level_names.length !== s.level_ends.length) return "levels";
  for (let i = 0; i < s.level_ends.length; i += 1) {
    const end = s.level_ends[i];
    if (!Number.isInteger(end) || end < 1 || end > s.edit_mask.length || (i > 0 && end <= s.level_ends[i - 1])) return "levels";
    if (!isCodeChar(s.edit_mask[end - 1])) return "levelEnd";
    if (!s.level_names[i]?.trim()) return "levelName";
  }
  const roles = s.level_roles;
  if (roles) {
    const ranks = roles.map((r) => LEVEL_ROLES.indexOf(r));
    if (roles.length !== s.level_ends.length || ranks.includes(-1)) return "roles";
    if (ranks.some((r, i) => (i > 0 && r < ranks[i - 1]) || (r === LEVEL_ROLES.length - 1 && i < ranks.length - 1))) return "rolesOrder";
  }
  const types = s.machine_types ?? [];
  if (types.length > 100 || types.some((m) => !/^[A-Z0-9]{1,6}$/.test(m.code) || !m.label.trim() || m.label.length > 120)
    || new Set(types.map((m) => m.code)).size !== types.length) return "machineTypes";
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

// ─── Saisie niveau par niveau (V790) : le masque et les positions se calculent, ils ne se tapent plus ───

/** `AN` = lettres puis chiffres (CR001) ; `raw` = bloc particulier d'une ancienne structure, gardé tel quel. */
export type LevelKind = "X" | "A" | "N" | "AN" | "raw";
export interface LevelDraft { name: string; role: LevelRole | ""; separator: string; kind: LevelKind; length: number; digits: number; raw: string }
export const SEPARATORS = ["-", ".", "/", "_", "=", "+", ";", ":"];

const body = (l: LevelDraft) => l.kind === "raw" ? l.raw : l.kind === "AN" ? "A".repeat(l.length) + "N".repeat(l.digits) : l.kind.repeat(l.length);

export function newLevel(name: string, role: LevelRole | "" = "", mask = "XXX", separator = "-"): LevelDraft {
  const [, letters, digits] = /^(A+)(N+)$/.exec(mask) ?? [];
  const same = /^(X+|A+|N+)$/.test(mask);
  return { name, role, separator, raw: mask, kind: letters ? "AN" : same ? mask[0] as LevelKind : "raw",
    length: letters ? letters.length : mask.length, digits: digits?.length ?? 3 };
}

export function toLevels(s: Pick<CodeStructure, "edit_mask" | "level_ends" | "level_names" | "level_roles">): LevelDraft[] {
  return s.level_ends.map((end, i) => {
    const part = s.edit_mask.slice(i ? s.level_ends[i - 1] : 0, end);
    const separator = part.match(/^[^NAX]*/)![0];
    return newLevel(s.level_names[i] ?? "", s.level_roles?.[i] ?? "", part.slice(separator.length), i ? separator : "-");
  });
}

export function composeLevels(levels: LevelDraft[]): Pick<CodeStructure, "edit_mask" | "level_ends" | "level_names"> & { level_roles: LevelRole[] | null } {
  let edit_mask = "";
  const level_ends = levels.map((l, i) => (edit_mask += (i ? l.separator : "") + body(l)).length);
  return { edit_mask, level_ends, level_names: levels.map((l) => l.name.trim()),
    level_roles: levels.some((l) => l.role) ? levels.map((l) => l.role as LevelRole) : null };
}

/** Code d'exemple de chaque niveau, tiré de son nom : « SIT », « SIT-USI », « SIT-USI-ZO001 ». */
export function levelExamples(levels: LevelDraft[], types: MachineType[] = []): string[] {
  let code = "";
  return levels.map((l, i) => {
    const mask = body(l), letters = l.name.normalize("NFD").toUpperCase().replace(/[^A-Z]/g, "") || "A";
    const type = l.role === "position" ? types.find((m) => m.code.length === mask.match(/^[AX]*/)![0].length && /^[A-Z]+$/.test(m.code))?.code : undefined;
    const lastDigit = mask.lastIndexOf("N");
    code += i ? l.separator : "";
    [...mask].forEach((m, k) => { code += m === "N" ? (k === lastDigit ? "1" : "0") : isCodeChar(m) ? (type ?? letters)[k] ?? "A" : m; });
    return code;
  });
}

/** Rôle du niveau d'un poste dans sa structure ; null hors structure ou sans rôle. */
export function roleOf(s: CodeStructure | undefined, code: string): LevelRole | null {
  const level = s ? maskLevel(s.edit_mask, s.level_ends, code) : null;
  return (level && s!.level_roles?.[level - 1]) || null;
}

/** Règle de pose (même règle que eam_guard_machine_place) : ce que l'écran dit avant que la base décide. */
export function placeIssue(s: CodeStructure | undefined, code: string, other: string | undefined, mobile = false): { key: "level" | "taken"; block: boolean } | null {
  const role = roleOf(s, code);
  if (!role) return null;
  if (role === "position") return s!.single_machine && other ? { key: "taken", block: true } : null;
  return mobile || s!.machine_place_rule === "off" ? null : { key: "level", block: s!.machine_place_rule === "block" };
}

export interface FreeLocation { id: string; code: string; parent_id: string | null; structure_id?: string | null }
export type AttachRefusal = "case" | "mask" | "parent_missing" | "parent_other" | "parent_extra";

/** Postes à code libre : ceux qui peuvent rejoindre la structure sans changer de code, et la raison pour les autres. */
export function attachable<L extends FreeLocation>(s: Pick<CodeStructure, "edit_mask" | "level_ends">, locations: L[]): { ready: L[]; refused: { location: L; reason: AttachRefusal }[] } {
  const ids = new Map(locations.map((l) => [l.code.toUpperCase(), l.id]));
  const ready: L[] = [], refused: { location: L; reason: AttachRefusal }[] = [];
  for (const l of locations) {
    if (l.structure_id) continue;
    const level = maskLevel(s.edit_mask, s.level_ends, l.code), above = parentCode(s.edit_mask, s.level_ends, l.code);
    const parent = above ? ids.get(above) : undefined;
    const reason: AttachRefusal | null = !level ? "mask" : l.code !== l.code.toUpperCase() ? "case" : above && !parent ? "parent_missing"
      : !above && l.parent_id ? "parent_extra" : l.parent_id && l.parent_id !== parent ? "parent_other" : null;
    if (reason) refused.push({ location: l, reason }); else ready.push(l);
  }
  return { ready, refused };
}
