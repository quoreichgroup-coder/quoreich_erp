# Parcours simples et documents imprimables — Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for the parent implementation. Independent bounded tasks may follow superpowers:dispatching-parallel-agents. Keep a fresh final review.

**Goal:** Simplifier les parcours achats/ventes existants et proposer des aperçus PDF fidèles avec une pagination fiable.

**Architecture:** Guidage de présentation branché sur les actions et lectures existantes ; moteur PDF local partagé produisant des Blob ; aperçu réutilisable pour documents locaux et archives vérifiées.

**Tech Stack:** React, TypeScript, Radix/shadcn, jsPDF, jspdf-autotable ; API Java/Gotenberg existante. Aucun nouveau moteur documentaire ni workflow serveur.

**Spec:** `docs/superpowers/specs/2026-11-28-parcours-et-impressions-design.md`.

## Global Constraints

- BP signifie Business Process ; guidage dans les écrans actuels choisi explicitement.
- Garder les callbacks/RPC, droits, approbations, périodes, quantités et conversions existants ; invariants AGENTS.md prioritaires.
- Une facture préparée peut être brouillon. Les liens ne lisent que le périmètre autorisé.
- Format A4 et orientation fournie par le type ; tableaux, totaux, notes, signatures et pagination ne se chevauchent pas.
- Un aperçu utilise les mêmes octets que le téléchargement ; les archives prêtes ne sont pas régénérées.
- Garder le checkout courant et toutes les modifications préexistantes ; Git par chemins/hunks vérifiés.
- Les vérifications lourdes sont orchestrées par le parent en série sur ce poste ; configurations locales Oxc si SWC reste bloqué.

## Review Focus

- Navigation liée vers une pièce absente ou inaccessible : message neutre et aucune lecture élargie.
- Saisie ou sélection modifiée pendant un chargement : pas de réinitialisation tardive du brouillon.
- Aperçu fermé ou remplacé avant résolution : pas de fenêtre rouverte ni d’URL Blob conservée.
- Document multipage et pied très long : tout le texte reste imprimable, pagination et signatures réservées.
- Archive altérée ou rendu échoué : pas d’aperçu trompeur ni de faux succès.

## Task 1 — Cadrage, état initial et rendu de référence

- [x] Lire les modèles, parcours, règles et modifications déjà présents ; recueillir le sens de BP et le choix de guidage.
- [x] Identifier les difficultés avec trois audits indépendants en lecture seule.
- [x] Capturer des PDF de référence et les rendre en images ; relever les défauts de pagination réels.

## Task 2 — Guidage des pièces existantes

**Files:** nouveau `src/components/BusinessProcessGuide.tsx` et tests ; `ProcurementTransactions.tsx`, `SalesTransactions.tsx`, `ARTransactions.tsx`, `APTransactions.tsx`, `ProcurementLifecycleActions.tsx` ; tests E2E dédiés.

- [x] Écrire les cas en échec : libellés français, facture préparée, lien autorisé, réception préremplie, absence de droits.
- [x] Ajouter le bloc de prochaine étape hors document imprimé et réutiliser les callbacks existants.
- [x] Relier demande → commande et livraison → facture ; ouvrir une référence via les lectures autorisées et conserver le focus.
- [x] Rendre la création d’une réception contextuelle sans changer les calculs de restant.
- [x] Vérifier les parcours sur données remplies et les états terminés/annulés.

## Task 3 — Moteur PDF et pagination

**Files:** `src/lib/document-pdf.ts`, tests de rendu et fixtures sous `output/bp-print-review`.

**Interface:** ajouter `createDocumentPDFBlob(raw: DocumentPdf): Promise<Blob>` ; conserver `printDocumentPDF(raw): Promise<boolean>`.

- [x] Écrire les cas en échec avec de vrais PDF : nombreuses lignes, texte long, taxes, totaux et signatures près d’une limite de page.
- [x] Séparer création et téléchargement, puis mesurer et paginer chaque bloc final.
- [x] Réserver en-tête de continuation et pied/page ; reprendre les en-têtes de tableau ; conserver brouillon, orientations et valeurs.
- [x] Re-rendre les PDF et vérifier les pages en images ainsi que les bornes du texte.

## Task 4 — Aperçu fidèle

**Files:** nouveau `src/components/DocumentPdfPreview.tsx` et tests ; `DocumentDetail.tsx`, `DocumentEditions.tsx`, `use-document-editions.ts`, catalogues `documents.json`, tests associés.

**Interface:** l’aperçu reçoit un chargeur de Blob et une référence de retour du focus. Le téléchargement d’une archive réutilise un chargeur vérifiant déjà taille et empreinte.

- [x] Tester avant code : chargement/erreur, téléchargement identique, fermeture pendant chargement, libération d’URL et focus.
- [x] Proposer aperçu/impression en action principale et regrouper les exports secondaires.
- [x] Ajouter l’aperçu d’une archive prête sans créer de nouvelle édition.
- [x] Adapter les tests d’impression au parcours d’aperçu et vérifier mobile/bureau.

## Task 5 — Parité du rendu archivé

**Files:** `GotenbergPdfClient.java`, `GotenbergPdfClientTest.java` uniquement pour l’adaptateur.

- [x] Observer un test en échec exigeant `printBackground=true` comme le worker nuage.
- [x] Aligner le multipart, conserver PDF/A, limites, délais, sécurité et archives existantes.
- [x] Exécuter les tests Java ciblés avec la configuration de test prévue.

## Task 6 — Intégration, Git et aperçu local

- [x] Revue indépendante des résultats, corriger les problèmes importants.
- [x] Vérifications adaptées : tests unitaires/ciblés, E2E des cycles et impressions, types, lint, i18n, compilation.
- [x] Mettre à jour les règles d’impression et le README avec preuves et limites.
- [x] Cartographier le périmètre Git et préserver les travaux concurrents ; cette tranche ne modifie pas l’index ni la branche distante (décision ci-dessous).
- [x] Actualiser l’aperçu local en conservant l’API et vérifier la version réellement servie.

## Résultat du 28 novembre 2026

- Tests unitaires : 149 fichiers, 828 tests réussis. Une régression Excel (`ou` partagé supprimé lors de l’extraction PDF) a été détectée par la suite globale, corrigée puis revérifiée.
- Navigateur : 127 scénarios couverts. Première passe : 122 réussites ; après alignement du libellé de création de facture et des sélecteurs d’encaissement/règlement, les cinq cas restants réussissent. Guidage, droits visibles, focus, formulaires, exports et aperçus à 375/1280 px inclus.
- PDF réels : 60 lignes, observations longues, taxes et quatre signatures ; trois pages A4 portrait et quatre pages A4 paysage, toutes rendues et inspectées en images. Le test initial reproduisait des blocs dépassant le bas de page.
- Java : six tests du client Gotenberg réussis dans un harness isolé Java 25, avec copies exactes des classes et du test du dépôt. Le test multipart échouait d’abord sur l’absence de `printBackground`. La compilation complète de l’API n’a pas été validée : les nouveaux starters mail/websocket des travaux concurrents sont absents du cache hors ligne.
- TypeScript application/configuration, audit du design system et contrôle i18n réussis ; lint global sans erreur, avec avertissements existants. Vérification des espaces du diff réussie.
- Revue indépendante des changements PDF en lecture seule : aucun problème important relevé.
- Aperçu 8081 actualisé avec l’API 8093 et la configuration de connexion conservées. Un test supplémentaire passe sur les fichiers réellement servis : guidage, téléchargement du PDF depuis l’aperçu, origine API et absence de mutation métier.

**Ruling — intégration Git :** la livraison de cette tranche fournit le code et l’aperçu local. Le checkout contient aussi l’harmonisation précédente, des migrations/API grand livre et ventes, ainsi que des audits utilisateur distincts. L’index et la branche distante sont préservés ; le candidat de fondation et la cartographie des dépendances restent disponibles sous `output/bp-print-review/`. Un commit global ne représenterait pas le seul périmètre vérifié ici.

Les preuves se trouvent dans `output/bp-print-review/checks/` et les PDF/images dans `output/bp-print-review/final/`. Les tests d’interface utilisent des données simulées ; aucun cycle métier réel ni déploiement d’API n’est revendiqué.
