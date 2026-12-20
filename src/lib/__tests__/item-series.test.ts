import { describe, expect, it } from "vitest";
import { formatByCategory, seriesCode, seriesFormatIssue } from "@/lib/item-series";

describe("codes articles structurés (V374)", () => {
  it("valide le format comme la base", () => {
    expect(seriesFormatIssue("")).toBeNull();
    expect(seriesFormatIssue("{cat}-{SEQ4}")).toBeNull();
    expect(seriesFormatIssue("{PREFIX}{CAT}/{SEQ15}")).toBeNull();
    expect(seriesFormatIssue("{FAMILLE}-{SEQ4}")).toBe("syntax");
    expect(seriesFormatIssue("{CAT} {SEQ4}")).toBe("syntax");
    expect(seriesFormatIssue("{SEQ16}")).toBe("syntax");
    expect(seriesFormatIssue("{CAT}-A")).toBe("sequence");
    expect(seriesFormatIssue("{SEQ2}{SEQ3}")).toBe("sequence");
  });

  it("produit le code de l'aperçu", () => {
    expect(seriesCode({ prefix: "ART-", width: 6 }, 27)).toBe("ART-000027");
    expect(seriesCode({ prefix: "M", width: 6, format: "{CAT}-{SEQ4}" }, 1, "qui")).toBe("QUI-0001");
    expect(seriesCode({ prefix: "M", width: 6, format: "{PREFIX}{CAT}{SEQ3}" }, 12, "ELC")).toBe("MELC012");
    expect(formatByCategory("{cat}-{SEQ4}")).toBe(true);
    expect(formatByCategory(null)).toBe(false);
  });
});
