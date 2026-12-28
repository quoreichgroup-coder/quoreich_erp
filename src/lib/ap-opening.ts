/*
 * Reprise des dettes fournisseurs (V330, BL-PRC-11) et des créances clients (V543). Le fichier vient de l'ancien logiciel (Sage, SAP, Excel) :
 * une ligne par facture non réglée à la date de reprise. Les colonnes sont reconnues quel que soit leur ordre et
 * leur libellé usuel. Dates : jj/mm/aaaa, ou mm/jj/aaaa quand le fichier le montre (un premier nombre jamais au-dessus
 * de 12 et un second au-dessus de 12) ; aaaa-mm-jj et numéro de série Excel. Un montant à un seul séparateur suivi de
 * trois chiffres (« 150,000 », « 1.500 ») est ambigu et signalé avant l'envoi plutôt que deviné. Ce qui reste
 * illisible est envoyé tel quel : la base refait toutes les vérifications et refuse le fichier entier en listant les
 * lignes à corriger.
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
/** Livre repris : seule la colonne du tiers change de nom, la clé interne reste « supplier ». */
export type OpeningKind = "ap" | "ar";
const CUSTOMER_COLUMNS = ["client", "nom du client", "raison sociale", "tiers", "customer", "customer name"];
export type APOpeningMapping = Partial<Record<APOpeningKey, string>>;

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();

export function detectAPOpeningColumns(headers: string[], kind: OpeningKind = "ap"): APOpeningMapping {
  const byNorm = new Map(headers.map((h) => [norm(h), h]));
  const used = new Set<string>();
  const out: APOpeningMapping = {};
  for (const k of Object.keys(AP_OPENING_COLUMNS) as APOpeningKey[]) {
    const names: readonly string[] = kind === "ar" && k === "supplier" ? CUSTOMER_COLUMNS : AP_OPENING_COLUMNS[k];
    const hit = names.map(norm).find((c) => byNorm.has(c) && !used.has(byNorm.get(c)!));
    if (hit) { out[k] = byNorm.get(hit); used.add(out[k]!); }
  }
  return out;
}

/** Colonnes indispensables absentes du fichier (libellés montrés à l'utilisateur). */
export function missingAPOpeningColumns(m: APOpeningMapping, kind: OpeningKind = "ap"): string[] {
  const out: string[] = [];
  if (!m.supplier && !m.taxId) out.push(`${kind === "ar" ? "Client" : "Fournisseur"} (ou IFU / NIF)`);
  if (!m.number) out.push("N° facture");
  if (!m.invoiceDate) out.push("Date facture");
  if (!m.amount) out.push("Reste dû");
  return out;
}

export type APOpeningRow = {
  line: number;
  /** Nom ou raison sociale ; la base s'en sert quand l'IFU manque ou ne correspond à aucune fiche. */
  supplier: string;
  supplier_tax_id?: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  amount: number | string;
  original_total?: number | string;
};

const cell = (r: Record<string, string>, col?: string) => (col ? String(r[col] ?? "").trim() : "");
const SLASH_DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})$/;
// Un seul séparateur et exactement trois chiffres derrière : millier (anglais / français) ou décimale ? Non deviné.
const AMBIGUOUS_AMOUNT = /^[-(]?\d{1,3}[.,]\d{3}[)-]?$/;

export type APOpeningDateOrder = "dmy" | "mdy" | "conflict";

/** Ordre jour / mois du fichier, déduit des dates sans ambiguïté ; jj/mm par défaut. */
export function apOpeningDateOrder(records: Record<string, string>[], m: APOpeningMapping): APOpeningDateOrder {
  let dayFirst = false;
  let monthFirst = false;
  for (const r of records) {
    for (const col of [m.invoiceDate, m.dueDate]) {
      const x = SLASH_DATE.exec(cell(r, col));
      if (!x) continue;
      if (Number(x[1]) > 12) dayFirst = true;
      if (Number(x[3]) > 12) monthFirst = true;
    }
  }
  return dayFirst && monthFirst ? "conflict" : monthFirst ? "mdy" : "dmy";
}

const dateOrRaw = (raw: string, order: APOpeningDateOrder) => {
  if (!raw) return "";
  const x = order === "mdy" ? SLASH_DATE.exec(raw) : null;
  return parseDate(x ? `${x[3]}/${x[1]}/${x[4]}` : raw) ?? raw;
};
const amountOrRaw = (raw: string) => {
  if (!raw) return "";
  if (AMBIGUOUS_AMOUNT.test(raw)) return raw;
  const n = parseAmount(raw);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : raw;
};

/** Problèmes du fichier à corriger avant l'envoi (ordre des dates incohérent, montants ambigus). */
/** Lignes par fichier : au-delà, la reprise dépasse le délai d'une requête Supabase (2 000 lignes : 3,7 s mesurées). */
export const AP_OPENING_MAX_ROWS = 2000;

export function apOpeningFileIssues(records: Record<string, string>[], m: APOpeningMapping): string[] {
  const out: string[] = [];
  const count = apOpeningRows(records, m).length;
  if (count > AP_OPENING_MAX_ROWS) {
    out.push(`Le fichier compte ${count} factures : au plus ${AP_OPENING_MAX_ROWS} par fichier. Découpez-le en plusieurs fichiers ; chacun est repris en entier ou pas du tout, et une facture déjà reprise est ignorée.`);
  }
  if (apOpeningDateOrder(records, m) === "conflict") {
    out.push("Dates à la fois en jj/mm/aaaa et en mm/jj/aaaa : écrivez toutes les dates dans le même ordre (de préférence aaaa-mm-jj).");
  }
  records.forEach((r, i) => {
    for (const col of [m.amount, m.originalTotal]) {
      const raw = cell(r, col);
      if (raw && AMBIGUOUS_AMOUNT.test(raw)) {
        out.push(`Ligne ${i + 2} : montant « ${raw} » ambigu (séparateur de milliers ou de décimales ?). Écrivez-le sans séparateur de milliers, par exemple 150000 ou 150000,50.`);
      }
    }
  });
  return out;
}

/** Lignes à envoyer ; `line` = numéro de ligne dans le fichier (l'en-tête est la ligne 1). Lignes vides ignorées. */
export function apOpeningRows(records: Record<string, string>[], m: APOpeningMapping): APOpeningRow[] {
  const out: APOpeningRow[] = [];
  const order = apOpeningDateOrder(records, m);
  records.forEach((r, i) => {
    // L'IFU / NIF désigne une seule fiche ; le nom sert quand il manque ou ne correspond à aucune fiche.
    const name = cell(r, m.supplier);
    const taxId = cell(r, m.taxId);
    const number = cell(r, m.number);
    const amount = cell(r, m.amount);
    if (!name && !taxId && !number && !amount) return;
    const row: APOpeningRow = {
      line: i + 2,
      supplier: name || taxId,
      invoice_number: number,
      invoice_date: dateOrRaw(cell(r, m.invoiceDate), order),
      due_date: dateOrRaw(cell(r, m.dueDate), order),
      amount: amountOrRaw(amount),
    };
    if (name && taxId) row.supplier_tax_id = taxId;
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
  return { count: rows.length, total: Math.round(total * 100) / 100, suppliers: new Set(rows.map((r) => (r.supplier_tax_id || r.supplier).toLowerCase())).size };
}

/** Modèle à remplir : mêmes en-têtes que ceux reconnus en premier. */
export const AP_OPENING_TEMPLATE_HEADERS = ["Fournisseur", "IFU / NIF", "N° facture", "Date facture", "Échéance", "Reste dû", "Montant d'origine"] as const;
export const openingTemplateHeaders = (kind: OpeningKind): string[] =>
  AP_OPENING_TEMPLATE_HEADERS.map((h) => (kind === "ar" && h === "Fournisseur" ? "Client" : h));

/** Lignes attendues par import_ar_opening_balances (V543) : le tiers s'y nomme « customer ». */
export const arOpeningPayload = (rows: APOpeningRow[]) => rows.map(({ supplier, supplier_tax_id, ...r }) => ({
  ...r, customer: supplier, ...(supplier_tax_id ? { customer_tax_id: supplier_tax_id } : {}),
}));

/** Écart entre la balance âgée et le compte fournisseurs à une date (positif = la balance âgée dépasse le 401). */
export function openingGap(aging: number, ledger: number) {
  const gap = Math.round((aging - ledger) * 100) / 100;
  return { gap, balanced: Math.abs(gap) < 0.005 };
}

/**
 * V393 (« as SAP ») : une fois les soldes du grand livre repris, la reprise des dettes porte leur date ou le lendemain
 * (premier jour de l'exercice, admis par la concordance V369). Même règle que le déclencheur, pour prévenir avant l'envoi.
 */
export function openingDateAllowed(cutoff: string, glBalanceDate: string | null): boolean {
  if (!glBalanceDate) return true;
  const next = new Date(`${glBalanceDate}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return cutoff === glBalanceDate || cutoff === next.toISOString().slice(0, 10);
}
