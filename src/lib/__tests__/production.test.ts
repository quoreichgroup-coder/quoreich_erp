import { afterEach, describe, expect, it } from "vitest";
import { normalizeProductionQuantity, formatProductionFraction, productionSiteToday } from "../production";
import { setFormatPreferences } from "../locale-format";

afterEach(() => setFormatPreferences("fr-FR"));

describe("exact production quantities", () => {
  it("preserves quantities above binary integer precision and the smallest supported decimals", () => {
    expect(normalizeProductionQuantity("9007199254740993,123456789")).toBe("9007199254740993.123456789");
    expect(normalizeProductionQuantity("0.000000001")).toBe("0.000000001");
    expect(normalizeProductionQuantity(" 12,50 ")).toBe("12.50");
  });
  it.each(["0", "0.000000000", "-1", "1e3", "NaN", "Infinity", "1.0000000001", "1000000000000000000", "1 000", "1,2.3"])
    ("refuses invalid or unsupported input %s", input => expect(normalizeProductionQuantity(input)).toBeNull());
  it("shows exact fractions without a rounded decimal approximation", () => {
    setFormatPreferences("en-GB");
    expect(formatProductionFraction("9007199254740993", "7")).toBe("9,007,199,254,740,993 / 7");
    expect(formatProductionFraction("1400", "1")).toBe("1,400");
  });
  it("uses the production site's calendar around a UTC date boundary", () => {
    const now = new Date("2027-01-01T00:30:00Z");
    expect(productionSiteToday("America/New_York", now)).toBe("2026-12-31");
    expect(productionSiteToday("Asia/Tokyo", now)).toBe("2027-01-01");
  });
  it("asks for an explicit date when the browser cannot resolve the site's timezone", () => {
    expect(productionSiteToday("Unsupported/Site", new Date("2027-01-01T00:30:00Z"))).toBe("");
  });
});
