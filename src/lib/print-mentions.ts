/**
 * Mentions imprimées sous les totaux d'une pièce de vente. Aucun texte légal n'est imposé : chaque société
 * saisit les siennes dans ses paramètres (Ventes : devis, commande, bon de livraison ; Comptes clients :
 * facture, avoir). Seuls les faits de la pièce sont ajoutés automatiquement (échéance du client, intérêts de
 * retard s'ils sont paramétrés, validité d'un devis).
 */

/** Assemble les mentions non vides, une par ligne ; null si rien à imprimer. */
export function joinMentions(...parts: (string | null | undefined | false)[]): string | null {
  const kept = parts.map((p) => (typeof p === "string" ? p.trim() : "")).filter(Boolean);
  return kept.length ? kept.join("\n") : null;
}

const fr = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });

/** Mentions d'une facture : délai du client, intérêts de retard de la société (si > 0), texte de la société. */
export function invoiceMentions(o: { paymentTerms?: number | null; lateInterestPct?: number | null; graceDays?: number | null; terms?: string | null }) {
  return joinMentions(
    o.paymentTerms ? `Conditions de paiement : ${o.paymentTerms} jours à compter de la date de facture.` : null,
    o.lateInterestPct && o.lateInterestPct > 0
      ? `Intérêts de retard : ${fr(o.lateInterestPct)} % ${o.graceDays ? `au-delà de ${o.graceDays} jours après l'échéance` : "à compter de l'échéance"}.`
      : null,
    o.terms,
  );
}
