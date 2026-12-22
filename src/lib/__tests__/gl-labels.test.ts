import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { entryStatusLabel, journalLabel, sourceLabel, statusLabel } from "@/lib/gl-labels";

const sansLibelle = (c: string) => ["fr", "en"].some((lng) => !i18n.getResource(lng, "common", `gl_labels.sources.${c}`));

describe("libellés du grand livre", () => {
  it("traduit les origines connues et signale les autres", () => {
    expect(sourceLabel("ap_credit_note")).toBe("Avoir fournisseur");
    expect(sourceLabel("year_end_result")).toBe("Détermination du résultat");
    expect(sourceLabel("payroll_advance")).toBe("Avance sur salaire");
    expect(sourceLabel("inconnue")).toBe("Autre origine (inconnue)");
    expect(sourceLabel(null)).toBe("—");
  });

  it("donne le journal avec son intitulé et le statut en français", () => {
    const journals = [{ code: "AC", label: "Journal des achats" }];
    expect(journalLabel("AC", journals)).toBe("AC — Journal des achats");
    expect(journalLabel("ZZ", journals)).toBe("ZZ");
    expect(journalLabel(null, journals)).toBe("—");
    expect(statusLabel("posted")).toBe("Comptabilisée");
  });

  it("couvre chaque origine que journal_for_source affecte à un journal", () => {
    // La dernière définition de journal_for_source(_source) fait foi : toute origine qu'elle nomme doit avoir un libellé.
    // V366 ajoute journal_for_source(_tenant, _source), qui lit les règles de la société puis retombe sur celle-ci.
    const signature = "FUNCTION public.journal_for_source(_source text)";
    const dir = join(process.cwd(), "services/api/src/main/resources/db/migration");
    const files = readdirSync(dir).filter((f) => /^V\d+__.*\.sql$/.test(f))
      .sort((a, b) => Number(a.match(/^V(\d+)/)![1]) - Number(b.match(/^V(\d+)/)![1]));
    const last = files.map((f) => readFileSync(join(dir, f), "utf8")).filter((s) => s.includes(signature)).at(-1)!;
    const body = last.slice(last.indexOf(signature));
    const codes = [...body.slice(0, body.indexOf("END")).matchAll(/WHEN '([a-z_]+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(10);
    expect(codes.filter(sansLibelle)).toEqual([]);
  });

  it("couvre chaque origine transférable au grand livre (gl_transfer_sources)", () => {
    const dir = join(process.cwd(), "services/api/src/main/resources/db/migration");
    const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    const codes = [...sql.matchAll(/INSERT INTO public\.gl_transfer_sources[^;]*;/g)].flatMap((m) => [...m[0].matchAll(/\(\s*'([a-z_]+)'/g)].map((c) => c[1]));
    expect(codes.length).toBeGreaterThan(20);
    expect([...new Set([...codes, "opening_balance", "vat_settlement"])].filter(sansLibelle)).toEqual([]);
  });

  it("suit la langue de l'utilisateur", async () => {
    await i18n.changeLanguage("en");
    try {
      expect(sourceLabel("vat_settlement")).toBe("VAT settlement");
      expect(entryStatusLabel({ status: "draft", approval_status: "submitted" })).toBe("To approve");
    } finally { await i18n.changeLanguage("fr"); }
  });
});
