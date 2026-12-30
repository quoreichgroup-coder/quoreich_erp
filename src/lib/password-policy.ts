/**
 * Règle des nouveaux mots de passe : longueur minimale et refus des mots de passe devinables, sans exiger majuscules ni
 * symboles (NIST SP 800-63B-4). Même règle que `PasswordPolicy.java` (API sur site) ; mots courants et cas de référence
 * communs dans services/api. Dans le nuage, le serveur applique ses propres réglages : l'écran est une aide, pas un verrou.
 */
import rules from "../../services/api/src/main/resources/password-policy.json";

export const PASSWORD_MIN_LENGTH = 12;

export type PasswordRefusal = "too_short" | "too_long" | "contains_email" | "too_common";

function repeats(s: string): boolean {
  for (let unit = 1; unit <= 4; unit++) {
    if (s.slice(0, unit).repeat(Math.floor(s.length / unit) + 1).startsWith(s)) return true;
  }
  return false;
}

/** Suite de caractères voisins (« abcdef… », « 987654… »). */
function isSequence(s: string): boolean {
  let up = 0, down = 0;
  for (let i = 1; i < s.length; i++) {
    const d = s.charCodeAt(i) - s.charCodeAt(i - 1);
    if (d === 1) up++;
    if (d === -1) down++;
  }
  return Math.max(up, down) >= s.length - 2;
}

/** Vrai si le texte (non vide) se découpe entièrement en mots courants. */
function onlyCommonWords(s: string): boolean {
  if (!s) return false;
  const reachable = new Set([0]);
  for (let i = 0; i < s.length; i++) {
    if (!reachable.has(i)) continue;
    for (const word of rules.commonWords) if (s.startsWith(word, i)) reachable.add(i + word.length);
  }
  return reachable.has(s.length);
}

const LEET: Record<string, string> = { "@": "a", "0": "o", "1": "i", "3": "e", "$": "s", "5": "s" };

export function passwordRefusal(password: string, email?: string | null, minLength = PASSWORD_MIN_LENGTH): PasswordRefusal | null {
  if ([...password].length < minLength) return "too_short";
  if (new TextEncoder().encode(password).length > rules.maxBytes) return "too_long";
  const lower = password.toLowerCase();
  const local = (email ?? "").trim().toLowerCase().split("@")[0];
  if (local.length >= 4 && lower.includes(local)) return "contains_email";
  if (repeats(lower) || isSequence(lower)) return "too_common";
  const base = lower.normalize("NFD").replace(/\p{M}/gu, "");
  if (!/\p{L}/u.test(base)) return "too_common";
  if ([...base].some((c) => c.charCodeAt(0) > 0x7f)) return null;
  // Les chiffres et symboles de fin sont une année ou un numéro ; ailleurs ils déguisent des lettres (« p@ssw0rd »).
  const stem = base.replace(/[^a-z]+$/, "").replace(/[@013$5]/g, (c) => LEET[c]).replace(/[^a-z]/g, "");
  return onlyCommonWords(base.replace(/[^a-z]/g, "")) || onlyCommonWords(stem) ? "too_common" : null;
}
