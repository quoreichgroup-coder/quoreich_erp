# Maintenance (EAM) — documentation technique

État au 19/12/2026, branche `module/maintenance-audit47` (V350, V351 et traduction : poussées, non fusionnées, non déployées). Guide fonctionnel : [guides/guide-utilisateur-maintenance.md](guides/guide-utilisateur-maintenance.md) (anglais : [guides/user-guide-maintenance.en.md](guides/user-guide-maintenance.en.md)). Recette : [recette-maintenance-mvp.md](recette-maintenance-mvp.md). Revue : `docs/audit-erp/47-revue-production-maintenance.md` (branche `docs/revue-pp-eam`).

## 1. Présentation du module (standard des modules)

Le module suit le standard `standard("/maintenance")` de `src/lib/navigation.ts`, dans la section **Stocks** de la barre latérale ; `navigation.test.ts` le vérifie.

| Menu | Route | Page | Onglets (`?tab=`) | Composants principaux |
|---|---|---|---|---|
| Tableau de bord | `/maintenance` | `src/pages/Maintenance.tsx` | — | ordres en retard |
| Transactions | `/maintenance/transactions` | `MaintenanceTransactions.tsx` | `notifications`, `orders`, `preventive`, `planning` | `MaintenancePreventive` (+ `MaintenanceStrategies`), `MaintenancePlanning` (+ `MaintenanceGantt`, `MaintenanceShutdowns`, `MaintenanceBaselines`), `MaintenanceServicesBom`, `MaintenanceTaskLists` |
| Données de base | `/maintenance/master-data` | `MaintenanceMasterData.tsx` | `locations`, `equipment`, `work-centers`, `classes`, `task-lists`, `calendars` | `MaintenanceEquipmentSheet`, `MaintenanceClasses`, `MaintenanceCalendars`, `MaintenanceImport`, `MaintenanceIdentify` |
| Rapports | `/maintenance/reporting` | `MaintenanceReporting.tsx` | — | `MaintenanceIndicators` |
| Contrôle | `/maintenance/control` | `MaintenanceControl.tsx` | — | — |
| Paramètres | `/maintenance/settings` | `MaintenanceSettings.tsx` | — | `MaintenanceAdvancedSettings`, `MaintenanceTimeSettings` |

Aide dans l'application : page **Documentation** (`/docs`, `src/pages/Documentation.tsx`), section « 13. Maintenance » (droits, paramétrage, données de base, ordres, préventif et planification, rapports et contrôle). Elle résume le guide utilisateur : à tenir à jour avec lui.

Les pièces sont des onglets de Transactions ; aucune entrée de menu ne porte le nom d'une pièce. Les équipements ne sont pas une table de la maintenance : ils viennent du registre `inventory_equipment` (Stocks → Données de base → Matériel) et `eam_technical_objects` les décrit.

## 2. Migrations

| Migration | Contenu |
|---|---|
| V265 | Socle et corrective : paramètres, emplacements, objets techniques, référentiels, notifications, ordres, opérations, pièces, sorties, confirmations, journal `eam_events`, idempotence `eam_requests`, catalogue de droits `maintenance.*`. |
| V266 | Objets et cycle de vie, classes et caractéristiques, installations, postes de travail, gammes versionnées, nomenclature d'équipement, contrôles de fin d'intervention, registre d'actions `eam_handlers`. |
| V267 | Préventif et conditionnel : points de mesure, relevés, alertes, stratégies, plans, cycles, appels. |
| V268 | Planification, calendriers, arrêts, reports, planning figé, prestations, demandes d'achat d'ordre. |
| V269 | Coûts, clôture financière, fiabilité, indicateurs. |
| V270 | Modèle de temps d'ouverture, approbation du planning figé par un tiers. |
| V350 | Compte des pièces consommées (`eam_settings.parts_consumption_account_id`) et section analytique de l'ordre sur la charge (audit 47, EAM-1). |
| V790 | Structure normalisée des postes techniques : `code_structures.level_roles` (site, plant, area, system, position ; NULL = structure antérieure, sans contrôle), `machine_place_rule` (off / warn / block), `single_machine`, `machine_types` ; niveaux contigus sans séparateur acceptés ; `trg_eam_guard_machine_place` sur `eam_technical_objects` (QG051) ; action `attach_locations` (postes à code libre, tout ou rien, code inchangé) ; `save_location` applique la structure demandée sur un poste qui n'en a pas ; une nouvelle structure par défaut remplace l'ancienne. Écrans : `CodeStructureEditor`, `AttachLocations`, `PlaceNotice`. |
| V351 | Déclencheur `trg_eam_follow_replaced_account` sur `gl_accounts.replaced_by` : les comptes du paramétrage suivent un compte remplacé (audit 47, EAM-2). |

Chaque migration a son jumeau Supabase (`npm run db:check-twins`). V350 et V351 : jumeaux `20261220100000_…` et `20261220110000_…`, plage réservée V350–V359 dans `QERP-audits/COORDINATION-MIGRATIONS.md`.

## 3. Modèle de données

Toutes les tables portent `tenant_id` et des clés composites `(tenant_id, id)` : une ligne ne cite que des objets de sa société. Tables : `eam_settings`, `eam_functional_locations`, `eam_technical_objects`, `eam_references`, `eam_notifications`, `eam_work_orders`, `eam_work_order_operations`, `eam_work_order_materials`, `eam_work_order_issues`, `eam_work_order_checks`, `eam_work_order_services`, `eam_order_requisitions`, `eam_confirmations`, `eam_events`, `eam_classes`, `eam_characteristics`, `eam_class_characteristics`, `eam_object_values`, `eam_installations`, `eam_work_centers`, `eam_task_lists` (+ `_operations`, `_checks`, `_materials`), `eam_equipment_bom`, `eam_measuring_points`, `eam_measurements`, `eam_alerts`, `eam_strategies`, `eam_strategy_packages`, `eam_maintenance_plans`, `eam_plan_cycles`, `eam_plan_calls`, `eam_calendars`, `eam_calendar_days`, `eam_shutdowns`, `eam_order_reschedules`, `eam_baselines`, `eam_baseline_items`. Schéma fermé `qerp_module_internal` : `eam_requests`, `eam_handlers` et toutes les fonctions de traitement.

## 4. Sécurité

- **Lecture** : RLS « Lecture société » (`tenant_id = get_user_tenant_id(auth.uid())`) plus politiques restrictives `company_module_*` (module actif).
- **Écriture** : aucune écriture directe. Tout passe par `public.maintenance(_action, _data)` (SECURITY DEFINER) qui :
  1. résout la société depuis `profiles` (jamais depuis le client) ;
  2. refuse si `expected_tenant_id` diffère de la société active (changement d'onglet) ;
  3. verrouille la ligne d'activation du module (`tenant_modules … FOR SHARE`) et appelle `require_company_module('Maintenance')` ;
  4. route l'action vers son gestionnaire de `eam_handlers` ; chaque gestionnaire appelle `eam_require('maintenance.<droit>')` (42501 sinon).
- **Idempotence** : chaque écriture porte un `request_id` ; rejouée à l'identique, la base rend la réponse enregistrée dans `eam_requests`.
- **Concurrence** : `expected_version` sur les données versionnées ; écart = 40001 « Donnée modifiée entre-temps ».
- **Séparation des tâches** en base : libération par un tiers (`eam_settings.release_second_person`), approbation du planning figé par un tiers (V270).
- **Comptes** : `eam_postable_account` refuse un compte inactif ou de regroupement (QG050). Changer le compte des pièces exige aussi `accounting.chart` (V350).
- Codes renvoyés : 22023 et QG050 (données refusées) → 422 ; 42501 → 403 ; 40001 → 409 (`DatabaseRefusalAdvice`).

## 5. Comptabilisation

- **Pièces** : la sortie et le retour créent un `stock_movements` (`maintenance_issue` / `maintenance_return`, `reference_type = 'eam_work_order'`). En inventaire permanent, `on_stock_movement_je` passe l'écriture : stock (rôle `INVENTORY` du jeu de comptes de l'article) contre `eam_settings.parts_consumption_account_id`, ou `STOCK_VARIATION` si vide. La section analytique de l'ordre est portée sur la ligne de charge (`impute_entry_analytics`). Un compte devenu inactif ou de regroupement refuse le mouvement (QG001).
- **Main-d'œuvre** : si le paramètre est actif, temps réels × taux horaire du poste figé à la saisie, compte de charge contre compte de contrepartie (production immobilisée ou transfert de charges), avec la section de l'ordre. Depuis V405 (D-A), l'écriture est passée à chaque saisie de temps, datée du jour des travaux ; une contre-passation passe l'écriture inverse (datée du jour si la période d'origine est close). Le réglage `labour_posting_timing = financial_close` rétablit l'écriture unique à la clôture financière ; dans tous les cas la clôture ne comptabilise que les temps restés sans écriture.
- **Compte remplacé** : `replace_gl_account` et `apply_chart_migration` posent `replaced_by` ; V351 reporte le nouveau compte dans les trois comptes de `eam_settings`, incrémente `version` et trace `account_replaced` dans `eam_events`.

## 6. API et front

- **Nuage** : le front appelle `public.maintenance` par Supabase.
- **Sur site** : `MaintenanceController`, `POST /api/v1/maintenance/actions/maintenance` (liste blanche : la seule fonction `maintenance`).
- **Hook** : `src/hooks/use-maintenance.ts` (`moduleRpc("maintenance", "maintenance", …)`) ajoute `expected_tenant_id` à chaque appel et un `request_id` neuf à chaque écriture. Lectures : actions `read_*` (`read_setup`, `read_orders`, `read_order`, `read_notifications`, `read_equipment`, `read_equipment_detail`, `read_engineering`, `read_preventive`, `read_measurements`, `read_simulation`, `read_planning`, `read_baseline`, `read_availability`, `read_costs`, `read_kpis`, `read_reliability`).
- **Logique pure** : `src/lib/maintenance.ts` (libellés, textes de conflit, modèle de temps), `src/lib/maintenance-labels.ts`, `src/lib/maintenance-import.ts` (en-têtes reconnus de l'import Excel).

## 7. Traduction (audit 47, EAM-3)

- Espace de noms `maintenance` (`src/i18n/locales/{fr,en}/maintenance.json`, 910 clés chacun), déclaré dans `NAMESPACES` (`src/i18n/index.ts`).
- Les six pages appellent `useTranslation("maintenance")` ; les six routes sont dans `I18N_READY_PAGES` (`src/i18n/ready-routes.ts`).
- Les 24 fichiers du module sont dans `scripts/i18n/perimetre-pilote.js` : `i18next/no-literal-string` refuse tout nouveau texte en dur.
- Les tables de libellés au niveau module utilisent `lazyValue` (`@/i18n/lazy-value`) pour suivre la langue courante.
- Volontairement non traduits : les en-têtes reconnus par l'import (`maintenance-import.ts`), le nom du fichier modèle, les messages de refus de la base (en français).
- Test : `src/i18n/__tests__/maintenance-keys.test.ts` (toute clé utilisée existe dans les deux langues ; les libellés changent avec la langue).

## 8. Tests

| Niveau | Fichier | Couverture |
|---|---|---|
| Java (base réelle) | `MaintenanceCorrectiveIT` (5) | parcours corrigé, isolation, droits, module, idempotence, concurrence, contre-passation des temps |
| Java (base réelle) | `MaintenanceAuditProfondIT` (12) | audit du 20/12/2026 : ajout de lignes après libération, ordre direct, temps sans opération, tolérance de sortie, ordres générés libérables, plan en échec isolé, ordonnanceur `qerp_jobs.eam_scheduling_tick`, indicateurs, section sur la demande d'achat, demandé net du reçu, temps réel, rôles système, listes bornées |
| Java (base réelle) | `MaintenanceEamCompletIT` (10) | objets, gammes, préventif, planification, coûts, indicateurs, V270, V350 (`piecesConsommeesCompteEtAnalytique`), V351 (`compteRemplaceSuiviParLeParametrage`) |
| Java | `SchemaMigrationIT`, `IsolationSocietesIT`, `CompanySetupIT` | schéma, isolation, garde de module |
| Vitest | `src/lib/__tests__/maintenance*`, `src/components/maintenance`, `maintenance-keys.test.ts` | logique pure, composants, catalogue |
| Parcours | `tests/e2e/parcours/111`, `113`–`127` `-maintenance-*.spec.ts` | rejoués sur site (`npm run test:e2e:sur-site`) et dans le nuage |

Commandes :

```bash
cd services/api
JAVA_HOME=/c/Users/Abdouramane/tools/jdk-25.0.5+8 ./mvnw -B -ntp verify -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false \
  -Dit.test='MaintenanceEamCompletIT,MaintenanceCorrectiveIT'
npx vitest run src/lib/__tests__/maintenance src/components/maintenance src/i18n/__tests__/maintenance-keys.test.ts
npm run i18n:check && npm run db:check-twins
```

## 8 bis. Audit approfondi du 20/12/2026 (V400–V405)

| Migration | Changement | Constats |
|---|---|---|
| V400 | `add_order_lines` (ordre libéré ou en cours, motif obligatoire, lignes marquées `added_after_release`), `create_direct_order` (correctif ou inspection sans avis), temps sur l'ordre entier imputé à l'opération unique sinon refus QG050, `over_issue_tolerance_pct` (vide = aucune limite), séparation des tâches levée pour les ordres générés par un plan | M-01, M-02, M-17, M-18 |
| V401 | Calcul préventif isolé par plan (`last_call_error`, retour `{calls, failures}`), dépôt exigé pour une gamme avec pièces, `qerp_jobs.eam_scheduling_tick()` toutes les heures (`MaintenanceScheduler` sur site, pg_cron dans le nuage), purge des réponses de rejeu après `request_retention_days`, respect du préventif au compteur, `availability_includes_failure_free` | M-03, M-04, M-05 (paramètre), M-14 (partiel), M-19, M-22 |
| V402 | Section de l'ordre sur la ligne de demande d'achat, « demandé » net du reçu, temps réel sur avis / ordres / alertes, rôles système technicien / planificateur / responsable | M-08, M-10, M-20, M-24 |
| V403 | `read_orders` / `read_notifications` filtrés (`status`, `search`, `from`, `to`) et bornés (`limit` 500 par défaut, 2000 au plus) avec `total` | M-12 |
| V404 | Section analytique par défaut sur l'équipement (D-B) ; tables `eam_*` lisibles seulement avec un droit maintenance ou en administrateur (D-D) | M-07, M-11 |
| V405 | Main-d'œuvre comptabilisée à chaque saisie de temps, au mois des travaux et au taux figé (D-A) ; réglage `labour_posting_timing` | M-09 |
| V435 | Clôture technique : chaque opération doit porter une confirmation finale non contre-passée, ajouts après libération compris (`eam_unfinished_operations`) ; la finale n'exige que les contrôles de son opération, la clôture ceux de tout l'ordre (`eam_missing_checks`) ; finale à 0 h avec note ; une seule finale par opération. Ordres déjà clos : `scripts/data/maintenance/ordres-clos-incomplets.sql` (lecture seule) | EAM-REMEDIATION-001, R04 |
| V436 | Préventif (corps de fonctions seulement) : `eam_save_plan` garde l'identifiant des cycles (`id` accepté, sinon reconnu par intervalle et unité), fige l'intervalle et refuse le retrait d'un cycle déjà appelé, contrôle la classe de la gamme ; `eam_next_dues` rattrape une seule échéance dépassée par cycle, y compris après une suspension, et prend la valeur libre suivante si l'échéance est déjà appelée ; `eam_call_follow_order` date la réalisation des derniers travaux confirmés et prend le compteur connu ce jour-là ; `eam_read_simulation` part de `eam_next_dues`, signale l'attente (`waiting_completion`) et la troncature. Le taux de respect du préventif lit donc la date des travaux. Appels déjà soldés : `scripts/data/maintenance/appels-date-de-cloture.sql` (lecture seule). |
| V437 | Lectures seulement : `eam_read_baseline` rend les heures confirmées (contre-passations déduites) et les jours réels de travaux ; `eam_read_kpis` rend `preventive_skipped`, hors du taux de respect dont le calcul ne change pas. |
| V761 | Classe nulle = « Non classée » ; `eam_settings.priority_by_class` propose la priorité ; fiche technique créée au premier avis ; alertes `maintenance_breakdown_notice` et `maintenance_notice` par la table `erp_alerts` (droit `maintenance.plan`) ; `reopen_notification` ; contrôle `close_breakdown` (avertir, refuser, rien) et `breakdown_end` à la clôture ; clôture financière refusée si la panne court ; déclassement refusé avec une panne ouverte ; avis converti dont les ordres sont finis : clôture manuelle |
| V764 | `eam_read_kpis` et `eam_read_reliability` calculent MTTR, MTBF et disponibilité sur les totaux (durée totale / nombre de pannes), jamais sur une moyenne de moyennes |

Écran : bon de travail imprimable (M-23), dialogues « Ajouter des lignes » et « Ordre direct », confirmation sans « Ordre entier » quand l'ordre a plusieurs opérations, listes paginées par 15, tableau de bord sur les indicateurs du mois de la base (M-13), `request_id` stable pour une même écriture (M-06), carte « Automatisation et contrôles ».

## 9. Hors périmètre du MVP et points ouverts

- MRP et module Production (PP) : hors MVP Maintenance (décision du propriétaire, audit 47 §7). Le conflit Production–Maintenance (UAT-EAM-11) reste non testé.
- Arrêts de production : module Arrêts depuis V560 ; lien par l'avis de panne depuis V762 (audit 86).
- Vérifié le 19/12/2026 sur site (API de la branche, copie de la base de test portée en V351) : parcours 111 et 113 à 126 verts, parcours `128-maintenance-anglais` vert (six écrans en anglais, captures relues). Le parcours 127 (accessibilité) n'a pas tourné sur ce poste, faute de `@axe-core/playwright` dans le `node_modules` partagé ; il tourne en CI.
- Déploiement Supabase de V350 / V351 : en attente de l'accord du propriétaire.
