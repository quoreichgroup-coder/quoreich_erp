# QERP — Réaudit Achats et fournisseurs au 10 décembre 2026

Lecture seule. Aucun code modifié, aucun commit, aucune migration, aucun déploiement.
Référentiel : `QERP_PROCUREMENT_MVP_MASTER_PACKAGE_V1.0` (D-PRC-019, option C, 10 décembre 2026).

## 1. Base auditée

| Élément | Valeur constatée le 10 décembre 2026 |
|---|---|
| Base du dossier de référence | `e5bcd15` sur `module/achats-tec` |
| Base de ce réaudit | `b0c0b6e` sur `module/achats-fournisseurs` (fusion de la PR #26) |
| Contenu de `b0c0b6e` | Identique à `e5bcd15` pour le code ; seul un commit de fusion s'ajoute |
| `origin/main` | `0d0895e` (PR #27, cross-spawn 7.1.2) |
| Écart `main` → branche Achats | 4 commits de `main` absents (RH #24, cross-spawn #27) ; 13 commits Achats absents de `main` |
| PR #23 | Ouverte, fusionnable, 4/4 contrôles verts (Client web, E2E simulés, API Java, Image de l'API) |
| PR #26 | Fusionnée le 9 décembre 2026 à 23:49 dans `module/achats-fournisseurs` |

## 2. Ce qui a changé depuis l'audit du 8 décembre

1. La PR #26 est fusionnée dans la branche de la PR #23. La PR #23 porte maintenant tout le module.
2. Les deux corrections de contrôle (L1 et L2) sont faites. La PR #23 est verte.
3. `main` a reçu RH et paie (V181 à V185) et la correction cross-spawn.
4. D'autres branches ont pris des numéros de migration : Immobilisations V200 à V209, RH V210 à V221.
5. Le dossier de référence fixe 23 écarts (GAP), 21 lots et une interdiction d'implémenter sans autorisation.

## 3. État des 23 écarts, vérifié sur `b0c0b6e`

| GAP | Constat au 10 décembre | Preuve | État |
|---|---|---|---|
| GAP-001 Baseline | Base connue et reproductible | `b0c0b6e` | Fermé sous réserve de fusion |
| GAP-002 PR #23 | Ouverte, verte, fusionnable | `gh pr view 23` | Attend la fusion du propriétaire |
| GAP-003 PR #26 | Fusionnée dans la branche de la #23 | PR #26 fusionnée le 9 décembre 2026 | Fermé |
| GAP-004 Trésorerie inventée | Toujours 18 500 000 écrit dans le code | `src/pages/APPaymentPlanning.tsx:58` | Ouvert |
| GAP-005 Mode de paiement fixe | Toujours « Wire Transfer » | `src/pages/APPaymentPlanning.tsx:47` | Ouvert |
| GAP-006 Balance âgée | L'écran lit des colonnes par fournisseur ; la vue donne une ligne par facture | `src/pages/APReporting.tsx:48,166,170` ; `V9__public_views.sql:56-67` | Ouvert |
| GAP-007 Reprise des dettes | Aucune reprise dédiée ; l'import crée des brouillons ordinaires | Aucune fonction de reprise dans les migrations | Ouvert |
| GAP-008 Délégation | Aucune délégation dans le schéma ni l'écran | Aucune occurrence « delegat » dans les migrations et `src/lib` | Ouvert |
| GAP-009 Droits de consultation | `ap.view` et `procurement.view` absents du catalogue | Aucune occurrence dans les migrations | Ouvert, voir N1 |
| GAP-010 Documentation | Manuel Achats mis à jour le 9 décembre ; le dossier de référence n'y est pas lié | `public/docs/user-guide.md` | Partiel |
| GAP-011 Migrations nuage | V186, V187, V188, V204, V205 non déployées | Pas d'accord de déploiement | Ouvert, accord requis |
| GAP-012 CI | 4/4 verts sur la PR #23 ; stabilité locale sous charge non prouvée | PR #23 | Partiel |
| GAP-013 Pagination | Fournisseurs et factures lus en une seule requête sans `.range()` | `src/hooks/use-ap-data.ts:75-78,179-182` | Ouvert |
| GAP-014 TEC par dossier | V205 : catégorie TEC par article | `V205__categorie_tec_par_article.sql` | Fermé sous réserve de recette |
| GAP-015 Piste d'audit AP | Filtre `AP%` alors que les lots s'appellent `GLB-AP-…` | `src/hooks/use-ap-data.ts:435` | Ouvert |
| GAP-016 Réglages sans effet | Escompte et mode par défaut toujours affichés sans effet | `src/pages/APSettings.tsx:92,114` | Ouvert, décision D2 attendue |
| GAP-017 Contrats intermodules | Contrats détaillés non écrits | Registre intermodules | Ouvert |
| GAP-018 Parité nuage / sur site | Parcours sur site verts le 9 décembre ; recette réelle restante | Parcours 30 sur site | Partiel |
| GAP-019 Performance fournisseurs | Délai calculé jusqu'à aujourd'hui, pas jusqu'au paiement | `src/pages/APReporting.tsx:73` | Ouvert |
| GAP-020 Analyse et prévisions | 2 tests unitaires seulement ; semaine sans année | `src/lib/__tests__/procurement-reporting.test.ts` | Ouvert |
| GAP-021 Référence facture | Numéro prérempli « BILL-… » | `src/pages/APTransactions.tsx:206` | Ouvert ; correctif non committé, voir N3 |
| GAP-022 Ordre RFQ | Lignes numérotées par `ORDER BY rl.id`, pas par l'ordre de la demande | `V139__demandes_de_prix.sql:195` | Ouvert |
| GAP-023 Double contrôle bancaire | Réglage désactivable par société (`bank_dual_control`, vrai par défaut) ; l'exigence « obligatoire en exploitation » n'est pas appliquée | `V57__achats_parametrables.sql:66,128,147` | Ouvert |

Bilan : 2 écarts fermés, 1 fermé sous réserve de recette, 1 en attente de fusion, 4 partiels, 15 ouverts.

## 4. Nouveaux constats

| Id | Constat | Preuve | Effet |
|---|---|---|---|
| N1 | Stocks → Contrôle teste le droit `procurement.view`, qui n'existe pas au catalogue. Le bouton de réapprovisionnement n'apparaît donc jamais. | `src/pages/InventoryControl.tsx:44` | Lié à GAP-009 ; à corriger avec les droits de consultation |
| N2 | Le plan du lot 1 international réserve V206. Immobilisations utilise V206 à V209, RH V210 à V221. | `origin/module/immobilisations`, `origin/module/rh-paie` | Plan à renuméroter avant tout démarrage |
| N3 | Le correctif de la référence facture (L4) n'est toujours pas committé. Il est dans le dossier principal, mêlé au travail Immobilisations. | `src/lib/ap-invoice-defaults.ts`, `tests/e2e/ap-invoice-reuse.spec.ts` (non suivis) | Risque de perte ; propriétaire à identifier |
| N4 | Immobilisations et RH réutilisent les horodatages Supabase `20261208100000` et `20261209090000`. Le contrôle des migrations jumelles échouera à leur fusion. | Message de la session de fusion, 10 décembre | Hors Achats, bloque les fusions suivantes |

## 5. Lots du dossier de référence et état réel

| Lot | GAP | État du code |
|---|---|---|
| BL-PRC-01 Baseline | 001, 002, 003, 010, 011, 012 | Fusion #23 et déploiement nuage à autoriser |
| BL-PRC-02 Droits et isolation | 009, 018 | Isolation en place (V55, V101) ; consultation absente |
| BL-PRC-03 Délégation et SoD | 008 | SoD en place (V39, V41) ; délégation absente |
| BL-PRC-04 Fournisseur et banque | 023 | Double contrôle en place mais désactivable |
| BL-PRC-05 Demandes et budget | 016 | Pré-engagement en place (V77, V78) ; réglages sans effet restants |
| BL-PRC-06 Commandes | aucun | En place (V39, V143, V186, V204) |
| BL-PRC-07 Réceptions et retours | aucun | En place (V34, V52, V140) |
| BL-PRC-08 Factures et GRNI | 021 | En place sauf la référence facture |
| BL-PRC-09 Balance âgée | 006 | Faux à l'écran |
| BL-PRC-10 Trésorerie et modes | 004, 005 | Planification fictive |
| BL-PRC-11 Reprise des dettes | 007 | Absent |
| BL-PRC-12 Import | 014 | En place (V129 à V135, V188, V205) |
| BL-PRC-13 Pagination et charge | 013 | Lectures non paginées |
| BL-PRC-14 Audit AP | 015 | Filtre faux |
| BL-PRC-15 Spend et prévisions | 019, 020 | Calculs à corriger |
| BL-PRC-16 RFQ | 022 | En place sauf l'ordre des lignes |
| BL-PRC-17 Contrats industriels | 017 | Contrats à écrire avec Immobilisations, EAM, Production |
| BL-PRC-18 UX et impressions | aucun | Responsive et impressions vérifiés le 9 décembre |
| BL-PRC-19 à 21 | 012, 018 | Recette, pilote, post-MVP : non commencés |

## 6. Blocages

1. Le dossier de référence interdit toute implémentation sans autorisation explicite (Gate A et Gate B).
2. 279 conditions et 59 réserves originales manquent (D-PRC-001 à 004, 006 à 008). Je n'invente pas leur texte.
3. La fusion de la PR #23 revient au propriétaire.
4. Le déploiement nuage de V186, V187, V188, V204, V205 revient au propriétaire.
5. Les numéros de migration sont pris jusqu'à V221 sur d'autres branches. Il faut une règle d'attribution.

## 7. Autorisations à demander

| Action | Cible | Qui |
|---|---|---|
| Fusionner | PR #23 dans `main` | Propriétaire |
| Déployer | V186, V187, V188, V204, V205 sur le nuage | Propriétaire |
| Commencer le lot | BL-PRC-09 et BL-PRC-10 (balance âgée, planification) : écarts P0 les plus visibles, sans migration lourde | Propriétaire (Gate A) |
| Décider | D2 (réglages sans effet), D3 (délégation au pilote), D4 (reprise facture par facture), D5 (paiement groupé) | Propriétaire |
| Renuméroter | Plan du lot 1 international (V206 pris) | Propriétaire, après accord sur les numéros |

## 8. Matrice lots / GAP / tests existants / tests manquants

Tests existants relevés sur `b0c0b6e` (Java `services/api/src/test/java/com/quoreich/qerp/`, parcours `tests/e2e/parcours/` et `tests/e2e/sur-site/`, Vitest `src/lib/__tests__/`).

| Lot | GAP | Tests existants | Test manquant qui prouverait la recette |
|---|---|---|---|
| BL-PRC-01 | 001, 002, 003, 011, 012 | CI 4/4 sur la PR #23 ; `SchemaMigrationIT` ; `npm run db:check-twins` | Lecture du registre `qerp_deploy.applied_migrations` sur le nuage après déploiement |
| BL-PRC-02 | 009, 018 | `IsolationSocietesIT`, `TenantIsolationIT`, `ProcurementApiIT`, `PayableApiIT`, parcours sur site 20 et 30 | Lecteur sans `ap.view` / `procurement.view` refusé en lecture ; ces droits n'existent pas encore |
| BL-PRC-03 | 008 | `CycleDeVieAchatsIT`, `CycleDeVieFacturesFournisseursIT`, parcours 01 et 20 (auto-approbation refusée) | Délégation active, expirée, et délégué auteur du document |
| BL-PRC-04 | 023 | `FicheFournisseurEtSuiviIT`, `AchatsParametrablesIT`, parcours 10 (second membre) | Réglage `bank_dual_control = false` refusé hors environnement de test |
| BL-PRC-05 | 016 | `ControleBudgetaireIT`, `BudgetPreEngagementAnalytiqueIT`, `AchatsParametrablesIT`, parcours 25, 90, 92 | Chaque réglage AP affiché a un effet observable, ou est retiré |
| BL-PRC-06 | aucun | `CycleDeVieAchatsIT`, `AchatsImpressionParametrableIT`, `CommandesImportIT`, `purchase-print.test.ts`, parcours 20 | Aucun manque relevé |
| BL-PRC-07 | aucun | `ReceptionsEtPaiementsIT`, `RetoursEtAvoirsFournisseursIT`, `ArticlesNonStockesIT`, `goods-receipt.test.ts`, `supplier-return.test.ts`, parcours 106 | Aucun manque relevé |
| BL-PRC-08 | 021 | `FacturesFournisseursLignesIT`, `ComptabilisationFournisseursIT`, `RetenuesALaSourceIT`, `RetenuesParametrablesIT`, parcours 30 | Facture créée sans numéro prérempli ; doublon de référence fournisseur refusé |
| BL-PRC-09 | 006 | `PayableApiIT` (statut HTTP 200 seulement) | Montants par tranche égaux aux factures approuvées ouvertes ; solde 401 égal au total à la même date |
| BL-PRC-10 | 004, 005 | `TresorerieReglementsIT`, `ReglementsParTiersIT`, `settlement.test.ts` | Trésorerie affichée = somme des comptes actifs ; modes proposés = modes activés ; brouillons exclus |
| BL-PRC-11 | 007 | Aucun | Reprise de factures ouvertes sans nouvelle charge au 601 ; second passage sans doublon |
| BL-PRC-12 | 014 | `DossiersImportFraisApprocheIT`, `ProcessusImportSansExcelIT`, `ReceptionDossierCoutRevientIT`, `CommandesImportIT`, `SuiviExpeditionsIT`, `SuiviPrestataireIT`, `DevisesAchatsIT`, parcours 102, 103 | Dossier à deux catégories TEC (V205) recetté à l'écran |
| BL-PRC-13 | 013 | `use-table-features.test.tsx` (tri sur 2 000 lignes en mémoire) | Plus de 1 000 fournisseurs et factures : liste et totaux complets sur le nuage |
| BL-PRC-14 | 015 | Aucun sur le filtre des lots | Piste d'audit AP non vide sur des lots `GLB-AP-…` |
| BL-PRC-15 | 019, 020 | `procurement-reporting.test.ts` (2 tests) | Délai jusqu'à la date du paiement ; semaine avec l'année |
| BL-PRC-16 | 022 | `DemandesDePrixIT`, `rfq.test.ts`, parcours 105 | Ordre des lignes de la demande conservé dans la demande de prix |
| BL-PRC-17 | 017 | Aucun | Contrats écrits avec Immobilisations, EAM et Production avant tout test |
| BL-PRC-18 | aucun | `procurement-responsive`, impressions, parcours 104 | Aucun manque relevé au 9 décembre |
| BL-PRC-19 | 012, 018 | Parcours nuage et sur site | Restauration, UAT, charge, intrusion (RES-QA-014, 015, 020) |

## 9. Dépendances

| Module | Frontière | État constaté | À obtenir |
|---|---|---|---|
| Comptabilité (GL) | Écritures achats, TVA, 401, 408 optionnel | En place (V37, V72, V105) | Réconciliation AP / 401 à date (BL-PRC-09) |
| Trésorerie | Comptes réels, modes, règlements | Règlements en place (V70) ; planification fictive | BL-PRC-10 |
| Stocks | Réceptions, retours, coût de revient | En place (V34, V51, V140) ; `procurement.view` absent (N1) | Droit de consultation (BL-PRC-02) |
| Budget | Pré-engagement, engagement | En place (V73 à V79) | Aucun |
| Immobilisations | Acquisitions depuis une facture | Travail Codex en cours (V200 à V209, non fusionné) | Contrat d'acquisition, sans double immobilisation |
| EAM / Maintenance | Achats de maintenance | Branche en cours (V230, non poussée) | Contrat écrit |
| Production / Arrêts | Besoins matières | Non commencé | Arbitrage |
| Ventes | Réglages internationaux communs (P14) | Conception validée le 8 décembre | Plan à renuméroter (N2) |
| Fiscalité / Devises | Retenues, TVA, BCEAO, douane | En place (V124 à V137) | Validation par un expert-comptable et un transitaire (RES-QA-019) |
| Identité et droits | Catalogue, RLS, SoD, délégation | Catalogue à 160 droits ; délégation absente | BL-PRC-02, BL-PRC-03 |

## 10. Plan de recette proposé

Ordre des vagues du dossier de référence, une étape ne démarrant qu'après la précédente.

1. **Vague 0** : fusion de la PR #23 ; déploiement de V186, V187, V188, V204, V205 sur la préproduction puis la production ; lecture du registre des migrations.
2. **Vague 1** : droits de consultation, délégation, double contrôle bancaire non désactivable en production. Recette : tests négatifs Java + parcours 01, 10, 20 nuage et sur site.
3. **Vague 2** : réglages sans effet (D2), ordre des lignes RFQ, recette TEC. Recette : parcours 25, 103, 105.
4. **Vague 3** : référence facture, balance âgée, planification réelle, reprise des dettes. Recette : solde 401 = balance âgée à date ; reprise rejouée sans doublon ni nouvelle charge.
5. **Vague 4** : pagination, piste d'audit, rapports, contrats intermodules. Recette : jeu de plus de 1 000 lignes ; lots `GLB-AP-…` retrouvés.
6. **Vague 5** : recette utilisateur, restauration, charge, intrusion, pilote.

Chaque vague : migrations jumelles vérifiées, `IsolationSocietesIT` vert, parcours nuage et sur site verts, contrôle responsive à 320, 390, 768 et 1440 px.

## 11. Remarque sur le dossier de référence

`MANIFEST.sha256` cite `QERP_PROCUREMENT_MVP_CODEX_STARTUP.md`, renommé depuis en `QERP_PROCUREMENT_MVP_STARTUP.md`. La vérification d'intégrité échoue sur ce seul fichier ; le contenu est identique au texte lu à 06:56.
