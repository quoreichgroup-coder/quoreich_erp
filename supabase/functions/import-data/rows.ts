// Contrôles d'une ligne importée, mêmes règles et mêmes messages que DataImportController (API Java).
import type { ImportNumberFormat } from "../_shared/import-numbers.ts";

export const blank = (value: unknown) => value == null || (typeof value === "string" && value.trim() === "");

/** Une colonne que l'import ne reprend pas est refusée, jamais ignorée en silence. */
export function unsupportedColumns(entity: string, raw: Record<string, unknown>, allowed: Set<string>): string[] {
  const errors: string[] = [];
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (allowed.has(key) || blank(value)) continue;
    if (entity.endsWith("_invoices") && key === "amount_paid") {
      if (!/^[+-]?0+(?:[.,]0+)?$/.test(String(value).trim())) {
        errors.push("amount_paid — Une facture déjà réglée en partie ne s'importe pas ici : utilisez la reprise des soldes d'ouverture ("
          + (entity === "ar_invoices" ? "Comptes clients" : "Comptes fournisseurs") + ", Transactions)");
      }
    } else unknown.push(key);
  }
  if (unknown.length) errors.push("Colonne(s) non prise(s) en charge par cet import : " + unknown.join(", "));
  return errors;
}

/** Date du fichier en AAAA-MM-JJ : jj/mm/aaaa seulement si le format déclaré est français, sinon le jour et le mois sont ambigus. */
export function importDate(value: unknown, format?: ImportNumberFormat): string {
  const text = String(value).trim();
  const iso = /^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ].*)?$/.exec(text);
  const french = format === "fr" ? /^([0-9]{1,2})[/.-]([0-9]{1,2})[/.-]([0-9]{4}|[0-9]{2})$/.exec(text) : null;
  if (iso || french) {
    const [year, month, day] = iso
      ? [iso[1], iso[2], iso[3]].map(Number)
      : [french![3].length === 2 ? "20" + french![3] : french![3], french![2], french![1]].map(Number);
    const date = new Date(Date.UTC(2000, 0, 1));
    date.setUTCFullYear(year, month - 1, day);
    if (year < 1 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error("Date inexistante : " + text);
    return date.toISOString().slice(0, 10);
  }
  if (/^[2-7][0-9]{4}(?:[.,][0-9]+)?$/.test(text)) {
    return new Date(Date.UTC(1899, 11, 30) + Number(text.slice(0, 5)) * 86_400_000).toISOString().slice(0, 10);
  }
  throw new Error("Date illisible (" + text + ") : écrivez " + (format === "fr" ? "JJ/MM/AAAA ou " : "") + "AAAA-MM-JJ");
}

/** Centimes exacts, arrondis à l'écart de zéro comme numeric(18,2). */
function cents(decimal: string): bigint {
  const [whole, fraction = ""] = decimal.replace(/^-/, "").split(".");
  const value = BigInt(whole + fraction.padEnd(2, "0").slice(0, 2)) + ((fraction[2] ?? "0") >= "5" ? 1n : 0n);
  return decimal.startsWith("-") ? -value : value;
}

function fromCents(value: bigint): string {
  const digits = String(value < 0n ? -value : value).padStart(3, "0");
  return (value < 0n ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
}

/** Hors taxe et TVA se complètent à partir du total ; rend le motif quand les montants ne concordent pas. */
export function completeAmounts(row: Record<string, unknown>): string | null {
  const total = row.total as string;
  const net = row.subtotal as string | undefined;
  const tax = row.tax_amount as string | undefined;
  if (net === undefined && tax === undefined) {
    row.subtotal = total;
    return null;
  }
  const due = cents(total);
  if (net !== undefined && tax !== undefined) {
    return cents(net) + cents(tax) === due ? null
      : `Montants incohérents : subtotal ${net} + tax_amount ${tax} ≠ total ${total}`;
  }
  const given = cents((net ?? tax)!);
  const other = due - given;
  if (given * due < 0n || other * due < 0n || (due === 0n && other !== 0n)) {
    return `Montants incohérents : ${net === undefined ? "tax_amount" : "subtotal"} ${fromCents(given)} pour un total de ${total}`;
  }
  row[net === undefined ? "subtotal" : "tax_amount"] = fromCents(other);
  return null;
}

export type Party = { id: string; name: string | null; tax_id: string | null };

const identifier = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isIdentifier = (value: unknown) => typeof value === "string" && identifier.test(value.trim());

/** Client ou fournisseur désigné par son identifiant, son nom exact ou son numéro fiscal. */
export function resolveParty(value: unknown, parties: Party[]): { id: string } | { error: string } {
  const text = String(value).trim();
  if (isIdentifier(text)) return { id: text.toLowerCase() };
  const wanted = text.toLowerCase();
  const found = parties.filter((p) => [p.name, p.tax_id].some((v) => v != null && v.trim().toLowerCase() === wanted));
  if (found.length === 1) return { id: found[0].id };
  return { error: (found.length
    ? "Plusieurs tiers portent ce nom ou ce numéro fiscal, utilisez l'identifiant : "
    : "Aucun tiers ne porte ce nom, ce numéro fiscal ou cet identifiant : ") + text };
}
