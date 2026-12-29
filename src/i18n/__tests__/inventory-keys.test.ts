import { describe, expect, it } from "vitest";
import fr from "@/i18n/locales/fr/inventory.json";
import en from "@/i18n/locales/en/inventory.json";

/** Stocks (audit 74, lot F) : chaque clé « inventory:… » appelée dans le code existe en français et en anglais. */
const sources = import.meta.glob<string>(["../../pages/Inventory*.tsx", "../../components/**/*.tsx", "../../hooks/*.ts", "../../lib/*.ts"], { eager: true, query: "?raw", import: "default" });
const lookup = (catalog: unknown, key: string) =>
  key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), catalog);

describe("catalogue Stocks", () => {
  const used = [...new Set(Object.values(sources).flatMap((src) => [...src.matchAll(/"inventory:([\w.]+)"/g)].map((m) => m[1])))];

  it.each([["fr", fr], ["en", en]])("chaque clé utilisée existe en %s", (_lang, catalog) => {
    expect(used.length).toBeGreaterThan(400);
    expect(used.filter((key) => typeof (lookup(catalog, key) ?? lookup(catalog, `${key}_other`)) !== "string")).toEqual([]);
  });
});
