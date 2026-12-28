# 74. Stabilisation du couple Stocks et Grand livre

Audit du 28/12/2026, second passage après l'audit 57. État : S1 à S9 **acceptées par le propriétaire le 28/12/2026**.
Base lue : `main` à `e6ed98f8` (V561). La PR #167 (V551 à V554, Production et mouvements antidatés) n'est pas fusionnée ;
ce qu'elle apporte est signalé.

## 1. Méthode

- Lecture des fonctions enregistrées dans une base jetable à V561, et des écrans.
- Cas joués dans des transactions annulées, sur la base d'un test d'intégration (plan SYSCOHADA, inventaire permanent).
- Un écart est dit **prouvé** s'il a été mesuré, **lu** s'il vient du code.

## 2. Ce qui est juste

| Point | Preuve |
|---|---|
| Entrée 311 / 6031, sortie 6031 / 311, comptes résolus par le jeu de comptes de l'article | `on_stock_movement_je`, `ComptabilisationStocksIT` 2/2 |
| Le retour fournisseur sort au coût moyen, frais d'approche compris | lu dans `create_supplier_return` |
| Un transfert entre dépôts de même nature ne passe pas d'écriture ; 381 et 311 sont reclassés | lu |
| Une période de stock fermée refuse le mouvement | lu, `enforce_inventory_period_lock` |

## 3. Constats

| # | Constat | Mesure | Gravité |
|---|---|---|---|
| T1 | **Méthode FIFO** : les couches et la clôture sont en FIFO, mais les sorties passent au grand livre au coût moyen | 10 à 100, 10 à 200, sortie de 10 : stock FIFO 2 000, grand livre 1 500. **Prouvé** | Forte si FIFO est choisi |
| T2 | **Reprise des stocks** : aucune fonction. L'ajustement d'entrée crédite 6031, un compte de charge | 10 à 5 000 : crédit de 50 000 au résultat. **Prouvé** | Forte à la mise en route |
| T3 | **Passage d'intermittent à permanent** accepté avec du stock, sans écriture | écart créé de 50 000. **Prouvé** | Forte |
| T4 | **Inventaire intermittent** : aucune écriture de fin d'exercice (stock initial, stock final) n'est proposée | **Lu** | Forte pour ces sociétés |
| T5 | **Stock négatif autorisé** : le coût moyen n'est pas recalculé tant que la quantité reste négative | −10 à 10, puis +5 à 20 : écart de 50. **Prouvé** | Moyenne |
| T6 | **Arrondi** : coût moyen à 4 décimales, écritures à 2. Un reste demeure au grand livre quand le stock est vide | 3,50 après 150 000 unités et 200 sorties. **Prouvé** | Faible, mais définitif |
| T7 | **Dépréciation des stocks** : aucune fonction (compte 39) | **Lu** | Moyenne |
| T8 | **Concordance à une date passée** toujours « non comparable », même quand une clôture de stock figée existe à cette date | **Lu** | Moyenne |
| T9 | Concordance **en un seul total** : deux erreurs opposées sur deux comptes de stock se compensent | **Lu** | Moyenne |
| T10 | Les comptes 311 et 6031 acceptent une **écriture manuelle**, sans contrôle qui la signale côté Stocks | **Prouvé** : mode « manuel » | Moyenne |
| T11 | **Écart de prix** entre la réception et la facture : il reste en charge, même si la marchandise est encore en stock | **Lu** (V72) | À trancher |
| T12 | **Ajustements** : un seul compte (6031), quel que soit le motif (casse, vol, erreur) | **Lu** | Moyenne |
| T13 | Sorties hors maintenance **sans section analytique** | **Lu** | Faible |
| T14 | Les pages Stocks n'emploient pas encore le tableau commun `useGrid` | **Lu** | Moyenne |

Production réelle : aucun chiffre n'a été lu. Le nombre de sociétés en FIFO, en négatif ou en intermittent est inconnu.

## 4. Standards

| Sujet | Référence | Conséquence |
|---|---|---|
| Reprise des stocks | SAP : mouvement 561, contrepartie propre (GBB / BSA), distincte des écarts d'inventaire (701 / 702) | T2 : mouvement et contrepartie dédiés |
| Écart de prix de facture | SAP, prix moyen : le stock absorbe l'écart pour la quantité encore en stock, le reste va en écart de prix | T11 : réglage de société |
| Compte d'un ajustement | Sage 300 : le compte de perte est proposé, l'utilisateur peut en choisir un autre | T12 : compte par motif |
| Dépréciation | PCG : compte 39 quand la valeur comptable dépasse la valeur de réalisation, reprise ensuite | T7 |

Limites : les réponses SAP 561 et Sage 300 viennent de forums ; l'écart de prix vient de help.sap.com. Les comptes
SYSCOHADA de dotation et de reprise n'ont **pas** été confirmés par une source lue : l'expert-comptable les choisit.
Aucune source lue ne décrit le traitement d'un reste d'arrondi à stock nul.

Sources : [SAP, écarts de prix](https://help.sap.com/saphelp_46C/helpdata/EN/a8/b994b2452b11d189430000e829fbbd/content.htm),
[SAP, prix moyen sans couverture](https://help.sap.com/saphelp_46C/helpdata/EN/a8/b994d9452b11d189430000e829fbbd/content.htm),
[SAP Community, reprise 561](https://answers.sap.com/questions/5403693/physical-inventory-count-vs-initial-entry-of-inven.html),
[Sage Community, Sage 300](https://communityhub.sage.com/us/sage300/f/operational-suite/180242/item-valuation-doesn-t-match-with-general-ledger/458915),
[compte 39](https://www.pennylane.com/fr/fiches-pratiques/plan-comptable/compte-39-depreciations-des-stocks-et-en-cours).

## 5. Décisions proposées

| # | Décision | Recommandation |
|---|---|---|
| S1 | Reprise des stocks (T2) | Import de fichier avec aperçu, mouvement « stock initial », contrepartie choisie par la société et jamais au résultat ; concordance avec la balance d'ouverture |
| S2 | FIFO (T1) | La sortie passe au grand livre au coût des couches consommées. La méthode ne change plus dès qu'un mouvement existe |
| S3 | Valeur du stock (T5, T6) | Garder la valeur comptable par article ; la sortie qui vide le stock solde le reste |
| S4 | Changement de régime (T3) | Refusé tant que du stock existe, sauf avec l'écriture de régularisation proposée et validée |
| S5 | Intermittent (T4) | Écriture de fin d'exercice proposée depuis la clôture de stock figée, passée après validation |
| S6 | Contrôles (T8, T9, T10) | Concordance par compte, à une date passée quand une clôture figée existe ; écritures manuelles sur un compte de stock signalées |
| S7 | Dépréciation (T7) | Valeur de réalisation par article, écriture proposée et ajustée à chaque clôture, deux comptes choisis par la société |
| S8 | Écart de prix (T11) | Réglage : « en charge » (comportement actuel, par défaut) ou « sur le stock encore présent » |
| S9 | Motifs et sections (T12, T13) | Liste de motifs par société, compte et section facultatifs |

## 6. Lots

| Lot | Contenu | Décisions |
|---|---|---|
| A | Justesse : valeur par article, négatif, arrondi, changement de régime, contrôles | S3, S4, S6 |
| B | Reprise des stocks | S1 |
| C | FIFO au grand livre | S2 |
| D | Inventaire intermittent et dépréciation | S5, S7 |
| E | Écart de prix, motifs, sections | S8, S9 |
| F | Tableau commun, tablette et téléphone, guides FR et EN, parcours sur site | aucune |

Ordre conseillé : A, B, C, D, E, F. **Aucun historique n'est modifié** : une régularisation passe par une écriture datée.

## 7. Coordination

- V551 et V553 (PR #167) redéfinissent `inventory_month_end_snapshot`. Les lots A et C touchent la valorisation : ils
  partent **après** la fusion de la PR #167, avec des numéros supérieurs à V561.
- `revalue_receipt_layers` (V551) réévalue les couches d'une réception : à réutiliser pour S8, sans doublon.
- S8 touche la facture fournisseur : à annoncer dans COORDINATION-ACHATS-GL avant tout code.
