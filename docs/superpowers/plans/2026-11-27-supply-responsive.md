# Suivi fournisseurs et réapprovisionnement — design system et responsive

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task by task.

**Goal:** Harmoniser les quatre registres et les formulaires de suivi/réapprovisionnement avec la charte validée, sur téléphone comme sur ordinateur.

**Architecture:** Primitives installées, `Table.mobileColumns`, `Button`, `StatusBadge`, `DialogContent.returnFocusRef`, confirmations `AlertDialog`. Une seule instance des données et contrôles ; redimensionnement sans remise à zéro des brouillons. Références et actions accessibles au clavier, erreurs de lecture distinctes des états vides.

**Tech Stack:** React, Tailwind, Radix/shadcn, TanStack Query, Playwright/Vitest existants. Aucune dépendance ajoutée.

**Spec:** demandes répétées de poursuivre en parallèle le design system de la charte et le responsive ; `docs/design-system.md` ; orientation graphique déjà validée.

## Contraintes

- Sources : `PurchaseFollowup.tsx`, `Replenishment.tsx`, affichage de l'export global dans `ProcurementTransactions.tsx` et en-têtes `PageHeader` des deux pages de données de base. Garder hooks, RPC, API, droits, devises et calculs métier.
- Registres : suivi des livraisons, catalogue fournisseurs, règles, propositions. Cartes sous 768 px, tableaux au-delà ; désignations longues complètes, cellules et légendes alignées, actions/checkboxes tactiles.
- Accusé, replanification, catalogue, règle et rejet : champs en colonne mobile, 44 px, texte 16 px ; valeurs conservées après erreur et au redimensionnement ; retour de focus explicite. Si l'action disparaît, retour à un titre stable.
- Suppression catalogue/règle : confirmation nommée, annulation sans mutation, erreur conservant le dialogue ; mêmes mutations existantes après confirmation.
- Conversion : garder l'ordre des choix, transmettre seulement les propositions encore ouvertes ; après rejet/actualisation, aucun identifiant obsolète.
- Projection absente/en cours/erreur : afficher « — » et un état neutre plutôt qu'un zéro/Couvert inventé. Aucun nouveau calcul de stock.
- Export suivi : mêmes lignes que le filtre visible ; catalogue : même liste chargée. Masquer l'export global qui exportait des demandes d'achat pour Suivi/Réapprovisionnement.
- Garder le bandeau logo validé, le favicon et les fichiers d'audit utilisateur. Branche actuelle `i18n/poc-langues`, snapshots ciblés dans output. Aucun changement de branche.

## Tâche 1 — Registres et états

- [x] Écrire les scénarios responsive, filtres/export, droits et projection différée ; observer leurs échecs sur la baseline.
- [x] Migrer les quatre tables ; références clavier, erreurs/récupération, états vides, sélection éligible ; aligner l'export.
- [x] Vérifier valeurs, nombres de lignes et géométrie de 320 à 1440 px, y compris les deux thèmes.

## Tâche 2 — Formulaires et visibilité réelle

- [x] Observer les échecs initiaux des champs/focus et de la suppression immédiate.
- [x] Adapter les cinq formulaires, les confirmations de suppression et les retours de focus sans changer les paramètres métier.
- [x] Vérifier erreurs/succès, règles min/max et quantité fixe, sélection/rejet/conversion et saisies conservées.
- [x] Effectuer revue indépendante finale, TypeScript, lint, compilation et tests appropriés ; actualiser les conventions et preuves.
- [x] Actualiser l'aperçu réellement utilisé sur 8081, en conservant son API `http://localhost:8093` et ses réglages Supabase ; vérifier les icônes, les scripts et les écrans adaptés sur cette compilation, sans écrire de données réelles.
