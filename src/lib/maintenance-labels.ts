import { pdfSafe } from "@/lib/pdf-export";

import { tr } from "@/i18n";
/**
 * Étiquettes QR des équipements (V266, FC-02). Le QR porte le lien de la fiche (`/maintenance/master-data?code=…`) :
 * un téléphone l'ouvre directement, et la douchette ou la caméra de l'écran « Identifier » en extrait le code
 * (`codeFromScan`). Planche A4 portrait de 3 × 8 étiquettes de 70 × 37 mm, format courant des planches adhésives.
 */
export interface LabelEquipment { code: string; name: string; location?: string | null }

export const LABEL_SHEET = { columns: 3, rows: 8, width: 70, height: 37, pageWidth: 210, pageHeight: 297 } as const;

/** Lien encodé dans le QR ; le code est échappé (un code peut contenir espaces ou caractères accentués). */
export function labelUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/maintenance/master-data?code=${encodeURIComponent(code)}`;
}

/** Position (mm) de chaque étiquette, page par page ; les marges centrent la grille sur la page. */
export function labelPositions(count: number): { page: number; x: number; y: number }[] {
  const { columns, rows, width, height, pageWidth, pageHeight } = LABEL_SHEET;
  const left = (pageWidth - columns * width) / 2, top = (pageHeight - rows * height) / 2;
  const perPage = columns * rows;
  return Array.from({ length: Math.max(0, count) }, (_, i) => {
    const slot = i % perPage;
    return { page: Math.floor(i / perPage), x: left + (slot % columns) * width, y: top + Math.floor(slot / columns) * height };
  });
}

/** Génère la planche PDF et la télécharge. jsPDF et qrcode sont chargés à la demande (hors du premier écran). */
export async function printEquipmentLabels(items: LabelEquipment[], origin: string, fileName = "etiquettes-equipements.pdf") {
  if (items.length === 0) throw new Error(tr("maintenance:messages.aucun_equipement_a_etiqueter"));
  const [{ default: jsPDF }, QRCode] = await Promise.all([import("jspdf"), import("qrcode")]);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const qrSize = 29, pad = 4;
  const positions = labelPositions(items.length);
  for (let i = 0; i < items.length; i++) {
    const { page, x, y } = positions[i];
    if (page > 0 && positions[i - 1].page !== page) doc.addPage();
    const item = items[i];
    const png = await QRCode.toDataURL(labelUrl(origin, item.code), { errorCorrectionLevel: "M", margin: 0, width: 300 });
    doc.addImage(png, "PNG", x + pad, y + pad, qrSize, qrSize);
    const textX = x + pad + qrSize + 3, textWidth = LABEL_SHEET.width - (qrSize + 2 * pad + 3);
    // Le code est imprimé en entier (il sert de secours si le QR est abîmé) : petit corps, jusqu'à quatre lignes.
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    const codeLines: string[] = doc.splitTextToSize(pdfSafe(item.code), textWidth).slice(0, 4);
    doc.text(codeLines, textX, y + pad + 3);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(doc.splitTextToSize(pdfSafe(item.name), textWidth).slice(0, 3), textX, y + pad + 4 + codeLines.length * 3 + 2);
    if (item.location) {
      doc.setFontSize(7);
      doc.text(doc.splitTextToSize(pdfSafe(item.location), textWidth).slice(0, 1), textX, y + LABEL_SHEET.height - pad);
    }
  }
  doc.save(fileName);
}
