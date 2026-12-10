export interface CashTx { transaction_date: string; amount: number | string }

/** Historical flows keep inactive accounts, but never add unlike currencies. */
export function buildCompanyCashFlow<T extends CashTx & { bank_account_id: string }>(
  txs: T[], accounts: ReadonlyArray<{ id: string; currency: string }>, currency: string, months: number, now = new Date(),
) {
  const ids = new Set(accounts.filter(a => a.currency === currency).map(a => a.id));
  return buildMonthlyCashFlow(txs.filter(t => ids.has(t.bank_account_id)), months, now);
}

/** Agrège les transactions bancaires réelles en flux mensuels (positif = encaissement). */
export function buildMonthlyCashFlow(txs: CashTx[], months: number, now = new Date()) {
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(d.toISOString().slice(0, 7));
  }
  const map = new Map(keys.map((k) => [k, { month: k, inflow: 0, outflow: 0 }]));
  for (const t of txs) {
    const row = map.get(String(t.transaction_date).slice(0, 7));
    if (!row) continue;
    const a = Number(t.amount);
    if (a >= 0) row.inflow += a; else row.outflow += -a;
  }
  return Array.from(map.values());
}
