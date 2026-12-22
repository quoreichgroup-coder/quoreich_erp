import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { exportToCSV } from "@/lib/csv-export";
import { exportToXLSX } from "@/lib/xlsx";
import { exportToPDF } from "@/lib/pdf-export";

/*
 * Export d'un tableau en Excel (.xlsx : une valeur par cellule, en-tête figé et filtrable) ou en CSV
 * (séparateur « ; », lisible en colonnes par Excel en français) ou en PDF A4 paysage (liste imprimable).
 * Mêmes lignes, mêmes colonnes et en-têtes dans les trois formats.
 */
const localToday = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
};

type Column<T> = { key: keyof T; header: string; width?: number };

export function ExportButtons<T extends Record<string, unknown>>({ label, rows, columns, filename, sheetName, disabled, pdfTitle, pdfSubtitle, pdf = true }: {
  label: string; rows: T[]; columns: Column<T>[]; filename: string; sheetName?: string; disabled?: boolean;
  /** Titre de la liste imprimée (par défaut le libellé). */
  pdfTitle?: string; pdfSubtitle?: string;
  /** Faux quand l'écran a déjà son propre PDF (masquage, aperçu). */
  pdf?: boolean;
}) {
  const off = disabled || rows.length === 0;
  // « en CSV » et non « (CSV) » : axe (WCAG 2.5.3, nom visible dans le nom accessible) ignore un mot entre parenthèses.
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap gap-1" role="group" aria-label={label}>
      <Button size="sm" variant="outline" className="h-8 max-w-full text-xs gap-1.5" disabled={off}
        onClick={() => exportToXLSX(rows, columns, filename, sheetName ?? label)}><FileSpreadsheet className="w-3.5 h-3.5" /> {tr("common:export_as.xlsx", { label })}</Button>
      <Button size="sm" variant="outline" className="h-8 text-xs" disabled={off} aria-label={tr("common:export_as.csv", { label })}
        onClick={() => exportToCSV(rows, columns, filename)}>CSV</Button>
      {pdf && (
      <Button size="sm" variant="outline" className="h-8 text-xs gap-1" disabled={off} aria-label={tr("common:export_as.pdf", { label })}
        onClick={() => void exportToPDF({ filename, title: pdfTitle ?? label, subtitle: pdfSubtitle ?? tr("common:export_as.subtitle", { n: rows.length, date: formatDate(localToday()) }),
          columns: columns.map((c) => ({ key: c.key as string, header: c.header,
            format: (r: T) => { const v = r[c.key]; return typeof v === "number" ? formatNumber(v) : v == null ? "" : String(v); } })),
          rows })}><FileText className="w-3 h-3" /> PDF</Button>
      )}
    </span>
  );
}
