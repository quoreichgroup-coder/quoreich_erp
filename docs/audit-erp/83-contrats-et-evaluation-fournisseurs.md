# 83. Contrats fournisseurs et évaluation des fournisseurs

**État : 30/12/2026. V653 à V655 écrites, branche locale `module/achats-contrats-evaluation`, pas en production.** Lot 8 du périmètre MVP Achats et fournisseurs.

## Constat avant le lot

| Sujet | Avant |
|---|---|
| Prix négocié | Aucun contrat. Le prix du catalogue n'avait ni période, ni quantité, ni ancienne version |
| Suivi d'un accord | Aucun moyen de voir ce qui reste à commander |
| Livraison à l'heure | Une livraison partielle à temps comptait comme une commande livrée à temps |
| Retour | Un texte libre : impossible de savoir si le fournisseur était en cause |
| Note du fournisseur | Aucune |

## Contrats (V653, V654)

Approvisionnement → Transactions → **Contrats**.

- Un contrat a une période, un montant plafond facultatif et des lignes : article ou libellé, unité, prix, quantité prévue facultative.
- Une autre personne que l'auteur l'approuve. Le réglage est celui des autres pièces d'achat (séparation de l'approbation).
- La commande prend le prix du contrat en vigueur avant celui du catalogue. L'acheteur peut toujours le changer.
- Une ligne sans article se reprend par « 1 contrat en vigueur avec ce fournisseur ».
- La consommation compte les commandes approuvées. Le reliquat soldé revient au contrat.
- Un changement passe par un **avenant** : motif obligatoire, différences affichées, approbation. L'ancienne version reste lisible.
- Depuis une demande de prix, « Créer un contrat » reprend l'offre du fournisseur.

**Dépassement.** Une commande au-delà de la quantité, du montant ou du prix est contrôlée à la soumission. Trois choix par société : ne rien vérifier, avertir (réglage livré), refuser. Réglage : Paramètres → Contrôles et suivi.

**Cloche.** Un contrat qui finit bientôt ou presque consommé ouvre une alerte. Chaque délai vide coupe l'alerte.

**Droits.** `procurement.contract` (saisir), `procurement.contract_approve` (approuver). Refus : `QG095`.

## Évaluation (V655)

Fiche fournisseur → **Évaluation**, et Approvisionnement → Rapports.

| Critère | Mesure sur douze mois | Poids livré |
|---|---|---|
| Délai | Lignes livrées en entier à la date promise | 40 |
| Quantité | Lignes livrées en entier, sans reliquat soldé | 20 |
| Qualité | Valeur retournée pour défaut ou erreur de livraison, sur la valeur reçue | 30 |
| Prix | Valeur facturée au-dessus du prix commandé | 10 |

- Les poids, les seuils et le nombre de réceptions nécessaires se règlent par société. Un poids à 0 retire le critère.
- Un critère sans donnée ne compte pas. Sous trois réceptions, aucune note.
- Les services donnent un avis de 1 à 5. Il s'affiche à côté de la note sans la changer.
- La note informe. Elle ne bloque aucune commande.

## Ce qui change dans l'existant

- **Le taux de livraison à l'heure peut baisser.** La date retenue est celle où la commande est complète. Avant, c'était celle de la première livraison. Rapports et fiche fournisseur lisent la même règle.
- **Un retour fournisseur demande une cause** : défaut, erreur de livraison, erreur de notre part, autre. Seules les deux premières baissent la note. Les anciens retours n'ont pas de cause et ne comptent pas.

## Limites

| Sujet | Limite |
|---|---|
| Article retourné | Reste compté comme commandé sur le contrat |
| Reliquat soldé | Compte contre le fournisseur, même si la société a renoncé : le solde n'a pas de cause |
| Réapprovisionnement | Choisit encore le fournisseur dans le catalogue, pas selon le contrat |
| Demande de prix | Créer un contrat ne ferme pas la demande de prix |

## Pour un développeur

- Tables `purchase_contracts`, `purchase_contract_lines`, `purchase_contract_events` : lecture seule, écrites par `purchase_contract_save / submit / decide / close / delete`.
- La consommation n'est jamais stockée : lire `purchase_contract_usage` et `purchase_contract_line_usage`.
- `trg_ab_po_line_contract` relie une ligne de commande au contrat. Une ligne sans article doit envoyer `contract_line_id`.
- La date de livraison complète vient de la vue `purchase_order_delivery`. Ne plus la calculer sur la première réception.

## Preuves

`ContratsEtEvaluationFournisseursIT`, `purchase-contracts.test.ts`, `procurement-reporting.test.ts`, `tests/e2e/achats-contrats-evaluation.spec.ts` (390, 768, 1440 px, WCAG 2.0 à 2.2, anglais), parcours `170-achats-contrats-et-evaluation`.
