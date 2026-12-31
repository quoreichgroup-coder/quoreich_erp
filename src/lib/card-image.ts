import type { BusinessCard } from "@/lib/vcard";

export function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const WIDTH = 1050, HEIGHT = 600, QR = 400, LEFT = 60, TEXT = WIDTH - QR - 3 * LEFT;

/** Carte au format 85 × 49 mm, prête à imprimer ou à envoyer : texte à gauche, QR à droite. */
export async function cardImage(card: BusinessCard, qr: string): Promise<Blob> {
  const code = new Image();
  code.src = qr;
  await Promise.all([code.decode(), document.fonts.ready]);
  const canvas = Object.assign(document.createElement("canvas"), { width: WIDTH, height: HEIGHT });
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, WIDTH, HEIGHT);
  g.fillStyle = "#0062db"; g.fillRect(0, 0, 18, HEIGHT);
  g.drawImage(code, WIDTH - QR - 45, (HEIGHT - QR) / 2, QR, QR);

  const rows: { text: string; size: number; weight: number; color: string; gap: number }[] = [
    { text: card.full_name, size: 46, weight: 700, color: "#111827", gap: 0 },
    ...(card.position ? [{ text: card.position, size: 27, weight: 400, color: "#374151", gap: 8 }] : []),
    ...(card.company ? [{ text: card.company, size: 30, weight: 600, color: "#0062db", gap: 14 }] : []),
    ...[card.phone, card.email, card.address, card.website].filter((v): v is string => Boolean(v)).map((text, i) => ({ text, size: 24, weight: 400, color: "#374151", gap: i ? 8 : 34 })),
  ];
  // Le texte se replie, puis rétrécit jusqu'à tenir dans la carte.
  let scale = 1, laid: { text: string; y: number; font: string; color: string }[] = [], height = 0;
  for (; scale > 0.3; scale -= 0.05) {
    laid = []; height = 0;
    for (const row of rows) {
      const size = row.size * scale;
      g.font = `${row.weight} ${size}px Montserrat, sans-serif`;
      height += row.gap * scale;
      for (const text of wrap(g, row.text)) { height += size * 1.25; laid.push({ text, y: height - size * 0.25, font: g.font, color: row.color }); }
    }
    if (height <= HEIGHT - 80) break;
  }
  const top = (HEIGHT - height) / 2;
  for (const { text, y, font, color } of laid) { g.font = font; g.fillStyle = color; g.fillText(text, LEFT, top + y); }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("canvas"))), "image/png"));
}

/** Coupe aux espaces, et dans un mot seulement s'il est plus large que la carte (e-mail, site). */
function wrap(g: CanvasRenderingContext2D, text: string): string[] {
  const lines: string[] = [""];
  for (const word of text.split(/\s+/)) {
    const last = lines[lines.length - 1], joined = last ? `${last} ${word}` : word;
    if (g.measureText(joined).width <= TEXT) { lines[lines.length - 1] = joined; continue; }
    if (last) lines.push("");
    for (const c of word) {
      if (g.measureText(lines[lines.length - 1] + c).width > TEXT) lines.push("");
      lines[lines.length - 1] += c;
    }
  }
  return lines;
}
