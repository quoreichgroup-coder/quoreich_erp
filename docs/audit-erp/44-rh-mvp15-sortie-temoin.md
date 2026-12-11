# RH / Paie — MVP-15, témoin technique de départ

**Date : 10 décembre 2026.** Référence au test automatisé `PayrollExitSettlementIT`; jeu de données synthétique, base de test isolée.

## Parcours couvert

- Référentiels de type/motif configurés; salarié fictif créé avec salaire mensuel établi selon 10 000 XOF par jour du mois de test.
- Congé de deux jours pris avant le départ, demandé puis approuvé par un autre acteur; le ledger revient à zéro. Aucun paiement de congé non pris n’est supposé.
- Mouvement de départ daté au 16 du mois, fin d’emploi au 15; l’auteur ne peut pas l’approuver. L’approbateur distinct décide; l’annuaire retourne le statut terminé.
- Cycle final du mois: salaire proratisé 150 000 XOF + prime conventionnelle fictive 20 000 − retenue fictive 3 000 = net 167 000 XOF; variables soumises avant calcul puis approuvées distinctement.
- Auteur refusé pour approbation du cycle; approbateur passe le précontrôle et approuve; paie comptabilisée, écriture équilibrée.
- Lot cash approuvé par un tiers, résultat payé enregistré et écriture de règlement équilibrée; solde nominatif passe à zéro. Un second lot pour la même dette est refusé. La ligne comptabilisée demeure immuable.

## Résultat automatisé

Commande : `scripts/dev/test-rh-mvp.ps1 -Tests PayrollExitSettlementIT -Log tmp/rh-mvp15-exit-settlement.log`. Résultat : `PayrollExitSettlementIT` 1/1, 55 tests unitaires, `BUILD SUCCESS` sous Java 25 / PostgreSQL 18.6 jetable.

## Ce que ce témoin n’atteste pas

Les paramètres de contribution et d’impôt sont volontairement nuls; la prime, la retenue et le salaire sont artificiels. Le scénario vérifie les workflows, les dates, les rôles, les montants arithmétiques et les écritures; il ne calcule ni indemnité légale/conventionnelle réelle ni indemnité compensatrice de congés. Aucun document réel, salarié réel, ROXGOLD SANGO ou site métier n’a été utilisé.

**Conclusion:** le circuit technique du dernier cycle et du paiement est couvert. MVP-15 reste en attente du cas témoin, des pièces, des règles d’indemnités et du visa d’une personne habilitée dans la société cible.