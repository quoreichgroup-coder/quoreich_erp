import type { jsPDF } from "jspdf";
import type { UserOptions } from "jspdf-autotable";
import type { DocumentPdf } from "@/lib/document-pdf";
import { pdfSafe } from "@/lib/pdf-export";
import { formatDate, localIsoDate } from "@/lib/locale-format";
import { tr } from "@/i18n";

const BLUE: [number, number, number] = [0, 98, 219];
const GRAY: [number, number, number] = [110, 110, 110];
const missing = (value?: string | null) => value?.trim() || tr("documents:print.missing");
type TablePdf = jsPDF & { lastAutoTable: { finalY: number } };

/** Rendering only: amounts, currencies and document content are supplied by the caller. */
export async function renderDocumentPDF(d: DocumentPdf, amountInWords: string | null, showBankDetails: boolean): Promise<jsPDF> {
  const [{ default: PDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new PDF({ orientation: d.orientation ?? "portrait", unit: "pt", format: "a4" });
  doc.setProperties({ title: d.title, creator: "QERP" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = 40;
  const usableWidth = width - 2 * margin;
  const company = d.company;
  const companyName = pdfSafe(company?.legal_name || company?.name || tr("documents:print.company"));
  doc.setFont("helvetica", "normal"); doc.setFontSize(7);
  const footerLines = doc.splitTextToSize(tr("documents:print.page_footer", { company: companyName, title: d.title }), usableWidth - 65) as string[];
  const footerReserve = Math.max(55, footerLines.length * 8.05 + 30);
  const bottom = height - footerReserve;

  doc.setFont("helvetica", "bold"); doc.setFontSize(9);
  const continuationTitle = doc.splitTextToSize(d.title, usableWidth) as string[];
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5);
  const continuationCompany = doc.splitTextToSize(companyName, usableWidth) as string[];
  const continuationTop = Math.max(70, 32 + continuationTitle.length * 10.35 + continuationCompany.length * 8.625 + 13);
  if (continuationTop > bottom - 80) throw new Error(tr("documents:print.identity_too_long"));
  const headedPages = new Set<number>([1]);
  function continuationHeader() {
    const page = doc.getCurrentPageInfo().pageNumber;
    if (headedPages.has(page)) return;
    headedPages.add(page);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...BLUE);
    doc.text(continuationTitle, margin, 32);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...GRAY);
    doc.text(continuationCompany, margin, 32 + continuationTitle.length * 10.35 + 2);
    doc.setDrawColor(210); doc.setLineWidth(0.5); doc.line(margin, continuationTop - 8, width - margin, continuationTop - 8);
  }
  function table(options: UserOptions) {
    autoTable(doc, {
      margin: { left: margin, right: margin, top: continuationTop, bottom: footerReserve },
      rowPageBreak: "avoid", willDrawPage: continuationHeader, ...options,
    });
    return (doc as TablePdf).lastAutoTable.finalY;
  }

  // First-page identity and title flow together, including long legal identities.
  const taxDetails = d.issuerTaxDetails === false ? [] : [
    tr("documents:print.legal_ids", { rccm: missing(company?.rccm), taxId: missing(company?.tax_id), sep: "   ·   " }),
    tr("documents:print.tax_regime", { regime: missing(company?.tax_regime), office: missing(company?.tax_office), sep: "   ·   " }),
  ];
  const identity = [company?.address, [company?.phone, company?.email].filter(Boolean).join(" · "), ...taxDetails]
    .filter(Boolean).map(value => pdfSafe(value!)).join("\n");
  // Logo de la société (V331) au-dessus de l'identité : 48 pt de haut et 160 pt de large au plus, proportions gardées.
  // Une image illisible ne bloque pas l'édition : la pièce sort sans logo.
  let identityTop = margin - 4;
  if (company?.logo) {
    try {
      const image = doc.getImageProperties(company.logo);
      const scale = Math.min(48 / image.height, 160 / image.width, 1);
      const logoHeight = image.height * scale;
      doc.addImage(company.logo, image.fileType, margin, identityTop, image.width * scale, logoHeight);
      identityTop += logoHeight + 8;
    } catch {
      identityTop = margin - 4;
    }
  }
  let y = table({
    startY: identityTop, theme: "plain", tableWidth: usableWidth,
    styles: { font: "helvetica", fontSize: 8, cellPadding: { top: 0, bottom: 6, left: 0, right: 10 }, textColor: 40 },
    columnStyles: { 0: { cellWidth: usableWidth / 2 }, 1: { cellWidth: usableWidth / 2, halign: "right", cellPadding: { top: 0, bottom: 6, left: 10, right: 0 } } },
    body: [
      [{ content: companyName, styles: { fontStyle: "bold", fontSize: 13, textColor: BLUE } },
        { content: d.title.toUpperCase(), styles: { fontStyle: "bold", fontSize: 15, textColor: 20 } }],
      [identity, { content: [tr("documents:print.edited_on", { date: formatDate(localIsoDate()) }), d.subtitle].filter(Boolean).join("\n"), styles: { textColor: GRAY } }],
    ],
  }) + 14;

  if (d.header.length) {
    const half = Math.ceil(d.header.length / 2);
    const pairs = Array.from({ length: half }, (_, index) => [
      d.header[index]?.[0].toUpperCase() ?? "", d.header[index]?.[1] || "—",
      d.header[index + half]?.[0].toUpperCase() ?? "", d.header[index + half]?.[1] || "",
    ]);
    y = table({ startY: y, theme: "plain", body: pairs,
      tableLineColor: [210, 210, 210], tableLineWidth: 0.6,
      styles: { font: "helvetica", fontSize: 8.5, cellPadding: 5, textColor: 20, overflow: "linebreak" },
      columnStyles: { 0: { cellWidth: 95 }, 1: { cellWidth: usableWidth / 2 - 95 }, 2: { cellWidth: 95 }, 3: { cellWidth: usableWidth / 2 - 95 } },
      didParseCell: data => { if (data.column.index % 2 === 0) { data.cell.styles.fontSize = 7; data.cell.styles.textColor = GRAY; } },
    }) + 14;
  }
  if (d.columns.length) {
    y = table({ startY: y,
      head: [d.columns.map(column => column.label)],
      body: d.rows.length ? d.rows : [[{ content: tr("documents:print.no_lines"), colSpan: d.columns.length, styles: { halign: "center", textColor: 120 } }]],
      styles: { font: "helvetica", fontSize: 8, cellPadding: 4, textColor: 30, lineColor: [225, 225, 225], lineWidth: 0.4, overflow: "linebreak" },
      headStyles: { fillColor: BLUE, textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [246, 248, 252] }, showHead: "everyPage",
      columnStyles: Object.fromEntries(d.columns.map((column, index) => [index, column.align === "right" ? { halign: "right", cellWidth: "wrap" } : { halign: "left" }])),
    }) + 12;
  }

  function nextPage() { doc.addPage(); continuationHeader(); y = continuationTop; }
  function room(blockHeight: number) { if (y + blockHeight > bottom) nextPage(); }
  function textBlock(value: string, fontSize = 8.5, fontStyle = "normal", after = 8) {
    doc.setFont("helvetica", fontStyle); doc.setFontSize(fontSize); doc.setTextColor(40);
    const lines = doc.splitTextToSize(pdfSafe(value), usableWidth) as string[];
    const lineHeight = fontSize * doc.getLineHeightFactor();
    for (const line of lines) {
      room(lineHeight);
      // A page header changes the current font, so restore the block style after each break.
      doc.setFont("helvetica", fontStyle); doc.setFontSize(fontSize); doc.setTextColor(40);
      doc.text(line, margin, y + fontSize); y += lineHeight;
    }
    y += after;
  }

  const totalsWidth = Math.min(260, usableWidth);
  doc.setFont("helvetica", "bold"); doc.setFontSize(9.5);
  const valueWidth = Math.min(totalsWidth * 0.65, Math.max(100, ...d.footer.map(([, value]) => doc.getTextWidth(value) + 2)));
  const totalRows = d.footer.map(([label, value, strong]) => {
    const size = strong ? 9.5 : 8.5;
    doc.setFont("helvetica", strong ? "bold" : "normal"); doc.setFontSize(size);
    const labelLines = doc.splitTextToSize(label, totalsWidth - valueWidth - 12) as string[];
    const valueLines = doc.splitTextToSize(value, valueWidth) as string[];
    return { strong, size, labelLines, valueLines,
      height: Math.max(labelLines.length, valueLines.length) * size * doc.getLineHeightFactor() + 6 + (strong ? 4 : 0) };
  });
  const totalsHeight = totalRows.reduce((sum, row) => sum + row.height, 0);
  const taxes = d.taxSummary ?? [];
  let taxesBottom = 0;
  let taxesPage = 0;
  const sideBySide = taxes.length > 0 && taxes.length <= 6 && usableWidth - totalsWidth - 24 >= 200;
  if (sideBySide) room(Math.max(totalsHeight, taxes.length * 24 + 35));
  else if (totalsHeight <= bottom - continuationTop) room(totalsHeight);
  if (taxes.length) {
    const initialPage = doc.getCurrentPageInfo().pageNumber;
    const initialY = y;
    taxesBottom = table({ startY: y, head: [[tr("documents:print.tax_rate"), tr("documents:print.tax_base"), tr("documents:print.tax_amount")]],
      body: taxes.map(tax => [tax.label, tax.base, tax.amount]),
      tableWidth: sideBySide ? usableWidth - totalsWidth - 24 : usableWidth,
      margin: { left: margin, right: sideBySide ? margin + totalsWidth + 24 : margin, top: continuationTop, bottom: footerReserve },
      styles: { font: "helvetica", fontSize: 7.5, cellPadding: 3, textColor: 30, lineColor: [225, 225, 225], lineWidth: 0.4 },
      headStyles: { fillColor: [235, 240, 250], textColor: 30, fontStyle: "bold" },
      columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } },
    }) + 12;
    taxesPage = doc.getCurrentPageInfo().pageNumber;
    y = sideBySide && initialPage === doc.getCurrentPageInfo().pageNumber ? initialY : taxesBottom;
  }
  if (totalsHeight <= bottom - continuationTop) room(totalsHeight);
  for (const row of totalRows) {
    if (row.height <= bottom - continuationTop) room(row.height);
    const lineHeight = row.size * 1.15;
    if (row.strong) { room(lineHeight + 4); y += 4; doc.setDrawColor(150); doc.line(width - margin - totalsWidth, y - 2, width - margin, y - 2); }
    for (let index = 0; index < Math.max(row.labelLines.length, row.valueLines.length); index++) {
      room(lineHeight);
      doc.setFont("helvetica", row.strong ? "bold" : "normal"); doc.setFontSize(row.size); doc.setTextColor(20);
      if (row.labelLines[index]) doc.text(row.labelLines[index], width - margin - totalsWidth, y + row.size);
      if (row.valueLines[index]) doc.text(row.valueLines[index], width - margin, y + row.size, { align: "right" });
      y += lineHeight;
    }
    y += 6;
  }
  if (taxesPage === doc.getCurrentPageInfo().pageNumber) y = Math.max(y, taxesBottom);
  if (amountInWords) textBlock(amountInWords, 8.5, "italic");
  if (d.notes) textBlock(d.notes, 8);
  if (company?.bank_details && showBankDetails) textBlock(tr("documents:print.payment", { details: company.bank_details }), 8);

  const signatures = d.signatures ?? [];
  const columns = d.orientation === "landscape" ? Math.min(4, signatures.length) : signatures.length === 4 ? 2 : Math.min(3, signatures.length);
  const gap = 16;
  if (columns) {
    const boxWidth = (usableWidth - gap * (columns - 1)) / columns;
    for (let start = 0; start < signatures.length; start += columns) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(7.5);
      const labels = signatures.slice(start, start + columns).map(label => doc.splitTextToSize(label, boxWidth - 12) as string[]);
      const boxHeight = Math.max(60, ...labels.map(lines => lines.length * 8.625 + 40));
      room(boxHeight + 10); y += 10;
      labels.forEach((label, index) => {
        const x = margin + index * (boxWidth + gap);
        doc.setDrawColor(190); doc.roundedRect(x, y, boxWidth, boxHeight, 3, 3);
        doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...GRAY);
        doc.text(label, x + 6, y + 12);
        doc.text(tr("documents:print.date_signature"), x + 6, y + boxHeight - 7);
      });
      y += boxHeight + 8;
    }
  }

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    if (d.draft) {
      doc.saveGraphicsState();
      doc.setGState(new (doc as unknown as { GState: new (options: { opacity: number }) => unknown }).GState({ opacity: 0.12 }) as never);
      doc.setFont("helvetica", "bold"); doc.setFontSize(54); doc.setTextColor(...GRAY);
      const mark = tr("documents:print.draft_mark");
      const angle = 35 * Math.PI / 180;
      let size = 54;
      while (size > 20 && doc.getTextWidth(mark) * Math.cos(angle) > usableWidth) doc.setFontSize(--size);
      const half = doc.getTextWidth(mark) / 2;
      doc.text(mark, width / 2 - half * Math.cos(angle), height / 2 + half * Math.sin(angle), { angle: 35 });
      doc.restoreGraphicsState();
    }
    const footerTop = height - 18 - footerLines.length * 8.05;
    doc.setDrawColor(220); doc.setLineWidth(0.5); doc.line(margin, footerTop - 12, width - margin, footerTop - 12);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...GRAY);
    doc.text(footerLines, margin, footerTop);
    doc.text(`Page ${page} / ${pages}`, width - margin, height - 22, { align: "right" });
  }
  return doc;
}
