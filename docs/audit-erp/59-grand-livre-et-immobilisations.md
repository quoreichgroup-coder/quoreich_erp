# 59. Grand livre + Immobilisations (23/12/2026)

Sixième couple auxiliaire de la règle « GL + un module auxiliaire », après Trésorerie (audit 53), Clients (54),
Fournisseurs (55), Stocks (57) et Ventes (58). Choix du propriétaire le 23/12/2026 : « GL + Immobilisations ».

Périmètre : le lien entre le registre des immobilisations et le grand livre (écritures d'acquisition, de dotation, de
cession, concordance, clôture, navigation pièce ↔ écriture). Le module lui-même a ses audits (16, 40, 42) ; ils ne
sont pas refaits ici.

Références : SAP FI-AA (comptes collectifs d'immobilisations non mouvementables à la main, ABST2 « rapprochement
auxiliaire / grand livre », AFAB contrôle des dotations avant clôture, AJAB clôture d'exercice des immobilisations,
ABAON cession, AB08 annulation de pièce), Sage 300 (A/M Reconciliation Report, GL Integration, Periodic Processing),
Sage X3 (FAS : contrôle de cohérence comptable, clôture des immobilisations), SYSCOHADA (notes 3A et 3C : tableaux des
immobilisations et des amortissements ; 81 / 82 pour les cessions).

## 1. Constats

« Lu » = établi par lecture du SQL ou du code le 23/12/2026 ; « Production » = lu en production le même jour dans une
transaction en lecture seule. Un constat « Lu » reste à prouver par un test d'intégration avant correction.

Production : seule la société de test a des immobilisations (23 fiches, 22 cessions, 22 calculs). ROXGOLD SANGO,
QUOREICH CI, Compta, TestCorp AP et le tutoriel n'en ont aucune : aucune donnée réelle n'est touchée par ces constats.

### 1.1 Base de données

| # | Point | Preuve | État |
|---|---|---|---|
| 1 | Aucune concordance registre ↔ grand livre | `gl_subledger_reconciliation` (V451, V452) a les lignes Clients, Acomptes, Fournisseurs, Trésorerie, Stocks, Ventes ; aucune ligne Immobilisations. `gl_integrity_checks` (V332), `gl_control_findings` (V121) et le cockpit de clôture (V364) ne contiennent aucun contrôle d'immobilisation | À corriger |
| 2 | Fiche créée à la main, reprise et import : aucune écriture | `create_asset` (V206) et `import_asset_opening_balances` (V208) n'écrivent que le registre. La valeur brute et l'amortissement repris dépendent d'une écriture de reprise passée à part, sans lien ni contrôle | Voulu (la reprise des soldes passe par le GL, audit 42) ; rend le constat 1 indispensable |
| 3 | Comptes de catégorie modifiables après usage | `guard_asset_category` (V75) vérifie la classe des comptes ; `guard_asset_acquisition_category` (V201) ne fige que le compte 2x, et seulement s'il existe des fiches issues d'une facture. Après changement du 28x, la cession débite le nouveau compte d'un cumul crédité sur l'ancien | À corriger |
| 4 | Cession « encaissée en banque » sans mouvement de trésorerie | `dispose_asset_internal` (V75, l. 407) débite `treasury_gl_account(_tenant, NULL, 'bank_transfer')` sans ligne `bank_transactions` : le compte 521 bouge, pas le solde du compte de trésorerie. La ligne Trésorerie de la concordance casse | À corriger |
| 5 | Cession « à recevoir » sans pièce client ni TVA | Même fonction : DR 485 / CR 822, aucun poste ouvert, aucune ligne de TVA. La voie correcte existe (V209, cession depuis une ligne de facture client) mais n'a ni écran ni test dédié | À corriger (écran) |
| 6 | Une cession ne s'annule pas | Aucune fonction d'annulation ; le grand livre refuse la contre-passation (QG040, V425) et `guard_asset` fige la fiche cédée. Une erreur de date ou de prix est définitive | À corriger |
| 7 | Contre-passation du dernier calcul hors contrôle de période | `reverse_last_depreciation` (V75) n'appelle pas `assert_fiscal_period_open(…, 'ASSETS')`, et le déclencheur de période sur `depreciation_entries` est `BEFORE INSERT OR UPDATE` : la suppression passe. Période Immobilisations close, GL ouvert : le calcul se contre-passe quand même | À corriger |
| 8 | Clôture sans contrôle des dotations | `set_period_status`, `close_fiscal_year`, `fiscal_year_close_preview` et le cockpit (V364) n'ont aucune étape Immobilisations : un mois ou un exercice se clôture sans dotation | À corriger |
| 9 | Écritures manuelles possibles sur les comptes 2x et 28x des catégories | Aucune migration ne met ces comptes en `automatic_only` (V62). Avec le constat 1, la dérive est silencieuse | Décision D2 |
| 10 | Aucune section analytique sur les dotations et les cessions | `assets` n'a pas de colonne de section ; `run_depreciation_internal` et les deux cessions n'écrivent pas `journal_line_analytics` ; la règle « obligatoire » (V62) ne s'applique qu'aux sources `manual`, `ar_invoice`, `ar_receipt` : un axe obligatoire sur 68x est ignoré | Décision D3 |
| 11 | Journal des écritures d'immobilisations | `journal_for_source` (V219, V366) ne nomme pas `depreciation`, `asset_disposal`, `asset_acquisition` : elles vont au journal OD par défaut. Une règle société peut les rediriger (V162) | Conforme (OD est le bon journal par défaut) |
| 12 | Écriture d'immobilisation protégée au grand livre | `journal_entry_document` (V451) reconnaît les calculs, les dotations et les cessions ; pas l'écriture de reclassement d'une acquisition (`assets.source_reclass_entry_id`), protégée seulement par son déclencheur (V260) | À compléter |
| 13 | Avoir fournisseur sur une facture immobilisée | Lu partiellement : V201 et V260 n'ont pas de garde sur `ap_credit_notes` (le côté client a `guard_asset_sale_credit_note`). Dernière définition de `create_ap_credit_note` non relue | **À confirmer par un test** (fichiers Achats : coordination LOT 2) |
| 14 | Dotation de l'année sur l'année civile | `asset_kpis_view.depreciation_ytd` utilise `date_trunc('year', CURRENT_DATE)`, pas l'exercice | À corriger (mineur) |
| 15 | Reclassement d'acquisition (facture non parvenue) | `create_asset_from_ap_line` (V260) n'appelle pas le contrôle de période Immobilisations ; son annulation contre-passe à la date du jour | À corriger (mineur) |
| 16 | Événements absents | Dépréciation (29x), réévaluation, immobilisation en cours (23x → 2x), cession partielle | Hors de ce couple (module Immobilisations) |
| 17 | API Java | `AssetsController` autorise chaque fonction appelée par les écrans ; aucune lecture ni écriture propre à Supabase | Conforme |

### 1.2 Écrans

| # | Point | Preuve | État |
|---|---|---|---|
| 18 | Onglet « Comptabilisation » | `AssetsTransactions` affiche les lots du journal OD entier (`use-gl-batches.ts` : `Assets: ["OD"]`), comme s'il s'agissait des écritures d'immobilisations ; aucun lien vers une écriture | À corriger |
| 19 | Pas de navigation pièce ↔ écriture | Dotations, cessions et acquisitions affichent le numéro de pièce en texte, alors que `journal_entry_id` est chargé et que `/journal/transactions?entry=<id>` fonctionne. Côté GL, la vue d'une écriture ne mène à aucune pièce | À corriger |
| 20 | Historique des calculs invisible | `useDepreciationRuns` n'a aucun appelant : période, nombre de fiches, total et motif de contre-passation ne s'affichent nulle part | À corriger |
| 21 | Résultat de cession jamais affiché | `gain_loss` et la valeur nette à la cession sont lus mais non affichés ; `Reports.tsx` annonce un rapport des cessions qui n'existe pas | À corriger |
| 22 | Contrôle des immobilisations | Quatre contrôles internes au registre, dont un qui compare une vue à elle-même ; aucun rapprochement avec les comptes 2x et 28x, aucun contrôle des mois sans dotation | À corriger (avec 1 et 8) |
| 23 | Tableaux des immobilisations et des amortissements | Les notes 3A et 3C existent côté GL (`AnnexNotesPanel`), calculées sur le grand livre. Côté registre : pas de tableau ouverture / entrées / sorties / clôture par catégorie, pas de lien vers les notes | À corriger |
| 24 | Dotation lancée en un clic | « Lancer dotation » (`FixedAssets.tsx`) et « Calculer les amortissements » comptabilisent le mois sans aperçu ni confirmation | À corriger |
| 25 | Écrans du grand livre non rafraîchis | Les mutations d'immobilisations invalident `journal-entries` mais pas `gl-transactions` ni `gl-batches` ; la clé `gl-batches` n'a pas la société | À corriger |
| 26 | Montants exportés en texte arrondi | `maskAmount` arrondit à l'unité quelle que soit la devise, et l'export des données de base l'utilise : Excel reçoit du texte | À corriger |
| 27 | Deux moteurs d'alertes en désaccord | Garantie expirée : « info » au tableau de bord, « critique » au contrôle ; maintenance à 14 ou 30 jours | À corriger (mineur) |
| 28 | Langue | Aucune des six pages n'est traduite ; libellés anglais et codes bruts dans l'interface française, les exports et la fiche imprimée (« Asset Register », « NBV », « Pass / Fail », méthode et statut) | À traduire, après les corrections |
| 29 | Tests | `ImmobilisationsIT`, `AssetsAcquisitionIT`, `AssetsPlanIT`, `AssetSensitiveReadsIT` ; parcours 91 qui ne vérifie que des messages de succès ; aucun parcours sur site ; aucun test des fonctions V209 | À ajouter |
| 30 | Libellé d'un contrôle du GL | `fr/common.json` : le contrôle `UNBALANCED` est libellé « EMPTY_POSTED » | À corriger (mineur, GL) |

## 2. Décisions demandées au propriétaire

- **D1. Concordance.** Proposition (SAP ABST2, Sage 300) : deux lignes dans la concordance du grand livre, « valeur
  brute » (registre contre comptes 2x des catégories) et « amortissements cumulés » (registre contre comptes 28x),
  avec le détail par catégorie, et la même vue dans Immobilisations → Contrôle.
- **D2. Écritures manuelles sur 2x et 28x.** Proposition (SAP : comptes collectifs) : réglage société « comptes
  d'immobilisations réservés au module », désactivé par défaut pour ne pas bloquer la reprise des soldes ; une fois
  activé, seule la source `opening` reste admise à la main. Variante : toujours libre, l'écart n'apparaît qu'en
  concordance.
- **D3. Section analytique des dotations.** Proposition : la reporter au module Immobilisations (elle demande une
  section sur la fiche, donc une évolution du registre) ; dans ce couple, seulement signaler au contrôle un axe
  obligatoire sur un compte 68x.
- **D4. Dotations à la clôture.** Proposition : étape « Immobilisations » dans le cockpit de clôture et la concordance
  (mois sans calcul alors que des fiches sont amortissables), en « info », « avertissement » ou « bloquant » selon un
  réglage société, comme les Ventes (V452). Par défaut : avertissement.
- **D5. Cession.** Proposition : (a) fonction d'annulation d'une cession, avec motif et droit `assets.dispose`,
  période ouverte, refusée si la cession vient d'une facture client émise ; (b) la cession « en banque » crée le
  mouvement de trésorerie sur un compte choisi ; (c) l'écran propose la cession depuis une facture client (V209),
  et la cession « à recevoir » sans facture reste possible mais signalée. Variante pour (c) : retirer la cession « à
  recevoir » sans facture.
- **D6. Comptes de catégorie.** Proposition : les trois comptes d'une catégorie sont figés dès qu'une fiche de la
  catégorie a une écriture ; le changement passe par une nouvelle catégorie.

## 3. Plan proposé (aucun code avant accord)

1. Tests d'abord : un test d'intégration qui reproduit les constats 3, 4, 7 et 13, et un qui pose la concordance
   attendue (constat 1). Ils décident de ce qui est corrigé.
2. Une migration V454 (plage GL V450–V459), jumelle Supabase, fonctions GL et lectures seulement :
   concordance (D1), étape de clôture (D4), `journal_entry_document` complété (12), contrôle de période sur la
   contre-passation (7), dotation de l'exercice (14).
3. Une migration V455 pour ce qui modifie le comportement du module, selon les décisions : D2, D5, D6, constat 15.
4. API Java : routes des nouvelles lectures et de l'annulation de cession ; contrat OpenAPI régénéré.
5. Écrans : onglet « Comptabilisation » propre aux immobilisations avec lien vers l'écriture (18, 19), historique
   des calculs (20), résultat de cession (21), concordance au contrôle (22), tableau des mouvements par catégorie
   avec lien vers les notes 3A et 3C (23), aperçu avant dotation (24), rafraîchissement du GL (25), export en
   nombres (26), libellé `UNBALANCED` (30).
6. Parcours : sur site 143 (dotation, concordance, cession, annulation, écriture ouverte depuis la fiche), et le
   parcours 91 complété par la vérification des écritures.
7. Traduction des six écrans (28), en dernier, comme pour les Ventes.
8. Documentation : cet audit mis à jour, tutoriel du propriétaire.

Hors plan : constat 16 (événements absents), section analytique sur la fiche (D3), constat 13 s'il se confirme et
touche des fichiers Achats (ligne à poser d'abord dans `COORDINATION-ACHATS-GL.md`).

## 4. Garde-fous

- Aucun déploiement en production sans accord nommé ; V451, V452 et V453 n'y sont pas encore.
- Le Scope Freeze du grand livre n'est pas prononcé.
- Réutilisation : la concordance étend `gl_subledger_reconciliation_ledgers`, l'étape de clôture reprend le mécanisme
  des Ventes (V452), les écrans reprennent `JournalEntryPreview` et le lien `?entry=`.

## 5. Réalisé (23/12/2026)

Le propriétaire a accepté D1 à D6 le 23/12/2026. Branche `feature/gl/immobilisations`, migrations V454 et V455
(jumelles Supabase `20270109100000` et `20270110100000`). Rien n'est déployé en production.

| Décision / constat | Réalisation |
|---|---|
| D1, constats 1, 2, 22 | `asset_register_accounts(date)` reconstruit le registre à une date par compte général. `gl_subledger_reconciliation` gagne les lignes « Immobilisations (valeur brute) » et « Amortissements cumulés », comparées compte par compte ; écart non expliqué = « à expliquer », avec les causes permanentes nommées (fiche saisie sans facture, reprise). Désactivables (`RECON_FA_GROSS`, `RECON_FA_DEPR`). Affichées aussi dans Immobilisations → Contrôle |
| D4, constat 8 | Réglage « Clôture d'un mois sans dotation » (aucun, information, avertissement, blocage ; avertissement par défaut). Étape « Dotations aux amortissements calculées » du cockpit de clôture ; en mode blocage, la clôture de la période Immobilisations est refusée tant qu'une fiche amortissable n'a pas sa dotation |
| Constat 7 | La contre-passation du dernier calcul exige la période Immobilisations ouverte |
| Constat 12 | `journal_entry_document` reconnaît le reclassement d'une acquisition et les écritures d'une cession annulée |
| D2, constats 3, 4 | Le prix de cession passe toujours par la créance sur cession ; un prix encaissé crée le mouvement de trésorerie sur le compte choisi (créance → banque). `dispose_asset` reçoit le compte de trésorerie en septième paramètre, facultatif |
| D5, constats 5, 6 | `cancel_asset_disposal(cession, motif)` : droit de céder, motif, écriture contre-passée, encaissement repris, dotation du mois de sortie retirée, fiche remise en service, journal `asset_disposal_cancellations`. Refusée pour une cession issue d'une facture client, quand un calcul existe depuis le mois de la cession, et quand l'encaissement est rapproché d'un relevé. Un encaissement déjà annulé en Trésorerie n'est pas repris deux fois |
| Constat 9 | Les trois comptes d'une catégorie sont figés dès qu'une de ses fiches a une écriture ; un compte remplacé (ancien inactif désignant le nouveau) se suit |
| D6, constat 10 | Réglage « comptes réservés au module » (désactivé par défaut) : activé, une écriture manuelle sur un compte 2x ou 28x d'une catégorie est refusée |
| Constats 18, 19 | Onglet « Comptabilisation » limité aux écritures du module, une ligne par écriture ; chaque pièce ouvre son écriture (`/journal/transactions?entry=`) |
| Constats 20, 21 | Onglets « Calculs d'amortissements » (période, fiches, total, état, motif) et « Cessions » (prix, valeur nette, plus ou moins-value, annulation motivée) |
| Constat 23 | Rapports : mouvements de la période par catégorie (ouverture, entrées, sorties, clôture), lien vers les notes 3A et 3C |
| Constat 24 | Aperçu des immobilisations à doter avant de comptabiliser, depuis le tableau de bord et les transactions |
| Constats 25, 26, 30 | Écrans du grand livre, de la trésorerie et de la clôture rafraîchis après une opération ; export des données de base en nombres ; libellé du contrôle `UNBALANCED` corrigé |
| Constat 28 | Les six écrans, leurs composants, leurs messages et le panneau des rôles sont traduits (espace de noms `assets`, 683 clés, français et anglais) ; dates, nombres et montants suivent la langue et le fuseau de la société ; les libellés anglais de l'interface française sont francisés (« Registre », « VNC », « Filtres », « Exporter (CSV) »…) ; les six routes sont déclarées prêtes. Méthode, statut, type et gravité d'alerte sont libellés (pastilles, filtres, export, fiche imprimée) ; le prix de cession est lu selon la langue. Restent tels quels : les libellés de concordance fournis par la base et les codes d'action et de rôle de la piste d'audit du contrôle. |

Non faits : parcours 143 distinct (le parcours 91, rejoué sur site, couvre le scénario), tutoriel du propriétaire.

Reportés : D3 (section analytique sur la fiche, avec le module), constat 13 (avoir fournisseur sur une facture
immobilisée, coordination Achats), constats 14, 15 et 16, constat 27 (alertes).

Tests : `GrandLivreImmobilisationsIT` (nouveau), `ImmobilisationsIT`, `AssetsAcquisitionIT`, `SchemaMigrationIT`,
`CompanySetupIT`, `IsolationSocietesIT` ; `AssetLedgerTabs.test.tsx` (nouveau) ; parcours 91 complété (aperçu,
historique, cession encaissée, annulation, concordance).
