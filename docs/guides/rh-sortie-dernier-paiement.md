# Sortie du salarié : recette du dernier paiement

English version: [hr-exit-final-payment.en.md](hr-exit-final-payment.en.md).

Ce guide décrit le parcours technique existant. Le logiciel applique les règles saisies par la société ; il ne contient aucun barème légal et ne constitue pas un solde de tout compte juridiquement validé. Les règles, indemnités, congés non pris et documents de sortie doivent être déterminés et validés par les personnes habilitées.

## Préparer les données

- Dans Paramètres RH → Référentiels et mouvements, configurer le type de départ, le motif et les statuts autorisés. Le formulaire individuel affiche ces libellés ; aucune valeur de statut n'est imposée par le client.
- Contrôler les demandes de congé et leurs soldes. Depuis V326, le panneau **Solde de tout compte** du cycle calcule l'indemnité de congés non pris et l'indemnité de départ à partir des règles de sortie validées de la société (Paramètres RH → Sortie des salariés, [guide §8](guide-utilisateur-rh-paie.md)). Ne pas confondre un congé pris approuvé avec un paiement de droits restants.
- Configurer les rubriques applicables (prime, retenue, remboursement) et leur imputation comptable. Réutiliser celles déjà validées. Les exemples chiffrés ci-dessous sont exclusivement synthétiques.

## Parcours

1. Ouvrir les mouvements RH du salarié ; choisir le départ et son motif, la date d'effet, le statut configuré et la date de sortie. Les dates doivent correspondre à la convention retenue et au dernier jour rémunéré.
2. Faire approuver le mouvement par une autre personne. La fiche RH est reconstituée à la date de consultation ; l'historique reste conservé.
3. Préparer le cycle applicable à la période de présence. Le salarié sorti reste éligible pour cette période. Dans les variables, choisir le salarié et les rubriques configurées, avec une référence source stable liée au départ. Soumettre puis faire approuver les variables par une autre personne.
4. Calculer les lignes ; contrôler le prorata, les congés/temps, les montants et l'aperçu comptable. Toute source modifiée impose un recalcul et un nouveau précontrôle avant approbation.
5. Faire approuver puis comptabiliser le cycle. Contrôler le net dû par salarié et le détail des rubriques.
6. Créer le lot de paiement selon le mode de règlement du salarié ; le faire approuver. Confirmer le règlement, puis vérifier le solde dû à la date du paiement et le rapprochement avec l'écriture de trésorerie.
7. Archiver les justificatifs et le bulletin. Un paiement déjà soldé ne doit pas être recréé ; une correction ultérieure suit le circuit de régularisation, sans modifier le bulletin comptabilisé.

## Cas témoin automatisé

PayrollExitSettlementIT utilise une société synthétique, des taux sociaux/fiscaux nuls et le mois précédent la recette : salaire mensuel = nombre de jours du mois × 10 000 ; départ le 16, dernier jour retenu le 15 ; salaire proratisé 150 000 ; prime de test 20 000 ; retenue de test 3 000 ; net attendu 167 000. Deux jours de congé pris avant départ sont approuvés et consomment uniquement leur solde de test. Aucune indemnité légale ou liquidation de congés restants n'est inventée.

La recette vise les refus d'auto-approbation et de calcul avec variables en attente, les montants du bulletin, l'équilibre de la comptabilisation et du paiement, le solde nominatif ramené à zéro, le refus d'un second lot sur un net déjà réglé et l'immuabilité de la ligne comptabilisée. Son résultat doit être lu dans le suivi d'audit ; il ne remplace ni une recette navigateur ni un cas métier approuvé.

## Références ERP

Sage 300, Terminating Employment : https://help.sage300.com/en-us/2024/classic/Subsystems/UP/Content/Payroll/TerminatingEmployment.htm . SAP, Making Payments after Termination : https://help.sap.com/docs/ERP_HCM_SPV/a86dce4dbec04d0e8aa28a1c236f4520/4b3fe153a217424de10000000a174cb4.html . Adaptation QERP : réutiliser les mouvements approuvés, la présence datée, les variables, les paiements et l'historique. Les règles nationales des produits référencés ne sont pas transposées.