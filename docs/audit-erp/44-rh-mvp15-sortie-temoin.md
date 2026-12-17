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
## Complément du 16 décembre 2026 : solde de tout compte calculé (V326)

Référence : `PayrollExitPayoutIT` (jeu synthétique, taux fictifs « TEST ONLY »). Méthode alignée sur SAP HCM (règle d'indemnité par pays : assiette, barème d'ancienneté, motif de sortie) et Sage Paie & RH (indemnité compensatrice de congés au plus favorable du maintien de salaire et du dixième).

- **Règles de sortie par société** (Paramètres RH → « Sortie des salariés »), sans aucune valeur pré-remplie : rubrique et nombre de jours par mois de l'indemnité de congés, types de congés payés à la sortie, méthode (maintien, ou le plus favorable du maintien et du dixième sur une période de référence), rubrique, assiette (moyenne du brut des N derniers mois de paie comptabilisée) et barème d'ancienneté de l'indemnité de départ (tranches contiguës, % de l'assiette par année), motifs de sortie qui ouvrent droit. Texte de référence et date d'effet obligatoires.
- **Validation par une seconde personne** habilitée à approuver la paie, jamais l'auteur ; toute modification efface la validation ; sans validation ou avant la date d'effet, aucun solde n'est calculé.
- **Préparation** dans le dernier cycle brouillon : variables de paie (congés, indemnité de départ) approuvées par un tiers. L'indemnité de départ est le montant calculé ; un autre montant est une dérogation tracée (montant calculé conservé, motif).
- **Registre des congés** débité à la comptabilisation du cycle, recrédité à sa contrepassation.
- **Pièces** : « Reçu pour solde de tout compte » (détail par tranche, en brouillon tant que la paie n'est pas comptabilisée) et « Certificat de travail ».

Limites : aucun barème légal n'est fourni ni vérifié. Les tranches, taux, assiette, motifs et jours par mois saisis par la société doivent être validés par une personne habilitée (MVP-17). Les indemnités de préavis et la fiscalité propre aux indemnités de rupture restent hors calcul : elles passent par des variables saisies.
