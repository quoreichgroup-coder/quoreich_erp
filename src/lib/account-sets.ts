import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
/*
 * Jeux de comptes (V105) : logique pure, testée sans base.
 *
 * Résolution identique à la base (`posting_account_for`) : la ligne du jeu de la fiche, sinon le compte
 * par défaut de la société. Un jeu inactif ne compte pas ; une ligne dont le compte est inactif rend le
 * compte manquant (pas de repli silencieux).
 */
export type AccountSetKind = "customer" | "supplier" | "item";

// Traduit à la lecture (lazyValue) : le catalogue n'est pas chargé quand le module s'exécute.
export const KIND_LABELS: Record<AccountSetKind, { one: string; many: string }> = lazyValue(() => ({
  customer: { one: tr("gl:account_sets.kind_customer_single"), many: tr("gl:account_sets.kind_customer_many") },
  supplier: { one: tr("gl:account_sets.kind_supplier_single"), many: tr("gl:account_sets.kind_supplier_many") },
  item: { one: tr("gl:account_sets.kind_item_single"), many: tr("gl:account_sets.kind_item_many") },
}));

/** Code saisi → code accepté par la base (^[A-Z0-9][A-Z0-9_-]{0,19}$), ou null s'il reste invalide. */
export function normalizeSetCode(raw: string): string | null {
  const c = raw.trim().toUpperCase().replace(/\s+/g, "_");
  return /^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(c) ? c : null;
}

export interface ResolvableSet { is_active: boolean; lines: { role_code: string; gl_account_id: string }[] }

export type Resolution =
  | { source: "set"; accountId: string | null }
  | { source: "default"; accountId: string | null };

export function resolveAccount(role: string, set: ResolvableSet | null | undefined, defaults: Map<string, string>,
  activeAccounts: Set<string>): Resolution {
  const line = set && set.is_active ? set.lines.find((l) => l.role_code === role) : undefined;
  if (line) return { source: "set", accountId: activeAccounts.has(line.gl_account_id) ? line.gl_account_id : null };
  const d = defaults.get(role);
  return { source: "default", accountId: d && activeAccounts.has(d) ? d : null };
}
