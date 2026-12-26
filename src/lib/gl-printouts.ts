import { dateFr } from "@/lib/document-pdf";
import { printSignatures, type GlDocumentSettings } from "@/lib/gl-books";
import { entryAmount, entryLabel, selectionCounted, type GlEntry } from "@/lib/gl-entries";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

/** Brouillard : les écritures données, une ligne par compte. Un regroupement et ses origines ne comptent qu'une fois. */
export function entriesPrintout(entries: readonly GlEntry[], { title, fileName, currency, settings, first }: {
  title: string; fileName: string; currency: string; settings?: GlDocumentSettings; first?: [string, string];
}) {
  const docs = selectionCounted(entries);
  const debit = docs.reduce((t, e) => t + entryAmount(e, "debit"), 0);
  const credit = docs.reduce((t, e) => t + entryAmount(e, "credit"), 0);
  const dates = docs.map((e) => e.entry_date).sort();
  return {
    title, fileName, amountInWords: false, currency, orientation: "landscape" as const,
    subtitle: tr("gl:transactions.length_piece_s_montants_en_currency", { length: docs.length, currency }),
    draft: docs.some((e) => e.status === "draft"),
    header: [...(first ? [first] : []), [tr("gl:transactions.pieces"), String(docs.length)], [tr("gl:transactions.du"), dates[0] ? dateFr(dates[0]) : "—"],
      [tr("gl:transactions.au"), dates.length ? dateFr(dates.at(-1)!) : "—"], [tr("gl:transactions.journaux"), [...new Set(docs.map((e) => e.journal_code ?? "—"))].join(", ")]] as [string, string][],
    columns: [{ label: tr("gl:transactions.piece") }, { label: tr("gl:transactions.date") }, { label: tr("gl:transactions.journal") }, { label: tr("gl:transactions.compte") }, { label: tr("gl:transactions.intitule") }, { label: tr("gl:transactions.libelle") },
      { label: tr("gl:transactions.debit"), align: "right" as const }, { label: tr("gl:transactions.credit"), align: "right" as const }],
    rows: [...docs].sort((a, b) => (a.piece_number ?? "").localeCompare(b.piece_number ?? "")).flatMap((e) => e.lines.map((l) => [
      entryLabel(e), dateFr(e.entry_date), e.journal_code ?? "", l.account?.code ?? "", l.account?.name ?? "", l.description ?? e.description ?? "",
      Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])),
    footer: [[tr("gl:transactions.total_debit"), fmt(debit)], [tr("gl:transactions.total_credit"), fmt(credit)], [tr("gl:transactions.ecart"), fmt(debit - credit), true]] as [string, string, boolean?][],
    signatures: printSignatures(settings, "entry"),
  };
}
