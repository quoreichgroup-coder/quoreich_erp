import { describe, expect, it } from "vitest";
import fr from "@/i18n/locales/fr/maintenance.json";
import en from "@/i18n/locales/en/maintenance.json";
import { i18n } from "@/i18n";
import { ORDER_STATUS_LABEL, conflictText, timeModelText } from "@/lib/maintenance";

/**
 * Module Maintenance (audit 47, EAM-3) : chaque clé « maintenance:… » appelée dans le code existe en français et en
 * anglais. Une clé absente s'afficherait telle quelle (« maintenance:transactions.x ») au lieu du texte.
 */
const sources = import.meta.glob<string>(
  ["../../components/maintenance/*.tsx", "../../pages/Maintenance*.tsx", "../../lib/maintenance*.ts", "../../hooks/use-maintenance.ts"],
  { eager: true, query: "?raw", import: "default" },
);

const lookup = (catalog: unknown, key: string) =>
  key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), catalog);

describe("catalogue Maintenance", () => {
  const used = [...new Set(Object.values(sources).flatMap((src) => [...src.matchAll(/"maintenance:([\w.]+)"/g)].map((m) => m[1])))];

  it("trouve les appels de traduction du module", () => {
    expect(used.length).toBeGreaterThan(500);
  });

  it.each([["fr", fr], ["en", en]])("chaque clé utilisée existe en %s", (_lang, catalog) => {
    expect(used.filter((key) => typeof lookup(catalog, key) !== "string")).toEqual([]);
  });

  it("les tables de libellés et messages suivent la langue courante", async () => {
    try {
      await i18n.changeLanguage("en");
      expect(ORDER_STATUS_LABEL.draft).toBe("Draft");
      expect(timeModelText("calendar", "PROD", 8)).toBe("Calendar PROD, 8 h per working day");
      expect(conflictText({ kind: "shutdown_missing", order_number: "OT-1" } as never)).toBe(
        "Order OT-1: it requires a shutdown, attach it to a planned shutdown");
    } finally {
      await i18n.changeLanguage("fr");
    }
    expect(ORDER_STATUS_LABEL.draft).toBe("Brouillon");
  });
});
