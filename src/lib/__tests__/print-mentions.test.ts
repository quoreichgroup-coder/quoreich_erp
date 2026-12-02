import { describe, expect, it } from "vitest";
import { invoiceMentions, joinMentions } from "@/lib/print-mentions";

describe("mentions imprimées", () => {
  it("n'imprime rien quand la société n'a rien paramétré", () => {
    expect(joinMentions(null, "  ", undefined, false)).toBeNull();
    expect(invoiceMentions({})).toBeNull();
  });

  it("facture : délai du client, intérêts paramétrés et texte de la société, dans cet ordre", () => {
    expect(invoiceMentions({ paymentTerms: 30, lateInterestPct: 1.5, graceDays: 5, terms: "Escompte pour paiement anticipé : néant." })).toBe(
      "Conditions de paiement : 30 jours à compter de la date de facture.\n"
      + "Intérêts de retard : 1,5 % au-delà de 5 jours après l'échéance.\n"
      + "Escompte pour paiement anticipé : néant.");
  });

  it("un taux d'intérêt nul n'est pas imprimé", () => {
    expect(invoiceMentions({ paymentTerms: 30, lateInterestPct: 0 })).toBe("Conditions de paiement : 30 jours à compter de la date de facture.");
  });
});
