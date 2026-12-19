import Papa from "papaparse";
import { normalizeProductionQuantity, type ProductionContext } from "@/lib/production";

export const forecastColumns = ["source_ref", "site_code", "item_code", "need_date", "quantity"];
export const forecastMaxBytes = 8 * 1024 * 1024;
export const forecastMaxRows = 5000;

type Issue = { record?: number; code: "csv" | "headers" | "empty" | "limit" | "reference" | "duplicate" | "site" | "product" | "date" | "quantity" };
export type ForecastDemand = { site: string; product: string; date: string; quantity: string; unit: string; sources: { ref: string; quantity: string }[] };
type Demand = ForecastDemand;
type Preview = { issues: Issue[]; demands: Demand[] };

function validDate(value: string) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function previewProductionForecast(csv: string, context: ProductionContext): Preview {
  const parsed = Papa.parse<string[]>(csv, { skipEmptyLines: "greedy", delimitersToGuess: [",", ";", "\t"] });
  if (parsed.errors.length) return { issues: [{ code: "csv" }], demands: [] };
  const [header, ...records] = parsed.data;
  const columns = header?.map(name => name.trim()) ?? [];
  if (columns.length !== forecastColumns.length || !forecastColumns.every(name => columns.includes(name))) {
    return { issues: [{ code: "headers" }], demands: [] };
  }
  if (!records.length || records.length > forecastMaxRows) return { issues: [{ code: records.length ? "limit" : "empty" }], demands: [] };
  const sites = new Map(context.sites.filter(s => s.active).map(s => [s.code, s]));
  const items = new Map(context.items.filter(i => i.status === "active" && i.item_type === "stock" && i.unit_active !== false
    && ["manufactured", "mixed"].includes(i.procurement_mode)).map(i => [i.code, i]));
  const refs = new Set<string>();
  const groups = new Map<string, { demand: Demand; total: bigint }>();
  const issues: Issue[] = [];
  const indices = forecastColumns.map(name => columns.indexOf(name));
  for (const [index, values] of records.entries()) {
    const record = index + 1;
    if (values.length !== columns.length) { issues.push({ record, code: "csv" }); continue; }
    const [ref, siteCode, itemCode, date, rawQuantity] = indices.map(i => values[i].trim());
    const site = sites.get(siteCode);
    const item = items.get(itemCode);
    const quantity = normalizeProductionQuantity(rawQuantity);
    if (!ref) issues.push({ record, code: "reference" });
    else if (refs.has(ref)) issues.push({ record, code: "duplicate" });
    refs.add(ref);
    if (!site) issues.push({ record, code: "site" });
    if (!item) issues.push({ record, code: "product" });
    if (!validDate(date)) issues.push({ record, code: "date" });
    if (!quantity) issues.push({ record, code: "quantity" });
    if (issues.length || !site || !item || !quantity) continue;
    const key = JSON.stringify([site.id, item.id, date]);
    const group: { total: bigint; demand: Demand } = groups.get(key) ?? { total: BigInt(0), demand: { site: site.code, product: item.code, unit: item.unit, date, quantity: "", sources: [] } };
    const [integer, fraction = ""] = quantity.split(".");
    group.total += BigInt(integer + fraction.padEnd(9, "0"));
    group.demand.sources.push({ ref, quantity });
    groups.set(key, group);
  }
  if (issues.length) return { issues, demands: [] };
  const demands = Array.from(groups.values(), ({ demand, total }) => {
    const digits = total.toString().padStart(10, "0");
    const fraction = digits.slice(-9).replace(/0+$/, "");
    return { ...demand, quantity: digits.slice(0, -9) + (fraction ? "." + fraction : "") };
  });
  demands.sort((a, b) => a.date.localeCompare(b.date) || a.site.localeCompare(b.site) || a.product.localeCompare(b.product));
  return { issues: [], demands };
}
