import { describe, expect, it } from "vitest";
import fr from "@/i18n/locales/fr/gl.json";
import en from "@/i18n/locales/en/gl.json";
import { i18n, tr } from "@/i18n";
import { roleLabel } from "@/lib/accounting-setup";

/**
 * Grand livre (audit 48, G-14) : chaque clé « gl:… » appelée dans les écrans du grand livre existe en français et en
 * anglais. Une clé absente s'afficherait telle quelle (« gl:control.x ») au lieu du texte.
 */
const sources = import.meta.glob<string>(
  ["../../pages/JournalEntries.tsx", "../../pages/GL*.tsx", "../../pages/ChartFrameworks.tsx", "../../components/Gl*.tsx",
    "../../components/GL*.tsx", "../../components/Chart*.tsx", "../../components/Account*.tsx", "../../hooks/use-account-codes.ts", "../../components/RecentTransactions.tsx", "../../components/AnnexNotesPanel.tsx",
    "../../components/FinancialStatementPanel.tsx", "../../components/JournalEntryApproval.tsx", "../../components/StatementDrilldown.tsx",
    "../../components/PostingAccountsPanel.tsx", "../../hooks/use-accounting-setup.ts", "../../pages/Index.tsx"],
  { eager: true, query: "?raw", import: "default" },
);

const lookup = (catalog: unknown, key: string) =>
  key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), catalog);

describe("catalogue Grand livre", () => {
  const used = [...new Set(Object.values(sources).flatMap((src) => [...src.matchAll(/"gl:([\w.]+)"/g)].map((m) => m[1])))];

  it("trouve les appels de traduction du module", () => {
    expect(used.length).toBeGreaterThan(1000);
  });

  it.each([["fr", fr], ["en", en]])("chaque clé utilisée existe en %s", (_lang, catalog) => {
    expect(used.filter((key) => typeof (lookup(catalog, key) ?? lookup(catalog, `${key}_other`)) !== "string")).toEqual([]);
  });

  it.each([["fr", fr], ["en", en]])("clés construites à l'exécution (déclaration de TVA, catégories) présentes en %s", (_lang, catalog) => {
    const dynamic = [
      ...["ar_invoice", "ar_credit_note", "ap_invoice", "ap_credit_note", "expense_report"].map((o) => `vat.origin.${o}`),
      ...["output", "input", "mixed"].map((s) => `vat.side.${s}`),
      ...["tva_collectee", "tva_deductible", "credit_anterieur", "tva_due", "credit_a_reporter"].map((k) => `vat.${k}`),
      ...["assets", "liabilities", "equity", "revenue", "expenses"].map((c) => `master_data.category.${c}`),
    ];
    expect(dynamic.filter((key) => typeof lookup(catalog, key) !== "string")).toEqual([]);
  });

  it("les libellés suivent la langue courante", async () => {
    try {
      await i18n.changeLanguage("en");
      expect(tr("gl:master_data.category.assets")).toBe("Assets");
      expect(roleLabel({ roleCode: "BANK", label: "Banque" })).toBe("Bank");
      // Un rôle ajouté par une migration sans traduction garde le libellé de la base, jamais une clé brute.
      expect(roleLabel({ roleCode: "ROLE_FUTUR", label: "Rôle futur" })).toBe("Rôle futur");
      expect(tr("gl:books.balance_generale_period", { period: "2026" })).toBe("Trial balance 2026");
    } finally {
      await i18n.changeLanguage("fr");
    }
    expect(tr("gl:master_data.category.assets")).toBe("Actif");
  });
});
