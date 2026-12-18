/**
 * Impression d'une pièce (devis, commande, livraison, facture, avoir, relevé, écriture…) au format
 * document A4 portrait, commun à tout l'ERP :
 *
 *   ┌ identité légale du vendeur (raison sociale, adresse, RCCM, IFU, régime, service des impôts) ┐
 *   │                                               TITRE DE LA PIÈCE · n° · date d'édition       │
 *   ├ cadre d'en-tête : tiers, dates, références, conditions                                      ┤
 *   ├ lignes (montants alignés à droite)                                                          ┤
 *   ├ pied : totaux à droite, montant arrêté en lettres, coordonnées bancaires                     ┤
 *   └ bas de page : mentions, page i / n                                                          ┘
 *
 * Références : Burkina Faso, CGI art. 562 et 564 (identité du vendeur et du client professionnel
 * sur la facture) ; pratique OHADA du « montant arrêté en lettres ». L'édition officielle (modèles
 * versionnés, archivage, facture électronique certifiée) relève du Lot 6 ; une mention vide est
 * imprimée « à renseigner » pour qu'elle se voie.
 */
import { toast } from "sonner";
import { pdfSafe } from "@/lib/pdf-export";
import { buildXlsxSheet, downloadXlsx, type XlsxCell } from "@/lib/xlsx";
import { renderDocumentPDF } from "@/lib/document-pdf-render";

export interface CompanyIdentity {
  name: string;
  legal_name?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  rccm?: string | null;
  tax_id?: string | null;
  tax_regime?: string | null;
  tax_office?: string | null;
  bank_details?: string | null;
  /** Logo PNG ou JPEG en URL « data: » (V331), imprimé en tête de la première page. */
  logo?: string | null;
}

export interface DocumentPdf {
  title: string;
  fileName: string;
  company?: CompanyIdentity | null;
  /** Les pièces internes peuvent omettre le bloc d'identification fiscale de l'émetteur. */
  issuerTaxDetails?: boolean;
  /** Ligne sous le titre (période, filtres, statut). */
  subtitle?: string;
  header: [string, string][];
  columns: { label: string; align?: "left" | "right" }[];
  rows: string[][];
  footer: [string, string, boolean?][];
  /** Devise du document (code ISO 4217) : sert au montant en lettres. */
  currency?: string | null;
  /** Montant arrêté en lettres ; par défaut seulement pour une pièce commerciale (total TTC ou net à payer). */
  amountInWords?: boolean;
  /** Mentions, conditions, observations. */
  notes?: string | null;
  /** Cadres de signature (« Établi par », « Approuvé par »…). */
  signatures?: string[];
  orientation?: "portrait" | "landscape";
  /** Coordonnées bancaires de règlement (par défaut avec le montant en lettres) ; false pour un avoir. */
  bankDetails?: boolean;
  /** Pièce non émise : filigrane « Brouillon — sans valeur » sur chaque page. */
  draft?: boolean;
  /** Récapitulatif des taxes par taux, imprimé à gauche des totaux (CGI : taux et montant de la TVA). */
  taxSummary?: { label: string; base: string; amount: string }[];
}

/** Libellé de la devise pour le montant en lettres. */
export function currencyWords(code?: string | null): string {
  const c = (code || "XOF").toUpperCase();
  const known: Record<string, string> = { XOF: "francs CFA", XAF: "francs CFA", EUR: "euros", USD: "dollars des États-Unis",
    GNF: "francs guinéens", GHS: "cedis", NGN: "nairas", MAD: "dirhams", CDF: "francs congolais", GBP: "livres sterling" };
  return known[c] ?? c;
}


/* ── Montant en lettres (francs CFA, entiers) ── */
const UNITES = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze",
  "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
const DIZAINES = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];

function moinsDeCent(n: number): string {
  if (n < 20) return UNITES[n];
  const d = Math.floor(n / 10), u = n % 10;
  if (d === 7 || d === 9) {
    const reste = 10 + u;
    return DIZAINES[d] + (d === 7 && u === 1 ? "-et-" : "-") + UNITES[reste];
  }
  if (u === 0) return DIZAINES[d] + (d === 8 ? "s" : "");
  if (u === 1 && d !== 8) return `${DIZAINES[d]}-et-un`;
  return `${DIZAINES[d]}-${UNITES[u]}`;
}

function moinsDeMille(n: number): string {
  const c = Math.floor(n / 100), r = n % 100;
  const cents = c === 0 ? "" : c === 1 ? "cent" : `${UNITES[c]} cent${r === 0 ? "s" : ""}`;
  if (r === 0) return cents || "zéro";
  return (cents ? `${cents} ` : "") + moinsDeCent(r);
}

/** 1 250 300 → « un million deux cent cinquante mille trois cents » (règles de 1990 non appliquées). */
export function montantEnLettres(montant: number): string {
  let n = Math.round(Math.abs(montant));
  if (n === 0) return "zéro";
  const parts: string[] = [];
  const echelles: [number, string, string][] = [[1e9, "milliard", "milliards"], [1e6, "million", "millions"]];
  for (const [v, sing, plur] of echelles) {
    const q = Math.floor(n / v);
    if (q > 0) { parts.push(`${q === 1 ? "un" : moinsDeMille(q)} ${q === 1 ? sing : plur}`); n %= v; }
  }
  const milliers = Math.floor(n / 1000);
  if (milliers > 0) {
    // « mille » est invariable ; « deux cents mille » → « deux cent mille ».
    parts.push(milliers === 1 ? "mille" : `${moinsDeMille(milliers).replace(/cents$/, "cent").replace(/vingts$/, "vingt")} mille`);
    n %= 1000;
  }
  if (n > 0) parts.push(moinsDeMille(n));
  return parts.join(" ");
}

/** Devises sans subdivision en usage : le montant est arrêté à l'unité. */
const SANS_CENTIMES = new Set(["XOF", "XAF", "GNF", "KMF", "JPY"]);
const NOMS: Record<string, [string, string]> = {
  XOF: ["franc CFA", "francs CFA"], XAF: ["franc CFA", "francs CFA"], EUR: ["euro", "euros"],
  USD: ["dollar des États-Unis", "dollars des États-Unis"], GBP: ["livre sterling", "livres sterling"],
  GNF: ["franc guinéen", "francs guinéens"], GHS: ["cedi", "cedis"], NGN: ["naira", "nairas"], MAD: ["dirham", "dirhams"],
  CDF: ["franc congolais", "francs congolais"],
};
const SUBDIVISIONS: Record<string, [string, string]> = { USD: ["cent", "cents"], GBP: ["penny", "pence"] };

/**
 * « Arrêté à la somme de … » dans la devise du document : unités puis, hors franc CFA, la subdivision
 * (1 456,49 USD → « … dollars des États-Unis et quarante-neuf cents »). Un compte rond de millions
 * prend « de » (« deux millions de francs CFA »).
 */
export function arreteEnLettres(montant: number, devise?: string | null): string {
  const code = (devise || "XOF").toUpperCase();
  const centimes = SANS_CENTIMES.has(code) ? 0 : Math.round(Math.abs(montant) * 100) % 100;
  const entier = SANS_CENTIMES.has(code) ? Math.round(Math.abs(montant)) : Math.floor(Math.round(Math.abs(montant) * 100) / 100);
  const [sing, plur] = NOMS[code] ?? [code, code];
  const de = entier >= 1e6 && entier % 1e6 === 0 ? "de " : "";
  let phrase = `${montantEnLettres(entier)} ${de}${entier > 1 ? plur : sing}`;
  if (centimes) {
    const [cs, cp] = SUBDIVISIONS[code] ?? ["centime", "centimes"];
    phrase += ` et ${montantEnLettres(centimes)} ${centimes > 1 ? cp : cs}`;
  }
  return phrase;
}

const nombre = (s: string) => Number(s.replace(/[^\d,-]/g, "").replace(",", "."));

async function buildDocumentPDF(raw: DocumentPdf) {
  const d = safeDocument(raw);
  const total = [...d.footer].reverse().find(([label, , strong]) => strong && /TTC|net \u00e0 payer/i.test(label));
  const words = d.amountInWords ?? !!total;
  const amountLine = total ?? [...d.footer].reverse().find(([, , strong]) => strong);
  const phrase = words && amountLine && Number.isFinite(nombre(amountLine[1])) && nombre(amountLine[1]) !== 0
    ? `Arr\u00eat\u00e9 le pr\u00e9sent document \u00e0 la somme de ${arreteEnLettres(nombre(amountLine[1]), d.currency)}.` : null;
  return renderDocumentPDF(d, phrase, words && d.bankDetails !== false);
}

/** The preview and its download share the same generated PDF bytes. */
export async function createDocumentPDFBlob(raw: DocumentPdf): Promise<Blob> {
  const doc = await buildDocumentPDF(raw);
  return doc.output("blob");
}

/** Compatible download action for existing callers. */
export async function printDocumentPDF(raw: DocumentPdf): Promise<boolean> {
  try {
    const doc = await buildDocumentPDF(raw);
    doc.save(raw.fileName.endsWith(".pdf") ? raw.fileName : `${raw.fileName}.pdf`);
    return true;
  } catch (error) {
    toast.error("Impossible de g\u00e9n\u00e9rer le PDF", { description: error instanceof Error ? error.message : "Erreur inattendue - r\u00e9essayez." });
    return false;
  }
}

/** Date ISO (AAAA-MM-JJ) imprimée au format français (JJ/MM/AAAA) ; tout autre texte inchangé. */
export function dateFr(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v;
}

/** Pièce dont tous les textes sont imprimables par la police du PDF. */
const ou = (v: string | null | undefined) => (v && v.trim() ? v.trim() : "à renseigner");

function safeDocument(d: DocumentPdf): DocumentPdf {
  return {
    ...d,
    title: pdfSafe(d.title), subtitle: d.subtitle ? pdfSafe(d.subtitle) : d.subtitle, notes: d.notes ? pdfSafe(d.notes) : d.notes,
    header: d.header.map(([l, v]) => [pdfSafe(l), dateFr(pdfSafe(v ?? ""))]),
    columns: d.columns.map((col) => ({ ...col, label: pdfSafe(col.label) })),
    rows: d.rows.map((r) => r.map((v) => dateFr(pdfSafe(v ?? "")))),
    footer: d.footer.map(([l, v, st]) => [pdfSafe(l), pdfSafe(v ?? ""), st]),
    signatures: d.signatures?.map(pdfSafe),
    taxSummary: d.taxSummary?.map((t) => ({ label: pdfSafe(t.label), base: pdfSafe(t.base), amount: pdfSafe(t.amount) })),
  };
}

/** Même document en Excel : identité, titre, en-tête, lignes (nombres conservés en nombres), totaux, signatures. */
export function documentXlsxBytes(d: DocumentPdf): Uint8Array {
  const c = d.company;
  const n = Math.max(d.columns.length, 4);
  const pad = (cells: XlsxCell[]) => [...cells, ...Array(Math.max(0, n - cells.length)).fill({ v: "" })];
  const num = (v: string, align?: string): XlsxCell => {
    const x = nombre(v);
    return align === "right" && v.trim() !== "" && Number.isFinite(x) ? { v: x } : { v };
  };
  const grid: XlsxCell[][] = [];
  grid.push(pad([{ v: c?.legal_name || c?.name || "Société", style: 3 }]));
  for (const line of [c?.address, [c?.phone, c?.email].filter(Boolean).join(" · "),
    d.issuerTaxDetails === false ? null : `RCCM : ${ou(c?.rccm)} · IFU / NIF : ${ou(c?.tax_id)}`]) if (line) grid.push(pad([{ v: line }]));
  grid.push(pad([]));
  grid.push(pad([{ v: d.draft ? `${d.title.toUpperCase()} — BROUILLON, SANS VALEUR` : d.title.toUpperCase(), style: 5 }]));
  if (d.subtitle) grid.push(pad([{ v: d.subtitle }]));
  grid.push(pad([{ v: `Édité le ${new Date().toLocaleDateString("fr-FR")}` }]));
  grid.push(pad([]));
  for (const [label, value] of d.header) grid.push(pad([{ v: label, style: 3 }, { v: value || "—" }]));
  grid.push(pad([]));
  const headRow = grid.length;
  grid.push(pad(d.columns.map((col) => ({ v: col.label, style: 1 as const }))));
  for (const r of d.rows) grid.push(pad(r.map((v, i) => num(v, d.columns[i]?.align))));
  grid.push(pad([]));
  for (const [label, value, strong] of d.footer) {
    const x = nombre(value);
    grid.push(pad([...Array(n - 2).fill({ v: "" }), { v: label, style: strong ? 3 : 0 }, Number.isFinite(x) ? { v: x, style: strong ? 4 : 2 } : { v: value }]));
  }
  if (d.taxSummary?.length) {
    grid.push(pad([]));
    grid.push(pad([{ v: "Taux de TVA", style: 1 }, { v: "Base HT", style: 1 }, { v: "Montant TVA", style: 1 }]));
    for (const t of d.taxSummary) grid.push(pad([{ v: t.label }, num(t.base, "right"), num(t.amount, "right")]));
  }
  if (d.notes) { grid.push(pad([])); grid.push(pad([{ v: d.notes }])); }
  if (d.signatures?.length) { grid.push(pad([])); grid.push(pad(d.signatures.map((s) => ({ v: `${s} : ________________`, style: 3 as const })))); }
  const widths = Array.from({ length: n }, (_, i) => Math.min(50, Math.max(12, (d.columns[i]?.label.length ?? 10) + 4,
    ...d.rows.slice(0, 300).map((r) => String(r[i] ?? "").length + 2), i === 0 ? 28 : 0)));
  void headRow;
  return buildXlsxSheet(grid, widths, d.title.slice(0, 31));
}

export function exportDocumentXLSX(d: DocumentPdf) {
  downloadXlsx(documentXlsxBytes(d), d.fileName.replace(/\.pdf$/, ""));
}
