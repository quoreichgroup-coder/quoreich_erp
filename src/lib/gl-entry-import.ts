import type { TableFile } from "@/lib/table-file";
import { parseDate } from "@/lib/bank-statement";

/**
 * V420 (WP32) — import d'écritures courantes : lecture d'un fichier (Excel ou CSV) sans profil à choisir.
 * Colonnes reconnues : pièce, date, compte, libellé, débit, crédit. Les valeurs partent telles quelles :
 * la base contrôle chaque ligne puis chaque pièce (une seule règle, côté serveur).
 */
export type EntryImportRow = { piece: string; date: string; code: string; label: string; debit: string; credit: string };
export type EntryImportColumns = Partial<Record<keyof EntryImportRow, string>>;

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

const CANDIDATES: Record<keyof EntryImportRow, string[]> = {
  piece: ["piece", "npiece", "numeropiece", "numpiece", "ecriture", "necriture", "document", "documentnumber", "entry", "entrynumber", "reference", "ref"],
  date: ["date", "dateecriture", "datepiece", "datecomptable", "postingdate", "entrydate"],
  code: ["compte", "code", "ncompte", "numerocompte", "numcompte", "account", "accountcode", "glaccount"],
  label: ["libelle", "intitule", "label", "description", "designation", "text"],
  debit: ["debit", "montantdebit", "debitamount"],
  credit: ["credit", "montantcredit", "creditamount"],
};

export function detectEntryImportColumns(headers: string[]): EntryImportColumns {
  const out: EntryImportColumns = {};
  for (const key of Object.keys(CANDIDATES) as (keyof EntryImportRow)[]) {
    out[key] = headers.find((h) => CANDIDATES[key].includes(norm(h)));
  }
  return out;
}

/** Erreur à montrer avant l'envoi quand le fichier n'a pas les colonnes nécessaires ; sinon null. */
export function missingEntryImportColumns(c: EntryImportColumns): string | null {
  const missing = (["piece", "date", "code", "debit", "credit"] as const).filter((k) => !c[k]);
  if (missing.length === 0) return null;
  const names: Record<string, string> = { piece: "Pièce", date: "Date", code: "Compte", debit: "Débit", credit: "Crédit" };
  return `Colonne(s) introuvable(s) : ${missing.map((k) => `« ${names[k]} »`).join(", ")}`;
}

export function entryImportRowsFromFile(file: TableFile): EntryImportRow[] {
  const c = detectEntryImportColumns(file.headers);
  const cell = (r: Record<string, unknown>, k: keyof EntryImportRow) => (c[k] ? String(r[c[k] as string] ?? "").trim() : "");
  const rows: EntryImportRow[] = [];
  for (const r of file.records) {
    const row: EntryImportRow = {
      // Date : JJ/MM/AAAA, AAAA-MM-JJ ou numéro de série Excel (cellule de type date) → AAAA-MM-JJ ;
      // illisible, elle part telle quelle et la base la signale sur sa ligne.
      piece: cell(r, "piece"), date: parseDate(cell(r, "date")) ?? cell(r, "date"), code: cell(r, "code"),
      label: cell(r, "label"), debit: cell(r, "debit"), credit: cell(r, "credit"),
    };
    // Lignes entièrement vides (modèle non rempli, totaux sans pièce ni compte) : ignorées.
    if (!row.piece && !row.code && !row.date) continue;
    rows.push(row);
  }
  return rows;
}

/** Modèle : les colonnes attendues et deux lignes d'exemple équilibrées, à remplacer. */
export function entryImportTemplateRows() {
  return [
    { piece: "OD-0001", date: "31/01/2026", compte: "601", libelle: "Exemple : achat", debit: "1000", credit: "" },
    { piece: "OD-0001", date: "31/01/2026", compte: "521", libelle: "Exemple : achat", debit: "", credit: "1000" },
  ];
}
