# Immobilisations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Fiabiliser les chiffres et terminer les parcours du module Immobilisations.

**Architecture:** PostgreSQL reste le moteur unique. Une migration jumelle corrige la vue KPI et expose reporting mensuel et plan de dotations sans écriture ; Java transmet ces mêmes fonctions. Les hooks paginent les lectures Supabase et isolent les caches par société.

**Tech Stack:** PostgreSQL, Java/Spring, React/TypeScript, TanStack Query, shadcn/Radix, Vitest, JUnit/Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-04-immobilisations-design.md`

## Global Constraints

- Respecter AGENTS.md ; migrations jumelles, droits serveur et société courante.
- Réutiliser le moteur et le design system ; pas de déploiement de base métier.
- Préserver les modifications utilisateur ; exécution dans le checkout courant, branche `module/stocks` (pas main).

## Review Focus

- Bien entièrement amorti non cédé : conservé dans le registre et les totaux.
- Cumul de reprise : historique antérieur inconnu rendu NULL, cumul postérieur exact.
- Période de cession et contrepassation : pas de double comptage ni projection après sortie.
- Petite limite serveur et changement de société : aucune liste tronquée ni réponse ancienne réutilisée.
- Échec de lecture : pas de contrôles « Pass » ou d'export construit sur des données absentes.

## Task 1 — Lectures SQL et API

Files: `ImmobilisationsIT.java`, migration V200 et jumelle Supabase, `AssetsController.java`, `SchemaMigrationIT.java`, contrat OpenAPI.

Interfaces : fonctions `get_asset_depreciation_plan(_asset uuid)` et `get_asset_reporting(_from date, _to date)`, retournant des tableaux JSON ; routes `/assets/{id}/depreciation-plan` et `/assets/reporting`.

- [x] Ajouter et exécuter les tests d'intégration rouges : KPI actif/entièrement amorti, cumul d'ouverture, cession, projection dégressive selon paramètres, isolation et lecteur sans droit.
- [x] Corriger la vue et implémenter les lectures sans mutation ; qualifier les colonnes.
- [x] Exposer les fonctions par Java, mettre à jour le manifeste et le contrat généré.
- [x] Exécuter `ImmobilisationsIT`, tests API et schéma, puis `db:check-twins`.

## Task 2 — Lectures front exhaustives et isolées

Files: hooks `use-asset-data.ts`, `use-fixed-assets-data.ts`, `use-asset-accounting.ts`, nouveau `use-asset-read.ts`, tests de portée.

Interfaces : un seul `useAssets` / `useAssetCategories`, `useAssetDepreciationEntries`, `useAssetDepreciationPlan(assetId)`, `useAssetReporting(from,to)`.

- [x] Tests rouges : pages partielles, société absente/changée, erreur visible, contrat API/Supabase.
- [x] Implémenter les lectures et factoriser les hooks dupliqués ; invalider les plans et rapports après mutations.
- [x] Vérifier les tests ciblés.

## Task 3 — Pages et actions réelles

Files: `FixedAssets.tsx`, `AssetsMasterData.tsx`, `AssetsReporting.tsx`, `AssetsTransactions.tsx`, `AssetsControl.tsx`, tests des pages.

Interfaces : types et hooks de Task 2 ; format du plan (mois, VNC ouverture, dotation, cumul, VNC clôture, origine).

- [x] Tests rouges sur vrais boutons, export filtré et plan serveur ; erreurs sans faux vide.
- [x] Brancher création sur le formulaire existant, exporter le registre filtré, remplacer les calculs React par les lectures serveur.
- [x] Réinitialiser le détail/formulaire lors d'un changement de société ; afficher erreurs et reprise sur toutes les pages concernées.
- [x] Vérifier les tests ciblés et l'interface responsive.

## Task 4 — Vérification et revue

- [x] Exécuter suite Vitest, TypeScript, lint, build, OpenAPI et migrations ; tests Java ciblés de calcul, cession, contrepassation et passage GL.
- [x] Faire relire l'ensemble par un agent de revue indépendant, corriger les défauts importants avec preuve.
- [x] Documenter les résultats et limites sans prétendre à un déploiement ni une recette métier.

## Complément réalisé — acquisitions sans ressaisie

- [x] Vérifier les parcours officiels SAP, Sage et Odoo et consigner leur adaptation dans la spécification et l'audit 40.
- [x] Livrer V201 et sa jumelle : numérotation serveur, paramètres de catégorie, création depuis une ligne AP effectivement comptabilisée et coût converti figé.
- [x] Protéger les sources, rendre la création idempotente et permettre une annulation motivée avant tout usage, avec audit durable.
- [x] Exposer les fonctions via Java et Supabase, intégrer les deux registres et actualiser le manuel `/docs`.

## Résultats de vérification — 4 décembre 2026

| Contrôle | Résultat observé |
|---|---|
| Suite front complète | **192 fichiers, 1 081 tests réussis**, aucun ignoré ; `VITEST_MAX_WORKERS=1 npm test -- --testTimeout=30000 --hookTimeout=30000`. |
| Java unitaire | 55 tests exécutés, 1 ignoré, aucun échec ni erreur. |
| Intégration PostgreSQL / API | **48 tests réussis**, dont acquisitions 7, plans 7, GL 19, cycle immobilisation 1, contrat 4, schéma 7 et API 3. |
| Chromium | **8 parcours réussis** dans `stock-assets-responsive.spec.ts`, dont acquisition mobile, reprise du montant exact, filtrage/export, permissions et focus. Capture mobile inspectée à 320 px. |
| Production et types | `npm run build`, TypeScript app et configuration : codes de sortie 0. |
| Lint | Aucun échec ; 0 erreur, 1 113 avertissements. |
| Contrats et migrations | `api:check` réussi ; `db:check-twins` réussi, 159 paires V16–V182. |
| Interface et traductions | `design:check` et `i18n:check` réussis. |
| Budget du premier écran | **Échec : 278,4 Ko gzip pour un plafond de 278,3 Ko.** Plafond conservé ; écart de 0,1 Ko à traiter. |
| Cohérence du diff | `git diff --check` réussi. |

Les premiers passages front à 5 secondes ont dépassé le délai sur ce poste ; la suite complète ci-dessus passe avec les mêmes assertions et un délai de 30 secondes. Un essai supplémentaire de simplification des imports, destiné au budget, a rencontré un échec de démarrage d'un worker après 18 tests réussis ; cet essai a été annulé et les imports de la version intégralement vérifiée sont rétablis. L'exclusion expérimentale des fixtures du CSS a également été annulée faute de gain suffisant. Aucun seuil ni test n'a été assoupli pour le budget.

Preuves locales : `tmp/assets-vitest-verified.log`, `tmp/assets-java-verified.log`, `tmp/assets-browser-verified.log`, `tmp/assets-build.log`, `tmp/assets-*-final.log`. Les journaux sont des fichiers de recette ignorés par Git.

Les défauts de calcul et de protection des sources relevés en revue indépendante ont été corrigés avec régressions SQL/Java. Les règles AP historiques et les UUID de liaison ont la portée décrite dans [l'audit 40](../../audit-erp/40-immobilisations-fiabilite-et-acquisitions.md). À la clôture de la recette initiale du 4 décembre, PostgreSQL de recette jetable nettoyé ; aucune migration métier ni publication à cette date. Les modifications utilisateur déjà présentes sont conservées.

## Dernière revue et déploiement — 5 décembre 2026

Le propriétaire autorise ensuite une dernière revue et la migration des deux environnements. Les migrations sont renumérotées **V200/V201** car V181/V182 sont déjà occupées par la paie ; les ressources historiques du paquet installé sont préservées. Les instructions initiales de non-déploiement décrivent le périmètre du 4 décembre et sont remplacées pour cette opération par [le plan de déploiement](2026-12-05-immobilisations-deployment.md).

Cinq régressions supplémentaires ont été observées rouges puis vertes : durée configurable, brouillons de catégories et de coefficients propres à la société, erreurs et reprise. Trente tests ciblés passent ; les huit parcours Chromium passent sur les artefacts finaux. Types app/config, builds, lint ciblé (0 erreur), contrat OpenAPI et migrations jumelles sont vérifiés.

Les deux artefacts assemblés conservent 735 sources hors lot et 19 fichiers publics. Le budget des artefacts publiés passe sans modifier le seuil : 278,2 Ko sur site et 278,3 Ko nuage, pour 278,3 Ko autorisés. Ces mesures concernent les paquets assemblés à partir de l'installation existante et des seuls changements Immobilisations.

Sur site : sauvegarde, restauration répétée en V188, migration V200/V201, 295 tables et 8 fichiers d'API préservés, API saine et 356 fichiers frontend vérifiés. Supabase : archive complète de 6 329 989 octets, 168 empreintes historiques contrôlées, migration atomique, 327 tables d'origine vérifiées, fonctions et droits contrôlés, 356 fichiers frontend vérifiés. Détail et portée dans l'audit 40 ; aucune fusion ni publication Git.
