import { describe, expect, it } from "vitest";
import { groupByModule, previewNumber, seriesIssue, type NumberingSeries } from "@/lib/numbering";

const d = new Date(2041, 2, 10); // 10 mars 2041

describe("aperçu du prochain numéro (même règle que next_document_number)", () => {
  it("remplace l'année et complète le numéro par des zéros", () => {
    expect(previewNumber("BT-", "BT-YYYY-#####", 12, d)).toBe("BT-2041-00012");
  });
  it("jeton PREFIX sans tiret final, année courte et mois", () => {
    expect(previewNumber("NDF-", "PREFIX-YYMM-###", 1, d)).toBe("NDF-4103-001");
  });
  it("un numéro plus long que les # n'est pas tronqué ; sans # il est ajouté à la fin", () => {
    expect(previewNumber("X", "X-##", 1234, d)).toBe("X-1234");
    expect(previewNumber("X", "X-YYYY-", 7, d)).toBe("X-2041-7");
  });
});

describe("contrôles du format (mêmes contraintes que la base)", () => {
  it("accepte les formats cohérents avec la remise à zéro", () => {
    expect(seriesIssue("BT-YYYY-#####", "yearly")).toBeNull();
    expect(seriesIssue("BT-YYYYMM-###", "monthly")).toBeNull();
    expect(seriesIssue("BT-#####", "never")).toBeNull();
  });
  it("refuse l'année absente, le mois absent et le format sans #", () => {
    expect(seriesIssue("BT-#####", "yearly")).toMatch(/année/);
    expect(seriesIssue("BT-YYYY-#####", "monthly")).toMatch(/mois/);
    expect(seriesIssue("BT-YYYY", "yearly")).toMatch(/#/);
  });
});

describe("regroupement par module", () => {
  const row = (doc_type: string, module: string, sort_order: number): NumberingSeries => ({
    doc_type, module, label: doc_type, sort_order, series_id: null, configured: false,
    prefix: "", format: "#", reset_frequency: "never", next_number: 1,
  });
  it("garde l'ordre du catalogue et un groupe par module", () => {
    const g = groupByModule([row("stock_adjustment", "Inventory", 51), row("invoice", "AR", 10), row("stock_transfer", "Inventory", 50)]);
    expect(g.map((x) => x.module)).toEqual(["AR", "Inventory"]);
    expect(g[1].rows.map((r) => r.doc_type)).toEqual(["stock_transfer", "stock_adjustment"]);
  });
});
