import { describe, expect, it } from "vitest";
import fr from "@/i18n/locales/fr/payables.json";
import en from "@/i18n/locales/en/payables.json";

/** Comptes fournisseurs (audit 55) : chaque clé « payables:… » appelée dans le code existe en français et en anglais. */
const sources = import.meta.glob<string>(["../../pages/AP*.tsx", "../../components/AP*.tsx", "../../pages/Suppliers.tsx", "../../components/SupplierAdvances.tsx", "../../components/SupplierReturns.tsx", "../../components/Withholding.tsx"], { eager: true, query: "?raw", import: "default" });
const lookup = (catalog: unknown, key: string) =>
  key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), catalog);

describe("catalogue Comptes clients", () => {
  const used = [...new Set(Object.values(sources).flatMap((src) => [...src.matchAll(/"payables:([\w.]+)"/g)].map((m) => m[1])))];

  it.each([["fr", fr], ["en", en]])("chaque clé utilisée existe en %s", (_lang, catalog) => {
    expect(used.length).toBeGreaterThan(40);
    expect(used.filter((key) => typeof (lookup(catalog, key) ?? lookup(catalog, `${key}_other`)) !== "string")).toEqual([]);
  });
});
