import { beforeEach, describe, expect, it, vi } from "vitest";
import type { jsPDF } from "jspdf";
import * as documents from "@/lib/document-pdf";
import type { DocumentPdf } from "@/lib/document-pdf";

type TextRecord = { page: number; text: string; x: number; y: number; bottom: number; left: number; right: number };
const rendered = vi.hoisted(() => ({ documents: [] as { pdf: jsPDF; text: TextRecord[]; saves: number; images: unknown[][] }[] }));
vi.mock("jspdf", async importOriginal => {
  const actual = await importOriginal<typeof import("jspdf")>();
  function PDF(...args: ConstructorParameters<typeof actual.jsPDF>) {
    const pdf = new actual.jsPDF(...args);
    const result = { pdf, text: [] as TextRecord[], saves: 0, images: [] as unknown[][] };
    const addImage = pdf.addImage.bind(pdf);
    pdf.addImage = ((...args: unknown[]) => { result.images.push(args); return (addImage as (...a: unknown[]) => jsPDF)(...args); }) as typeof pdf.addImage;
    const text = pdf.text.bind(pdf);
    pdf.text = ((...args: Parameters<typeof pdf.text>) => {
      const [content, x, y, options] = args;
      const lines = (Array.isArray(content) ? content : String(content).split("\n")).map(String);
      const width = Math.max(0, ...lines.map(line => pdf.getTextWidth(line)));
      const align = options && typeof options === "object" ? options.align : undefined;
      const left = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
      result.text.push({ page: pdf.getCurrentPageInfo().pageNumber, text: lines.join("\n"), x, y,
        bottom: y + (lines.length - 1) * pdf.getFontSize() * pdf.getLineHeightFactor(), left, right: left + width });
      return text(...args);
    }) as typeof pdf.text;
    pdf.save = (() => { result.saves++; return pdf; }) as typeof pdf.save;
    rendered.documents.push(result);
    return pdf;
  }
  return { ...actual, default: PDF };
});

beforeEach(() => { rendered.documents.length = 0; });

function fixture(orientation: "portrait" | "landscape"): DocumentPdf {
  return {
    title: "Facture de contrôle FAC-TEST-0001", fileName: "controle.pdf", orientation,
    company: { name: "Entreprise de contrôle", legal_name: "Société de distribution et de maintenance des équipements industriels",
      address: "Adresse complète de la société émettrice", rccm: "TEST-RCCM", tax_id: "TEST-IFU", tax_regime: "Régime configuré", tax_office: "Service configuré",
      bank_details: "Banque de démonstration - compte réservé aux essais" },
    header: [["Client", "Client de démonstration"], ["Référence", "FAC-TEST-0001"], ["Date", "28/11/2026"], ["Devise", "EUR"]],
    columns: [{ label: "Désignation" }, { label: "Qté", align: "right" }, { label: "Prix unitaire", align: "right" }, { label: "Montant", align: "right" }],
    rows: Array.from({ length: 60 }, (_, i) => [`Équipement ${i + 1} - maintenance, installation et documentation de réception avec désignation détaillée.`, "1", "125,00", "125,00"]),
    footer: [["Total HT", "7 500,00 EUR"], ["TVA", "1 350,00 EUR"], ["Total TTC", "8 850,00 EUR", true]], currency: "EUR",
    taxSummary: [{ label: "TVA 18 %", base: "7 500,00 EUR", amount: "1 350,00 EUR" }],
    notes: "Conditions et observations à conserver intégralement. ".repeat(100) + "FINOBSERVATIONS",
    signatures: ["Établi par", "Contrôlé par", "Approuvé par", "Réceptionné par"],
  };
}

describe("mise en page des documents réels", () => {
  it("conserve toutes les taxes et les totaux longs quand le récapitulatif change de page", async () => {
    const source = fixture("landscape");
    source.notes = undefined;
    source.taxSummary = Array.from({ length: 35 }, (_, i) => ({ label: `Taxe distincte ${i + 1}`, base: "7 500,00 EUR", amount: "1 350,00 EUR" }));
    source.footer = [["Total des opérations comprenant les frais et les remises du document", "123 456 789 012,99 EUR", true]];
    await documents.createDocumentPDFBlob(source);
    const result = rendered.documents[0];
    const text = result.text.map(record => record.text).join("\n");
    expect(text).toContain("Taxe distincte 35");
    expect(text).toContain("123 456 789 012,99 EUR");
    for (const record of result.text.filter(record => !record.text.includes("Édité avec QERP") && !/^Page \d/.test(record.text))) {
      expect(record.bottom, `${record.text} p${record.page}`).toBeLessThanOrEqual(result.pdf.internal.pageSize.getHeight() - 45);
    }
  });

  it("produit un Blob pour l’aperçu sans déclencher le téléchargement", async () => {
    const create = (documents as typeof documents & { createDocumentPDFBlob?: (d: DocumentPdf) => Promise<Blob> }).createDocumentPDFBlob;
    expect(create).toBeTypeOf("function");
    const result = await create!(fixture("portrait"));
    expect(result.type).toBe("application/pdf");
    expect(result.size).toBeGreaterThan(1000);
    expect(rendered.documents[0].saves).toBe(0);
  });

  it.each(["portrait", "landscape"] as const)("garde les notes et signatures dans les pages %s et identifie les continuations", async orientation => {
    const source = fixture(orientation);
    expect(await documents.printDocumentPDF(source)).toBe(true);
    const result = rendered.documents[0];
    const width = result.pdf.internal.pageSize.getWidth();
    const height = result.pdf.internal.pageSize.getHeight();
    const body = result.text.filter(record => !/^Page \d+\s*\//.test(record.text)
      && !record.text.includes("document édité par") && !record.text.includes("Édité avec QERP"));
    expect(body.map(record => record.text).join("\n")).toContain("FINOBSERVATIONS");
    expect(body.map(record => record.text).join("\n")).toContain("Arrêté le présent document");
    for (const label of source.signatures!) expect(body.some(record => record.text.includes(label))).toBe(true);
    for (const record of body) {
      expect(record.y, `${record.text.slice(0, 65)} p${record.page}`).toBeGreaterThanOrEqual(20);
      expect(record.bottom, `${record.text.slice(0, 65)} p${record.page}`).toBeLessThanOrEqual(height - 45);
      expect(record.left, record.text.slice(0, 65)).toBeGreaterThanOrEqual(35);
      expect(record.right, record.text.slice(0, 65)).toBeLessThanOrEqual(width - 35);
    }
    expect(result.pdf.getNumberOfPages()).toBeGreaterThan(1);
    for (let page = 2; page <= result.pdf.getNumberOfPages(); page++) {
      expect(result.text.some(record => record.page === page && record.y < 90 && record.text.includes("FAC-TEST-0001")), `Référence en tête p${page}`).toBe(true);
    }
    expect(result.saves).toBe(1);
  });

  // V331 : logo PNG 1 × 1 pixel, imprimé en tête, l'identité passe dessous ; une image illisible n'empêche pas l'édition.
  const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  it("imprime le logo de la société au-dessus de son identité", async () => {
    const source = fixture("portrait");
    source.company = { ...source.company!, logo: LOGO };
    await documents.createDocumentPDFBlob(source);
    const result = rendered.documents[0];
    expect(result.images).toHaveLength(1);
    const [, , x, y, , height] = result.images[0] as [string, string, number, number, number, number];
    expect(x).toBe(40);
    const name = result.text.find(record => record.page === 1 && record.text.includes("Société de distribution"));
    expect(name!.y).toBeGreaterThan(y + height);
  });

  it("édite la pièce sans logo quand l'image est illisible", async () => {
    const source = fixture("portrait");
    source.company = { ...source.company!, logo: "data:image/png;base64,AAAA" };
    const blob = await documents.createDocumentPDFBlob(source);
    expect(blob.type).toBe("application/pdf");
    expect(rendered.documents[0].images).toHaveLength(0);
  });
});
