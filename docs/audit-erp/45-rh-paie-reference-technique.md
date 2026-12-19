# RH / Paie : référence technique

État au 19 décembre 2026, après les PR #50, #51, #54, #55, #56 et #57. Ce document décrit le module tel qu'il est dans `main`. L'histoire des lots reste dans `docs/roadmap-paie-rh.md` et les comptes rendus de recette dans `42-rh-paie-mvp.md` et `44-rh-mvp-reception-technique.md`.

Documentation fonctionnelle : [guide utilisateur](../guides/guide-utilisateur-rh-paie.md) ([English](../guides/user-guide-hr-payroll.en.md)). Périmètre gelé et décisions : `docs/impove/MVP_PAI_ET_RH/HRP_SCOPE_FREEZE_REGISTER.md`.

## 1. Écrans et standard de présentation

Le menu suit le standard des modules (`standard()` de `src/lib/navigation.ts`, contrôlé par `navigation.test.ts`). Les pièces de la paie sont des onglets de Transactions, déclarés dans `TRANSACTION_TABS["/hr"]` et rendus par `TransactionTabsBar`.

| Menu | Route | Page | Contenu principal |
|---|---|---|---|
| Tableau de bord | `/hr` | `HrDashboard.tsx` | Effectif, masse salariale, cycles à traiter |
| Transactions → Saisie de paie | `/hr/transactions` | `HrTransactions.tsx` | Création et suivi des cycles |
| Transactions → Cycles de paie | `/hr/payroll` | `PayrollRuns.tsx` | Liste des cycles, `PayrollRunDialog` (lignes, aperçu d'écriture, précontrôle) |
| Transactions → Temps et absences | `/hr/time` | `HrTime.tsx` | Demandes, soldes, types de temps, jours fériés, comptes libre-service |
| Transactions → Paiement des salaires | `/hr/payments` | `HrPayments.tsx` | Lots de paiement, fichier bancaire, avances |
| Données de base | `/hr/employees` | `Employees.tsx` | Salariés, import, mouvements, contrats, `EmployeeDetailsDialog` |
| Rapports | `/hr/reporting` | `HrReporting.tsx` | Registre, cumuls, paie par département, exports |
| Contrôle | `/hr/control` | `HrControl.tsx` | Équilibre des écritures, cycles à vérifier |
| Mon espace RH (extra) | `/hr/me` | `HrSelfService.tsx` | Libre-service du salarié |
| Paramètres | `/hr/settings` | `HrSettings.tsx` | Onglets `payroll`, `components`, `salary-advances`, `exit`, `posting`, `contracts`, `numbering`, `movements`, `rights` |

Chaque page compose `PageShell` → `Breadcrumb` → `GuidanceBanner` → `PageHeader` → cartes. Toutes les routes `/hr*` figurent dans `src/i18n/ready-routes.ts` : elles sont servies dans les deux langues.

### Listes

Les listes passent par `useTableFeatures` (pages de 15 lignes). `src/components/HrListControls.tsx` fournit `useHrList(data, keys)` (recherche à plusieurs mots, retour à la page 1 à chaque recherche), `HrListSearch` et `HrListPager`, utilisés par `HrTime.tsx`. `Employees.tsx` cherche le matricule, le nom dans les deux ordres et le libellé du service. Ne pas agrandir la taille de page à « toutes les lignes » (voir CLAUDE.md, « Data access »).

### Référentiels

`HrMovementSettingsCard.tsx` présente toutes les valeurs de `hr_movement_references` dans un seul tableau (`aria-label` « Valeurs des référentiels RH »), filtré par `#hr-reference-shown`. En modification, le référentiel et le code sont verrouillés : la base refuse leur changement, l'écran le dit (`code_verrouille`).

### Responsive et clavier

Parcours 111 : largeurs 320, 360, 390, 640, 768, 1 024, 1 280 et 1 440 px (640 et 320 px = 1 280 px à 200 % et 400 % de zoom). Le test « navigation au clavier sur chaque écran » fait 60 tabulations par écran et échoue sur un focus bloqué, invisible ou sans indicateur.

## 2. Traduction

- Espace de noms `hr` (`src/i18n/locales/{fr,en}/hr.json`), chargé à la demande (`NAMESPACES` de `src/i18n/index.ts`). Le logo de société utilise `setup.json` (clé `logo`).
- Règle : aucun texte en dur dans un composant RH. Une nouvelle clé s'ajoute **dans les deux fichiers**, au même chemin.
- Contrôle : `npm run i18n:check` (même ensemble de clés en FR et EN, mêmes variables `{{x}}`) et `src/i18n/__tests__/catalogs.test.ts`.
- Exception connue : les mentions imprimées par le moteur PDF commun (`document-pdf.ts`, `document-pdf-render.ts`), par exemple « à renseigner », restent en français.
- Normes : `docs/i18n/QERP_I18N_TRANSLATION_STANDARDS.md`.

## 3. Droits

Le catalogue `hr.*` (27 droits) et les rôles système `hr_clerk`, `hr_approver`, `payroll_officer`, `hr_auditor`, `hr_admin` sont décrits au §2 du guide utilisateur. Les boutons lisent les droits du catalogue par `useMyAccess()` et `moduleCan(access, "hr")` (`src/hooks/use-hr-data.ts`) ; `src/lib/hr-roles.ts` garde la correspondance rôles → actions et les incompatibilités. La base revérifie chaque droit. V329 a aligné la base sur l'écran : `hr.create_payroll_run` pour `hr_clerk`, `hr.payroll_payment` pour `payroll_officer`.

Séparation des tâches appliquée par la base : le créateur d'un cycle et celui qui a généré ses lignes ne l'approuvent pas (V89, V103) ; l'auteur d'une règle, d'un mouvement, d'une variable ou d'un congé ne l'approuve pas. Les écritures directes sur `payroll_runs`, `payroll_lines` et la confirmation des règles sont fermées aux rôles applicatifs (V104).

## 4. Données et migrations

Chaque migration Flyway a sa jumelle Supabase (`npm run db:check-twins`).

| Domaine | Tables principales | Migrations |
|---|---|---|
| Règles par pays, barèmes, provenance | `hr_payroll_settings`, versions de règles | V80, V97, V149, V216 |
| Salariés, mouvements datés, référentiels | `employees`, `employee_movements`, `employee_movement_audit`, `hr_movement_references` | V82, V83, V95, V102, V212, V217, V218 |
| Rubriques, affectations, modèles | `hr_payroll_components`, `hr_employee_payroll_components` | V84, V85, V150, V179, V215 |
| Cycles, variables, lignes détaillées | `payroll_runs`, `payroll_lines`, `payroll_run_variables`, `payroll_component_lines`, `payroll_run_audit` | V86, V89, V103, V104, V148, V151, V211, V213 |
| Comptabilisation et analytique | rôles `PAYROLL_*` | V63, V98, V175, V177, V214 |
| Temps, congés, jours fériés, libre-service | `hr_time_types`, `hr_time_requests`, `hr_leave_ledger` | V152, V153 |
| Paiement des salaires, mode de règlement | `payroll_bank_file_profiles`, `payroll_payment_batches`, `payroll_payment_lines` | V154, V173, V183 |
| Avances sur salaire | `payroll_salary_advance_settings`, `payroll_salary_advances`, `payroll_salary_advance_recoveries` | V219, V221, V222, V262 |
| Contrats et échéances | `hr_contract_settings`, `hr_employee_contracts` | V220 |
| Sortie, solde de tout compte | `hr_exit_settings`, `hr_exit_settlements` | V326 |
| Cumuls, déclarations, confidentialité | — | V181, V182, V184, V210 |
| Droits cycle et paiement | — | V329 |
| Logo de la société | `tenants.logo` | V331 |
| Ancienneté minimale et décompte des années de l'indemnité de départ | `hr_exit_settings.severance_min_years`, `severance_year_counting` (`prorata` par défaut, `completed_months`, `completed_years`) | V335 |

Supabase `ymomubgdhufwtbsqqnas` : V326, V329 et V331 appliquées (registre `qerp_deploy.applied_migrations`). V335 (PMV-01) appliquée le 19/12/2026 avec l'accord du propriétaire.

## 5. Code front

- Hooks : `use-hr-data.ts`, `use-hr-time.ts`, `use-hr-payments.ts`, `use-hr-contracts.ts`, `use-hr-exit.ts`, `use-payroll-preparation.ts`, `use-payroll-rules.ts`, `use-payroll-templates.ts`, `use-payroll-posting.ts`. En mode sur site (`isApiEnabled()`), ils appellent l'API Java.
- Logique pure, testée en Vitest : `payroll-engine.ts`, `payroll-preparation.ts`, `payroll-bulletin-lines.ts`, `payroll-payment.ts`, `payroll-summary.ts`, `hr-exit.ts`, `hr-employee-import.ts`, `hr-periods.ts`, `hr-roles.ts`.
- Bulletin : `PayrollComponentLinesDialog.tsx` construit la pièce et l'imprime par `exportDocument` (`DocumentDetail.tsx`, moteur commun) : logo et identité (`companyIdentityForPrint` de `src/lib/company-identity.ts`, `company-logo.ts`), période, date de paiement, devise, mode de règlement (`paymentMethodLabel`), référence `BUL-<période>-<matricule>-<8 premiers caractères du cycle>`, pages « X / Y ».
- Logo : `CompanyLogoField.tsx` dans `CompanyIdentityPanel` (`/settings?tab=company`) et dans `CompanySetupWizard`. PNG ou JPEG, 290 Ko au plus. Il n'est envoyé que s'il a changé : une clé absente garde le logo enregistré.
- Rapports : le registre ne compte que les cycles comptabilisés ; vide, `HrReporting.tsx` affiche le nombre de cycles non comptabilisés de la période (`cycles_non_comptabilises_*`).

## 6. API sur site

`services/api/src/main/java/com/quoreich/qerp/hr/` : `HrController` (routes `/api/v1/hr/*`, dont `payroll/runs/{id}/posting-preview`), `HrQuery`, `HrRefusal`, `HrLeaveAccrualJob` (acquisition automatique des congés). Le contrat OpenAPI est `services/api/openapi/qerp-api.json`.

## 7. Tests

| Niveau | Fichiers |
|---|---|
| Intégration Java (base réelle, RLS) | `HrApiIT`, `HrContractsIT`, `HrDateSerializationIT`, `PaieMvpIntegrityIT`, `PaiePostingPreviewIT`, `PaieProrataPresenceIT`, `PaieReglesVersionneesIT`, `PayrollConfidentialityIT`, `PayrollEmployeeMovementImportIT`, `PayrollEmployeeUpdateIT`, `PayrollExitPayoutIT`, `PayrollExitSettlementIT`, `PayrollPreparationIT`, `PayrollSalaryAdvanceIT`, `PayrollTemplatesIT`, `RhReferentielsIT`, `CompanySetupIT` (logo) |
| Vitest | `src/pages/__tests__/Employees.test.tsx`, `HrTime.test.tsx`, `src/components/__tests__/HrMovementSettingsCard.test.tsx`, `PayrollComponentLinesDialog.test.tsx`, `CompanySetupWizard.test.tsx`, `DocumentDetail.test.tsx`, `src/lib/__tests__/company-logo.test.ts`, `document-pdf-layout.test.ts` |
| Parcours nuage et sur site | `95-rh-paie`, `96-impressions-actions-groupees`, `108-import-et-regles-paie`, `109-rh-tour-des-ecrans`, `110-rh-conges-et-virements`, `111-rh-responsive`, `129-rh-mon-espace`, `130-rh-recette-15-salaries` (PR #57 : fiche salarié enregistrable après un mouvement de salaire, `src/lib/hr-employee-payload.ts`) |

Dernière exécution (18 décembre 2026) : parcours RH verts dans le nuage et sur une pile sur site jetable (V331). Détail et écarts hors périmètre : §9 du registre du gel.

## 8. Reste à faire

- MVP-17 réglementaire : barèmes Burkina Faso sourcés, bulletins témoins, deux cycles réceptionnés (propriétaire).
- HRP-UI-04 : rapport refait le 19/12/2026 (registre par période, tendances, parcours 131) ; à confirmer pendant la recette métier.
- Recette métier de chaque action MVP (colonne « Réception restante » du registre).
- MVP réceptionné avec réserves le 19/12/2026 : [HRP-ACCEPT-001](../impove/MVP_PAI_ET_RH/HRP_ACCEPTANCE_RECORD.md). Réserves suivies dans [HRP_POST_MVP_BACKLOG.md](../impove/MVP_PAI_ET_RH/HRP_POST_MVP_BACKLOG.md).
- CI GitHub : de nouveau active ; la PR #58 a passé ses quatre contrôles le 19/12/2026.

### Paramètres de sortie : ce que fait le calcul (V326)

- **Aucune constante légale** : diviseur `hr_exit_settings.leave_daily_divisor` (0 à 31, vide par défaut), assiette `severance_base_months` (1 à 36), tranches `severance_bands` (taux par année en % de l'assiette), motifs `severance_reason_codes`. Le prorata des entrées et sorties est `hr_payroll_settings.proration_method` (`calendar_days` ou `thirty_days`, V148).
- Assiette = moyenne du **brut** des paies comptabilisées sur les N mois précédant le mois de sortie, sinon salaire de base (alerte `severance_base_fallback`).
- Ancienneté réelle = (date de sortie − date d'entrée + 1) ÷ 365,25 ; les années retenues suivent `severance_year_counting` (prorata exact par défaut, mois complets ou années complètes, V335). Sous `severance_min_years`, aucune indemnité (anomalie `severance_below_min_seniority`) ; chaque tranche reçoit la part d'ancienneté comprise entre ses bornes. La constante 365,25 convertit des jours en années ; ce n'est pas un taux légal.
- Écarts E-01 (seuil d'ancienneté minimale) et E-02 (décompte des fractions d'année) avec la CCI de 1974 (art. 35) : corrigés par V335 (PMV-01), deux paramètres société. E-03 (contenu de l'assiette) reste à confirmer.
