import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

/* Paiements fournisseurs groupés (V625 à V628). La base fait foi ; ce fichier porte les aperçus et la lecture des réponses de la banque. */

export interface PaymentTermLine { percentage: number; days: number; end_of_month: boolean }
export interface PaymentTerm { id: string; code: string; label: string; is_active: boolean; discount_pct: number | null; discount_days: number | null; lines: PaymentTermLine[] }

export interface Installment {
  invoice_id: string; installment_no: number; invoice_number: string; supplier_id: string; due_date: string;
  amount: number; settled: number; outstanding: number; currency: string | null; status: string; approval_status: string;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Même calcul que `ap_due_date` : jours calendaires, puis fin du mois atteint. */
export function installmentDate(base: string, days: number, endOfMonth: boolean): string {
  const date = new Date(`${base}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return iso(endOfMonth ? new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)) : date);
}

/** Échéances annoncées à la saisie, de la plus proche à la plus lointaine : part et date. */
export function termSchedule(term: Pick<PaymentTerm, "lines"> | undefined, base: string): { percentage: number; due: string }[] {
  if (!term || !base) return [];
  return term.lines.map((l) => ({ percentage: Number(l.percentage), due: installmentDate(base, Number(l.days), l.end_of_month) }))
    .sort((a, b) => a.due.localeCompare(b.due));
}

export type TermDraft = { code: string; label: string; is_active: boolean; discount_pct: string; discount_days: string; lines: { percentage: string; days: string; end_of_month: boolean }[] };
const number = (value: string) => (value.trim() === "" ? NaN : Number(value.replace(",", ".")));
const wholeDays = (value: string) => Number.isInteger(number(value)) && number(value) >= 0 && number(value) <= 3650;

export const termTotal = (lines: { percentage: string }[]) =>
  Math.round(lines.reduce((sum, l) => sum + (Number.isFinite(number(l.percentage)) ? number(l.percentage) : 0), 0) * 10_000) / 10_000;

/** Première erreur d'une condition, ou null. */
export function termProblem(d: TermDraft): "name" | "line" | "total" | "discount" | null {
  if (!d.code.trim() || !d.label.trim()) return "name";
  if (!d.lines.length || d.lines.some((l) => !(number(l.percentage) > 0) || !wholeDays(l.days))) return "line";
  if (termTotal(d.lines) !== 100) return "total";
  const pct = d.discount_pct.trim(), days = d.discount_days.trim();
  if ((pct === "") !== (days === "") || (pct !== "" && (!(number(pct) > 0 && number(pct) < 100) || !wholeDays(days)))) return "discount";
  return null;
}

export const termPayload = (d: TermDraft) => ({
  code: d.code.trim(), label: d.label.trim(), is_active: d.is_active,
  lines: d.lines.map((l) => ({ percentage: number(l.percentage), days: number(l.days), end_of_month: l.end_of_month })),
  discount_pct: d.discount_pct.trim() ? number(d.discount_pct) : null, discount_days: d.discount_days.trim() ? number(d.discount_days) : null,
});

export type ProposalStatus = "draft" | "submitted" | "approved" | "sent" | "closed" | "cancelled";
export interface PaymentProposal {
  id: string; proposal_number: string; status: ProposalStatus; due_until: string; execution_date: string; bank_account_id: string; currency: string;
  include_discounts: boolean; total_amount: number; created_by: string; created_at: string; edited_by: string[]; submitted_by: string | null; approved_by: string | null;
  sent_by: string | null; decision_reason: string | null; version: number;
}
export interface ProposalLine {
  id: string; invoice_id: string; supplier_id: string; included: boolean; exclusion_code: string | null; exclusion_note: string | null; due_date: string;
  outstanding: number; proposed_amount: number; amount: number; base_amount: number; discount_amount: number; withholding_amount: number; cash_amount: number;
  transfer_id: string | null; invoice?: { invoice_number: string; invoice_date: string } | null; supplier?: { name: string } | null;
}
export interface PaymentTransfer {
  id: string; line_number: number; supplier_id: string; reference: string; beneficiary_name: string; bank_name: string | null; bank_swift: string | null;
  account_mask: string | null; amount: number; status: "pending" | "paid" | "rejected"; result_date: string | null; rejection_reason: string | null;
}

/** Même règle que la base (V627) : qui ne peut pas approuver cette proposition. */
export function mayApproveProposal(p: Pick<PaymentProposal, "created_by" | "edited_by">, userId: string | undefined, rule: unknown): boolean {
  if (!userId || rule === "none") return !!userId;
  if (userId === p.created_by) return false;
  return rule === "author" || !(p.edited_by ?? []).includes(userId);
}

export type TransferAnswer = { status: "" | "paid" | "rejected"; reason: string };
const plain = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const REJECTED = /rejet|reject|refus|echec|echou|fail|retour|return|annul|cancel|impaye|unpaid|ko\b/;
const PAID = /pay|paid|execut|succes|success|regle|settled|traite|valide|accept|\bok\b/;

/**
 * Réponse de la banque dans un fichier : la colonne qui contient les références des virements, celle qui contient l'état, et la suivante
 * reconnue comme motif. Une ligne que l'on ne comprend pas reste sans réponse : l'utilisateur la choisit.
 */
export function readBankAnswers(file: { headers: string[]; records: Record<string, string>[] }, references: string[]): { answers: Record<string, TransferAnswer>; unknown: number } {
  const known = new Map(references.map((r) => [plain(r), r]));
  const cell = (row: Record<string, string>, h: string) => String(row[h] ?? "");
  const count = (h: string, test: (value: string) => boolean) => file.records.filter((r) => test(plain(cell(r, h)))).length;
  const best = (headers: string[], test: (value: string) => boolean) =>
    headers.map((h) => [h, count(h, test)] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
  const refColumn = best(file.headers, (v) => known.has(v));
  const others = file.headers.filter((h) => h !== refColumn);
  const named = others.find((h) => /statut|status|etat|resultat|result/.test(plain(h)));
  const stateColumn = named ?? best(others, (v) => REJECTED.test(v) || PAID.test(v));
  const reasonColumn = others.find((h) => h !== stateColumn && /motif|reason|raison|libelle|comment|message/.test(plain(h)));
  const answers: Record<string, TransferAnswer> = {};
  let unknown = 0;
  if (!refColumn) return { answers, unknown: file.records.length };
  for (const row of file.records) {
    const ref = known.get(plain(cell(row, refColumn)));
    const state = stateColumn ? plain(cell(row, stateColumn)) : "";
    // Le rejet d'abord : « non payé » ou « paiement rejeté » contiennent aussi un mot du paiement.
    const status = REJECTED.test(state) || /\bnon\b|\bnot\b/.test(state) ? "rejected" : PAID.test(state) ? "paid" : "";
    if (!ref || !status) { unknown += 1; continue; }
    answers[ref] = { status, reason: status === "rejected" ? (reasonColumn ? cell(row, reasonColumn).trim() : "") || cell(row, stateColumn!).trim() : "" };
  }
  return { answers, unknown };
}

export type TransferColumn = { header: string; field?: string; value?: string };
export interface TransferFormat {
  id?: string; code: string; label: string; encoding: "UTF-8" | "ISO-8859-1" | "WINDOWS-1252"; separator: ";" | "," | "|" | "TAB"; header_row: boolean;
  date_format: "DD/MM/YYYY" | "YYYY-MM-DD" | "DDMMYYYY" | "YYYYMMDD"; decimal_separator: "," | "."; amount_decimals: number; columns: TransferColumn[]; is_active: boolean;
  accounts?: { bank_account_id: string }[];
}
export const TRANSFER_FIELDS = ["bank_account", "supplier_name", "amount", "reference", "currency", "payment_date", "label", "bank_name", "bank_swift", "line_number", "company_name", "company_account"] as const;
export const REQUIRED_FIELDS = ["bank_account", "amount", "reference"] as const;
export const missingFields = (columns: TransferColumn[]) => REQUIRED_FIELDS.filter((f) => !columns.some((c) => c.field === f));

export const PROPOSAL_STATUS: Record<ProposalStatus, string> = lazyValue(() => ({
  draft: tr("payables:proposals.status_draft"), submitted: tr("payables:proposals.status_submitted"), approved: tr("payables:proposals.status_approved"),
  sent: tr("payables:proposals.status_sent"), closed: tr("payables:proposals.status_closed"), cancelled: tr("payables:proposals.status_cancelled"),
}));
