import { describe, expect, it } from "vitest";
import fr from "@/i18n/locales/fr/receivables.json";
import en from "@/i18n/locales/en/receivables.json";

/** Comptes clients (audit 54) : chaque clé « receivables:… » appelée dans le code existe en français et en anglais. */
const sources = import.meta.glob<string>(["../../pages/AR*.tsx", "../../components/AR*.tsx"], { eager: true, query: "?raw", import: "default" });
const lookup = (catalog: unknown, key: string) =>
  key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), catalog);

describe("catalogue Comptes clients", () => {
  const used = [...new Set(Object.values(sources).flatMap((src) => [...src.matchAll(/"receivables:([\w.]+)"/g)].map((m) => m[1])))];

  it.each([["fr", fr], ["en", en]])("chaque clé utilisée existe en %s", (_lang, catalog) => {
    expect(used.length).toBeGreaterThan(40);
    expect(used.filter((key) => typeof (lookup(catalog, key) ?? lookup(catalog, `${key}_other`)) !== "string")).toEqual([]);
  });
});
