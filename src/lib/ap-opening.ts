/*
 * Reprise des dettes fournisseurs (V330, BL-PRC-11). Le fichier vient de l'ancien logiciel (Sage, SAP, Excel) :
 * une ligne par facture non réglée à la date de reprise. Les colonnes sont reconnues quel que soit leur ordre et
 * leur libellé usuel ; montants et dates à la française ou à l'anglaise. Ce qui reste illisible est envoyé tel
 * quel : la base refait toutes les vérifications et refuse le fichier entier en listant les lignes à corriger.
 */
import { parseAmount, parseDate } from "@/lib/bank-statement";

export const AP_OPENING_COLUMNS = {
  supplier: ["fournisseur", "nom du fournisseur", "raison sociale", "tiers", "supplier", "vendor", "vendor name", "supplier name"],
  taxId: ["ifu", "nif", "ifu / nif", "n° ifu", "numero ifu", "tax id", "vat number"],
  number: ["n° facture", "no facture", "numero de facture", "numéro de facture", "facture", "référence", "reference", "document number", "invoice number", "n° pièce", "piece"],
  invoiceDate: ["date facture", "date de facture", "date de la facture", "date pièce", "date", "document date", "invoice date"],
  dueDate: ["échéance", "echeance", "date d'échéance", "date echeance", "due date", "net due date"],
  amount: ["reste dû", "reste du", "solde", "restant dû", "montant restant", "reste à payer", "balance", "open amount", "outstanding", "amount in lc"],
  originalTotal: ["montant d'origine", "montant ttc", "montant facture", "total", "original amount", "invoice amount"],
} as const;
export type APOpeningKey = keyof typeof AP_OPENING_COLUMNS;
export type APOpeningMapping = Partial<Record<APOpeningKey, string>>;

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();

export function detectAPOpeningColumns(headers: string[]): APOpeningMapping {
  const byNorm = new Map(headers.map((h) => [norm(h), h]));
  const used = new Set<string>();
  const out: APOpeningMapping = {};
  for (const k of Object.keys(AP_OPENING_COLUMNS) as APOpeningKey[]) {
    const hit = AP_OPENING_COLUMNS[k].map(norm).find((c) => byNorm.has(c) && !used.has(byNorm.get(c)!));
    if (hit) { out[k] = byNorm.get(hit); used.add(out[k]!); }
  }
  return out;
}

/** Colonnes indispensables absentes du fichier (libellés montrés à l'utilisateur). */
export function missingAPOpeningColumns(m: APOpeningMapping): string[] {
  const out: string[] = [];
  if (!m.supplier && !m.taxId) out.push("Fournisseur (ou IFU / NIF)");
  if (!m.number) out.push("N° facture");
  if (!m.invoiceDate) out.push("Date facture");
  if (!m.amount) out.push("Reste dû");
  return out;
}

export type APOpeningRow = {
  line: number;
  supplier: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  amount: number | string;
  original_total?: number | string;
};

const cell = (r: Record<string, string>, col?: string) => (col ? String(r[col] ?? "").trim() : "");
const dateOrRaw = (raw: string) => (raw ? parseDate(raw) ?? raw : "");
const amountOrRaw = (raw: string) => {
  if (!raw) return "";
  const n = parseAmount(raw);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : raw;
};

/** Lignes à envoyer ; `line` = numéro de ligne dans le fichier (l'en-tête est la ligne 1). Lignes vides ignorées. */
export function apOpeningRows(records: Record<string, string>[], m: APOpeningMapping): APOpeningRow[] {
  const out: APOpeningRow[] = [];
  records.forEach((r, i) => {
    // L'IFU / NIF désigne une seule fiche ; le nom sert quand il manque.
    const supplier = cell(r, m.taxId) || cell(r, m.supplier);
    const number = cell(r, m.number);
    const amount = cell(r, m.amount);
    if (!supplier && !number && !amount) return;
    const invoiceDate = cell(r, m.invoiceDate);
    const row: APOpeningRow = {
      line: i + 2,
      supplier,
      invoice_number: number,
      invoice_date: dateOrRaw(invoiceDate),
      due_date: dateOrRaw(cell(r, m.dueDate)),
      amount: amountOrRaw(amount),
    };
    const original = cell(r, m.originalTotal);
    if (original) row.original_total = amountOrRaw(original);
    out.push(row);
  });
  return out;
}

/** Total des montants lisibles et nombre de lignes, pour l'aperçu avant reprise. */
export function apOpeningSummary(rows: APOpeningRow[]) {
  let total = 0;
  for (const r of rows) if (typeof r.amount === "number") total += r.amount;
  return { count: rows.length, total: Math.round(total * 100) / 100, suppliers: new Set(rows.map((r) => r.supplier.toLowerCase())).size };
}

/** Modèle à remplir : mêmes en-têtes que ceux reconnus en premier. */
export const AP_OPENING_TEMPLATE_HEADERS = ["Fournisseur", "IFU / NIF", "N° facture", "Date facture", "Échéance", "Reste dû", "Montant d'origine"] as const;

/** Écart entre la balance âgée et le compte fournisseurs à une date (positif = la balance âgée dépasse le 401). */
export function openingGap(aging: number, ledger: number) {
  const gap = Math.round((aging - ledger) * 100) / 100;
  return { gap, balanced: Math.abs(gap) < 0.005 };
}
