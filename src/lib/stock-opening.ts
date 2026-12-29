/*
 * Reprise du stock de départ (V571). Le fichier vient de l'ancien logiciel : une ligne par article et dépôt (et par lot ou emplacement).
 * Les colonnes sont reconnues quel que soit leur ordre et leur libellé usuel. Ce qui reste illisible part tel quel : la base refait
 * tous les contrôles et refuse le fichier entier en listant les lignes à corriger.
 */
import { parseAmount, parseDate } from "@/lib/bank-statement";
import { tr } from "@/i18n";

export const STOCK_OPENING_COLUMNS = {
  item: ["code article", "article", "référence article", "référence", "code", "item", "item code", "item number", "sku", "material"],
  warehouse: ["dépôt", "code dépôt", "magasin", "entrepôt", "emplacement de stockage", "warehouse", "warehouse code", "location", "site", "storage location"],
  quantity: ["quantité", "qté", "qte", "quantité en stock", "stock", "quantity", "qty", "quantity on hand", "on hand"],
  unit: ["unité", "unité de stock", "unit", "uom", "unit of measure"],
  unitCost: ["coût unitaire", "cout unitaire", "pmp", "cmup", "coût moyen", "prix unitaire", "unit cost", "average cost", "cost"],
  value: ["valeur", "valeur du stock", "valeur totale", "montant", "value", "total cost", "stock value", "amount"],
  bin: ["emplacement", "casier", "bin", "bin location"],
  batch: ["n° lot", "lot", "numéro de lot", "batch", "lot number", "batch number"],
  expiry: ["péremption", "date de péremption", "date péremption", "expiration", "dluo", "dlc", "expiry date", "expiration date"],
  serials: ["n° de série", "numéros de série", "n° série", "série", "serial number", "serial numbers", "serials"],
} as const;
export type StockOpeningKey = keyof typeof STOCK_OPENING_COLUMNS;
export type StockOpeningMapping = Partial<Record<StockOpeningKey, string>>;

/** Lignes par fichier : même limite que la base. */
export const STOCK_OPENING_MAX_ROWS = 2000;

export type StockOpeningRow = {
  line: number; item: string; quantity: string; warehouse?: string; unit?: string; unit_cost?: string; value?: string;
  bin?: string; batch?: string; expiry_date?: string; serials?: string;
};

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, "'").replace(/[\s_]+/g, " ").trim();

export function detectStockOpeningColumns(headers: string[]): StockOpeningMapping {
  const byNorm = new Map(headers.map((h) => [norm(h), h]));
  const used = new Set<string>();
  const out: StockOpeningMapping = {};
  for (const k of Object.keys(STOCK_OPENING_COLUMNS) as StockOpeningKey[]) {
    const hit = STOCK_OPENING_COLUMNS[k].map(norm).find((c) => byNorm.has(c) && !used.has(byNorm.get(c)!));
    if (hit) { out[k] = byNorm.get(hit); used.add(out[k]!); }
  }
  return out;
}

/** Clés de traduction des colonnes indispensables absentes du fichier. */
export function missingStockOpeningColumns(m: StockOpeningMapping): string[] {
  return [...(m.item ? [] : ["col_item"]), ...(m.quantity ? [] : ["col_quantity"]), ...(m.unitCost || m.value ? [] : ["col_cost_or_value"])];
}

const cell = (r: Record<string, string>, col?: string) => (col ? String(r[col] ?? "").trim() : "");
const AMBIGUOUS = /^[-(]?\d{1,3}[.,]\d{3}[)-]?$/;
const SLASH_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/;

/**
 * « 1.500 » peut dire mille cinq cents ou un et demi : signalé plutôt que deviné. Une cellule numérique d'Excel arrive toujours avec un
 * point décimal : elle n'est jamais ambiguë.
 */
const ambiguous = (raw: string, excel: boolean) => AMBIGUOUS.test(raw) && !(excel && raw.includes("."));

const numberText = (raw: string, excel: boolean, decimals: number) => {
  if (!raw || ambiguous(raw, excel)) return raw;
  const n = parseAmount(raw);
  // toFixed et non String : « 1e-7 » ou 0.30000000000000004 seraient refusés par la base.
  return Number.isFinite(n) ? n.toFixed(decimals).replace(/\.?0+$/, "") : raw;
};

const monthFirst = (records: Record<string, string>[], m: StockOpeningMapping) => {
  const parts = records.map((r) => SLASH_DATE.exec(cell(r, m.expiry))).filter((x): x is RegExpExecArray => x !== null);
  return { month: parts.some((x) => Number(x[2]) > 12), day: parts.some((x) => Number(x[1]) > 12) };
};

/** Problèmes à corriger dans le fichier avant tout envoi. */
export function stockOpeningFileIssues(records: Record<string, string>[], m: StockOpeningMapping, excel: boolean): string[] {
  const out: string[] = [];
  const count = stockOpeningRows(records, m, excel).length;
  if (count === 0) out.push(tr("inventory:opening.issue_empty"));
  if (count > STOCK_OPENING_MAX_ROWS) out.push(tr("inventory:opening.issue_rows", { count, max: STOCK_OPENING_MAX_ROWS }));
  const order = monthFirst(records, m);
  if (order.month && order.day) out.push(tr("inventory:opening.issue_dates"));
  records.forEach((r, i) => {
    for (const col of [m.quantity, m.unitCost, m.value]) {
      const raw = cell(r, col);
      if (ambiguous(raw, excel)) out.push(tr("inventory:opening.issue_ambiguous", { line: i + 2, value: raw }));
    }
  });
  return out;
}

/** Lignes à envoyer ; `line` = numéro de ligne dans le fichier (l'en-tête est la ligne 1). Lignes vides ignorées. */
export function stockOpeningRows(records: Record<string, string>[], m: StockOpeningMapping, excel: boolean): StockOpeningRow[] {
  const american = monthFirst(records, m).month;
  const out: StockOpeningRow[] = [];
  records.forEach((r, i) => {
    const item = cell(r, m.item);
    const quantity = cell(r, m.quantity);
    if (!item && !quantity) return;
    const row: StockOpeningRow = { line: i + 2, item, quantity: numberText(quantity, excel, 6) };
    const put = (k: Exclude<keyof StockOpeningRow, "line">, v: string) => { if (v) row[k] = v; };
    put("warehouse", cell(r, m.warehouse));
    put("unit", cell(r, m.unit));
    put("unit_cost", numberText(cell(r, m.unitCost), excel, 6));
    put("value", numberText(cell(r, m.value), excel, 2));
    put("bin", cell(r, m.bin));
    put("batch", cell(r, m.batch));
    put("serials", cell(r, m.serials));
    const raw = cell(r, m.expiry);
    const x = american ? SLASH_DATE.exec(raw) : null;
    put("expiry_date", raw && (parseDate(x ? `${x[2]}/${x[1]}/${x[3]}` : raw) ?? raw));
    out.push(row);
  });
  return out;
}

/** Colonnes du modèle, dans l'ordre : ces en-têtes sont tous reconnus, dans les deux langues. */
export const STOCK_OPENING_TEMPLATE: { key: StockOpeningKey; label: string; width: number }[] = [
  { key: "item", label: "h_item", width: 18 }, { key: "warehouse", label: "h_warehouse", width: 14 }, { key: "quantity", label: "h_quantity", width: 12 },
  { key: "unit", label: "h_unit", width: 10 }, { key: "unitCost", label: "h_unit_cost", width: 14 }, { key: "value", label: "h_value", width: 14 },
  { key: "bin", label: "h_bin", width: 14 }, { key: "batch", label: "h_batch", width: 14 }, { key: "expiry", label: "h_expiry", width: 16 },
  { key: "serials", label: "h_serials", width: 28 },
];
export const stockOpeningHeaders = () => STOCK_OPENING_TEMPLATE.map((c) => ({ ...c, header: tr(`inventory:opening.${c.label}`) }));

/** Lendemain des soldes du grand livre : premier jour de l'exercice repris, quand le stock commence avec lui. */
export function dayAfter(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
