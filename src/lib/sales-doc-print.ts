/**
 * Devis, commande et bon de livraison tels qu'ils s'affichent et s'impriment (mêmes règles que la facture,
 * `ar-invoice-print.ts`) : identité du client, pas de statut interne, TVA par taux et récapitulatif,
 * montants dans la devise de la pièce avec contre-valeur dans la devise de la société. Le bon de livraison n'est pas valorisé :
 * il constate des quantités et porte les signatures de livraison et de réception.
 */
import { tr } from "@/i18n";
import { money, pct, qty, rateLine, taxSummaryOf, withCode } from "@/lib/ar-invoice-print";

export type SalesDocKind = "qt" | "so" | "dn";

export interface PrintableSalesLine {
  description: string;
  quantity: number;
  unit_price: number;
  discount_pct?: number | null;
  total: number;
  tax_amount?: number | null;
  tax_code?: { code?: string | null; rate?: number | null } | null;
  fx_unit_price?: number | null;
  fx_total?: number | null;
  fx_tax_amount?: number | null;
  quantity_delivered?: number | null;
  quantity_returned?: number | null;
  /** V371 : emplacement de prélèvement d'une ligne de livraison. */
  bin?: { code?: string | null } | null;
}

export interface SalesDocModel {
  title: string;
  header: [string, string][];
  columns: { label: string; align?: "left" | "right" }[];
  rows: string[][];
  footer: [string, string, boolean?][];
  taxSummary: { label: string; base: string; amount: string }[];
  currency: string;
  draft: boolean;
}

const date = (v?: string | null) => v ?? "—";

export function salesDocPrintModel(kind: SalesDocKind, doc: any, lines: PrintableSalesLine[], base = "XOF"): SalesDocModel {
  const number = kind === "qt" ? doc.quote_number : kind === "so" ? doc.so_number : doc.dn_number;
  const title = tr("documents:print.doc_title", { label: tr("documents:print." + (kind === "qt" ? "quote" : kind === "so" ? "sales_order" : "delivery_note")), number });
  const draft = doc.status === "draft";
  const client: [string, string][] = [
    [tr("documents:print.customer"), doc.customer?.name ?? "—"],
    [tr("documents:print.customer_address"), doc.customer?.address || "—"],
    [tr("documents:print.customer_tax_id"), doc.customer?.tax_id || "—"],
  ];

  if (kind === "dn") {
    const returned = lines.some((l) => Number(l.quantity_returned ?? 0) > 0);
    // L'emplacement n'apparaît que si une ligne en porte un (dépôt géré par emplacement, choix à la livraison).
    const binned = lines.some((l) => l.bin?.code);
    return {
      title, draft, currency: base, taxSummary: [],
      header: [...client, [tr("documents:print.delivery_date"), date(doc.delivery_date)], [tr("documents:print.order"), doc.sales_order?.so_number ?? "—"]],
      columns: [{ label: tr("documents:print.designation") }, ...(binned ? [{ label: tr("documents:print.bin") }] : []), { label: tr("documents:print.qty_delivered"), align: "right" },
        ...(returned ? [{ label: tr("documents:print.of_which_returned"), align: "right" as const }] : [])],
      rows: lines.map((l) => [l.description, ...(binned ? [l.bin?.code ?? "—"] : []), qty(Number(l.quantity)),
        ...(returned ? [qty(Number(l.quantity_returned ?? 0))] : [])]),
      footer: [[tr("documents:print.lines"), String(lines.length)], [tr("documents:print.total_qty_delivered"), qty(lines.reduce((s, l) => s + Number(l.quantity), 0)), true]],
    };
  }

  const fx: string | null = doc.currency && doc.currency !== base ? doc.currency : null;
  const unit = fx ?? base;
  const rate = Number(doc.exchange_rate ?? 0);
  const header: [string, string][] = kind === "qt"
    ? [...client, [tr("documents:print.quote_date"), date(doc.quote_date)], [tr("documents:print.valid_until"), date(doc.valid_until)]]
    : [...client, [tr("documents:print.order_date"), date(doc.order_date)], [tr("documents:print.source_quote"), doc.quotation?.quote_number ?? "—"]];
  if (fx) header.push([tr("documents:print.currency_rate"), rateLine(fx, rate, base)]);

  const discount = lines.some((l) => Number(l.discount_pct ?? 0) > 0);
  const delivered = kind === "so";
  const columns: SalesDocModel["columns"] = [
    { label: tr("documents:print.designation") }, { label: tr("documents:print.qty"), align: "right" }, { label: tr("documents:print.unit_price", { unit }), align: "right" },
    ...(discount ? [{ label: tr("documents:print.discount"), align: "right" as const }] : []), { label: tr("documents:print.vat"), align: "right" },
    { label: tr("documents:print.net_amount", { unit }), align: "right" }, ...(delivered ? [{ label: tr("documents:print.delivered"), align: "right" as const }] : []),
  ];
  const rows = lines.map((l) => [
    l.description, qty(Number(l.quantity)),
    money(Number(fx && l.fx_unit_price != null ? l.fx_unit_price : l.unit_price), unit),
    ...(discount ? [Number(l.discount_pct) ? pct(Number(l.discount_pct)) : ""] : []),
    l.tax_code?.rate != null ? pct(Number(l.tax_code.rate)) : (l.tax_code?.code ?? "—"),
    money(Number(fx && l.fx_total != null ? l.fx_total : l.total), unit),
    ...(delivered ? [qty(Number(l.quantity_delivered ?? 0))] : []),
  ]);
  const net = lines.reduce((s, l) => s + Number(l.total), 0);
  const tax = lines.reduce((s, l) => s + Number(l.tax_amount ?? 0), 0);
  const fxNet = lines.reduce((s, l) => s + Number(l.fx_total ?? 0), 0);
  const fxTax = lines.reduce((s, l) => s + Number(l.fx_tax_amount ?? 0), 0);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const footer: [string, string, boolean?][] = fx
    ? [[tr("documents:print.total_net_cur", { cur: fx }), withCode(r2(fxNet), fx)], [tr("documents:print.vat_cur", { cur: fx }), withCode(r2(fxTax), fx)], [tr("documents:print.total_gross_cur", { cur: fx }), withCode(r2(fxNet + fxTax), fx), true],
       [tr("documents:print.countervalue_gross"), withCode(r2(net + tax), base)]]
    : [[tr("documents:print.total_net"), withCode(r2(net), base)], [tr("documents:print.vat"), withCode(r2(tax), base)], [tr("documents:print.total_gross"), withCode(r2(net + tax), base), true]];
  const taxSummary = taxSummaryOf(lines.map((l) => ({ net_amount: Number(l.total), tax_amount: Number(l.tax_amount ?? 0),
    tax_rate: l.tax_code?.rate ?? null, tax_code: l.tax_code?.code ?? null })), base);
  return { title, header, columns, rows, footer, taxSummary, currency: unit, draft };
}
