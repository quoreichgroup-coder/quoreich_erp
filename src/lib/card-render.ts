import type { jsPDF as PdfDocument } from "jspdf";
import { CARD, SHEET, designCard, sheetPositions, type CardFaces, type CardFont, type CardTemplate, type Shape } from "@/lib/card-design";
import { buildVCard, type BusinessCard } from "@/lib/vcard";

export type CardStyle = { template: CardTemplate; color: string; logo: string | null };
/** Carte prête à dessiner : ses deux faces et son logo chargé. */
export type ReadyCard = CardFaces & { logo: HTMLImageElement | null };

const FONTS: Record<CardFont, { css: string; family: string; style: string; file: () => Promise<{ default: string }> }> = {
  body: { css: "400 {} Montserrat, sans-serif", family: "CardMontserrat", style: "normal", file: () => import("@/assets/card-fonts/montserrat-400.ttf?url") },
  bold: { css: "700 {} Montserrat, sans-serif", family: "CardMontserrat", style: "bold", file: () => import("@/assets/card-fonts/montserrat-700.ttf?url") },
  display: { css: "600 {} \"Playfair Display\", serif", family: "CardPlayfair", style: "normal", file: () => import("@/assets/card-fonts/playfair-600.ttf?url") },
};
const cssFont = (font: CardFont, px: number) => FONTS[font].css.replace("{}", `${px}px`);

export function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Un logo illisible ne bloque pas la carte : elle sort avec le nom de la société. */
async function loadLogo(source: string | null): Promise<HTMLImageElement | null> {
  if (!source) return null;
  const image = new Image();
  image.src = source;
  try { await image.decode(); } catch { return null; }
  return image.naturalWidth && image.naturalHeight ? image : null;
}

export async function prepareCard(card: BusinessCard, style: CardStyle, caption: string): Promise<ReadyCard> {
  const text = Object.values(card).filter((v) => typeof v === "string").join(" ") + caption;
  const [{ default: QRCode }, logo] = await Promise.all([import("qrcode"), loadLogo(style.logo),
    ...Object.keys(FONTS).map((font) => document.fonts.load(cssFont(font as CardFont, 20), text).catch(() => []))]);
  const g = document.createElement("canvas").getContext("2d")!;
  const measure = (line: string, font: CardFont, size: number) => { g.font = cssFont(font, 100); return (g.measureText(line).width * size) / 100; };
  const faces = designCard(card, { ...style, logoRatio: logo && logo.naturalWidth / logo.naturalHeight, caption }, QRCode.create(buildVCard(card), { errorCorrectionLevel: "M" }).modules, measure);
  return { ...faces, logo };
}

/** Dessine une face à `scale` pixels par millimètre ; `bleed` ajoute la marge de coupe. */
export function drawFace(canvas: HTMLCanvasElement, shapes: Shape[], logo: HTMLImageElement | null, scale: number, bleed = 0) {
  canvas.width = Math.round((CARD.width + 2 * bleed) * scale);
  canvas.height = Math.round((CARD.height + 2 * bleed) * scale);
  const g = canvas.getContext("2d")!;
  g.setTransform(scale, 0, 0, scale, bleed * scale, bleed * scale);
  for (const s of shapes) {
    if (s.kind === "logo") { if (logo) g.drawImage(logo, s.x, s.y, s.w, s.h); continue; }
    g.fillStyle = s.fill;
    if (s.kind === "box") { g.beginPath(); g.roundRect(s.x, s.y, s.w, s.h, s.r ?? 0); g.fill(); continue; }
    g.textAlign = s.center ? "center" : "left";
    // Corps en dixièmes de millimètre agrandis : un corps de 2 px serait arrondi par le navigateur.
    g.save(); g.translate(s.x, s.y); g.scale(0.01, 0.01); g.font = cssFont(s.font, s.size * 100); g.fillText(s.text, 0, 0); g.restore();
  }
}

/** Recto et verso l'un sous l'autre, à 300 points par pouce. */
export async function cardPng(card: ReadyCard): Promise<Blob> {
  const scale = 300 / 25.4, gap = 40;
  const faces = [card.front, card.back].map((shapes) => { const c = document.createElement("canvas"); drawFace(c, shapes, card.logo, scale); return c; });
  const all = Object.assign(document.createElement("canvas"), { width: faces[0].width + 2 * gap, height: 2 * faces[0].height + 3 * gap });
  const g = all.getContext("2d")!;
  g.fillStyle = "#e5e7eb"; g.fillRect(0, 0, all.width, all.height);
  faces.forEach((face, i) => g.drawImage(face, gap, gap + i * (face.height + gap)));
  return new Promise((resolve, reject) => all.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("canvas"))), "image/png"));
}

/** Lettres présentes dans les polices jointes au PDF ; au-delà (arabe, chinois…), la face est imprimée comme une image. */
const PRINTABLE = /^[\u0020-\u007e\u00a0-\u024f\u0259\u1e00-\u1eff\u2010-\u2026\u20ac]*$/;

async function newPdf(format: "a4" | [number, number], card: ReadyCard): Promise<PdfDocument> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format, orientation: format === "a4" ? "portrait" : "landscape", compress: true });
  const used = new Set([...card.front, ...card.back].flatMap((s) => (s.kind === "text" ? [s.font] : [])));
  await Promise.all([...used].map(async (font) => {
    const response = await fetch((await FONTS[font].file()).default);
    if (!response.ok) throw new Error(`font ${response.status}`);
    let binary = "";
    for (const byte of new Uint8Array(await response.arrayBuffer())) binary += String.fromCharCode(byte);
    doc.addFileToVFS(`${font}.ttf`, btoa(binary));
    doc.addFont(`${font}.ttf`, FONTS[font].family, FONTS[font].style);
  }));
  return doc;
}

function printFace(doc: PdfDocument, card: ReadyCard, side: "front" | "back", x: number, y: number, bleed: number) {
  const shapes = card[side];
  doc.saveGraphicsState();
  doc.rect(x - bleed, y - bleed, CARD.width + 2 * bleed, CARD.height + 2 * bleed, null);
  doc.clip().discardPath();
  if (shapes.some((s) => s.kind === "text" && !PRINTABLE.test(s.text))) {
    const canvas = document.createElement("canvas");
    drawFace(canvas, shapes, card.logo, 600 / 25.4, bleed);
    doc.addImage(canvas, "PNG", x - bleed, y - bleed, CARD.width + 2 * bleed, CARD.height + 2 * bleed, `face-${side}`, "FAST");
  } else {
    for (const s of shapes) {
      if (s.kind === "logo") { if (card.logo) doc.addImage(card.logo.src, x + s.x, y + s.y, s.w, s.h, "logo", "FAST"); continue; }
      if (s.kind === "box") { doc.setFillColor(s.fill); if (s.r) doc.roundedRect(x + s.x, y + s.y, s.w, s.h, s.r, s.r, "F"); else doc.rect(x + s.x, y + s.y, s.w, s.h, "F"); continue; }
      doc.setFont(FONTS[s.font].family, FONTS[s.font].style).setFontSize(s.size / 0.3528).setTextColor(s.fill);
      doc.text(s.text, x + s.x, y + s.y, s.center ? { align: "center" } : undefined);
    }
  }
  doc.restoreGraphicsState();
}

type Box = { bottomLeftX: number; bottomLeftY: number; topRightX: number; topRightY: number };

/** Pour l'imprimeur : recto puis verso, avec la marge de coupe, et la coupe indiquée dans le fichier. */
export async function printerPdf(card: ReadyCard): Promise<Blob> {
  const { width, height, bleed } = CARD, page: [number, number] = [width + 2 * bleed, height + 2 * bleed];
  const doc = await newPdf(page, card), k = doc.internal.scaleFactor;
  for (const side of ["front", "back"] as const) {
    if (side === "back") doc.addPage(page, "landscape");
    printFace(doc, card, side, bleed, bleed, bleed);
    (doc.getCurrentPageInfo().pageContext as { trimBox: Box }).trimBox = { bottomLeftX: bleed * k, bottomLeftY: bleed * k, topRightX: (bleed + width) * k, topRightY: (bleed + height) * k };
  }
  return doc.output("blob");
}

/** Pour l'imprimante du bureau : dix cartes par feuille A4, traits de coupe dans les marges. */
export async function sheetPdf(card: ReadyCard): Promise<Blob> {
  const doc = await newPdf("a4", card);
  for (const side of ["front", "back"] as const) {
    if (side === "back") doc.addPage("a4", "portrait");
    const spots = sheetPositions(side === "back");
    for (const { x, y } of spots) printFace(doc, card, side, x, y, 0);
    doc.setDrawColor("#6b7280").setLineWidth(0.1);
    const left = Math.min(...spots.map((s) => s.x)), top = Math.min(...spots.map((s) => s.y));
    const right = left + SHEET.columns * CARD.width, bottom = top + SHEET.rows * CARD.height;
    for (let x = left; x <= right + 0.01; x += CARD.width) { doc.line(x, top - 6, x, top - 1); doc.line(x, bottom + 1, x, bottom + 6); }
    for (let y = top; y <= bottom + 0.01; y += CARD.height) { doc.line(left - 6, y, left - 1, y); doc.line(right + 1, y, right + 6, y); }
  }
  return doc.output("blob");
}
