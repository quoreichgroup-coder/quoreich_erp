# 86. Audit commun : Arrêts, Maintenance et Stocks

Audit du 01/01/2027, avant le lot F des Arrêts. Code lu : `main` à `64bda016`, schéma V713. Aucun code modifié.

- Trois audits séparés, un par module, chacun sur sa copie locale. Chaque essai est annulé.
- **Rejoué** : constat reproduit une seconde fois, ou relu dans la définition en vigueur, pour ce document. **Essai** : reproduit par l'audit du module. **Lu** : vu dans le code seulement.
- Les décomptes viennent de données d'essai. Aucune donnée de production n'a été lue.
- Le schéma audité est celui de la production (V713 appliquée le 01/01/2027) : les défauts y sont donc aussi.

## 1. Comment les trois modules se tiennent

| Objet | Tenu par | Lu par |
|---|---|---|
| Identité de l'équipement | Stocks | Maintenance, Arrêts |
| Fiche technique, classe ABC de l'équipement, avis, panne, pièces critiques | Maintenance | Arrêts (à faire), Stocks (à faire) |
| Arrêt, motif, quart, ligne | Arrêts | Maintenance (à faire : fiche équipement) |
| Quantités, seuils, ABC des articles | Stocks | Maintenance |

**Trois classements à ne pas mélanger**

| Classement | Question | Sert à |
|---|---|---|
| ABC de l'équipement | Que se passe-t-il si la machine tombe en panne ? | Avis, priorité |
| Pièce critique | Que se passe-t-il si la pièce manque ? | Seuil, alerte, achat |
| ABC de l'article | Combien vaut-il ? | Fréquence d'inventaire |

Une pièce de classe C peut arrêter une machine A. L'ABC de l'article ne doit jamais baisser la protection d'une pièce critique.

## 2. Ce qui est sain

- **Arrêts** : chevauchements, quarts de nuit, fuseau, goulot daté, quart approuvé, rapport officiel, isolation des sociétés. Ajouter un avis ne change pas un quart approuvé.
- **Maintenance** : droits, isolation, modules voisins éteints, séparation des rôles. Un avis ne crée jamais d'ordre tout seul.
- **Stocks** : environ 420 opérations tirées au hasard, 0 écart entre article, dépôts, lots, séries, emplacements et comptes 311 / 381. ABC des inventaires tournants juste.

## 3. Ce qui bloque l'avis automatique selon la classe

| N° | Constat | Preuve |
|---|---|---|
| A1 | **Aucun motif ne dit « c'est une panne ».** REGLAGE et PANNE-MECA ont le même effet, « non planifié ». « Un réglage ne crée rien » n'est pas décidable | Rejoué |
| A2 | Le motif est facultatif et vient souvent après. S'il passe de panne à attente, l'avis reste une panne | Essai |
| A4 | Un rôle Arrêts ne peut pas donner la fin de panne : « Accès Maintenance requis » | Essai |
| A5 | Une erreur de la Maintenance annulerait aussi la déclaration de l'arrêt | Lu, V561:378 |
| A11 | Un arrêt de 2 minutes créerait une panne | Essai |
| M1 | **Une machine sans fiche Maintenance a des pannes invisibles** : avis accepté, rien dans le MTTR ni la disponibilité. 24 points sur 30 reliés à un équipement, en données d'essai | Rejoué |
| M2 | **« Moyenne » veut aussi dire « jamais classée ».** 25 fiches sur 28 sont moyennes, aucune de ces 25 n'est évaluée | Rejoué |
| M5 | **Personne n'est prévenu quand un avis naît.** Aucune fonction de la Maintenance n'écrit dans la cloche | Rejoué |
| M6 | Une panne du matin est refusée si celle de midi existe, dans les deux modules. La cause est aussi dans `eam_notify` | Rejoué |
| M13 | Deux déclarations au même instant peuvent ouvrir deux pannes sur une machine | Lu |

## 4. Défauts du lien entre Arrêts et Maintenance

| N° | Constat | Preuve |
|---|---|---|
| M3 | **Un ordre clos sans fin de panne bloque l'avis.** La fin donnée ensuite est acceptée, mais l'avis reste « converti » et ne peut plus être clos. Après la clôture financière, la fin est refusée | Rejoué (première partie), Essai (clôture financière) |
| A3 | Arrêt en plusieurs parts : attente 8 h à 11 h puis panne 11 h à 12 h, la panne commence à 8 h | Essai |
| A8 | Changer la machine d'un point n'est pas daté : l'arrêt d'hier saisi aujourd'hui va sur la nouvelle machine | Rejoué (aucune date sur l'équipement) |
| A9 | L'alerte « arrêt toujours ouvert » se tait dès qu'une part est planifiée, même courte | Rejoué (V601:43-45) |
| A10 | Un opérateur annule l'arrêt d'un autre, à tout âge, alors que le corriger lui est refusé | Rejoué (aucun contrôle dans `cancel`) |
| A12, M7 | L'avis lié peut changer de machine | Essai |
| A13 | Une reprise saisie quelques minutes en avance est acceptée par Arrêts et refusée par la Maintenance | Essai |
| A14 | Un arrêt clos par erreur ne se rouvre pas | Essai |
| M9 | Changer la priorité en qualifiant ne recalcule pas les dates souhaitées | Essai |
| M11 | Une machine se déclasse avec une panne ouverte, qui continue de courir | Essai |

## 5. Défauts des Stocks

| N° | Constat | Preuve |
|---|---|---|
| S-01 | **Le stock d'un dépôt se modifie sans mouvement.** Un magasinier sans droit d'ajuster a changé 82 en 1 : aucun mouvement, aucune trace. Par l'accès direct aux données du nuage, pas par un écran. Sur site, aucune route ne l'ouvre | Rejoué |
| S-02 | **Un dépôt plein peut être supprimé** s'il n'est cité par aucune pièce qui le protège : 9 dépôts sur 18 dans la copie. Ses mouvements perdent leur dépôt. Pas de bouton dans l'écran | Rejoué |
| S-04 | **Aucune alerte de stock n'arrive dans la cloche.** La fonction écrit dans des colonnes qui n'existent pas et cache l'erreur | Rejoué |
| S-05, S-06 | Le stock bloqué ou périmé compte comme disponible : aucun achat n'est proposé | Rejoué (bloqué), Essai (périmé) |
| S-08, S-09 | **Une pièce critique n'est protégée par rien** : pas de seuil exigé, pas d'alerte. Entièrement bloquée, elle s'affiche « ok » | Essai |
| S-10 | Deux seuils sans lien : la fiche article fait l'alerte, la règle fait l'achat | Essai |
| S-12, S-13 | La classe ABC de la fiche est vide pour 39 articles sur 39 : rien ne l'alimente. Deux vues ABC inutilisées et fausses | Rejoué (classe vide), Essai (vues) |
| S-14 | Les écarts d'inventaire n'apparaissent pas dans Contrôle : l'écran lit l'ancienne table | Rejoué |
| S-16, S-17 | Deux équipements enregistrés pour une seule pompe en stock. Un équipement déclassé peut encore être remis à quelqu'un | Essai |
| S-23 | Tout membre de la société, même sans rôle, lit les mouvements et les coûts | Essai |

## 6. Chiffres faux en Maintenance

| N° | Constat | Preuve |
|---|---|---|
| M4 | **Le MTTR et le MTBF de la société sont des moyennes de moyennes.** Une panne de 20 h et neuf de 1 h donnent 10,5 h au lieu de 2,9 h | Rejoué (V522:136-137), Essai (valeurs) |
| M8 | **Un import sans criticité remet « élevée » à « moyenne »**, sans trace sur la fiche. Une machine évaluée est protégée | Essai |

Les constats mineurs (A15 à A20, M10, M12, M14 à M19, S-03, S-07, S-11, S-15, S-18 à S-22, S-24 à S-27) sont dans l'[annexe](86-annexe-constats-par-module.md).

## 7. Ordre de travail proposé

| Étape | Contenu | Pourquoi |
|---|---|---|
| 1. Protéger les Stocks | S-01, S-02, S-03, S-19, S-23 | Défaut présent en production, petit lot |
| 2. Préparer l'avis automatique | A1, A2, A4, A5, A11, M1, M2, M5, M6, M13 | Sans eux, F10 crée de faux avis ou des avis que personne ne voit |
| 3. Lot F | F1 à F11, avec A3, A8 à A10, A12 à A14, M3, M9, M11 | **Clôt le module Arrêts** |
| 4. Pièces critiques, alertes et ABC des Stocks | S-04 à S-14 | Relie la pièce à la machine A |
| 5. Chiffres et équipements | M4, M8, S-16, S-17, puis les mineurs | Existent sans le lot F |

Chaque étape a sa migration, ses tests et ses parcours. L'étape 4 et l'étape 5 ne retiennent pas la clôture des Arrêts.

## 8. Décisions

| N° | Question | Recommandation |
|---|---|---|
| 1 | Qu'est-ce qu'une panne ? | Une case « panne » sur chaque motif, réglable. Cochée pour mécanique, électrique, instrumentation |
| 2 | À partir de quelle durée l'avis se crée-t-il seul ? | 10 minutes, réglable |
| 3 | Machine non classée ? | Afficher « Non classée » et proposer l'avis, comme B |
| 4 | Machine suivie par Arrêts sans fiche Maintenance ? | Créer la fiche au premier avis, « non classée » |
| 5 | Qui est prévenu ? | La cloche des personnes qui préparent les ordres de maintenance, réglable |
| 6 | La Maintenance refuse l'avis ? | L'arrêt est toujours enregistré. L'échec apparaît dans les écarts, avec « Réessayer » |
| 7 | Ordre clos sans fin de panne ? | Avertir à la clôture technique, bloquer à la clôture financière |
| 8 | Qui annule un arrêt ? | L'opérateur, les siens, dans le délai. Ensuite le chef de quart |
| 9 | Pièce critique sans seuil ? | Avertir au marquage et alerter dans la cloche |
| 10 | Quel seuil fait foi ? | La règle de réapprovisionnement ; la fiche article l'affiche |
| 11 | Qui retire un équipement ? | La Maintenance déclasse ; Stocks et Arrêts suivent |
| 12 | MTTR et MTBF corrigés : les chiffres affichés vont changer | Oui, avec une note dans l'écran |

Les décisions 1 à 8 suffisent pour les étapes 1 à 3. Les décisions 9 à 12 concernent les étapes 4 et 5.

## 9. Limites

- Aucun essai dans un navigateur : téléphone et anglais non revérifiés.
- Campagne d'inventaire, sortie de production, sortie et retour de pièces de maintenance : code lu, non rejoués.
- Les points T1 à T14 de l'audit 74 n'ont pas été rejoués un par un.
- Les fonctions ont été appelées directement, pas par les écrans.

## 10. Ce qui est codé (V760 à V766)

Accord du propriétaire le 01/01/2027 : choix 1 à 12 acceptés. Branche `module/arrets-lien-maintenance`. Ni publié, ni déployé.

| Migration | Contenu |
|---|---|
| V760 | Quantités par dépôt et lots fermés à l'écriture directe ; correction d'un lot avec motif et trace ; un dépôt en stock ne se désactive pas ; quantités et coûts lisibles avec un rôle |
| V761 | Classes A, B, C et « Non classée » ; fiche technique créée au premier avis ; priorité par classe ; alerte de panne ; rouvrir un avis ; panne encore ouverte signalée à la clôture ; déclassement refusé avec une panne ouverte |
| V762 | Motif « panne » ; règle d'avis par classe ; avis envoyé au moment voulu ; écarts entre arrêt et avis ; retrait et annulation de reprise ; machine du point datée |
| V763 | Un seul calcul du disponible et du seuil ; alertes de stock ; pièces critiques ; unité du parc protégée ; classe ABC calculée ; campagnes dans les écarts |
| V764 | MTTR, MTBF et disponibilité sur les totaux |
| V765 | Relecture : une panne partagée finit avec le dernier arrêt ; retrait de l'avis réservé à l'auteur ou au droit de correction ; envoi réessayé après un blocage ; alertes de stock qui suivent leur cause ; alertes et quantités lues selon les droits |
| V766 | Registre rapide : deux fonctions d'une ligne annoncées comme telles, sinon le serveur compile chaque lecture (155 s en CI pour 500 arrêts) |

**Un avis n'est jamais une intervention** : aucune de ces migrations ne crée ni ne libère un ordre.

**À savoir**

- Une machine « moyenne » jamais évaluée devient « Non classée ». L'ancienne valeur venait du remplissage automatique.
- Le stock bloqué et le stock périmé d'un même article ne s'additionnent pas : la plus grande des deux quantités est retirée.
- La fiche d'un article garde le seuil d'une règle supprimée.

**Laissé de côté** : M-18, S-18, S-22, S-26.

Preuves : `DowntimeAvisSelonClasseIT`, `StocksAlertesIT`, tests des écrans, parcours `176-arrets-maintenance-stocks`.
