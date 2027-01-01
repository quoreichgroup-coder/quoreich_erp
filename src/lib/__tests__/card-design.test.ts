import { describe, expect, it } from "vitest";
import { CARD, CARD_TEMPLATES, contrast, designCard, readable, sheetPositions, type Shape } from "@/lib/card-design";

const qr = { size: 3, data: [1, 1, 0, 0, 1, 0, 1, 0, 1] };
const measure = (text: string, _font: string, size: number) => text.length * size * 0.6;
const awa = { full_name: "Awa Diop", company: "Forages du Sahel", position: "Ingénieure", phone: "+226 70 00 00 00", email: "awa@exemple.invalid", address: "Kaya", website: "https://www.exemple.invalid/" };
const long = { full_name: "Marie-Antoinette Wendkuuni Ouédraogo-Compaoré de la Bobo", company: "Société burkinabè de forages, de pompes et de travaux miniers SARL", position: "Directrice commerciale adjointe chargée des grands comptes",
  phone: "+226 70 00 00 00", email: "marie-antoinette.wendkuuni.ouedraogo-compaore@societe-burkinabe.invalid", address: "Avenue de la Paix, secteur 15, 01 BP 1234 Ouagadougou 01, Burkina Faso", website: `https://${"a".repeat(80)}.invalid` };
const make = (card: typeof awa, template: (typeof CARD_TEMPLATES)[number], color = "#0062db", logoRatio: number | null = 2) => designCard(card, { template, color, logoRatio, caption: "Scannez" }, qr, measure);
const texts = (shapes: Shape[]) => shapes.filter((s) => s.kind === "text");
/** Dernier fond peint sous un point. */
const under = (shapes: Shape[], at: Shape, x: number, y: number) =>
  shapes.slice(0, shapes.indexOf(at)).filter((s) => s.kind === "box" && s.x <= x && s.x + s.w >= x && s.y <= y && s.y + s.h >= y).at(-1) as Extract<Shape, { kind: "box" }>;

describe.each(CARD_TEMPLATES)("modèle %s", (template) => {
  it.each([["courte", awa, 2], ["très longue", long, 2], ["logo tout en hauteur", awa, 0.2], ["sans logo", long, null]] as const)("carte %s : tout tient loin de la coupe, sans chevauchement", (_name, card, ratio) => {
    const { front, back } = make(card, template, "#0062db", ratio);
    for (const face of [front, back]) {
      for (const s of texts(face)) {
        const width = measure(s.text, s.font, s.size), left = s.center ? s.x - width / 2 : s.x;
        expect(left).toBeGreaterThanOrEqual(5.9);
        expect(left + width).toBeLessThanOrEqual(CARD.width - 5.9);
        expect(s.y - s.size * 0.75).toBeGreaterThanOrEqual(4);
        expect(s.y).toBeLessThanOrEqual(CARD.height - 4);
      }
      const lines = texts(face);
      lines.forEach((a, i) => lines.slice(i + 1).forEach((b) => expect(Math.abs(a.y - b.y), `${a.text} / ${b.text}`).toBeGreaterThan(Math.min(a.size, b.size) * 0.9)));
      const mark = face.find((s) => s.kind === "logo");
      if (mark) {
        expect(mark.w / mark.h).toBeCloseTo(ratio!);
        for (const s of lines) expect(s.y - s.size * 0.75 >= mark.y + mark.h || s.y <= mark.y || s.x >= mark.x + mark.w || s.x + measure(s.text, s.font, s.size) <= mark.x, s.text).toBe(true);
      }
    }
    expect(texts(front).map((s) => s.text).join("").replace(/\s/g, "")).toContain(card.email.replace(/\s/g, ""));
  });

  it.each(["#0062db", "#ffff00", "#ffffff", "#000000", "#ff8a51", "#808080"])("couleur %s : tout texte se lit sur son fond", (color) => {
    const { front, back } = make(awa, template, color);
    for (const face of [front, back]) for (const s of texts(face)) expect(contrast(s.fill, under(face, s, s.x, s.y).fill), s.text).toBeGreaterThanOrEqual(4.5);
  });

  it("le QR code est noir sur une plaque blanche, avec quatre modules de marge", () => {
    const { back } = make(awa, template);
    const plate = back.filter((s) => s.kind === "box" && s.w === 38 && s.h === 38)[0] as Extract<Shape, { kind: "box" }>;
    const cells = back.slice(back.indexOf(plate) + 1) as Extract<Shape, { kind: "box" }>[];
    expect(plate.fill).toBe("#ffffff");
    expect(cells).toHaveLength(4); // 2 modules voisins, puis 1, 1 et 1
    expect(cells.every((c) => c.fill === "#000000")).toBe(true);
    expect(cells[0].x - plate.x).toBeCloseTo((38 / 11) * 4);
  });

  it("le fond va jusqu'au bout de la marge de coupe", () => {
    for (const face of Object.values(make(awa, template))) expect(face[0]).toMatchObject({ x: -3, y: -3, w: 91, h: 61 });
  });
});

it("n'imprime que les informations données", () => {
  const { front } = make({ full_name: "Awa Diop", company: "Sahel" } as typeof awa, "classic", "#0062db", null);
  expect(texts(front).map((s) => s.text)).toEqual(["Awa Diop", "Sahel"]);
});

it("une couleur déjà lisible n'est pas changée", () => {
  expect(readable("#0062db", "#ffffff")).toBe("#0062db");
  expect(contrast(readable("#ffff00", "#ffffff"), "#ffffff")).toBeGreaterThanOrEqual(4.5);
});

it("planche A4 : dix cartes centrées, verso en miroir", () => {
  const front = sheetPositions(), back = sheetPositions(true);
  expect(front).toHaveLength(10);
  expect([front[0], front[9]]).toEqual([{ x: 20, y: 11 }, { x: 105, y: 231 }]);
  front.forEach((f, i) => expect(back[i]).toEqual({ x: 210 - f.x - CARD.width, y: f.y }));
});
