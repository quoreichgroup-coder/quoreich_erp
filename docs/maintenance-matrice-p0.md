# Maintenance (EAM) — matrice des 80 capacités P0

Source des capacités : `docs/impove/MVP_EAM/QERP_EAM_MVP_START.md` §3. Code : migrations V265–V270 (point d'entrée
`public.maintenance(_action, _data)`), écrans `src/pages/Maintenance*.tsx` et `src/components/maintenance/`.
État au 16/12/2026, établi en lisant le code. Les preuves sont celles qui ont tourné vertes en local et en CI.

Abréviations :
- `CorrIT` = `MaintenanceCorrectiveIT` ; `EamIT` = `MaintenanceEamCompletIT` (même dossier de tests Java) ;
- `P1xx` = parcours sur site `tests/e2e/parcours/1xx-maintenance-*.spec.ts`.

Toute capacité vit dans la base. L'écran n'est qu'un client de `public.maintenance`. Le chemin sur site passe par l'API
Java `/api/v1/maintenance/actions/maintenance`.

| Capacité | Action(s) en base | Écran | Preuve |
|---|---|---|---|
| FC-01-P0-01 Emplacements fonctionnels | `save_location` (arbre, garde anti-boucle) | Données de base → Emplacements | EamIT objets ; P114 |
| FC-01-P0-02 Hiérarchie des équipements | `save_object` (`parent_equipment_id`) | Données de base → Équipements | EamIT objets ; P114 |
| FC-01-P0-03 Fiche Asset 360° | `read_equipment_detail` | Fiche équipement (installations, ordres, mesures, pièces jointes, journal) | P114, P124 |
| FC-01-P0-04 Classification configurable | `save_class` | Données de base → Classes | EamIT objets ; P116 |
| FC-01-P0-05 Caractéristiques dynamiques | `save_characteristic`, valeurs dans `save_object` | Classes, fiche équipement | EamIT objets ; P116 |
| FC-01-P0-06 Import des équipements | `import_master_data` (tout ou rien) | Données de base → Import | EamIT objets ; P122 ; Vitest `maintenance-import` |
| FC-01-P0-07 Identification QR | recherche par code (scan QR ou saisie manuelle) ; étiquette `qrcode` | Bouton « Identifier », étiquettes | EamIT objets (QR) ; P124 |
| FC-01-P0-08 Documents techniques | `document_attachments` types `eam_*` | Fiche équipement, ordre, gamme | EamIT revue ; P111, P124 |
| FC-02-P0-01 Mise en service | `save_object` (statut technique) | Fiche équipement | EamIT objets ; P114 |
| FC-02-P0-02 Installation et démontage | `install`, `dismantle` (sans chevauchement) | Fiche équipement | EamIT objets ; P114 |
| FC-02-P0-03 Historique des affectations | `eam_installations` + `inventory_equipment_events` | Fiche équipement → Installations | EamIT objets ; P114 |
| FC-02-P0-04 Équipements mobiles | `save_object` (`is_mobile`) | Fiche équipement | EamIT objets |
| FC-02-P0-05 Association aux immobilisations | lien `inventory_equipment` → immobilisation | Liste des équipements (« Immobilisation … ») | EamIT objets |
| FC-02-P0-06 Déclassement contrôlé | `decommission` (ordres ouverts refusés) | Fiche équipement | EamIT objets ; P114 |
| FC-03-P0-01 Gammes génériques | `save_task_list` (sans équipement) | Données de base → Gammes | EamIT gammes ; P115 |
| FC-03-P0-02 Gammes spécifiques | `save_task_list` (équipement) | Gammes | EamIT gammes ; P115 |
| FC-03-P0-03 Versionnement des gammes | `release_task_list`, `new_task_list_revision` | Gammes | EamIT gammes ; P115 |
| FC-03-P0-04 Opérations et instructions | opérations et contrôles de `save_task_list` | Dialogue gamme | EamIT gammes ; P115 |
| FC-03-P0-05 Nomenclatures techniques | `save_bom` | Fiche équipement → Nomenclature | EamIT ; P120 |
| FC-03-P0-06 Besoins en pièces et ressources | matières et heures de gamme | Dialogue gamme | EamIT gammes ; P115 |
| FC-03-P0-07 Génération des opérations | `apply_task_list` (opérations, contrôles, pièces copiés) | Ordre → « Appliquer une gamme » | EamIT gammes ; P115, P125 |
| FC-04-P0-01 Notifications | `notify` | Transactions → Notifications | CorrIT ; P111, P125 |
| FC-04-P0-02 Qualification des anomalies | `qualify_notification` (priorité, symptôme, cause), `reject_notification` | Notifications → « Qualifier » | CorrIT ; P111 ; écrans 390 / 1440 |
| FC-04-P0-03 Ordres de maintenance | `create_order`, `save_order` (OTM-AAAA-nnnn) | Transactions → Ordres | CorrIT ; P111 |
| FC-04-P0-04 Création assistée des OT | `create_order` depuis la notification (titre, priorité, équipement hérités) | Bouton « Créer l'ordre » | CorrIT ; P111 |
| FC-04-P0-05 Approbation et libération | `release_order` (séparation des tâches paramétrable) | Ordre → Libérer | CorrIT ; P111 |
| FC-04-P0-06 Confirmations partielles et finales | `confirm` par opération (0 h admis pour terminer, avec note), `reverse_confirmation` | Ordre → Temps | CorrIT ; AuditIT `clotureParOperation` ; P111 |
| FC-04-P0-07 Clôture technique | `close_technical` : chaque opération terminée, contrôles répondus (V435) | Ordre | CorrIT ; AuditIT `clotureParOperation` ; P111 |
| FC-04-P0-08 Clôture financière | `financial_close` (écriture de main-d'œuvre) | Ordre, Indicateurs | EamIT coûts ; P111, P121 |
| FC-04-P0-09 Actions groupées | `useBulkRun` sur les actions unitaires | Listes (cases à cocher) | P123 |
| FC-05-P0-01 Plans calendaires | `save_plan` (cycle, gamme, dépôt ; modification sans perte d'historique, V436) | Transactions → Préventif, détail du plan | EamIT préventif ; PrevIT `planComplet`, `modifierSansPerdreLHistorique` ; P113 |
| FC-05-P0-02 Plans à compteur | `save_plan` (point compteur) | Préventif | EamIT préventif ; PrevIT `compteur`, `compteurAuJourDesTravaux` ; P113 |
| FC-05-P0-03 Stratégies et packages | `save_strategy` | Préventif / Stratégies | EamIT ; P121 |
| FC-05-P0-04 Calcul des échéances | `run_scheduling` (tolérance, horizon paramétrés) | Préventif → Échéancier | EamIT préventif ; P113 |
| FC-05-P0-05 Génération des appels | `run_scheduling` (ordonnanceur et bouton) | Préventif | EamIT préventif ; P113 |
| FC-05-P0-06 Prévention des doublons | appel unique par cycle, `skip_call` motivé | Préventif, historique du plan | EamIT préventif (appel unique) ; PrevIT `planComplet` (lancements simultanés), `sauterUnAppel` |
| FC-05-P0-07 Simulation des échéances | `read_simulation` (30 à 365 jours au choix, sans écriture, même calcul que le moteur) | Préventif → Échéancier | EamIT préventif ; PrevIT `simulationCommeLeMoteur` ; P113 |
| FC-06-P0-01 Points de mesure | `save_measuring_point` | Préventif → Points de mesure | EamIT préventif ; P113 |
| FC-06-P0-02 Compteurs cumulatifs | relevé de compteur non décroissant | Relevés | EamIT préventif |
| FC-06-P0-03 Documents de mesure | `record_measurement`, `cancel_measurement` (auteur, date, annulation tracée) | Relevés du point | EamIT préventif ; P113 |
| FC-06-P0-04 Seuils configurables | bornes du point | Points de mesure | EamIT préventif |
| FC-06-P0-05 Alertes simples | `eam_alerts`, `handle_alert` | Préventif → Alertes | EamIT préventif (alerte qualifiable) |
| FC-06-P0-06 Checklists simples | `record_checks` (constat obligatoire hors plage) | Ordre → « Saisir les contrôles » | EamIT ; P115, P125 |
| FC-07-P0-01 Backlog de maintenance | `read_planning` (ordres ouverts) | Transactions → Planification | EamIT planification ; P113 |
| FC-07-P0-02 Planning Workbench commun | `read_planning`, `schedule_order` | Planification | EamIT planification ; P113, P119 |
| FC-07-P0-03 Gantt (lecture, édition simple) | `schedule_order` | Gantt (souris et clavier) | P117, P119 |
| FC-07-P0-04 Calendriers industriels | `save_calendar` | Données de base → Calendriers | EamIT ; P118 |
| FC-07-P0-05 Contrôle de capacité | charge des postes de travail dans `read_planning` | Planification → Charge, avec les heures sans poste ou sans jour | EamIT planification ; unitaire `uncountedLoad` ; P113 |
| FC-07-P0-06 Détection des conflits | conflits `overload` (poste surchargé), `outside_window` (hors fenêtre d'arrêt), `equipment_overlap` | Planification | EamIT planification |
| FC-07-P0-07 Motifs de report | `save_reference` (motifs), report motivé | Paramètres, Planification | EamIT planification ; P113 |
| FC-07-P0-08 Baseline approuvée | `create_baseline`, `decide_baseline`, `read_baseline` (heures et jours réels, V437) | Planification → Références | EamIT planification, V270 ; PrevIT `comparatifAvecLeReel` ; P119, P126 |
| FC-08-P0-01 Besoins en pièces | matières de l'ordre | Ordre → Préparer | CorrIT ; P111 |
| FC-08-P0-02 Contrôle de disponibilité | disponible = stock − réservé par d'autres ordres | Ordre (pénurie affichée) | EamIT planification |
| FC-08-P0-03 Réservations Stocks | `stock_planning_reservations()` intègre les ordres libérés | Projection Stocks | EamIT planification |
| FC-08-P0-04 Demandes d'achat | `request_purchase` (sans doublon) | Ordre | EamIT planification, revue |
| FC-08-P0-05 Sorties et retours | `issue_parts`, `return_parts` (mouvements Stocks) | Ordre | CorrIT ; P111 |
| FC-08-P0-06 Prestations externes | `save_services` | Ordre → Prestations | EamIT ; P120 |
| FC-08-P0-07 Besoins résiduels | `residual` calculé, demande d'achat du manque | Ordre | EamIT planification |
| FC-09-P0-01 Historique des défaillances | notifications qualifiées par équipement | Fiche équipement, Indicateurs | EamIT coûts |
| FC-09-P0-02 Catalogues de défauts | `save_reference` (symptôme, dommage, cause, partie) | Paramètres → Référentiels | EamIT coûts |
| FC-09-P0-03 Qualification progressive | `qualify_failure` (après coup, sans tout exiger) | Notification | EamIT coûts |
| FC-09-P0-04 Pareto des défaillances | `read_reliability` | Rapports → Pareto | EamIT coûts |
| FC-09-P0-05 MTBF / MTTR si admissibles | `read_reliability` (« non disponible » sans donnée) | Rapports → Fiabilité | EamIT coûts, V270 |
| FC-09-P0-06 Criticité simple | `save_object` (`criticality`) | Fiche équipement | EamIT objets |
| FC-10-P0-01 Coûts prévisionnels | `read_costs` → `planned` (main-d'œuvre, pièces, prestations) | Rapports → Coûts | EamIT coûts ; P121 |
| FC-10-P0-02 Coûts réels | `read_costs` → `actual` (transactions réelles) | Rapports → Coûts | EamIT coûts ; P121 |
| FC-10-P0-03 Coûts engagés | `read_costs` → `committed` | Indicateurs | EamIT coûts |
| FC-10-P0-04 Imputations analytiques | `set_order_analytics` | Ordre, Rapports (section) | EamIT ; P121 |
| FC-10-P0-05 Écarts prévu / réel | `variance` par ordre | Rapports → Coûts (Écart) | EamIT coûts ; P121 |
| FC-10-P0-06 Intégration Finance | écriture de main-d'œuvre à la clôture financière (comptes paramétrés) ; pièces par Stocks | Paramètres, ordre | EamIT coûts ; P121 |
| FC-11-P0-01 Fenêtres d'arrêt | `save_shutdown` | Données de base / Planification → Arrêts | EamIT planification ; P117 |
| FC-11-P0-02 Regroupement des travaux | `group_shutdown` | Arrêts | EamIT planification ; P117 |
| FC-12-P0-01 Dashboard | `read_kpis` | `/maintenance` | EamIT coûts ; P125 |
| FC-12-P0-02 Historique des interventions | `read_equipment_detail` (ordres clos) | Fiche équipement | P114 |
| FC-12-P0-03 Suivi des ordres | `read_orders` | Transactions → Ordres | CorrIT ; P111 |
| FC-12-P0-04 Conformité préventive | `read_kpis` → `preventive_compliance_pct` (appels dus / réalisés dans la tolérance), `preventive_skipped` à part (V437) | Dashboard, Rapports | EamIT coûts ; PrevIT `sautsVisiblesDansLesIndicateurs` |
| FC-12-P0-05 Backlog et charge | `read_planning` | Planification | P113 |
| FC-12-P0-06 Analyse des coûts | `read_costs` | Rapports → Coûts | EamIT coûts ; P121 |
| FC-12-P0-07 Exports | `ExportButtons` / `ExportMenu`, droit `maintenance.export` | Listes et rapports | P123 |
| FC-12-P0-08 Disponibilité (Time Model) | `read_availability`, `set_object_time_model` | Rapports → Disponibilité | EamIT V270 ; P126 |

## Bilan

- 80 / 80 capacités ont une action en base, un écran et au moins une preuve automatisée.
- Réserves, sans changer le compte :
  - FC-09-P0-05 et FC-12-P0-08 reposent sur le modèle de temps propre à la maintenance. Downtime, propriétaire des
    arrêts réels (SHR-08), n'existe pas encore.
  - FC-02-P0-04, FC-02-P0-05, FC-09-P0-06, FC-08-P0-02/03/07 ne sont prouvées qu'en intégration Java, pas par un
    parcours d'écran dédié.
