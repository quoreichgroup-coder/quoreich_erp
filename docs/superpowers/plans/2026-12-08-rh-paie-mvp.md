# RH et Paie MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finaliser le MVP incrémental RH/Paie sur les fonctions existantes avec des critères de réception vérifiables.

**Architecture:** PostgreSQL reste le moteur commun à Java et Supabase. Migrations additives, lectures sûres, instantanés historiques et précontrôle central ; les écrans existants réutilisent ces opérations. Aucun taux légal ni format bancaire présumé.

**Tech Stack:** React/TypeScript, TanStack Query, Spring Boot, PostgreSQL/Flyway, Supabase, Vitest, Playwright.

**Spec:** `docs/impove/QERP_Audit_RH_Paie_MVP.md` (demande de finalisation du propriétaire du 8 décembre 2026).

## Global Constraints

- Base vérifiée : main `7cbcd13b609d2bfc8388f6062c8fbdadfbccb800`, branche isolée `module/rh-paie-mvp`.
- Préserver les acquis V148–V185, les API et les bulletins comptabilisés.
- V210–V219 réservées à cette session ; V200–V203 et les travaux Immobilisations restent séparés.
- Aucun déploiement sur les bases métier ni activation réglementaire automatique.
- Toute migration Flyway a sa jumelle Supabase identique.
- Résultats documentés distinctement : code, testé, déployé, réceptionné.

## Review Focus

- Un rôle de consultation non sensible ne reçoit aucun montant par API ou accès direct.
- Une variable tardive ou une source applicable modifiée ne laisse jamais approuver un ancien calcul.
- L'aperçu serveur utilise les mêmes comptes et montants que l'écriture effectivement produite.
- Les salariés sortis applicables à la période restent sélectionnables ; les quantités ne deviennent pas des montants par erreur.
- Un dépassement de matricule et un réimport doivent terminer avec un résultat déterministe.

## Références et adaptation

- Sage 100 Paie : modèles de bulletins et assistant de préparation ; réutiliser les rubriques QERP et prévisualiser les affectations, sans moteur parallèle.
- Sage, « Importer au format VM », solution 211010150073404 : distinguer la nature de la valeur (nombre/base/montant). QERP conserve Excel/CSV, la simulation, les références uniques et l'approbation distincte.
- Sources officielles consultées le 08/12/2026 : https://www.sage.com/fr-fr/produits/sage-100-paie-rh/ et https://fr-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=211010150073404&view=print

## Lots

- [x] Relever le commit, les modifications concurrentes et les références officielles ; créer l'espace isolé.
- [ ] Construire la matrice des MVP-01 à MVP-17 à partir des dernières définitions et tests.
- [ ] MVP-01 : couvrir puis fermer les lectures sensibles SQL et Java ; vérifier RLS et export.
- [ ] MVP-02 : couvrir l'obsolescence des sources et refuser l'approbation d'un calcul périmé.
- [ ] MVP-03 : partager l'aperçu comptable serveur et vérifier égalité avec la comptabilisation.
- [ ] MVP-04/09/10/12 : éligibilité à la période, quantité/montant, saisie collective et import idempotent dans le cycle existant.
- [ ] MVP-05/06 : borner les matricules et conserver l'identité de réédition historique.
- [ ] MVP-07/08/11/13–16 : vérifier les acquis récents, compléter les écarts minimaux sans inventer de règle métier.
- [ ] Vérifier Java/PostgreSQL, front, E2E pertinents, TypeScript, OpenAPI et jumelles ; documenter les preuves et limites.
- [ ] Fournir le guide de paramétrage et la checklist de recette ; MVP-17 reste soumis aux sources, cas témoins et validation habilitée.
