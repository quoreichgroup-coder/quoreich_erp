import { CSV_SEPARATOR, csvValue } from "@/lib/csv-export";

export type ImportEntity =
  | "customers"
  | "suppliers"
  | "gl_accounts"
  | "items"
  | "ar_invoices"
  | "ap_invoices";

export interface EntityTemplate {
  key: ImportEntity;
  label: string;
  description: string;
  required: string[];
  optional: string[];
  sample: Record<string, string>;
}

export const IMPORT_TEMPLATES: Record<ImportEntity, EntityTemplate> = {
  customers: {
    key: "customers",
    label: "Clients",
    description: "Importer la liste de vos clients",
    required: ["name"],
    optional: ["email", "phone", "address", "tax_id", "payment_terms", "currency"],
    sample: {
      name: "ACME SARL",
      email: "contact@acme.com",
      phone: "+225 01 02 03 04 05",
      address: "Abidjan, Côte d'Ivoire",
      tax_id: "CI-12345",
      payment_terms: "30",
    },
  },
  suppliers: {
    key: "suppliers",
    label: "Fournisseurs",
    description: "Importer la liste de vos fournisseurs",
    required: ["name"],
    optional: ["email", "phone", "address", "tax_id", "payment_terms", "currency"],
    sample: {
      name: "Office Supplies Co.",
      email: "sales@office.com",
      phone: "+225 05 06 07 08 09",
      address: "Plateau, Abidjan",
      tax_id: "CI-98765",
      payment_terms: "45",
    },
  },
  gl_accounts: {
    key: "gl_accounts",
    label: "Plan comptable",
    description: "Importer votre plan de comptes (chart of accounts)",
    required: ["code", "name", "account_type"],
    optional: ["is_active"],
    sample: {
      code: "6010",
      name: "Achats de marchandises",
      account_type: "expense",
      is_active: "true",
    },
  },
  items: {
    key: "items",
    label: "Catalogue d’articles",
    description: "Créer ou modifier les articles du catalogue Stocks",
    required: ["name"],
    optional: ["code", "external_id", "item_type", "unit_code", "category_code", "procurement_mode", "unit_cost", "selling_price", "sales_price_currency", "reorder_level", "status"],
    sample: {
      name: "Carton A4",
      external_id: "ERP-ART-001",
      item_type: "stock",
      unit_code: "UNIT",
      procurement_mode: "purchased",
      selling_price: "15000",
      sales_price_currency: "XOF",
      reorder_level: "20",
    },
  },
  ar_invoices: {
    key: "ar_invoices",
    label: "Factures clients (AR)",
    description: "Importer les factures clients en cours",
    required: ["invoice_number", "customer_id", "due_date", "total"],
    optional: ["invoice_date", "subtotal", "tax_amount", "currency"],
    sample: {
      invoice_number: "INV-2026-001",
      customer_id: "ACME SARL",
      invoice_date: "2026-01-15",
      due_date: "2026-02-15",
      subtotal: "100000",
      tax_amount: "18000",
      total: "118000",
    },
  },
  ap_invoices: {
    key: "ap_invoices",
    label: "Factures fournisseurs (AP)",
    description: "Importer les factures fournisseurs en cours",
    required: ["invoice_number", "supplier_id", "due_date", "total"],
    optional: ["invoice_date", "subtotal", "tax_amount", "currency"],
    sample: {
      invoice_number: "AP-2026-001",
      supplier_id: "Office Supplies Co.",
      invoice_date: "2026-01-10",
      due_date: "2026-02-10",
      subtotal: "50000",
      tax_amount: "9000",
      total: "59000",
    },
  },
};

// Colonnes que l'import ne reprend pas : les laisser passer ferait croire qu'elles ont été enregistrées.
const REFUSED_COLUMNS = ["amount_paid", "status", "approval_status", "payment_status", "credit_limit", "parent_code"];

/**
 * Colonnes remplies du fichier qui ne correspondent à aucun champ choisi : « refused » bloque l'import,
 * « unread » est annoncé à l'écran. Un montant réglé à zéro n'apporte rien et ne bloque pas.
 */
export function unmappedColumns(headers: string[], rows: Record<string, string>[], mapping: Record<string, string>) {
  const mapped = new Set(Object.values(mapping));
  const refused: string[] = [];
  const unread: string[] = [];
  for (const header of headers) {
    if (!header.trim() || mapped.has(header)) continue;
    const name = header.trim().toLowerCase();
    const filled = rows.some((r) => {
      const value = (r[header] ?? "").trim();
      return value !== "" && !(name === "amount_paid" && /^[+-]?0+(?:[.,]0+)?$/.test(value));
    });
    if (filled) (REFUSED_COLUMNS.includes(name) ? refused : unread).push(header);
  }
  return { refused, unread };
}

/** Modèle au format qu'Excel en français ouvre en colonnes ; l'import détecte le séparateur. */
export function buildCsvTemplate(entity: ImportEntity): string {
  const t = IMPORT_TEMPLATES[entity];
  const headers = [...t.required, ...t.optional];
  const sampleRow = headers.map((h) => csvValue(t.sample[h])).join(CSV_SEPARATOR);
  return headers.join(CSV_SEPARATOR) + "\r\n" + sampleRow + "\r\n";
}
