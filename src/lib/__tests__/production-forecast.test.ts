import { expect, it } from "vitest";
import { context } from "@/components/production/__tests__/fixtures";
import { forecastColumns, previewProductionForecast } from "../production-forecast";

const header = forecastColumns.join(";");
it("aggregates exact dated forecast quantities, retains sources and separates sites and products", () => {
  const catalog = context();
  catalog.sites.push({ ...catalog.sites[0], id: "s2", code: "S2" });
  const preview = previewProductionForecast([header, "r1;SITE;P;2028-02-29;9007199254740993,999999999",
    '"ref;2";SITE;P;2028-02-29;0.000000001', "r3;S2;P;2028-02-29;7", "r4;SITE;A;2028-02-29;3",
    "r5;SITE;P;2028-03-01;1"].join("\r\n"), catalog);
  expect(preview.issues).toEqual([]);
  expect(preview.demands).toHaveLength(4);
  expect(preview.demands).toContainEqual({ site: "SITE", product: "P", date: "2028-02-29", unit: "pièce", quantity: "9007199254740994",
    sources: [{ ref: "r1", quantity: "9007199254740993.999999999" }, { ref: "ref;2", quantity: "0.000000001" }] });
});
it("blocks the entire file on duplicate references, invalid dates or unavailable catalogue entries", () => {
  const catalog = context();
  catalog.items[1].unit_active = false;
  const preview = previewProductionForecast([header, "a;SITE;P;2027-01-01;1", "a;X;A;2027-02-29;0"].join("\n"), catalog);
  expect(preview.issues).toEqual(["duplicate", "site", "product", "date", "quantity"].map(code => ({ record: 2, code })));
  expect(preview.demands).toEqual([]);
});
it("accepts reordered headers and rejects malformed, extra or missing fields", () => {
  expect(previewProductionForecast("\uFEFFquantity,need_date,item_code,site_code,source_ref\n2,2027-03-01,P,SITE,x", context()).demands[0].quantity).toBe("2");
  for (const csv of [header, header.replace("source_ref", "quantity"), header + "\nx;SITE;P;2028-01-01", header + '\nx;SITE;P;2028-01-01;"3']) {
    expect(previewProductionForecast(csv, context()).issues.length).toBeGreaterThan(0);
  }
});
