/**
 * Numérotation des comptes généraux (V531 à V533, audit 70) : miroir des règles de la base pour montrer le résultat
 * pendant la saisie. La base reste seule juge.
 */
export type CodeSettings = { code_length: number | null; allow_letters: boolean };
export const FREE_CODES: CodeSettings = { code_length: null, allow_letters: false };
/** Longueur proposée aux nouvelles sociétés (décision N1). */
export const DEFAULT_CODE_LENGTH = 8;
export const CODE_LENGTHS = Array.from({ length: 11 }, (_, i) => i + 3);

/** Numéro enregistré pour un numéro tapé : zéros à droite jusqu'à la longueur ; un regroupement garde son numéro court. */
export function completeCode(code: string, settings: CodeSettings, isHeader = false): string {
  const clean = code.replace(/\s/g, "");
  const c = settings.allow_letters ? clean.toUpperCase() : clean;
  return isHeader || !c || settings.code_length == null ? c : c.padEnd(settings.code_length, "0");
}

export const codeRoot = (code: string) => code.replace(/0+$/, "");

/** Compte parent : début du numéro, ou racine commune quand les numéros ont la même longueur (60510000 et 60510001). */
export function isCodeAncestor(parent: string, child: string): boolean {
  if (!parent || parent === child) return false;
  if (child.length > parent.length) return child.startsWith(parent);
  const root = codeRoot(parent);
  return child.length === parent.length && codeRoot(child).length > root.length && child.startsWith(root);
}

/** Motif du référentiel, élargi aux lettres si la société les permet. */
export const widenPattern = (pattern: string, settings: CodeSettings) => (settings.allow_letters ? pattern.replace(/\[0-9\]/g, "[0-9A-Z]") : pattern);
