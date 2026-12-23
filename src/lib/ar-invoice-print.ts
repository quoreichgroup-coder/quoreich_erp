/**
 * Facture client telle qu'elle s'affiche et s'imprime : en-tête, lignes, totaux et récapitulatif TVA.
 *
 * Règles (CGI Burkina Faso art. 562 / 564, pratique OHADA) :
 * - pas de statut interne sur la pièce (il est sur l'écran, dans le badge) ;
 * - TVA par taux : la colonne donne le taux, un récapitulatif donne base et montant par taux, en XOF ;
 * - facture en devise : prix et montants des lignes et totaux dans la devise de la facture, contre-valeur
 *   en XOF au cours de la facture ; le montant arrêté en lettres porte sur le TTC en devise ;
 * - brouillon : filigrane « sans valeur » à l'impression.
 */
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";

export interface PrintableInvoice {
  invoice_number: string;
  status: string;
  invoice_date: string;
  due_date: string;
  subtotal: number;
  tax_amount: number;
  total: number;
  amount_paid: number;
  currency?: string | null;
  exchange_rate?: number | null;
  fx_subtotal?: number | null;
  fx_tax_amount?: number | null;
  fx_total?: number | null;
  customer?: { name?: string | null; address?: string | null; tax_id?: string | null; payment_terms?: number | null } | null;
}

export interface PrintableInvoiceLine {
  description: string;
  quantity: number;
  unit_price: number;
  discount_pct: number;
  net_amount: number;
  tax_amount: number;
  tax_code?: string | null;
  tax_rate?: number | null;
  fx_unit_price?: number | null;
  fx_net_amount?: number | null;
}

export interface InvoicePrintModel {
  title: string;
  header: [string, string][];
  columns: { label: string; align?: "left" | "right" }[];
  rows: string[][];
  footer: [string, string, boolean?][];
  taxSummary: { label: string; base: string; amount: string }[];
  currency: string;
  draft: boolean;
  notes: string | null;
}

export const qty = (n: number) => formatNumber(n, { maximumFractionDigits: 3 });
export const pct = (n: number) => tr("documents:print.percent", { value: formatNumber(n, { maximumFractionDigits: 2 }) });
/** Cours d'une devise, six décimales au plus. */
export const rateLine = (fx: string, rate: number, base: string) =>
  tr("documents:print.rate_value", { fx, rate: formatNumber(rate, { maximumFractionDigits: 6 }), base });
/** Franc CFA : décimales seulement si le montant enregistré en a (jamais arrondi à l'impression) ; autres devises : deux décimales. */
/** Devises sans subdivision en usage (ISO 4217, unité mineure 0, et franc CFA) : jamais de décimales imposées. */
const WHOLE_CURRENCIES = new Set(["XOF", "XAF", "GNF", "KMF", "JPY"]);
export function money(n: number, currency = "XOF"): string {
  const zero = WHOLE_CURRENCIES.has(currency.toUpperCase());
  return formatNumber(n, zero ? { maximumFractionDigits: 2 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export const withCode = (n: number, currency: string) => `${money(n, currency)} ${currency}`;

/** Récapitulatif TVA en XOF (monnaie de déclaration), par taux, le plus élevé d'abord. */
export function taxSummaryOf(lines: { net_amount: number; tax_amount: number; tax_rate?: number | null; tax_code?: string | null }[], base = "XOF") {
  const groups = new Map<string, { base: number; amount: number; order: number }>();
  for (const l of lines) {
    const key = l.tax_rate != null ? tr("documents:print.vat_rate", { rate: pct(Number(l.tax_rate)) }) : l.tax_code ? l.tax_code : tr("documents:print.no_vat");
    const g = groups.get(key) ?? { base: 0, amount: 0, order: l.tax_rate != null ? -Number(l.tax_rate) : 1 };
    g.base += Number(l.net_amount); g.amount += Number(l.tax_amount);
    groups.set(key, g);
  }
  return [...groups.entries()].sort((a, b) => a[1].order - b[1].order)
    .map(([label, g]) => ({ label, base: withCode(Math.round(g.base * 100) / 100, base), amount: withCode(Math.round(g.amount * 100) / 100, base) }));
}

/** `base` = devise de la société (tenants.currency) : montants légaux, TVA déclarée, contre-valeur. */
export function invoicePrintModel(inv: PrintableInvoice, lines: PrintableInvoiceLine[], base = "XOF"): InvoicePrintModel {
  const fx = inv.currency && inv.currency !== base ? inv.currency : null;
  const draft = inv.status === "draft";
  const rate = Number(inv.exchange_rate ?? 0);
  const outstanding = inv.total - inv.amount_paid;

  const header: [string, string][] = [
    [tr("documents:print.customer"), inv.customer?.name ?? "—"],
    [tr("documents:print.invoice_date"), inv.invoice_date],
    [tr("documents:print.customer_address"), inv.customer?.address || "—"],
    [tr("documents:print.due_date"), inv.due_date],
    [tr("documents:print.customer_tax_id"), inv.customer?.tax_id || "—"],
    ...(fx ? [[tr("documents:print.currency_rate"), rateLine(fx, rate, base)] as [string, string]] : []),
  ];

  const unit = fx ?? base;
  // La colonne Remise n'apparaît que si une ligne en porte une.
  const discount = lines.some((l) => Number(l.discount_pct) > 0);
  const columns: InvoicePrintModel["columns"] = [
    { label: tr("documents:print.designation") }, { label: tr("documents:print.qty"), align: "right" }, { label: tr("documents:print.unit_price", { unit }), align: "right" },
    ...(discount ? [{ label: tr("documents:print.discount"), align: "right" as const }] : []), { label: tr("documents:print.vat"), align: "right" }, { label: tr("documents:print.net_amount", { unit }), align: "right" },
  ];
  const rows = lines.map((l) => [
    l.description,
    qty(l.quantity),
    money(fx && l.fx_unit_price != null ? Number(l.fx_unit_price) : l.unit_price, unit),
    ...(discount ? [l.discount_pct ? pct(l.discount_pct) : ""] : []),
    l.tax_rate != null ? pct(Number(l.tax_rate)) : (l.tax_code ?? "—"),
    money(fx && l.fx_net_amount != null ? Number(l.fx_net_amount) : l.net_amount, unit),
  ]);

  const taxSummary = taxSummaryOf(lines, base);

  const footer: [string, string, boolean?][] = fx
    ? [
        [tr("documents:print.total_net_cur", { cur: fx }), withCode(Number(inv.fx_subtotal ?? 0), fx)],
        [tr("documents:print.vat_cur", { cur: fx }), withCode(Number(inv.fx_tax_amount ?? 0), fx)],
        [tr("documents:print.total_gross_cur", { cur: fx }), withCode(Number(inv.fx_total ?? 0), fx), true],
        [tr("documents:print.countervalue_net"), withCode(inv.subtotal, base)],
        [tr("documents:print.countervalue_vat"), withCode(inv.tax_amount, base)],
        [tr("documents:print.countervalue_gross"), withCode(inv.total, base)],
        ...(inv.amount_paid ? [[tr("documents:print.already_paid"), withCode(inv.amount_paid, base)] as [string, string]] : []),
        [tr("documents:print.outstanding_cur", { cur: fx }), withCode(rate ? Math.round((outstanding / rate) * 100) / 100 : 0, fx), true],
      ]
    : [
        [tr("documents:print.total_net"), withCode(inv.subtotal, base)],
        [tr("documents:print.vat"), withCode(inv.tax_amount, base)],
        [tr("documents:print.total_gross"), withCode(inv.total, base), true],
        ...(inv.amount_paid ? [[tr("documents:print.already_paid"), withCode(inv.amount_paid, base)] as [string, string], [tr("documents:print.outstanding"), withCode(outstanding, base), true] as [string, string, boolean]] : []),
      ];

  const terms = inv.customer?.payment_terms;
  return {
    title: tr("documents:print." + (draft ? "invoice_draft_title" : "invoice_title"), { number: inv.invoice_number }),
    header, columns, rows, footer, taxSummary, currency: unit, draft,
    notes: terms ? tr("documents:print.payment_terms", { days: terms }) : null,
  };
}
