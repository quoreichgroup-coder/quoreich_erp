// Pure helpers extracted from index.ts so they can be unit-tested.
// Kept side-effect free (no Deno.serve, no env reads) on purpose.

import { type ImportNumberFormat, normalizeImportDecimal } from "../_shared/import-numbers.ts";
import { blank, completeAmounts, importDate, type Party, resolveParty, unsupportedColumns } from "./rows.ts";

export type EntityType =
  | "customers"
  | "suppliers"
  | "gl_accounts"
  | "ar_invoices"
  | "ap_invoices";

export const requiredFields: Record<EntityType, string[]> = {
  customers: ["name"],
  suppliers: ["name"],
  gl_accounts: ["code", "name", "account_type"],
  ar_invoices: ["invoice_number", "customer_id", "due_date", "total"],
  ap_invoices: ["invoice_number", "supplier_id", "due_date", "total"],
};

// SECURITY: explicit allowlist of columns importable per entity.
// Any other non-empty field makes the row refused (never silently ignored), so a
// caller cannot override sensitive fields (status, approval_status, amount_paid,
// credit_limit, …) by submitting extra CSV columns.
export const allowedFields: Record<EntityType, string[]> = {
  customers: ["name", "email", "phone", "address", "tax_id", "currency", "payment_terms"],
  suppliers: ["name", "email", "phone", "address", "tax_id", "currency", "payment_terms"],
  gl_accounts: ["code", "name", "account_type", "is_active"],
  ar_invoices: [
    "invoice_number", "customer_id", "invoice_date", "due_date",
    "subtotal", "tax_amount", "total", "currency",
  ],
  ap_invoices: [
    "invoice_number", "supplier_id", "invoice_date", "due_date",
    "subtotal", "tax_amount", "total", "currency",
  ],
};

const numericFields: Partial<Record<EntityType, string[]>> = {
  ar_invoices: ["total", "subtotal", "tax_amount"],
  ap_invoices: ["total", "subtotal", "tax_amount"],
  customers: ["payment_terms"],
  suppliers: ["payment_terms"],
};

function roundPaymentTerms(value: string): number {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  let days = BigInt(whole);
  const first = fraction[0] ?? "0";
  const beyondHalf = first > "5" || (first === "5" && /[1-9]/.test(fraction.slice(1)));
  // Preserve Math.round's tie toward positive infinity using the exact digits.
  if (beyondHalf || (!negative && first === "5")) days += 1n;
  if (negative) days = -days;
  if (days < -2_147_483_648n || days > 2_147_483_647n) {
    throw new Error("Nombre de jours hors limites");
  }
  return Number(days);
}

function invoiceAmountFits(decimal: string): boolean {
  const [integer, fraction = ""] = decimal.replace(/^-/, "").split(".");
  // numeric(18,2) overflows at 10^16 after rounding ties away from zero.
  return integer.length <= 16 && !(integer === "9999999999999999" && fraction.slice(0, 3) >= "995");
}

class ImportRowError extends Error {}

export function normalizeRow(entity: EntityType, raw: Record<string, unknown>, format?: ImportNumberFormat) {
  const allowed = new Set(allowedFields[entity]);
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (allowed.has(k)) r[k] = v;
  }

  const invoice = entity === "ar_invoices" || entity === "ap_invoices";
  const { missing } = validateRow(entity, raw);
  const errors = unsupportedColumns(entity, raw, allowed);
  if (missing.length) errors.push("Champ(s) requis manquant(s) : " + missing.join(", "));
  for (const field of numericFields[entity] ?? []) {
    if (missing.includes(field)) continue;
    try {
      const decimal = normalizeImportDecimal(r[field], format, { optional: field !== "total" });
      if (invoice && decimal !== null && !invoiceAmountFits(decimal)) {
        throw new Error("Montant hors capacité de la colonne");
      }
      if (field === "payment_terms") r[field] = decimal === null ? 30 : roundPaymentTerms(decimal);
      else if (decimal === null) delete r[field];
      else r[field] = decimal;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      errors.push(field + " — " + error.message);
    }
  }
  if (invoice) {
    for (const field of ["invoice_date", "due_date"]) {
      if (missing.includes(field)) continue;
      if (field === "invoice_date" && blank(r[field])) {
        delete r[field];
        continue;
      }
      try {
        r[field] = importDate(r[field], format);
      } catch (error) {
        errors.push(field + " — " + (error as Error).message);
      }
    }
    if (!errors.length) {
      const inconsistent = completeAmounts(r);
      if (inconsistent) errors.push(inconsistent);
    }
  }
  if (errors.length) throw new ImportRowError(errors.join(" ; "));

  if (blank(r.currency)) delete r.currency;
  else if (invoice) {
    // Montants du fichier exprimés dans cette devise : la base les convertit au cours du jour de la facture.
    r.fx_subtotal = r.subtotal;
    if (r.tax_amount !== undefined) r.fx_tax_amount = r.tax_amount;
  }
  return r;
}

/** Colonne du tiers d'une facture ; null pour les autres entités. */
export const partyField = (entity: EntityType) =>
  entity === "ar_invoices" ? "customer_id" : entity === "ap_invoices" ? "supplier_id" : null;

export function prepareImportRows(entity: EntityType, rows: unknown[], format?: ImportNumberFormat, parties: Party[] = []) {
  const errors: { row: number; message: string }[] = [];
  const validRows: Record<string, unknown>[] = [];
  rows.forEach((raw, idx) => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push({ row: idx + 1, message: "Ligne invalide" });
      return;
    }
    try {
      const row = normalizeRow(entity, raw as Record<string, unknown>, format);
      const field = partyField(entity);
      if (field) {
        const found = resolveParty(row[field], parties);
        if ("error" in found) throw new ImportRowError(field + " — " + found.error);
        row[field] = found.id;
      }
      validRows.push(row);
    } catch (error) {
      if (!(error instanceof ImportRowError)) throw error;
      errors.push({ row: idx + 1, message: error.message });
    }
  });
  return { errors, validRows };
}

export function validateRow(
  entity: EntityType,
  row: Record<string, unknown>,
): { ok: boolean; missing: string[] } {
  const missing = requiredFields[entity].filter((f) => {
    const v = row[f];
    return v === undefined || v === null || v === "";
  });
  return { ok: missing.length === 0, missing };
}
