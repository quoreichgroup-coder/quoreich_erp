/**
 * Devis, commande et bon de livraison tels qu'ils s'affichent et s'impriment (mêmes règles que la facture,
 * `ar-invoice-print.ts`) : identité du client, pas de statut interne, TVA par taux et récapitulatif,
 * montants dans la devise de la pièce avec contre-valeur dans la devise de la société. Le bon de livraison n'est pas valorisé :
 * il constate des quantités et porte les signatures de livraison et de réception.
 */
import { money, pct, qty, taxSummaryOf, withCode } from "@/lib/ar-invoice-print";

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
  const label = kind === "qt" ? "Devis" : kind === "so" ? "Commande client" : "Bon de livraison";
  const draft = doc.status === "draft";
  const client: [string, string][] = [
    ["Client", doc.customer?.name ?? "—"],
    ["Adresse du client", doc.customer?.address || "—"],
    ["IFU / NIF du client", doc.customer?.tax_id || "—"],
  ];

  if (kind === "dn") {
    const returned = lines.some((l) => Number(l.quantity_returned ?? 0) > 0);
    // L'emplacement n'apparaît que si une ligne en porte un (dépôt géré par emplacement, choix à la livraison).
    const binned = lines.some((l) => l.bin?.code);
    return {
      title: `${label} ${number}`, draft, currency: base, taxSummary: [],
      header: [...client, ["Date de livraison", date(doc.delivery_date)], ["Commande", doc.sales_order?.so_number ?? "—"]],
      columns: [{ label: "Désignation" }, ...(binned ? [{ label: "Emplacement" }] : []), { label: "Quantité livrée", align: "right" },
        ...(returned ? [{ label: "Dont retournée", align: "right" as const }] : [])],
      rows: lines.map((l) => [l.description, ...(binned ? [l.bin?.code ?? "—"] : []), qty(Number(l.quantity)),
        ...(returned ? [qty(Number(l.quantity_returned ?? 0))] : [])]),
      footer: [["Lignes", String(lines.length)], ["Quantité totale livrée", qty(lines.reduce((s, l) => s + Number(l.quantity), 0)), true]],
    };
  }

  const fx: string | null = doc.currency && doc.currency !== base ? doc.currency : null;
  const unit = fx ?? base;
  const rate = Number(doc.exchange_rate ?? 0);
  const header: [string, string][] = kind === "qt"
    ? [...client, ["Date du devis", date(doc.quote_date)], ["Valable jusqu'au", date(doc.valid_until)]]
    : [...client, ["Date de commande", date(doc.order_date)], ["Devis d'origine", doc.quotation?.quote_number ?? "—"]];
  if (fx) header.push(["Devise et cours", `${fx} · 1 ${fx} = ${rate.toLocaleString("fr-FR", { maximumFractionDigits: 6 })} ${base}`]);

  const discount = lines.some((l) => Number(l.discount_pct ?? 0) > 0);
  const delivered = kind === "so";
  const columns: SalesDocModel["columns"] = [
    { label: "Désignation" }, { label: "Qté", align: "right" }, { label: `P.U. HT (${unit})`, align: "right" },
    ...(discount ? [{ label: "Remise", align: "right" as const }] : []), { label: "TVA", align: "right" },
    { label: `Montant HT (${unit})`, align: "right" }, ...(delivered ? [{ label: "Livré", align: "right" as const }] : []),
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
    ? [[`Total HT (${fx})`, withCode(r2(fxNet), fx)], [`TVA (${fx})`, withCode(r2(fxTax), fx)], [`Total TTC (${fx})`, withCode(r2(fxNet + fxTax), fx), true],
       ["Contre-valeur TTC", withCode(r2(net + tax), base)]]
    : [["Total HT", withCode(r2(net), base)], ["TVA", withCode(r2(tax), base)], ["Total TTC", withCode(r2(net + tax), base), true]];
  const taxSummary = taxSummaryOf(lines.map((l) => ({ net_amount: Number(l.total), tax_amount: Number(l.tax_amount ?? 0),
    tax_rate: l.tax_code?.rate ?? null, tax_code: l.tax_code?.code ?? null })), base);
  return { title: `${label} ${number}`, header, columns, rows, footer, taxSummary, currency: unit, draft };
}
