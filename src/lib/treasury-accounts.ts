/*
 * Comptes de trésorerie (V70, lot T1) : banque, caisse, monnaie électronique, chacun relié à son
 * compte général de classe 5. Règles pures partagées par les écrans ; la base les applique aussi.
 */
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

export type TreasuryKind = "bank" | "cash" | "mobile_money";
export type TreasuryAccount = {
  id: string; name: string; bank_name: string | null; account_number: string | null; currency: string; account_type: TreasuryKind;
  gl_account_id: string | null; opening_balance: number; opening_date: string | null; balance: number; is_default: boolean; is_active: boolean;
  last_reconciled_at: string | null;
  /** Compte en devise (V517) : valeurs en monnaie de la société. */
  base_balance?: number | null; opening_base_amount?: number | null;
  /** V107 : seuils suivis (NULL = non suivi). */
  min_balance?: number | null; max_balance?: number | null; overdraft_limit?: number | null;
};

/** Compte à choisir dans un autre module (règlement, paie, notes de frais) : ni solde, ni numéro, ni plafond. */
export type TreasuryAccountChoice = Pick<TreasuryAccount, "id" | "name" | "account_type" | "currency" | "is_default" | "is_active">;

export const KIND_LABEL = lazyValue<Record<TreasuryKind, string>>(() => ({
  bank: tr("treasury:common.kind_bank"), cash: tr("treasury:common.kind_cash"), mobile_money: tr("treasury:common.kind_mobile_money"),
}));
/** Préfixes de comptes attendus par type, lus du référentiel de la société (V424) ; null = non contrôlé. */
export type TreasuryPrefixes = Partial<Record<TreasuryKind, string[] | null>>;
export const prefixHint = (prefixes?: string[] | null) => (prefixes ?? []).map((p) => `${p}x`).join(tr("treasury:common.or"));
export const matchesPrefix = (code: string, prefixes?: string[] | null) => !prefixes?.length || prefixes.some((p) => code.startsWith(p));

/** Type de compte de trésorerie attendu pour un mode de paiement (même règle que la base). */
export function kindForMethod(method: string): TreasuryKind {
  return method === "cash" ? "cash" : method === "mobile_money" ? "mobile_money" : "bank";
}

/** Comptes proposés pour un mode de paiement : actifs, du bon type, le compte par défaut en premier. */
export function accountsForMethod<T extends TreasuryAccountChoice>(accounts: T[], method: string): T[] {
  const kind = kindForMethod(method);
  return accounts.filter((a) => a.is_active && a.account_type === kind).sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name));
}

export function defaultAccountFor(accounts: TreasuryAccountChoice[], method: string): string {
  return accountsForMethod(accounts, method).find((a) => a.is_default)?.id ?? "";
}

export const SOURCE_LABEL = lazyValue<Record<string, string>>(() => ({
  payment: tr("treasury:common.source_payment"),
  advance: tr("treasury:common.source_advance"),
  refund: tr("treasury:common.source_refund"),
  transfer: tr("treasury:common.source_transfer"),
  manual: tr("treasury:common.source_manual"),
  statement: tr("treasury:common.source_statement"),
  expense: tr("treasury:common.source_expense"),
  payroll: tr("treasury:common.source_payroll"),
  ledger: tr("treasury:common.source_ledger"),
  difference: tr("treasury:common.source_difference"),
  revaluation: tr("treasury:common.source_revaluation"),
  cash_count: tr("treasury:common.source_cash_count"),
}));

/** Contrôle de saisie d'un compte de trésorerie (messages en clair, comme la base). */
export function validateTreasuryAccount(f: { name: string; account_type: TreasuryKind; gl_code?: string | null; currency: string }, prefixes?: string[] | null): string | null {
  if (!f.name.trim()) return tr("treasury:common.name_required");
  if (!/^[A-Z]{3}$/.test(f.currency)) return tr("treasury:common.currency_format");
  if (!f.gl_code) return tr("treasury:common.gl_required");
  if (!matchesPrefix(f.gl_code, prefixes))
    return tr("treasury:common.gl_expected", { code: f.gl_code, kind: KIND_LABEL[f.account_type], expected: prefixHint(prefixes) });
  return null;
}

/**
 * Compte comptable proposé pour un nouveau compte de trésorerie : le premier compte du bon type (par code) qui n'est
 * encore rattaché à aucun autre compte de trésorerie — un sous-compte par banque, caisse ou portefeuille.
 * Rien n'est proposé si tous sont pris : l'utilisateur crée alors un sous-compte dans le plan.
 */
export function suggestTreasuryGl(choices: { id: string; code: string }[], usedGlIds: Iterable<string | null | undefined>): string {
  const used = new Set([...usedGlIds].filter(Boolean));
  return [...choices].sort((a, b) => a.code.localeCompare(b.code)).find((g) => !used.has(g.id))?.id ?? "";
}

/** Virement proposé par défaut : de la banque principale vers la caisse principale (approvisionnement de caisse). */
export function defaultTransfer(accounts: { id: string; account_type: TreasuryKind; is_default?: boolean | null; is_active?: boolean | null }[]) {
  const active = accounts.filter((a) => a.is_active !== false);
  const pick = (kind: TreasuryKind) => active.find((a) => a.account_type === kind && a.is_default) ?? active.find((a) => a.account_type === kind);
  const from = pick("bank") ?? active[0];
  const to = pick("cash") ?? active.find((a) => a.id !== from?.id);
  return { from: from?.id ?? "", to: to && to.id !== from?.id ? to.id : "" };
}

/**
 * Mouvement annulable depuis la trésorerie (V421) : saisi ici, comptabilisé, ni déjà annulé, ni rapproché de la banque.
 * Les autres viennent d'une pièce (règlement, acompte, note de frais, paie), qui s'annule dans son module.
 */
export const reversibleMovement = (m: { id: string; source: string; is_reconciled: boolean; journal_entry_id: string | null; reversal_of: string | null },
  reversed: ReadonlySet<string | null>) =>
  ["manual", "transfer", "statement"].includes(m.source) && !!m.journal_entry_id && !m.is_reconciled && !m.reversal_of && !reversed.has(m.id);
