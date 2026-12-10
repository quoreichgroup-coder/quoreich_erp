import { describe, expect, it } from "vitest";
import { arreteEnLettres, montantEnLettres } from "@/lib/document-pdf";

describe("montant arrêté en lettres", () => {
  it.each([
    [0, "zéro"],
    [1, "un"],
    [21, "vingt-et-un"],
    [71, "soixante-et-onze"],
    [80, "quatre-vingts"],
    [81, "quatre-vingt-un"],
    [99, "quatre-vingt-dix-neuf"],
    [100, "cent"],
    [200, "deux cents"],
    [250, "deux cent cinquante"],
    [1000, "mille"],
    [200000, "deux cent mille"],
    [168000, "cent soixante-huit mille"],
    [1250300, "un million deux cent cinquante mille trois cents"],
    [2000000, "deux millions"],
  ])("%d → %s", (n, attendu) => {
    expect(montantEnLettres(n)).toBe(attendu);
  });
});

describe("montant arrêté dans la devise du document", () => {
  it("« vingt » reste invariable devant mille", () => {
    expect(montantEnLettres(80_000)).toBe("quatre-vingt mille");
    expect(montantEnLettres(280_000)).toBe("deux cent quatre-vingt mille");
  });
  it.each([
    [1_457_000, "XOF", "un million quatre cent cinquante-sept mille francs CFA"],
    [1_456.49, "USD", "mille quatre cent cinquante-six dollars des États-Unis et quarante-neuf cents"],
    [1_456.49, "EUR", "mille quatre cent cinquante-six euros et quarante-neuf centimes"],
    [1_000, "EUR", "mille euros"],
    [2_000_000, "XOF", "deux millions de francs CFA"],
    [0.5, "EUR", "zéro euro et cinquante centimes"],
    [1, "USD", "un dollar des États-Unis"],
    [12.3, "GBP", "douze livres sterling et trente pence"],
  ])("%d %s → %s", (n, devise, attendu) => {
    expect(arreteEnLettres(n, devise)).toBe(attendu);
  });
});
