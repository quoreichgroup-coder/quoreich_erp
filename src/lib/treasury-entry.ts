/*
 * Mouvement de trésorerie à plusieurs contreparties (V518) : règles pures de la saisie. Chaque ligne se saisit TTC, en
 * positif dans le sens du mouvement ; une ligne négative vient en déduction (intérêts reçus sur des agios, par exemple).
 */
export type EntryLineDraft = { key: string; account: string; amount: string; tax: string; label: string; sections: Record<string, string> };
export type EntryLinePayload = { account_id: string; amount: number; description: string | null; tax_code_id: string | null; analytic_values: string[] };
export type Direction = "in" | "out";

let next = 0;
export const newLine = (patch: Partial<EntryLineDraft> = {}): EntryLineDraft => ({ key: `l${++next}`, account: "", amount: "", tax: "", label: "", sections: {}, ...patch });

const cents = (n: number) => Math.round(n * 100) / 100;
/** Montant saisi à la française ou à l'anglaise ; NaN quand il est illisible. */
export const parseAmount = (v: string) => (v.trim() === "" ? 0 : Number(v.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")));

export const lineTax = (ttc: number, rate: number) => cents((ttc * rate) / (100 + rate));
export function entryTotals(lines: readonly EntryLineDraft[], rateOf: (taxId: string) => number) {
  const total = cents(lines.reduce((s, l) => s + (parseAmount(l.amount) || 0), 0));
  const tax = cents(lines.reduce((s, l) => s + (l.tax ? lineTax(parseAmount(l.amount) || 0, rateOf(l.tax)) : 0), 0));
  return { total, tax, net: cents(total - tax) };
}
export const entryReady = (lines: readonly EntryLineDraft[]) =>
  lines.length > 0 && lines.every((l) => l.account && Number.isFinite(parseAmount(l.amount)) && parseAmount(l.amount) !== 0);

export const entryPayload = (lines: readonly EntryLineDraft[], direction: Direction): EntryLinePayload[] => lines.map((l) => ({
  account_id: l.account, amount: cents(parseAmount(l.amount) * (direction === "out" ? -1 : 1)), description: l.label.trim() || null,
  tax_code_id: l.tax || null, analytic_values: Object.values(l.sections).filter(Boolean),
}));

/** Total de mouvements choisis face aux lignes de relevé : zéro, le rapprochement est exact. */
export const matchGap = (lines: readonly { amount: number }[], moves: readonly { amount: number }[]) =>
  cents(lines.reduce((s, l) => s + Number(l.amount), 0) - moves.reduce((s, m) => s + Number(m.amount), 0));

export type CashRow = { value: number; quantity: number };
export const cashTotal = (rows: readonly CashRow[]) => cents(rows.reduce((s, r) => s + r.value * r.quantity, 0));
/** « 10000 5000 ; 2000 » : coupures distinctes, de la plus grande à la plus petite ; null si une valeur est illisible. */
export function parseDenominations(v: string): number[] | null {
  const parts = v.split(/[\s;]+/).filter(Boolean).map((p) => Number(p.replace(",", ".")));
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n) || n <= 0)) return null;
  return [...new Set(parts)].sort((a, b) => b - a);
}
/** Solde comptable d'un compte à une date : ouverture et mouvements jusqu'à ce jour. */
export const balanceAt = (account: { id: string; opening_balance: number }, moves: readonly { bank_account_id: string; transaction_date: string; amount: number }[], date: string) =>
  cents(Number(account.opening_balance) + moves.reduce((s, m) => s + (m.bank_account_id === account.id && m.transaction_date <= date ? Number(m.amount) : 0), 0));

/*
 * Ligne de relevé d'un client ou d'un fournisseur (D4) : la trésorerie n'écrit pas sur 411 ni 401. Elle ouvre le
 * règlement ou l'acompte du tiers, prérempli par la ligne ; le mouvement créé rejoint ensuite la ligne tout seul.
 */
export type BankPrefill = { amount: number; date: string; reference: string; account: string; method: string; currency: string };
export function partyLink(line: { amount: number; line_date: string; reference: string | null; description: string | null }, account: { id: string; account_type: string; currency: string }, action: "settlement" | "advance") {
  const method = account.account_type === "cash" ? "cash" : account.account_type === "mobile_money" ? "mobile_money" : "bank_transfer";
  const q = new URLSearchParams({ action, amount: String(Math.abs(Number(line.amount))), date: line.line_date, reference: line.reference || line.description || "", account: account.id, method, currency: account.currency });
  return `${Number(line.amount) > 0 ? "/receivables" : "/payables"}/transactions?${q}`;
}
export function readPrefill(p: URLSearchParams): { action: "settlement" | "advance"; prefill: BankPrefill } | null {
  const action = p.get("action"), amount = Number(p.get("amount")), date = p.get("date") ?? "";
  if ((action !== "settlement" && action !== "advance") || !(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return { action, prefill: { amount, date, reference: p.get("reference") ?? "", account: p.get("account") ?? "", method: p.get("method") ?? "bank_transfer", currency: p.get("currency") ?? "" } };
}
/** Le règlement saisi ou abandonné, retour au rapprochement du compte. */
export const backToStatement = (p: BankPrefill) => `/treasury/control?tab=reconciliation&account=${p.account}`;
