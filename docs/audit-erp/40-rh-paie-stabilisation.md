# 40 — Stabilisation du module RH et paie (2 décembre 2026)

Méthode « achever un module » (comme Ventes, Achats, Grand livre, Trésorerie, Stocks) : documents imprimés,
listes sur téléphone, régressions navigateur. Plan : `docs/superpowers/plans/2026-12-02-rh-paie-stabilisation.md`.
Branche `stabilisation/rh-paie`. **Aucune migration, aucun déploiement.**

## Défauts trouvés et corrigés

| # | Défaut | Correction | Preuve |
|---|---|---|---|
| D1 | Récapitulatif de paie PDF : `●`, `○`, `→`, `⚠` et l'espace fine des milliers (`toLocaleString("fr-FR")`) hors de la police standard ; des comptes non paramétrés annoncés « écriture déséquilibrée » ; montants arrondis à l'unité (paie en EUR) ; montants coupés sur deux lignes (« 31 362 » / « 575 ») ; date de paie ISO. | Tout texte passe par `pdfSafe` ; étapes écrites en clair ; message « Comptes de paie non paramétrés : … » ; `maskAmount` garde deux décimales (XOF inchangé) ; colonnes de montants à 72 pt alignées à droite ; date JJ/MM/AAAA. | `payroll-recap-pdf.test.ts` (4), `rh-paie-impressions.spec.ts` |
| D2 | Bulletin de paie : en-tête réduit au nom, à la période, à la date et à la devise. | Matricule, emploi (libellé du référentiel V102), service photographié sur la ligne, date d'entrée ; « non renseigné » si absent ; dates JJ/MM/AAAA. Lignes de paie : `job_title`, `hire_date` lus par Supabase **et** l'API Java (`HrQuery.payrollLines`). | `PayrollComponentLinesDialog.test.tsx` (5), PDF relu dans `rh-paie-impressions.spec.ts` |
| D3 | Aucun des 21 tableaux RH en cartes sous 768 px. | Composants `Table*` + `mobileColumns` sur les 21 tableaux ; `TableHead` en hauteur naturelle et largeur minimale réservée à `md` (bureau inchangé). | `rh-paie-responsive.spec.ts` |
| D4 | Liste des salariés : statut affiché en code (`suspended`) et date ISO ; export idem pour le statut. | Libellés `Actif / Inactif / Suspendu / Sorti`, date JJ/MM/AAAA. | `Employees.test.tsx`, test « cartes » de la spec |
| D5 | Onglets de la page Transactions (RH, CRM) : liens de 36 px sur téléphone. | `TransactionTabsBar` : 44 px minimum sous 768 px. | `rh-paie-responsive.spec.ts` |
| D6 | Dialogue d'un cycle de paie : la frise des étapes déborde de 76 px à 320 px. | Étapes empilées sous `sm`. | `rh-paie-responsive.spec.ts` |

## Régressions navigateur ajoutées

- `tests/e2e/rh-paie-responsive.spec.ts` : 10 pages RH et tous leurs onglets à 320 / 390 / 768 / 1440 px (débordement,
  tableaux nommés, champs libellés, cibles de 44 px), cartes de la liste des salariés, dialogue d'un cycle à 320 / 390 px.
- `tests/e2e/rh-paie-impressions.spec.ts` : bulletin et récapitulatif téléchargés (`%PDF`) et relus.
- Données partagées aux libellés longs : `tests/e2e/fixtures/rh-paie-data.ts`.

Résultat local : 45 / 45. Les specs simulées exigent les variables factices de la CI
(`VITE_SUPABASE_URL=https://e2e-simule.supabase.co`, `VITE_SUPABASE_PUBLISHABLE_KEY=cle-publiable-factice`) : sans
elles, dans une copie de travail sans `.env`, chaque page reste blanche.

## Restant, hors de ce lot

- Valeurs réglementaires (barèmes CNSS / IUTS, charges de famille, déclarations, cumuls annuels sur le bulletin) :
  décision du propriétaire et d'un expert local (fiche 32 §F). Aucune valeur légale n'a été inventée.
- i18n : 1 page RH sur 10 traduite (phase 1B).

## D7 — Import des salariés refusé sans raison (2 déc. 2026)

Symptôme : « Les données ne respectent pas les règles RH/Paie configurées », sans ligne ni motif.
Cause : la prévisualisation ne contrôlait ni les référentiels RH (contrat, service, poste) ni la devise de paie ; l'import est tout ou rien et l'API sur site masquait le motif QG028 de la base.
Correction : la prévisualisation marque chaque ligne dont la valeur est absente du référentiel actif et bloque l'import sans devise de paie ; `HrController` renvoie la première ligne du message de la base pour un 422.
Tests : `hr-employee-import.test.ts`, `HrEmployeeImportDialog.test.tsx`, `HrApiIT.importRefuseDonneLaRaisonDeLaBase`.

## D8 — Règles de paie : brouillon refusé sans raison (2 déc. 2026)

Symptôme : « Enregistrer le brouillon » des versions datées échoue avec le même message générique ; aucune version n'est enregistrée pour la société.
Cause : le formulaire envoyait des valeurs que les contraintes de `payroll_rule_versions` / `payroll_contributions` refusent (code de cotisation vide ou avec espace, libellé vide, taux hors 0–100, plafond à 0, arrondi à 0, code en double) ; `save_payroll_rule_version` les traduit en QG028 et l'API sur site masquait le motif (corrigé par D7).
Correction : `payrollRuleDraftIssues` (`src/lib/payroll-rule-draft.ts`) reprend ces contrôles ; le formulaire liste chaque point à compléter et garde le bouton désactivé tant qu'il en reste.
Tests : `payroll-rule-draft.test.ts`, `PayrollRuleVersionsPanel.test.tsx`.

## D9 — Page Salariés blanche après une recherche (3 déc. 2026)

Symptôme : après un import (ou toute recherche qui ne correspond ni au matricule ni au nom), la page Salariés devient blanche (`ReferenceError: Cannot access 'labelOf' before initialization`).
Cause : depuis le 18 nov. (`33696c71`), le filtre de recherche appelle `labelOf` (libellé du service) avant sa déclaration.
Correction : référentiels et `labelOf` déclarés avant le filtre.
Tests : `Employees.test.tsx` (recherche « dial »), parcours sur site `108-import-et-regles-paie` (import d'une ligne valide et d'une ligne au contrat inconnu, brouillon de règles bloqué puis enregistré) : vert, aucun incident.

## D10 — Import bloqué à tort avec une version de règles validée (3 déc. 2026)

Symptôme : la société n'a que des versions datées de règles de paie (pas d'ancien paramétrage) ; l'aperçu d'import affichait « Devise de paie non configurée » alors que la base accepte.
Cause : le contrôle D7 lisait seulement `hr_payroll_settings.currency_code` ; la base (`payroll_tenant_currency`) prend d'abord la dernière version validée.
Correction : `payrollCurrencyOf` reprend la règle de la base.
Tests : `hr-employee-import.test.ts`, `HrEmployeeImportDialog.test.tsx`.

## D11 — Références manquantes créées depuis l'import (3 déc. 2026)

Constat : un fichier de 15 salariés citait 7 services et 14 postes absents des référentiels ; les saisir un à un contredisait la règle de simplicité.
Ajout : la fenêtre d'import liste les contrats / services / postes absents (une fois chacun, références inactives non réactivées) et propose « Créer les N références manquantes » aux détenteurs de `hr.manage_movement_settings` ; sans ce droit, elle nomme le droit. Création par `save_hr_movement_reference` (un appel contrôlé par valeur, code dérivé du libellé, jamais un code existant : la base fait un upsert sur le code), arrêt au premier refus avec le nombre déjà créé. Aucune migration.
Tests : `hr-employee-import.test.ts`, `HrEmployeeImportDialog.test.tsx`, parcours sur site 108 (service et poste nouveaux créés puis salarié importé).

## Revue complète du 3 déc. 2026 (consigne `docs/impove/QERP_Audit_RH_Paie_Prompt.md`, référence Sage Paie & RH i7)

| # | Défaut | Correction | Preuve |
|---|---|---|---|
| D12 | Liste des salariés : la recherche du nom complet (« Awa Diallo », « Diallo Awa ») ne trouvait rien ; seuls le prénom ou le nom seuls marchaient. | Recherche sur « Prénom Nom » et « Nom Prénom », espaces normalisés. | `Employees.test.tsx`, parcours 95 / 110 |
| D13 | Dates affichées en AAAA-MM-JJ dans quinze endroits (demandes d'absence, libre-service, cycles, date de paie, bulletin, lots de virement, versions de règles, rubriques, mouvements, tableau de bord). | `dateFr` (JJ/MM/AAAA) à l'affichage ; champs de saisie inchangés. | Vitest RH, `PayrollRuleVersionsPanel.test.tsx`, parcours 108 |

Parcours sur site ajoutés ou étendus (tous verts deux fois de suite, aucun incident) :
- `109-rh-tour-des-ecrans` : les 10 pages et 13 onglets RH sans erreur ; fenêtres (fiche salarié création / modification,
  import, mouvements, rubriques, nouveau cycle, cycle, bulletin) entièrement visibles, sans défilement horizontal, dernier
  bouton atteignable, à 390 × 844, 768 × 1024 et 1366 × 768.
- `110-rh-conges-et-virements` : type de congé à solde, solde ajusté, demande de deux jours ouvrés, approbation par le
  second membre, solde diminué.
- `95-rh-paie` étendu au paiement (V154) : format de fichier bancaire, lot préparé, approuvé par le second membre,
  fichier téléchargé, retour bancaire, lot clôturé.

## V173 — Mode de règlement par salarié (3 déc. 2026)

Constat : le lot de virement couvrait tout le cycle ; un seul salarié sans RIB le bloquait, et les salariés payés en
espèces, par chèque ou par mobile money ne pouvaient pas être soldés. Sage Paie & RH gère un mode de règlement par
salarié et ne met au fichier bancaire que les virements.

Correction (V173, jumeaux Flyway / Supabase) :
- `employees.payment_method` : virement (défaut, aucun changement pour l'existant), chèque, espèces, mobile money ;
  saisi sur la fiche (« Mode de règlement »), même droit que les coordonnées bancaires (`hr.manage_bank_details`).
- Le lot prend le mode du compte de trésorerie choisi : banque + format = virements, banque sans format = chèques,
  caisse = espèces, mobile money = mobile money (téléphone exigé). Seuls les salariés de ce mode entrent dans le lot ;
  le RIB n'est exigé que pour les virements. Numéros VIR- / CHQ- / ESP- / MOB-.
- Seul un lot de virement produit un fichier. Les autres se soldent par « Enregistrer les règlements » dès
  l'approbation par une autre personne : même écriture 422 / compte de trésorerie, même ligne de trésorerie.
- `list_hr_employees` renvoie le mode ; `list_payroll_payment_batches` liste les lots sans format.

Preuves : `PaieReglesVersionneesIT.modeDeReglementParSalarie`, `payroll-payment.test.ts`, `HrPayments.test.tsx`
(lot chèque, lot espèces soldé sans fichier), `Employees.test.tsx`. Migration annoncée à la session Trésorerie : non
joignable le 3 déc. (aucune session active) ; à signaler au propriétaire.

`SchemaMigrationIT` épinglait encore V166 comme dernière migration : corrigé avec V174 (le test n'avait pas été relancé
après V173).

## V174 — Pièces jointes du dossier salarié et des mouvements RH (3 déc. 2026)

Constat : `attachment_doc_info` ne connaissait ni le salarié ni le mouvement RH ; contrat, pièce d'identité, diplôme ou
justificatif d'avenant ne pouvaient être joints (Sage Paie & RH : documents du dossier du personnel).

Correction (V174, jumeaux Flyway / Supabase) :
- Types `employee` et `employee_movement` ; un mouvement décidé (approuvé ou rejeté) est une pièce validée : ses pièces
  jointes sont archivées (retrait seulement avec `documents.delete` et motif).
- Données personnelles : dépôt et retrait exigent en plus `hr.manage_employees` (salarié) ou
  `hr.create_employee_movement` (mouvement) ; lecture par une politique **restrictive** sur `document_attachments`
  (`hr.view_sensitive`, `hr.manage_employees` ou `hr.approve_employee_movement`), que suivent la lecture du compartiment
  `documents` (nuage) et le téléchargement par l'API (sur site), tous deux lus sous RLS.
- Écrans : section « Dossier du salarié » dans la fiche (salarié existant) ; bouton « Pièces jointes » sur chaque
  mouvement. L'historique des mouvements est désormais lisible : libellés du référentiel, statut en français, changements
  « avant → après » (il affichait le JSON brut et les codes).

Preuves : `PiecesJointesIT` (refus sans droit RH, lecture masquée, archivage après décision), `SchemaMigrationIT`,
`attachments.test.ts`, `EmployeeMovementDialog.test.tsx`, `Employees.test.tsx`, parcours sur site 95 (contrat joint
puis relu) et 109. Migration à annoncer à la session Trésorerie (non joignable le 3 déc.).

## V175 — Ventilation analytique de la paie par salarié (3 déc. 2026)

Constat : `post_payroll_run` groupait les lignes par compte seulement ; aucune charge de paie ne portait de section
analytique, donc les budgets et projets par section ignoraient la masse salariale. Référence Sage Paie & RH i7 :
ventilation analytique du salarié reprise dans l'écriture de paie.

Correction (V175, jumeaux Flyway / Supabase `20261203130000`) :
- table `employee_analytics` (une section par axe et par salarié, lecture société seule, écriture directe refusée) ;
- `get_employee_analytics` (`hr.view_employees` ou `hr.manage_employees`) et `set_employee_analytics`
  (`hr.manage_employees` ; salarié de la société, section et axe actifs, une section par axe ; QG028), derrière la garde
  du module RH ; routes sur site `GET` / `PUT /api/v1/hr/employees/{id}/analytics` ;
- moteur v149 de `post_payroll_run` : rémunérations et charges patronales éclatées par compte et jeu de sections du
  salarié, imputées par `impute_line_analytics` (comptes de charges seulement, règles d'axe respectées) ; personnel,
  organismes et État restent une ligne par compte. Les sections lues sont celles du salarié **au moment de la
  comptabilisation** ; une section inutilisable à la date de paie est refusée (QG002). Les anciens moteurs sont inchangés ;
- écran : bloc « Ventilation analytique » dans la fiche salarié (`EmployeeAnalytics`), enregistré à chaque choix, absent
  sans axe actif.

Preuves : `PaieReglesVersionneesIT.ventilationAnalytique` (661 / 664 par section, second axe, bilan sans section,
écriture équilibrée), `HrApiIT.ventilationAnalytiqueSalarie` (refus de deux sections d'un axe, isolation), `SchemaMigrationIT`,
`OpenApiContractIT`, `EmployeeAnalytics.test.tsx`, `employee-analytics.test.ts`, parcours sur site 95 et 109 (7/7). Relecture
de l'écriture sur `qerp` : 661 300 000 et 664 48 000 sur PROD pour le salarié ventilé, le reste sans section.

**V177** (même jour) : la CI de la PR #19 a refusé V175 — `CompanySetupIT` exige sur toute table métier sous RLS les
quatre politiques restrictives `company_module_*` (V163). `employee_analytics` les reçoit (module RH actif). V175 étant
déjà appliquée sur `qerp`, la correction est une migration à part (V176 est prise par la Trésorerie). Appliquée sur
`qerp` par `psql -1` avec sa ligne `flyway_schema_history` (somme de contrôle Flyway vérifiée sur V175).

## Aperçu d'export de paie : « déséquilibrée » à tort (3 déc. 2026)

Constat (mesure responsive des dialogues restants) : l'aperçu d'export affichait « Écriture SYSCOHADA déséquilibrée »
avec D = C, quand des rôles comptables de paie n'avaient pas de compte (`buildJournalPreview` rend alors
`balanced: false`). Le dialogue du cycle distinguait déjà les deux cas ; l'aperçu reçoit maintenant `missingRoles` et
affiche « Paramétrage comptable incomplet » avec les rôles manquants. Preuves : `PayrollExportPreviewDialog.test.tsx`.

Dialogues mesurés à 320 et 390 px (`rh-paie-responsive.spec.ts`, 14/14) : cycle de paie, fiche salarié, mouvements RH,
rubriques du salarié, mouvement groupé, nouveau cycle, aperçu d'export. Aucun débordement, contrôles ≥ 44 px, saisie
≥ 16 px.

## V178 — Simulation et journal de l'import des salariés (3 déc. 2026)

Constat : l'aperçu du navigateur contrôlait doublons, référentiels et devise, mais les règles de la base
(`save_hr_employee`) ne s'exerçaient qu'à l'import réel, tout ou rien, sans trace (référence Sage Paie & RH i7 : import
paramétré avec contrôle préalable et compte rendu).
Ajout : `simulate_hr_employee_import(rows, file_name)` passe chaque ligne par la même fonction que l'import, chacune
dans sa sous-transaction (une ligne refusée n'arrête pas le contrôle des suivantes ; une ligne acceptée reste visible
des suivantes, d'où la détection des doublons du fichier), puis annule tout : aucun salarié créé, aucun numéro consommé.
Le compte rendu donne par ligne `ok` + matricule ou `error` + SQLSTATE + message. Journal `hr_import_runs` (simulation
ou import, fichier, lignes, acceptées, refusées, compte rendu, auteur) : lecture seule, société de l'appelant et droit
RH de consultation ou de gestion des salariés, frontière de module RH ; écrit seulement par les fonctions. L'import
réel reste tout ou rien et s'y journalise quand il aboutit (un import refusé est annulé avec sa ligne : la simulation
en donne le motif). API `POST /api/v1/hr/employees/import/simulation`, `GET /api/v1/hr/employees/import/runs`.
Écran : « Simuler l'import » dans la fenêtre d'import, verdict de la base par ligne, import bloqué tant que la
dernière simulation du même jeu de lignes a un refus (toute modification du jeu l'invalide), « Journal des imports ».
Tests : `HrApiIT.simulationImportCompteRenduParLigneSansCreation` (ligne acceptée, contrat inconnu, doublon du fichier,
aucun salarié créé, journal par société), `hr-employee-import.test.ts`, `HrEmployeeImportDialog.test.tsx`, parcours sur
site 108 (simulation puis import, journal). Appliquée sur `qerp` par Flyway au démarrage de l'API (8093).

## V179 — Historique avant / après des rubriques de paie (3 déc. 2026)

Constat : une rubrique (taux, assiettes, compte, dates) était réécrite en place ; qui l'avait changée et quelle
valeur elle avait avant ne se lisait nulle part (référence Sage Paie & RH i7 : historique des modifications).
Ajout : `hr_payroll_component_history` (création ou modification, champs changés avec `before` / `after`, auteur,
date), écrit par le déclencheur AFTER `trg_log_hr_payroll_component_change` quel que soit le chemin d'écriture ; une
mise à jour sans changement réel n'écrit rien. Lecture seule : société de l'appelant et droit `hr.view_payroll` ou
`hr.manage_payroll_components`, frontière de module RH. Les rubriques existantes reçoivent une ligne « création »
datée de leur création (auteur vide = « Reprise de l'existant ») pour que la première modification ait un « avant ».
API `GET /api/v1/hr/payroll/components/{id}/history`. Écran : bouton « Historique » sur chaque rubrique (Paramètres RH
→ Rubriques), fenêtre « Historique de la rubrique … » champ par champ, valeurs en français.
Tests : `HrApiIT.historiqueRubriqueAvantApres` (création, modification du montant 15 000 → 20 000, auteur, champ
inchangé absent, autre société : rien), `payroll-component-history.test.ts`, `PayrollComponentHistoryDialog.test.tsx`,
parcours sur site 108 (création, modification, historique). Appliquée sur `qerp` par Flyway (API 8093).

## V181 — Cumuls annuels sur le bulletin (3 déc. 2026)

Constat : le bulletin ne donnait que la période (référence Sage Paie & RH i7 : cumuls de l'année imprimés sur chaque
bulletin). Ajout : `payroll_employee_year_to_date(run, employee)` (droit `hr.view_payroll`, société de l'appelant,
frontière de module RH) additionne brut, retenues, impôt, net et charges employeur du salarié sur les cycles de la
même **année civile** (période `AAAA-MM`), jusqu'à la période du bulletin incluse, approuvés ou comptabilisés
(régularisations comprises) ; le cycle du bulletin compte toujours, même en brouillon ; un cycle contre-passé ou un
autre brouillon ne compte pas. Hypothèse retenue : année civile (année fiscale de l'impôt sur salaire au Burkina
Faso) ; à paramétrer si une société demande l'exercice. API `GET /api/v1/hr/payroll/runs/{id}/employees/{employeeId}/year-to-date`.
Écran : bloc « Cumuls AAAA (janvier à …) » dans la fenêtre du bulletin, ligne de cumuls dans le pied du PDF / Excel,
lignes `CUMUL_*` dans le CSV ; documents bloqués si les cumuls sont illisibles.
Tests : `HrApiIT.cumulsAnnuelsDuBulletin` (année précédente, cycle contre-passé, autre brouillon et cycle postérieur
exclus ; autre société refusée), `PayrollComponentLinesDialog.test.tsx`, `payroll-bulletin-lines.test.ts`, parcours
sur site 95. Appliquée sur `qerp` par Flyway (API 8093). V180 est réservée au lot Stocks (autre session).

Reste de la consigne (vérifié dans le schéma le 3 déc.) :
- P2 : jeu de comptes par salarié (aucun type
  « salarié » dans `posting_account_sets` : les comptes viennent des rubriques et des rôles de la société).
- P3 : déclarations CNSS / IUTS, autre pays que BF.

## V182 — Mois de départ des cumuls paramétrable (3 déc. 2026)

Références : Odoo (« YTD Reset Date », 1er janvier par défaut), SAP (cumuls par année fiscale du pays).
`hr_payroll_settings.ytd_start_month` (1 à 12, défaut 1) ; `set_payroll_ytd_start_month(mois)` (droit
`hr.payroll_settings`) ; la modification n'annule pas la confirmation des règles. Les cumuls du bulletin
partent de ce mois (« Cumuls (octobre 2040 à mars 2041) » à cheval sur deux années). API
`PUT /hr/payroll/settings/ytd-start-month`. Écran : Paramètres RH → règles de paie → « Mois de départ des
cumuls annuels du bulletin ». Tests : `HrApiIT.cumulsAnnuelsDuBulletin`.

## V183 — Salarié porté sur le net à payer (3 déc. 2026)

Références : SAP (compte tiers par numéro de personnel), Sage Paie (421/422 détaillé par salarié), Odoo
(salarié en tiers sur la ligne du net). `journal_lines.employee_id` ; la comptabilisation du cycle crédite
le 422 par salarié, le paiement le débite par salarié payé (banque en une ligne), la contre-passation recopie
le salarié. `payroll_employee_payable_balances(date)` (droit `hr.view_payroll`) donne le reste dû ; les
écritures antérieures apparaissent en « non ventilées ». API `GET /hr/payroll/payable-balances?asOf=`.
Écran : Paiement des salaires → « Soldes dus par salarié ». Tests : `PaieReglesVersionneesIT` (paiement,
ventilation analytique), `HrApiIT.soldesDusParSalarie`, parcours 95.

Reste ouvert : jeux de comptes par groupe de salariés (comme V105 pour les clients). Aucun besoin exprimé
encore ; le compte collectif 422 avec le salarié sur la ligne couvre le lettrage par salarié.

## V184 — Déclarations sociales et fiscales (3 déc. 2026)

`payroll_declaration(AAAA-MM)` (droit `hr.view_payroll`) : cycles approuvés ou comptabilisés de la période,
cotisations par organisme et par code (assiettes, parts salariale et patronale), liste nominative, impôt
retenu par salarié. Rien n'est fourni par l'application : organismes, codes et taux viennent des règles
confirmées par la société ; un nouveau pays se paramètre. Le format de dépôt propre à chaque organisme
(CNSS, impôts) n'est pas produit : l'export Excel / CSV / PDF sert de base. API
`GET /hr/payroll/declarations/{period}`. Écran : Rapports RH → « Déclarations sociales et fiscales ».
Tests : `PaieReglesVersionneesIT.paiementDesSalaires`, `HrApiIT`, parcours 95.

## V185 — corrections de la revue de la PR #19 (3 déc. 2026)

- Soldes du net à payer : les écritures `pending` (passage au grand livre différé, V162) et `consolidated` comptent ; seuls les comptes du rôle `PAYROLL_NET_PAYABLE` (défaut société et jeux de comptes) sont lus.
- `protect_posted_lines` compare aussi `employee_id` : le salarié d'une ligne figée ne change plus, propriétaire compris.
- `payroll_declaration` refuse (22023) une période dont les cycles sont dans plusieurs devises de paie.
- Bulletin : l'emploi imprimé est celui en vigueur à la fin de la période (`payroll_run_job_titles`, mouvements RH approuvés), API et nuage.
- `save_hr_employee` refuse (42501) un changement de mode de règlement sans `hr.manage_bank_details` au lieu de l'ignorer.
- Écran : l'import des salariés charge aussi les références inactives pour ne jamais réutiliser leur code ; la période par défaut des déclarations est calculée en heure locale.
- Laissés : le nom de fichier de l'import réel (V178) n'est pas enregistré ; le commentaire de V182 sur `ytd_start_month` reste (migration déjà déployée), la colonne reste modifiable par le détenteur de `hr.payroll_settings`.
