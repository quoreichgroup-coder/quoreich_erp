/*
 * Éditions légales du grand livre (SYSCOHADA / AUDCIF art. 19) : balance générale à six colonnes,
 * grand livre par compte et livre-journal. Les montants viennent de gl_balance / gl_ledger (V157) ;
 * ce module ne fait que totaliser et mettre en forme pour l'écran et l'impression.
 */
import { localIsoDate } from "@/lib/locale-format";

export interface BalanceRow {
  account_id: string; code: string; name: string; account_type: string;
  opening_debit: number; opening_credit: number; period_debit: number; period_credit: number;
  closing_debit: number; closing_credit: number;
}

export interface LedgerRow {
  account_id: string; code: string; name: string; line_kind: "opening" | "line"; entry_id: string | null;
  entry_date: string; piece_number: string | null; journal_code: string | null; source: string | null;
  label: string | null; debit: number; credit: number; balance: number;
}

export interface GlDocumentSettings {
  show_signatures: boolean; entry_signatures: string[]; report_signatures: string[]; report_note: string | null;
}

export const BALANCE_KEYS = ["opening_debit", "opening_credit", "period_debit", "period_credit", "closing_debit", "closing_credit"] as const;
export type BalanceKey = (typeof BALANCE_KEYS)[number];

export function balanceTotals(rows: BalanceRow[]): Record<BalanceKey, number> {
  const t = Object.fromEntries(BALANCE_KEYS.map((k) => [k, 0])) as Record<BalanceKey, number>;
  for (const r of rows) for (const k of BALANCE_KEYS) t[k] += Number(r[k]) || 0;
  return t;
}

/** Une balance est juste quand chaque paire débit / crédit s'équilibre au centime. */
export function balanceIsBalanced(t: Record<BalanceKey, number>): boolean {
  const c = (n: number) => Math.round(n * 100);
  return c(t.opening_debit) === c(t.opening_credit) && c(t.period_debit) === c(t.period_credit) && c(t.closing_debit) === c(t.closing_credit);
}

export interface LedgerAccount { account_id: string; code: string; name: string; opening: number; lines: LedgerRow[]; debit: number; credit: number; closing: number }

/** Regroupe les lignes de gl_ledger par compte : report à nouveau, lignes, totaux, solde final. */
export function groupLedger(rows: LedgerRow[]): LedgerAccount[] {
  const byAccount = new Map<string, LedgerAccount>();
  for (const r of rows) {
    let a = byAccount.get(r.account_id);
    if (!a) { a = { account_id: r.account_id, code: r.code, name: r.name, opening: 0, lines: [], debit: 0, credit: 0, closing: 0 }; byAccount.set(r.account_id, a); }
    if (r.line_kind === "opening") { a.opening = Number(r.balance) || 0; continue; }
    a.lines.push(r);
    a.debit += Number(r.debit) || 0;
    a.credit += Number(r.credit) || 0;
  }
  for (const a of byAccount.values()) a.closing = a.opening + a.debit - a.credit;
  return [...byAccount.values()].sort((x, y) => x.code.localeCompare(y.code));
}

/** Solde signé imprimé avec son sens (« 1 000 D » / « 1 000 C »), comme les éditions SYSCOHADA. */
export function signedBalance(n: number, fmt: (v: number) => string): string {
  if (Math.round(n * 100) === 0) return fmt(0);
  return `${fmt(Math.abs(n))} ${n > 0 ? "D" : "C"}`;
}

/** Signatures à imprimer selon le réglage de la société (aucune si l'option est désactivée). */
export function printSignatures(s: GlDocumentSettings | null | undefined, kind: "entry" | "report"): string[] | undefined {
  if (!s || !s.show_signatures) return undefined;
  const list = kind === "entry" ? s.entry_signatures : s.report_signatures;
  return list?.length ? list : undefined;
}

/** Date d'une contre-passation : aujourd'hui, jamais avant l'écriture d'origine (datée dans le futur par exemple). */
export const reversalDate = (entryDate: string, today = localIsoDate()) => (entryDate > today ? entryDate : today);

/** Exercice en cours : celui du calendrier fiscal (premier exercice long ou décalé compris), sinon douze mois depuis le mois d'ouverture de la société. */
export function currentExercise(today: string, year: { start_date: string; end_date: string } | null | undefined, startMonth = 1) {
  if (year) return { start_date: year.start_date, end_date: year.end_date };
  const start_date = fiscalStart(today, startMonth);
  const [y, m] = start_date.split("-").map(Number);
  return { start_date, end_date: new Date(Date.UTC(y + 1, m - 1, 0)).toISOString().slice(0, 10) };
}

/** Premier jour de l'exercice contenant `date` (AAAA-MM-JJ) pour un exercice commençant au mois `startMonth`. */
export function fiscalStart(date: string, startMonth = 1): string {
  const [y, m] = date.split("-").map(Number);
  const year = m < startMonth ? y - 1 : y;
  return `${year}-${String(startMonth).padStart(2, "0")}-01`;
}
