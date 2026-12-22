import { tr } from "@/i18n";
import { formatDate } from "@/lib/locale-format";
// Calculs des rapports fournisseurs (audit 51, lot 1) : prévision hebdomadaire (GAP-020) et analyse par
// compte de charge (A9). Fonctions pures, testées dans `__tests__/ap-reporting.test.ts`.

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Lundi de la semaine ISO d'une date `AAAA-MM-JJ`, au même format (calcul en UTC : pas d'effet de fuseau). */
export function weekStart(isoDate: string): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7; // lundi = 0, dimanche = 6
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

const dateFr = (iso: string) => formatDate(iso);

export interface ForecastWeek { week: string; weekStart: string; amount: number; cumulative: number }

/**
 * GAP-020 : regroupe le reste dû par semaine d'échéance, repérée par son lundi avec l'année.
 * L'ancien libellé « S2 déc. » mêlait décembre 2026 et décembre 2027.
 */
export function weeklyPaymentForecast(items: { due_date: string | null; outstanding: number }[]): ForecastWeek[] {
  const buckets = new Map<string, number>();
  for (const i of items) {
    if (!i.due_date) continue;
    const k = weekStart(i.due_date);
    buckets.set(k, (buckets.get(k) ?? 0) + Number(i.outstanding || 0));
  }
  let cum = 0;
  return [...buckets.keys()].sort().map((k) => {
    const amount = round2(buckets.get(k)!);
    cum = round2(cum + amount);
    return { week: tr("payables:reporting.week_of", { date: dateFr(k) }), weekStart: k, amount, cumulative: cum };
  });
}

export interface ExpenseRow { key: string; label: string; amount: number; invoices: number; share: number }

interface AnalysisInput {
  invoices: { id: string; approval_status: string; status: string; invoice_date: string; subtotal: number | string }[];
  lines: { invoice_id: string; net_amount: number | string; expense_account_id: string | null }[];
  accounts: { id: string; code: string; name: string }[];
  from: string | null;
  to: string | null;
}

/**
 * A9 : hors taxes des factures approuvées (non annulées) de la période, ventilé par compte de charge des
 * lignes (V72). Une ligne sans compte et une facture sans ligne passent au compte d'achats par défaut
 * (rôle PURCHASES) à la comptabilisation : elles restent visibles comme telles, sans compte inventé.
 */
export function expenseAnalysis({ invoices, lines, accounts, from, to }: AnalysisInput): { rows: ExpenseRow[]; total: number } {
  const kept = invoices.filter((i) => i.approval_status === "approved" && i.status !== "cancelled"
    && (!from || i.invoice_date >= from) && (!to || i.invoice_date <= to));
  const ids = new Set(kept.map((i) => i.id));
  const byInvoice = new Map<string, typeof lines>();
  for (const l of lines) {
    if (!ids.has(l.invoice_id)) continue;
    byInvoice.set(l.invoice_id, [...(byInvoice.get(l.invoice_id) ?? []), l]);
  }
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const groups = new Map<string, { label: string; amount: number; invoices: Set<string> }>();
  const add = (key: string, label: string, amount: number, invoice: string) => {
    const g = groups.get(key) ?? { label, amount: 0, invoices: new Set<string>() };
    g.amount += amount;
    g.invoices.add(invoice);
    groups.set(key, g);
  };
  for (const inv of kept) {
    const ls = byInvoice.get(inv.id);
    if (!ls?.length) {
      add("sans-ligne", tr("payables:reporting.no_lines"), Number(inv.subtotal || 0), inv.id);
      continue;
    }
    for (const l of ls) {
      const a = l.expense_account_id ? acc.get(l.expense_account_id) : undefined;
      if (a) add(a.id, `${a.code} — ${a.name}`, Number(l.net_amount || 0), inv.id);
      else add("defaut", tr("payables:reporting.no_account"), Number(l.net_amount || 0), inv.id);
    }
  }
  const total = round2([...groups.values()].reduce((s, g) => s + g.amount, 0));
  const rows = [...groups.entries()]
    .map(([key, g]) => ({ key, label: g.label, amount: round2(g.amount), invoices: g.invoices.size,
      share: total ? round2((g.amount / total) * 100) : 0 }))
    .filter((r) => r.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
  return { rows, total };
}
