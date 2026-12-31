// Pure CSV row normalization + validation for CRM contacts import.
// Extracted from CrmContactsImportDialog so it can be tested in isolation.

import type { CrmContact } from "@/hooks/use-crm-data";
import { tr } from "@/i18n";

export type ContactRow = Partial<CrmContact> & { full_name: string };
export type ParsedContactRow = {
  line: number;
  raw: Record<string, string>;
  row: ContactRow;
  errors: string[];
};

export const ALLOWED_CONTACT_STATUS = ["active", "inactive", "archived"] as const;
export const CONTACT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `resolveSource` rend le code d'une source écrite par son code ou son libellé, null si la société ne l'a pas. */
export function normalizeContactRow(raw: Record<string, string>, line: number, resolveSource: (text: string) => string | null): ParsedContactRow {
  const normalized = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key.replace(/^\uFEFF/, "").trim().toLowerCase(), value ?? ""]));
  const get = (...keys: string[]) => keys.map((key) => normalized[key]).find((value) => value?.trim())?.trim() ?? "";
  const full_name = get("full_name", "nom", "name");
  const email = get("email") || null;
  const phone = get("phone", "telephone") || null;
  const company = get("company", "societe", "société") || null;
  const position = get("position") || get("fonction") || null;
  const sourceText = get("source");
  const source = sourceText ? resolveSource(sourceText) : null;
  const requestedStatus = (get("status") || "active").toLowerCase();
  const validStatus = (ALLOWED_CONTACT_STATUS as readonly string[]).includes(requestedStatus);
  const status = validStatus ? requestedStatus : "active";

  const errors: string[] = [];
  if (!full_name) errors.push(tr("crm:import.error_name"));
  if (email && !CONTACT_EMAIL_RE.test(email)) errors.push(tr("crm:import.error_email"));
  if (full_name && full_name.length > 200) errors.push(tr("crm:import.error_name_length"));

  if (!validStatus) errors.push(tr("crm:import.error_status"));
  if (sourceText && !source) errors.push(tr("crm:import.error_source", { source: sourceText }));

  return {
    line,
    raw,
    errors,
    row: {
      full_name,
      email: email || null,
      phone: phone || null,
      company: company || null,
      position: position || null,
      source,
      status,
      tags: [],
    },
  };
}

export function markDuplicateContactEmails(rows: ParsedContactRow[]): ParsedContactRow[] {
  const counts = new Map<string, number>();
  rows.forEach(({ row }) => {
    const email = row.email?.trim().toLocaleLowerCase();
    if (email) counts.set(email, (counts.get(email) ?? 0) + 1);
  });
  return rows.map((parsed) => {
    const email = parsed.row.email?.trim().toLocaleLowerCase();
    return email && (counts.get(email) ?? 0) > 1
      ? { ...parsed, errors: [...parsed.errors, tr("crm:import.error_duplicate_email")] }
      : parsed;
  });
}

/** `existing` : e-mail en minuscules → nom du contact qui le porte déjà dans la société. */
export function markExistingContactEmails(rows: ParsedContactRow[], existing: ReadonlyMap<string, string>): ParsedContactRow[] {
  return rows.map((parsed) => {
    const name = existing.get(parsed.row.email?.trim().toLowerCase() ?? "");
    return name ? { ...parsed, errors: [...parsed.errors, tr("crm:import.error_existing_email", { name })] } : parsed;
  });
}

export const contactEmails = (contacts: { email: string | null; full_name: string }[]) =>
  new Map(contacts.filter((c) => c.email?.trim()).map((c) => [c.email!.trim().toLowerCase(), c.full_name]));

export function summarizeContactRows(rows: ParsedContactRow[]) {
  const valid = rows.filter((r) => r.errors.length === 0);
  const invalid = rows.filter((r) => r.errors.length > 0);
  return {
    total: rows.length,
    valid,
    invalid,
    validCount: valid.length,
    invalidCount: invalid.length,
    canImport: valid.length > 0,
  };
}
