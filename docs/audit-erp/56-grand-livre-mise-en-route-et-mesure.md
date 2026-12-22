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
| Une société neuve doit trouver la liste sans la chercher. | Bandeau sur `/journal` tant qu'un point reste à faire, avec le lien « Voir la mise en route ». |
| Le mode de passage se lit par module (`gl_transfer_configuration`). | La liste nomme les modules « sur demande » et « regroupé », lus par la même route que le panneau de transfert (droit `accounting.transfer` ; sans lui, seul le lien est montré). Le bandeau ne lit pas ces dix réglages. |
| V33 : une société **sans aucun exercice** n'est pas contrôlée par exercice ; une société qui en a refuse une date non couverte. | Deux messages distincts : « écritures acceptées sans contrôle d'exercice » et « écritures de ce jour refusées ». |

Sonde ROXGOLD (lecture seule, 22/12/2026) : aucun rôle sans compte. Les rôles sont comptés pour tous les modules, actifs
ou non : un rôle sans compte d'un module inutilisé laisse le point « à faire » ; c'est vrai (ses pièces seraient
refusées), mais le propriétaire peut préférer un filtre par module actif.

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
| Contre-passation | `source = 'reversal'` : contre-passation demandée au grand livre **et** annulation d'une pièce dans son module |
| Reprise | `source = 'opening_balance'` |
| Générée | toute autre origine de module |

Exclus : brouillons, écritures en attente, pièces annulées ou fondues dans une écriture regroupée (V183 : l'écriture
regroupée est comptée une fois), clôture de résultat (`year_end_result`). SECURITY DEFINER pour classer les imports sans le droit d'import (`gl_entry_import_rows` n'est lisible qu'avec ce
droit). La fonction reprend la condition de lecture des écritures (`je_select_tenant` : société de l'appelant, sans autre
droit) ; aucun paramètre de société ; garde `require_company_module('GL')`. Un lecteur sans droit d'import obtient la
même mesure (cas couvert par `GrandLivreMesureSaisieIT`).

Ordre de grandeur nuage (requête brute en lecture seule sur `journal_entries`, 22/12/2026, toutes sociétés, **pas** la
fonction, qui n'est pas déployée) : 1 626 écritures, dont 3 `manual`. La part manuelle mesurée
sera donc proche de 0 %. Les autres cibles candidates (résolution des comptes 98 %, préremplissage 90 %) ne sont pas
mesurées par cette fonction.

## Preuves

- `GrandLivreMesureSaisieIT` 2/2, `OriginesEtSaisieGrandLivreIT` 8/8, `LedgerApiIT` 11/11, `SchemaMigrationIT` 7/7,
  `CompanySetupIT` 18/18, `IsolationSocietesIT` 4/4, `OpenApiContractIT` 4/4.
- `gl-setup-checklist.test.ts`, `gl-automation.test.ts` ; `tests/e2e/grand-livre-mise-en-route.spec.ts` 5/5 (bandeau compris) (français,
  anglais à 1440 et 390 px, sans débordement).
- Sur site (pile isolée à V450, API Java) : `tests/e2e/sur-site/140-grand-livre-mise-en-route.spec.ts` 2/2 après les
  parcours 00, 10 et 139 : mesure servie par l'API, manuelles + importées + abonnements = écritures `manual`
  comptabilisées, période inversée ou de plus de dix ans refusée (422), écrans sans appel à Supabase.
- Non déployé au nuage : V450 demande l'accord du propriétaire.
