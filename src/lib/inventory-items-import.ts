import Papa from "papaparse";
import { readXlsx } from "@/lib/xlsx";
import { normalizeImportDecimal, type ImportNumberFormat } from "../../supabase/functions/_shared/import-numbers";

export const INVENTORY_IMPORT_LABELS = {
  name: "Nom de l’article",
  code: "Code article",
  external_id: "Référence externe",
  item_type: "Type d’article",
  procurement_mode: "Mode d’approvisionnement",
  unit_code: "Code unité",
  unit_id: "Identifiant unité",
  unit: "Libellé unité",
  category_code: "Code catégorie",
  category_id: "Identifiant catégorie",
  category: "Libellé catégorie",
  unit_cost: "Coût de référence",
  selling_price: "Prix de vente",
  sales_price_currency: "Devise du prix de vente",
  reorder_level: "Seuil de réapprovisionnement",
  status: "Statut",
} as const;

export type InventoryImportField = keyof typeof INVENTORY_IMPORT_LABELS;
export type InventoryImportMapping = Record<string, InventoryImportField>;
export type InventoryImportMode = "create" | "update";
export type InventoryImportError = { row: number; field: string; message: string };
export type InventoryImportPreviewRow = {
  row: number;
  item_id: string | null;
  name: string;
  code: string | null;
  external_id: string | null;
  unit: string | null;
  category: string | null;
  item_type: string;
  selling_price: string | null;
  sales_price_currency: string | null;
};
export type InventoryImportPreview = {
  batch_id: string;
  mode: InventoryImportMode;
  total: number;
  valid: number;
  errors: InventoryImportError[];
  rows: InventoryImportPreviewRow[];
};
export type InventoryImportResult = {
  batch_id: string;
  inserted: number;
  updated: number;
  replayed: boolean;
  errors: InventoryImportError[];
};

type SourceRecord = { line: number; values: Record<string, string>; numericHeaders?: string[] };
type InventoryImportFile = { name: string; headers: string[]; records: SourceRecord[] };
type MappedRow = { line: number; data: Partial<Record<InventoryImportField, string>> };
export type InventoryImportBatch = { id: string; rows: MappedRow[] };

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 5000;
const MAX_COLUMNS = 100;
const exactIdentifiers = new Set<InventoryImportField>(["code", "external_id", "unit", "unit_code", "category", "category_code"]);
const numericFields = new Set<InventoryImportField>(["unit_cost", "selling_price", "reorder_level"]);
const headerKey = (header: string) =>
  header.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

const forbiddenHeaders = new Set([
  "quantity_on_hand", "qty_on_hand", "quantity", "quantite", "stock", "qty", "stock_initial", "initial_stock",
  "opening_stock", "opening_quantity", "quantite_initiale", "quantite_en_stock", "stock_physique",
  "average_cost", "moving_average_cost", "cmp", "cout_moyen_pondere", "valeur_stock_initial", "opening_unit_cost",
]);
const historicalHeaders: Record<string, InventoryImportField> = {
  nom: "name", designation: "name", code: "code", unite: "unit", unit_of_measure: "unit",
  categorie: "category", devise: "sales_price_currency", devise_du_prix: "sales_price_currency",
};

export function inventoryImportFieldLabel(field: string): string {
  if (Object.prototype.hasOwnProperty.call(INVENTORY_IMPORT_LABELS, field)) return INVENTORY_IMPORT_LABELS[field as InventoryImportField];
  if (field === "unit_of_measure") return INVENTORY_IMPORT_LABELS.unit;
  if (forbiddenHeaders.has(headerKey(field))) return "Stock ou coût moyen";
  return field === "row" ? "Ligne" : "Colonne non admise";
}

export function suggestInventoryImportMapping(headers: string[]): InventoryImportMapping {
  const mapped = new Set<InventoryImportField>();
  const candidates = new Map<string, InventoryImportField>(Object.entries(historicalHeaders));
  for (const [field, label] of Object.entries(INVENTORY_IMPORT_LABELS)) {
    candidates.set(field, field as InventoryImportField);
    candidates.set(headerKey(label), field as InventoryImportField);
  }
  return Object.fromEntries(headers.flatMap((header) => {
    const field = candidates.get(headerKey(header));
    if (!field || mapped.has(field)) return [];
    mapped.add(field);
    return [[header, field]];
  }));
}

export async function readInventoryImportFile(file: File): Promise<InventoryImportFile> {
  if (file.size > MAX_FILE_BYTES) throw new Error("Le fichier dépasse 8 Mo.");
  let headers: string[];
  let records: SourceRecord[];
  if (/\.xlsx$/i.test(file.name)) {
    const sheet = await readXlsx(await file.arrayBuffer(), {
      maxEntries: 150,
      maxUncompressedBytes: 16 * 1024 * 1024,
      maxRows: MAX_ROWS,
      maxColumns: MAX_COLUMNS,
    });
    headers = sheet.headers;
    records = sheet.records.map((values, i) => ({ ...sheet.sources![i], values }));
  } else if (/\.csv$/i.test(file.name)) {
    const text = (await file.text()).replace(/^\uFEFF/, "");
    // Guess from nonempty records, then retain the original record numbers.
    const guessed = Papa.parse<string[]>(text, { preview: 8, skipEmptyLines: "greedy", delimitersToGuess: [";", ",", "\t"] });
    const csv = Papa.parse<string[]>(text, { preview: MAX_ROWS + 2, delimiter: guessed.meta.delimiter });
    if (csv.errors.some((error) => error.code !== "UndetectableDelimiter")) {
      throw new Error("Le CSV est mal formé. Vérifiez ses séparateurs et guillemets.");
    }
    const [head = [], ...lines] = csv.data;
    const keys = head.map(h => h.trim());
    headers = keys.filter(Boolean);
    records = lines.flatMap((line, i) => {
      if (line.every(cell => !cell.trim())) return [];
      if (line.length !== keys.length || line.some((cell, col) => !keys[col] && cell.trim())) {
        throw new Error("Enregistrement CSV " + (i + 2) + " : vérifiez le nombre de colonnes et leurs en-têtes.");
      }
      return [{ line: i + 2, values: Object.fromEntries(keys.flatMap((key, col) => key ? [[key, line[col]]] : [])) }];
    });
    if (csv.meta.truncated || records.length > MAX_ROWS) throw new Error("Le fichier dépasse 5 000 lignes de données.");
  } else {
    throw new Error("Choisissez un fichier CSV ou un classeur Excel .xlsx.");
  }
  if (!headers.length || !records.length) throw new Error("Le fichier doit contenir des en-têtes et au moins une ligne de données.");
  if (headers.length > MAX_COLUMNS || new Set(headers).size !== headers.length) {
    throw new Error("Les en-têtes doivent être distincts et le fichier peut contenir au plus 100 colonnes.");
  }
  const forbidden = headers.find(header => forbiddenHeaders.has(headerKey(header)));
  if (forbidden) throw new Error("Colonne « " + forbidden + " » : utilisez le parcours d’ouverture des stocks pour les quantités et leur valorisation.");
  return { name: file.name, headers, records };
}

/** A numeric XLSX cell has a canonical XML value regardless of the file's text locale. */
function excelDecimal(cell: string): string {
  const parts = /^([+-]?)([0-9]+)(?:\.([0-9]+))?(?:e([+-]?[0-9]+))?$/i.exec(cell);
  if (!parts) throw new Error("Valeur numérique Excel invalide");
  const [, sign, whole, fraction = "", exponent = "0"] = parts;
  const shift = Number(exponent); // Only the exponent, never the amount.
  if (Math.abs(shift) > 308) throw new Error("Valeur numérique Excel hors limites");
  const digits = whole + fraction;
  const point = whole.length + shift;
  const decimal = point <= 0 ? "0." + "0".repeat(-point) + digits
    : point >= digits.length ? digits.padEnd(point,"0")
    : digits.slice(0,point) + "." + digits.slice(point);
  return normalizeImportDecimal(sign + decimal, undefined)!;
}

export function mapInventoryImportRows(
  file: InventoryImportFile, mapping: InventoryImportMapping, numberFormat: ImportNumberFormat,
): MappedRow[] {
  return file.records.map(({ line, values, numericHeaders }) => {
    const data: MappedRow["data"] = {};
    for (const [header,field] of Object.entries(mapping)) {
      const cell = values[header];
      if (!cell?.trim()) continue;
      const value = exactIdentifiers.has(field) ? cell : cell.trim();
      if (value.length > 4096) throw new Error("Ligne " + line + " · " + inventoryImportFieldLabel(field) + " : valeur trop longue.");
      if (numericFields.has(field) && numericHeaders?.includes(header)) {
        try {
          const decimal = excelDecimal(value);
          data[field] = numberFormat === "fr" ? decimal.replace(".", ",") : decimal;
        } catch (error) {
          throw new Error("Ligne " + line + " · " + inventoryImportFieldLabel(field) + " : " + (error as Error).message);
        }
      } else {
        // The RPC checks the user's declared format for CSV and Excel text cells.
        data[field] = value;
      }
    }
    return { line, data };
  });
}

export function buildInventoryImportBatches(rows: MappedRow[], mode: InventoryImportMode): InventoryImportBatch[] {
  const order = mode === "create" ? [...rows.filter(row => row.data.code), ...rows.filter(row => !row.data.code)] : rows;
  const encoder = new TextEncoder();
  const batches: InventoryImportBatch[] = [];
  let pending: MappedRow[] = [];
  let size = 0;
  for (const row of order) {
    const bytes = encoder.encode(JSON.stringify(row.data)).length + 50;
    if (pending.length >= 500 || size + bytes > 1_500_000) {
      batches.push({ id: crypto.randomUUID(), rows: pending });
      pending = [];
      size = 0;
    }
    pending.push(row);
    size += bytes;
  }
  if (pending.length) batches.push({ id: crypto.randomUUID(), rows: pending });
  return batches;
}

export function findDuplicateImportIdentifiers(rows: MappedRow[]): InventoryImportError[] {
  const errors: InventoryImportError[] = [];
  for (const field of ["code", "external_id"] as const) {
    const seen = new Map<string, number>();
    for (const row of rows) {
      const identifier = row.data[field];
      if (!identifier) continue;
      const previous = seen.get(identifier);
      if (previous !== undefined) {
        errors.push({ row: row.line, field, message: "Cette référence figure déjà à la ligne " + previous + "." });
      } else {
        seen.set(identifier,row.line);
      }
    }
  }
  return errors;
}
