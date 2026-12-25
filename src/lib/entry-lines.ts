/** Lignes d'une écriture comptable : présentation commune (panneau d'une pièce, lot de saisie). Logique pure. */
export interface EntryLine {
  debit: number;
  credit: number;
  description: string | null;
  account: { code: string; name: string } | null;
  sections?: string | null;
}

/** Débits d'abord, puis par numéro de compte : l'ordre de lecture habituel d'une écriture. */
export const sortEntryLines = (lines: readonly EntryLine[]) => [...lines].sort((a, b) =>
  Number(Number(a.debit) === 0) - Number(Number(b.debit) === 0) || (a.account?.code ?? "").localeCompare(b.account?.code ?? ""));

/** « CR Ventes HT » → « Ventes HT » : le sens est déjà donné par la colonne Débit ou Crédit. */
export const entryLineLabel = (description: string | null | undefined) => (description ?? "").replace(/^(DR|CR)\s+/, "");

export function entryTotals(lines: readonly Pick<EntryLine, "debit" | "credit">[]) {
  const debit = lines.reduce((s, l) => s + Number(l.debit), 0), credit = lines.reduce((s, l) => s + Number(l.credit), 0);
  return { debit, credit, gap: Math.round((debit - credit) * 100) / 100 || 0 };
}

export interface AccountTotal { code: string; name: string; lines: number; debit: number; credit: number }

/** Un total par compte, trié par numéro. */
export function totalsByAccount(lines: readonly EntryLine[]): AccountTotal[] {
  const map = new Map<string, AccountTotal>();
  for (const l of lines) {
    const code = l.account?.code ?? "—";
    const t = map.get(code) ?? { code, name: l.account?.name ?? "", lines: 0, debit: 0, credit: 0 };
    t.lines += 1; t.debit += Number(l.debit); t.credit += Number(l.credit);
    map.set(code, t);
  }
  return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
}
