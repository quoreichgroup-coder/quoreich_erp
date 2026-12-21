import { describe, expect, it } from "vitest";
import fr from "@/i18n/locales/fr/treasury.json";
import en from "@/i18n/locales/en/treasury.json";
import { i18n } from "@/i18n";
import { KIND_LABEL, SOURCE_LABEL, validateTreasuryAccount } from "@/lib/treasury-accounts";

/** Trésorerie (audit 53) : chaque clé « treasury:… » appelée dans le code existe en français et en anglais. */
const sources = import.meta.glob<string>(
  ["../../pages/Treasury*.tsx", "../../components/Treasury*.tsx", "../../components/{BankReconciliation,CashForecastPanel,StatementRulesPanel}.tsx",
    "../../lib/{treasury-*,bank-statement}.ts", "../../hooks/use-{treasury-*,bank-reconciliation,statement-rules}.ts"],
  { eager: true, query: "?raw", import: "default" },
);
const lookup = (catalog: unknown, key: string) =>
  key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), catalog);

describe("catalogue Trésorerie", () => {
  const used = [...new Set(Object.values(sources).flatMap((src) => [...src.matchAll(/"treasury:([\w.]+)"/g)].map((m) => m[1])))];

  it.each([["fr", fr], ["en", en]])("chaque clé utilisée existe en %s", (_lang, catalog) => {
    expect(used.length).toBeGreaterThan(100);
    expect(used.filter((key) => typeof (lookup(catalog, key) ?? lookup(catalog, `${key}_other`)) !== "string")).toEqual([]);
  });

  it("les libellés et messages suivent la langue courante", async () => {
    const wrong = () => validateTreasuryAccount({ name: "Cash", account_type: "cash", gl_code: "5211", currency: "XOF" }, ["57"]);
    try {
      await i18n.changeLanguage("en");
      expect([KIND_LABEL.bank, SOURCE_LABEL.transfer]).toEqual(["Bank", "Internal transfer"]);
      expect(wrong()).toBe("GL account 5211: a “Cash” account expects an account 57x.");
    } finally {
      await i18n.changeLanguage("fr");
    }
    expect([KIND_LABEL.bank, SOURCE_LABEL.transfer]).toEqual(["Banque", "Virement interne"]);
    expect(wrong()).toContain("57x");
  });
});
