# 48 — Bilan du module Maintenance (EAM) : évolution et état au 19/12/2026

Audit général établi sur `main` à `2e96cdc` (après la fusion de la PR #60), sur la base du nuage
`ymomubgdhufwtbsqqnas` (lecture seule) et sur les rapports précédents : `docs/maintenance-matrice-p0.md`,
`docs/recette-maintenance-mvp.md`, `docs/maintenance-technique.md`, audit 47 (branche `docs/revue-pp-eam`).
Chaque chiffre ci-dessous a été relevé ou exécuté le 19/12/2026, sauf mention contraire.

## 1. Verdict

Le MVP technique de la Maintenance est **terminé, fusionné et déployé** (nuage et sur site). Les 80 capacités P0
sont réalisées, 23 recettes sur 25 sont couvertes par des tests automatisés. Les deux restantes dépendent de
modules qui n'existent pas encore (Production, Arrêts). **Ce qui manque n'est plus du développement** : c'est la
recette métier du propriétaire et un essai sur les données réelles d'une société.

| Indicateur | Valeur |
|---|---|
| Capacités P0 du MVP | 80 / 80 (`docs/maintenance-matrice-p0.md`) |
| Recettes UAT | 23 couvertes, 1 partielle (UAT-18), 1 non testable (UAT-11) |
| Écarts de l'audit 47 | EAM-1, EAM-2, EAM-3 corrigés et livrés ; EAM-4 abandonné en l'état ; EAM-5 et EAM-6 dépendants |
| Recette métier du propriétaire | À faire (fiche `docs/guides/maintenance-reception-metier.md`, 20 contrôles) |
| Utilisation réelle | Aucune : dans le nuage, 12 ordres, tous dans la société de test |

## 2. Évolution

| Date | Étape | Livraison |
|---|---|---|
| 10/12/2026 | Décision : la Maintenance avant la Production ; Gate A (audit EAM-LOT-00) puis Gate B | Périmètre : socle EAM + corrective, MVP réduit, équipements repris de `inventory_equipment` |
| 11/12/2026 | MVP complet ; migrations renumérotées deux fois (V230 → V250 → V265) pour suivre `main` | PR #38 fusionnée ; V265–V270 déployées dans le nuage |
| 16/12/2026 | Finition : matrice P0 80/80, parcours dans le nuage, audit d'accessibilité | PR #46 fusionnée ; parcours 111–126 verts dans le nuage ; axe-core 0 violation A/AA |
| 19/12/2026 | Audit 47 (revue Production + Maintenance), puis corrections | PR #60 fusionnée ; V350–V351 déployées ; anglais ; documentation ; section « 13. Maintenance » de `/docs` |

Trois lots en neuf jours, chacun fusionné après une CI verte et rejoué de bout en bout. Le module n'a connu aucune
régression signalée après fusion.

## 3. Ce que fait le module

Cycle complet à la manière de SAP PM : **avis → ordre → préparation → libération → exécution → confirmation →
clôture technique → clôture financière**.

- **Données de base** : emplacements fonctionnels (arbre), équipements (repris du registre Stocks, hiérarchie,
  équipements mobiles, lien à l'immobilisation), classes et caractéristiques, postes de travail avec taux horaire,
  calendriers industriels, gammes versionnées avec contrôles, nomenclatures et prestations, import Excel tout ou rien,
  étiquettes QR et identification par code.
- **Corrective** : avis (déclaration au téléphone, symptôme, cause, dommage, partie d'objet), ordre de travail,
  libération par une autre personne que l'auteur (paramétrable), sorties et retours de pièces en vrais
  `stock_movements`, temps saisis et contre-passés, contrôles obligatoires avant clôture (paramétrable).
- **Préventif** : plans calendaires et au compteur, points de mesure, seuils et alertes, stratégies, simulation
  sur l'horizon, appel unique même en double saisie.
- **Planification** : Gantt déplaçable (aussi au clavier), capacité et conflits expliqués, reports motivés, arrêts
  planifiés regroupant les ordres, planning figé (référence) avec approbation par une autre personne
  (paramétrable), réalisé comparé au planning.
- **Achats** : besoin résiduel de pièces → une seule demande d'achat brouillon.
- **Coûts et comptabilité** : coûts prévus / réels par ordre ; main-d'œuvre passée sur deux comptes choisis ;
  pièces sur le compte choisi (V350, vide = variation de stock) avec la section analytique de l'ordre ; comptes
  suivis lorsqu'ils sont remplacés dans le plan (V351).
- **Indicateurs** : MTTR, MTBF, disponibilité (modèle de temps d'ouverture paramétrable), Pareto des défaillances,
  respect du préventif ; « non disponible » quand une donnée manque, jamais zéro.
- **Contrôle et exports** : ordres en retard, avis non traités, écarts d'heures ; exports Excel / CSV / PDF.

## 4. Mesures techniques

| Élément | Mesure |
|---|---|
| Migrations | 8 : V265–V270 (socle → modèle de temps), V350 (compte et analytique des pièces), V351 (comptes remplacés) ; 5 373 lignes SQL |
| Tables | 39 tables `eam_*` |
| Point d'entrée | `public.maintenance(_action, _data)`, SECURITY DEFINER ; environ 130 actions (comptage approximatif dans les migrations) |
| Droits | 14 droits `maintenance.*` (déclarer, préparer, libérer, exécuter, clôturer, clôturer financièrement, données de base, ingénierie, préventif, relevés, approbation du planning, rapports, export, paramètres) ; seul l'administrateur les a par défaut |
| Sur site | `MaintenanceController` (API Java), même point d'entrée |
| Front | 28 fichiers, 4 343 lignes (pages, composants, crochets, logique) ; menu standard dans la section Stocks |
| Langues | Français et anglais (catalogue `maintenance`, 912 clés) ; les refus de la base restent en français |

## 5. Sécurité (vérifiée sur la base du nuage, en lecture seule)

| Contrôle | Résultat |
|---|---|
| Tables `eam_*` sous RLS | 39 / 39 |
| Écriture directe par un utilisateur (INSERT / UPDATE / DELETE pour `authenticated`) | 0 |
| Droits du rôle anonyme sur `eam_*` | 0 |
| Fonctions internes `eam_*` exécutables par un utilisateur | 0 |
| `public.maintenance` exécutable par le rôle anonyme | Non |

S'y ajoutent, prouvés par les tests : société résolue côté serveur depuis le profil et comparée à la société
attendue (changement de société dans un autre onglet refusé), module vérifié actif sous verrou, idempotence par
identifiant de requête, version périmée refusée (409), séparation des tâches, isolation stricte des sociétés
(`IsolationSocietesIT`).

## 6. Tests

| Niveau | Contenu | Dernier résultat |
|---|---|---|
| Intégration Java (vraie base PostgreSQL) | `MaintenanceCorrectiveIT` (5), `MaintenanceEamCompletIT` (10) | Verts en CI (PR #60) |
| Unitaires front (Vitest) | 6 fichiers, 35 tests (logique, import, libellés, modèle de temps, clés de traduction) | Verts en CI |
| Parcours navigateur | 17 fichiers, 18 tests : 111, 113–128 | Sur site le 19/12 : 111, 113–126, 128 verts sur une base en V351. Nuage le 16/12 : 111–126 verts. 127 (axe-core) vert en CI |
| Téléphone | Parcours 125 à 390 px, aucun débordement | Vert |
| Accessibilité | Parcours 127, WCAG 2.0 / 2.1 / 2.2 A et AA, 14 pages et onglets | 0 violation |

**Limite** : tous les parcours écrivent dans la société de test « E2E QUOREICH » avec des données qu'ils créent.
Aucun essai n'a été fait avec les données réelles d'une société (voir §8, R-2).

## 7. Écarts restants

| # | Gravité | Écart | Raison | Suite |
|---|---|---|---|---|
| E-1 | Haute (recette) | Recette métier du propriétaire non faite | Étape du propriétaire | Dérouler `docs/guides/maintenance-reception-metier.md` |
| E-2 | Moyenne | Jamais essayé sur les données d'une vraie société | Les parcours créent leurs propres données | R-2 |
| E-3 | Dépendance | UAT-11 : conflit Production / Maintenance non testable | La Production n'ordonnance pas encore (PR #49, Codex) | Après le lot d'ordonnancement PP |
| E-4 | Dépendance | UAT-18 : arrêt réel compté une seule fois | Pas de module Arrêts ; pannes déclarées à la main | Lot « Arrêts » (non attribué) |
| E-5 | Basse | Coût unitaire des pièces lisible par tout utilisateur de la Maintenance | EAM-4 abandonné en l'état (audit 47 §7) : masquer il faudrait masquer aussi les coûts de la fiche d'ordre | À reprendre si les coûts deviennent confidentiels |
| E-6 | Dépendance | Poste de travail partagé Production / Maintenance (D2) et sites rattachés au module Production (PP-5) | Côté Production | Avec Codex |
| E-7 | Basse (UX) | Écrans les plus denses (`MaintenanceTransactions.tsx`) longs à lire | Audit 47 §5 | Allègement après la recette |
| E-8 | Documentation | L'audit 47 n'est pas dans `main` | Branche `docs/revue-pp-eam` poussée, sans PR | Ouvrir sa PR |

## 8. Hors MVP, constatés absents (comparaison avec SAP PM)

Absences vérifiées dans les migrations, données à titre d'information et non comme défauts du MVP :
permis de travail et consignation (SAP WCM), garanties des équipements, réparation de pièces réparables
(reconditionnement), notifications par e-mail, saisie hors ligne sur le téléphone.

## 9. Recommandations, par ordre

1. **R-1** : faire la recette métier avec la fiche (20 contrôles), deux personnes distinctes pour la libération.
2. **R-2** : essai sur la copie locale `qerp_reel` (ROXGOLD) : activer le module, saisir le paramétrage, prendre
   de vrais équipements du registre Stocks, puis jouer les parcours 111, 113 et 121. Jamais sur la production.
3. **R-3** : fusionner l'audit 47 (`docs/revue-pp-eam`) pour que le dossier soit complet dans `main`.
4. **R-4** : décider avec Codex du poste de travail partagé (D2) avant l'ordonnancement de la Production.
5. **R-5** : choisir parmi les absences du §8 celles qui comptent pour les clients visés (la consignation est
   souvent exigée dans les mines).
