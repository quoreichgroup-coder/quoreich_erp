import { describe, expect, it } from "vitest";
import { codeFromScan } from "@/lib/maintenance";
import { LABEL_SHEET, labelPositions, labelUrl } from "@/lib/maintenance-labels";

describe("maintenance : étiquettes QR des équipements", () => {
  it("encode le lien de la fiche, que l'écran Identifier sait relire", () => {
    const url = labelUrl("https://erp.exemple.bf/", "EQ 12/é");
    expect(url).toBe("https://erp.exemple.bf/maintenance/master-data?code=EQ%2012%2F%C3%A9");
    expect(codeFromScan(url)).toBe("EQ 12/é");
  });

  it("range 24 étiquettes par page A4, grille centrée", () => {
    const p = labelPositions(26);
    expect(p).toHaveLength(26);
    expect(p[0]).toEqual({ page: 0, x: 0, y: 0.5 });
    expect(p[2]).toEqual({ page: 0, x: 140, y: 0.5 });
    expect(p[3]).toEqual({ page: 0, x: 0, y: 37.5 });
    expect(p[23].page).toBe(0);
    expect(p[24]).toEqual({ page: 1, x: 0, y: 0.5 });
    expect(Math.max(...p.map((q) => q.x)) + LABEL_SHEET.width).toBeLessThanOrEqual(LABEL_SHEET.pageWidth);
    expect(Math.max(...p.map((q) => q.y)) + LABEL_SHEET.height).toBeLessThanOrEqual(LABEL_SHEET.pageHeight);
    expect(labelPositions(0)).toEqual([]);
  });
});
