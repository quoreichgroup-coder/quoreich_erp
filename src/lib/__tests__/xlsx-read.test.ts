import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import en from "@/i18n/locales/en/documents.json";
import fr from "@/i18n/locales/fr/documents.json";
import { buildXlsx, readXlsx } from "@/lib/xlsx";
import { readWorkbook } from "@/lib/xlsx-read";

const source = readFileSync("src/lib/xlsx.ts", "utf8");
const invalid = () => new Uint8Array(40).buffer;

describe("refus de lecture d'un classeur", () => {
  afterEach(async () => { await i18n.changeLanguage("fr"); });

  it("garde xlsx.ts sans i18n, avec un code et un message par défaut égal au catalogue français", async () => {
    expect(source).not.toMatch(/^import /m);
    const errors = [...source.matchAll(/new XlsxError\("(\w+)", "([^"]+)"\)/g)];
    expect(errors.length + 1).toBe(Object.keys(fr.xlsx).length);
    for (const [, code, message] of errors) {
      expect(fr.xlsx[code as keyof typeof fr.xlsx]).toBe(message);
      expect(en.xlsx[code as keyof typeof en.xlsx]).toBeTruthy();
    }
    await expect(readXlsx(invalid())).rejects.toMatchObject({ code: "unreadable_archive", message: fr.xlsx.unreadable_archive });
  });

  it("traduit le refus pour l'écran et rend les mêmes lignes qu'une lecture directe", async () => {
    await expect(readWorkbook(invalid())).rejects.toThrow(fr.xlsx.unreadable_archive);
    await i18n.changeLanguage("en");
    await expect(readWorkbook(invalid())).rejects.toThrow(en.xlsx.unreadable_archive);
    const bytes = buildXlsx([{ a: "x" }], [{ key: "a", header: "A" }]).slice().buffer;
    expect((await readWorkbook(bytes)).records).toEqual([{ A: "x" }]);
  });
});
