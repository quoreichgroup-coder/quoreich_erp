import { Table } from "@/components/ui/table";
import { isValidElement, useId, useRef, useState, type ReactNode } from "react";
import { Attachments } from "@/components/Attachments";
import type { AttachmentDocType } from "@/lib/attachments";
import { ChevronDown, Download, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DocumentPdfPreview, type PdfPreviewRequest } from "@/components/DocumentPdfPreview";
import { exportToCSV } from "@/lib/csv-export";
import { createDocumentPDFBlob, exportDocumentXLSX, printDocumentPDF, type DocumentPdf, type CompanyIdentity } from "@/lib/document-pdf";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId } from "@/hooks/use-tenant";
import { apiGet, isApiEnabled } from "@/api/client";

export type DetailColumn = { label: string; align?: "left" | "right" };

/**
 * Lecture d'une pièce en trois zones (SAP / Sage) : en-tête (champs), lignes (grille), pied
 * (totaux calculés). Utilisé par les vues de détail des commandes, réceptions, demandes et
 * factures. L'édition officielle imprimée (modèles PDF archivés) relève du Lot 6.
 */
/** Nom de fichier à partir du titre d'une pièce : « Devis QT-2026-0001 » → « devis-qt-2026-0001 ». */
export function documentFileName(title: string): string {
  return title.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
}

/** Texte d'une cellule pour l'export (les cellules sont des chaînes ou des nombres ; le reste est ignoré). */
function texte(v: ReactNode): string {
  if (v === null || v === undefined || typeof v === "boolean") return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map(texte).join("");
  if (isValidElement(v)) return texte((v.props as { children?: ReactNode }).children);
  return "";
}

/** Options d'impression d'une pièce (devise, mentions, signatures, orientation, sous-titre). */
export type DocumentPrintOptions = Pick<DocumentPdf, "currency" | "notes" | "signatures" | "orientation" | "subtitle" | "amountInWords" | "draft" | "taxSummary" | "bankDetails">;

/**
 * Export d'une pièce, utilisable par tout écran : PDF A4 (identité de la société, en-tête, lignes, totaux,
 * mentions, signatures), Excel (même mise en page, nombres conservés) ou CSV (« ; »).
 */
export async function exportDocument(kind: "pdf" | "xlsx" | "csv", d: Omit<DocumentPdf, "company">) {
  if (kind === "csv") {
    const keys = d.columns.map((_, i) => `c${i}`);
    const extra = (pairs: [string, string][]) => pairs.map(([l, v]) => {
      const row: Record<string, string> = Object.fromEntries(keys.map((k) => [k, ""]));
      row[keys[0]] = l;
      row[keys[keys.length - 1]] = v;
      return row;
    });
    const data = d.rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ""])));
    exportToCSV([...extra(d.header), ...data, ...extra(d.footer.map(([l, v]) => [l, v]))], keys.map((k, i) => ({ key: k, header: d.columns[i].label })), d.fileName);
    return;
  }
  const full: DocumentPdf = { ...d, company: await companyIdentity() };
  if (kind === "xlsx") exportDocumentXLSX(full);
  else await printDocumentPDF(full);
}

function printableDocument(title: string, fileName: string, header: [string, ReactNode][],
  columns: DetailColumn[], rows: ReactNode[][], footer: [string, ReactNode, boolean?][], options: DocumentPrintOptions) {
  return {
    title, fileName, ...options,
    header: header.map(([l, v]) => [l, texte(v)]),
    columns,
    rows: rows.map((r) => columns.map((_, i) => texte(r[i]))),
    footer: footer.map(([l, v, strong]) => [l, texte(v), strong]),
  } satisfies Omit<DocumentPdf, "company">;
}

function DocumentExportActions({ build, disabled = false, testId, excel = true, csv = false }: {
  build: () => Omit<DocumentPdf, "company">; disabled?: boolean; testId?: string; excel?: boolean; csv?: boolean;
}) {
  const [request, setRequest] = useState<PdfPreviewRequest | null>(null);
  const initiator = useRef<HTMLButtonElement>(null);
  const id = useId();
  function preview() {
    // Snapshot before any asynchronous read, including callers whose arrays are reused.
    let snapshot: Omit<DocumentPdf, "company">;
    try { snapshot = structuredClone(build()); }
    catch (error) {
      setRequest({ id, title: "Aperçu du document", fileName: "document.pdf", load: () => Promise.reject(error) });
      return;
    }
    setRequest({ id, title: snapshot.title, fileName: `${snapshot.fileName}.pdf`,
      load: async () => createDocumentPDFBlob({ ...snapshot, company: await companyIdentity() }) });
  }
  return <>
    <div className="flex flex-wrap items-center gap-2" data-testid={testId}>
      <Button ref={initiator} type="button" size="sm" variant="outline" className="gap-1 text-xs" disabled={disabled}
        data-testid={testId ? `${testId}-preview` : "btn-document-pdf"} onClick={preview}>
        <Printer className="size-3" /> Aperçu et impression
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="outline" className="gap-1 text-xs" disabled={disabled}>
          <Download className="size-3" /> Exporter <ChevronDown className="size-3" />
        </Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem data-testid="btn-document-pdf-download" onSelect={() => void exportDocument("pdf", build())}>PDF</DropdownMenuItem>
          {excel && <DropdownMenuItem data-testid="btn-document-xlsx" onSelect={() => void exportDocument("xlsx", build())}>Excel</DropdownMenuItem>}
          {csv && <DropdownMenuItem data-testid="btn-document-csv" onSelect={() => void exportDocument("csv", build())}>CSV</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <DocumentPdfPreview request={request} onClose={() => setRequest(null)} returnFocusRef={initiator} />
  </>;
}

/** Identité légale de la société (V47) pour l'en-tête imprimé ; sans elle, mentions « à renseigner ». */
async function companyIdentity(): Promise<CompanyIdentity | null> {
  try {
    if (isApiEnabled()) return await apiGet<CompanyIdentity | null>("/api/v1/company/identity");
    const tenantId = await fetchTenantId();
    const { data } = await (supabase as any).from("tenants")
      .select("name, legal_name, address, phone, email, rccm, tax_id, tax_regime, tax_office, bank_details, logo").eq("id", tenantId).single();
    return (data as CompanyIdentity) ?? null;
  } catch {
    return null;
  }
}

export function DocumentDetail({ header, columns, rows, footer, emptyLines = "Aucune ligne.", title, fileName, print = {}, attachments }: {
  header: [string, ReactNode][];
  columns: DetailColumn[];
  rows: ReactNode[][];
  footer: [string, ReactNode, boolean?][];
  emptyLines?: string;
  /** Avec un titre et un nom de fichier : aperçu PDF et exports secondaires. */
  title?: string;
  fileName?: string;
  /** Devise, mentions, signatures, orientation de la pièce imprimée. */
  print?: DocumentPrintOptions;
  /** Pièces jointes de la pièce affichée (V138). */
  attachments?: { docType: AttachmentDocType; docId: string | null | undefined };
}) {
  return (
    <div className="space-y-4" data-testid="document-detail">
      {title && fileName && (
        <div className="flex flex-wrap justify-end gap-2">
          <DocumentExportActions csv build={() => printableDocument(title, fileName, header, columns, rows, footer, print)} />
        </div>
      )}
      <section aria-label="En-tête" className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {header.map(([label, value]) => (
          <div key={label} className="min-w-0 break-words">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
            <p className="text-sm text-foreground">{value ?? "—"}</p>
          </div>
        ))}
      </section>

      <section aria-label="Lignes" tabIndex={0} className="relative overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring">
        <Table scrollContainer={false} aria-label="Lignes du document" className={`w-full text-xs ${columns.length > 4 ? "min-w-[36rem]" : ""}`}>
          <thead className="bg-muted/30 text-muted-foreground">
            <tr>{columns.map((c) => <th key={c.label} className={`p-2 ${c.align === "right" ? "text-right" : "text-left"}`}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={columns.length} className="p-4 text-center text-muted-foreground">{emptyLines}</td></tr>
            ) : rows.map((r, i) => (
              <tr key={i} className="border-t border-border">
                {r.map((cell, j) => (
                  <td key={j} className={`p-2 ${columns[j]?.align === "right" ? "text-right tabular-nums" : ""}`}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      </section>

      <section aria-label="Pied" className="ml-auto w-full max-w-xs space-y-1 text-xs">
        {footer.map(([label, value, strong]) => (
          <div key={label} className={`flex justify-between gap-3 ${strong ? "font-semibold border-t border-border pt-1" : ""}`}>
            <span className={`min-w-0 break-words ${strong ? "" : "text-muted-foreground"}`}>{label}</span>
            <span className="min-w-0 break-words text-right tabular-nums">{value}</span>
          </div>
        ))}
      </section>
      {attachments && <Attachments docType={attachments.docType} docId={attachments.docId} />}
    </div>
  );
}

/** Aperçu PDF A4 et exports d'une pièce construite à la demande, pour tout écran. */
export function DocumentPrintButtons({ build, disabled = false, testId = "document-print", excel = true }: {
  build: () => Omit<DocumentPdf, "company">; disabled?: boolean; testId?: string;
  /** Faux quand l'écran offre déjà un Excel dédié (ex. feuille de comptage réimportable). */
  excel?: boolean;
}) {
  return <DocumentExportActions build={build} disabled={disabled} testId={testId} excel={excel} />;
}
