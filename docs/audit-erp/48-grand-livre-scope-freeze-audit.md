# 48 — Grand livre : audit Gate A pour D-GL-SF-001 (19 décembre 2026)

**Statut : Scope Freeze NOT_PRONOUNCED. Gate A : dossier soumis. Gate B : ACCORDÉE par le propriétaire le 19/12/2026
(« Accorder »), sans réponse explicite à D1–D8 : les choix par défaut proposés au §7 s'appliquent et restent révisables.
Aucun déploiement Supabase ni production sans nouvel accord.**

| Champ | Valeur |
|---|---|
| Cahier directeur | `docs/impove/MVP_GL/QERP_GL_SCOPE_FREEZE_DEV.md` (D-GL-SF-001 v1.0, hors git) |
| Dépôt et commit audités | `quoreich_erp`, `origin/main` = `f1e61bb` (dernière migration V331) |
| Branche de travail | `module/comptabilite-generale`, avancée localement à `f1e61bb`, worktree `../QERP-gl`, non poussée |
| Matrice | `48-grand-livre-matrice.csv` (format `AUDIT_EVIDENCE_TEMPLATE.csv` étendu) |
| Cadre | MASTER, SGF-01..16 (option C), QBMG (`docs/impove/Framework/QERP_SGF_MASTER_PACKAGE_V1.0_R06`) |

## 1. Sources et limites

- Lues : cahier D-GL-SF-001, MASTER, QBMG, `AGENTS.md`, `CLAUDE.md`, audits 12, 20, 21, 28, 33, 35 (passage au grand livre) ;
  migrations V33, V38, V62, V105, V106, V120–V128, V157, V162–V165, V219, V264, V269.
- `SOURCE_INCOMPLETE` : Vision 2026–2030 et décisions intermodules formalisées (absentes du poste) ; `docs/design-system.md`
  n'a pas été relu en détail ; les 250 conditions / 40 réserves / 120 scénarios du cahier ne sont pas des listes ratifiées.
- Règles AUDCIF / SYSCOHADA : citées d'après les audits existants. **À valider par un comptable qualifié.**
- L'audit vérifie le code et les bases ; il n'a pas rejoué les parcours navigateur (voir §5).

## 2. État déployé (lecture seule, 19/12/2026)

- Base locale `qerp-main-postgres` : Flyway V342, 0 échec. Base `qerp-rh-local-postgres` : V325, 0 échec.
  V33, V38, V105, V106, V120–V122, V128, V157, V162–V165, V264 présentes dans les deux.
- Supabase `ymomubgdhufwtbsqqnas` : registre `qerp_deploy.applied_migrations` = 209 lignes, dernière
  `20261218190000_logo_de_la_societe.sql`. Jumeaux de V157, V162, V163, V164, V165 (`…gl_transfer_stabilization`), V264 présents.
- `npm run db:check-twins` : 208 paires V16..V331 synchronisées.
- **CI `main` (f1e61bb) en échec sans exécution** : « The job was not started because recent account payments have failed
  or your spending limit needs to be increased ». Aucun contrôle CI indépendant n'est donc disponible (QBMG-C023, C029).

## 3. Ce qui existe et fonctionne (EXISTING_VERIFIED, à réutiliser)

- Plans : référentiels versionnés, règles de qualité, plan opérationnel / secondaires, correspondances, migration, import guidé
  (V60–V69, V264). Hiérarchie par préfixe de code (`guard_gl_account`, V264:277) : un cycle est impossible par construction.
- Contrôle d'imputation : regroupement, inactif, bloqué, collectif hors flux manuel (`guard_journal_line_account`, V62:227) ;
  isolation société sur toute FK (V55) ; analytique obligatoire / interdite par compte (V19, V62).
- Détermination des comptes : rôles + jeux de comptes tiers / article, refus QG001 sans repli silencieux (V18, V105:121).
- Calendrier : exercices (premier 1–18 mois, décalé possible, deux ouverts au plus), périodes générées, statut par module,
  ordre de clôture bloquant, réouverture avec droit et motif (V33:608, V33:676).
- Journaux et pièces : numérotation sans trou par journal et année, lots par journal × période, plusieurs lots
  (`seq`, V162:144), intangibilité, contre-passation liée (V38, V162, V165).
- Moteur de transfert Sage 300 : `on_post` / `on_request`, `append` / `new`, regroupements, simulation avec jeton,
  origines consultables, clôture bloquée par les écritures en attente (V162:73, V165:304). Écran `GlTransferPanel`.
- Contrôles : anomalies, intégrité (BALANCED, PIECE_SEQUENCE, AUDIT_CHAIN…), concordance GL / auxiliaires à date,
  piste d'audit chaînée SHA-256 non effaçable (V106:204, V120:183).
- Clôture annuelle : écriture de résultat unique, aperçu, état des à-nouveaux, report sans écriture AN (décision du
  propriétaire, V121:194). Balance six colonnes et grand livre imprimables (V157:69). Bilan, CR, SIG, TFT, notes annexes (V63, V122, V123).
- Devises : taux datés, BCEAO, écarts réalisés, réévaluation de clôture avec extourne et provision (V124–V130, V128:112).
- API Java sur site : 70 routes `ledger` / `charts`, saisie manuelle transactionnelle (`JournalEntries.java:31`).

## 4. Écarts constatés (PARTIAL / DEFECTIVE / MISSING)

Classement par risque. « Réutilise » nomme l'existant à enrichir, sans moteur parallèle.

### Critiques ou élevés
1. **G-01 DEFECTIVE — origines non rattachées au transfert.** `payroll_advance` (V219:15) et `maintenance_labour` (V269:256)
   ne figurent pas dans `gl_transfer_sources` (V162:46) : elles passent toujours à la validation, même si la Paie ou la
   Maintenance est réglée « à la demande ». Réutilise : table `gl_transfer_sources` + contrôle de schéma qui refuse une
   origine non classée. Maintenance / Paie à notifier (intermodule).
2. **G-02 MISSING — approbation et séparation des tâches des écritures manuelles.** Un comptable saisit et comptabilise
   seul son écriture ; droits par rôle `admin` / `accountant` (politiques `je_insert_accountant`, `je_update_accountant`),
   pas par droit du catalogue. Réutilise : statuts existants + modèle d'approbation à niveaux (V39 / V41) + catalogue.
3. **G-03 PARTIAL — atomicité et idempotence de la saisie manuelle dans le nuage.** `useCreateJournalEntry`
   (`use-journal-data.ts:83`) enchaîne 4 écritures depuis le navigateur (en-tête brouillon, lignes, analytique, passage
   en « posted ») avec suppression compensatoire ; aucune clé d'idempotence. Le bouton est désactivé pendant l'envoi.
   Sur site, la même opération est atomique. Réutilise : une RPC unique `create_journal_entry` (comme les autres modules).
4. **G-04 PARTIAL (requalifié le 19/12) — `gl_accounts.currency_mode` sans effet.** L'attribut est stocké (V62:124),
   mais `journal_lines` ne porte aucune devise : toutes les lignes sont en devise société, et la devise vit dans les pièces
   (V124–V128). Il n'y a donc rien à contrôler sur la ligne. Ce n'est pas un correctif. Décision **D9** : masquer l'attribut,
   ou ajouter la devise de transaction aux lignes (chantier WP-14).
5. **G-05 MISSING — lettrage manuel / partiel / délettrage hors clients.** Seul le lettrage automatique 411 existe
   (`letter_ar_invoice`, V105:537). Rien pour 401, comptes d'attente, 47x. Réutilise : `journal_lines.lettering_code`, `ar_letterings`.
6. **G-06 MISSING — reprise des soldes d'ouverture GL.** Pas d'import d'écritures ni de balance d'ouverture ; la reprise
   des dettes fournisseurs (V330, branche Achats) suppose pourtant « le 401 vient du solde d'ouverture du GL ».
   Réutilise : import guidé du plan (aperçu, erreurs par ligne, validation par une seconde personne, V65).

### Moyens
7. **G-07 MISSING — écritures d'abonnement et extourne automatique** (Sage 300 « Recurring Entries / Auto Reverse »,
   SAP FBD1 / F.81). Réutilise : saisie manuelle + `reverse_journal_entry`.
8. **G-08 PARTIAL — statuts de période.** Seulement ouvert / fermé par module ; ni « future saisissable », ni « fermeture
   souple », ni « définitivement fermée » au niveau période ; aucune période spéciale (13e) : le code `YYYY-MM` est unique
   (V33:84). Référence : D365 Open / On hold / Permanently closed ; Oracle Future Enterable / Closed / Permanently Closed.
9. **G-09 MISSING — cockpit de clôture mensuelle** (tâches, dépendances, preuves). L'ordre de clôture est appliqué, mais
   aucune liste de contrôles avec preuves n'est présentée. Réutilise : `gl_integrity_checks`, `gl_subledger_reconciliation`, onglet Périodes.
10. **G-10 PARTIAL — journal déterminé par un `CASE` codé en dur** (`journal_for_source`, V219:7), non paramétrable par
    société (règle « tout paramétrable »).
11. **G-11 PARTIAL — lots sans cycle de vie.** `journal_batches` n'a pas de statut ni d'approbation (V38:61) ; l'état
    ouvert / fermé vient du verrou de période. Pas d'import de lot.
12. **G-12 PARTIAL — états financiers : export CSV seul, pas de forage rubrique → compte → écriture → pièce**
    (`FinancialStatementPanel.tsx:130`). Balance et grand livre ont déjà PDF.
13. **G-13 MISSING — TVA : aucune déclaration ni concordance déclaration / GL.** Codes TVA et retenues existent (V21, V136).
14. **G-14 MISSING — écrans GL non traduits** : aucune route `/journal/*` dans `I18N_READY_PAGES` (`ready-routes.ts:7`) ;
    seul le panneau de transfert est FR/EN.

### Faibles ou à vérifier (UNVERIFIED)
15. Règles de détermination datées et simulation de détermination : pas de date d'effet sur les jeux de comptes (UNVERIFIED besoin réel).
16. Concurrence clôture / comptabilisation : verrous par société dans le transfert (V165) ; test T13 dédié à écrire.
17. Volumes : aucune mesure représentative de balance / grand livre (T25).
18. `exit_payout` (V326) : origine à classer après lecture du module RH.

## 5. Tests exécutés (résultats réels)

| Commande | Résultat |
|---|---|
| `npx tsc --noEmit -p tsconfig.app.json` | 0 erreur |
| `npm run lint` | 0 erreur, 1 152 avertissements |
| `npm run db:check-twins` | 208 paires synchronisées |
| `npx vitest run` | 1 315 réussis, 6 en échec (4 fichiers hors GL : ventes, stocks, connexion) ; relancés seuls : 5 dépassements de délai, 1 réussi. Charge machine probable (3 piles Docker actives), **non prouvé** |
| ITs Java GL ciblés (17 classes) | 56 réussis, 0 échec (§5.1) |
| Parcours 50, 97, 98 nuage / sur site | **NON EXÉCUTÉS** (pile sur site occupée par d'autres branches ; à autoriser) |

### 5.1 ITs Java

`./mvnw -B -ntp verify -Dit.test=<17 classes>` sur `f1e61bb`, JDK 25, Testcontainers : **56 tests, 0 échec, 0 erreur,
BUILD SUCCESS**. Classes : AvancesEtReevaluationDevises (1), CalendrierFiscal (3), ClotureExercice (1), ControlesGrandLivre (2),
CorrespondancesPlans (3), EtatsParRubriques (8), GlTransfer (19), ImportPlanComptable (3), JeuxDeComptes (4), JournauxEtLots (2),
LedgerApi (2), MigrationPlanComptable (1), NotesAnnexes (1), PisteAuditChainee (1), PlanComptableSyscohada (2),
ReferentielsEtReglesQualite (2), TableauFluxTresorerie (1). La suite complète `verify` n'a pas été rejouée.
Aucun de ces tests ne couvre G-01, G-03 ou G-04 : leur vert ne contredit pas ces écarts.

## 6. Benchmark (sources officielles)

| Capacité | Référence | Retenu pour QERP |
|---|---|---|
| Statuts de période | D365 : Open / On hold / Permanently closed ([Microsoft](https://learn.microsoft.com/en-us/dynamics365/finance/general-ledger/close-general-ledger-at-period-end)) ; Oracle : Never Opened / Future Enterable / Open / Closed / Permanently Closed ([Oracle](https://docs.oracle.com/en/cloud/saas/financials/26a/oedmf/glperiodstatuses-28953.html)) | Proposé : ajouter « fermeture définitive » au niveau exercice déjà existant + « future saisissable » ; à arbitrer |
| Période d'ajustement | Sage 300 : 12 ou 13 périodes, période d'ajustement au dernier jour ([Sage](https://help.sage300.com/en-us/2026/classic/Content/Financials/General_Ledger/Setup/AboutFiscalYearsAndPeriods.htm)) | À arbitrer (SYSCOHADA n'impose pas de 13e période) |
| Abonnement / extourne | Sage 300 Recurring Entries + Auto Reverse ([Sage](https://help.sage300.com/en-us/2023/classic/Content/Financials/General_Ledger/Setup/RecurringEntries/SettingUpRecurringEntries.htm)) ; SAP FBD1 / F.14 et F.81 ([SAP](https://help.sap.com/docs/SUPPORT_CONTENT/fiaccounting/3361880609.html)) | Retenu (G-07) |
| Report des soldes | SAP FAGLGVTR ajuste le report lors d'une écriture tardive sur l'exercice précédent ([SAP](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/67e323b7117e4c91869c258933f47182/49c2d553088f4308e10000000a174cb4.html)) | Déjà équivalent : soldes cumulés sans AN (V121), aucune relance nécessaire |
| Fermeture définitive d'exercice | D365 recommande de ne pas la cocher avant la fin des audits ([Microsoft](https://learn.microsoft.com/en-us/dynamics365/finance/general-ledger/year-end-close)) | QERP : clôture d'exercice déjà définitive ; à confirmer avec le comptable |
| Passage au GL | Sage 300 onglet Intégration (audit 35) | Déjà en place (V162–V165) |

| Suivi de la clôture | Oracle Fusion « Close Monitor » : statut de clôture de la période par module et par ledger, responsable désigné par ledger ([Oracle](https://docs.oracle.com/en/cloud/saas/financials/25c/faigl/overview-of-close-monitor.html)) ; modules auxiliaires clôturés avant le GL, après transfert de leurs écritures ([Oracle](https://docs.oracle.com/en/cloud/saas/financials/25c/fappp/considerations-for-closing-a-payables-period.html)) | Déjà équivalent : cockpit de clôture mensuelle (V364) et ordre bloquant « GL en dernier » (V33) ; pas de hiérarchie de ledgers (une société = un ledger, isolation stricte) |
| Clôture d'exercice et à-nouveaux | Sage 100 Comptabilité : sauvegarde, clôture totale des journaux, impression des états, puis « Clôture de l'exercice » qui génère les à-nouveaux selon le mode de report de la nature de compte (solde / solde détaillé) — source : communauté Sage, réponses de partenaires ([Sage Community](https://communityhub.sage.com/fr/sage-100/f/discussion-generale/245270/sage-100-comptabilite-i7-impossible-de-cloturer-le-1er-exercice), [Sage Community](https://communityhub.sage.com/fr/sage-100/f/discussion-generale/251229/report-a-nouveau-detaille-des-immobilisations-en-cours/602258)) | Écart assumé (décision du 19/12, « as SAP ») : pas d'écriture d'à-nouveaux, soldes cumulés ; « État des à-nouveaux » imprimable (V121) en tient lieu ; à confirmer avec le comptable |

Sage 100cloud Comptabilité : aide officielle non trouvée en ligne (seule la communauté Sage documente la clôture) ; statut
`SOURCE_INCOMPLETE` maintenu pour la documentation éditeur, complété par la communauté le 20/12/2026.

## 7. Décisions à trancher par le propriétaire (avant Gate B)

- D1 — Approbation des écritures manuelles : obligatoire, par seuil, ou désactivable par société (défaut proposé : désactivée, paramétrable).
- D2 — Statuts de période : ajouter « fermeture souple » et/ou « future saisissable » ? Période spéciale 13 : oui / non.
- D3 — Atomicité des lots importés : tout ou rien (proposé) ou partiel avec rapport.
- D4 — Reprise des soldes d'ouverture : par écriture d'ouverture datée (source `opening`) ou par soldes initiaux hors journal.
- D5 — Lettrage manuel : périmètre MVP (401 + comptes d'attente proposé).
- D6 — Déclaration TVA : dans le GL MVP ou lot Fiscalité séparé.
- D7 — Cibles Automation First (95 / 98 / 90 %) : à valider après mesure de base.
- D8 — Débloquer la facturation GitHub Actions : sans CI, aucune fusion conforme à QBMG. **Levé le 19/12** (§17).
- D9 — Devise des lignes d'écriture (voir G-04) : masquer `currency_mode` ou porter la devise de transaction sur les lignes. **Décidé le 19/12 : masquer** (§17).

## 8. Plan d'implémentation proposé (après Gate B uniquement)

Plage de migrations demandée : **V360–V369** (jumeaux à partir de `20261221100000`), à inscrire dans
`QERP-audits/COORDINATION-MIGRATIONS.md` après accord. Branches QBMG `feature/gl/<tâche>` depuis `module/comptabilite-generale`.

- Lot GL-1 (correctifs, P0) : G-01 rattacher les origines + garde de schéma ; G-03 RPC unique idempotente pour la
  saisie manuelle. G-04 sorti du lot (D9). **Réalisé, voir §9.**
- Lot GL-2 (P0) : G-02 approbation et SoD des écritures manuelles (droit catalogue, paramètre société). **Réalisé, voir §10.**
- Lot GL-3 (P0) : G-06 import d'écritures / soldes d'ouverture sur le modèle de l'import du plan. **Réalisé, voir §11.**
- Lot GL-4 (P0) : G-05 lettrage manuel / partiel / délettrage tracé. **Réalisé, voir §12.**
- Lot GL-5 (P0) : G-09 cockpit de clôture mensuelle sur les contrôles existants ; G-08 selon D2. Réalisé, voir §13.
- Lot GL-6 (P0/P1) : G-07 abonnements et extourne ; G-10 journaux paramétrables ; G-11 statut de lot. G-07 réalisé (§14), G-10 réalisé et G-11 décidé par défaut (§15).
- Lot GL-7 (P0) : G-12 forage et exports des états ; G-14 traduction des 7 écrans GL. G-12 réalisé (§16), G-14 réalisé (§18).
- G-13 (TVA) : selon D6.

Chaque lot : migration additive jumelle, API Java + OpenAPI, écran existant enrichi, tests positifs / négatifs /
concurrence / isolation, parcours nuage et sur site. Aucun déploiement Supabase sans accord.

## 9. Lot GL-1 réalisé (19/12/2026, branche `feature/gl/lot1-correctifs`, non poussée)

Migration **V360** `grand_livre_origines_et_saisie_atomique` + jumelle Supabase `20261222100000_…` (non déployée).

| Écart | Correction | Réutilisé | Preuve |
|---|---|---|---|
| G-01 | `payroll_advance` → PAYROLL, `maintenance_labour` → nouveau module de transfert MAINTENANCE (module société « Maintenance ») ; `require_gl_transfer_access` le reconnaît ; panneau GL et type `TransferModule` complétés | V162/V165 (moteur de transfert) | `OriginesEtSaisieGrandLivreIT` : 2 tests de report + **balayage** de toutes les origines littérales des fonctions (`post_two_line_entry*`, `INSERT INTO journal_entries … VALUES`) : toute origine non classée fait échouer le build |
| G-03 | `create_journal_entry(entry, lines, post, request_id)` SECURITY INVOKER : en-tête, lignes, sections, comptabilisation en une transaction ; clé `journal_entries.client_request_id` (index unique partiel, figée par `trg_guard_journal_request_id`, QG042) ; une relance rend l'écriture existante (`replayed`) | RLS, gardes et contrôles existants (équilibre, période, analytique, compte) ; même fonction sur site (`JournalEntries.java`) et nuage (`useCreateJournalEntry`) | IT : un appel, relance sans doublon, refus sans reste, brouillon, ligne unique refusée, lecteur refusé (42501), clé figée ; `LedgerApiIT` : relance API ; Vitest `use-journal-create` (4) |

L'écran garde une clé par saisie (`useRef`), renouvelée après succès : un double clic ou une relance après coupure ne
crée pas de doublon. Avant V360, le nuage enchaînait 4 écritures navigateur et compensait par suppression.

G-04 sorti du lot : décision D9 (§7).

## 10. Lot GL-2 réalisé (19/12/2026, même branche, non poussée)

Migration **V361** `grand_livre_approbation_des_ecritures_manuelles` + jumelle `20261222110000_…` (non déployée).
Décision D1 appliquée par défaut : approbation **désactivée**, paramétrable par société.

| Élément | Choix | Réutilisé |
|---|---|---|
| Paramètre | `gl_control_settings.manual_approval` (défaut false) + `manual_approval_threshold` (vide = toute écriture manuelle) ; écran Paramètres GL → Contrôles | table, RLS et droit `accounting.controls` (V106) |
| Droit | `accounting.approve_entry` (admin, comptable par défaut, attribuable aux rôles personnalisés) | catalogue V23 |
| Circuit | brouillon → `submit_journal_entry` → `decide_journal_entry` : approuver = comptabiliser (tous les contrôles de comptabilisation s'appliquent), rejeter = motif obligatoire, brouillon modifiable puis soumis à nouveau | statuts et contrôles existants ; modèle V39 / V41 |
| SoD | l'auteur et le soumetteur ne décident jamais, administrateur compris (QG043) | — |
| Garde | `guard_manual_entry_approval` / `guard_submitted_entry_lines` (rôles applicatifs) : pas de comptabilisation directe d'une écriture à approuver, pas d'écriture des colonnes d'approbation, écriture soumise et ses lignes / sections figées, pas de suppression | modèle des gardes `current_user` (V39) |
| Saisie | `create_journal_entry` avec comptabilisation demandée soumet automatiquement une écriture à approuver (Automation First) | V360 |
| Périmètre | écritures d'origine `manual` seulement ; les modules gardent leurs circuits (factures, achats, notes de frais) | — |

Preuves : `ApprobationEcrituresManuellesIT` (6 : désactivée par défaut, soumission puis approbation par un tiers, auto-
approbation refusée, lecteur refusé, aucun chemin direct, rejet motivé puis nouvelle soumission, seuil, écritures des
modules non concernées) ; `LedgerApiIT.approbationDesEcritures` (API sur site, QG043 → 422) ; Vitest
`JournalEntryApproval` (6). API : `POST /api/v1/gl/journal-entries/{id}/submit`, `…/decision`.
Non fait dans ce lot : niveaux multiples (un seul niveau suffit à T06 ; à ajouter si le propriétaire le demande),
notification de l'approbateur.

## 11. Lot GL-3 réalisé (19/12/2026, même branche, non poussée)

Migration **V362** `grand_livre_reprise_des_soldes_d_ouverture` + jumelle `20261222120000_…` (non déployée).
Décision D4 appliquée par défaut : reprise par **écriture datée**, pas par soldes hors journal (depuis V121 les soldes de
bilan sont le cumul des lignes ; un solde hors journal serait ignoré des états).

| Élément | Choix | Réutilisé |
|---|---|---|
| Fichier | balance Excel ou CSV, colonnes détectées sans profil (Compte, Intitulé, Débit / Crédit ou Solde signé), modèle prérempli des comptes de bilan | `readTableFile`, règle « simplicité » (V68) |
| Préparation | `prepare_gl_opening_import(date, fichier, lignes)` (droit `accounting.import`) : contrôle ligne par ligne (compte inconnu, inactif, regroupement, bloqué, compte de gestion, débit et crédit ensemble, montant illisible ou négatif), balance équilibrée ; rien n'est comptabilisé | droits et circuit de l'import du plan (V65) |
| Validation | `validate_gl_opening_import` (droit `accounting.import_validate`) par une autre personne (`chart_import_settings.require_second_person`) : **une** écriture `opening_balance`, pièce `AN-AAAAMMJJ`, journal OD | contrôles de comptabilisation existants |
| Date | la veille du début d'un exercice non clôturé ; aucune écriture antérieure ; une seule reprise comptabilisée (une erreur se contre-passe puis se refait) | calendrier fiscal (V33), passe-droit de clôture (V121) limité à la société, à la date et à la transaction |
| États | l'écriture précède tout exercice : aucun flux de période ne la compte (compte de résultat, tableau des flux, budgets, contrôles) ; les soldes cumulés et la balance l'intègrent | V121 / V122 |
| Lecture | `gl_opening_imports` / `gl_opening_import_rows` en lecture seule, réservées aux titulaires des droits d'import ; module GL requis | — |

Erreurs : QG044. Écran : Paramètres GL → « Reprise des soldes » (`GlOpeningImport`). API : `GET/POST
/api/v1/gl/opening-imports`, `GET …/{id}/rows`, `POST …/{id}/validate`, `…/cancel`.
Preuves : `ReprisesSoldesOuvertureIT` (5 : préparation puis validation par un tiers, auto-validation refusée, seconde
reprise refusée ; contrôle ligne par ligne et annulation ; balance déséquilibrée non validable ; date hors veille
d'exercice refusée ; lecteur refusé et aucune écriture directe) ; `LedgerApiIT.repriseDesSoldes` (routes, QG044 → 422) ;
Vitest `gl-opening` (4) et `GlOpeningImport` (4).
Lien Achats : la reprise des dettes fournisseurs (V330) suppose le 401 repris ici ; son contrôle « balance âgée = 401 »
devient vérifiable après la reprise.
Non fait dans ce lot : reprise des écritures détaillées de l'exercice en cours (historique pièce par pièce) ; à ouvrir
si le propriétaire le demande.

## 12. Lot GL-4 réalisé (19/12/2026, même branche, non poussée)

Migration **V363** `grand_livre_lettrage_manuel_partiel_et_delettrage` + jumelle `20261222130000_…` (non déployée).
Décision D5 appliquée par défaut, élargie : **tout compte lettrable**, pas seulement 401 et comptes d'attente.
Un compte est lettrable s'il porte l'attribut « Lettrable » ou un rôle de comptabilisation à postes ouverts
(clients, fournisseurs, avances, FNP, notes de frais, salaires) : c'est la règle de V165, réutilisée.

| Élément | Choix | Réutilisé |
|---|---|---|
| Lettrage | `letter_gl_lines(lignes, note)` (droit `accounting.lettering`, admin et comptable) : un seul compte, écritures comptabilisées de la société, au moins un débit et un crédit ; **complet** si débit = crédit (code majuscule), sinon **partiel** (code minuscule, reste = débit − crédit) ; un groupe partiel n'entre dans un nouveau groupe qu'en entier, il est alors « repris » | `journal_lines.lettering_code`, suite de codes `ar_lettering_counters` / `lettering_code_of` (V49), convention Sage |
| Délettrage | `unletter_gl(groupe, motif)` : motif obligatoire, auteur et date gardés, lignes rouvertes | — |
| Historique | `gl_letterings` (date de lettrage = dernière ligne, date et cause de fin) + `gl_lettering_lines` (composition), jamais supprimés | — |
| Situation à date | `gl_open_items(compte, date)` : lignes non soldées à la date, avec leur groupe partiel et son reste (T15) ; tient compte du lettrage automatique client (V49) depuis sa date | — |
| Automatisation | `gl_lettering_proposals(compte)` : débit et crédit non lettrés de même montant, les plus anciens d'abord ; « Lettrer toutes les propositions » | — |
| Protection | lignes : seul le code change, par la base (V49 / V165, QG040) ; groupes en lecture seule | gardes existantes |

Erreurs : QG045. Écran : Grand livre → Transactions → onglet « Lettrage » (`GlLettering`, `?tab=lettering`).
API : `GET /api/v1/gl/lettering/accounts|open-items|proposals`, `GET/POST /api/v1/gl/letterings`, `POST …/{id}/cancel`.
Preuves : `LettrageManuelIT` (5 : partiel puis complet avec situation exacte au 15/01, 31/01 et 28/02 ; délettrage
motivé et tracé ; contrôles ligne, sens, groupe partiel, compte non lettrable, écriture directe refusée ;
propositions ; lecteur refusé) ; `LedgerApiIT.lettrage` ; Vitest `gl-lettering` (4) et `GlLettering` (4).
Limite connue : les écritures ne portent pas leur tiers ; les propositions rapprochent des montants, le comptable
vérifie le tiers avant de lettrer. Le délettrage d'un lettrage automatique client reste piloté par la facture (V49).

## 13. Lot GL-5 réalisé (19/12/2026, même branche, non poussée)

Migration **V364** `grand_livre_cockpit_de_cloture_mensuelle` + jumelle `20261222140000_…` (non déployée).

**Décision D2 appliquée par défaut** : aucun nouveau statut de période, pas de période 13. « Future saisissable »
existe déjà (période ouverte d'un exercice ouvert), « définitivement fermée » = exercice clôturé (V33, irréversible),
et l'ordre de clôture (auxiliaires puis grand livre, V33) joue le rôle de la fermeture souple : un module auxiliaire
clôturé n'accepte plus rien pendant que le grand livre reste ouvert aux régularisations. Les écritures d'inventaire
se datent du dernier jour de l'exercice. Ajouter des statuts aurait touché `assert_fiscal_period_open`, appelé par
tous les modules (Protected Core), sans besoin démontré ; le propriétaire peut rouvrir D2.

| Élément | Choix | Réutilisé |
|---|---|---|
| Contrôles | `gl_close_checklist(période)` (SECURITY INVOKER) : 7 contrôles calculés, jamais cochés — modules auxiliaires clôturés, passages au grand livre faits, aucun brouillon ni écriture à approuver, anomalies examinées, intégrité, concordance des auxiliaires à la fin du mois, balance de la période | V33, V162, V361, `gl_control_findings` (V106/V121), `gl_integrity_checks` (V120), `gl_subledger_reconciliation` (V162) |
| Blocage | déclencheur `trg_gl_period_close_gate` sur `period_locks` quand la période GL passe à « clôturée » : refus QG046 sur un contrôle bloquant (anomalie critique, intégrité en échec, balance déséquilibrée) ; exception non critique (avertissement, concordance) à justifier avant | `close_gl_period` et `set_period_status` inchangés |
| Justification | `justify_gl_close_warnings(période, texte)` (droit `periods.close`, texte obligatoire) : photographie les contrôles ; une justification sert à **une** clôture (une réouverture en demande une nouvelle) | — |
| Preuve | `gl_close_evidence` (lecture seule) : photographie des contrôles à chaque clôture, avec la justification utilisée, l'auteur et l'heure | — |
| Paramètre | `gl_control_settings.close_checklist_blocking` (défaut vrai, droit `accounting.controls`) : décoché, la clôture passe mais garde sa photographie ; brouillons, passages en attente et ordre de clôture restent bloquants | V106 |

Erreurs : QG046. Écran : Grand livre → Contrôle → onglet « Clôture mensuelle » (`GlCloseCockpit`, `?tab=close`) ;
paramètre dans Grand livre → Paramètres → Contrôles. API : `GET /api/v1/gl/close/checklist?period=`,
`GET /api/v1/gl/close/evidence?period=`, `POST /api/v1/gl/close/justifications` ; la clôture reste
`POST /api/v1/fiscal-calendar/period-status`. Preuves : `ClotureMensuelleIT` (5 : période propre clôturée avec preuve ;
exception refusée sans justification, justification vide refusée, justification consommée par une clôture ;
brouillon bloquant ; paramètre désactivé ; lecteur refusé) ; `LedgerApiIT.cockpitDeCloture` ; Vitest `gl-close` (4) et
`GlCloseCockpit` (4). Limite : pas de liste de tâches manuelles avec dépendances (§18 « tâches dépendantes ») :
les contrôles automatiques et l'ordre de clôture couvrent les dépendances vérifiables ; une liste de tâches libres
serait de la saisie manuelle sans contrôle (Minimum Manual Entry), à décider par le propriétaire.

## 14. Lot GL-6, première partie : abonnements et extournes (19/12/2026, même branche, non poussée)

Migration **V365** `grand_livre_abonnements_et_extournes` + jumelle `20261222150000_…` (non déployée).
Couvre G-07 et la part « récurrences, provisions, FNP, charges et produits constatés d'avance, contrepassations » de
§17 : une provision, une FNP ou une charge constatée d'avance est un modèle **unique** avec extourne automatique.

| Élément | Choix | Réutilisé |
|---|---|---|
| Modèle | `gl_recurring_entries` : code, libellé, fréquence (unique, mensuelle, trimestrielle, annuelle), jour (29 à 31 = fin des mois plus courts), début, fin facultative, extourne automatique, lignes ; écriture sous RLS avec le droit `accounting.recurring` (admin, comptable) ; `guard_gl_recurring_entry` refuse une ligne sans compte de la société, un compte inactif, de regroupement ou réservé aux écritures automatiques, une ligne débit et crédit, un modèle déséquilibré (QG047) ; prochaine échéance calculée, jamais saisie | règles de compte V62 |
| Génération | `run_gl_recurring_entries(date, simuler)` (SECURITY INVOKER) : simulation sans écriture, puis génération de **toutes** les échéances dues jusqu'à la date, tout ou rien | `create_journal_entry` (V360/V361) : mêmes droits, approbation des écritures manuelles, période ouverte |
| Idempotence | clé de requête = empreinte (modèle, date) ; une exécution par modèle et par date (`gl_recurring_runs`, lecture seule, écrite par `gl_recurring_record_run` qui exige l'écriture correspondante) | `client_request_id` (V360) |
| Extourne | au premier jour du mois suivant, par `gl_recurring_reverse_run` seulement quand l'écriture est comptabilisée ; une écriture en attente d'approbation est signalée « en attente » et extournée au passage suivant | `reverse_journal_entry` (V162) |

Écran : Grand livre → Transactions → onglet « Abonnements et extournes » (`GlRecurring`, `?tab=recurring`) :
simulation obligatoire à la date avant « Générer », modèles avec aperçu des prochaines dates et extournes, historique
des écritures générées. API : `GET/POST /api/v1/gl/recurring-entries`, `PUT …/{id}`, `POST …/run`
`{up_to, simulate}`, `GET /api/v1/gl/recurring-runs`. Preuves : `AbonnementsEtExtournesIT` (5 : mensuel au 31 avec
fins de mois, simulation sans écriture, génération et extournes datées, rejeu sans doublon ; FNP unique extournée ;
modèles invalides et exécution forgée refusés ; approbation respectée et extourne en attente ; lecteur refusé) ;
`LedgerApiIT.abonnements` ; Vitest `gl-recurring` (4) et `GlRecurring` (4).
Limite : la génération se lance depuis l'écran (pas de planificateur) ; un planificateur sur site, sur le modèle de
`AiScheduler`, est possible si le propriétaire le demande.

## 15. Lot GL-6, seconde partie : journaux paramétrables (G-10) et cycle de vie des lots (G-11) (19/12/2026)

Migration **V366** `grand_livre_journaux_parametrables` + jumelle `20261222160000_…` (non déployée).

| Élément | Choix | Réutilisé |
|---|---|---|
| Journaux | `tenant_journals` : journaux propres à la société (code 2 à 6 caractères distinct des journaux de référence, libellé, nature ventes / achats / banque / caisse / paie / OD, actif) ; un journal utilisé se désactive, il ne se supprime ni ne se renomme ; un journal vers lequel une origine est orientée ne se désactive pas (QG048) | journaux de référence V38 inchangés |
| Orientation | `gl_journal_source_rules` origine → journal, par société ; `journal_for_source(société, origine)` = règle (journal actif) sinon la correspondance de référence ; sans règle, rien ne change | `journal_for_source(origine)` V219, `assign_journal_batch` V165 |
| Numérotation et lots | inchangées : chaque journal a sa suite `CODE-AAAA-NNNNNN` et ses lots `LOT-CODE-AAAA-MM` | `next_piece_number`, `period_batch`, transfert V162 |
| Intégrité | les clés étrangères vers `accounting_journals` (écritures, lots, compteurs) sont remplacées par `check_company_journal_code` (journal de référence ou de la société) | |
| Lecture | vues `company_journals` (référence + société) et `gl_journal_source_map` (origine, module, journal de référence, règle) ; `journal_batch_summary` prend le libellé du journal de la société | |
| Droit | `accounting.chart_admin` réutilisé (structure comptable) : aucun code ajouté au catalogue | V62 |

Écran : Grand livre → Paramètres → « Journaux et numérotation » (`GlJournalSettings`) : journaux avec dernière et
prochaine pièce, « Nouveau journal », désactivation, et tableau « Journal de chaque origine » (liste lue dans la base).
API : `GET /api/v1/gl/journals` (référence + société), `GET/POST /api/v1/gl/company-journals`, `PUT …/{id}`,
`GET /api/v1/gl/journal-sources`, `PUT /api/v1/gl/journal-sources/{source}` (`journal_code` vide = règle retirée).
Preuves : `JournauxParametrablesIT` (4 : orientation et numérotation propre, retour à la référence ; refus QG048 ;
journal utilisé non supprimable ; lecteur refusé), `LedgerApiIT.journauxParametrables`, Vitest `GlJournalSettings` (4).

**G-11, décidé par défaut (à confirmer par le propriétaire) : pas de cycle de vie propre aux lots.** Dans Sage 300, un
lot passe « ouvert → prêt à reporter → reporté » parce que le report en grand livre est différé. Dans QUOREICH, ces
étapes existent déjà, écriture par écriture, et un statut de lot les dupliquerait : approbation et séparation des tâches
des écritures manuelles (V361), report différé des modules par transfert à la demande (V162), état ouvert / clôturé du
lot par le verrou de période et sa porte de clôture (V364). L'import de lots est couvert par la reprise des soldes
(V362) et les abonnements (V365). Si le propriétaire veut un statut de lot visible, il se calculera depuis ces sources
(vue), sans nouvelle table.

## 16. Lot GL-7, première partie : forage et exports des états financiers (G-12) (19/12/2026)

Migration **V367** `grand_livre_forage_des_etats` + jumelle `20261222170000_…` (non déployée). Aucune table, aucun droit.

| Niveau | Source | Réutilisé |
|---|---|---|
| Rubrique → comptes (compte de résultat, bilan) | `financial_statement_accounts(état, du, au, rubrique)` (SECURITY INVOKER) : comptes de la rubrique signés comme elle ; un total se déplie par sa formule, facteurs compris ; la somme des comptes est exactement le montant de la rubrique | règles de `report_compute` (V63, V121), `report_line_of_account` |
| Rubrique → comptes (tableau des flux) | `cash_flow_details` filtré sur la rubrique, par compte et par sens (route `cash-flow-details?line=`) | V122 |
| Compte → écritures | grand livre du compte sur la période, report à nouveau compris pour le bilan | `gl_ledger` / `useGlLedger` |
| Écriture → pièce | lien `/journal/transactions?entry=<id>` qui ouvre la pièce (lignes, pièces jointes, impression) | `EntryDialog` |

Exports : l'état passe de « CSV seul » à CSV / Excel / PDF (`ExportMenu`, même titre que l'impression) ; les comptes
de la rubrique et les écritures du compte s'exportent aussi dans les trois formats. L'impression officielle de l'état
est inchangée. API : `GET /api/v1/gl/financial-statement/accounts?layout&from&to&line`.
Preuves : `ForageEtatsFinanciersIT` (chaque rubrique des deux états égale la somme de ses comptes ; résultat net
déplié ; bilan cumulatif ; rubrique inconnue et tableau des flux refusés QG019), `LedgerApiIT.plansEtControles`
(routes), Vitest `StatementDrilldown` (3).

## 17. Décisions du propriétaire du 19/12/2026 : D8, D9, G-11

| Décision | Choix | Effet |
|---|---|---|
| D8 — CI GitHub Actions | Levée : les exécutions reprennent (PR #65 verte à 19:52, `module/stocks-recette` à 20:25) | Les lots GL pourront passer par une PR conforme QBMG |
| D9 — devise des lignes d'écriture | **Masquer l'attribut** | Le champ « Devises » (`currency_mode`) disparaît de la fiche de compte (`GLAccountForm.tsx`) ; la valeur stockée est conservée, aucun changement de schéma. La devise reste portée par les pièces, règlements et réévaluation (V124–V128). G-04 clos sans chantier WP-14. |
| G-11 — cycle de vie des lots | **Pas de statut de lot** (défaut du §15 confirmé) | Rien à construire : approbation (V361), transfert différé (V162), porte de clôture (V364) portent déjà ces étapes. |

## 18. Lot GL-7, seconde partie : français et anglais des écrans du grand livre (G-14) (19/12/2026)

Aucune migration. Même méthode que RH / Paie et Maintenance : catalogue `gl` (`src/i18n/locales/fr|en/gl.json`,
1 081 clés par langue, mêmes variables), déclaré dans `NAMESPACES`, chargé par `useTranslation("gl")` dans les sept pages
et dans `GlTransferPanel` (aussi affiché dans les paramètres Achats, Stocks et Comptes fournisseurs).

| Élément | Effet |
|---|---|
| Textes | 24 fichiers (7 pages, 17 composants GL) passent par `tr("gl:…")` ; les tables de libellés au niveau du module sont en `lazyValue` (elles suivent la langue à chaque lecture). |
| Périmètre contrôlé | Les 24 fichiers entrent dans `FICHIERS_PILOTES` : ESLint refuse tout nouveau texte en dur, `i18n:check` toute locale codée en dur. |
| Nombres et dates | `formatNumber` / `formatDate` / `formatDateTime` (`src/lib/locale-format.ts`) au lieu de `"fr-FR"` codé en dur ; les « fr-FR » de `src/` passent de 280 à 219. Le calendrier de saisie suit la langue. |
| Routes | `/journal`, `/journal/transactions`, `/journal/master-data`, `/journal/charts`, `/journal/reporting`, `/journal/control`, `/journal/settings` déclarées traduites (`ready-routes.ts`), tous onglets. |
| Inchangé exprès | En-têtes et exemples du modèle d'import du plan (reconnus à la réimportation) et colonnes de l'export du plan (`src/lib/chart-import.ts`). Identifiants internes (catégories Assets…, statuts de badge) restés des codes ; seul leur libellé est traduit. |
| Corrigé au passage | Les noms de modules du transfert au grand livre étaient en anglais en français ; les statuts « Active / Inactive » du plan aussi. |

Reste en français, comme pour RH / Maintenance : les panneaux partagés hors grand livre (`ModulePostingSettings`,
`FiscalCalendarPanel`, `ExportMenu` / `ExportButtons`, sélection groupée, `DocumentDetail`) et les messages renvoyés par la
base. Preuves : `gl-keys.test.ts` (chaque clé utilisée existe en fr et en en, libellés qui suivent la langue),
`npm run i18n:check` (96 fichiers pilotes sans texte ni locale en dur), tests des composants GL inchangés.

## 19. Lot GL-8 : déclaration de TVA préparée et liquidation (G-13, décision D6) (20/12/2026)

Décision du propriétaire (20/12/2026) : la déclaration de TVA entre dans le grand livre du MVP, **préparée** (aucun taux
imposé, aucun télédépôt) ; le gel passe l'écriture de liquidation ; un paramètre société peut la désactiver.
Références : SAP S_ALR_87012357 (déclaration anticipée) et RFUMSV00 (écriture de transfert de la TVA), Sage 300 « Tax
Tracking », Sage 100 « Déclaration de TVA ».

| Élément | Effet (V368, code de refus QG049) |
|---|---|
| Calcul | `vat_return_preview(du, au)` : pièces comptabilisées de la période **à la date de leur écriture** (factures et avoirs clients, factures et avoirs fournisseurs, notes de frais), par origine et code TVA ; avoirs en négatif ; pièces sans lignes par en-tête. Rien n'est saisi. |
| Concordance | Comptes de TVA = rôles VAT_OUTPUT / VAT_INPUT (société et jeux de comptes) + comptes des codes TVA utilisés ; écart = déclaration − grand livre (collectée − déductible contre crédit − débit). Concordante si écart ≤ tolérance des contrôles GL (V106), aucune pièce en attente de passage, aucune écriture à justifier (saisie manuelle, extourne… sur un compte de TVA). Regroupements V162 reconnus. |
| Gel | `freeze_vat_return(du, au, note)` : période terminée, sans chevauchement ni déclaration plus récente gelée ; justification obligatoire si non concordante ; photographie jsonb + SHA-256. |
| Liquidation | Si `gl_vat_settings.post_settlement` (vrai par défaut, droit `accounting.vat`) : une écriture OD, origine `vat_settlement`, datée de la fin de période, solde chaque compte de TVA de ce que les pièces y ont porté, reprend le crédit antérieur, porte le solde en **VAT_PAYABLE** (SYSCOHADA 4441, PCG 44551) ou **VAT_CREDIT** (4449 / 44567). Refusée si des pièces attendent le passage ou si les écritures des pièces ne correspondent pas à la déclaration. Les écritures à justifier restent sur les comptes de TVA. |
| Report | Le crédit à reporter d'une déclaration gelée devient le crédit antérieur de la suivante. |
| Annulation | `cancel_vat_return(id, motif)` : la plus récente seulement, motif obligatoire, liquidation contre-passée (`reverse_journal_entry`) ; la déclaration reste archivée. |
| Revérification | `vat_return_recheck(id)` : empreinte intacte, grand livre modifié depuis le gel. |
| Droits | `accounting.vat` (admin, comptable ; catalogue 180) ; lecture aussi avec `accounting.controls` (admin, comptable, auditeur de conformité). Tables `gl_vat_returns` / `gl_vat_settings` en lecture seule, écrites par les fonctions. |
| API / écran | `/api/v1/gl/vat-returns…`, `/vat-settings` ; Grand livre → Rapports → onglet « Déclaration de TVA » (`GlVatReturn.tsx`), exports CSV / Excel / PDF, FR / EN. |

Règles ajoutées après revue :
- Le crédit reporté suit le mode de la déclaration qui l'a dégagé : changer « liquidation au gel » en cours de chaîne est refusé
  tant qu'un crédit est reporté (sinon 4449 serait repris sans avoir été porté, ou porté sans être repris).
- Une liquidation contre-passée à la main (hors annulation) sort de la déclaration ; l'annulation rattache cette
  contre-passation au lieu d'en passer une seconde.

Limites : base « débits » (date de facture) ; la **TVA sur les encaissements** (prestations de services) n'est pas traitée.
Une pièce comptabilisée **après** le gel, datée dans la période gelée, n'entre dans aucune déclaration : « Vérifier »
la signale (grand livre modifié depuis le gel) ; il faut alors annuler et refaire la déclaration. La liquidation et sa
contre-passation sont datées de la fin de période : **geler la TVA avant de clôturer le mois au grand livre** (période
fermée = refus QG003).
La mise en forme du formulaire officiel (DGI Burkina Faso, Côte d'Ivoire…) et les comptes 4441 / 4449 restent à valider par
l'expert-comptable. Les retenues à la source restent dans leur état (V136). Preuves : `DeclarationTvaIT` (calcul, écart, gel,
liquidation, report, annulation et contre-passation, refus), `SchemaMigrationIT`, `IsolationSocietesIT`.

## 20. Lot GL-9 : concordance des reprises fournisseurs (coordination C-1) (20/12/2026)

Décision du propriétaire (20/12/2026) : contrôle de concordance, **avertissement par défaut**, paramétrable par société.
Constat : la reprise des dettes fournisseurs (V330, option A) ne passe aucune écriture ; le 401 vient de la reprise des
soldes d'ouverture (V362). Rien ne vérifiait que les deux reprises disent la même chose, ni à la même date.

| Élément | Contenu (V369) |
|---|---|
| Lecture | `gl_opening_ap_concordance(date, import)` : par compte fournisseurs (rôle `AP_PAYABLE` de la société et des jeux de comptes), solde repris au GL (crédit − débit) contre total des factures reprises (`ap_opening_batches` non annulés) datées du jour des soldes **ou du lendemain** (premier jour de l'exercice : même ouverture ; l'écran Achats propose la date du jour) ; un fournisseur sans compte fournisseurs actif donne une ligne « non paramétré », toujours en écart ; écart, nombre de factures, lots datés autrement. Droits : `accounting.import`, `accounting.import_validate`, `ap.opening_import` ou `accounting.controls`. |
| Côté GL | Écriture `opening_balance` comptabilisée à cette date ; seulement à défaut, lignes de la reprise préparée en cours (une reprise préparée restée en attente ne double jamais le total). Tolérance = `gl_control_settings.subledger_tolerance`. |
| Contrôle | `validate_gl_opening_import` : `block` refuse (QG044) tant que la concordance échoue ; `warn` valide et renvoie le résultat (`ap_concordance`) ; `off` ne contrôle rien. |
| Date de référence | `gl_opening_reference()` → `{balance_date, import_id, status}` : reprise validée **active** (écriture AN comptabilisée), sinon préparée ; mêmes droits que la lecture ; API `GET /api/v1/gl/opening-reference`. Sert à l'écran de reprise des dettes (droit `ap.opening_import`, qui ne lit pas `gl_opening_imports`). |
| Paramètre | `gl_opening_settings.ap_concordance` (off / warn / block, défaut warn), `set_gl_opening_settings` (droit `accounting.controls`). API `GET/PUT /api/v1/gl/opening-settings`, `GET /api/v1/gl/opening-ap-concordance?date=&importId=`. |
| Écran | Paramètres GL → Reprise des soldes : carte « Concordance avec les dettes fournisseurs reprises » (`GlOpeningConcordance`) sur la reprise affichée, sinon la dernière validée ; tableau par compte, lots datés autrement, sélection du mode. En blocage, « Valider » est grisé tant que l'écart subsiste ; en avertissement, la validation affiche un avertissement avec l'écart. |
| Contre-passation de la reprise (correctif de V362) | V362 annonçait « une reprise erronée se contre-passe, puis se refait », mais `reverse_journal_entry` échouait : l'écriture AN est datée avant tout exercice (QG003). `reverse_gl_opening_import(import, motif)` (droit `accounting.import_validate`, motif obligatoire) contre-passe à la **même date** par le passe-droit de V121 limité à la société, à la date et à la transaction, puis met la reprise « annulée ». `gl_opening_assert_allowed` ne compte plus cette contre-passation comme historique antérieur : une nouvelle reprise se valide. API `POST /api/v1/gl/opening-imports/{id}/reverse` ; écran : bouton « Contre-passer » sur une reprise validée. |
| Preuves | `ConcordanceReprisesIT` (avertissement par défaut ; blocage jusqu'à concordance ; date différente signalée ; lendemain admis ; reprise en attente non comptée ; reprise contre-passée puis refaite, la référence passant à la reprise de remplacement ; paramètre protégé ; mode désactivé), `LedgerApiIT.concordanceDesReprises` (routes HTTP, refus 422 QG044), contrat OpenAPI, E2E simulés `gl-impressions` (avertissement, blocage) et `gl-responsive` (tableaux nommés). |

Limites : les créances clients (411) n'ont pas de reprise de factures ; le contrôle les ajoutera avec elle. Le contrôle
s'exerce à la validation de la reprise des soldes ; la reprise des dettes (V330) reste du ressort de la session Achats,
qui peut afficher `gl_opening_ap_concordance` sur son écran (proposé dans `COORDINATION-ACHATS-GL.md`). **Le contrôle ne s'exerce donc qu'à la validation des soldes, pas à l'import des dettes**, alors que la décision visait « l'une ou l'autre reprise » : à compléter côté Achats. Une reprise des
dettes faite **après** la validation des soldes n'est pas bloquée : la lecture la signale.

## 21. Documentation utilisateur (WP30, 20/12/2026)

Guide utilisateur du grand livre, écran par écran : [français](../guides/guide-utilisateur-grand-livre.md),
[anglais](../guides/user-guide-general-ledger.en.md). Les droits par défaut y sont relevés dans les migrations
(`accounting.chart_admin`, `accounting.import_validate`, `periods.close` et `periods.reopen` : administrateur seul).
Tutoriel ([tutoriel-grand-livre.md](../guides/tutoriel-grand-livre.md), parcours
`tests/e2e/tutoriel/grand-livre.spec.ts`, projet `tutoriel-grand-livre` de `playwright.sur-site.config.ts`) : une société
neuve à chaque exécution, un administrateur et un comptable invité, SYSCOHADA, exercice 2025, reprise au 31/12/2024
(avertissement de concordance du 401), trois écritures, facture client et facture fournisseur à TVA 18 % (approuvée
par une seconde personne), déclaration de TVA de mars-avril gelée avec liquidation sur 4441, lettrage du 401, compte bancaire, encaissement,
règlement, relevé de mai rapproché (frais comptabilisés depuis la ligne) et état de rapprochement validé, examen des anomalies de séparation des tâches,
clôture de janvier par le cockpit (QG046 puis justification), clôture des onze autres mois, clôture de l'exercice
(résultat 2 395 000) et à-nouveaux de 2026 vérifiés compte par compte. Sur site seulement.

Anomalie relevée, tranchée par le propriétaire le 20/12/2026 (activer les deux modules, pas de changement de code) : « Clôturer la période » exige les modules Trésorerie et Gestion des
stocks actifs (`module_inactive`), alors que Immobilisations et Paie se clôturent sans leur module ; une société qui n'a
que le grand livre, les clients et les fournisseurs ne peut clôturer ni un mois ni l'exercice.

États SYSCOHADA 2025 vérifiés à l'écran (compte de résultat, bilan, tableau des flux). Anomalie A4 (corrigée) : sans le module « Centre de rapports », l'écran nomme désormais le module à activer. Lots LOT-VT / LOT-AC / LOT-BQ vérifiés ; A5 (corrigée) : tableau des lots traduit. Stock : entrée en inventaire permanent (311 / 6031) vérifiée jusqu'aux à-nouveaux. La paie reste hors du cas par choix (aucun taux légal pré-rempli ; parcours 95-rh-paie) ; le nuage attend le déploiement de V360–V369.

WP30 approuvé par le propriétaire le 20/12/2026. Anomalies A2 (inscription sur site), A3 (calendrier fiscal en anglais), A4 et A5 corrigées, avec tests unitaires. Le mode nuage reste non vérifié (déploiement non autorisé). Le Scope Freeze n'est pas prononcé.

## 22. WP32 : import d'écritures courantes depuis un fichier — audit et plan (20/12/2026, AUCUN code)

**Constat.** Aucun écran ni fonction n'importe des écritures courantes : `JournalEntries.tsx` importe l'icône `Upload`
sans l'utiliser, `import-data` ne couvre pas `journal_entries`. Seule la reprise des soldes d'ouverture (V362) lit un
fichier. Références : SAP Fiori « Upload General Journal Entries » (modèle Excel, contrôle, puis comptabilisation) ;
Sage 300 « Import de lots » du GL ; D365 entité de données des journaux.

**Plan proposé (Reuse First, une migration + jumelle, plage à réserver dans COORDINATION-MIGRATIONS.md).**

| Étape | Choix | Réutilisé |
|---|---|---|
| Fichier | Excel ou CSV, colonnes détectées sans profil : Pièce (regroupe les lignes), Date, Journal, Libellé, Compte, Débit, Crédit, sections analytiques facultatives ; modèle téléchargeable | `readTableFile`, règle « simplicité » (V68), écran `GlOpeningImport` |
| Préparation | `prepare_gl_entry_import(fichier, lignes)` (droit `accounting.import`) : contrôle par ligne et par pièce (compte inconnu / inactif / regroupement / bloqué ou `automatic_only`, débit et crédit ensemble, pièce déséquilibrée, date hors exercice ouvert ou période close, journal inconnu, analytique obligatoire), rien n'est comptabilisé | circuit de V362 (tables d'import en lecture seule) |
| Validation | `validate_gl_entry_import` (droit `accounting.import_validate`, autre personne selon `require_second_person`) : une écriture par pièce via `create_journal_entry` (V360), origine `manual` — donc l'approbation des écritures manuelles (V361) et les contrôles existants s'appliquent sans exception ; tout ou rien | V360, V361, contrôles de comptabilisation |
| Tests | IT Java (préparation, refus ligne par ligne, tout ou rien, second regard, lecteur refusé, isolation), Vitest (détection des colonnes, regroupement par pièce), étape du tutoriel | `ReprisesSoldesOuvertureIT` comme modèle |

Décision à demander au propriétaire : validation de cet import par une seconde personne **par défaut** (comme la
reprise) ou non. Aucune autre règle métier nouvelle.

## 23. WP32 livré : import d'écritures courantes (V420, 20/12/2026)

Décisions du propriétaire (20/12/2026) : validation par une seconde personne **par défaut**
(`chart_import_settings.require_second_person`), démarrage accordé. Migration **V420** (jumelle `20261229100000`),
code d'erreur **QG060**.

| Élément | Livré |
|---|---|
| Fichier | Excel ou CSV, colonnes détectées sans profil (français, anglais, accents) : Pièce, Date, Compte, Libellé, Débit, Crédit ; date JJ/MM/AAAA, AAAA-MM-JJ ou cellule date Excel ; modèle téléchargeable (`src/lib/gl-entry-import.ts`) |
| Préparation | `prepare_gl_entry_import` (`accounting.import`) : par ligne (montant illisible ou négatif, pièce / date / compte manquants, compte inconnu, inactif, de regroupement, bloqué ou réservé aux écritures automatiques, débit et crédit sur la même ligne) ; par pièce (une autre ligne en erreur, plusieurs dates, moins de deux lignes, déséquilibre, référence déjà présente au journal, période fermée) ; puis **passage à blanc** de chaque pièce dans une sous-transaction annulée : un refus que seule la comptabilisation révèle (analytique obligatoire, compte…) est montré sur la pièce. Rien n'est comptabilisé |
| Validation | `validate_gl_entry_import` (`accounting.import_validate`, une autre personne par défaut), SECURITY INVOKER : une écriture d'origine `manual` par pièce via `create_journal_entry` (V360 / V361), donc approbation des écritures manuelles, périodes, analytique et contrôles de comptes sans exception ; tout ou rien, le refus nomme la pièce et garde son code ; un même fichier importé deux fois est refusé |
| Annulation | `cancel_gl_entry_import` (import préparé seulement) |
| API sur site | `GET/POST /api/v1/gl/entry-imports`, `GET …/{id}/rows`, `POST …/{id}/validate`, `POST …/{id}/cancel` |
| Écran | Grand livre → Transactions → onglet « Import d'écritures » (`GlEntryImport.tsx`) |
| Tests | `ImportEcrituresIT` (6), `LedgerApiIT.importDesEcritures`, `SchemaMigrationIT`, Vitest `gl-entry-import.test.ts` (5), tutoriel étape « 5 bis » sur site |

**Écarts déclarés au plan du §22.** (1) Pas de colonne Journal : les écritures importées vont au journal de l'origine
`manual` (OD), comme une saisie manuelle ; un journal par ligne de fichier demanderait d'étendre `create_journal_entry`.
(2) Pas de colonnes analytiques : une pièce sur un compte à section obligatoire est signalée dès la préparation (passage
à blanc) au lieu d'être refusée à la validation ; la saisie des sections dans le fichier reste à faire. (3) Le contrôle
« saisie et comptabilisation par la même personne » (V106) relève les pièces importées au nom du valideur : elles sont
examinées comme les autres (tutoriel, étape 9).

Non déployé au nuage (V420 attend la décision du propriétaire, comme toute migration).

## 24. File d'approbation des écritures manuelles (21/12/2026)

Demande du propriétaire pendant sa recette (lots à la Sage 300, circuit d'approbation des écritures manuelles). Décision
du 21/12/2026 : **G-11 confirmée, les lots restent automatiques et sans statut**. Ce qui manquait au circuit V361 était
une liste : l'approbation se trouvait seulement dans le détail de chaque écriture.

| Élément | Livré | Réutilisé |
|---|---|---|
| Écran | Grand livre → Transactions → « À approuver » (`GlApprovalQueue.tsx`) : écritures en attente ou rejetées, auteur, montant, motif, compteur sur l'onglet, avertissement avec lien quand l'approbation est désactivée | `useJournalEntries`, `JournalEntryApproval` |
| Action groupée | approuver et comptabiliser, ou rejeter avec motif ; une écriture à la fois, refus regroupés ; ses propres écritures ne sont pas sélectionnables | `decide_journal_entry` (V361), `BulkSelection` |
| Libellés | origines, statuts et contrôles du grand livre traduits (français, anglais) ; six origines sans libellé corrigées (reprise des soldes, liquidation de TVA…) | catalogue `common` |
| Tests | Vitest `GlApprovalQueue` (5), `gl-labels` (5), tutoriel étape 14 à deux personnes | |

Aucune migration, aucune route, aucun droit nouveau.
