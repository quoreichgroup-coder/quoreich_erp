import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { pdfSafe } from "@/lib/pdf-export";

export type QuoteExportLine = {
  description: string | null;
  quantity: number | string;
  unit_price: number | string;
  total: number | string;
};

export type QuoteExportData = {
  quote_number: string;
  quote_date: string;
  valid_until: string | null;
  status: string;
  customer_name: string;
  currency: string;
  total: number;
  lines: QuoteExportLine[];
  opportunity_name?: string | null;
  so_number?: string | null;
};

export type QuotePerms = {
  canExport: boolean;
  canViewSensitive: boolean;
};

const MASK = "•••";

function fmtMoney(v: number | string, perms: QuotePerms) {
  if (!perms.canViewSensitive) return MASK;
  const n = Number(v ?? 0);
  return formatNumber(n, { maximumFractionDigits: 2 });
}

export function buildQuotePreviewRows(q: QuoteExportData, perms: QuotePerms) {
  return q.lines.map((l) => ({
    description: l.description ?? "",
    quantity: String(l.quantity ?? 0),
    unit_price: fmtMoney(l.unit_price, perms),
    total: fmtMoney(l.total, perms),
  }));
}

export function exportQuoteCsv(q: QuoteExportData, perms: QuotePerms): string {
  if (!perms.canExport) throw new Error("export_forbidden");
  const header = [tr("crm:quote.description"), tr("crm:quote.quantity"), tr("crm:quote.unit_price"), tr("crm:shared.total")];
  const rows = buildQuotePreviewRows(q, perms).map((r) => [r.description, r.quantity, r.unit_price, r.total]);
  const meta = [
    [tr("crm:quote.quotation"), q.quote_number],
    [tr("crm:quote.customer"), q.customer_name],
    [tr("crm:shared.date"), q.quote_date],
    [tr("crm:quote.validity"), q.valid_until ?? ""],
    [tr("crm:shared.status"), q.status],
    [tr("crm:shared.currency"), q.currency],
    [tr("crm:shared.total"), fmtMoney(q.total, perms)],
  ];
  const all = [...meta.map((m) => m.join(";")), "", header.join(";"), ...rows.map((r) => r.join(";"))];
  const csv = all.join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `devis_${q.quote_number}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  return csv;
}

export function exportQuotePdf(q: QuoteExportData, perms: QuotePerms): void {
  if (!perms.canExport) throw new Error("export_forbidden");
  const doc = new jsPDF();
  doc.setFontSize(14);
  doc.text(pdfSafe(tr("crm:quote.number", { number: q.quote_number })), 14, 18);
  doc.setFontSize(10);
  doc.text(pdfSafe(tr("crm:quote.customer_line", { name: q.customer_name })), 14, 26);
  doc.text(pdfSafe(tr("crm:quote.dates_line", { date: q.quote_date, until: q.valid_until ?? "—" })), 14, 32);
  doc.text(pdfSafe(tr("crm:quote.status_line", { status: q.status, currency: q.currency })), 14, 38);
  if (q.opportunity_name) doc.text(pdfSafe(tr("crm:quote.opportunity_line", { name: q.opportunity_name })), 14, 44);
  if (q.so_number) doc.text(pdfSafe(tr("crm:quote.order_line", { number: q.so_number })), 14, 50);

  autoTable(doc, {
    startY: 58,
    head: [[tr("crm:quote.description"), tr("crm:quote.qty_short"), tr("crm:quote.unit_price_short"), tr("crm:shared.total")]],
    body: buildQuotePreviewRows(q, perms).map((r) => [r.description, r.quantity, r.unit_price, r.total].map(pdfSafe)),
    styles: { fontSize: 9 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 80;
  doc.setFontSize(11);
  doc.text(pdfSafe(tr("crm:quote.total_line", { amount: fmtMoney(q.total, perms), currency: q.currency })), 14, finalY + 10);

  if (!perms.canViewSensitive) {
    doc.setFontSize(8);
    doc.setTextColor(180, 100, 0);
    doc.text(pdfSafe(tr("crm:quote.amounts_masked")), 14, finalY + 18);
  }

  doc.save(`devis_${q.quote_number}.pdf`);
}
