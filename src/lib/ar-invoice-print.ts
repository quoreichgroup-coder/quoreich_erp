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

export const qty = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
export const pct = (n: number) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;
/** Franc CFA : décimales seulement si le montant enregistré en a (jamais arrondi à l'impression) ; autres devises : deux décimales. */
/** Devises sans subdivision en usage (ISO 4217, unité mineure 0, et franc CFA) : jamais de décimales imposées. */
const WHOLE_CURRENCIES = new Set(["XOF", "XAF", "GNF", "KMF", "JPY"]);
export function money(n: number, currency = "XOF"): string {
  const zero = WHOLE_CURRENCIES.has(currency.toUpperCase());
  return n.toLocaleString("fr-FR", zero ? { maximumFractionDigits: 2 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export const withCode = (n: number, currency: string) => `${money(n, currency)} ${currency}`;

/** Récapitulatif TVA en XOF (monnaie de déclaration), par taux, le plus élevé d'abord. */
export function taxSummaryOf(lines: { net_amount: number; tax_amount: number; tax_rate?: number | null; tax_code?: string | null }[], base = "XOF") {
  const groups = new Map<string, { base: number; amount: number; order: number }>();
  for (const l of lines) {
    const key = l.tax_rate != null ? `TVA ${pct(Number(l.tax_rate))}` : l.tax_code ? l.tax_code : "Sans TVA";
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
    ["Client", inv.customer?.name ?? "—"],
    ["Date de facture", inv.invoice_date],
    ["Adresse du client", inv.customer?.address || "—"],
    ["Échéance", inv.due_date],
    ["IFU / NIF du client", inv.customer?.tax_id || "—"],
    ...(fx ? [["Devise et cours", `${fx} · 1 ${fx} = ${rate.toLocaleString("fr-FR", { maximumFractionDigits: 6 })} ${base}`] as [string, string]] : []),
  ];

  const unit = fx ?? base;
  // La colonne Remise n'apparaît que si une ligne en porte une.
  const discount = lines.some((l) => Number(l.discount_pct) > 0);
  const columns: InvoicePrintModel["columns"] = [
    { label: "Désignation" }, { label: "Qté", align: "right" }, { label: `P.U. HT (${unit})`, align: "right" },
    ...(discount ? [{ label: "Remise", align: "right" as const }] : []), { label: "TVA", align: "right" }, { label: `Montant HT (${unit})`, align: "right" },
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
        [`Total HT (${fx})`, withCode(Number(inv.fx_subtotal ?? 0), fx)],
        [`TVA (${fx})`, withCode(Number(inv.fx_tax_amount ?? 0), fx)],
        [`Total TTC (${fx})`, withCode(Number(inv.fx_total ?? 0), fx), true],
        ["Contre-valeur HT", withCode(inv.subtotal, base)],
        ["Contre-valeur TVA", withCode(inv.tax_amount, base)],
        ["Contre-valeur TTC", withCode(inv.total, base)],
        ...(inv.amount_paid ? [["Déjà réglé", withCode(inv.amount_paid, base)] as [string, string]] : []),
        [`Reste à payer (${fx})`, withCode(rate ? Math.round((outstanding / rate) * 100) / 100 : 0, fx), true],
      ]
    : [
        ["Total HT", withCode(inv.subtotal, base)],
        ["TVA", withCode(inv.tax_amount, base)],
        ["Total TTC", withCode(inv.total, base), true],
        ...(inv.amount_paid ? [["Déjà réglé", withCode(inv.amount_paid, base)] as [string, string], ["Reste à payer", withCode(outstanding, base), true] as [string, string, boolean]] : []),
      ];

  const terms = inv.customer?.payment_terms;
  return {
    title: draft ? `Facture (brouillon) ${inv.invoice_number}` : `Facture ${inv.invoice_number}`,
    header, columns, rows, footer, taxSummary, currency: unit, draft,
    notes: terms ? `Conditions de paiement : ${terms} jours à compter de la date de facture.` : null,
  };
}
