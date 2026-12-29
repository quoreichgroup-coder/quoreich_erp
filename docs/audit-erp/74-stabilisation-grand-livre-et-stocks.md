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

## 8. Lot A : fait (V570)

| Constat | Ce qui change |
|---|---|
| T5, T6 | `items.stock_value` porte la valeur comptable. La sortie qui vide le stock solde le reste ; l'entrée qui couvre un stock négatif le réévalue à son coût |
| T3 | Le régime ne se change plus directement s'il reste du stock. `set_stock_accounting_mode` montre puis passe l'écriture, avec un motif |
| T8, T9 | `stock_account_reconciliation(date)` compare chaque compte à toute date. La concordance du grand livre l'emploie : des écarts opposés ne se compensent plus |
| T10 | Les écritures sans document de stock sont comptées par compte. Les comptes ne sont pas bloqués |

- La valeur à une date passée est celle du jour moins les variations postérieures. Aucune clôture figée n'est nécessaire.
- **Aucun historique n'est réécrit** : un article sans valeur suivie vaut quantité × coût moyen jusqu'à son prochain mouvement.
- Conséquence à connaître : la clôture mensuelle peut maintenant avertir d'un écart de stock à une date passée, que la ligne
  « non comparable » taisait avant. Cet avertissement ne bloque pas la clôture.
- Une sortie est toujours comptabilisée au coût moyen du jour. Un écart d'inventaire validé après un changement de coût
  peut donc différer de quelques francs du montant affiché par la campagne.
- En méthode FIFO, l'écart T1 est corrigé par le lot C (section 12).

## 9. Standards d'écran (lot F)

Source : standards repris de la Maintenance (`QERP-audits/standards-eam.md`, 28/12/2026), à la demande du propriétaire.

- Listes : `useGrid`, identifiants `stock-…`, filtres et tri dans les en-têtes, actions groupées, export de toutes les lignes filtrées.
- Une pièce s'ouvre en panneau, à une adresse partageable. Une fenêtre reste permise pour un motif ou une confirmation :
  c'est le cas du changement de régime (lot A).
- Contrôles à 390, 768 et 1440 px, en français et en anglais, axe compris.
- **Mouvements de stock** : les filtres et l'export ne voient que les lignes chargées. Une lecture complète est nécessaire.
- **Limite constatée dans le code** : le menu « Disposition » lit l'action `maintenance`. Sans le module Maintenance, la base
  refuse à chaque ouverture de liste et aucune disposition nommée ne s'enregistre. Les listes du Grand livre, des Clients et des
  Fournisseurs qui affichent ce menu sont concernées. La correction passe par le socle commun, déjà décidé.

## 10. Contrôles du lot A (29/12/2026)

- V533 → V570 appliquée sur une copie des données de démonstration : 27 migrations, 3 secondes, sans erreur.
- Parcours sur site `146-stocks-concordance-et-regime` : société neuve, article vidé sans reste, concordance à une date passée,
  suivi intermittent, retour au permanent au téléphone avec son écriture (65 000 XOF), concordance retrouvée.
- Écrans simulés à 1440, 768 et 390 px, en français et en anglais, avec un refus de la base gardé dans la fenêtre.
- **Reste pour le lot F** : le module Stocks n'est pas entièrement traduit, un bandeau le signale en anglais ; tableaux au socle commun.

## 11. Lot B : reprise du stock de départ (V571)

Décision S1. Stocks → Transactions → « Stock de départ ». Mode d'emploi : `docs/guides/guide-utilisateur-reprise-du-stock.md`.

- Un fichier (Excel ou CSV) : article, dépôt, quantité, coût ou valeur ; emplacement, lot, péremption et n° de série facultatifs.
- La base contrôle le fichier et montre le résultat **sans rien enregistrer**. La reprise est ensuite complète ou nulle.
- Le mouvement « Stock de départ » n'est ni une variation de stock (6031), ni une consommation (ABC, rotation, rotation lente).
- Réglages par société (Paramètres → Comptabilité) :

| Réglage | Choix | Par défaut |
|---|---|---|
| Compte de contrepartie | Vide : aucune écriture, la valeur est dans les soldes d'ouverture. Compte de bilan : une seule écriture | Vide |
| Écart avec le grand livre | Ne pas contrôler, signaler, refuser | Signaler |

- Un compte de résultat ou un compte de stock est refusé en contrepartie. Si les soldes d'ouverture portent déjà le stock,
  l'écriture est refusée : la valeur serait comptée deux fois.
- Un article n'a qu'un coût moyen, tous dépôts confondus. L'écriture partage donc sa valeur entre 311 et 381 à ce coût,
  même si le fichier donne un coût différent par dépôt. Le total ne change pas.
- Le rejeu d'un fichier ne crée rien. Un article qui a déjà du stock ou des mouvements est refusé.
- L'annulation demande un motif. Elle passe des mouvements inverses au même jour et annule l'écriture. Elle est refusée si un article
  du lot a bougé depuis.
- Droit `inventory.opening_import` : administrateur, responsable des stocks.
- 2 000 lignes par fichier. Mesure sur une base d'essai : contrôle 1,4 s, reprise 2,7 s, rejeu 1,2 s.
- **Limite** : les messages de contrôle de la base restent en français dans l'écran anglais, comme dans les autres modules.

### Contrôles du lot B (29/12/2026)

- Tests Java : 59 séries Stocks et Grand livre, 360 tests, aucun échec. Après la dernière retouche de V571, six séries rejouées.
- Parcours sur site `147-stocks-reprise-de-depart` (société neuve « Matériaux du Houet … », données conservées) : fichier Excel fautif
  refusé ligne par ligne, fichier corrigé repris contre le capital (2 465 250 XOF, une écriture, rien en variation de stock),
  puis au téléphone rejeu sans effet, annulation motivée, reprise définitive (2 490 000 XOF). Concordance à chaque étape.
- Écrans simulés à 1440, 768 et 390 px, en français et en anglais.
- Défaut trouvé par le parcours et corrigé : la contre-passation d'un lot annulé comptait parmi les « écritures hors Stocks ».

## 12. Lot C : FIFO au grand livre (V572)

Décision S2. Stocks → Paramètres → Comptabilité → « Méthode de valorisation des articles ».
Mode d'emploi : `docs/guides/guide-utilisateur-methode-de-valorisation.md`.

- Avant V572, le réglage de la société n'avait aucun effet, et aucun écran ne permettait de choisir FIFO pour un article.
- La société choisit CMP (par défaut) ou FIFO. Le choix vaut pour les nouveaux articles et pour ceux qui n'ont jamais bougé.
- La fiche d'un article peut porter une autre méthode. Elle est figée au premier mouvement, sur tous les chemins.
- En FIFO, une sortie vaut le coût des couches consommées, les plus anciennes d'abord, dans le dépôt de la sortie. Cela couvre
  livraisons, ajustements, inventaires, transferts, pièces de maintenance, composants de production et retours fournisseurs.
- Un retour client rentre au coût de sa livraison. Une quantité sortie sans stock vaut le dernier coût connu ; l'entrée suivante régularise.
- `items.stock_value` égale la somme des couches : stock, clôture mensuelle et grand livre donnent le même montant.
- En CMP, rien ne change.

Limites :

- **Aucun historique n'est réécrit.** Un article FIFO qui a bougé avant V572 rejoint la valeur de ses couches à son prochain mouvement ;
  l'écart passe dans l'écriture de ce mouvement. Il faut compter ces articles avant une mise en production.
- Un retour fournisseur prend les couches les plus anciennes, pas celles de la réception retournée.
- L'annulation d'une reprise de départ prend aussi les plus anciennes. Elle vide l'article, sauf s'il figure dans un autre lot.
- Pour Maintenance et Production, signalé par leurs sessions, lu dans le code, non essayé : le retour de pièces et l'annulation d'une
  confirmation gardent un coût à 4 décimales, contre 6 pour la sortie. L'écart possible est de 0,00005 × quantité, en FIFO seulement.

### Contrôles du lot C (29/12/2026)

- Tests Java : 78 séries Stocks, Achats, Ventes, Maintenance, Production et Grand livre, 419 tests, aucun échec. Une partie a tourné avant la
  dernière retouche de V572, qui ne touche que la reprise de départ ; les séries concernées ont été rejouées.
- 240 opérations au hasard, trois quarts en FIFO : couches, stock et grand livre égaux au centime, clôture mensuelle rejouée.
- Parcours sur site `148-stocks-fifo` (société neuve « Dépôt de ciment du Kadiogo … », données conservées dans la base d'essai) : FIFO choisi
  à l'écran, article créé, deux achats, livraison de 50 sacs à 264 000 XOF, retour de 5 sacs, compte 311 à 194 400 XOF, concordant
  aujourd'hui et à une date passée, au téléphone. Parcours 146 et 147 rejoués.
- Écrans simulés à 1440, 768 et 390 px, en français et en anglais.

### Constat nouveau, T19 : faux écart entre 311 et 381 (corrigé au lot D, V573)

Mesuré le 29/12/2026 sur une base d'essai, en coût moyen. Un article reçoit 10 à 100 au dépôt de regroupement, puis 10 à 200 dans
chacun de deux magasins.

| Compte | Valeur montrée côté stock | Écritures |
|---|---|---|
| 381 | 1 666,67 | 1 000,00 |
| 311 | 3 333,33 | 4 000,00 |

- Le total est juste (5 000). Les écritures aussi. Seule la répartition montrée par la concordance est fausse : elle applique
  un coût moyen unique aux deux dépôts, alors que chaque entrée a été passée à son propre coût.
- Seuls les articles présents à la fois en magasin et en regroupement ou transit sont concernés. Ce constat existait avant le lot C.
- En FIFO, chaque dépôt garde ses couches : il ne reste que des centimes d'arrondi.
- Proposition : suivre la valeur par nature de dépôt, au début du lot D.

## 13. Lot D : clôture comptable du stock (V573)

Constat T19, décisions S5 et S7. Mode d'emploi : `docs/guides/guide-utilisateur-cloture-comptable-du-stock.md`.

### T19 : 311 et 381 exacts

- La part du stock en regroupement ou en transit est suivie par article (`items.transit_value`) et par mouvement. La concordance la lit.
- Une entrée touche son compte à son coût. Une sortie garde le coût moyen de la société ; si son propre dépôt valait moins ou plus,
  la différence passe entre 311 et 381 dans la même écriture. Chaque compte se vide avec son stock.
- Un transfert entre magasin et stock en route déplace la valeur du côté de départ.
- La reprise de départ met sur chaque compte la valeur du fichier.
- Un article déjà en stock garde la répartition montrée jusqu'ici. **Aucun historique n'est réécrit** : un écart né avant V573 reste
  visible, et se corrige par une écriture manuelle entre 311 et 381.

### S5 : inventaire intermittent

- L'écriture part de la clôture de stock figée : stock initial annulé, stock final constaté, par compte.
- Elle est refusée sans clôture de stock, en inventaire permanent, si les comptes sont déjà justes, ou si une régularisation plus récente existe.
- Clôture d'exercice sans cette écriture : ne rien dire, signaler (départ) ou refuser, au choix de la société.

### S7 : dépréciation

- Dépréciation = valeur comptable figée moins quantité × valeur de réalisation, jamais négative.
- Valeur de réalisation saisie par article, datée et justifiée, ou prix de vente moins frais selon le réglage.
- Chaque ajustement n'écrit que la hausse (dotation) et la baisse (reprise). Il ne se contre-passe pas seul : on corrige et on relance.
- **Comptes à valider avec un expert-comptable.** La source lue donne 391 à 398 pour les dépréciations
  (<https://lefisk.cm/blog/plan-comptable-syscohada-revise-liste-comptes>). Les comptes de dotation et de reprise n'ont pas pu être
  confirmés dans un texte officiel. Aucun numéro n'est donc prérempli, et l'écriture est refusée tant que les trois comptes manquent.

Limites :

- Un prix de vente dans une autre devise est ignoré.
- L'évaluation se fait article par article, sans regroupement par famille.
- Une dépréciation saisie à la main avant V573 est signalée, pas reprise automatiquement.

### Contrôles du lot D (29/12/2026)

- Tests Java : 81 séries, 430 tests, aucun échec. `ClotureComptableStockIT` compare 311 et 381 au grand livre après chacune de
  160 opérations au hasard, en coût moyen et en FIFO, avec du stock négatif.
- Parcours sur site `149-stocks-cloture-comptable` (société neuve « Quincaillerie de Koudougou … », données conservées dans la base
  d'essai) : stock clôturé à l'écran, écriture de 1 450 000 XOF, dépréciation de 100 000 puis reprise de 60 000 au téléphone.
  Parcours 146, 147 et 148 rejoués.
- Client : 2 118 tests unitaires ; écrans simulés à 1440, 768 et 390 px, en français et en anglais.
- V573 appliquée sur la copie de la base de démonstration, au-dessus de V572. Pas sur la démonstration ni en production.

## 14. Lot E : écart de prix et motifs d'ajustement (V574)

Constats T11, T12, T13 ; décisions S8 et S9. Mode d'emploi : `docs/guides/guide-utilisateur-ecart-de-prix-et-motifs.md`.

### S8 : écart de prix

- Réglage de société, **« En charge » au départ : rien ne change** pour une société existante.
- Avec « Sur le stock encore présent », l'approbation de la facture ajoute une écriture séparée : débit stock, crédit variation de stock.
  L'écriture de la facture ne change pas.
- La part vient des couches de la réception (`revalue_receipt_layers`, V551, réutilisée) : reçu, moins retourné, moins sorti.
- Le stock en route prend sa part au 381, le stock en magasin au 311.
- La contrepartie garde les sections de la ligne de facture.
- Mois de stock clôturé, ou coût non modifiable : la facture passe quand même, l'écart reste en charge, et le panneau de la facture dit pourquoi.
  Un compte de stock devenu inactif refuse l'approbation avec son nom, comme pour toute écriture.
- Un avoir reprend l'écart, au plus à sa hauteur. L'avoir d'un retour ne le reprend pas : la marchandise est déjà sortie.
- Inventaire intermittent : le coût de l'article suit, sans écriture.

### S9 : motifs d'ajustement

- Liste par société : code, libellé, sens, compte de charge ou de produit facultatif, section facultative. Droit : « Modifier les paramètres de stock ».
- Sans compte, la contrepartie reste la variation de stock. Sans motif, l'ajustement fonctionne comme avant.
- L'utilisateur peut choisir une section par axe. Un axe laissé vide prend la section du motif.
- Réglages : motif de la liste obligatoire ou non, motif des écarts d'inventaire, motif des mises au rebut.
- Un motif se désactive, il ne se supprime pas. Un motif employé par défaut est protégé.

Limites :

- L'écart suit la quantité encore en stock **à l'approbation de la facture**. Une sortie ultérieure n'est pas recalculée.
- Si un mouvement plus récent existe, l'écriture prend sa date, pas celle de la facture : un coût ne change pas dans le passé.
- En coût moyen, les autres entrées du même article partagent la hausse, comme pour les frais d'approche.
- Une facture sans commande n'a pas d'écart à mesurer.

### Contrôles du lot E (29/12/2026)

- Tests Java : 108 séries, 529 tests, y compris celles touchées par l'intégration de `main` (V566). Un échec au premier passage : une facture créée
  déjà approuvée était refusée. Corrigé dans V574, puis 8 séries rejouées (38 tests), aucun échec.
- `EcartPrixEtMotifsStockIT` : 311 et 381 égaux au grand livre après chacune de 60 opérations au hasard, en coût moyen et en FIFO, et
  clôture mensuelle qui retrouve la même valeur.
- Parcours sur site `150-stocks-ecart-de-prix-et-motifs` (société neuve « Matériaux du Kadiogo … », données conservées dans la base d'essai) :
  100 sacs à 5 000, 40 sortis, facture à 5 250, 15 000 au stock et 10 000 en charge ; motif « Casse » au téléphone. Parcours 146 à 149 rejoués.
- Client : 2 152 tests unitaires ; 206 essais d'écran simulés, dont 1440, 768 et 390 px en français et en anglais.
- V574 appliquée sur la copie de la base de démonstration. Pas sur la démonstration ni en production.

## 15. Lot F : listes, tablette, téléphone et traduction (sans migration)

Mode d'emploi : `docs/guides/guide-utilisateur-listes-des-stocks.md`.

- **Tableau commun** (`useGrid`) sur les mouvements, articles, dépôts, sites, emplacements, lots, numéros de série, réservations, types de
  stock, équipements, clôtures, alertes, écarts de comptage et rapports. Le réapprovisionnement et l'historique des clôtures gardent leur tableau.
- **Mouvements** : colonne « N° de pièce », recherche et total sur toutes les lignes, fiche à une adresse partageable (`?movement=`).
  La lecture était déjà complète : le constat de la section 9 ne s'applique plus.
- **Téléphone** : le contrôle des comptages, l'inventaire tournant et les droits passent en cartes. La liste des rôles débordait à 390 px.
- **Traduction** : tout le module, messages et exports compris. Les feuilles Excel françaises et anglaises se réimportent toutes les deux.
  Les six pages sont déclarées traduites : l'avertissement « affiché en français » disparaît.
- **Accessibilité** : liste de définitions invalide sous les totaux (tous les modules qui utilisent `TotalBar`), noms de boutons différents du
  texte visible, bouton imbriqué dans l’historique des clôtures, graphique du tableau de bord sans texte. Corrigés.
- Le menu « Disposition » n'est pas affiché dans Stocks. Sa correction reste liée au socle commun.

### Contrôles du lot F (29/12/2026)

- `stocks-tableaux.spec.ts` (nouveau) : les six pages et tous leurs onglets en anglais à 1440, 768 et 390 px :
  aucun texte français, aucune clé technique, aucun débordement, aucun défaut axe (WCAG 2.2 AA).
- Écrans simulés des Stocks, Achats et Fournisseurs : 27 fichiers. Quatre écarts trouvés et réglés : deux noms de tableau, un prix affiché
  « 12,5 » au lieu de « 12,50 », et un test à adapter au nouveau menu de tri.
- Parcours sur site, vraie base : 146 à 150 (10 essais), 120, 122 à 126, 128, 130 à 133, et 10, 20, 30, 40, 70, 72, 74, 80, 96, 106. Le parcours 73
  ne s'exécute que sur demande (`E2E_CLOTURE_STOCK`). Six parcours adaptés au nouveau tableau.
- La fiche partageable et les corrections d'accessibilité sont arrivées après ces parcours : elles sont contrôlées par les écrans simulés.
- Client : 2 154 tests unitaires. Aucun changement Java ni SQL.

### Droits du comptable (décision du propriétaire, 29/12/2026)

- `inventory.opening_import` et `inventory.valuation_close` ne sont plus donnés au rôle Comptable. Un seul droit `inventory.` ouvre la lecture de
  tout le module Stocks : mouvements, valeurs et alertes. La CI l'a signalé (`ModuleAccessIT`).
- Reprise du stock de départ : administrateur et responsable des stocks. Écritures de clôture du stock : administrateur.
- Une société peut donner ces droits par un rôle personnalisé.
