# Stabilisation du passage au Grand livre

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Terminer le moteur interrompu V162 et rendre ses réglages, sa simulation et son transfert utilisables sur site et dans le nuage.

**Architecture:** Conserver les écritures `pending` et les contrats V162. Corriger par V165 et jumelle Supabase, sans modifier les migrations déjà appliquées. Exposer une API dédiée et un panneau partagé dans GL, Achats et Fournisseurs.

**Tech Stack:** PostgreSQL, Spring Boot, React Query, shadcn, Vitest, Playwright.

**Spec:** `docs/audit-erp/35-passage-au-grand-livre.md`, section 3 et décision du propriétaire reproduite dans la conversation.

## Contraintes

- Aucune migration, écriture métier ou relance sur l'installation partagée ; bases de tests isolées uniquement.
- Préserver les modifications des autres sessions, le CFO, V161/V163 et les frontières d'activation des modules.
- Pas de commit, push ou déploiement dans ce lot.
- Transfert immédiat par défaut ; regroupement désactivé par défaut ; comptes à postes ouverts exclus du regroupement.
- Société active dans les clés de cache et les lectures, erreurs explicites et reprise manuelle.

## Points de revue

Clôture via calendrier et exercice ; intangibilité sans indicateur de session ; annulation concurrente ; analytique complète et simulation fidèle ; droits et changement de société.

## Tâche 1 — Garanties du moteur

- [x] Écrire et exécuter les régressions PostgreSQL/API : défaut immédiat, attente hors balance, retour immédiat refusé, transfert et second appel sans doublon, annulation, clôture centrale, analytique et droits.
- [x] Corriger les défauts reproduits dans V165 et jumelle, en conservant les wrappers de module.
- [x] Vérifier les migrations et les régressions de schéma, clôture et activation.

## Tâche 2 — API et parcours partagé

- [x] Exposer réglages effectifs, sauvegarde, simulation et transfert par module, avec droits serveur.
- [x] Créer les hooks tenant-scopés et le panneau partagé : réglages, date limite, simulation, confirmation et résultat, reprise des erreurs et focus.
- [x] Intégrer GL, Achats et Fournisseurs ; traduire les nouveaux statuts ; rendre les origines des regroupements consultables.
- [x] Vérifier les tests ciblés, typage, build, contrat OpenAPI et responsive.

## Tâche 3 — Livraison vérifiée

- [x] Revue indépendante finale et corrections nécessaires.
- [x] Mettre à jour la fiche 35 et les preuves en distinguant code vérifié et déploiement.
