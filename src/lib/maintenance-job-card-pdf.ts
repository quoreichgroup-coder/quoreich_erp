/**
 * Rendu de la job card (lot E5) : A4 paysage, quatre zones, cases vides, signatures. jsPDF est chargé à la demande,
 * pour rester hors du premier écran. Le moteur commun des pièces (document-pdf) n'est pas modifié.
 */
import type { jsPDF } from "jspdf";
import type { CompanyIdentity } from "@/lib/document-pdf";
import { pdfSafe } from "@/lib/pdf-export";
import { buildXlsxSheet, type XlsxCell } from "@/lib/xlsx";
import type { JobCardModel } from "@/lib/maintenance-job-card";

// Charte QERP, comme les autres pièces : bleu pour les titres et les en-têtes, orange en accent, fonds clairs.
const INK: [number, number, number] = [33, 43, 54];
const GRAY: [number, number, number] = [110, 110, 110];
const LINE: [number, number, number] = [208, 214, 224];
const SOFT: [number, number, number] = [232, 240, 252];
const BLUE: [number, number, number] = [0, 98, 219];
const ORANGE: [number, number, number] = [255, 138, 81];
type TablePdf = jsPDF & { lastAutoTable: { finalY: number } };
const s = (v: string | null | undefined) => pdfSafe(v ?? "");

export async function renderJobCardPDF(m: JobCardModel, company: CompanyIdentity | null): Promise<jsPDF> {
  const [{ default: PDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new PDF({ orientation: "landscape", unit: "pt", format: "a4" }) as TablePdf;
  doc.setProperties({ title: `${m.title} ${m.number}`, creator: "QERP" });
  const width = doc.internal.pageSize.getWidth(), height = doc.internal.pageSize.getHeight();
  const margin = 28, usable = width - 2 * margin;
  const companyName = s(company?.legal_name || company?.name || "");

  // Bandeau : identité de la société, titre, numéro de l'ordre.
  doc.setFillColor(...BLUE); doc.rect(margin, margin + 46, usable, 2, "F");
  doc.setFillColor(...ORANGE); doc.rect(margin, margin + 46, 60, 2, "F");
  let left = margin;
  if (company?.logo) {
    try {
      const img = doc.getImageProperties(company.logo), h = 30, w = Math.min(90, (img.width / img.height) * h);
      doc.addImage(company.logo, img.fileType, left, margin + 8, w, h);
      left += w + 10;
    } catch { /* logo illisible : la fiche sort sans logo */ }
  }
  doc.setTextColor(...INK);
  doc.setFont("helvetica", "bold"); doc.setFontSize(11);
  if (companyName) doc.text(companyName, left, margin + 20, { maxWidth: 190 });
  doc.setTextColor(...BLUE); doc.setFontSize(15); doc.text(s(m.title).toUpperCase(), margin + 250, margin + 21);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(...GRAY); doc.text(s(m.subtitle), margin + 250, margin + 36, { maxWidth: 330 });
  doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(...BLUE); doc.text(s(m.number), width - margin, margin + 28, { align: "right" });
  let y = margin + 56;

  const band = (title: string) => {
    if (y > height - 90) { doc.addPage(); y = margin; }
    doc.setFillColor(...SOFT); doc.rect(margin, y, usable, 14, "F");
    doc.setFillColor(...BLUE); doc.rect(margin, y, 3, 14, "F");
    doc.setTextColor(...BLUE); doc.setFont("helvetica", "bold"); doc.setFontSize(8.5);
    doc.text(s(title), margin + 9, y + 10);
    y += 14;
  };
  const table = (opts: Parameters<typeof autoTable>[1]) => {
    autoTable(doc, { margin: { left: margin, right: margin, bottom: 30 }, startY: y, theme: "grid", rowPageBreak: "avoid",
      styles: { font: "helvetica", fontSize: 7.5, cellPadding: 3, textColor: INK, lineColor: LINE, lineWidth: 0.5, overflow: "linebreak" },
      headStyles: { fillColor: BLUE, textColor: 255, fontStyle: "bold", lineColor: BLUE }, ...opts });
    y = doc.lastAutoTable.finalY;
  };

  // 01 : informations, quatre paires par ligne, puis le titre de l'ordre.
  band(m.labels.zone1);
  const cells = m.info.map(([label, value]) => ({ content: `${s(label)}\n${s(value) || " "}` }));
  const rows: { content: string }[][] = [];
  for (let i = 0; i < cells.length; i += 4) rows.push([...cells.slice(i, i + 4), ...Array(Math.max(0, i + 4 - cells.length)).fill({ content: "" })]);
  table({ body: rows, styles: { font: "helvetica", fontSize: 7.5, cellPadding: 3, textColor: INK, lineColor: LINE, lineWidth: 0.5 } });
  doc.setDrawColor(...LINE); doc.rect(margin, y, usable, 20);
  doc.setTextColor(...INK); doc.setFont("helvetica", "bold"); doc.setFontSize(10);
  doc.text(s(m.heading).toUpperCase(), margin + 6, y + 14, { maxWidth: usable - 12 });
  y += 26;

  // 02 : compteurs (nouvelle valeur à écrire), puis heures de travaux et de panne.
  band(m.labels.zone2);
  table({ head: [[m.labels.counter_code, m.labels.counter, m.labels.unit, m.labels.last_date, m.labels.last_value, m.labels.new_value].map(s)],
    body: m.counters.length ? m.counters.map((c) => [...c.map(s), ""]) : [[{ content: s(m.labels.no_counter), colSpan: 6 }]],
    columnStyles: { 4: { halign: "right" }, 5: { cellWidth: 120 } } });
  table({ body: [m.times.map(([label, value]) => `${s(label)}\n${s(value) || " "}`)], styles: { font: "helvetica", fontSize: 7.5, cellPadding: 4, minCellHeight: 26, textColor: INK, lineColor: LINE, lineWidth: 0.5 } });
  y += 4;

  // 03 : opérations ; colonne « H réelles » laissée vide (décision D-E5-3).
  band(m.labels.zone3);
  const opRows: (string | { content: string; colSpan?: number; styles?: Record<string, unknown> })[][] = [];
  for (const op of m.operations) {
    const desc = [op.description, op.instructions].filter(Boolean).join("\n");
    opRows.push([op.seq, s(desc), s(op.workCenter), s(op.person), s(op.planned), s(op.people), s(op.perPerson),
      op.already ? { content: s(op.already), styles: { fontSize: 6.5, textColor: GRAY, valign: "bottom" } } : ""]);
    for (const k of op.checks) opRows.push(["", { content: s(`${k}   ${m.labels.check_result}`), colSpan: 7, styles: { fontSize: 7.5, fontStyle: "italic" } }]);
  }
  table({ head: [[m.labels.op, m.labels.operation, m.labels.work_center, m.labels.person, m.labels.planned, m.labels.people, m.labels.per_person, m.labels.actual].map(s)],
    body: opRows, columnStyles: { 0: { cellWidth: 34 }, 2: { cellWidth: 52 }, 3: { cellWidth: 110 }, 4: { cellWidth: 52, halign: "right" },
      5: { cellWidth: 46, halign: "right" }, 6: { cellWidth: 50, halign: "right" }, 7: { cellWidth: 72 } } });
  y += 4;

  // 04 : fournitures, commentaires, signatures.
  band(m.labels.zone4);
  if (m.supplies.length) {
    table({ head: [[m.labels.supply, m.labels.warehouse, m.labels.planned_qty, m.labels.issued].map(s)], body: m.supplies.map((r) => r.map(s)),
      columnStyles: { 2: { halign: "right", cellWidth: 70 }, 3: { halign: "right", cellWidth: 70 } } });
  }
  // Commentaires et signatures restent ensemble : la fiche signée ne se lit pas sur deux pages.
  if (y + 96 > height - 30) { doc.addPage(); y = margin; }
  table({ body: [[`${s(m.labels.comments)}\n${s(m.comments) || " "}`]], styles: { font: "helvetica", fontSize: 7.5, cellPadding: 4, minCellHeight: 40, textColor: INK, lineColor: LINE, lineWidth: 0.5 } });
  y += 4;
  table({ body: [[`${s(m.signatures[0])}\n `, `${s(m.labels.date)}\n `, `${s(m.signatures[1])}\n `, `${s(m.labels.date)}\n `]],
    styles: { font: "helvetica", fontSize: 7.5, fontStyle: "bold", cellPadding: 4, minCellHeight: 38, textColor: INK, lineColor: LINE, lineWidth: 0.5 },
    columnStyles: { 1: { cellWidth: 110 }, 3: { cellWidth: 110 } } });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...GRAY);
    doc.text(s(`${m.number} - ${m.edited}`), margin, height - 14);
    doc.text(`${p} / ${pages}`, width - margin, height - 14, { align: "right" });
  }
  return doc;
}

export async function jobCardBlob(m: JobCardModel, company: CompanyIdentity | null): Promise<Blob> {
  return (await renderJobCardPDF(m, company)).output("blob");
}

/** Même fiche en Excel : quatre zones l'une sous l'autre, cases vides conservées. */
export function jobCardXlsxBytes(m: JobCardModel, company: CompanyIdentity | null): Uint8Array {
  const n = 8, pad = (c: XlsxCell[]) => [...c, ...Array(Math.max(0, n - c.length)).fill({ v: "" })];
  const g: XlsxCell[][] = [];
  g.push(pad([{ v: company?.legal_name || company?.name || "", style: 3 }]));
  g.push(pad([{ v: `${m.title.toUpperCase()} ${m.number}`, style: 5 }]));
  g.push(pad([{ v: m.heading }])); g.push(pad([{ v: m.subtitle }])); g.push(pad([]));
  g.push(pad([{ v: m.labels.zone1, style: 1 }]));
  for (let i = 0; i < m.info.length; i += 4) g.push(pad(m.info.slice(i, i + 4).flatMap(([l, v]) => [{ v: l, style: 3 as const }, { v }])));
  g.push(pad([])); g.push(pad([{ v: m.labels.zone2, style: 1 }]));
  g.push(pad([m.labels.counter_code, m.labels.counter, m.labels.unit, m.labels.last_date, m.labels.last_value, m.labels.new_value].map((v) => ({ v, style: 1 as const }))));
  for (const c of m.counters) g.push(pad([...c.map((v) => ({ v })), { v: "" }]));
  for (const [l, v] of m.times) g.push(pad([{ v: l, style: 3 }, { v }]));
  g.push(pad([])); g.push(pad([{ v: m.labels.zone3, style: 1 }]));
  g.push(pad([m.labels.op, m.labels.operation, m.labels.work_center, m.labels.person, m.labels.planned, m.labels.people, m.labels.per_person, m.labels.actual].map((v) => ({ v, style: 1 as const }))));
  for (const op of m.operations) {
    g.push(pad([{ v: op.seq }, { v: [op.description, op.instructions].filter(Boolean).join(" - ") }, { v: op.workCenter }, { v: op.person },
      { v: op.planned }, { v: op.people }, { v: op.perPerson }, { v: op.already ?? "" }]));
    for (const k of op.checks) g.push(pad([{ v: "" }, { v: `${k}   ${m.labels.check_result}` }]));
  }
  g.push(pad([])); g.push(pad([{ v: m.labels.zone4, style: 1 }]));
  if (m.supplies.length) {
    g.push(pad([m.labels.supply, m.labels.warehouse, m.labels.planned_qty, m.labels.issued].map((v) => ({ v, style: 1 as const }))));
    for (const r of m.supplies) g.push(pad(r.map((v) => ({ v }))));
  }
  g.push(pad([{ v: m.labels.comments, style: 3 }, { v: m.comments ?? "" }]));
  g.push(pad([])); g.push(pad([{ v: `${m.signatures[0]} : ________________`, style: 3 }, { v: "" }, { v: "" }, { v: `${m.signatures[1]} : ________________`, style: 3 }]));
  return buildXlsxSheet(g, [10, 46, 14, 22, 14, 14, 14, 18], m.title.slice(0, 31));
}
