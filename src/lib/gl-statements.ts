/*
 * Compte de résultat et bilan par comptes, tirés de la balance du grand livre (gl_balance, V157).
 * Les totaux sont faits en centimes entiers : des flottants cumulés affichaient un faux déséquilibre.
 */
import type { BalanceRow } from "@/lib/gl-books";

export interface StatementLine { code: string; name: string; amount: number }
export interface StatementSection { lines: StatementLine[]; total: number }
export interface IncomeStatement { revenue: StatementSection; expense: StatementSection; net: number }
export interface BalanceSheet {
  assets: StatementSection; liabilities: StatementSection; equity: StatementSection;
  /** Produits moins charges que la clôture n'a pas encore portés en capitaux propres. */
  openResult: number;
  liabilitiesAndEquity: number; balanced: boolean;
}

const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const cents = (n: number) => Math.round((Number(n) || 0) * 100);

export type PeriodIssue = "missing" | "inverted" | null;

/** Un navigateur sans sélecteur de mois laisse saisir du texte libre : il compte comme une date absente. */
export function periodIssue(from: string, to: string): PeriodIssue {
  if (!YEAR_MONTH.test(from) || !YEAR_MONTH.test(to)) return "missing";
  return from > to ? "inverted" : null;
}

export const monthStart = (yearMonth: string) => `${yearMonth}-01`;

/** Dernier jour du mois, en UTC pour ne jamais dépendre du fuseau du poste. */
export function monthEnd(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  return `${yearMonth}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

function section(rows: BalanceRow[], type: string, amountInCents: (r: BalanceRow) => number): StatementSection {
  let total = 0;
  const lines: StatementLine[] = [];
  for (const r of rows) {
    if (r.account_type !== type) continue;
    const amount = amountInCents(r);
    if (amount === 0) continue;
    total += amount;
    lines.push({ code: r.code, name: r.name, amount: amount / 100 });
  }
  return { lines: lines.sort((a, b) => a.code.localeCompare(b.code)), total: total / 100 };
}

const periodDebit = (r: BalanceRow) => cents(r.period_debit) - cents(r.period_credit);
const closingDebit = (r: BalanceRow) => cents(r.closing_debit) - cents(r.closing_credit);

/** Mouvements de la période. Attend une balance SANS l'écriture de clôture, qui remettrait l'exercice clos à zéro. */
export function incomeStatement(rows: BalanceRow[]): IncomeStatement {
  const revenue = section(rows, "revenue", (r) => -periodDebit(r));
  const expense = section(rows, "expense", periodDebit);
  return { revenue, expense, net: (cents(revenue.total) - cents(expense.total)) / 100 };
}

/**
 * Soldes à la date d'arrêté. Attend une balance AVEC l'écriture de clôture : le résultat d'un exercice clos est
 * alors en capitaux propres, et seul le résultat non clôturé (exercices antérieurs compris) reste à part.
 * Un compte au solde contraire à son sens garde sa rubrique, en négatif.
 */
export function balanceSheet(rows: BalanceRow[]): BalanceSheet {
  const assets = section(rows, "asset", closingDebit);
  const liabilities = section(rows, "liability", (r) => -closingDebit(r));
  const equity = section(rows, "equity", (r) => -closingDebit(r));
  const open = rows.reduce((s, r) => (r.account_type === "revenue" || r.account_type === "expense" ? s - closingDebit(r) : s), 0);
  const right = cents(liabilities.total) + cents(equity.total) + open;
  return { assets, liabilities, equity, openResult: open / 100, liabilitiesAndEquity: right / 100, balanced: cents(assets.total) === right };
}
