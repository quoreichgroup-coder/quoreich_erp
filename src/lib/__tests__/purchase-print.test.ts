import { describe, expect, it } from "vitest";
import { DEFAULT_SIGNATURES, printNotes, printSignatures, signatureIssues } from "@/lib/purchase-print";

describe("impression des pièces d'achat (V160)", () => {
  it("sans réglages, prend les libellés par défaut de la migration", () => {
    expect(printSignatures(null, "po")).toEqual(DEFAULT_SIGNATURES.po);
  });
  it("suit les libellés de la société et ignore les cases vides", () => {
    expect(printSignatures({ print_signatures: true, po_signatures: ["Acheteur", " ", "Directeur"] }, "po")).toEqual(["Acheteur", "Directeur"]);
  });
  it("aucun cadre quand l'impression des signatures est désactivée ou la liste vide", () => {
    expect(printSignatures({ print_signatures: false, po_signatures: ["Acheteur"] }, "po")).toBeUndefined();
    expect(printSignatures({ print_signatures: true, po_signatures: [] }, "po")).toBeUndefined();
  });
  it("met les notes de la pièce avant les mentions de la société", () => {
    expect(printNotes({ print_po_terms: "Livraison au magasin central." }, "po", "Urgent")).toBe("Urgent\nLivraison au magasin central.");
    expect(printNotes(null, "po", null, " ")).toBeNull();
    expect(printNotes({ print_po_terms: "x" }, "import_file")).toBeNull();
  });
  it("contrôle les libellés comme la base", () => {
    expect(signatureIssues(["a", "b", "c", "d", "e"])).toMatch(/quatre/);
    expect(signatureIssues(["a", ""])).toMatch(/vide/);
    expect(signatureIssues(["x".repeat(61)])).toMatch(/60/);
    expect(signatureIssues(["Acheteur"])).toBeNull();
  });
});
