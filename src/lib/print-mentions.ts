/**
 * Mentions imprimées sous les totaux d'une pièce de vente. Aucun texte légal n'est imposé : chaque société
 * saisit les siennes dans ses paramètres (Ventes : devis, commande, bon de livraison ; Comptes clients :
 * facture, avoir). Seuls les faits de la pièce sont ajoutés automatiquement (échéance du client, intérêts de
 * retard s'ils sont paramétrés, validité d'un devis).
 */

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";

/** Assemble les mentions non vides, une par ligne ; null si rien à imprimer. */
export function joinMentions(...parts: (string | null | undefined | false)[]): string | null {
  const kept = parts.map((p) => (typeof p === "string" ? p.trim() : "")).filter(Boolean);
  return kept.length ? kept.join("\n") : null;
}

const fr = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

/** Mentions d'une facture : délai du client, intérêts de retard de la société (si > 0), texte de la société. */
export function invoiceMentions(o: { paymentTerms?: number | null; lateInterestPct?: number | null; graceDays?: number | null; terms?: string | null }) {
  return joinMentions(
    o.paymentTerms ? tr("documents:print.payment_terms", { days: o.paymentTerms }) : null,
    o.lateInterestPct && o.lateInterestPct > 0
      ? (o.graceDays ? tr("documents:print.late_interest_after", { pct: fr(o.lateInterestPct), days: o.graceDays }) : tr("documents:print.late_interest", { pct: fr(o.lateInterestPct) }))
      : null,
    o.terms,
  );
}
