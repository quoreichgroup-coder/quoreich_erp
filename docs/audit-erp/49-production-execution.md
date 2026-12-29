# 49 — Production : exécution des ordres de fabrication (lot PP-1, conception)

Conception établie le 19/12/2026 avant le code, sur `module/production` (V380). Décisions du propriétaire du 19/12/2026
(Gate B accordée sur ce périmètre) :

| # | Décision |
|---|---|
| D-EX-1 | Périmètre **discret manuel** (VS-06 à VS-10). Hors MVP : campagnes minières (VS-12), bilan métallurgique (VS-13), MES (VS-14), ordonnancement fin (VS-05), MRP (VS-04). |
| D-EX-2 | Produit fini au **coût réel de l'ordre** : matières sorties + temps confirmés × taux des ressources. |
| D-EX-3 | SYSCOHADA : sorties et entrées comme des mouvements de stock ordinaires ; **en-cours (34) passés seulement à la clôture de période** pour les ordres ouverts, contre-passés le lendemain. Comptes par rôles de comptabilisation. |
| D-EX-4 | Sorties de composants **paramétrables, manuelles par défaut** ; consommation automatique à la confirmation (backflush) activable par société et par article. |

## 1. Référence SAP PP (ordre de fabrication discret)

| Étape SAP | Transaction | Effet | Équivalent QERP |
|---|---|---|---|
| Création de l'ordre | CO01 | Nomenclature et gamme copiées dans l'ordre (version de fabrication), coût prévu | `create` : version approuvée valide à la date, composants et opérations figés |
| Libération | CO02 | Statut REL : sorties et confirmations permises | `release` |
| Sortie de composants | MIGO 261 | Sortie de stock imputée à l'ordre | `issue` → `stock_movements` « production_issue » |
| Retour | MIGO 262 | Annulation de sortie | `return` → « production_return » |
| Confirmation | CO11N | Quantités bonnes / rebutées, temps ; backflush possible | `confirm`, partielle ou finale ; `reverse_confirmation` |
| Entrée du produit fini | MIGO 101 | Entrée en stock au coût de l'ordre | `receive` → « production_receipt » |
| Fin technique | TECO | Plus de mouvement | `complete` |
| En-cours | KKAX | En-cours des ordres ouverts en fin de période | `post_wip(date)` |
| Règlement | KO88 | Écart réel − valeur entrée | `close` (clôture financière) |

## 2. Briques existantes réutilisées

- Version de fabrication approuvée (`production_versions`) = nomenclature + gamme + validité + lots min / max (V286).
- Explosion exacte de la nomenclature (`production_bom_structure`, V278).
- Poste de travail = `eam_work_centers` via `production_work_center_bindings` ; taux horaire `hourly_rate` (facultatif).
- Mouvements de stock et leur comptabilisation par jeu de comptes d'article (`on_stock_movement_je`, V105) :
  les composants utilisent leur jeu (32 / 6032 par exemple), le produit fini le sien (36 / 736). **Aucun nouveau
  mécanisme de comptabilisation pour les sorties et entrées.**
- Verrous de stock `lock_inventory_scope`, coût moyen `items.average_cost` (modifié seulement par le code de la base),
  modèle des sorties / retours de la Maintenance (V265 : un retour revient au coût moyen de ses sorties).

## 3. Modèle

- `production_orders` : numéro serveur `OF-AAAA-####`, site, article, version (photo figée), quantité, unité, dates,
  dépôts de sortie et d'entrée, statut `created → released → completed → closed` ou `cancelled`, coût prévu unitaire
  figé à la libération, valeurs cumulées (sorti, retourné, activité, entré), version de ligne.
- `production_order_components` : depuis l'explosion à la date de l'ordre ; quantité prévue, sortie, retournée,
  valeurs ; `backflush` (paramètre de l'article, sinon de la société).
- `production_order_operations` : depuis la gamme ; minutes prévues, minutes confirmées, taux photographié.
- `production_order_confirmations` : opération, quantités bonnes / rebutées, minutes, finale, contre-passation.
- `production_order_events` : journal de chaque action.
- Paramètres (`production_settings`) : `backflush_default` (faux), `over_receipt_pct` (0), `require_activity_rate` (vrai).

## 4. Règles

1. Création : version **approuvée, active, valide à la date**, quantité dans les lots min / max.
2. Libération : taux horaire présent sur chaque poste si `require_activity_rate` (valeur manquante = refus, jamais 0).
   Coût prévu unitaire = (Σ composants × coût moyen + Σ minutes / 60 × taux) / quantité.
3. Sortie : ordre libéré, quantité ≤ disponible, au coût moyen ; composant hors liste refusé (MVP).
4. Retour : ≤ sorti − retourné, au coût moyen de ses sorties.
5. Confirmation : minutes ≥ 0, quantités ≥ 0 ; backflush des composants concernés à la dernière opération, au prorata des quantités bonnes **et rebutées**.
6. Entrée : quantité ≤ commandée × (1 + `over_receipt_pct`) − déjà entrée, au coût prévu unitaire.
7. Fin technique : plus de sortie, confirmation ni entrée.
8. Clôture financière : coût réel = sorti − retourné + activité ; écart = réel − entré ; la part encore en stock
   (min(stock / entré, 1)) corrige la valeur du stock et le coût moyen (DR / CR 36 contre 736) ; la part vendue n'appelle
   aucune écriture (sortie et entrée sous-évaluées du même montant dans 736).
9. En-cours : pour les ordres libérés non clôturés, en-cours = sorti − retourné + activité − entré (> 0) → OD DR 34
   (rôle `PRODUCTION_WIP`) / CR 734 (rôle `PRODUCTION_WIP_VARIATION`), contre-passée le lendemain ; une passe par date.
10. Droits : `production.order` (créer, libérer, annuler), `production.execute` (sortir, retourner, confirmer,
    entrer), `production.close` (fin technique, clôture, en-cours). Aucun d'office sauf l'administrateur.

## 5. Tranches

| Migration | Contenu |
|---|---|
| V381 | Ordres, composants, opérations, création, libération, annulation, sorties, retours, confirmations, entrées, fin technique, clôture financière |
| V382 | En-cours de fin de période et rôles `PRODUCTION_WIP` / `PRODUCTION_WIP_VARIATION` |

Puis API Java, écrans (Transactions → « Ordres de fabrication »), tests `production-orders.sql` dans `ProductionIT`,
parcours navigateur.

## 6. État au 19/12/2026

- **V381 livrée** sur `module/production` : ordres, composants, opérations, confirmations, mouvements, journal,
  idempotence ; paramètres d'exécution (`backflush_default`, `over_receipt_pct`, `require_activity_rate`,
  `release_requires_availability`) et consommation automatique par article (`production_item_policies`) ;
  droits `production.order` / `execute` / `close` ; route `/api/v1/production/orders/{action}` ; onglet
  Transactions → « Ordres de fabrication » ; carte des paramètres étendue.
- **Vérifié** : `scripts/schema/tests/production-orders.sql` dans `ProductionIT` (coût prévu 2 100, sorties 500,
  retours 100, activité 1 500, entrée 2 100, écart −200 porté au stock, coût moyen 316,6667, écriture équilibrée,
  consommation automatique et sa contre-passation) ; SchemaMigrationIT, AuthorizationsApiIT (186 / 185),
  CompanySetupIT, IsolationSocietesIT, OpenApiContractIT ; Vitest ordres, paramètres, page ; tsc ; i18n.
- **V382 livrée** : rôles `PRODUCTION_WIP` (SYSCOHADA 341, PCG 331) et `PRODUCTION_WIP_VARIATION` (734 / 7133), résolus
  par le jeu de comptes de l'article fabriqué ; `production_order('wip_preview' | 'wip_post' | 'wip_runs')` valorise
  l'en-cours à une date avec les seuls faits datés jusqu'à elle (sorties − retours + activité − entrées, ordres lancés,
  terminés ou clôturés après la date), passe une OD et sa contre-passation au lendemain, une fois par date
  (`production_wip_runs`, droit `production.close`). Écran : carte « En-cours de fabrication en fin de période » sous la
  liste des ordres. Scénario : en-cours 1 900 au 04/03, nul au 05/03 et au 31/03, refus lecteur, refus du doublon.
- **Consommation automatique par article** : saisie dans la carte des paramètres (19/12/2026).
- **Parcours navigateur (PP-4), sur site, le 21/12/2026** : `tests/e2e/parcours/136-production.spec.ts`, vert deux fois de
  suite sur les mêmes données (API et écrans de `main` 6b99684, base neuve). Articles, site, poste, nomenclature, gamme et
  version approuvées par le second membre ; ordre lancé, sorti, retourné, confirmé, contre-passé, en-cours comptabilisé,
  entré en stock et clôturé avec les chiffres du scénario SQL ; les 21 pages et onglets et le détail d'un ordre à 390 px.
  Aucun rôle standard ne porte `production.approve` : la société crée un rôle sur mesure.
- **Même parcours dans le nuage, le 21/12/2026** (accord du propriétaire, société de test) : 5 sur 5, puis rejoué sur site,
  5 sur 5. Il a révélé un défaut d'écran corrigé : après une action, l'ordre vidait tous les champs saisis une fois sa
  relecture finie ; dans le nuage, plus lent, une quantité tapée entre-temps (sortie après lancement) était effacée.
  Chaque action ne vide plus que ses propres champs (test Vitest dédié). Préalables remis en état, avec accord : langue
  du compte administrateur de test revenue au français ; période Stocks de décembre 2026 rouverte, avec motif, dans la
  société de test (l'exercice 2026 y était presque entièrement clôturé).
- **VS-06 livré le 21/12/2026** (§7, V383, onglet « Programme directeur à convertir ») : scénario SQL 10 contrôles ;
  parcours 136 sur site 6 sur 6 (4 puis 6 convertis, refus au-delà du reste). V383 appliquée seule au nuage le
  22/12/2026 (accord du propriétaire) ; parcours 136 dans le nuage 6 sur 6.
- **VS-07 livré le 22/12/2026** (§8, V384) : scénario SQL 7 contrôles ; IT Java vertes ; parcours 136 sur site 7 sur 7
  (Stocks en « bloquer » : lancement refusé ; « avertir » : lancement accepté et alerte « Ordre de fabrication » ;
  annulation ; réglage remis à « arrêté »). **Non déployé dans le nuage.** L'écran « Material cockpit » du backlog
  (disponibilité datée par opération) reste à faire : le détail de l'ordre et l'onglet Réservations de Stocks en tiennent lieu.
- **VS-09 livré le 22/12/2026** (§9, V385) : scénario SQL 8 contrôles ; IT Java vertes (50) ; parcours 136 sur site
  8 sur 8 (sortie dans le second lot choisi, entrée dans un lot saisi, généalogie dans les deux sens). **Non déployé dans le nuage.**
- **Reste** : recette métier du propriétaire.
- Pour un produit fini, un **jeu de comptes d'article** « Produits finis » (36 / 736) donne la comptabilisation
  SYSCOHADA attendue ; sans jeu, les rôles par défaut de la société s'appliquent (311 / 6031).

## 7. VS-06 : conversion du programme directeur en ordres (conception du 21/12/2026, V383)

Décisions du propriétaire du 21/12/2026 (le MRP, VS-04, reste hors MVP : le besoin publié est la seule source) :

| # | Décision |
|---|---|
| D-CV-1 | Conversion **un par un** (SAP CO40) **et groupée** (CO41) ; chaque ordre garde son besoin source. |
| D-CV-2 | Quantité **brute** proposée (ni stock ni ordres ouverts déduits) ; le planificateur peut la baisser. |
| D-CV-3 | Plusieurs ordres peuvent couvrir un besoin, **jamais plus que sa quantité** ; le besoin montre le reste. Remplace la « conversion autorisée unique » du backlog. |
| D-CV-4 | Seul le **dernier besoin publié** pour article × site × date est convertible (version active SAP) ; les ordres issus d'une version antérieure de cette clé comptent sur sa quantité. |

| SAP | Effet | QERP |
|---|---|---|
| MD04 / liste des ordres planifiés | Besoins et ordres déjà créés | `production_order('demands')` : dernier besoin par clé, quantité, converti, reste, versions possibles |
| CO40 | Un ordre planifié devient un OF | `production_order('convert')` : besoin, version, quantité ≤ reste, dates, dépôts ; crée l'ordre par `create` et le rattache (`production_orders.demand_plan_id`) |
| CO41 | Conversion groupée | l'écran appelle `convert` besoin par besoin (`useBulkRun` : refus regroupés) |

Règles : droit `production.order` ; besoin de la société, dernier de sa clé, verrouillé pendant le calcul ; converti = somme
des quantités des ordres **non annulés** rattachés à un besoin de la même clé (un ordre annulé rend sa quantité) ; version
approuvée active de l'article et du site du besoin, à l'unité de la prévision ; tailles de lot et validité contrôlées par
`create` ; aucun découpage automatique ; rejouer la même clé de requête rend le même ordre.

Limites connues : la liste propose les versions valides à la **date du besoin**, alors que `create` contrôle la validité à
la **date de début** choisie ; une version qui ne commence qu'entre les deux est refusée avec son motif. La liste
`demands` n'est pas paginée et relit les lignes de prévision par besoin (index absent sur la clé site × article × date) :
à revoir si une société publie des milliers de besoins.

## 8. VS-07 : lancement et réservation des composants (décision du 21/12/2026, V384)

Décision du propriétaire : l'ordre lancé **rejoint la disponibilité de Stocks** (V349, modèle ATP de SAP, CO02 + RESB),
avec **un seul contrôle**.

| SAP | Effet | QERP |
|---|---|---|
| RESB (réservation) | Les composants d'un ordre libéré sont réservés | `availability_shortfalls` compte, pour chaque ordre `released`, prévu − sorti + retourné par composant dans le dépôt de sortie |
| CO02 / contrôle de disponibilité | Vérifié à la libération | `trg_pp_order_availability_check` appelle `check_availability` : réglage Stocks `availability_check` arrêté / avertir (alerte `production_order`) / bloquer (QG057, lancement annulé) |
| TECO | La réservation tombe | terminé, clôturé ou annulé : l'ordre ne compte plus |

L'option Production `release_requires_availability` est retirée (contrainte `production_settings_availability_in_stock`) ;
le libellé reste pour l'historique des réglages. Les ventes, la maintenance et les réservations manuelles voient
désormais les ordres lancés, et inversement.

À signaler au propriétaire, non corrigé : la liste des manques affichée au lancement (`pp_available`) et le
`reserved_by_others` de la Maintenance (V402) ne relisent pas la disponibilité de Stocks ; ils peuvent différer du
contrôle unique. Le contrôle de Stocks juge aussi les manques de l'article dans tous les dépôts, pas seulement
le dépôt de sortie de l'ordre.

## 9. VS-09 : lots et généalogie (décisions du 22/12/2026, V385)

| Besoin | SAP | QERP |
|---|---|---|
| Lot du composant sorti | Détermination de lot (FEFO), saisie possible au retrait (MIGO 261) | FEFO de Stocks (V343) si aucun lot n'est choisi ; l'opérateur peut nommer un lot sur la ligne de sortie |
| Retour | Retour du lot sorti (262) | Lot nommé (≤ net sorti de ce lot pour l'ordre), sinon réparti sur les lots sortis pour l'ordre (ordre de répartition : voir constats) ; jamais un lot nouveau (QG053) |
| Lot du produit | Lot créé à l'entrée (101), numéro saisi ou automatique | Numéro saisi (format des lots Stocks) ou `LOT-` automatique ; un numéro saisi ne sert qu'aux entrées du même ordre ; péremption = date + durée de vie de l'article |
| Généalogie | Batch where-used (MB56), descendante et ascendante | Rapports → « Traçabilité des lots » : composants à tous les niveaux ou utilisations du lot (cycle et profondeur 20 bornés) |
| Numéros de série | Profil de série | Hors MVP : création et conversion d'un ordre refusées pour un produit suivi par série |

Fonctions : `pp_batch_links`, `pp_batch_genealogy` (internes) ; actions `batches`, `genealogy`, `batch_options` de
`production_order` (lecture), champs `batch_id` (sortie / retour) et `batch_number` (entrée). Le choix de lot passe par
le réglage de session `qerp.pp_batches`, lu par `pp_order_stock` ; le retour sans lot nommé passe par une branche ajoutée
à `apply_stock_movement_batches` (patch contrôlé de la définition V343).

**Constats pour le propriétaire (non tranchés)** :
- un lot périmé **nommé** sortait même si Stocks était en « tout bloquer » : refusé depuis V550 (§10) ;
- chaque entrée partielle sans numéro crée un nouveau lot `LOT-` ;
- les quantités de la généalogie sont par ordre, sans prorata entre plusieurs lots produits par le même ordre ;
- l'ordre de répartition d'un retour sans lot (péremption la plus lointaine d'abord, inverse du FEFO) est un choix technique, pas
  une décision du propriétaire ; « dernier lot sorti d'abord » est l'autre option ;
- la contre-passation d'une consommation automatique suit la même branche de retour (scénario SQL : 7 rentrés dans les lots sortis, aucun lot nouveau).

## 10. Réconciliation avec main (lot 1 du 28/12/2026, V550)

Audit complet : `QERP-audits/PRODUCTION-APRES-MVP/AUDIT_PRODUCTION_2026-12-28.md` (hors dépôt).

- V383 est appliquée au nuage depuis le 22/12/2026 : elle ne se réécrit pas et ne se renumérote pas. V384, V385 et V550 n'y sont pas.
- V383, V384, V385 puis V550 se rejouent sans erreur sur une base déjà à V533.
- **D3** : `src/api/production-order-write.ts` garde le même `request_id` pour une même saisie jusqu'à sa réussite.
- **D18** : `pp_order_stock` refuse (QG053) un lot nommé périmé quand les Stocks sont en `block_all`.
- **D17** : `pp_batch_links` n'a plus de clause `SET`. PostgreSQL l'intègre à la requête et ne lit que l'ordre ou le lot demandé.
  Index partiel `stock_movements_production_order`.

Mesure sur 10 000 ordres et 40 000 mouvements, résultats identiques (PostgreSQL 18.3 local, une exécution) :

| Lecture | V385 | V550 |
|---|---|---|
| Recherche de 50 lots | 86 ms | 5 ms |
| Lots d'un ordre | 42 ms | moins de 1 ms |
| Arbre d'un lot (code inchangé) | 119 ms | 76 ms |

## Justesse comptable (lot 2 après MVP, V551, V552 et V554, 28/12/2026)

| Défaut | Correction |
|---|---|
| D1 | L'écart de clôture est une revalorisation datée (`stock_revaluations`), répartie sur les couches de l'ordre encore en stock et rejouée par `inventory_month_end_snapshot`. La part suit les quantités de **cet ordre**, et non plus tout le stock de l'article. Les ordres déjà clôturés sont repris si rien n'a bougé, sinon signalés. |
| D4 | Une confirmation et sa contre-passation contrôlent la période des Stocks. |
| D5 | `missing_cost_control` (avertir par défaut, décision du propriétaire) : l'ordre nomme les composants sans coût moyen, le lancement peut être bloqué, une sortie à un coût de 0 reste signalée. |
| D6 | `wip_post` au dernier jour d'un mois terminé ; `wip_cancel` avec motif contre-passe les deux écritures à leurs dates ; « à refaire » si un fait du mois a changé. |
| D10 | `production_close_issues` alimente l'étape 14 de `gl_close_checklist`, au niveau `production_settings.close_control` (avertir par défaut). |
| D13 | `check_confirmed_quantity` (vrai) : enchaînement des opérations et quantité de l'ordre avec `over_receipt_pct`. |
| D15 | `allow_future_dates` (faux) ; la clôture ne précède pas le dernier fait de l'ordre. |

Une écriture d'écart ou d'en-cours ne se contre-passe plus seule depuis le grand livre. D14 (décision du propriétaire, 28/12/2026) :
la consommation automatique compte aussi le rebut, calcul inchangé, règle 5 corrigée. Tests : `production-closing.sql`, `production-controls.sql`, `production-missing-cost.sql`, parcours 136.

## Atelier simple (lot 3 après MVP, V555, 29/12/2026)

| Besoin | SAP | QERP |
|---|---|---|
| Déclarer l'ordre entier | CO15 | Action `finish` : opérations, reste des composants et entrée, dans une seule transaction |
| Tout sortir | Liste de prélèvement (CO27) | `issue` avec `all:true`, hors composants en consommation automatique |
| Entrée automatique (D19) | Clé de commande avec entrée automatique | `production_settings.auto_receipt`, faux par défaut ; `confirm` accepte `receive` et `issue_remaining` sur la dernière opération |
| Modifier (D8) | CO02 | `update`, ordre créé seulement, droit `production.order` |
| Annuler un TECO (D9) | CO02, annuler la clôture technique | `reopen`, ordre terminé non clôturé, motif et droit `production.close` |
| Annuler une entrée (D12) | Mouvement 102 | `reverse_receipt`, mouvement `production_receipt_return` au coût moyen du jour, dans le même lot |
| Manquants (D22) | CO24 | `missing_count` et `missing` par composant, filtre `missing` |

La liste est filtrée par la base (`status`, `search`, `late`, `missing`, `from`, `to`, `limit` 500 au plus 2 000) et rend `total`.
L'écran suit les standards Maintenance : `useGrid`, fiche latérale, une action principale, saisie en panneau, décision courte en fenêtre.
Pièces jointes : type `production_order`, droit `production.order` ou `production.execute`, verrouillées à la clôture et à l'annulation.
Les revues de nomenclature, de gamme et de version s'ouvrent aussi en panneau latéral. L'en-cours a son propre onglet.
Tests : `production-workshop.sql`, `production-orders.test.ts`, `ProductionOrders.test.tsx`, parcours 136.

## Rôles et pilotage (lot 4 après MVP, V556, 29/12/2026)

| Défaut | Correction |
|---|---|
| D7, aucun rôle Production | `production_operator`, `production_planner`, `production_manager`, pour toutes les sociétés, sans `production.settings` ; droit `production.export` |
| D20, menu | Transactions en quatre groupes ; prévisions et programme directeur quittent les Rapports, les anciennes adresses redirigent |
| D25, réponses rejouables sans fin | `request_retention_days` (90, de 30 à 3650) ; chaque écriture efface au plus 20 réponses périmées de sa société |
| D26, tableau de bord | `production_order('dashboard')` : chaque compteur suit le filtre de la liste qu'il ouvre |
| D27, comptes rangés dans les Stocks | rôles `PRODUCTION_*` sous `PRD` ; Production → Paramètres → Comptabilisation, et transfert dans l'onglet Transactions |
| D28, écrans figés | `production_signals`, une ligne par société, écrite à la validation ; relecture groupée (`production-refresh.ts`) |

Les montants d'en-cours et les fiches à valider demandent `production.read`, `manage` ou `close`, comme leurs écrans.
Un ordre est fini à la date de sa dernière confirmation. Sans date de besoin, son respect ne se mesure pas.
Les rôles créés par une société qui lisaient déjà la Production reçoivent `production.export` : personne ne perd l'export.
Tests : `production-pilotage.sql`, `ProductionDashboard.test.tsx`, `production-refresh.test.ts`, parcours 136.

## Écrans au standard commun (lot séparé, 29/12/2026, sans migration)

- **Listes** (`LedgerList`) : nomenclatures, gammes, versions, postes, besoins à convertir, en-cours et comptabilisations. Tri, filtres et ordre des colonnes dans les en-têtes, 15 lignes par page, fiche la plus récente d'abord.
- **Paramètres** : une carte par sujet, chacune avec son motif et son enregistrement. Une saisie en cours demande confirmation avant de changer d'onglet ou de page.
- **Cadre** : bandeau d'aide et badge « En développement ».
- **Restent en tableau simple** : l'arbre de traçabilité, dont l'ordre porte le sens, et le programme directeur, lu page par page dans la base (un filtre d'écran ne verrait que les pages chargées).

Tests : `ProductionSettingsCard.test.tsx`, `ProductionEngineering.test.tsx`, parcours 136 (accessibilité et anglais).
