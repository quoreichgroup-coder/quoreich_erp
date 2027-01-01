// Carte de visite imprimable : le dessin est décrit une fois, en millimètres, puis rendu à l'écran, en image et en PDF.
import type { BusinessCard } from "@/lib/vcard";

export const CARD_TEMPLATES = ["classic", "modern", "elegant"] as const;
export type CardTemplate = (typeof CARD_TEMPLATES)[number];
/** Format européen, et marge de coupe (fond perdu) demandée par les imprimeurs. */
export const CARD = { width: 85, height: 55, bleed: 3 } as const;
/** Bord intérieur sans texte : la coupe peut varier d'un ou deux millimètres. */
const SAFE = 6;

export type CardFont = "body" | "bold" | "display";
export type Shape =
  | { kind: "box"; x: number; y: number; w: number; h: number; r?: number; fill: string }
  /** `y` est la ligne de base ; `size` le corps, en millimètres. */
  | { kind: "text"; x: number; y: number; size: number; font: CardFont; fill: string; text: string; center?: boolean }
  | { kind: "logo"; x: number; y: number; w: number; h: number };
export type CardFaces = { front: Shape[]; back: Shape[] };
export type QrModules = { size: number; data: ArrayLike<number | boolean> };
/** Largeur d'un texte en millimètres. */
export type Measure = (text: string, font: CardFont, size: number) => number;

const INK = "#111827", SOFT = "#374151", WHITE = "#ffffff", NIGHT = "#12161f";
const pt = (points: number) => points * 0.3528;

// ─── Couleurs : lisibles quelle que soit celle de la société ───
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const mix = (from: string, to: string, part: number) => {
  const end = channels(to);
  return `#${channels(from).map((c, i) => Math.round(c + (end[i] - c) * part).toString(16).padStart(2, "0")).join("")}`;
};
/** Rapproche une couleur du noir ou du blanc jusqu'à ce qu'elle se lise sur le fond. */
export function readable(color: string, background: string): string {
  const target = luminance(background) > 0.18 ? "#000000" : WHITE;
  for (let part = 0; part < 1; part += 0.05) { const c = mix(color, target, part); if (contrast(c, background) >= 4.5) return c; }
  return target;
}
/** Blanc ou encre ; sur un ton moyen où aucun des deux ne suffit, le noir. */
const onColor = (background: string) => [WHITE, INK].find((c) => contrast(c, background) >= 4.5) ?? "#000000";

// ─── Texte ───
type Row = { text?: string | null; size: number; font: CardFont; fill: string; gap?: number };

function wrap(text: string, width: number, fits: (line: string) => boolean): string[] {
  const lines = [""];
  for (const word of text.trim().split(/\s+/)) {
    const last = lines[lines.length - 1], joined = last ? `${last} ${word}` : word;
    if (fits(joined)) { lines[lines.length - 1] = joined; continue; }
    if (last) lines.push("");
    // Un mot plus large que la carte (e-mail, site) se coupe.
    for (const c of word) { if (lines[lines.length - 1] && !fits(lines[lines.length - 1] + c)) lines.push(""); lines[lines.length - 1] += c; }
  }
  return lines;
}

/** Place des lignes dans un cadre ; le texte se replie, puis rétrécit jusqu'à tenir. */
function block(rows: Row[], box: { x: number; y: number; w: number; h: number }, measure: Measure, place: "top" | "middle" | "bottom" = "top", center = false): Shape[] {
  const shown = rows.filter((r): r is Row & { text: string } => Boolean(r.text?.trim()));
  for (let scale = 1; ; scale -= 0.05) {
    const out: Extract<Shape, { kind: "text" }>[] = [];
    let height = 0;
    shown.forEach((row, i) => {
      const size = row.size * scale;
      if (i) height += (row.gap ?? 0) * scale;
      for (const text of wrap(row.text, box.w, (line) => measure(line, row.font, size) <= box.w)) {
        height += size * 1.25;
        out.push({ kind: "text", x: center ? box.x + box.w / 2 : box.x, y: height - size * 0.32, size, font: row.font, fill: row.fill, text, ...(center && { center }) });
      }
    });
    if (height <= box.h || scale <= 0.3) {
      const top = box.y + (place === "top" ? 0 : (box.h - height) / (place === "middle" ? 2 : 1));
      return out.map((t) => ({ ...t, y: t.y + top }));
    }
  }
}

/** Logo entier dans son cadre ; sur un fond coloré, une plaque blanche le garde lisible. */
function logo(ratio: number, box: { x: number; y: number; w: number; h: number }, plate: boolean): Shape[] {
  const pad = plate ? 2 : 0;
  const h = Math.min(box.h - 2 * pad, (box.w - 2 * pad) / ratio), w = h * ratio;
  const out: Shape[] = plate ? [{ kind: "box", x: box.x, y: box.y, w: w + 2 * pad, h: h + 2 * pad, r: 1.5, fill: WHITE }] : [];
  return [...out, { kind: "logo", x: box.x + pad, y: box.y + pad, w, h }];
}

/** Toujours sombre sur blanc, avec sa marge de quatre modules : un QR inversé ne se lit pas sur tous les téléphones. */
function qrCode(qr: QrModules, x: number, y: number, side: number): Shape[] {
  const cell = side / (qr.size + 8), out: Shape[] = [{ kind: "box", x, y, w: side, h: side, r: 1.5, fill: WHITE }];
  for (let row = 0; row < qr.size; row++) {
    for (let col = 0; col < qr.size; col++) {
      if (!qr.data[row * qr.size + col]) continue;
      let run = 1;
      while (col + run < qr.size && qr.data[row * qr.size + col + run]) run++;
      // Léger recouvrement vertical : sans lui, certains lecteurs PDF montrent un filet blanc entre les lignes.
      out.push({ kind: "box", x: x + (col + 4) * cell, y: y + (row + 4) * cell, w: run * cell, h: cell * 1.03, fill: "#000000" });
      col += run;
    }
  }
  return out;
}

const full = (fill: string, y = -CARD.bleed, h = CARD.height + 2 * CARD.bleed): Shape => ({ kind: "box", x: -CARD.bleed, y, w: CARD.width + 2 * CARD.bleed, h, fill });

export function designCard(card: BusinessCard, style: { template: CardTemplate; color: string; logoRatio: number | null; caption: string }, qr: QrModules, measure: Measure): CardFaces {
  const { template, color, logoRatio } = style;
  const site = card.website?.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  const background = template === "modern" ? color : template === "elegant" ? NIGHT : WHITE;
  const strong = template === "modern" ? onColor(color) : template === "elegant" ? WHITE : INK;
  const accent = template === "modern" ? strong : readable(color, background);
  const inside = CARD.width - 2 * SAFE;
  const contacts = (fill: string, gap: number): Row[] => [card.phone, card.email, card.address, site].map((text, i) => ({ text, size: pt(7), font: "body", fill, gap: i ? 0.4 : gap }));
  const strip = full(color, CARD.height - 2.5, 2.5 + CARD.bleed);

  let front: Shape[];
  if (template === "classic") {
    const top = logoRatio ? 22 : SAFE;
    front = [full(WHITE), strip, ...(logoRatio ? logo(logoRatio, { x: SAFE, y: SAFE, w: 40, h: 13 }, false) : []),
      ...block([
        { text: card.full_name, size: pt(14), font: "bold", fill: INK },
        { text: card.position, size: pt(8), font: "body", fill: SOFT, gap: 0.3 },
        { text: card.company, size: pt(8.5), font: "bold", fill: accent, gap: 0.8 },
        ...contacts(SOFT, 2),
      ], { x: SAFE, y: top, w: inside, h: 50 - top }, measure, "middle")];
  } else if (template === "modern") {
    const w = logoRatio ? 46 : inside;
    front = [full(WHITE), full(color, -CARD.bleed, 25 + CARD.bleed),
      ...block([{ text: card.full_name, size: pt(17), font: "bold", fill: strong }, { text: card.position, size: pt(9), font: "body", fill: strong, gap: 0.5 }], { x: SAFE, y: 5, w: inside, h: 17 }, measure, "middle"),
      ...block([{ text: card.company, size: pt(8.5), font: "bold", fill: readable(color, WHITE) }, ...contacts(SOFT, 1)], { x: SAFE, y: 28, w, h: 21 }, measure, "middle"),
      ...(logoRatio ? logo(logoRatio, { x: 55, y: 30, w: 24, h: 17 }, false) : [])];
  } else {
    front = [full(NIGHT),
      ...block([{ text: card.full_name, size: pt(17), font: "display", fill: WHITE }, { text: card.position, size: pt(8), font: "body", fill: accent, gap: 0.8 }], { x: SAFE, y: SAFE, w: inside, h: 19 }, measure, "bottom", true),
      { kind: "box", x: CARD.width / 2 - 7, y: 27.5, w: 14, h: 0.35, fill: accent },
      ...block([{ text: card.company, size: pt(8), font: "bold", fill: WHITE }, ...contacts("#d1d5db", 1)], { x: SAFE, y: 30, w: inside, h: 19 }, measure, "top", true)];
  }

  const side = 38, left = { x: SAFE, w: CARD.width - side - 2 * SAFE - 4 };
  const middle = template === "classic" ? (CARD.height - 2.5) / 2 : CARD.height / 2;
  const back: Shape[] = [full(background), ...(template === "classic" ? [strip] : []),
    ...(logoRatio ? logo(logoRatio, { ...left, y: middle - 18, h: 18 }, template !== "classic") : []),
    ...block([
      ...(logoRatio ? [] : [{ text: card.company, size: pt(12), font: template === "elegant" ? "display" : "bold", fill: template === "classic" ? accent : strong } as Row]),
      { text: style.caption, size: pt(7), font: "body", fill: template === "classic" ? SOFT : strong, gap: 2 },
      { text: site, size: pt(7), font: "bold", fill: accent, gap: 1 },
    ], logoRatio ? { ...left, y: middle + 3, h: 16 } : { ...left, y: middle - 18, h: 36 }, measure, logoRatio ? "top" : "middle"),
    ...qrCode(qr, CARD.width - side - SAFE, middle - side / 2, side)];
  return { front, back };
}

/** Planche A4 : dix cartes centrées. Le verso est inversé de gauche à droite, pour une feuille retournée sur son bord long. */
export const SHEET = { width: 210, height: 297, columns: 2, rows: 5 } as const;
export function sheetPositions(back = false): { x: number; y: number }[] {
  const left = (SHEET.width - SHEET.columns * CARD.width) / 2, top = (SHEET.height - SHEET.rows * CARD.height) / 2;
  return Array.from({ length: SHEET.columns * SHEET.rows }, (_, i) => {
    const column = i % SHEET.columns;
    return { x: left + (back ? SHEET.columns - 1 - column : column) * CARD.width, y: top + Math.floor(i / SHEET.columns) * CARD.height };
  });
}
