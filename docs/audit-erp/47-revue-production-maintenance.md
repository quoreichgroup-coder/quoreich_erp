# 47 — Revue complète Production (PP) et Maintenance (EAM) et définition du MVP final

Revue du 19/12/2026, demandée par le propriétaire : « revoir le module PP et EAM entièrement sur tout ce que Codex a
fait, de A à Z : logique, responsive, UI/UX, sécurité, intégration ; améliorer l'existant et définir le MVP final ».

**Périmètre lu.** Production : PR #49 (`wip/codex-2026-12-10`), migrations V271–V308, V327, V328 (≈ 3 700 lignes
SQL), `ProductionController`, 13 composants et la page `ProductionEngineering` (≈ 2 000 lignes), docs
`docs/impove/MVP_PP/`. Maintenance : `main`, migrations V265–V270 (≈ 5 200 lignes SQL, 41 tables, 135 fonctions),
`MaintenanceController`, 24 écrans (≈ 4 300 lignes), `docs/recette-maintenance-mvp.md`, mandat
`docs/impove/MVP_EAM/QERP_EAM_MVP_START.md`. Frontières : audit 46 (décisions D1–D5 du 17/12).

**Méthode.** Lecture du code et balayage automatique du SQL (tables sans politique, droits d'écriture accordés,
`SECURITY DEFINER`, SQL dynamique, verrous, contrôle des droits par action). Aucune exécution à la largeur d'un
téléphone pour la Production : la machine n'avait que 0,9 Go libres ; ce point reste **non vérifié** (§5).
Règle en vigueur : la Production est confiée à Codex ; cette revue ne modifie aucun code PP, elle recommande.

## 1. Verdict

| | Production (PP) | Maintenance (EAM) |
|---|---|---|
| Ce qui existe | Ingénierie : sites, nomenclatures multiniveaux, gammes, ressources, versions de production, prévisions, plan de la demande, PDP (MPS) | Cycle complet : objets techniques, avis, ordres, pièces, achats, confirmations, préventif / conditionnel, planning, arrêts planifiés, coûts, fiabilité, indicateurs |
| Peut-on produire dans QERP ? | **Non** : aucun ordre de fabrication, aucune sortie de composant, aucune réception de produit fini, aucun coût | **Oui** : de l'avis à la clôture financière |
| Sécurité | Très bonne (tables fermées, une fonction par objet, séparation des tâches) | Très bonne (même modèle, séparation des tâches paramétrable) |
| Tests | Logique métier hors CI (scripts Python) ; aucun parcours navigateur | 23 / 25 recettes couvertes (IT + 16 parcours nuage et sur site, dont un à 390 px) |
| Avancement MVP estimé | ≈ 30 % du périmètre P0 du lancement (WP-01, WP-02, WP-03 partiel) | ≈ 90 % (restent UAT-11, UAT-18 et les corrections §3) |

## 2. Production : constats

### 2.1 Ce qui est bien fait (à conserver)

- **Tables fermées** : RLS sans politique et `REVOKE ALL` pour `authenticated` sur les 21 tables ; seule voie
  d'accès : `production_bom`, `production_bom_structure`, `production_routing`, `production_version`,
  `production_forecast`… (`SECURITY DEFINER`, `search_path = pg_catalog`).
- Chaque appel vérifie : société du profil **et** `expected_tenant` envoyé par l'écran, modules Production et
  Stocks actifs, droit (`production.read` / `manage` / `approve` / `resources_manage`), liste blanche des
  paramètres, `request_id` (idempotence), `row_version` (40001 si la pièce a changé).
- **Séparation des tâches** : l'approbateur ne peut être ni l'auteur, ni le dernier modificateur, ni le soumetteur,
  ni un éditeur du journal (V272, V285, V286).
- Calcul de nomenclature en **fractions exactes** (numérateur / dénominateur), refus des cycles, nomenclature
  enfant approuvée, même site, même unité (V273).
- Clés vers d'autres tables couvertes par le contrôle d'isolation (V327) ; tables rattachées au module (V328).
- Écrans traduits FR / EN (`src/i18n/locales/*/production.json`) ; menu conforme au standard des modules.

### 2.2 Défauts et écarts

| # | Gravité | Constat | Preuve | Recommandation |
|---|---|---|---|---|
| PP-1 | Haute | **Pas d'exécution** : ni ordre de fabrication, ni réservation / sortie de composants, ni confirmation, ni entrée du produit fini, ni coût. Les « Transactions » ne contiennent que les files d'approbation. | `VIEW_TABS` (`ProductionEngineering.tsx:31`) ; MVP_BACKLOG VS-06 à VS-10 « BLOCKED_DOR » | Lot d'exécution manuelle minimal (§4.2) |
| PP-2 | Haute | **Verrou de la ligne `tenants`** (`FOR UPDATE`) dans chaque écriture et dans l'explosion de nomenclature : il bloque toute insertion de la société qui vérifie une clé vers `tenants` (paiements, réceptions…) pendant le calcul. | V271–V289 (15 migrations), ex. `V278:22` | Nouvelle migration : verrou consultatif par société et par objet (`pg_advisory_xact_lock`), aucun verrou pour la lecture |
| PP-3 | Haute | **Logique métier hors CI** : séparation des tâches, cycles, idempotence, calcul doré (100 × (2×4 + 3×2) = 1 400) ne sont testés que par `scripts/schema/test-production-*.py`, que la CI ne lance pas. Côté Java : un seul test de contrôleur avec simulacre. | `.github/workflows/ci.yml` ; `services/api/src/test` | Porter les scénarios en `ProductionIT` (Testcontainers), comme `MaintenanceEamCompletIT` |
| PP-4 | Haute | **Aucun parcours navigateur** (ni nuage, ni sur site, ni 390 px), contre la règle « parcours nuage + sur site verts avant de pousser ». | `tests/e2e` : aucun fichier Production | Parcours 1xx : nomenclature → approbation par un second membre → gamme → version → explosion ; variante 390 px |
| PP-5 | Moyenne | **`core_sites` rattaché au module Production** : si la Production est désactivée, les sites deviennent illisibles, alors que la Maintenance, la numérotation (`{SITE}`) et les Stocks en ont besoin (audit 46, D5 : objet transverse). | V328 `company_resource_module` : `^(production_|core_site)` | Rattacher `core_sites` / `core_site_events` à `Admin` |
| PP-6 | Moyenne | **Poste de travail dépendant de la Maintenance** : une ressource de production est un lien vers `eam_work_centers` et exige le module Maintenance actif (V281:103). Une usine sans Maintenance ne peut pas définir ses ressources. | V281 | Décision D2 (poste de travail partagé, avec un type production / maintenance) : à réaliser avec Codex |
| PP-7 | Moyenne | **Séparation des tâches codée en dur**, sans paramètre ni table de paramètres Production (règle « tout paramétrable » ; la Maintenance a `release_second_person`, `baseline_second_person`). | V272:68, V285:142, V286:246 | `production_settings.approval_second_person` (défaut vrai), droit `production.settings` |
| PP-8 | Moyenne | **Publication du PDP / plan de la demande** avec le seul droit `production.manage` : pas de droit distinct pour figer un programme. | V293, V302, V308 | Droit `production.plan_publish` (ou réutiliser `production.approve`) |
| PP-9 | Basse | **Unités** : l'enfant doit avoir exactement l'unité de la ligne ; aucune conversion. | V273:23, :72 | Brancher les conversions du lot Stocks STK-UOM quand il sera livré |
| PP-10 | Basse | Refus d'état des prévisions sur site en 500 au lieu de 409 (`/production/forecasts/{action}` absent de `isProductionAction`). | `DatabaseRefusalAdvice.java:74` | **Corrigé dans l'arbre de travail de la PR #49** (non commité, avec son test) ; à reprendre par Codex |
| PP-11 | Basse | Fichier de test enregistré avec accents cassés (CI rouge). | `ProductionVersions.test.tsx` | **Réparé dans l'arbre de travail** (12 / 12), non commité |

### 2.3 Planification (VS-04 MRP)

Le calcul des besoins nets est bloqué à juste titre : `VS_04_MRP_DOR_LOCAL.md` liste cinq décisions ouvertes
(périmètre site → dépôts, stock disponible pour la planification, réceptions datées, paramètres de planification de
l'article, cas dorés). Les lots Stocks de l'audit 45 (emplacements STK-EMP livré, lots, unités) et le registre des
numérotations répondent en partie aux deux premières. **Aucune n'est encore signée.**

## 3. Maintenance : constats

### 3.1 Ce qui est bien fait

- Même modèle de sécurité : 41 tables en lecture seule par société, écriture par `maintenance(action, data)` ;
  chaque gestionnaire d'écriture appelle `eam_require(<droit>)` (14 droits `maintenance.*`) ; idempotence par
  `request_id` avec empreinte SHA-256 de la requête ; verrou partagé sur l'activation du module.
- Séparation des tâches **paramétrable** (`release_second_person`, `baseline_second_person`).
- Intégration réelle : sorties et retours de pièces en `stock_movements` (V265), demandes d'achat sans doublon
  (V268), clôture financière qui refuse tant qu'il reste des engagements d'achat et passe la main-d'œuvre au GL
  avec la section analytique de l'ordre (V269).
- Recette : 23 / 25 couvertes ; audit axe-core WCAG 2.2 AA des 14 pages ; 390 px sans débordement (P125).

### 3.2 Défauts et écarts

| # | Gravité | Constat | Preuve | Recommandation |
|---|---|---|---|---|
| EAM-1 | Haute | **Pièces consommées passées comme une sortie de stock ordinaire** : DR 6031 / CR 311, libellé « Sortie de stock — maintenance_issue », **sans section analytique** de l'ordre. Le coût des pièces par équipement n'existe donc que dans les tables EAM, pas au GL ; seule la main-d'œuvre porte l'analytique. | V265:977 ; `on_stock_movement_je` (V132) : branche générique | Migration : propager `analytic_value_id` de l'ordre sur la ligne de charge ; rôle de comptabilisation paramétrable `MAINTENANCE_CONSUMPTION` (défaut = `STOCK_VARIATION`, compte choisi par l'expert-comptable) |
| EAM-2 | Moyenne | **Comptes de main-d'œuvre saisis par identifiant** dans `eam_settings` (`labour_expense_account_id`, `labour_absorption_account_id`), hors du modèle des rôles de comptabilisation : ils n'apparaissent pas dans l'onglet « Comptabilisation » et `replace_gl_account` / `apply_chart_migration` ne les redirigent pas. | V269:256 | Deux rôles `MAINTENANCE_LABOUR` / `MAINTENANCE_ABSORPTION` ; reprise des valeurs actuelles |
| EAM-3 | Moyenne | **Écrans en français seulement** (aucun `maintenance.json`), alors que la Production et la RH sont en FR / EN. | `src/i18n/locales/` | Extraction des libellés (≈ 500 chaînes repérées) en `fr/maintenance.json` + `en/maintenance.json` |
| EAM-4 | Basse | Coût unitaire des pièces sorties (`eam_work_order_issues.unit_cost`) lisible par tout membre de la société par l'API REST du nuage, alors que les rapports de coûts exigent `maintenance.reports`. | V265:262, politique « Lecture société » | Retirer la colonne de la lecture directe (grant par colonne, comme `tracking_connections`) ou l'exposer par une vue protégée |
| EAM-5 | Dépendance | UAT-11 (conflit Production–Maintenance) : impossible tant que la Production n'ordonnance pas. | recette §UAT-11 | Reporter après le lot PP d'ordonnancement |
| EAM-6 | Dépendance | UAT-18 (arrêt réel compté une fois) : pas de module Arrêts (D3) ; calcul de disponibilité unique à faire (D4). | recette §UAT-18 | Lot « Arrêts » (non attribué) |

## 4. MVP final proposé

### 4.1 Maintenance : MVP = l'existant + quatre corrections

1. EAM-1 analytique et rôle de comptabilisation des pièces (migration + jumelle Supabase).
2. EAM-2 rôles de comptabilisation de la main-d'œuvre.
3. EAM-3 traduction anglaise.
4. EAM-4 masquer le coût unitaire en lecture directe.

UAT-11 et UAT-18 sortent du MVP Maintenance : ils dépendent de l'ordonnancement Production et du module Arrêts.
Le MVP Maintenance est alors **livrable**, sous réserve de la recette métier du propriétaire.

### 4.2 Production : MVP = ingénierie (fait) + exécution manuelle discrète (à faire)

| Bloc | Contenu | État |
|---|---|---|
| A. Données techniques | Sites, nomenclatures, gammes, ressources, versions, approbation par un second membre | Fait (corriger PP-2, PP-5, PP-7) |
| B. Demande | Prévisions, plan de la demande, PDP figé | Fait (PP-8) |
| C. Ordre de fabrication | Création depuis une version approuvée (ou un PDP), numéro serveur, figé à la libération, statuts créé / libéré / terminé techniquement / clôturé | **À faire** (VS-06) |
| D. Matières | Réservation puis sortie des composants par `stock_movements`, retours, sorties supplémentaires motivées | **À faire** (VS-07, VS-08) |
| E. Confirmation | Temps par opération, quantités bonnes / rebutées, partielle puis finale, contre-passation | **À faire** (VS-08) |
| F. Entrée du produit fini | Entrée en stock au coût de l'ordre, une seule fois | **À faire** (VS-09) |
| G. Coût de l'ordre | Matières réelles + activité (taux des ressources), écart au standard, clôture financière avec écriture (rôles de comptabilisation) | **À faire** (VS-10, version simple) |
| H. MRP | Propositions seulement, jamais d'ordre ferme automatique | **Bloqué** par les 5 décisions de VS-04 |

**Hors MVP proposé** (à confirmer par le propriétaire, car le lancement les déclare obligatoires) : campagnes
continues minières et bilan métallurgique (VS-12, VS-13), synchronisation MES (VS-14), ordonnancement fin avec
Gantt de production (VS-05), lots et généalogie au-delà du lot Stocks STK-LOT.

### 4.3 Commun aux deux modules

- D2 : poste de travail partagé avec un type production / maintenance (PP-6), avec Codex.
- D4 : un seul calcul de disponibilité qui fusionne pannes, arrêts planifiés et arrêts de production.
- PP-5 : sites transverses (Administration).

## 5. Responsive et UI / UX

- Maintenance : vérifié par le parcours 125 (toutes les pages et onglets à 390 px, aucun débordement) et l'audit
  axe-core (P127). Point d'amélioration : les écrans les plus denses (`MaintenanceTransactions.tsx`,
  643 lignes, 26 tableaux) gagneraient des fiches en cartes à 390 px plutôt que des tableaux défilants.
- Production : tableaux dans le composant `Table` (défilement horizontal intégré), onglets en grille 2 colonnes
  sur téléphone puis en ligne à partir de `sm`. **Non vérifié en navigateur** : aucun parcours, et la revue n'a
  pas pu lancer une pile de test (mémoire libre 0,9 Go). À couvrir par PP-4.
- Production : les messages de refus de la base restent en français même en anglais (texte SQL).
  Recommandation : clé de traduction dans le refus, comme V155 le fait pour les autres modules.

## 6. Décisions demandées au propriétaire

1. **Périmètre MVP Production** : exécution manuelle discrète (§4.2 C à G) dans le MVP, minier continu et MES
   après ? Ou le pilote minier reste-t-il obligatoire dès le MVP, comme le dit le lancement ?
2. **MRP** : signer les cinq décisions de `VS_04_MRP_DOR_LOCAL.md`, ou sortir le MRP du MVP (propositions manuelles
   par le PDP) ?
3. **Maintenance** : autoriser les quatre corrections de §4.1 (côté Claude, branche `module/maintenance-…`).
4. **Production** : transmettre PP-2 à PP-8 à Codex (les corrections PP-10 / PP-11 attendent dans l'arbre de travail
   de la PR #49).
5. **Compte des pièces de maintenance** (EAM-1) : rester en 6031 par défaut, ou un compte de charge d'entretien
   choisi par l'expert-comptable ?

## 7. Décisions du propriétaire (19/12/2026) et suite

| Question | Décision | Suite |
|---|---|---|
| 1. Périmètre MVP Production | « Vérifie comment SAP fonctionne » | Voir ci-dessous |
| 2. MRP | **Sorti du MVP** | VS-04 reste en conception ; le PDP figé sert de programme |
| 5. Compte des pièces de maintenance | **Sélectionnable lors de la configuration** | V350 (branche `module/maintenance-audit47`) |

**Comment SAP organise l'exécution de la production.** SAP n'a pas un module par secteur mais trois modes
d'exécution sur la même base (articles, nomenclatures, postes de travail ou ressources, stocks, coûts) :

| Mode SAP | Pièce d'exécution | Usage | Équivalent QERP proposé |
|---|---|---|---|
| Fabrication discrète (PP-SFC) | Ordre de fabrication : libération, sortie des composants (mouvement 261), confirmation des opérations, entrée du produit fini (101), clôture | Assemblage, pièces | Bloc C à G de §4.2 |
| Industrie de process (PP-PI) | Ordre de process, avec recette (au lieu de gamme) et ressources (au lieu de postes de travail) ; en production continue, l'ordre couvre une **période** et la ligne lui est entièrement affectée | Chimie, agroalimentaire, process continu | Même ordre que le discret, avec un **type** « process / continu » et une période |
| Fabrication répétitive (REM) | Pas d'ordre : quantités confirmées par période sur une version de production | Flux constants | Confirmation par période sur une version (après le MVP) |

Sources : [SAP Learning — types de production](https://learning.sap.com/courses/discovering-the-basics-of-s-4hana-manufacturing/outlining-production-types_be2a8a49-fa57-4e47-94f4-f1f4d2a8b8f2),
[Aide SAP — ordres de process (PP-PI)](https://help.sap.com/saphelp_46C/helpdata/EN/89/a42c7a461e11d182b50000e829fbfe/content.htm),
[Aide SAP — industrie de process et production continue](https://help.sap.com/saphelp_46c/helpdata/en/8a/1a1f674e4211d182be0000e829fbfe/content.htm),
[SAP Learning — sorties pour ordre de fabrication](https://learning.sap.com/courses/exploring-business-processes-in-sap-s4-hana-discrete-shopfloor-control/posting-goods-issues-for-production-orders_f5cc56c2-9b3f-42e8-a745-a4cf185e612b),
[TechTarget — différences entre types de production SAP](https://www.techtarget.com/searchsap/answer/Whats-the-difference-between-different-SAP-production-types).
Pour la mine, SAP propose des fonctions « Mill Products / Mining » au-dessus de ce socle
([Aide SAP](https://help.sap.com/saphelp_ewm70/helpdata/en/75/a22ed6785b4029b74e29daab479956/content.htm)) ;
aucune source consultée ne décrit un bilan métallurgique dans le PP standard (non vérifié).

**Recommandation qui en découle.** Le MVP Production garde **un seul moteur d'ordre** (comme le demande le lancement :
« moteur commun configurable ») avec deux types : **discret** et **process / continu sur une période**. Le pilote minier
est alors couvert par l'ordre continu (consommations et production confirmées par période), sans module à part ; le
bilan métallurgique (teneurs, récupération) et le MES restent après le MVP. À transmettre à Codex avec PP-2 à PP-8.

**EAM-4 revu.** Les coûts d'un ordre sont lus par tout utilisateur de la Maintenance dans la fiche de l'ordre
(`read_order` renvoie `costs`, V269) : c'est le comportement voulu de l'écran, pas une fuite propre aux tables. Masquer la
seule colonne `unit_cost` ne protégerait rien. Correction retirée ; si le propriétaire veut réserver les coûts au droit
`maintenance.reports`, il faudra masquer `costs` dans la fiche **et** les colonnes de coût des tables.

## 8. Corrections Maintenance réalisées (19/12/2026, branche `module/maintenance-audit47`, non fusionnée, non déployée)

| Écart | Correction | Preuve |
|---|---|---|
| EAM-1 | V350 : compte des pièces sélectionnable dans le paramétrage (vide = variation de stock) ; section analytique de l'ordre portée sur la charge | `MaintenanceEamCompletIT.piecesConsommeesCompteEtAnalytique` (rouge avant V350) |
| EAM-2 | V351 : un compte remplacé (`replace_gl_account`, `apply_chart_migration`) est reporté dans le paramétrage, avec événement `account_replaced` | `MaintenanceEamCompletIT.compteRemplaceSuiviParLeParametrage` (rouge avant V351) |
| EAM-3 | 24 fichiers dans le périmètre i18n contrôlé, catalogue `maintenance` fr / en (910 clés) | `src/i18n/__tests__/maintenance-keys.test.ts`, `npm run i18n:check` |
| EAM-4 | Abandonné (voir §7) | — |

Non vérifié : écrans en anglais dans un navigateur et parcours 111 à 127 sur une pile portant V350 / V351.
