# 56 — Grand livre : mise en route (WP06) et mesure de la saisie (WP31)

Décisions du propriétaire du 22/12/2026 : WP06 « Oui, relier », WP31 « Oui, mesurer ». Référence : D-GL-SF-001 §6
(Automation First : « Assistant initial : référentiel, plan, journaux, jeux de comptes, exercice… » ; « Mesurer
avant/après… Valider les dénominateurs et les cibles après baseline »).

## WP06 — mise en route

| Constat | Choix |
|---|---|
| L'assistant de création (`CompanySetupWizard`, V161) ne lit aucun module avant l'activation de la société, et il est partagé par tous les modules. | Il reste inchangé. La mise en route du grand livre est un onglet de *Paramètres GL*. |
| Référentiel, rôles, exercice et journaux se lisent déjà (`useAccountingSetup`, `useFiscalCalendar`, `useCompanyJournals`). | Aucune table ni route nouvelle : `src/lib/gl-setup-checklist.ts` lit ces données. |
| Aucun contrôle vérifiable ne doit se cocher à la main (§6). | Chaque point passe au vert seul. Le passage au grand livre et la reprise des soldes sont des choix, marqués « À vérifier ». |

Les journaux de référence (VT, AC, BQ, PA, OD) sont toujours actifs : le point « Journaux » est donc vert dès que la
société existe. Il signale seulement le cas d'un paramétrage vidé.

## WP31 — mesure de base

`gl_automation_baseline(from, to)` (V450, jumeau `20270105100000`) compte les écritures comptabilisées (posted,
reversed) par mois, journal et origine :

| Origine | Règle |
|---|---|
| Abonnement | `gl_recurring_runs.entry_id` ou `reversal_entry_id` |
| Importée | `gl_entry_import_rows.entry_id` |
| Manuelle | `source = 'manual'` hors abonnement et import |
| Contre-passation | `source = 'reversal'` |
| Reprise | `source = 'opening_balance'` |
| Générée | toute autre origine de module |

Exclus : brouillons, écritures en attente, pièces annulées ou fondues dans une écriture regroupée (V183), clôture de
résultat (`year_end_result`). SECURITY DEFINER pour classer les imports sans le droit d'import ; la société est celle de
l'appelant, sans paramètre de société ; garde `require_company_module('GL')`.

Baseline nuage (lecture seule, 22/12/2026, toutes sociétés) : 1 626 écritures, dont 3 `manual`. La part manuelle mesurée
sera donc proche de 0 %. Les autres cibles candidates (résolution des comptes 98 %, préremplissage 90 %) ne sont pas
mesurées par cette fonction.

## Preuves

- `GrandLivreMesureSaisieIT` 2/2, `LedgerApiIT` 11/11, `SchemaMigrationIT` 7/7, `CompanySetupIT` 18/18,
  `IsolationSocietesIT` 4/4, `OpenApiContractIT` 4/4.
- `gl-setup-checklist.test.ts`, `gl-automation.test.ts` ; `tests/e2e/grand-livre-mise-en-route.spec.ts` 4/4 (français,
  anglais à 1440 et 390 px, sans débordement).
- Non déployé au nuage : V450 demande l'accord du propriétaire.
