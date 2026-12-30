// Planification des paiements fournisseurs (BL-PRC-10, GAP-004 / GAP-005).
// - Seules les factures approuvées avec un reste dû sont à payer : un brouillon ou une facture en approbation
//   ne crée aucune dette (V37 : l'écriture naît à l'approbation).
// - La trésorerie disponible est la somme des comptes de trésorerie actifs dans la devise de la société ;
//   un compte en devise n'est pas converti (on le signale à part, jamais additionné).
// - Les modes de paiement proposés sont ceux activés dans les paramètres AP ; chaque code paramétré est rattaché
//   au mode de règlement enregistré par la base (virement, chèque, espèces, mobile money), qui choisit le compte
//   de trésorerie et le contrôle des coordonnées bancaires.
import { i18n, tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import type { Installment } from "@/lib/ap-payments";

export type SettlementMethod = "bank_transfer" | "check" | "cash" | "mobile_money";

// Lus par la planification (catalogue « payables ») et par le règlement d'un client (« receivables ») : celui qui est chargé.
const methodLabel = (method: SettlementMethod) =>
  i18n.hasLoadedNamespace("payables") ? tr(`payables:transactions.method_${method}`) : tr(`receivables:common.method_${method}`);

export const SETTLEMENT_METHOD_LABELS: Record<SettlementMethod, string> = lazyValue(() => ({
  bank_transfer: methodLabel("bank_transfer"), check: methodLabel("check"), cash: methodLabel("cash"), mobile_money: methodLabel("mobile_money"),
}));

/** Mode de règlement de la base pour un code paramétré (WIRE, CHECK, CASH, MOMO…). Inconnu = règlement bancaire. */
export function settlementMethodFor(code: string): SettlementMethod {
  const c = code.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (["CHECK", "CHEQUE", "CHQ"].includes(c)) return "check";
  if (["CASH", "ESPECES", "ESP"].includes(c)) return "cash";
  if (["MOMO", "MOBILE", "MOBILE_MONEY", "OM", "ORANGE_MONEY", "MOOV_MONEY", "WAVE"].includes(c)) return "mobile_money";
  return "bank_transfer";
}

export interface ConfiguredMethod { code: string; label: string; is_default?: boolean | null; is_active?: boolean | null }
export interface MethodOption { value: string; label: string; method: SettlementMethod; isDefault: boolean }

/** Modes actifs paramétrés, le mode par défaut en tête. Aucun paramétrage = les quatre modes de la base. */
export function methodOptions(configured: ConfiguredMethod[] | undefined): MethodOption[] {
  const active = (configured ?? []).filter((m) => m.is_active !== false);
  if (active.length === 0) {
    return (Object.keys(SETTLEMENT_METHOD_LABELS) as SettlementMethod[])
      .map((m, i) => ({ value: m, get label() { return SETTLEMENT_METHOD_LABELS[m]; }, method: m, isDefault: i === 0 }));
  }
  return active
    .map((m) => ({ value: m.code, label: m.label, method: settlementMethodFor(m.code), isDefault: !!m.is_default }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.label.localeCompare(b.label));
}

export interface PlannedInvoice {
  id: string; invoice_number: string; supplier_id: string; supplier_name: string;
  due_date: string; outstanding: number; status: string; approval_status: string;
  /** Échéance de la facture (V625) ; une facture sans condition en a une seule. */
  installment_no: number;
}

export type DueState = "overdue" | "week" | "month" | "later";

export const DUE_STATE_LABELS = lazyValue((): Record<DueState, string> => ({
  overdue: tr("payables:planning.state_overdue"), week: tr("payables:planning.state_week"),
  month: tr("payables:planning.state_month"), later: tr("payables:planning.state_later"),
}));

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const monthEnd = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};

export function dueState(dueDate: string, today: string): DueState {
  if (dueDate < today) return "overdue";
  if (dueDate <= addDays(today, 7)) return "week";
  if (dueDate <= monthEnd(today)) return "month";
  return "later";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function payableInvoices(invoices: any[]): PlannedInvoice[] {
  return invoices
    .filter((i) => i.approval_status === "approved" && !["paid", "cancelled"].includes(i.status))
    .map((i) => ({
      id: i.id, invoice_number: i.invoice_number, supplier_id: i.supplier_id, supplier_name: i.supplier?.name ?? "—",
      due_date: i.due_date, status: i.status, approval_status: i.approval_status, installment_no: 1,
      outstanding: round2(Number(i.total || 0) - Number(i.amount_paid || 0)),
    }))
    .filter((i) => i.outstanding > 0)
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.invoice_number.localeCompare(b.invoice_number));
}

/** Une ligne par échéance non soldée (V625) : chaque part à sa date. Une facture encore absente de la lecture des factures attend. */
export function payableInstallments(installments: Installment[], invoices: any[]): PlannedInvoice[] {
  const supplier = new Map(invoices.map((i) => [i.id, i.supplier?.name ?? "—"]));
  return installments
    .map((n) => ({
      id: n.invoice_id, invoice_number: n.invoice_number, supplier_id: n.supplier_id, supplier_name: supplier.get(n.invoice_id) ?? "—",
      due_date: n.due_date, status: n.status, approval_status: n.approval_status, installment_no: n.installment_no, outstanding: round2(Number(n.outstanding)),
    }))
    .filter((n) => n.outstanding > 0)
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.invoice_number.localeCompare(b.invoice_number));
}

export interface PlanningTotals { overdue: number; dueWeek: number; dueMonth: number; total: number }

/** Cumuls : « cette semaine » et « ce mois » incluent l'échu (tout ce qu'il faut avoir payé à cette date). */
export function planningTotals(items: PlannedInvoice[], today: string): PlanningTotals {
  const week = addDays(today, 7), month = monthEnd(today);
  let overdue = 0, dueWeek = 0, dueMonth = 0, total = 0;
  for (const i of items) {
    total += i.outstanding;
    if (i.due_date < today) overdue += i.outstanding;
    if (i.due_date <= week) dueWeek += i.outstanding;
    if (i.due_date <= month) dueMonth += i.outstanding;
  }
  return { overdue: round2(overdue), dueWeek: round2(dueWeek), dueMonth: round2(dueMonth), total: round2(total) };
}

export interface CashAccount { currency: string; balance: number; is_active: boolean }

export function availableCash(accounts: CashAccount[], baseCurrency: string): { amount: number; accounts: number; foreignAccounts: number } {
  let amount = 0, n = 0, foreign = 0;
  for (const a of accounts) {
    if (!a.is_active) continue;
    if ((a.currency || baseCurrency) === baseCurrency) { amount += Number(a.balance || 0); n += 1; } else foreign += 1;
  }
  return { amount: round2(amount), accounts: n, foreignAccounts: foreign };
}

/** Décaissements cumulés par date d'échéance (l'échu est ramené à aujourd'hui). */
export function outflowTimeline(items: PlannedInvoice[], today: string): { date: string; daily: number; cumulative: number }[] {
  const byDate = new Map<string, number>();
  for (const i of items) {
    const d = i.due_date < today ? today : i.due_date;
    byDate.set(d, round2((byDate.get(d) ?? 0) + i.outstanding));
  }
  let cum = 0;
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, daily]) => { cum = round2(cum + daily); return { date, daily, cumulative: cum }; });
}
