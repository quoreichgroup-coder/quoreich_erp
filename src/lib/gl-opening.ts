import { parseAmount } from "@/lib/budget-import";
import type { TableFile } from "@/lib/table-file";
import { tr } from "@/i18n";

/**
 * V362 — reprise des soldes d'ouverture : lecture d'une balance (Excel ou CSV) sans profil à choisir.
 * Colonnes reconnues : compte, intitulé, débit et crédit, ou un solde signé (positif = débiteur).
 * Les montants partent tels quels : la base les lit et contrôle chaque ligne (une seule règle, côté serveur).
 */
export type OpeningRow = { code: string; label: string; debit: string; credit: string };
export type OpeningColumns = { code?: string; label?: string; debit?: string; credit?: string; balance?: string };

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

const CANDIDATES: Record<keyof OpeningColumns, string[]> = {
  code: ["compte", "code", "ncompte", "numerocompte", "numcompte", "account", "accountcode", "glaccount"],
  label: ["intitule", "libelle", "label", "designation", "name", "accountname", "intituleducompte"],
  debit: ["debit", "soldedebiteur", "soldedebit", "debitbalance"],
  credit: ["credit", "soldecrediteur", "soldecredit", "creditbalance"],
  balance: ["solde", "balance", "montant", "amount"],
};

export function detectOpeningColumns(headers: string[]): OpeningColumns {
  const out: OpeningColumns = {};
  for (const key of Object.keys(CANDIDATES) as (keyof OpeningColumns)[]) {
    out[key] = headers.find((h) => CANDIDATES[key].includes(norm(h)));
  }
  return out;
}

/** Erreur à montrer avant l'envoi quand le fichier n'a pas les colonnes nécessaires ; sinon null. */
export function missingOpeningColumns(c: OpeningColumns): string | null {
  if (!c.code) return tr("gl:messages.opening_no_account");
  if (!(c.debit && c.credit) && !c.balance) return tr("gl:messages.opening_no_amounts");
  return null;
}

export function openingRowsFromFile(file: TableFile): OpeningRow[] {
  const c = detectOpeningColumns(file.headers);
  const rows: OpeningRow[] = [];
  for (const r of file.records) {
    const code = String(r[c.code ?? ""] ?? "").trim();
    let debit = c.debit ? String(r[c.debit] ?? "").trim() : "";
    let credit = c.credit ? String(r[c.credit] ?? "").trim() : "";
    if (!(c.debit && c.credit) && c.balance) {
      const raw = String(r[c.balance] ?? "").trim();
      const n = parseAmount(raw);
      // Illisible : envoyé tel quel au débit, la base le signale sur sa ligne.
      if (n === null) { debit = raw; credit = ""; }
      else if (n >= 0) { debit = String(n); credit = ""; }
      else { debit = ""; credit = String(-n); }
    }
    // Lignes entièrement vides (modèle non rempli, totaux de bas de page sans compte) : ignorées.
    if (!code && !debit && !credit) continue;
    if (code && isBlankAmount(debit) && isBlankAmount(credit)) continue;
    rows.push({ code, label: c.label ? String(r[c.label] ?? "").trim() : "", debit, credit });
  }
  return rows;
}

function isBlankAmount(v: string): boolean {
  return v === "" || parseAmount(v) === 0;
}

/** Modèle prérempli : les comptes de bilan actifs et imputables de la société, montants à compléter. */
export function openingTemplateRows(accounts: { code: string; name: string; account_type: string; is_active?: boolean; is_header?: boolean }[]) {
  return accounts
    .filter((a) => a.is_active !== false && !a.is_header && !["revenue", "expense"].includes(a.account_type))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((a) => ({ compte: a.code, intitule: a.name, debit: "", credit: "" }));
}
