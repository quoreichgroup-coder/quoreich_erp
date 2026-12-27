import type { ARAgingDocument } from "@/lib/ar-aging";
import { bucketIndex } from "@/lib/ap-aging";

/*
 * Générateur de rapports clients. Chaque source a ses propres colonnes et ses propres regroupements : l'écran ne propose
 * que ce qui existe, et chaque choix change le résultat. Les brouillons n'entrent dans aucun total : ils se consultent à part.
 */
export type ReportSource = "invoices" | "receipts" | "credit_notes" | "aging" | "customers";
export type ColumnType = "text" | "date" | "amount" | "days" | "status" | "bucket" | "method" | "kind";
export type ReportRow = Record<string, string | number | null>;
export interface ReportColumn { id: string; type: ColumnType; default?: boolean }

const c = (id: string, type: ColumnType, isDefault = true): ReportColumn => ({ id, type, default: isDefault });
export const REPORT_COLUMNS: Record<ReportSource, ReportColumn[]> = {
  invoices: [c("client", "text"), c("invoice_no", "text"), c("date", "date"), c("due_date", "date"), c("amount_ht", "amount", false), c("tva", "amount", false),
    c("amount_ttc", "amount"), c("paid", "amount"), c("balance", "amount"), c("status", "status"), c("aging_bucket", "bucket", false), c("currency", "text", false)],
  receipts: [c("client", "text"), c("date", "date"), c("reference", "text"), c("invoice_no", "text"), c("method", "method"), c("amount", "amount"), c("currency", "text", false)],
  credit_notes: [c("client", "text"), c("credit_no", "text"), c("date", "date"), c("invoice_no", "text"), c("reason", "text"), c("amount_ht", "amount", false), c("tva", "amount", false),
    c("amount_ttc", "amount"), c("used", "amount"), c("balance", "amount")],
  aging: [c("client", "text"), c("kind", "kind"), c("document_no", "text"), c("date", "date", false), c("due_date", "date"), c("balance", "amount"), c("days", "days"), c("aging_bucket", "bucket")],
  customers: [c("client", "text"), c("credit_limit", "amount"), c("balance", "amount"), c("overdue", "amount"), c("available", "amount")],
};
export const REPORT_GROUPINGS: Record<ReportSource, string[]> = {
  invoices: ["none", "client", "status", "period", "aging_bucket", "currency"],
  receipts: ["none", "client", "method", "period"],
  credit_notes: ["none", "client", "period"],
  aging: ["none", "client", "aging_bucket", "kind"],
  customers: ["none"],
};
export const defaultColumns = (s: ReportSource) => REPORT_COLUMNS[s].filter((x) => x.default).map((x) => x.id);
export const isReportSource = (v: unknown): v is ReportSource => typeof v === "string" && v in REPORT_COLUMNS;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface ReportData {
  invoices: { id: string; invoice_number: string; invoice_date: string; due_date: string | null; subtotal: number; tax_amount: number; total: number; amount_paid: number; status: string; currency?: string | null; customer?: { name: string } | null }[];
  payments: { ar_invoice_id: string | null; amount: number; payment_date: string; payment_method: string; reference: string | null; currency?: string | null }[];
  creditNotes: { credit_note_number: string; customer_name: string; credit_date: string; invoice_number: string; reason: string; subtotal: number; tax_amount: number; total: number; amount_allocated: number; amount_refunded?: number }[];
  aging: ARAgingDocument[];
  exposures: { customer_name: string; credit_limit: number; outstanding: number; overdue: number }[];
}

/** Lignes d'une source. La tranche est un indice : 0 = non échu, puis une valeur par borne ; null = rien ne reste dû. */
export function reportRows(source: ReportSource, data: ReportData, asOf: string, limits: number[], baseCurrency: string): ReportRow[] {
  switch (source) {
    case "invoices": return data.invoices.map((i) => {
      const balance = i.status === "cancelled" ? 0 : round2(Number(i.total) - Number(i.amount_paid));
      const open = i.status !== "draft" && balance > 0;
      const late = open && !!i.due_date && i.due_date < asOf;
      return {
        id: i.id, client: i.customer?.name ?? "—", invoice_no: i.invoice_number, date: i.invoice_date, due_date: i.due_date,
        amount_ht: Number(i.subtotal), tva: Number(i.tax_amount), amount_ttc: Number(i.total), paid: Number(i.amount_paid), balance,
        status: i.status === "draft" || i.status === "cancelled" ? i.status : !open ? "paid" : late ? "overdue" : Number(i.amount_paid) > 0 ? "partially_paid" : "open",
        aging_bucket: open ? bucketIndex(late ? daysBetween(i.due_date!, asOf) : 0, limits) : null, currency: i.currency ?? baseCurrency,
      };
    });
    case "receipts": {
      const byId = new Map(data.invoices.map((i) => [i.id, i]));
      return data.payments.map((p) => {
        const inv = p.ar_invoice_id ? byId.get(p.ar_invoice_id) : undefined;
        return { client: inv?.customer?.name ?? "—", date: p.payment_date, reference: p.reference, invoice_no: inv?.invoice_number ?? null,
          method: p.payment_method, amount: Number(p.amount), currency: p.currency ?? baseCurrency };
      });
    }
    case "credit_notes": return data.creditNotes.map((n) => {
      const used = round2(Number(n.amount_allocated) + Number(n.amount_refunded ?? 0));
      return { client: n.customer_name, credit_no: n.credit_note_number, date: n.credit_date, invoice_no: n.invoice_number, reason: n.reason,
        amount_ht: Number(n.subtotal), tva: Number(n.tax_amount), amount_ttc: Number(n.total), used, balance: round2(Number(n.total) - used) };
    });
    case "aging": return data.aging.map((d) => ({ client: d.customer_name ?? "—", kind: d.kind, document_no: d.document_number, date: d.document_date,
      due_date: d.due_date, balance: d.outstanding, days: d.days_overdue, aging_bucket: d.kind === "invoice" ? bucketIndex(d.days_overdue, limits) : 0 }));
    case "customers": return data.exposures.map((e) => ({ client: e.customer_name, credit_limit: Number(e.credit_limit), balance: Number(e.outstanding),
      overdue: Number(e.overdue), available: Number(e.credit_limit) > 0 ? round2(Number(e.credit_limit) - Number(e.outstanding)) : null }));
  }
}

export interface ReportFilters { client?: string; status?: string; from?: string; to?: string; min?: string; max?: string; currency?: string; bucket?: string }
const MAIN_AMOUNT: Record<ReportSource, string> = { invoices: "amount_ttc", receipts: "amount", credit_notes: "amount_ttc", aging: "balance", customers: "balance" };

export function filterReport(source: ReportSource, rows: ReportRow[], f: ReportFilters): ReportRow[] {
  const amount = MAIN_AMOUNT[source];
  return rows.filter((r) => {
    if (source === "invoices") {
      // Sans choix : les factures émises. Un brouillon n'est pas une vente, une facture annulée n'est plus due.
      const s = f.status || "issued";
      if (s === "issued" ? r.status === "draft" || r.status === "cancelled" : s === "open" ? !["open", "partially_paid", "overdue"].includes(String(r.status)) : r.status !== s) return false;
    }
    if (f.client && r.client !== f.client) return false;
    // La balance âgée et l'encours sont une position à une date : ils ne se coupent pas par période.
    if (source !== "aging" && source !== "customers") {
      if (f.from && String(r.date) < f.from) return false;
      if (f.to && String(r.date) > f.to) return false;
    }
    if (f.min && Number(r[amount]) < Number(f.min)) return false;
    if (f.max && Number(r[amount]) > Number(f.max)) return false;
    if (f.currency && "currency" in r && r.currency !== f.currency) return false;
    if (f.bucket && "aging_bucket" in r && String(r.aging_bucket) !== f.bucket) return false;
    return true;
  });
}

export interface ReportGroup { key: string; rows: ReportRow[]; totals: Record<string, number> }

export function reportTotals(source: ReportSource, rows: ReportRow[]): Record<string, number> {
  return Object.fromEntries(REPORT_COLUMNS[source].filter((x) => x.type === "amount")
    .map((x) => [x.id, round2(rows.reduce((s, r) => s + Number(r[x.id] ?? 0), 0))]));
}

export function groupReport(source: ReportSource, rows: ReportRow[], by: string): ReportGroup[] {
  if (by === "none" || !REPORT_GROUPINGS[source].includes(by)) return rows.length ? [{ key: "", rows, totals: reportTotals(source, rows) }] : [];
  const map = new Map<string, ReportRow[]>();
  for (const r of rows) {
    const key = by === "period" ? String(r.date ?? "").slice(0, 7) : String(r[by] ?? "");
    map.set(key, [...(map.get(key) ?? []), r]);
  }
  return [...map].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([key, list]) => ({ key, rows: list, totals: reportTotals(source, list) }));
}
