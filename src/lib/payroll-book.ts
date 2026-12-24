/**
 * Livre de paie d'un cycle : une ligne par salarié, une colonne par rubrique.
 * Les montants viennent des lignes de rubrique figées du cycle ; rien n'est recalculé.
 */
export type PayrollBookKind = "earning" | "deduction" | "employer_charge";
export interface PayrollBookSource { employee_id: string; code_snapshot: string; label_snapshot: string; kind: PayrollBookKind; amount: number | string }
export interface PayrollBookColumn { key: string; code: string; label: string; kind: PayrollBookKind }
export interface PayrollBookRow { employee_id: string; amounts: Record<string, number> }
export interface PayrollBook { columns: PayrollBookColumn[]; rows: PayrollBookRow[]; totals: Record<string, number> }

const KIND_ORDER: Record<PayrollBookKind, number> = { earning: 0, deduction: 1, employer_charge: 2 };
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function buildPayrollBook(lines: PayrollBookSource[]): PayrollBook {
  const columns = new Map<string, PayrollBookColumn>();
  const rows = new Map<string, PayrollBookRow>();
  const totals: Record<string, number> = {};
  for (const line of lines) {
    // Une même rubrique peut servir à plusieurs natures (gain et retenue) : la colonne est le couple nature + code.
    const key = `${line.kind}:${line.code_snapshot}`;
    if (!columns.has(key)) columns.set(key, { key, code: line.code_snapshot, label: line.label_snapshot, kind: line.kind });
    const row = rows.get(line.employee_id) ?? { employee_id: line.employee_id, amounts: {} };
    const amount = Number(line.amount) || 0;
    row.amounts[key] = round2((row.amounts[key] ?? 0) + amount);
    totals[key] = round2((totals[key] ?? 0) + amount);
    rows.set(line.employee_id, row);
  }
  return {
    columns: [...columns.values()].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.code.localeCompare(b.code)),
    rows: [...rows.values()],
    totals,
  };
}

/** Charges et dettes d'une écriture de paie regroupées par compte (lignes produites par le serveur). */
export function postingByAccount(lines: { account: string; label: string; debit: number | string; credit: number | string }[]) {
  const accounts = new Map<string, { account: string; label: string; debit: number; credit: number }>();
  for (const line of lines) {
    const entry = accounts.get(line.account) ?? { account: line.account, label: line.label, debit: 0, credit: 0 };
    // Un compte tenu par salarié porte un libellé par ligne : le regroupement n'en retient aucun.
    if (entry.label !== line.label) entry.label = "";
    entry.debit = round2(entry.debit + (Number(line.debit) || 0));
    entry.credit = round2(entry.credit + (Number(line.credit) || 0));
    accounts.set(line.account, entry);
  }
  return [...accounts.values()].sort((a, b) => a.account.localeCompare(b.account));
}
