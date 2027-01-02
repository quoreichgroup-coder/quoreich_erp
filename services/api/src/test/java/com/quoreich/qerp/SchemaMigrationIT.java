package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.LinkedHashSet;
import java.util.Set;
import java.util.TreeSet;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationInfo;
import org.flywaydb.core.api.MigrationState;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Reconstruit le schéma depuis une base vide, avec PostgreSQL 18.6 et Flyway 13.12.1.
 *
 * <h2>Ce que ce test ajoute à la preuve du lot 0</h2>
 * Le script {@code verify-lot0.sh} prouve la parité objet par objet, mais il
 * applique les migrations avec {@code psql}. Ici, ce sont les migrations
 * <em>pilotées par Spring Boot</em> qui s'exécutent, avec Flyway surchargé en
 * 13.12.1 contre le 12.4.0 du BOM 4.1.2. Une surcharge de version qui casserait
 * l'auto-configuration de Boot se manifesterait par un échec de démarrage du
 * contexte, donc par l'échec de cette classe — pas par un avertissement que
 * personne ne lit.
 *
 * <p>La comparaison porte sur des <b>ensembles de noms d'objets</b>, jamais sur
 * des totaux : un total juste peut cacher un objet manquant compensé par un
 * objet en trop.
 */
@SpringBootTest
class SchemaMigrationIT {

  private static final String DATABASE = "qerp_it_schema";

  /**
   * Table de suivi de Flyway, et seule table du schéma qui n'appartient pas au
   * référentiel métier.
   *
   * <p>Flyway la crée dans le premier schéma géré — {@code public} — au premier
   * déploiement. Elle n'existe donc pas dans le dump d'origine, et le manifeste
   * de parité ne la connaît pas. C'est la seule exception, et
   * {@link #laSeuleTableHorsReferentielMetierEstCelleDeFlyway()} l'affirme
   * explicitement plutôt que de la filtrer en silence.
   */
  private static final String TABLE_HISTORIQUE_FLYWAY = "flyway_schema_history";

  private static final ManifestReference MANIFESTE = ManifestReference.charger();

  /** Dernière migration attendue. V1..V15 = base de référence (dump) ; au-delà, évolutions. */
  private static final String DERNIERE_MIGRATION = "820";

  /**
   * Écarts <b>voulus</b> au manifeste de référence, introduits après V15 et déclarés un par un.
   *
   * <p>Le manifeste reste la photographie du dump de production ({@code verify-lot0.sh} compare
   * V1..V15 au dump, pas au-delà) ; les évolutions sont listées ici plutôt que réécrites dans le
   * manifeste, pour que l'écart reste lisible et justifié. V16 retire les déclencheurs branchés en
   * double sur la même fonction.
   */
  private static final Set<String> DECLENCHEURS_RETIRES =
      Set.of(
          "payments/trg_payment_gl",
          "payments/trg_payment_gl_posting",
          "goods_receipts/trg_gr_completed",
          "journal_entries/trg_journal_entry_audit",
          // V73 — faux engagement budgétaire (réalisé gonflé deux fois, jamais libéré).
          "purchase_orders/trg_commit_budget_on_po",
          // V515 — remplacé par les rapprochements groupés.
          "bank_statement_lines/trg_bsl_match_sync");

  /** V73 — fonction de la base de référence supprimée (remplacée par le contrôle budgétaire). */
  private static final Set<String> FONCTIONS_RETIREES = Set.of("commit_budget_on_po", "post_monthly_depreciation", "post_asset_disposal",
      // V515 — remplacée par match_bank_lines.
      "trg_bsl_match_sync",
      // V763 — écrivait dans des colonnes absentes ; remplacée par qerp_jobs.inventory_alert_tick.
      "notify_inventory");
  /** V763 — deux classements ABC fixes, remplacés par l'analyse réglable des inventaires tournants. */
  private static final Set<String> VUES_RETIREES = Set.of("abc_analysis_view", "inventory_abc_view");

  /** V32 — user_roles, table de transition depuis V23, est supprimée avec ses politiques. */
  private static final Set<String> TABLES_RETIREES = Set.of("user_roles");

  private static final Set<String> POLITIQUES_RETIREES =
      Set.of(
          // V820 — journaux des rôles écrits par les fonctions ; doublon de lecture côté risques.
          "hr_role_audit/hr_role_audit admin insert", "hr_role_audit/hr_role_audit_admin_insert", "risk_role_audit/risk_audit_admin_select",
          "crm_role_audit/crm_role_audit_insert", // V620 — journal des rôles tenu par la base
          // V813 — mêmes journaux pour budget, immobilisations, ventes et trésorerie.
          "budget_role_audit/budget_audit_admin_insert", "fixed_asset_role_audit/tenant insert fa audit",
          "sales_role_audit/sales_role_audit_insert", "treasury_role_audit/tenant_treasury_audit_insert",
          "user_roles/Admins delete roles",
          "user_roles/Admins insert roles",
          "user_roles/Admins update roles",
          "user_roles/Admins view all roles",
          "user_roles/Users can view own roles",
          // V414 : seule assign_procurement_role écrit ce journal.
          "procurement_role_audit/procurement_role_audit_insert",
          // V116 — écritures ouvertes à tout membre (achats, prévisions, modèles, circuits, ancienne matrice, IA).
          "purchase_requisitions/Tenant isolation", "requisition_lines/Access via requisition", "purchase_orders/Tenant isolation",
          "po_lines/Access via PO", "goods_receipts/Tenant isolation", "gr_lines/Access via GR",
          "cashflow_forecasts/tenant_cashflow_forecasts", "report_templates/Tenant isolation", "workflow_rules/Tenant isolation",
          "workflow_instances/Tenant isolation", "erp_permissions/Access via role", "ai_analysis_history/Tenant isolation",
          // V113 — FOR ALL à tout membre.
          "risk_register/Tenant isolation", "risk_assessments/Access via risk", "compliance_frameworks/Tenant isolation",
          "compliance_controls/Access via framework", "compliance_test_logs/Access via control",
          // V34 — FOR ALL à tout membre, annulait les politiques comptable / administrateur.
          "journal_lines/Access via entry",
          // V40 — paramètres des ventes : lecture pour tous, modification par l'administrateur.
          "sales_settings/tenant rw sales_settings",
          // V48 — clients et paramètres AR : plus d'écriture pour tout membre.
          "customers/Tenant isolation",
          "ar_payment_terms/Tenant isolation",
          "ar_dunning_rules/Tenant isolation",
          "ar_notification_rules/Tenant isolation",
          // V75 — immobilisations : plus d'écriture pour tout membre.
          "asset_categories/Tenant isolation",
          "assets/Tenant isolation",
          "depreciation_entries/Access via asset",
          "asset_disposals/tenant access asset_disposals",
          // V73 — budgets : plus d'écriture pour tout membre.
          "budgets/Tenant isolation",
          "budget_lines/Access via budget",
          // V72 — factures fournisseurs : plus d'écriture pour tout membre.
          "ap_invoices/Tenant isolation",
          // V70 — trésorerie : plus d'écriture pour tout membre.
          "bank_accounts/Tenant isolation",
          "bank_transactions/Tenant isolation",
          // V514 — clôture de période écrite par la seule fonction.
          "treasury_period_closes/tenant_treasury_closes_insert",
          "bank_statements/tenant_bank_statements",
          "bank_statement_lines/tenant_bank_statement_lines",
          "bank_reconciliations/tenant_bank_reconciliations",
          "treasury_settings/tenant_treasury_settings",
          // V53 — stocks : plus d'écriture pour tout membre.
          "stock_movements/Tenant isolation",
          "stock_valuation_layers/valuation layers tenant access",
          "inventory_settings/inv settings tenant access",
          "items/Tenant isolation",
          "warehouses/warehouses tenant access",
          "item_locations/item_locations tenant access",
          "inventory_counts/inv counts tenant access",
          "inventory_count_lines/inv count lines tenant access",
          // V56 — fiche fournisseur : écriture réservée.
          "suppliers/Tenant isolation",
          // V57 — achats paramétrables : paramètres des achats réservés.
          "procurement_settings/tenant_isolation_procurement_settings",
          // V58 — ventes et comptes clients paramétrables.
          "ar_general_settings/Tenant isolation",
          "ar_numbering_series/Tenant isolation",
          "ar_notification_log/Tenant isolation",
          // V60 — plan comptable : écriture réservée.
          "gl_accounts/Tenant isolation",
          // V106 — piste d'audit effaçable par tout membre (audit S6).
          "gl_audit_logs/Tenant isolation",
          // V108 — écritures directes ouvertes à tout membre.
          "ap_approval_thresholds/Tenant isolation", "ap_general_settings/Tenant isolation", "ap_notification_rules/Tenant isolation",
          "ap_numbering_series/Tenant isolation", "ap_payment_methods/Tenant isolation", "ap_withholding_rates/Tenant isolation",
          "procurement_approval_thresholds/tenant_isolation_proc_thresholds", "procurement_approvals/tenant_isolation_proc_approvals",
          "procurement_match_decisions/tenant_isolation_match_dec", "ap_approval_queue/Tenant isolation", "erp_alerts/Tenant isolation",
          "tenant_modules/Tenant isolation", "licenses/Tenant isolation",
          // V109 — notes de frais ouvertes à tout membre.
          "expense_reports/Tenant isolation", "expense_lines/Access via report",
          // V111 — projets ouverts à tout membre.
          "projects/Tenant isolation", "project_costs/Access via project");

  private static final Set<String> CLES_AUTH_RETIREES = Set.of("user_roles/user_roles_user_id_fkey",
      // V109 — le salarié d'une note de frais est une fiche du personnel, plus un compte utilisateur.
      "expense_reports/expense_reports_employee_id_fkey");
  /** V80 — référence au validateur qui a confirmé les paramètres de paie. */
  private static final Set<String> CLES_AUTH_AJOUTEES = Set.of(
      "approval_delegations/approval_delegations_delegator_id_fkey", "approval_delegations/approval_delegations_delegate_id_fkey", // V617
      // V492 — auteur du lot de saisie.
      "ar_invoice_batches/ar_invoice_batches_created_by_fkey",
      // V513 — lots de saisie des factures fournisseurs.
      "ap_invoice_batches/ap_invoice_batches_created_by_fkey",
      // V515 — rapprochements ; V519 — arrêtés de caisse.
      "bank_matches/bank_matches_created_by_fkey", "cash_counts/cash_counts_created_by_fkey", "cash_counts/cash_counts_cancelled_by_fkey",
      // V531/V532 — longueur des numéros de compte et compléments.
      "gl_account_code_settings/gl_account_code_settings_updated_by_fkey", "gl_code_completions/gl_code_completions_simulated_by_fkey",
      "gl_code_completions/gl_code_completions_applied_by_fkey",
      // V495 — auteur du lot de saisie d'écritures.
      "gl_entry_batches/gl_entry_batches_created_by_fkey",
          // V210-V220: payroll MVP objects reviewed against the additive migrations.
          "hr_employee_contracts/hr_employee_contracts_recorded_by_fkey",
"hr_payroll_settings/hr_payroll_settings_rules_validated_by_fkey",
      // V153 — compte du salarié (libre-service) et approbateur désigné.
      "employees/employees_user_id_fkey", "employees/employees_time_approver_user_id_fkey",
      // V224 — auteur des mouvements d'immobilisations.
      "asset_movement_events/asset_movement_events_created_by_fkey");

  /** V18 — paramétrage comptable : référentiels et comptes de comptabilisation par société. */
  private static final Set<String> TABLES_AJOUTEES =
      Set.of(
          // V760, V762 — corrections de lots, machine datée d'un point d'arrêt.
          "stock_batch_corrections", "downtime_point_equipment",
          // V660 — portail fournisseur.
          "purchase_portal_settings", "purchase_portal_submissions",
          // V690 à V695 — réceptions non facturées, frais d'import, cours de réception (audit 85).
          "import_file_adjustments", "import_file_adjustment_lines",
          // V656 — suivi automatique des conteneurs.
          "shipment_tracking_providers", "shipment_tracking_sources", "shipment_trackings",
          // V653 à V655 — contrats fournisseurs et évaluation.
          "purchase_contracts", "purchase_contract_lines", "purchase_contract_events", "purchase_supplier_opinions",
          // V650 à V652 — douane par article, unités d'achat, commande par courriel.
          "import_file_line_customs", "purchase_email_settings", "purchase_order_emails",
          // V625 à V628 — échéances, escompte, propositions de paiement, fichier bancaire.
          "ap_payment_terms", "ap_payment_term_lines", "ap_invoice_installments", "ap_payment_proposals", "ap_payment_transfers", "ap_payment_proposal_lines", "ap_transfer_formats", "ap_transfer_format_accounts",
          // V372 — sites.
          "sites",
          // V347 — inventaire par emplacement.
          "inventory_campaign_bin_adjustments", "inventory_campaign_bin_counts", "item_units",
          "stock_availability_warnings", "stock_reservations",
          // V346 — types de stock.
          "item_stock_types", "stock_type_postings",
          // V344 — numéros de série.
          "stock_movement_serials", "stock_serials",
          // V343 — lots et péremption.
          "item_batch_stock", "stock_batches", "stock_movement_batches",
          // V342 — emplacements dans les dépôts.
          "bin_transfers", "item_bin_stock", "item_fixed_bins", "stock_movement_bins", "warehouse_bins",
          // V341 — structures de codification des postes techniques.
          "code_structures",
          // V430–V431 — Downtime : lots d'import et registre pilote.
          "downtime_import_batches", "downtime_import_rows", "downtime_pilot_points", "downtime_pilot_events", "downtime_pilot_event_history",
          // V432 — Downtime : données de base et règles.
          "downtime_settings", "downtime_lines", "downtime_points", "downtime_reasons", "downtime_reason_points", "downtime_shifts",
          "downtime_master_history", "downtime_point_periods",
          // V433 — Downtime : arrêts réels.
          "downtime_stops", "downtime_stop_segments", "downtime_stop_history", "downtime_point_checks",
          // V562 — Downtime : relevés de quart.
          "downtime_shift_records", "downtime_shift_revisions", "downtime_shift_frozen", "downtime_shift_history",
          // V564 — Downtime : signal de changement, une ligne par société.
          "downtime_signals",
          "approval_delegations", "approval_delegation_settings", // V617
          // V620 — réglages du CRM.
          "crm_settings",
          "crm_list_values", // V710 — listes du CRM par société
          "crm_customer_proposals", // V713 — clients proposés par le CRM
          "crm_cards", // V714 — carte de visite de chaque membre
          // V565 et V566 — Downtime : durées acceptées et rapports officiels.
          "downtime_stop_reviews", "downtime_reports", "downtime_report_versions", "downtime_report_shifts",
          // V340 — registre transverse des numérotations, pièces de stock numérotées.
          "numbering_document_types",
          // V362 — reprise des soldes d'ouverture du grand livre.
          "gl_opening_imports", "gl_opening_import_rows", "gl_entry_imports", "gl_entry_import_rows",
          // V363 — lettrage manuel du grand livre.
          "gl_letterings", "gl_lettering_lines", "gl_close_evidence", "gl_recurring_entries", "gl_recurring_runs", "tenant_journals", "gl_journal_source_rules",
          // V368 — déclarations de TVA gelées et paramètre TVA.
          "gl_vat_returns", "gl_vat_settings",
          // V369 — concordance des reprises fournisseurs.
          "gl_opening_settings",
          // V330 — reprise des dettes fournisseurs (BL-PRC-11).
          "ap_opening_batches",
          // V380 — paramètres de la production et leur journal (audit 47, PP-7).
          "production_settings", "production_settings_events",
          // V381 : ordres de fabrication
          "production_item_policies", "production_orders", "production_order_components", "production_order_operations",
          "production_order_confirmations", "production_order_movements", "production_order_events", "production_order_requests",
          "production_wip_runs", // V382
          "production_signals", // V556
          "stock_revaluations", // V551
          "stock_regularisations", // V570
          "stock_opening_batches", // V571
          "item_realisable_values", "stock_writedown_runs", "stock_writedown_lines", // V573
          "ap_price_variances", "stock_adjustment_reasons", // V574
          // V271–V308 — production (PP) : sites communs, nomenclatures, gammes, versions, ressources, prévisions, PDP ; module Production (V328).
          "core_sites", "core_site_events", "production_boms", "production_bom_lines", "production_bom_events", "production_bom_requests", "production_routings", "production_routing_operations", "production_routing_events", "production_routing_requests", "production_versions", "production_version_events", "production_version_requests", "production_resource_events", "production_resource_requests", "production_work_center_bindings", "production_forecasts", "production_forecast_lines", "production_demand_plans", "production_mps_releases", "production_mps_release_buckets",
          // V265 (ex-V230) — maintenance (EAM) : socle et maintenance corrective.
          "eam_settings", "eam_functional_locations", "eam_technical_objects", "eam_references", "eam_notifications", "eam_work_orders", "eam_work_order_operations", "eam_work_order_materials", "eam_work_order_issues", "eam_confirmations", "eam_events",
          // V266–V269 (ex-V231–V234) — maintenance : objets, gammes, préventif, planification, coûts.
          "eam_alerts", "eam_baseline_items", "eam_baselines", "eam_calendar_days", "eam_calendars", "eam_characteristics", "eam_class_characteristics", "eam_classes", "eam_equipment_bom", "eam_installations", "eam_maintenance_plans", "eam_measurements", "eam_measuring_points", "eam_object_values", "eam_order_requisitions", "eam_order_reschedules", "eam_plan_calls", "eam_plan_cycles", "eam_shutdowns", "eam_strategies", "eam_strategy_packages", "eam_task_list_checks", "eam_task_list_materials", "eam_task_list_operations", "eam_task_lists", "eam_work_centers", "eam_work_order_checks", "eam_work_order_services",
          // V443 — Maintenance E6 : équipes, cycles de rotation, rattachements datés.
          "eam_crews", "eam_crew_members", "eam_rotation_patterns",
          // V460 — Maintenance E3a : garanties fournisseur des équipements.
          "eam_warranties",
          "eam_warranty_claims",
          "eam_warranty_claim_lines",
          // V466 — Maintenance WM-1 : types d'avis, délais par priorité.
          "eam_notification_types", "eam_priority_delays",
          // V467 — Maintenance WM-2 : contrôles avant libération.
          "eam_release_checks",
          // V481 — Maintenance lot C : dispositions nommées des listes.
          "eam_list_layouts", "eam_list_layout_choices",
          // V485 — Maintenance : pièces d'un emplacement et composants d'un ensemble.
          "eam_object_bom",
          // V501 — Maintenance : relations logiques entre ordres.
          "eam_order_links", "eam_order_waits",
          // V523 — Maintenance : permis de travail et consignation.
          "eam_permit_settings", "eam_permit_types", "eam_permits", "eam_permit_locks",
          // V487 — Maintenance lot H : fiabilité.
          "eam_reliability_settings", "eam_criticality_assessments", "eam_critical_parts",
          // V210-V220: payroll MVP objects reviewed against the additive migrations.
          "hr_payroll_templates", "hr_payroll_template_revisions", "payroll_salary_advance_settings", "payroll_salary_advances", "payroll_salary_advance_recoveries", "payroll_salary_advance_limits", "hr_contract_settings", "hr_employee_contracts", "hr_exit_settings", "hr_exit_settlements",

          // V175 — ventilation analytique de la paie par salarié.
          "employee_analytics", "hr_import_runs", "hr_payroll_component_history",
          // V176 — règles d'affectation des lignes de relevé (préconfigurées par référentiel).
          "bank_statement_rule_defaults", "bank_statement_rules",
          // V167–V171 — référentiels du catalogue, import guidé et garde du matériel.
          "inventory_units", "inventory_categories", "inventory_item_series", "inventory_import_batches",
          "inventory_equipment", "inventory_equipment_events",
          // V162 — configurable subledger transfer.
          "gl_transfer_modules", "gl_transfer_sources", "gl_transfer_settings", "gl_transfer_links",
          // V161 — resumable company setup (existing companies retain their access).
          "company_setup",
          // V157 — réglages d'impression des pièces et états comptables.
          "gl_document_settings",
          // V149 — règles de paie versionnées et cotisations.
          "payroll_rule_versions", "payroll_contributions",
          // V150 — bases de calcul nommées.
          "payroll_bases",
          // V152 — absences, congés, heures supplémentaires.
          "hr_time_types", "hr_time_requests", "hr_leave_ledger",
          // V153 — calendrier des jours fériés.
          "hr_public_holidays",
          // V154 — paiement des salaires.
          "payroll_bank_file_profiles", "payroll_payment_batches", "payroll_payment_lines",
          // V155 — langues et formats.
          "languages", "supported_locales", "tenant_languages",
          // V142 — relances clients.
          "ar_dunning_events",
          // V141 — modèles et éditions de factures clients.
          "document_templates", "document_template_versions", "issued_documents",
          "fiscal_close_settings", "exchange_rates", "ap_supplier_advances", "fx_revaluation_runs", "landed_cost_types", "import_files", "import_file_orders", "import_file_costs", "import_file_allocations", "customs_tariffs", "currency_settings", "shipment_event_codes", "shipment_events", "import_settings", "import_file_transfers", "landed_cost_rules", "tracking_connections", "ap_withholding_settings", "attachment_settings", "attachment_categories", "document_attachments", "rfq_settings", "rfqs", "rfq_lines", "rfq_suppliers", "rfq_quotes", "rfq_awards", "annex_notes", "annex_note_groups", "annex_note_texts",
          "accounting_frameworks",
          "accounting_framework_accounts",
          "posting_roles",
          "accounting_framework_role_defaults",
          "tenant_accounting_settings",
          "tenant_posting_accounts",
          // V19 — axes analytiques.
          "analytic_axes",
          "analytic_values",
          "analytic_rules",
          "analytic_defaults",
          "ar_invoice_analytics",
          "journal_line_analytics",
          // V21 — lignes de facture et codes TVA.
          "tax_codes",
          "ar_invoice_lines",
          // V22 — numérotation des factures.
          "document_counters",
          // V23 — rôles centralisés.
          "erp_permission_catalog",
          "erp_system_roles",
          "erp_system_role_permissions",
          "erp_role_permissions",
          "erp_authorization_audit",
          // V31 — invitations à rejoindre une société.
          "tenant_invitations",
          // V33 — calendrier fiscal central.
          "fiscal_modules",
          "fiscal_years",
          "fiscal_periods",
          "fiscal_calendar_audit",
          // V38 — journaux, lots et compteurs de pièces.
          "accounting_journals",
          "journal_batches",
          "journal_piece_counters",
          // V40 — séries de numérotation des pièces de vente.
          "sales_numbering_series",
          // V41 — file d'approbation des factures fournisseurs.
          "ap_invoice_approvals",
          // V45 — avoirs clients.
          "ar_credit_notes",
          "ar_credit_note_lines",
          // V49 — acomptes, remboursements et lettrage clients.
          "ar_customer_advances",
          "ar_customer_refunds",
          "ar_letterings",
          "ar_lettering_counters",
          // V50 — retours clients.
          "customer_returns",
          "customer_return_lines",
          // V52 — retours et avoirs fournisseurs.
          "ap_credit_notes",
          "supplier_returns",
          "supplier_return_lines",
          // V54 — réapprovisionnement.
          "supplier_items",
          "item_replenishment_rules",
          "replenishment_proposals",
          // V56 — fiche fournisseur et suivi des commandes.
          "supplier_change_log",
          "purchase_order_followup_log",
          // V60 — référentiel SYSCOHADA.
          "syscohada_reference_accounts",
          "syscohada_keyword_hints",
          // V62 — plans comptables et attributs de compte.
          "charts",
          "gl_account_attribute_definitions",
          "gl_account_history",
          // V63 — états par rubriques, paramètres de paie.
          "report_layouts",
          "report_lines",
          "report_line_rules",
          "tenant_report_line_accounts",
          "hr_payroll_settings",
          // V80 — audit indépendant du cycle de paie.
          "payroll_run_audit",
          // V64 — référentiels versionnés et règles de qualité.
          "framework_versions",
          "framework_reference_accounts",
          "framework_keyword_hints",
          "framework_role_expectations",
          "framework_quality_rules",
          "tenant_quality_rules",
          // V65 — import guidé du plan comptable.
          "chart_import_settings",
          "import_profiles",
          "chart_import_runs",
          "chart_import_rows",
          // V66 — correspondances et plans secondaires.
          "secondary_chart_accounts",
          "chart_mappings",
          "chart_mapping_lines",
          // V67 — migration du plan opérationnel.
          "chart_migrations",
          // V72 — factures fournisseurs à lignes, factures non parvenues.
          "ap_invoice_lines",
          "grni_ledger",
          // V73 — contrôle budgétaire.
          "budget_settings",
          "budget_revisions",
          // V75 — immobilisations.
          "asset_settings",
          "depreciation_runs",
          // V77 — imputation analytique des pièces d'achat.
          "purchase_requisition_analytics",
          "purchase_order_analytics",
          "ap_invoice_analytics",
          // V78 — sections par ligne, prévisions saisies.
          "requisition_line_analytics",
          "po_line_analytics",
          "ap_invoice_line_analytics",
          "budget_forecasts",
          "budget_forecast_lines",
          // V79 — scénarios de budget.
          "budget_scenarios",
          // V82-V91 — mouvements RH, rubriques de paie et campagnes d'inventaire.
          "employee_movement_audit", "employee_movements", "hr_employee_payroll_components",
          "hr_movement_references", "hr_payroll_components", "payroll_component_lines",
          "payroll_run_prechecks", "payroll_run_variables", "inventory_campaign_lines", "inventory_campaigns",
          // V93/V94/V96 — recomptages, journal des comptages, événements et règles du tournant.
          "inventory_campaign_count_log", "inventory_campaign_recounts",
          "inventory_campaign_events", "inventory_cycle_policies",
          // V95 — configuration de matricules par société.
          "hr_employee_number_settings",
          // V105 — jeux de comptes par client, fournisseur et article.
          "posting_role_set_kinds", "posting_account_sets", "posting_account_set_lines", "posting_settings",
          // V106 — contrôles du grand livre.
          "gl_control_settings", "gl_control_reviews",
          // V109 — notes de frais.
          "expense_categories", "expense_settings", "expense_approval_thresholds", "expense_report_approvals",
          // V111 — projets.
          "project_settings", "project_budget_lines",
          // V112 — barèmes et avances des notes de frais.
          "expense_rates", "expense_advances", "expense_advance_movements",
          // V207, V224 — acquisitions et historique des mouvements d'immobilisations.
          "asset_acquisition_events", "asset_movement_events",
          // V455 — journal des cessions annulées.
          "asset_disposal_cancellations",
          // V634 — coût réduit par un avoir fournisseur.
          "asset_cost_adjustments",
          // V456 — paramètres comptables de la paie.
          "payroll_ledger_settings", "payroll_declaration_payments",
          // V470 — journal des annulations des notes de frais.
          "expense_cancellations",
          // V492 — lots de saisie des factures clients.
          "ar_invoice_batches",
          // V495 — lots de saisie des écritures manuelles.
          "gl_entry_batches",
          // V511 — crédits fournisseurs.
          "ap_credit_note_lines", "ap_supplier_refunds",
          // V513 — lots de saisie des factures fournisseurs.
          "ap_invoice_batches",
          // V515 — rapprochements groupés ; V518 — lignes d'un mouvement ; V519 — arrêtés de caisse.
          "bank_matches", "bank_transaction_lines", "cash_counts",
          // V531, V532 — numérotation des comptes généraux.
          "gl_account_code_settings", "gl_code_completions",
          // V543 — reprise des créances clients ; V544 — TVA exigible à l'encaissement.
          "ar_opening_batches", "gl_vat_exigibility",
          // V113 — conformité et risques.
          "risk_settings", "risk_categories", "risk_actions", "risk_control_links", "compliance_settings", "compliance_issues");

  private static final Set<String> FONCTIONS_AJOUTEES =
      Set.of(
          "po_line_credited", "po_unlinked_invoiced", // V814 : quantité créditée, montant facturé hors lignes liées
          "numbering_floor", "ai_cashflow_inputs", // V816 — premier numéro libre d'une période
          // V760, V763 — stocks protégés, stock utilisable et seuil unique.
          "can_read_quantities_and_costs", "correct_stock_batch", "follow_replenishment_rule", "guard_registered_units",
          "inventory_campaign_results", "item_abc_classes", "stock_levels", "stock_unusable",
          // V660 — portail fournisseur.
          "purchase_portal_settings_read", "purchase_portal_settings_save", "purchase_portal_access_read", "purchase_portal_invite", "purchase_portal_revoke", "purchase_portal_decide", "purchase_portal_invited", "purchase_portal_code", "purchase_portal_open", "purchase_portal_call", "purchase_portal_document",
          // V690 à V695 — réceptions non facturées, frais d'import, cours de réception (audit 85).
          "purchase_receipts_uninvoiced", "procurement_ledger_reconciliation", "import_cost_duplicates", "resolve_import_cost_duplicate", "allocate_import_adjustments", "import_costs_from_ap_credit_note", "import_files_to_allocate", "guard_receipt_cost", "freeze_receipt_cost", "po_line_receipt_cost", "purchase_document_entries",
          // V656 — suivi automatique des conteneurs.
          "shipment_tracking_options", "shipment_tracking_source_save", "shipment_tracking_start", "shipment_tracking_stop", "shipment_tracking_refresh", "shipment_tracking_claim", "shipment_tracking_store",
          // V653 à V655 — contrats fournisseurs et évaluation.
          "purchase_contract_save", "purchase_contract_submit", "purchase_contract_decide", "purchase_contract_close", "purchase_contract_delete", "purchase_supplier_opinion_add", "purchase_supplier_scores",
          // V650 à V652 — douane par article, unités d'achat, commande par courriel.
          "customs_duty_rate", "import_file_customs_lines", "import_file_customs", "set_import_line_customs", "estimate_import_duties", "is_email_address", "purchase_email_settings_read", "purchase_email_settings_save", "purchase_order_email_draft", "purchase_order_email_prepare", "purchase_order_email_claim", "purchase_order_email_finish",
          // V625 à V628 — échéances, escompte, propositions de paiement, fichier bancaire.
          "ap_invoice_build_installments", "save_ap_payment_term", "guard_ap_discount_setting", "guard_payment_separation", "guard_ap_payment_reservation", "create_ap_payment_proposal", "set_ap_payment_proposal_line", "ap_payment_proposal_action", "save_ap_transfer_format", "generate_ap_payment_file", "ap_transfer_order", "record_ap_transfer_results",
          // V680 — nom et adresse des utilisateurs, pour l'administrateur.
          "member_emails", "set_member_name",
          // V620, V621 — réglages du CRM, affaires lues avec montants masqués, réouverture.
          "crm_settings_get", "crm_settings_save", "crm_opportunities_read", "crm_opportunity_save", "crm_opportunities_bulk", "crm_opportunity_reopen",
          "crm_list_defaults", "crm_list_rows", "crm_lists_get", "crm_list_save", // V710
          "crm_customer_propose", "crm_customer_proposals_read", "crm_customer_decide", "crm_contacts_merge", "crm_contact_anonymize", // V713
          "crm_card_read", "crm_card_save", // V714
          // V600 — totaux du tableau de bord et du cockpit, additionnés par la base.
          "pilotage_totals",
          // V575 — fonctionnalités activables et notes personnelles (tables dans des schémas fermés).
          "request_capability_activation", "decide_capability_request", "withdraw_capability_request", "set_capability_state",
          "capability_overview", "my_capabilities", "smart_notes_list", "smart_note_save", "smart_note_delete",
          // V576 — historique personnel de la calculatrice.
          "smart_calculations_list", "smart_calculation_add", "smart_calculations_clear",
          // V333 — part d'une ligne de demande reprise par des commandes (pré-engagement sans double compte).
          "requisition_sourced_amount",
          // V347 — inventaire par emplacement.
          "apply_campaign_bin_counts", "inventory_campaign_save_bin_counts",
          "create_stock_adjustment_in_unit", "item_unit_to_base", "item_units_save", "stamp_stock_movement_entry_unit", "transfer_stock_in_unit",
          "check_availability_on_sales_order", "check_availability_on_work_order", "stock_reservation",
          // V370 — pièces d'achat numérotées par la base.
          "assign_purchase_document_number",
          // V371 — emplacement sur réceptions et livraisons.
          "guard_gr_line_bin",
          // V372 — sites.
          "guard_warehouse_site", "guard_site",
          // V374 — codes articles structurés.
          "guard_item_series_format", "inventory_series_allocate",
          // V346 — types de stock.
          "apply_stock_movement_types", "change_stock_type", "scrap_restricted_stock",
          // V344 — numéros de série.
          "apply_stock_movement_serials", "serial_equipment_on_receipt",
          // V343 — lots et péremption.
          "apply_stock_movement_batches", "guard_item_tracking", "guard_stock_batch", "stock_batch_post",
          // V342 — emplacements dans les dépôts.
          "apply_stock_movement_bins", "guard_warehouse_bin", "guard_warehouse_bin_management", "stock_bin_post", "transfer_between_bins",
          // V341 — structures de codification des postes techniques.
          "apply_location_structure", "code_mask_level", "guard_code_structure",
          // V340 — registre transverse des numérotations, pièces de stock numérotées.
          "assign_stock_document_number",
          // V330 — reprise des dettes fournisseurs, sans écriture.
          "guard_ap_opening_invoice", "import_ap_opening_balances", "cancel_ap_opening_batch",
          // V380 — point d'entrée des paramètres de la production.
          "production_settings",
          "request_company_dump", "request_company_load", "decide_company_load", "cancel_backup_request", "backup_overview", // V413
          "production_order", // V381
          "check_availability_on_production_order", // V384
          "procurement_recall", "ap_invoice_recall", // V615
          "po_line_open", "close_purchase_order", "reopen_purchase_order", // V618
          "landed_cost_estimate", "supplier_overview", // V623
          "mfa_status", "mfa_generate_recovery_codes", "mfa_use_recovery_code", "mfa_disable", "mfa_admin_reset", "security_settings", "set_mfa_policy", // V701
          "session_touch", "account_sessions", "account_close_sessions", "member_suspend", "member_reactivate", "member_close_sessions", "set_idle_timeout", "set_security_alerts", "security_log", "guard_role_assignment_update", // V702
          "enterprise_connections", "enterprise_connection_create", "enterprise_connection_delete", // V720
          "enterprise_connection_enable", "enterprise_members", // V740
          "sso_read", "sso_choices", "sso_user", "sso_save", "sso_tested", "sso_link", "sso_provision", "sso_session", "sso_own", "enterprise_member_release", // V780
          "sso_use", // V800
          "passkey_read", "passkey_ids", "passkey_add", "passkey_use", "passkey_session", "passkey_status", "passkey_rename", "passkey_remove", "set_passkey_policy", // V810
          "reveal_supplier_account", "create_approval_delegation", "revoke_approval_delegation", "my_delegated_approvals", // V616 et V617
          "guard_document_author", "guard_approval_separation", "seed_ap_general_settings", "ap_invoice_waive_match", "guard_bank_dual_control", // V610 à V613
          "ap_settlement_method", "ap_default_settlement_method", "sync_ap_default_payment_method", // V614
          "revalue_receipt_layers", // V551
          "stock_account_values", "stock_permanent_at", "stock_account_reconciliation", "guard_stock_accounting_mode",
          "preview_stock_accounting_mode", "set_stock_accounting_mode", // V570
          "guard_stock_opening_account", "preview_stock_opening", "import_stock_opening", "cancel_stock_opening_batch", // V571
          "guard_item_valuation_method", "apply_company_valuation_method", // V572
          "guard_item_transit_value", "stock_closing_entry_missing", "preview_stock_closing_entry", "post_stock_closing_entry", // V573
          "preview_stock_writedown", "post_stock_writedown", "save_item_realisable_values", // V573
          "guard_stock_adjustment_reason", "guard_default_stock_reasons", "default_stock_movement_reason", // V574
          "assign_stock_posting_seq", "assign_import_allocation_seq", "guard_backdated_stock_movement", "inventory_month_end_replay", // V553
          "production_close_issues", "production_close_mode", // V552
          // V271–V308 — points d'entrée de la production (PP) et déclencheurs de copie des liens.
          "production_bom", "production_bom_structure", "production_routing", "production_version", "production_resources", "production_forecast",
          "pp_copy_child_link", "pp_preserve_links", "pp_validate_children",
          // V265 (ex-V230) — point d'entrée unique de la maintenance (les outils sont dans qerp_module_internal).
          "maintenance",
          // V402 — section de l'ordre recopiée sur la ligne de demande d'achat.
          "eam_requisition_line_section", "eam_default_order_section",
          // V210-V220: payroll MVP objects reviewed against the additive migrations.
          "cancel_payroll_salary_advance", "decide_payroll_salary_advance", "get_hr_contract_settings", "get_hr_payroll_settings", "get_payroll_salary_advance_settings", "import_hr_employee_updates", "list_hr_employee_contracts", "list_hr_payroll_templates", "list_payroll_lines", "list_payroll_register", "list_payroll_run_variables", "list_payroll_runs", "payroll_calculation_is_stale", "payroll_preparation", "payroll_run_identity_snapshots", "payroll_salary_advance_list", "payroll_salary_advance_pay", "payroll_variable_applies", "prepare_hr_payroll_template", "prepare_payroll_variables", "preview_payroll_posting", "propose_payroll_salary_advance_recovery", "record_hr_employee_contract", "request_payroll_salary_advance", "save_hr_payroll_template", "save_payroll_rule_version_with_source", "set_hr_contract_reminder_days", "get_hr_exit_settings", "set_hr_exit_settings", "confirm_hr_exit_settings", "hr_exit_settlement_preview", "prepare_hr_exit_settlement", "cancel_hr_exit_settlement", "list_hr_exit_settlements", "set_payroll_salary_advance_component", "simulate_hr_employee_updates",
          // V264 — import du plan : codes complétés de zéros, rattachement des rôles, correction groupée.
          "account_code_root", "account_code_is_ancestor", "gl_account_referenced", "chart_import_remap_roles", "update_chart_import_rows",
          // V262 — plafond et annulation des avances sur salaire.
          "set_payroll_salary_advance_limit", "reverse_payroll_salary_advance", "payroll_salary_advance_exposure", "assert_payroll_salary_advance_cap",

          // V175 — ventilation analytique du salarié (lecture, remplacement).
          "get_employee_analytics", "set_employee_analytics", "simulate_hr_employee_import", "log_hr_payroll_component_change", "payroll_employee_year_to_date", "set_payroll_ytd_start_month", "payroll_employee_payable_balances", "payroll_declaration", "payroll_run_job_titles",
          // V176 — règles d'affectation des lignes de relevé.
          "guard_bank_statement_rule", "bank_rule_text", "ensure_bank_statement_rules", "bank_statement_rule_matches", "apply_bank_statement_rules",
          // V167 — catalogue.
          "inventory_seed_catalog", "inventory_guard_catalog_prices", "inventory_catalog_item_used",
          "inventory_catalog_label", "inventory_catalog_item_guard", "inventory_catalog_line_item_guard",
          "inventory_catalog_reopen_requisition", "inventory_catalog_campaign_item_guard",
          "inventory_catalog_save", "inventory_catalog",
          // V168 — import du catalogue.
          "inventory_import_trim", "inventory_import_decimal", "inventory_import_error",
          "inventory_import_prepare_row", "inventory_import_check_batch", "inventory_import",
          // V169–V171 — prix, brouillons, réapprovisionnement et matériel.
          "document_item_tenant", "document_item_page", "resolve_item_price", "inherit_document_item_price",
          "check_document_price_currency", "save_document_draft", "stock_planning_reservations", "stock_expected_production", // V558
          "resolve_replenishment_proposal_price", "inventory_equipment",
          // V172 — lectures Sales déléguées et vérification des liens CRM historiques.
          "review_crm_conversion_link", "crm_opportunity_quote", "crm_converted_quotations", "ar_advance_order_options",
          // V166 — depot locks, traceable transfers, receipt layers and historical inventory closes.
          "lock_inventory_scope", "inventory_transfer_pair", "capitalize_inventory_receipt_layers", "inventory_month_end_snapshot", "resolve_inventory_outbound_warehouse",
          // V164 — validation des prévisions avant chaque écriture.
          "validate_cashflow_forecast",
          // V163 — consolidation fails closed when an accessible selected source has dormant financial modules.
          "require_consolidated_company_modules",
          // V162 — configurable subledger transfer (existing accounting functions retain their names).
          "gl_transfer_setting_for", "gl_transfer_deferred", "guard_gl_transfer_settings", "next_piece_number",
          "period_batch", "defer_gl_transfer", "gl_transfer_preview", "create_gl_batch",
          "guard_gl_pending_close", "require_gl_transfer_access", "gl_transfer_configuration", "save_gl_transfer_configuration",
          "gl_transfer_snapshot", "transfer_gl_snapshot", "gl_transfer_candidates", "gl_transfer_origins",
          // V161 — session-scoped setup, canonical modules and atomic activation.
          "company_module_catalog", "canonical_company_module", "seed_company_setup", "company_setup_state",
          "save_company_setup_step", "finish_company_setup", "company_module_active", "preview_module_activation",
          "activate_module_group", "deactivate_company_module", "company_resource_module", "require_company_module",
          // V160 — devise du fournisseur par défaut = devise de la société.
          "default_supplier_currency",
          "set_erp_role_permissions",
          "can_access_alert_module",
          // V142 — relances clients.
          "guard_ar_dunning_event_update", "ar_dunning_candidates", "prepare_ar_dunning_event", "claim_ar_dunning_event", "finish_ar_dunning_event",
          // V143/V144 — bons de commande et modèle par défaut.
          "document_po_template_html", "install_purchase_order_templates", "document_purchase_order_snapshot",
          "request_purchase_order_edition", "set_default_document_template",
          // V148 — paie au prorata des jours de présence.
          "payroll_day_weight", "payroll_presence_segments",
          // V149 — règles de paie versionnées, cotisations, abattement, charges de famille.
          "guard_payroll_rule_version", "guard_payroll_contribution", "payroll_tenant_currency", "payroll_round",
          "payroll_tax_bands_valid", "payroll_rule_version_issues", "payroll_effective_rules", "list_payroll_rule_versions",
          "save_payroll_rule_version", "validate_payroll_rule_version", "archive_payroll_rule_version", "delete_payroll_rule_version",
          // V150 — ordre de calcul, bases, formule contrôlée, barème.
          "payroll_formula_rpn", "payroll_formula_eval", "payroll_formula_refs", "payroll_formula_try",
          "payroll_scale_valid", "payroll_scale_value", "payroll_dependency_issues", "list_payroll_bases", "save_payroll_base",
          // V151 — contrepassation et régularisation des cycles de paie.
          "payroll_generate_core", "payroll_apply_regularization", "create_payroll_regularization", "reverse_payroll_run",
          // V152 — temps, absences et congés.
          "reject_hr_leave_ledger_change", "hr_time_days", "hr_leave_balance", "save_hr_time_type", "list_hr_time_types",
          "submit_hr_time_request", "decide_hr_time_request", "cancel_hr_time_request", "list_hr_time_requests", "accrue_hr_leave",
          "adjust_hr_leave_balance", "list_hr_leave_balances", "transfer_hr_time_to_payroll",
          // V153 — fériés, acquisition automatique, libre-service.
          "hr_holiday_dates", "list_hr_public_holidays", "save_hr_public_holiday", "delete_hr_public_holiday", "hr_time_quantity",
          "hr_employee_state_internal", "hr_employee_presence_days", "hr_leave_accrue_month", "hr_leave_accrue_due",
          "hr_time_request_create", "hr_time_request_approve", "set_hr_employee_self_service", "list_hr_self_service_links",
          "hr_my_employee_id", "my_hr_self_service", "hr_manager_pending", "submit_my_time_request", "cancel_my_time_request",
          // V154 — virements de salaires.
          "save_payroll_bank_file_profile", "create_payroll_payment_batch", "approve_payroll_payment_batch", "cancel_payroll_payment_batch",
          "payroll_file_value", "generate_payroll_payment_file", "record_payroll_payment_results", "list_payroll_payment_batches",
          "payroll_run_payment_status",
          // V157 — balance à six colonnes, grand livre par période, réglages d'impression.
          "gl_balance", "gl_ledger", "gl_signature_labels_ok", "gl_document_setting",
          // V155 — langues et formats.
          "document_format_number", "document_format_amount", "document_format_quantity", "document_format_date",
          "document_words_fr_100", "document_words_fr_1000", "document_words_fr", "document_amount_in_words", "document_invoice_block",
          "guard_source_language", "guard_tenant_language_settings", "guard_profile_language", "is_known_timezone",
          "language_allowed", "my_language_context", "set_my_language_preferences", "set_company_language_settings",
          // V145 — façade de service des relances cloud.
          "dunning_actor_tenant", "ar_dunning_candidates_actor", "ar_dunning_history_actor",
          "prepare_ar_dunning_event_actor", "claim_ar_dunning_event_actor", "finish_ar_dunning_event_actor",
          // V141 — modèles et éditions de factures clients.
          "guard_document_template_version", "guard_issued_document", "document_hash", "document_html_escape",
          "document_template_interpolate", "document_template_html", "document_actor_tenant", "document_invoice_snapshot",
          "document_worker_job", "document_render_snapshot", "save_document_template", "publish_document_template",
          "request_document_edition", "retry_document_edition", "claim_document_edition", "complete_document_edition", "fail_document_edition",
          // V121 — clôture d'exercice.
          "fiscal_year_management_balances", "fiscal_year_close_preview", "fiscal_year_opening_balances", "cash_flow_line_of", "cash_flow_details", "cash_flow_cash_balance", "cash_flow_compute", "annex_note_lines", "exchange_rate_at", "ap_invoice_currency", "ap_invoice_currency_lines", "ap_invoice_fx_outstanding", "payment_currency", "ar_invoice_currency", "ar_invoice_currency_lines", "ar_invoice_fx_outstanding", "commercial_document_currency", "commercial_document_currency_lines", "record_supplier_advance", "apply_supplier_advance", "fx_revaluation_items", "post_fx_revaluation", "import_file_defaults", "guard_import_file_children", "customs_estimate", "import_file_received_lines", "allocate_import_costs", "import_reference_rates", "shipment_event_effects", "import_file_initial_eta", "shipment_timeline", "import_shipment_events", "create_import_file_from_po", "warehouse_stock_role", "next_import_file_number", "create_transport_po", "stock_reclass_entry", "import_file_transit_transfer", "apply_landed_cost_rules", "set_tracking_connection", "dcsa_event_code", "ingest_tracking_events", "import_costs_from_ap_invoice", "receive_import_file", "ap_invoice_withholding", "payment_withholding", "withholding_account", "withholding_statement", "withholding_setting", "attachment_setting", "attachment_doc_info", "attachment_doc_in_my_tenant", "ensure_attachment_categories", "register_attachment", "delete_attachment", "assert_required_attachments", "rfq_setting", "rfq_require", "create_rfq", "rfq_set_suppliers", "rfq_send", "record_rfq_quote", "award_rfq", "rfq_cancel", "guard_item_type", "guard_replenishment_item_type", "non_stock_item_movement", "service_acceptance_check", "guard_non_stock_location",
          // V120 — piste d'audit chaînée en SHA-256.
          "gl_audit_chain_breaks", "gl_audit_hash", "guard_gl_audit_log",
          // V118 — temps réel sur site.
          "realtime_notify_change",
          "is_tenant_admin",
          "posting_account",
          "posting_roles_label",
          "apply_accounting_framework_to",
          "apply_accounting_framework",
          "tenant_has_any_role",
          "guard_journal_line_analytics",
          "guard_ar_invoice_analytics",
          "enforce_analytics",
          "guard_analytic_value_hierarchy",
          "guard_tax_code",
          "compute_ar_invoice_line",
          "sum_ar_invoice_lines",
          "impute_ar_revenue_line",
          "next_document_number",
          "assign_ar_invoice_number",
          "has_permission",
          "seed_tenant_system_roles",
          "on_tenant_seed_system_roles",
          "guard_system_roles",
          "guard_profile_tenant",
          "audit_authorizations",
          "guard_role_assignments",
          "guard_role_in_use",
          // V95 — import salariés, numérotation et actions groupées configurables.
          "create_employee_movements_bulk", "import_hr_employees", "list_hr_employee_number_settings",
          "next_hr_employee_number", "save_hr_employee_number_settings",
          "my_access",
          // V31 — rôles des modules écrits dans la matrice ; invitations.
          "module_role_tenant",
          "module_role_held",
          "module_role_set",
          "create_tenant_invitation",
          "revoke_tenant_invitation",
          // V33 — calendrier fiscal central.
          "fiscal_module_label",
          "assert_fiscal_period_open",
          "enforce_fiscal_period",
          "fiscal_period_set",
          "set_period_status",
          "fiscal_generate_periods",
          "create_fiscal_year",
          "open_fiscal_year",
          "close_fiscal_year",
          "guard_goods_receipt",
          "guard_gr_lines",
          "record_settlement",
          "guard_invoice_origin",
          "ap_invoice_journal_entry",
          "journal_for_source",
          "assign_journal_batch",
          "procurement_doc",
          "procurement_set_status",
          "procurement_submit",
          "procurement_cancel",
          "guard_procurement_document",
          "guard_procurement_lines",
          "next_sales_document_number",
          "assign_sales_document_number",
          "create_sales_quotation",
          "create_sales_order",
          "ap_invoice_for_caller",
          "ap_invoice_submit",
          "ap_invoice_decide",
          "guard_ap_invoice_lifecycle",
          // V42 — ventes et clients : règlements, facture client, livraison.
          "guard_payment",
          "reverse_settlement",
          "guard_ar_invoice_lifecycle",
          "guard_ar_invoice_lines",
          "draft_invoice_from_delivery",
          // V43 — pièces commerciales complètes (TVA et remise par ligne, crédit bloquant).
          "sales_line_tax_rate",
          "sales_check_lines",
          "customer_credit_exposure",
          // V44 — commande depuis les lignes d'un devis.
          "create_sales_order_from_quote",
          // V45 — avoirs clients.
          "create_ar_credit_note",
          // V46 — modifier / supprimer devis et commandes non engagés.
          "update_sales_quotation",
          "delete_sales_quotation",
          "update_sales_order",
          "delete_sales_order",
          // V47 — identité légale de la société.
          "set_company_identity",
          // V49 — acomptes, crédits et lettrage clients.
          "post_two_line_entry",
          "require_posting_account",
          "record_customer_advance",
          "apply_customer_credit",
          "refund_customer_credit",
          "lettering_code_of",
          "letter_ar_invoice",
          "on_ar_invoice_lettering",
          // V50 — retours clients.
          "create_customer_return",
          // V635 — en-cours de production face au grand livre.
          "production_ledger_reconciliation",
          "production_order_entries", // V636
          // V633 — livraison créditée libérée, retours sans avoir.
          "release_delivery_on_full_credit",
          "sales_returns_without_credit",
          "credit_customer_return",
          "release_delivery_on_draft_delete",
          // V52 — retours et avoirs fournisseurs.
          "po_line_returned",
          "create_ap_credit_note",
          "credit_supplier_return",
          "create_supplier_return",
          // V53 — stocks sécurisés.
          "guard_item_stock_fields",
          "guard_inventory_count",
          "stock_item_of_tenant",
          "create_stock_adjustment",
          // V54 — réapprovisionnement.
          "replenishment_target_ok",
          "replenishment_quantity",
          "generate_replenishment_proposals",
          "convert_replenishment_proposals",
          "dismiss_replenishment_proposal",
          // V55 — isolation stricte des sociétés.
          "assert_same_tenant",
          "install_tenant_isolation_triggers",
          // V56 — fiche fournisseur et suivi des commandes.
          "guard_supplier_bank",
          "log_supplier_changes",
          "verify_supplier_bank_details",
          "guard_supplier_bank_payment",
          "default_po_dates",
          "po_followup_target",
          "acknowledge_purchase_order",
          "reschedule_purchase_order",
          // V57 — achats paramétrables.
          "procurement_setting",
          // V58 — ventes et comptes clients paramétrables.
          "sales_setting",
          "ar_setting",
          // V60 — plan comptable SYSCOHADA.
          "guard_gl_account",
          "guard_journal_line_account",
          "normalize_account_label",
          "labels_compatible",
          "syscohada_reference_of",
          "chart_of_accounts_issues",
          "require_chart_right",
          "replace_gl_account",
          "create_syscohada_headings",
          "link_gl_account_parents",
          "reclassify_gl_account_balance",
          // V62 — plans comptables et attributs de compte.
          "operational_chart_id",
          "default_gl_account_fields",
          "log_gl_account_changes",
          // V63 — états par rubriques.
          "report_line_of_account",
          "report_compute",
          "financial_statement",
          // V64 — moteur de qualité générique.
          "chart_framework",
          "quality_rule_severity",
          "framework_reference_of",
          // V65 — import guidé du plan comptable.
          "chart_import_setting",
          "import_account_type",
          "chart_import_check",
          "chart_import_run_for",
          "prepare_chart_import",
          "update_chart_import_row",
          "validate_chart_import",
          "cancel_chart_import",
          // V66 — correspondances et plans secondaires.
          "create_secondary_chart",
          "mapping_target",
          "mapping_for",
          "create_chart_mapping",
          "propose_chart_mapping",
          "set_chart_mapping_lines",
          "decide_chart_mapping_lines",
          "compare_chart_mapping",
          "validate_chart_mapping",
          "archive_chart_mapping",
          "mapped_trial_balance",
          // V67 — migration du plan opérationnel.
          "chart_migration_plan",
          "chart_migration_mapping",
          "chart_migration_plan_json",
          "simulate_chart_migration",
          "apply_chart_migration",
          "cancel_chart_migration",
          // V69 — import des correspondances.
          "import_chart_mapping_lines",
          // V70 — trésorerie reliée aux règlements.
          "treasury_require_account",
          "treasury_kind_for_method",
          "treasury_role_for_method",
          "resolve_treasury_account",
          "treasury_gl_account",
          "record_treasury_line",
          "refresh_bank_account_balance",
          "guard_bank_account",
          "set_default_treasury_account",
          "assign_payment_treasury",
          "payment_treasury_line",
          "guard_bank_statement_line",
          "guard_bank_reconciliation",
          "record_treasury_movement",
          "transfer_between_treasury_accounts",
          // V71 — relevés et rapprochement bancaire.
          "auto_match_statement",
          "import_bank_statement",
          "cancel_bank_statement",
          "post_statement_line",
          "prepare_bank_reconciliation",
          "validate_bank_reconciliation",
          // V72 — factures fournisseurs à lignes, factures non parvenues.
          "post_two_line_entry_as",
          "compute_ap_invoice_line",
          "sync_ap_invoice_totals",
          "po_line_received",
          "po_line_invoiced",
          "grni_open",
          "on_gr_grni",
          "on_supplier_return_grni",
          "ap_po_lines_to_invoice",
          // V73 — contrôle budgétaire.
          "budget_setting",
          "guard_budget",
          "guard_budget_line",
          "refresh_budget_total",
          "budget_for",
          "budget_submit",
          "budget_approve",
          "budget_reject",
          "budget_close",
          "budget_revise_line",
          "budget_actual",
          "budget_committed",
          "budget_availability",
          "budget_status",
          "check_budget_on_po",
          "budget_override_po",
          "check_budget_on_ap_invoice",
          // V75 — immobilisations.
          "asset_setting",
          "guard_asset_category",
          "guard_asset",
          "refresh_asset_depreciation",
          "asset_depreciation_amount",
          "run_depreciation",
          "reverse_last_depreciation",
          "dispose_asset",
          // V77 — pré-engagement et budgets par section.
          "guard_document_analytics",
          "document_analytic_values",
          "copy_requisition_analytics",
          "copy_po_analytics_to_ap_invoice",
          "impute_entry_analytics",
          "analytic_value_scope",
          "budget_precommitted",
          "budget_monthly_actual",
          "check_budget_on_pr",
          "budget_override_document",
          // V78.
          "guard_line_analytics",
          "analytic_key",
          "line_effective_analytics",
          "document_all_values",
          "document_amount_in_scope",
          "impute_line_analytics",
          "copy_po_line_analytics_to_ap_line",
          "guard_budget_forecast",
          "guard_budget_forecast_line",
          "budget_forecast_publish",
          "budget_import_resolve",
          "import_budget_lines",
          "import_budget_forecast_lines",
          "budget_revision_decide",
          // V79.
          "budget_account_ok",
          "ensure_budget_scenarios",
          "guard_budget_scenario",
          "budget_prior_year_monthly",
          // V101 — isolation des fonctions à paramètre société.
          "caller_tenant_matches",
          // V102 — référentiels RH (contrat, service, poste).
          "hr_reference_code",
          "hr_resolve_reference",
          "hr_reference_label",
          "guard_employee_references",
          "guard_employee_movement_values",
          "payroll_line_department_label",
          // V103 — séparation des fonctions de paie.
          "stamp_payroll_run_creator",
          // V104 — écritures directes de paie fermées.
          "guard_payroll_run_direct_write",
          "guard_payroll_line_direct_write",
          "guard_payroll_rules_confirmation",
          // V80 — règles de paie par pays.
          "payroll_rules_valid",
          "compute_progressive_payroll_tax",
          "guard_hr_payroll_settings",
          "confirm_payroll_rules",
          "audit_payroll_run_change",
          // V81-V95 — API RH, mouvements, paie détaillée, isolement, inventaire et import RH.
          "approve_employee_movement", "compute_payroll_line_at", "create_employee_movement",
          "create_payroll_run", "create_payroll_run_variable", "decide_payroll_run_variable",
          "guard_campaign_stock_movement", "guard_employee_movement_references", "hr_employee_state_at",
          "inventory_campaign", "list_employee_movements", "list_hr_employee_payroll_components",
          "list_hr_employees", "list_hr_movement_references", "list_hr_payroll_components",
          "precheck_payroll_run", "prevent_payroll_precheck_mutation", "reject_employee_movement",
          "reject_employee_movement_audit_change", "save_hr_employee", "save_hr_employee_payroll_component",
          "save_hr_movement_reference", "save_hr_payroll_component",
          // V91/V93/V94 — périmètre, contrôle et catalogue des inventaires physiques.
          "inventory_campaign_open_items", "inventory_campaign_capture_cost", "inventory_campaign_log_count",
          "inventory_campaign_policy", "inventory_campaign_variances", "inventory_campaign_control",
          "inventory_campaign_numbering", "inventory_campaign_assign_reference", "inventory_campaign_keep_reference",
          "inventory_campaign_log_transition", "inventory_campaign_timeline", "inventory_campaign_save_counts",
          "inventory_campaign_catalog", "inventory_campaign_preview",
          // V96 — classement et planification du tournant ABC.
          "inventory_cycle_analysis", "inventory_cycle_policy", "inventory_cycle_prepare", "inventory_cycle_ranked_items",
          // V98 — résolution du compte de comptabilisation d'une rubrique de paie.
          "hr_component_posting_account",
          // V100 — les gains de campagne n'ajoutent pas un reliquat global non affecté.
          "guard_unallocated_campaign_gain",
          // V105 — résolution par jeu de comptes, postes ouverts, garde-fous des comptes de bilan.
          "posting_account_for", "customer_account_set", "supplier_account_set", "item_account_set",
          "posting_member_has_open_items", "posting_role_open_members", "posting_lock_on",
          "guard_member_account_set", "guard_posting_account_set_line", "guard_posting_account_set", "guard_tenant_posting_account",
          // V106 — anomalies, intégrité, concordance des livres auxiliaires.
          "gl_control_setting", "gl_control_findings", "gl_integrity_checks", "posting_role_accounts", "gl_subledger_reconciliation",
          // V109 — notes de frais.
          "compute_expense_line", "sync_expense_report_totals", "default_expense_report_number", "guard_expense_report", "guard_expense_line",
          "expense_report_submit", "expense_report_decide", "expense_report_post", "expense_report_pay", "expense_report_cancel",
          // V110
          "guard_expense_category",
          // V111 — projets.
          "project_analytic_value", "guard_project", "guard_project_budget_line", "project_set_status", "project_financials", "project_ledger",
          // V112
          "expense_advance_pay", "expense_advance_refund", "guard_expense_report_advance",
          // V113
          "risk_setting", "guard_risk", "risk_assess", "risk_set_status", "sync_framework_counts", "guard_compliance_control",
          "compliance_record_test", "compliance_issue_update",
          // V188 — commandes locales / import, dossier ouvert à l'approbation.
          "po_supply_type", "default_po_supply_type", "open_import_file_for_po", "auto_import_file_on_po_approval",
          // V205 — catégorie TEC par article ou catégorie.
          "item_customs_tec", "import_file_tec_suggestion", "po_customs_tec", "set_customs_tec",
          // V200–V209 — immobilisations (V209 : lectures masquées par fonctions SECURITY DEFINER).
          "asset_read_view_rows", "fixed_assets_register_view_rows", "asset_kpis_view_rows",
          "asset_depreciation_entries_read_view_rows", "asset_disposals_read_view_rows",
          "asset_depreciation_runs_read_view_rows", "asset_movement_events_read_view_rows",
          "prepare_asset_insert", "guard_asset_acquisition",
          "guard_asset_acquisition_category", "guard_asset_acquisition_invoice_line",
          "require_asset_acquisition_access", "asset_acquisition_candidates", "create_asset_from_ap_line",
          "cancel_asset_acquisition", "lock_asset_attachment_target", "record_asset_acquisition_depreciation",
          "guard_asset_acquisition_journal", "guard_asset_acquisition_transfer_reversal", "asset_source_posting",
          "list_asset_locations", "set_asset_location", "guard_asset_location",
          "record_asset_movement", "audit_asset_movement_update", "import_asset_opening_balances",
          "asset_sale_invoice_candidates", "create_asset", "dispose_asset_from_ar_line", "dispose_asset_internal",
          "get_asset_depreciation_plan", "get_asset_depreciation_plan_internal", "get_asset_reporting",
          "get_asset_reporting_internal", "guard_asset_disposal_equipment", "guard_asset_sale_credit_note",
          "guard_asset_sale_disposal", "guard_asset_sale_invoice", "guard_asset_sale_invoice_line",
          "guard_asset_sale_journal", "guard_asset_sale_transfer_reversal", "guard_equipment_disposed_asset",
          "list_asset_acquisition_sources", "list_asset_acquisition_sources_internal",
          "list_asset_sale_invoice_sources", "require_asset_sale_invoice_access", "run_depreciation_internal",
          // V240 — balance âgée fournisseurs à date et solde des comptes fournisseurs à date.
          "ap_aging_at", "ap_payable_ledger_at",
          // V390 — échéance depuis une date de base (modèle Oracle).
          "ap_invoice_goods_received_date", "ap_invoice_terms_date", "ap_invoice_lines_terms_date",
          "ap_invoice_terms_date_on_receipt",
          // V391 — lettrage automatique du compte fournisseur.
          "letter_ap_invoice", "on_ap_invoice_lettering",
          // V392 — date de règlement des factures fournisseurs.
          "ap_invoice_paid_on", "set_ap_invoice_paid_on",
          // V360 — écriture manuelle en un appel, clé de requête figée.
          "create_journal_entry", "guard_journal_request_id",
          // V361 — approbation des écritures manuelles.
          "manual_entry_needs_approval", "guard_manual_entry_approval", "guard_submitted_entry_lines", "submit_journal_entry", "decide_journal_entry",
          // V362 — reprise des soldes d'ouverture.
          "gl_opening_amount", "gl_opening_assert_allowed", "prepare_gl_opening_import", "validate_gl_opening_import", "cancel_gl_opening_import",
          // V363 — lettrage manuel, partiel et délettrage.
          "gl_account_letterable", "gl_letterable_accounts", "letter_gl_lines", "unletter_gl", "gl_open_items", "gl_lettering_proposals",
          "gl_close_checklist", "justify_gl_close_warnings", "gl_period_close_gate",
          "gl_recurring_step", "gl_recurring_day", "gl_recurring_first", "gl_recurring_after", "guard_gl_recurring_entry",
          "gl_recurring_record_run", "gl_recurring_reverse_run", "run_gl_recurring_entries",
          "company_journal_exists", "gl_known_source", "check_company_journal_code", "guard_tenant_journal", "guard_gl_journal_source_rule",
          "financial_statement_accounts",
          // V454, V455 — grand livre et immobilisations : registre par compte, mois sans dotation, cession annulable,
          // comptes protégés.
          "asset_register_accounts", "asset_depreciation_gaps", "asset_depreciation_close_control", "guard_asset_period_close",
          "cancel_asset_disposal", "guard_asset_category_accounts", "guard_reserved_asset_account",
          // V456 — grand livre et paie : niveau du contrôle de clôture, concordance, cycles à comptabiliser, gardes.
          "stamp_payroll_ledger_settings", "payroll_close_control", "guard_payroll_payment_line_run",
          "payroll_ledger_reconciliation", "payroll_close_issues", "guard_payroll_period_close",
          // V457 — salaire payé annulable, paramètres lus par l'écran, comptes de paie protégés.
          "payroll_ledger_settings_view", "cancel_payroll_payment", "guard_reserved_payroll_account",
          // V631 — reprise d'un trop-perçu au paiement, restitution d'avance de frais annulable.
          "payroll_payment_proposal", "expense_advance_refund_cancel",
          "guard_payroll_liability_mapping", "payroll_liability_balance",
          "gl_accounts_with_predecessors", "payroll_declaration_dues", "record_payroll_declaration_payment", "cancel_payroll_declaration_payment", "stamp_expense_entry_employee",
          // V470 — notes de frais : annulations, lettrage de la dette, comptes verrouillés et réservés.
          "expense_payment_cancel", "expense_report_reopen", "expense_advance_cancel", "on_expense_report_lettering",
          "expense_account_balance", "guard_expense_account_mapping", "guard_reserved_expense_account",
          // V471 — notes de frais : concordance, date proposée, contrôle avant la clôture.
          "expense_ledger_reconciliation", "expense_report_default_posting_date", "expense_close_issues", "expense_close_control",
          // V472, V473 — projets : engagé net, section protégée, statuts, clôture contrôlée.
          "project_committed", "project_settings_sync_sections", "guard_project_settings", "project_section_owner",
          "guard_project_section", "project_drop_section", "project_open_statuses", "project_section_refusal",
          "guard_project_section_use", "project_open_documents", "project_section_budgets",
          // V474 à V476 — budget : exercice, dérogation, notes de frais, états.
          "budget_year_bounds", "budget_year_of", "guard_budget_override", "check_budget_on_expense_report",
          "budget_open_commitments", "budget_gl_reconciliation", "budget_line_entries",
          // V478 : concordance Maintenance / grand livre et ordres liés à une écriture (lecture).
          "maintenance_gl_reconciliation", "journal_entry_maintenance_orders",
          // V450 — mesure de base de la saisie (WP31).
          "gl_automation_baseline",
          // V452 — grand livre et ventes : livré non facturé, livres auxiliaires sous leur propre nom.
          "sales_delivered_not_invoiced", "gl_subledger_reconciliation_ledgers", "redate_delivery_invoice_at_emission", "ar_first_open_date",
          // V368 — déclaration de TVA.
          "vat_account_sides", "vat_return_documents", "vat_ledger_movements", "vat_return_compute", "vat_require_reader",
          "vat_require_writer", "vat_return_preview", "set_vat_settings", "vat_post_settlement", "freeze_vat_return",
          "cancel_vat_return", "vat_return_recheck",
          // V421 — annulation et concordance de la trésorerie.
          "reverse_treasury_movement", "treasury_balance_at", "treasury_reconciliation_gaps",
          // V423 — reprise en trésorerie des pièces du grand livre.
          "treasury_opening_proposal", "adopt_ledger_entries",
          // V424 — comptes attendus du référentiel.
          "treasury_account_prefixes",
          // V369 — concordance des reprises fournisseurs.
          "gl_import_date", "prepare_gl_entry_import", "gl_entry_import_claim", "gl_entry_import_finish", "validate_gl_entry_import", "cancel_gl_entry_import",
          // V430–V434 — Downtime.
          "downtime_import", "downtime_pilot", "downtime_master", "downtime_stop", "downtime_report", "downtime_shift", "downtime_official",
          "set_gl_opening_settings", "gl_opening_ap_concordance_for", "gl_opening_ap_concordance", "gl_opening_reference", "reverse_gl_opening_import",
          // V393 — reprise des dettes à la date de la reprise des soldes du grand livre.
          "guard_ap_opening_batch_gl_date",
          // V492 — lots de saisie des factures clients.
          "assign_ar_invoice_batch", "create_ar_invoice_batch", "delete_ar_invoice_batch", "move_ar_invoices_to_batch", "post_ar_invoice_batch",
          // V493 — comptes débités et crédités des factures d'un lot.
          "ar_invoice_batch_entries",
          // V494 — transfert d'un lot ou d'écritures choisies, comptabilisation groupée des brouillons manuels.
          "gl_transfer_selection_snapshot", "transfer_gl_selection", "post_manual_journal_entries",
          // V495 — lots de saisie des écritures manuelles.
          "guard_gl_entry_batch", "create_gl_entry_batch", "delete_gl_entry_batch", "move_journal_entries_to_batch",
          // V496 — correction et suppression des brouillons manuels, numéro de pièce à la comptabilisation.
          "number_manual_journal_entry", "guard_journal_entry_draft", "journal_entry_lines_trace", "replace_journal_entry_lines",
          "lock_journal_entry_draft", "update_journal_entry", "delete_journal_entry",
          // V497 — balance âgée clients et comptes clients à date ; V498 — droit de comptabiliser ; V499 — résumé des écritures.
          "ar_aging_at", "ar_ledger_at", "guard_entry_posting_right", "gl_entry_summary",
          // V510 — fournisseurs : date comptable, répartition d'un avoir, comptes fournisseurs à date.
          "ap_first_open_date", "ap_invoice_posting_date", "ap_invoice_expected_posting_date", "ap_credit_note_distribution", "ap_ledger_at",
          // V511 — crédits fournisseurs : imputation, remboursement, avoir sans facture.
          "apply_supplier_credit_note", "refund_supplier_credit", "create_supplier_credit_note",
          // V512 — factures non traitées à la clôture ; V513 — lots de saisie des factures fournisseurs.
          "invoice_close_issues", "assign_ap_invoice_batch", "create_ap_invoice_batch", "delete_ap_invoice_batch", "move_ap_invoices_to_batch",
          "submit_ap_invoice_batch", "ap_invoice_entry_preview", "ap_invoice_batch_entries",
          // V514 à V519 — trésorerie : contreparties, réouverture, rapprochement, clôture, devises, lignes multiples, caisse.
          "treasury_refused_counterparts", "reopen_bank_reconciliation", "guard_treasury_setting_accounts", "match_bank_lines", "unmatch_bank_line",
          "auto_reconcile_account", "auto_match_new_movement", "suggest_bank_match_groups", "treasury_close_issues", "treasury_book_value_at",
          "treasury_fx_positions", "revalue_treasury_accounts", "record_treasury_entry", "post_statement_line_entry", "record_cash_count", "cancel_cash_count",
          // V530 à V533 — numérotation des comptes généraux.
          "gl_account_prefix", "gl_account_groups", "gl_account_scope", "gl_account_ancestor_codes", "complete_gl_account_code", "resolve_gl_account",
          "gl_account_code_pattern", "gl_account_code_completes", "set_gl_account_code_settings", "simulate_gl_code_completion",
          "apply_gl_code_completion", "cancel_gl_code_completion", "next_gl_sub_account_code", "gl_account_references",
          // V535 — société portée par les lignes d'écriture.
          "set_journal_line_tenant", "guard_journal_entry_tenant",
          // V538 — verrou du brouillon dont une ligne change.
          "lock_draft_entry_of_line",
          // V541 à V544 — réouverture d'exercice, import avec journal et sections, reprise des créances, TVA à l'encaissement.
          "reopen_fiscal_year", "usable_journal_code", "gl_import_sections", "guard_ar_opening_invoice", "guard_ar_opening_batch_gl_date",
          "import_ar_opening_balances", "cancel_ar_opening_batch", "gl_opening_ar_concordance_for", "gl_opening_ar_concordance",
          "set_gl_opening_ar_concordance", "guard_tax_code_exigibility", "on_vat_exigibility", "vat_deferred_items");

  private static final Set<String> POLITIQUES_AJOUTEES =
      Set.of(
          // V760, V761.
          "erp_alerts/alert_permission_select", "stock_batch_corrections/Lecture société",
          // V660 — portail fournisseur.
          "purchase_portal_settings/Lecture société", "purchase_portal_submissions/Lecture habilitée",
          // V690 à V695 — réceptions non facturées, frais d'import, cours de réception (audit 85).
          "import_file_adjustments/Lecture société", "import_file_adjustment_lines/Lecture société",
          "profiles/Second facteur donné", "notification_preferences/Second facteur donné", // V701
          // V656 — suivi automatique des conteneurs.
          "shipment_tracking_providers/Lecture commune", "shipment_trackings/Lecture société",
          // V653 à V655 — contrats fournisseurs et évaluation.
          "purchase_contracts/Lecture acheteurs", "purchase_contract_lines/Lecture acheteurs", "purchase_contract_events/Lecture acheteurs", "purchase_supplier_opinions/Lecture acheteurs", "document_attachments/Pièces jointes des contrats fournisseurs : module et droit",
          // V650 à V652 — douane par article, unités d'achat, commande par courriel.
          "import_file_line_customs/Lecture société", "import_file_line_customs/Saisie habilitée", "purchase_email_settings/Lecture société", "purchase_order_emails/Lecture acheteurs",
          // V625 à V628 — échéances, escompte, propositions de paiement, fichier bancaire.
          "ap_payment_terms/Lecture société", "ap_payment_term_lines/Lecture société", "ap_invoice_installments/Lecture société", "ap_payment_proposals/Lecture société", "ap_payment_transfers/Lecture société", "ap_payment_proposal_lines/Lecture société", "ap_transfer_formats/Lecture société", "ap_transfer_format_accounts/Lecture société",
          "approval_delegation_settings/Lecture société", "approval_delegation_settings/Création administrateur",
          "approval_delegation_settings/Modification administrateur", "approval_delegations/Lecture des intéressés", // V617
          "crm_settings/crm_settings_select", "crm_settings/crm_settings_insert", "crm_settings/crm_settings_update", // V620
          "crm_list_values/crm_list_values_select", // V710
          "crm_customer_proposals/crm_customer_proposals_select", // V713
          "crm_cards/crm_cards_select", // V714
          "production_signals/Lecture société", // V556
          // V372 — sites.
          "sites/Lecture société", "sites/Paramétrage habilité",
          // V347 — inventaire par emplacement.
          "inventory_campaign_bin_adjustments/Lecture société", "inventory_campaign_bin_counts/Lecture société", "item_units/Lecture société",
          "stock_availability_warnings/Lecture société", "stock_reservations/Lecture société",
          // V346 — types de stock.
          "item_stock_types/Lecture société", "stock_type_postings/Lecture société", "stock_revaluations/Lecture société", // V551
          "stock_regularisations/Lecture société", // V570
          "stock_opening_batches/Lecture société", // V571
          "item_realisable_values/Lecture société", "stock_writedown_runs/Lecture société", "stock_writedown_lines/Lecture société", // V573
          "ap_price_variances/Lecture société", "stock_adjustment_reasons/Lecture société", "stock_adjustment_reasons/Écriture habilitée", // V574
         
          // V344 — numéros de série.
          "stock_movement_serials/Lecture société", "stock_serials/Lecture société",
          // V343 — lots et péremption.
          "item_batch_stock/Lecture société", "stock_batches/Lecture société", "stock_movement_batches/Lecture société", "stock_batches/Paramétrage habilité",
          // V342 — emplacements dans les dépôts.
          "bin_transfers/Lecture société", "item_bin_stock/Lecture société", "item_fixed_bins/Lecture société", "stock_movement_bins/Lecture société", "warehouse_bins/Lecture société", "item_fixed_bins/Paramétrage habilité", "warehouse_bins/Paramétrage habilité",
          // V341 — structures de codification des postes techniques.
          "code_structures/Lecture société", "code_structures/Paramétrage habilité",
          // V340 — registre transverse des numérotations, pièces de stock numérotées.
          "numbering_document_types/Lecture du catalogue",
          // V362 — reprises lisibles par les titulaires des droits d'import.
          "gl_opening_imports/Lecture habilitée", "gl_opening_import_rows/Lecture habilitée", "gl_entry_imports/Lecture habilitée", "gl_entry_import_rows/Lecture habilitée",
          // V363 — groupes de lettrage lisibles par la société.
          "gl_letterings/Lecture société", "gl_lettering_lines/Lecture société", "gl_close_evidence/Lecture société", "gl_recurring_entries/Lecture société", "gl_recurring_entries/Modèles : droit accounting.recurring", "gl_recurring_runs/Lecture société", "tenant_journals/Lecture société", "tenant_journals/Journaux : droit accounting.chart_admin", "gl_journal_source_rules/Lecture société", "gl_journal_source_rules/Règles : droit accounting.chart_admin", "gl_vat_returns/Lecture société", "gl_vat_settings/Lecture société", "gl_opening_settings/Lecture société",
          // V330 — lots de reprise : lecture société, module AP.
          "ap_opening_batches/Lecture société",
          // V265 (ex-V230) — lecture par la société ; aucune écriture directe.
          "eam_settings/Lecture société", "eam_functional_locations/Lecture société", "eam_technical_objects/Lecture société", "eam_references/Lecture société", "eam_notifications/Lecture société", "eam_work_orders/Lecture société", "eam_work_order_operations/Lecture société", "eam_work_order_materials/Lecture société", "eam_work_order_issues/Lecture société", "eam_confirmations/Lecture société", "eam_events/Lecture société",
          // V266–V269 (ex-V231–V234) — maintenance (lecture société) ; V266 : pièces jointes maintenance réservées au module et au droit.
          "document_attachments/Pièces jointes maintenance : module et droit", "document_attachments/Pièces jointes des ordres de fabrication : module et droit", /* V555 */ "document_attachments/Pièces jointes des arrêts : module et droit", "eam_alerts/Lecture société", "eam_baseline_items/Lecture société", "eam_baselines/Lecture société", "eam_calendar_days/Lecture société", "eam_calendars/Lecture société", "eam_characteristics/Lecture société", "eam_class_characteristics/Lecture société", "eam_classes/Lecture société", "eam_equipment_bom/Lecture société", "eam_installations/Lecture société", "eam_maintenance_plans/Lecture société", "eam_measurements/Lecture société", "eam_measuring_points/Lecture société", "eam_object_values/Lecture société", "eam_order_requisitions/Lecture société", "eam_order_reschedules/Lecture société", "eam_plan_calls/Lecture société", "eam_plan_cycles/Lecture société", "eam_shutdowns/Lecture société", "eam_strategies/Lecture société", "eam_strategy_packages/Lecture société", "eam_task_list_checks/Lecture société", "eam_task_list_materials/Lecture société", "eam_task_list_operations/Lecture société", "eam_task_lists/Lecture société", "eam_work_centers/Lecture société", "eam_work_order_checks/Lecture société", "eam_work_order_services/Lecture société",
          // V443 — Maintenance E6.
          "eam_crews/Lecture société", "eam_crew_members/Lecture société", "eam_rotation_patterns/Lecture société",
          // V460 — Maintenance E3a.
          "eam_warranties/Lecture société",
          "eam_warranty_claims/Lecture société",
          "eam_warranty_claim_lines/Lecture société",
          // V466 — Maintenance WM-1 : types d'avis, délais par priorité.
          "eam_notification_types/Lecture société", "eam_priority_delays/Lecture société",
          // V467 — Maintenance WM-2 : contrôles avant libération.
          "eam_release_checks/Lecture société",
          // V564 — Downtime : signal de changement.
          "downtime_signals/Lecture société",
          // V481 — Maintenance lot C : dispositions nommées des listes.
          "eam_list_layouts/Lecture société", "eam_list_layout_choices/Lecture société",
          // V485 — Maintenance : pièces d'un emplacement et composants d'un ensemble.
          "eam_object_bom/Lecture société",
          "eam_order_links/Lecture société", "eam_order_waits/Lecture société",
          // V523 — Maintenance : permis de travail et consignation.
          "eam_permit_settings/Lecture société", "eam_permit_types/Lecture société", "eam_permits/Lecture société", "eam_permit_locks/Lecture société",
          // V487 — Maintenance lot H : fiabilité.
          "eam_reliability_settings/Lecture société", "eam_criticality_assessments/Lecture société", "eam_critical_parts/Lecture société",
          // V210-V220: payroll MVP objects reviewed against the additive migrations.
          "payroll_runs/payroll_sensitive_read", "payroll_lines/payroll_sensitive_read", "payroll_run_variables/payroll_sensitive_read", "payroll_component_lines/payroll_sensitive_read", "hr_payroll_components/payroll_sensitive_read", "hr_employee_payroll_components/payroll_sensitive_read", "hr_payroll_component_history/payroll_sensitive_read", "hr_payroll_settings/payroll_sensitive_read", "payroll_rule_versions/payroll_sensitive_read", "payroll_contributions/payroll_sensitive_read", "payroll_run_audit/payroll_sensitive_read", "payroll_run_prechecks/payroll_sensitive_read", "hr_payroll_templates/hr_payroll_templates_read", "hr_payroll_template_revisions/hr_payroll_template_revisions_read", "payroll_salary_advance_settings/payroll_salary_advance_settings_read", "payroll_salary_advances/payroll_salary_advances_read", "payroll_salary_advance_recoveries/payroll_salary_advance_recoveries_read", "payroll_salary_advance_limits/payroll_salary_advance_limits_read", "hr_employee_contracts/hr_contracts_read", "hr_contract_settings/hr_contract_settings_read", "hr_exit_settings/hr_exit_settings_read", "hr_exit_settlements/hr_exit_settlements_read",

          // V175 — ventilation analytique du salarié (lecture société).
          "employee_analytics/Lecture société", "hr_import_runs/Lecture RH", "hr_payroll_component_history/Lecture paie",
          // V174 — pièces jointes du dossier salarié lues seulement avec un droit RH (politique restrictive).
          "document_attachments/Pièces jointes RH : droit RH",
          // V176
          "bank_statement_rule_defaults/Lecture", "bank_statement_rules/Lecture société", "bank_statement_rules/Paramétrage habilité",
          // V167 — lecture des référentiels et accès au catalogue depuis les modules habilités.
          "inventory_units/catalogue_read", "inventory_categories/catalogue_read", "inventory_item_series/catalogue_read",
          "items/catalogue_read", "items/catalogue_insert", "items/catalogue_update",
          // V172 — portée Sales des documents, lignes et paramètres.
          "quotations/sales_module_read", "quote_lines/sales_module_read", "sales_orders/sales_module_read",
          "so_lines/sales_module_read", "delivery_notes/sales_module_read", "dn_lines/sales_module_read",
          "customer_returns/sales_module_read", "customer_return_lines/sales_module_read",
          "sales_role_audit/sales_module_read", "sales_settings/sales_module_read", "sales_numbering_series/sales_module_read",
          "gl_transfer_modules/Lecture", "gl_transfer_sources/Lecture", "gl_transfer_links/Lecture société",
          "gl_transfer_settings/Lecture société", "gl_transfer_settings/Paramétrage habilité",
          "company_setup/company_setup_read",
          // V157 — réglages d'impression des pièces comptables.
          "gl_document_settings/Lecture société", "gl_document_settings/Paramétrage habilité",
          // V155 — référentiels de langues et langues autorisées par société (lecture seule).
          "languages/languages_read", "supported_locales/supported_locales_read", "tenant_languages/tenant_languages_read",
          "erp_alerts/alert_module_select",
          // V149 — règles de paie lisibles par la paie et le paramétrage.
          "payroll_rule_versions/payroll_rule_versions_read", "payroll_contributions/payroll_contributions_read",
          "payroll_bases/payroll_bases_read",
          "hr_time_types/hr_time_types_read", "hr_time_requests/hr_time_requests_read", "hr_leave_ledger/hr_leave_ledger_read",
          "hr_public_holidays/hr_public_holidays_read",
          "payroll_bank_file_profiles/payroll_bank_file_profiles_read",
          // V142 — journal lisible seulement dans la société et par le droit AR.
          "ar_dunning_events/ar_dunning_events_read",
          // V141 — modèles et éditions de factures clients.
          "document_templates/Lecture société", "document_template_versions/Lecture société", "issued_documents/Lecture société",
          // V121.
          "fiscal_close_settings/Lecture société", "fiscal_close_settings/Paramétrage habilité",
          "annex_notes/Lecture du référentiel", "annex_note_groups/Lecture du référentiel", "annex_note_texts/Lecture société", "annex_note_texts/Rédaction habilitée",
          "exchange_rates/Lecture société et référence", "exchange_rates/Saisie des cours habilitée",
          "ap_supplier_advances/Lecture société", "fx_revaluation_runs/Lecture société",
          "landed_cost_types/Lecture société", "landed_cost_types/Paramétrage habilité", "import_files/Lecture société", "import_files/Saisie habilitée",
          "import_file_orders/Lecture société", "import_file_orders/Saisie habilitée", "import_file_costs/Lecture société", "import_file_costs/Saisie habilitée",
          "import_file_allocations/Lecture société", "customs_tariffs/Lecture référence et société", "customs_tariffs/Paramétrage habilité", "currency_settings/Lecture société", "currency_settings/Paramétrage habilité", "shipment_event_codes/Lecture du référentiel", "shipment_events/Lecture société", "shipment_events/Saisie habilitée", "import_settings/Lecture société", "import_settings/Paramétrage habilité", "import_file_transfers/Lecture société", "landed_cost_rules/Lecture société", "landed_cost_rules/Paramétrage habilité", "tracking_connections/Lecture société", "ap_withholding_settings/Lecture société", "ap_withholding_settings/Paramétrage habilité", "attachment_settings/Lecture société", "attachment_settings/Paramétrage habilité", "attachment_categories/Lecture société", "attachment_categories/Paramétrage habilité", "document_attachments/Lecture société", "rfq_settings/Lecture société", "rfq_settings/Paramétrage habilité", "rfqs/Lecture société", "rfq_lines/Lecture société", "rfq_suppliers/Lecture société", "rfq_quotes/Lecture société", "rfq_awards/Lecture société",
          // V116 — écritures réservées aux droits du catalogue.
          "purchase_requisitions/Lecture société", "purchase_requisitions/Saisie habilitée",
          "requisition_lines/Lecture avec la pièce", "requisition_lines/Saisie habilitée",
          "purchase_orders/Lecture société", "purchase_orders/Saisie habilitée",
          "po_lines/Lecture avec la pièce", "po_lines/Saisie habilitée",
          "goods_receipts/Lecture société", "goods_receipts/Saisie habilitée",
          "gr_lines/Lecture avec la pièce", "gr_lines/Saisie habilitée",
          "cashflow_forecasts/Lecture société", "cashflow_forecasts/Saisie habilitée",
          "report_templates/Lecture société", "report_templates/Paramétrage habilité",
          "workflow_rules/Lecture société", "workflow_rules/Paramétrage habilité", "workflow_instances/Lecture société",
          "erp_permissions/Lecture société", "ai_analysis_history/Lecture société", "ai_analysis_history/Ajout par l'auteur",
          "tenant_invitations/Administrateur de la société",
          "accounting_journals/Lecture du référentiel",
          "journal_batches/Tenant isolation",
          "ap_invoice_approvals/Tenant isolation",
          "ar_credit_notes/Tenant isolation",
          "ar_credit_note_lines/Tenant isolation",
          "ar_customer_advances/Tenant isolation",
          "ar_customer_refunds/Tenant isolation",
          "ar_letterings/Tenant isolation",
          "customer_returns/Tenant isolation",
          "customer_return_lines/Tenant isolation",
          "ap_credit_notes/Tenant isolation",
          "supplier_returns/Tenant isolation",
          "supplier_return_lines/Tenant isolation",
          // V53 — stocks sécurisés.
          "stock_movements/Lecture société",
          "stock_valuation_layers/Lecture société",
          "inventory_settings/Lecture société",
          "inventory_settings/Paramétrage habilité",
          "items/Suppression habilitée",
          "warehouses/Lecture société",
          "warehouses/Écriture habilitée",
          "item_locations/Lecture société",
          
          "inventory_counts/Lecture société",
          "inventory_counts/Comptage habilité",
          "inventory_count_lines/Lecture société",
          "inventory_count_lines/Comptage habilité",
          // V54 — réapprovisionnement.
          "supplier_items/Lecture société",
          "supplier_items/Écriture habilitée",
          "item_replenishment_rules/Lecture société",
          "item_replenishment_rules/Écriture habilitée",
          "replenishment_proposals/Lecture société",
          // V56 — fiche fournisseur et suivi des commandes.
          "suppliers/Lecture société",
          "suppliers/Création habilitée",
          "suppliers/Modification habilitée",
          "suppliers/Suppression habilitée",
          "supplier_change_log/Lecture habilitée",
          "procurement_settings/Lecture société",
          "procurement_settings/Modification habilitée",
          "procurement_settings/Création habilitée",
          // V58 — ventes et comptes clients paramétrables.
          "ar_general_settings/Lecture société",
          "ar_general_settings/Paramétrage habilité",
          "ar_numbering_series/Lecture société",
          "ar_numbering_series/Paramétrage habilité",
          "ar_notification_log/Lecture société",
          // V60 — plan comptable SYSCOHADA.
          "gl_accounts/Lecture société",
          "gl_accounts/Paramétrage habilité",
          "syscohada_reference_accounts/Lecture du référentiel",
          "syscohada_keyword_hints/Lecture du référentiel",
          // V62 — plans comptables et attributs de compte.
          "charts/Lecture société",
          "charts/Administration habilitée",
          "gl_account_attribute_definitions/Lecture société",
          "gl_account_attribute_definitions/Administration habilitée",
          "gl_account_history/Lecture habilitée",
          // V63 — états par rubriques, paramètres de paie.
          "report_layouts/Lecture du référentiel",
          "report_lines/Lecture du référentiel",
          "report_line_rules/Lecture du référentiel",
          "tenant_report_line_accounts/Lecture société",
          "tenant_report_line_accounts/Paramétrage habilité",
          "hr_payroll_settings/Lecture société",
          "hr_payroll_settings/Paramétrage habilité",
          // V64 — référentiels versionnés et règles de qualité.
          "framework_versions/Lecture du référentiel",
          "framework_reference_accounts/Lecture du référentiel",
          "framework_keyword_hints/Lecture du référentiel",
          "framework_role_expectations/Lecture du référentiel",
          "framework_quality_rules/Lecture du référentiel",
          "tenant_quality_rules/Lecture société",
          "tenant_quality_rules/Paramétrage habilité",
          // V65 — import guidé du plan comptable.
          "chart_import_settings/Lecture société",
          "chart_import_settings/Paramétrage habilité",
          "import_profiles/Lecture des profils",
          "import_profiles/Profils de la société",
          "chart_import_runs/Lecture habilitée",
          "chart_import_rows/Lecture habilitée",
          // V66 — correspondances et plans secondaires.
          "secondary_chart_accounts/Lecture société",
          "secondary_chart_accounts/Administration habilitée",
          "chart_mappings/Lecture société",
          "chart_mapping_lines/Lecture société",
          // V67 — migration du plan opérationnel.
          "chart_migrations/Lecture société",
          // V70 — trésorerie : les FOR ALL remplacés par des politiques par droit.
          "bank_accounts/Lecture société",
          "bank_accounts/Gestion habilitée",
          "bank_accounts/Modification habilitée",
          "bank_accounts/Suppression habilitée",
          "bank_transactions/Lecture société",
          "bank_statements/Lecture société",
          "bank_statement_lines/Lecture société",
          "bank_reconciliations/Lecture société",
          "treasury_settings/Lecture société",
          "treasury_settings/Paramétrage habilité",
          // V72 — factures fournisseurs : écriture réservée (droit ap.invoice).
          "ap_invoices/Lecture société",
          "ap_invoices/Saisie habilitée",
          "ap_invoices/Modification habilitée",
          "ap_invoices/Suppression habilitée",
          "ap_invoice_lines/Lecture société",
          "ap_invoice_lines/Saisie habilitée",
          "grni_ledger/Lecture société",
          // V73 — budgets : écriture réservée (droit budget.manage).
          "budget_settings/Lecture société",
          "budget_settings/Paramétrage habilité",
          "budget_revisions/Lecture société",
          "budgets/Lecture société",
          "budgets/Préparation habilitée",
          "budget_lines/Lecture société",
          "budget_lines/Préparation habilitée",
          // V75 — immobilisations : écriture réservée, amortissements et cessions par fonctions.
          "asset_settings/Lecture société",
          "asset_settings/Paramétrage habilité",
          "asset_categories/Lecture société",
          "asset_categories/Paramétrage habilité",
          // V77 — imputation analytique des pièces d'achat.
          "purchase_requisition_analytics/Lecture société",
          "purchase_requisition_analytics/Écriture avec la pièce",
          "purchase_order_analytics/Lecture société",
          "purchase_order_analytics/Écriture avec la pièce",
          "ap_invoice_analytics/Lecture société",
          "ap_invoice_analytics/Écriture factures habilitée",
          // V78.
          "requisition_line_analytics/Lecture société",
          "requisition_line_analytics/Écriture avec la pièce",
          "po_line_analytics/Lecture société",
          "po_line_analytics/Écriture avec la pièce",
          "ap_invoice_line_analytics/Lecture société",
          "ap_invoice_line_analytics/Écriture factures habilitée",
          "budget_forecasts/Lecture société",
          "budget_forecasts/Prévision habilitée",
          "budget_forecast_lines/Lecture société",
          "budget_forecast_lines/Prévision habilitée",
          // V79.
          "budget_scenarios/Lecture société",
          "budget_scenarios/Paramétrage habilité",
          "purchase_order_followup_log/Lecture société",
          // V80 — historique paie réservé au droit d'audit.
          "payroll_run_audit/payroll_run_audit_read",
          // V81-V89 — policies for tenant-scoped HR/payroll tables.
          "employee_movement_audit/employee_movement_audit_delete",
          "employee_movement_audit/employee_movement_audit_insert",
          "employee_movement_audit/employee_movement_audit_select",
          "employee_movement_audit/employee_movement_audit_update",
          "employee_movements/employee_movements_delete",
          "employee_movements/employee_movements_insert",
          "employee_movements/employee_movements_select",
          "employee_movements/employee_movements_update",
          "hr_employee_payroll_components/hr_employee_payroll_components_no_direct_write",
          "hr_employee_payroll_components/hr_employee_payroll_components_read",
          "hr_movement_references/hr_movement_references_no_direct_write",
          "hr_movement_references/hr_movement_references_select",
          "hr_payroll_components/hr_payroll_components_no_direct_write",
          "hr_payroll_components/hr_payroll_components_read",
          "payroll_component_lines/payroll_component_lines_no_direct_write",
          "payroll_component_lines/payroll_component_lines_read",
          "payroll_run_prechecks/payroll_run_prechecks_no_direct_write",
          "payroll_run_prechecks/payroll_run_prechecks_read",
          "payroll_run_variables/payroll_run_variables_no_direct_write",
          "payroll_run_variables/payroll_run_variables_read",
          // V95 — paramétrage des matricules par droit central.
          "hr_employee_number_settings/hr_employee_number_settings_no_direct_write",
          "hr_employee_number_settings/hr_employee_number_settings_read",
          // V48 — clients et paramètres AR.
          "customers/Lecture société",
          "customers/Création habilitée",
          "customers/Modification habilitée",
          "customers/Suppression habilitée",
          "ar_payment_terms/Lecture société",
          "ar_payment_terms/Paramétrage habilité",
          "ar_dunning_rules/Lecture société",
          "ar_dunning_rules/Paramétrage habilité",
          "ar_notification_rules/Lecture société",
          "ar_notification_rules/Paramétrage habilité",
          "sales_numbering_series/Tenant read",
          "sales_numbering_series/Paramétrage habilité",
          "sales_settings/Tenant read",
          "sales_settings/Paramétrage habilité",
          "sales_settings/Création habilitée",
          "fiscal_modules/Lecture du référentiel",
          "fiscal_years/Tenant isolation",
          "fiscal_periods/Tenant isolation",
          "fiscal_calendar_audit/Clôture des périodes",
          "accounting_frameworks/Lecture du référentiel",
          "accounting_framework_accounts/Lecture du référentiel",
          "posting_roles/Lecture du référentiel",
          "accounting_framework_role_defaults/Lecture du référentiel",
          "tenant_accounting_settings/Tenant isolation",
          "tenant_posting_accounts/Tenant isolation",
          "tenant_posting_accounts/Administrateur de la société",
          "analytic_axes/Tenant isolation",
          "analytic_axes/Administrateur de la société",
          "analytic_rules/Tenant isolation",
          "analytic_rules/Administrateur de la société",
          "analytic_values/Tenant isolation",
          "analytic_values/Gestion comptable",
          "analytic_defaults/Tenant isolation",
          "analytic_defaults/Gestion comptable",
          "ar_invoice_analytics/Tenant isolation",
          "ar_invoice_analytics/Saisie habilitée",
          "journal_line_analytics/Tenant isolation",
          "journal_line_analytics/Gestion comptable",
          "tax_codes/Tenant isolation",
          "tax_codes/Gestion habilitée",
          "ar_invoice_lines/Tenant isolation",
          "ar_invoice_lines/Saisie habilitée",
          "document_counters/Tenant isolation",
          "erp_permission_catalog/Lecture du référentiel",
          "erp_system_roles/Lecture du référentiel",
          "erp_system_role_permissions/Lecture du référentiel",
          "erp_role_permissions/Tenant isolation",
          "erp_role_permissions/Administrateur de la société",
          "erp_roles/Administrateur de la société",
          "erp_authorization_audit/Administrateur de la société",
          // V105
          "posting_role_set_kinds/Lecture du référentiel",
          "posting_account_sets/Lecture société", "posting_account_sets/Écriture habilitée",
          "posting_account_set_lines/Lecture société", "posting_account_set_lines/Écriture habilitée",
          "posting_settings/Lecture société", "posting_settings/Écriture habilitée",
          // V106 — piste d'audit en lecture seule, compteurs lisibles, contrôles.
          "gl_audit_logs/Lecture société", "journal_piece_counters/Lecture société",
          "gl_control_settings/Lecture société", "gl_control_settings/Écriture habilitée",
          "gl_control_reviews/Lecture société", "gl_control_reviews/Examen habilité",
          // V108 — paramètres et circuits d'approbation protégés.
          "ap_approval_thresholds/Lecture société", "ap_approval_thresholds/Paramétrage habilité",
          "ap_general_settings/Lecture société", "ap_general_settings/Paramétrage habilité",
          "ap_notification_rules/Lecture société", "ap_notification_rules/Paramétrage habilité",
          "ap_numbering_series/Lecture société", "ap_numbering_series/Paramétrage habilité",
          "ap_payment_methods/Lecture société", "ap_payment_methods/Paramétrage habilité",
          "ap_withholding_rates/Lecture société", "ap_withholding_rates/Paramétrage habilité",
          "procurement_approval_thresholds/Lecture société", "procurement_approval_thresholds/Paramétrage habilité",
          "procurement_approvals/Lecture société", "procurement_match_decisions/Lecture société",
          "ap_approval_queue/Lecture société", "erp_alerts/Lecture société",
          "tenant_modules/Lecture société", "tenant_modules/Administrateur de la société", "licenses/Lecture société",
          // V109 — notes de frais : confidentialité et paramètres.
          "expense_reports/Lecture : auteur ou droit de consultation", "expense_reports/Saisie",
          "expense_reports/Modification par l'auteur ou le gestionnaire", "expense_reports/Suppression par l'auteur ou le gestionnaire",
          "expense_lines/Lecture avec la note", "expense_lines/Écriture avec la note", "expense_report_approvals/Lecture avec la note",
          "expense_categories/Lecture société", "expense_categories/Paramétrage habilité", "expense_settings/Lecture société",
          "expense_settings/Paramétrage habilité", "expense_approval_thresholds/Lecture société", "expense_approval_thresholds/Paramétrage habilité",
          // V111 — projets.
          "projects/Lecture société", "projects/Gestion habilitée", "project_costs/Lecture avec le projet",
          "project_settings/Lecture société", "project_settings/Paramétrage habilité", "project_budget_lines/Lecture société", "project_budget_lines/Budget habilité",
          // V112
          "expense_rates/Lecture société", "expense_rates/Paramétrage habilité", "expense_advances/Lecture habilitée", "expense_advance_movements/Lecture habilitée",
          // V113
          "risk_register/Lecture société", "risk_register/Gestion habilitée", "risk_assessments/Lecture société", "risk_actions/Lecture société",
          "risk_actions/Gestion habilitée", "risk_control_links/Lecture société", "risk_control_links/Gestion habilitée", "risk_categories/Lecture société",
          "risk_categories/Paramétrage habilité", "risk_settings/Lecture société", "risk_settings/Paramétrage habilité",
          "compliance_frameworks/Lecture société", "compliance_frameworks/Gestion habilitée", "compliance_controls/Lecture société",
          "compliance_controls/Gestion habilitée", "compliance_test_logs/Lecture société", "compliance_issues/Lecture société",
          "compliance_settings/Lecture société", "compliance_settings/Paramétrage habilité",
          // V207, V223–V224 — acquisitions, montants habilités et mouvements d'immobilisations.
          "asset_acquisition_events/asset_acquisition_events_read",
          "assets/Lecture montants habilitée", "assets/Création habilitée", "assets/Modification habilitée", "assets/Suppression habilitée",
          "depreciation_entries/Lecture montants habilitée", "depreciation_runs/Lecture montants habilitée",
          "asset_disposals/Lecture montants habilitée", "asset_acquisition_events/asset_acquisition_amounts_read",
          "asset_movement_events/asset_movement_events_read", "asset_movement_events/asset_movement_events_manage",
          // V455 — journal des cessions annulées.
          "asset_disposal_cancellations/Lecture société",
          "asset_cost_adjustments/Lecture montants habilitée",
          // V456 — paramètres comptables de la paie.
          "payroll_ledger_settings/Lecture société", "payroll_ledger_settings/Écriture paramètres de paie", "payroll_declaration_payments/Lecture paie",
          // V470 — journal des annulations des notes de frais.
          "expense_cancellations/Lecture habilitée",
          // V492 — lots de saisie des factures clients.
          "ar_invoice_batches/Lecture société",
          // V495 — lots de saisie des écritures manuelles.
          "gl_entry_batches/Lecture société",
          // V511 — crédits fournisseurs.
          "ap_credit_note_lines/Lecture société", "ap_supplier_refunds/Lecture société",
          // V513 — lots de saisie des factures fournisseurs.
          "ap_invoice_batches/Lecture société",
          // V515, V518, V519 — trésorerie.
          "bank_matches/Lecture société", "bank_transaction_lines/Lecture société", "cash_counts/Lecture société",
          // V531, V532 — numérotation des comptes généraux.
          "gl_account_code_settings/Lecture société", "gl_code_completions/Lecture société",
          // V543, V544.
          "ar_opening_batches/Lecture société", "gl_vat_exigibility/Lecture société");

  /** V19 — contrôle analytique à la comptabilisation et gardes des imputations. */
  private static final Set<String> DECLENCHEURS_AJOUTES =
      Set.of(
          // V814 : les personnes qui ont modifié une note de frais ne l'approuvent pas.
          "expense_reports/trg_a0_document_author", "expense_lines/trg_document_editor",
          // V820 — une preuve de conformité ou de risque ne se supprime pas.
          "risk_register/trg_guard_grc_evidence", "compliance_controls/trg_guard_grc_evidence", "compliance_frameworks/trg_guard_grc_evidence",
          // V760 à V763.
          "eam_notifications/trg_eam_notice_alert", "eam_notifications/trg_eam_notification_moved_equipment", "inventory_equipment/trg_zy_registered_units",
          "item_replenishment_rules/trg_follow_replenishment_rule", "items/trg_item_threshold_from_rule", "stock_movements/trg_zy_registered_units",
          "warehouses/trg_guard_warehouse_deactivation",
          // V690 à V695 — réceptions non facturées, frais d'import, cours de réception (audit 85).
          "gr_lines/trg_guard_receipt_cost", "goods_receipts/trg_freeze_receipt_cost", "ap_credit_notes/trg_import_costs_from_ap_credit_note",
          // V653 à V655 — contrats fournisseurs et évaluation.
          "po_lines/trg_ab_po_line_contract",
          // V650 à V652 — douane par article, unités d'achat, commande par courriel.
          "import_file_line_customs/trg_guard_import_file_line_customs", "requisition_lines/trg_a0_entry_unit", "po_lines/trg_a0_entry_unit", "gr_lines/trg_a0_entry_unit", "ap_invoice_lines/trg_a0_entry_unit", "rfq_lines/trg_a0_entry_unit", "supplier_items/trg_supplier_item_unit",
          // V625 à V628 — échéances, escompte, propositions de paiement, fichier bancaire.
          "ap_invoices/trg_ap_invoice_installments", "ap_general_settings/trg_guard_ap_discount_setting", "ap_general_settings/trg_guard_payment_separation", "payments/trg_ac_ap_payment_reservation",
          "purchase_requisitions/trg_a0_document_author", "purchase_orders/trg_a0_document_author", "ap_invoices/trg_a0_document_author",
          "suppliers/trg_secure_supplier_bank", // V616
          "goods_receipts/trg_a0_document_author", "requisition_lines/trg_document_editor", "po_lines/trg_document_editor",
          "ap_invoice_lines/trg_document_editor", "purchase_requisition_analytics/trg_document_editor", "purchase_order_analytics/trg_document_editor",
          "ap_invoice_analytics/trg_document_editor", "requisition_line_analytics/trg_document_editor", "po_line_analytics/trg_document_editor",
          "ap_invoice_line_analytics/trg_document_editor", "procurement_settings/trg_guard_approval_separation", "ap_general_settings/trg_guard_approval_separation", "tenants/trg_seed_ap_general_settings", "procurement_settings/trg_guard_bank_dual_control",
          "ap_general_settings/trg_sync_ap_default_payment_method", // V610 à V614
          "crm_activities/guard_crm_activity", "crm_contacts/trg_keep_crm_history", "user_role_assignments/trg_crm_role_separation", // V620
          "crm_opportunities/guard_crm_opportunity", // V621
          "crm_contacts/guard_crm_contact_source", "crm_opportunities/trg_crm_opportunity_number", // V710, V711
          "crm_contacts/guard_crm_contact", "crm_opportunities/a_crm_customer_of_contact", "crm_opportunities/trg_crm_link_contact", // V712
          "crm_customer_proposals/trg_crm_proposal_decided", "crm_customer_proposals/trg_crm_proposal_removed", "crm_contacts/trg_crm_close_proposal", // V713
          "quotations/trg_crm_follow_quotation", "sales_orders/trg_crm_win_on_order", // V622
          "stock_movements/trg_stock_mov_posting_seq", "stock_movements/trg_stock_mov_zz_backdated", // V553
          "inventory_settings/trg_guard_stock_accounting_mode", // V570
          "inventory_settings/trg_guard_stock_opening_account", // V571
          "items/trg_guard_item_valuation_method", "inventory_settings/trg_company_valuation_method_insert",
          "inventory_settings/trg_company_valuation_method_update", // V572
          "items/trg_guard_item_transit_value", // V573
          "stock_adjustment_reasons/trg_guard_stock_adjustment_reason", "inventory_settings/trg_guard_default_stock_reasons",
          "stock_movements/trg_default_stock_movement_reason", // V574
          "stock_revaluations/trg_stock_reval_posting_seq", "import_files/trg_import_file_allocation_seq", // V553
          // V575 — un module désactivé éteint ses fonctionnalités.
          "tenant_modules/trg_capabilities_follow_module",
          // V347 — inventaire par emplacement.
          "inventory_campaigns/trg_campaign_bin_counts", "stock_movements/trg_stock_mov_entry_unit",
          "sales_orders/trg_so_availability_check", "eam_work_orders/trg_wo_availability_check",
          "production_orders/trg_pp_order_availability_check", // V384
          "document_attachments/trg_pp_attachment_guard", // V555
          "production_orders/trg_pp_signal", "production_wip_runs/trg_pp_signal", "production_boms/trg_pp_signal", "production_routings/trg_pp_signal", "production_versions/trg_pp_signal", // V556
          "production_signals/trg_zz_realtime_notify", "production_order_requests/trg_pp_purge_requests", "production_bom_requests/trg_pp_purge_requests",
          "production_resource_requests/trg_pp_purge_requests", "production_routing_requests/trg_pp_purge_requests", "production_version_requests/trg_pp_purge_requests",
          "purchase_requisitions/trg_a_purchase_requisition_number", "purchase_orders/trg_a_purchase_order_number",
          "goods_receipts/trg_a_goods_receipt_number", "gr_lines/trg_gr_line_bin",
          "warehouses/trg_guard_warehouse_site", "sites/trg_guard_site",
          "inventory_item_series/trg_guard_item_series_format",
          // V346 — types de stock.
          "stock_movements/trg_stock_mov_types",
          // V344 — numéros de série.
          "stock_movements/trg_stock_mov_serials",
          // V343 — lots et péremption.
          "items/trg_guard_item_tracking", "stock_movements/trg_stock_mov_batches", "stock_batches/trg_guard_stock_batch",
          // V342 — emplacements dans les dépôts.
          "warehouse_bins/trg_guard_warehouse_bin", "stock_movements/trg_stock_mov_bins", "warehouses/trg_guard_warehouse_bin_management",
          // V341 — structures de codification des postes techniques.
          "code_structures/trg_guard_code_structure", "eam_functional_locations/trg_apply_location_structure",
          // V340 — registre transverse des numérotations, pièces de stock numérotées.
          "stock_movements/trg_stock_mov_number",
          // V393 — reprise des dettes à la date de la reprise des soldes du grand livre.
          "ap_opening_batches/trg_ap_opening_batch_gl_date",
          // V360 — la clé de requête d'une écriture manuelle ne change plus.
          "journal_entries/trg_guard_journal_request_id",
          // V361 — écriture soumise figée, comptabilisation sans approbation refusée.
          "period_locks/trg_gl_period_close_gate", "gl_recurring_entries/trg_guard_gl_recurring_entry", "tenant_journals/trg_guard_tenant_journal", "gl_journal_source_rules/trg_guard_gl_journal_source_rule", "journal_batches/trg_check_company_journal_code", "journal_piece_counters/trg_check_company_journal_code", "journal_entries/trg_zy_check_company_journal_code", "journal_entries/trg_guard_manual_entry_approval", "journal_lines/trg_guard_submitted_entry_lines", "journal_line_analytics/trg_guard_submitted_entry_lines",
          // V330 — seule la reprise rattache une facture fournisseur à un lot.
          "ap_invoices/trg_guard_ap_opening_invoice",
          // V271–V273 — production (PP) : copie et conservation des liens de nomenclature, contrôle des composants.
          "production_bom_lines/pp_copy_child_link", "production_bom_lines/pp_preserve_links", "production_boms/pp_validate_children",
          // V325 — une commande ne cite plus une ligne de demande annulée ou rejetée.
          "po_lines/trg_po_line_requisition_status",
          // V266–V269 (ex-V231–V234) — maintenance : équipement actif, contrôles finaux, appels du préventif, clôture financière, pièces jointes.
          "eam_technical_objects/trg_eam_guard_assessed_criticality", "document_attachments/trg_eam_attachment_guard", "eam_work_orders/trg_eam_guard_order_parent", "eam_work_orders/trg_eam_guard_order_tree", "eam_work_orders/trg_eam_guard_order_wait", "eam_work_orders/trg_eam_permit_order_end", "eam_work_order_operations/trg_eam_permit_before_start", "eam_confirmations/trg_eam_permit_before_time", "document_attachments/trg_dt_attachment_guard", "eam_confirmations/trg_eam_closed_confirmations", "eam_confirmations/trg_eam_final_requires_checks", "eam_notifications/trg_eam_notification_active_equipment", "eam_work_order_issues/trg_eam_closed_issues", "eam_work_order_materials/trg_eam_closed_materials", "eam_work_order_services/trg_eam_closed_services", "eam_work_orders/trg_eam_call_follow_order", "eam_work_orders/trg_eam_guard_financial_close", "eam_work_orders/trg_eam_order_active_equipment",
          // V210-V220: payroll MVP objects reviewed against the additive migrations.
          "employees/aa_payroll_source_lock", "employees/zz_payroll_source_changed", "employee_movements/aa_payroll_source_lock", "employee_movements/zz_payroll_source_changed", "hr_employee_payroll_components/aa_payroll_source_lock", "hr_employee_payroll_components/zz_payroll_source_changed", "hr_payroll_components/aa_payroll_source_lock", "hr_payroll_components/zz_payroll_source_changed", "payroll_run_variables/aa_payroll_source_lock", "payroll_run_variables/zz_payroll_source_changed", "hr_time_requests/aa_payroll_source_lock", "hr_time_requests/zz_payroll_source_changed", "hr_time_types/aa_payroll_source_lock", "hr_time_types/zz_payroll_source_changed", "hr_payroll_settings/aa_payroll_source_lock", "hr_payroll_settings/zz_payroll_source_changed", "payroll_rule_versions/aa_payroll_source_lock", "payroll_rule_versions/zz_payroll_source_changed", "payroll_contributions/aa_payroll_source_lock", "payroll_contributions/zz_payroll_source_changed", "payroll_bases/aa_payroll_source_lock", "payroll_bases/zz_payroll_source_changed", "payroll_run_prechecks/aa_payroll_precheck_revision", "payroll_runs/aa_payroll_calculation_gate", "payroll_runs/aa_payroll_history", "payroll_lines/aa_payroll_history", "payroll_component_lines/aa_payroll_history", "tenant_posting_accounts/payroll_salary_advance_account_mapping_guard", "hr_payroll_components/payroll_salary_advance_component_guard", "hr_employee_contracts/hr_contract_history_guard", "payroll_runs/trg_hr_exit_settlement_on_run_status", "document_attachments/hr_contract_attachment_guard",

          "bank_statement_rules/trg_guard_bank_statement_rule",
          // V167 — intégrité du catalogue et des liens article.
          "tenants/aa_seed_inventory_catalog", "items/inventory_catalog_prices", "items/trg_inventory_catalog_item",
          "po_lines/catalogue_po_item", "so_lines/catalogue_so_item", "requisition_lines/catalogue_pr_item",
          "purchase_requisitions/catalogue_pr_reopen", "inventory_campaign_lines/catalogue_campaign_item",
          // V169 — reprise du tarif et contrôle de la devise de la pièce.
          "so_lines/trg_aa_document_source_price", "dn_lines/trg_aa_document_source_price",
          "ar_invoice_lines/trg_aa_document_source_price", "po_lines/trg_aa_document_source_price",
          "gr_lines/trg_aa_document_source_price", "ap_invoice_lines/trg_aa_document_source_price",
          // V180 — attestations tarifaires liées aux lignes et à leur transaction.
          "dn_lines/trg_document_price_currency",
          "quote_lines/trg_remove_line_price", "quote_lines/trg_finish_line_price",
          "so_lines/trg_remove_line_price", "so_lines/trg_finish_line_price",
          "dn_lines/trg_remove_line_price", "dn_lines/trg_finish_line_price",
          "ar_invoice_lines/trg_remove_line_price", "ar_invoice_lines/trg_finish_line_price",
          "requisition_lines/trg_remove_line_price", "requisition_lines/trg_finish_line_price",
          "po_lines/trg_remove_line_price", "po_lines/trg_finish_line_price",
          "ap_invoice_lines/trg_remove_line_price", "ap_invoice_lines/trg_finish_line_price",
          "quote_lines/trg_document_price_currency", "so_lines/trg_document_price_currency",
          "requisition_lines/trg_document_price_currency", "po_lines/trg_document_price_currency",
          "ar_invoice_lines/trg_document_price_currency", "ap_invoice_lines/trg_document_price_currency",
          // V170 — destination et règles concurrentes du réapprovisionnement.
          "supplier_items/aa_supplier_price_confirmation", "purchase_requisitions/trg_replenishment_destination",
          "purchase_orders/trg_replenishment_destination", "so_lines/trg_replenishment_destination",
          "item_replenishment_rules/aa_replenishment_rule_write", "item_replenishment_rules/aa_replenishment_rule_scope",
          // V171–V172 — solde gardé et preuve du lien CRM.
          "item_locations/guard_equipment_park_balance", "warehouses/guard_equipment_warehouse",
          "crm_opportunities/guard_crm_conversion_link",
          "gl_transfer_settings/trg_guard_gl_transfer_settings", "journal_entries/trg_zzz_defer_gl_transfer",
          "period_locks/trg_gl_pending_close", "fiscal_years/trg_gl_pending_year_close",
          "tenants/trg_company_setup",
          "cashflow_forecasts/trg_validate_cashflow_forecast",
          // V160 — devise du fournisseur par défaut = devise de la société.
          "suppliers/trg_default_supplier_currency",
          // V155 — langue source protégée, fuseau et langue de profil contrôlés.
          "languages/trg_guard_source_language", "tenants/trg_guard_tenant_language_settings",
          "profiles/trg_guard_profile_language",
          // V149 — versions de règles validées figées.
          "payroll_rule_versions/trg_guard_payroll_rule_version", "payroll_contributions/trg_guard_payroll_contribution",
          "hr_leave_ledger/trg_hr_leave_ledger_immutable",
          // V142 — journal de relances immuable.
          "ar_dunning_events/trg_guard_ar_dunning_event_update",
          // V141 — modèles et éditions de factures clients.
          "document_template_versions/trg_guard_document_template_version", "issued_documents/trg_guard_issued_document",
          // V120.
          "gl_audit_logs/trg_guard_gl_audit_log",
          "ap_invoices/trg_ap_invoice_currency", "ap_invoices/trg_ap_invoice_currency_lines", "payments/trg_aa_payment_currency", "import_files/trg_import_file_defaults", "ap_invoices/trg_import_costs_from_ap_invoice", "ap_invoices/trg_ap_invoice_withholding", "ap_invoices/trg_required_attachments", "purchase_requisitions/trg_required_attachments", "purchase_orders/trg_required_attachments", "import_files/trg_required_attachments", "items/trg_guard_item_type", "item_replenishment_rules/trg_guard_replenishment_item_type", "stock_movements/aa_non_stock_item", "item_locations/aa_non_stock_location", "goods_receipts/trg_service_acceptance", "payments/trg_ab_payment_withholding", "import_files/trg_import_file_initial_eta", "shipment_events/trg_shipment_event_effects", "import_file_orders/trg_guard_import_file_orders", "import_file_costs/trg_guard_import_file_costs", "ar_invoices/trg_ar_invoice_currency", "ar_invoices/trg_ar_invoice_currency_lines",
          "quotations/trg_aa_quotation_currency", "sales_orders/trg_aa_sales_order_currency", "purchase_orders/trg_aa_purchase_order_currency",
          "quotations/trg_quotation_currency_lines", "sales_orders/trg_sales_order_currency_lines", "purchase_orders/trg_purchase_order_currency_lines",
          // V118 — temps réel sur site.
          "ar_invoices/trg_zz_realtime_notify",
          "ap_invoices/trg_zz_realtime_notify",
          "payments/trg_zz_realtime_notify",
          "journal_entries/trg_zz_realtime_notify",
          "bank_accounts/trg_zz_realtime_notify",
          "bank_transactions/trg_zz_realtime_notify",
          "bank_statements/trg_zz_realtime_notify",
          "bank_statement_lines/trg_zz_realtime_notify",
          "bank_reconciliations/trg_zz_realtime_notify",
          "cashflow_forecasts/trg_zz_realtime_notify",
          "treasury_role_audit/trg_zz_realtime_notify",
          "quotations/trg_zz_realtime_notify",
          "sales_orders/trg_zz_realtime_notify",
          "delivery_notes/trg_zz_realtime_notify",
          "sales_role_audit/trg_zz_realtime_notify",
          "erp_alerts/trg_zz_realtime_notify",
          "ai_analysis_history/trg_zz_realtime_notify",
          // V75 — immobilisations.
          "asset_categories/trg_guard_asset_category",
          "assets/trg_guard_asset",
          // V77.
          "purchase_requisition_analytics/trg_guard_document_analytics",
          "purchase_order_analytics/trg_guard_document_analytics",
          "ap_invoice_analytics/trg_guard_document_analytics",
          "purchase_requisitions/trg_copy_requisition_analytics",
          "ap_invoices/trg_copy_po_analytics_to_ap_invoice",
          "purchase_requisitions/trg_check_budget_on_pr",
          // V78.
          "requisition_line_analytics/trg_guard_line_analytics",
          "po_line_analytics/trg_guard_line_analytics",
          "ap_invoice_line_analytics/trg_guard_line_analytics",
          "ap_invoice_lines/trg_copy_po_line_analytics_to_ap_line",
          "budget_forecasts/trg_guard_budget_forecast",
          "budget_forecast_lines/trg_guard_budget_forecast_line",
          // V79.
          "budgets/trg_guard_budget_scenario",
          // V102.
          "employees/trg_guard_employee_references",
          "employee_movements/trg_guard_employee_movement_values",
          "payroll_lines/trg_payroll_line_department_label",
          "payroll_runs/trg_stamp_payroll_run_creator",
          "payroll_runs/trg_guard_payroll_run_direct_write",
          "payroll_lines/trg_guard_payroll_line_direct_write",
          "hr_payroll_settings/trg_guard_payroll_rules_confirmation",
          // V80.
          "payroll_runs/trg_audit_payroll_run_change", "hr_payroll_components/trg_log_hr_payroll_component_change",
          "depreciation_entries/trg_refresh_asset_depreciation",
          // V73 — contrôle budgétaire.
          "budgets/trg_guard_budget",
          "budget_lines/trg_guard_budget_line",
          "budget_lines/trg_refresh_budget_total",
          "purchase_orders/trg_check_budget_on_po",
          "ap_invoices/trg_check_budget_on_ap_invoice",
          // V72 — factures fournisseurs à lignes, factures non parvenues.
          "ap_invoice_lines/trg_compute_ap_invoice_line",
          "ap_invoice_lines/trg_sync_ap_invoice_totals",
          "goods_receipts/trg_gr_grni",
          "supplier_return_lines/trg_supplier_return_grni",
          // V70 — trésorerie reliée aux règlements.
          "bank_transactions/trg_refresh_bank_account_balance",
          "bank_accounts/trg_guard_bank_account",
          "payments/trg_assign_payment_treasury",
          "payments/trg_payment_treasury_line",
          "bank_statement_lines/trg_guard_bank_statement_line",
          "bank_reconciliations/trg_guard_bank_reconciliation",
          "journal_entries/trg_enforce_analytics",
          "journal_line_analytics/trg_guard_journal_line_analytics",
          "ar_invoice_analytics/trg_guard_ar_invoice_analytics",
          "analytic_values/trg_guard_analytic_value_hierarchy",
          "tax_codes/trg_guard_tax_code",
          "ar_invoice_lines/trg_compute_ar_invoice_line",
          "ar_invoice_lines/trg_sum_ar_invoice_lines",
          "ar_invoices/trg_assign_ar_invoice_number",
          "tenants/trg_seed_system_roles",
          "erp_roles/trg_guard_system_roles",
          "erp_role_permissions/trg_guard_system_role_permissions",
          "profiles/trg_guard_profile_tenant",
          "erp_roles/trg_audit_erp_roles",
          "erp_role_permissions/trg_audit_erp_role_permissions",
          "user_role_assignments/trg_audit_user_role_assignments",
          "user_role_assignments/trg_guard_role_assignments", "user_role_assignments/trg_guard_role_assignment_update", // V26, V702
          "erp_roles/trg_guard_role_in_use",
          // V33 — contrôle du calendrier fiscal par module.
          "ar_invoices/trg_fiscal_period_ar_invoices",
          "ap_invoices/trg_fiscal_period_ap_invoices",
          "payments/trg_fiscal_period_payments",
          "purchase_orders/trg_fiscal_period_purchase_orders",
          "bank_transactions/trg_fiscal_period_bank_transactions",
          "payroll_runs/trg_fiscal_period_payroll_runs",
          "depreciation_entries/trg_fiscal_period_depreciation_entries",
          // V34 — réception : en-tête puis lignes, figées une fois validée.
          "goods_receipts/trg_guard_goods_receipt",
          "gr_lines/trg_guard_gr_lines",
          // V36 — une facture ne cite qu'une commande de son propre tiers.
          "ap_invoices/trg_guard_ap_invoice_origin",
          "ar_invoices/trg_guard_ar_invoice_origin",
          // V38 — journal, lot et numéro de pièce attribués à l'insertion.
          "journal_entries/trg_assign_journal_batch",
          // V39 — cycle de vie des pièces d'achat.
          "purchase_requisitions/trg_guard_procurement_document",
          "purchase_orders/trg_guard_procurement_document",
          "requisition_lines/trg_guard_procurement_lines",
          "po_lines/trg_guard_procurement_lines",
          // V40 — numéro attribué par la base aux devis, commandes et livraisons.
          "quotations/trg_assign_sales_document_number",
          "sales_orders/trg_assign_sales_document_number",
          "delivery_notes/trg_assign_sales_document_number",
          // V41 — cycle de vie des factures fournisseurs.
          "ap_invoices/trg_guard_ap_invoice_lifecycle",
          // V42 — règlements figés, facture client figée une fois émise.
          "payments/trg_guard_payment",
          "ar_invoices/trg_guard_ar_invoice_lifecycle",
          "ar_invoice_lines/trg_guard_ar_invoice_lines",
          // V49 — lettrage automatique des factures soldées.
          "ar_invoices/trg_ar_invoice_lettering",
          // V50 — supprimer un brouillon issu d'une livraison libère la livraison.
          "ar_invoices/trg_release_delivery_on_draft_delete",
          // V53 — stock et coût moyen non saisissables, comptage validé figé.
          "items/trg_guard_item_stock_fields",
          "inventory_counts/trg_guard_inventory_count",
          "inventory_count_lines/trg_guard_inventory_count_lines",
          // V56 — double contrôle bancaire, journal, dates par défaut des commandes.
          "suppliers/trg_guard_supplier_bank",
          "suppliers/trg_log_supplier_changes",
          "payments/trg_guard_supplier_bank_payment",
          "purchase_orders/trg_default_po_dates",
          // V60 — plan comptable : garde des comptes et des imputations.
          "gl_accounts/trg_guard_gl_account",
          "journal_lines/trg_guard_journal_line_account",
          // V62 — valeurs par défaut, attributs personnalisés, historique des comptes.
          "gl_accounts/trg_default_gl_account_fields",
          "gl_accounts/trg_log_gl_account_changes",
          // V80 — toute modification des barèmes retire leur confirmation.
          "hr_payroll_settings/trg_guard_hr_payroll_settings",
          // V82/V89/V91 — historique RH immuable et garde du comptage inventaire.
          "employee_movement_audit/employee_movement_audit_immutable",
          "employee_movements/employee_movement_configured_references",
          "payroll_run_prechecks/payroll_run_prechecks_immutable",
          "item_locations/guard_campaign_stock_location",
          "stock_movements/guard_campaign_stock_movement",
          // V93 — valorisation à l'ouverture et journal des deux comptages.
          "inventory_campaign_lines/inventory_campaign_capture_cost",
          "inventory_campaign_lines/inventory_campaign_log_first",
          "inventory_campaign_recounts/inventory_campaign_log_second",
          // V94 — référence stable et historique de la campagne.
          "inventory_campaigns/inventory_campaign_assign_reference",
          "inventory_campaigns/inventory_campaign_keep_reference",
          "inventory_campaigns/inventory_campaign_log_transition",
          // V100 — garde de comptabilisation sur les gains d'inventaire.
          "stock_movements/trg_guard_unallocated_campaign_gain",
          // V105
          "customers/trg_guard_customer_account_set", "suppliers/trg_guard_supplier_account_set", "items/trg_guard_item_account_set",
          "posting_account_set_lines/trg_guard_posting_account_set_line", "posting_account_sets/trg_guard_posting_account_set",
          "tenant_posting_accounts/trg_guard_tenant_posting_account",
          // V109
          "expense_lines/trg_compute_expense_line", "expense_lines/trg_sync_expense_report_totals", "expense_lines/trg_guard_expense_line",
          "expense_reports/trg_guard_expense_report", "expense_reports/trg_default_expense_report_number",
          "expense_categories/trg_guard_expense_category",
          // V111
          "projects/trg_project_analytic_value", "projects/trg_guard_project", "project_budget_lines/trg_guard_project_budget_line",
          // V112
          "expense_reports/trg_guard_expense_report_advance",
          // V113
          "risk_register/trg_guard_risk", "compliance_controls/trg_sync_framework_counts", "compliance_controls/trg_guard_compliance_control",
          // V188 — nature de la commande et dossier d'import automatique.
          "purchase_orders/trg_ab_default_po_supply_type", "purchase_orders/trg_auto_import_file_on_po_approval",
          // V207, V209, V224 — gardes et audit des immobilisations.
          "assets/trg_asset_prepare_insert", "assets/trg_asset_guard_acquisition",
          "asset_categories/trg_asset_acquisition_category", "ap_invoice_lines/trg_asset_acquisition_invoice_line",
          "document_attachments/trg_lock_asset_attachment_target",
          "depreciation_entries/trg_record_asset_acquisition_depreciation",
          "journal_entries/trg_asset_acquisition_journal", "gl_transfer_links/trg_asset_acquisition_transfer_reversal",
          "assets/trg_asset_location_guard", "assets/trg_asset_movement_audit",
          // V226 — protections de cession depuis une facture client et du matériel lié.
          "ar_credit_notes/trg_asset_sale_credit_note", "ar_invoice_lines/trg_asset_sale_invoice_line",
          "ar_invoices/trg_asset_sale_invoice", "asset_disposals/trg_asset_sale_disposal",
          "assets/trg_asset_disposal_equipment", "gl_transfer_links/trg_asset_sale_transfer_reversal",
          "inventory_equipment/trg_equipment_disposed_asset", "journal_entries/trg_asset_sale_journal",
          // V351 — un compte de maintenance remplacé dans le plan est reporté dans le paramétrage de la maintenance.
          "gl_accounts/trg_eam_follow_replaced_account", "eam_functional_locations/trg_eam_guard_location_tree",
          // V790 : une machine se pose sur une position.
          "eam_technical_objects/trg_eam_guard_machine_place",
          // V479 : comptes de la Maintenance par rôles.
          "tenant_posting_accounts/trg_maintenance_role_nature", "tenant_posting_accounts/trg_maintenance_role_to_settings",
          "eam_settings/trg_maintenance_settings_to_roles",
          // V390 — échéance recalculée depuis la date de base tant que la facture n'est pas approuvée.
          "ap_invoices/trg_ap_invoice_terms_date", "ap_invoice_lines/trg_ap_invoice_lines_terms_date",
          "ap_invoices/trg_ap_invoice_lettering", "ap_invoices/trg_ap_invoice_paid_on", "goods_receipts/trg_ap_invoice_terms_date_on_receipt",
          // V401 — une gamme avec pièces exige le dépôt de sortie du plan préventif.
          "eam_plan_cycles/trg_eam_plan_cycle_warehouse", "eam_maintenance_plans/trg_eam_plan_warehouse",
          // V402 — section de l'ordre sur la demande d'achat ; avis, ordres et alertes en temps réel.
          "eam_order_requisitions/trg_eam_requisition_line_section", "eam_work_orders/trg_eam_default_order_section", "eam_notifications/trg_zz_realtime_notify", "eam_permits/trg_zz_realtime_notify",
          "eam_work_orders/trg_zz_realtime_notify", "eam_alerts/trg_zz_realtime_notify",
          // V564 — Downtime : signal de changement en temps réel.
          "downtime_stops/trg_dt_signal", "downtime_point_checks/trg_dt_signal", "downtime_shift_records/trg_dt_signal", "downtime_reports/trg_dt_signal", "downtime_signals/trg_zz_realtime_notify",
          // V452 — facture de livraison redatée à l'émission quand sa période est close.
          "ar_invoices/trg_aa_delivery_invoice_date",
          // V454, V455 — clôture des immobilisations sans dotation, comptes de catégorie figés, comptes réservés au module.
          "asset_cost_adjustments/trg_refresh_asset_cost_adjustment",
          "ar_credit_notes/trg_release_delivery_on_full_credit", // V633
          "expense_advances/trg_zz_expense_advance_lettering", "expense_advance_movements/trg_zz_expense_advance_movement_lettering", // V636
          "period_locks/trg_asset_depreciation_before_close", "asset_categories/trg_asset_category_accounts",
          "journal_lines/trg_reserved_asset_account",
          // V456 — paie : paramètres horodatés, paiement d'un cycle encore comptabilisé, clôture de la période Paie.
          "payroll_ledger_settings/trg_stamp_payroll_ledger_settings", "payroll_payment_lines/trg_payroll_payment_line_run",
          "period_locks/trg_payroll_before_close",
          // V457 — comptes de paie réservés au module, compte d'une dette de paie figé tant qu'il porte un solde.
          "journal_lines/trg_reserved_payroll_account", "tenant_posting_accounts/trg_payroll_liability_mapping",
          "expense_reports/trg_expense_report_entry_employee", "expense_advances/trg_expense_advance_entry_employee",
          "expense_advance_movements/trg_expense_advance_movement_entry_employee",
          // V470 — lettrage d'une note soldée, comptes de notes de frais verrouillés et réservés.
          "expense_reports/trg_zz_expense_report_lettering", "tenant_posting_accounts/trg_expense_account_mapping",
          "journal_lines/trg_reserved_expense_account",
          // V473 — section d'un projet protégée, statuts ouverts aux pièces, axe figé.
          "project_settings/trg_project_settings_sync_sections", "project_settings/trg_guard_project_settings",
          "analytic_values/trg_guard_project_section", "projects/trg_project_drop_section",
          "purchase_requisition_analytics/trg_guard_project_section_use", "requisition_line_analytics/trg_guard_project_section_use",
          "purchase_order_analytics/trg_guard_project_section_use", "po_line_analytics/trg_guard_project_section_use",
          "ap_invoice_analytics/trg_guard_project_section_use", "ap_invoice_line_analytics/trg_guard_project_section_use",
          "ar_invoice_analytics/trg_guard_project_section_use", "journal_line_analytics/trg_guard_project_section_use",
          // V476 — dérogation budgétaire écrite par la fonction seulement ; note de frais contrôlée.
          "purchase_orders/trg_guard_budget_override", "purchase_requisitions/trg_guard_budget_override",
          "ap_invoices/trg_guard_budget_override", "expense_reports/trg_guard_budget_override",
          "expense_reports/trg_check_budget_on_expense_report",
          // V492 — lot de saisie attribué par la base.
          "ar_invoices/trg_ar_invoice_batch",
          // V513 — rangement d'une facture fournisseur dans son lot de saisie.
          "ap_invoices/trg_ap_invoice_batch",
          // V495 — lot de saisie d'une écriture manuelle.
          "journal_entries/trg_guard_gl_entry_batch",
          // V496 — brouillons manuels.
          "journal_entries/trg_zw_number_manual_journal_entry", "journal_entries/trg_guard_journal_entry_draft",
          // V498 — comptabiliser est un droit à part.
          "journal_entries/trg_guard_entry_posting_right",
          // V510 — date comptable des factures fournisseurs.
          "ap_invoices/trg_ap_invoice_posting_date",
          // V515 — comptes des paramètres de trésorerie, rapprochement d'un mouvement enregistré après le relevé.
          "treasury_settings/trg_guard_treasury_setting_accounts", "bank_transactions/trg_auto_match_new_movement",
          // V535 — société portée par les lignes d'écriture.
          "journal_lines/trg_aa_journal_line_tenant", "journal_entries/trg_guard_journal_entry_tenant",
          "journal_lines/trg_ab_lock_draft_entry",
          // V543, V544.
          "ar_invoices/trg_guard_ar_opening_invoice", "ar_opening_batches/trg_ar_opening_batch_gl_date", "tax_codes/trg_guard_tax_code_exigibility",
          "payments/trg_vat_exigibility", "ar_credit_notes/trg_vat_exigibility", "ap_credit_notes/trg_vat_exigibility");

  /** V38 — synthèse des lots du grand livre. */
  private static final Set<String> VUES_AJOUTEES = Set.of(
      // V653 à V655 — contrats fournisseurs et évaluation.
      "purchase_contract_orders", "purchase_contract_line_usage", "purchase_contract_usage", "purchase_order_delivery",
          // V625 à V628 — échéances, escompte, propositions de paiement, fichier bancaire.
          "ap_installment_status",
      // V372 — stock par site.
      "stock_by_site",
      // V340 — vue du registre transverse des numérotations.
      "numbering_registry",
      "stock_projection_by_warehouse_view", "replenishment_rule_scope_view", "journal_batch_summary", "shipment_tracking_status", "consolidation_stock", "stock_warehouse_layers", "import_file_cost_comparison", "import_file_cost_report", "rfq_comparison", "stock_projection_view", "purchase_order_followup_view", "purchase_received_not_invoiced_view",
      "company_journals", "gl_journal_source_map",
      // V107 — limites et piste d'audit de la trésorerie.
      "treasury_limit_status", "treasury_audit_trail",
      // V223–V224 — vues de lecture à montants filtrés et historique des mouvements.
      "asset_read_view",
      "asset_depreciation_entries_read_view", "asset_disposals_read_view",
      "asset_depreciation_runs_read_view", "asset_movement_events_read_view",
      // V390 — échéance et retard des factures fournisseurs à la date du jour.
      "ap_invoice_due_status",
      // V492 — état calculé des lots de saisie.
      "ar_invoice_batch_summary",
      "ap_invoice_batch_summary",
      // V495 — état calculé des lots de saisie d'écritures.
      "gl_entry_batch_summary");

  /** Référence moins les retraits déclarés, chacun devant exister dans la référence. */
  private static Set<String> sans(Set<String> reference, Set<String> retraits) {
    Set<String> attendu = new LinkedHashSet<>(reference);
    assertThat(attendu).as("un retrait déclaré doit exister dans le dump").containsAll(retraits);
    attendu.removeAll(retraits);
    return attendu;
  }

  /** Référence (manifeste du dump) plus les ajouts déclarés. */
  private static Set<String> avec(Set<String> reference, Set<String> ajouts) {
    Set<String> attendu = new LinkedHashSet<>(reference);
    assertThat(attendu).as("un ajout déclaré ne doit pas déjà exister dans le dump").doesNotContainAnyElementsOf(ajouts);
    attendu.addAll(ajouts);
    return attendu;
  }

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureEmptyContext(DATABASE, registry);
  }

  @Autowired private Flyway flyway;
  @Autowired private JdbcTemplate jdbc;

  @Test
  @DisplayName("les migrations s'appliquent toutes, sans échec ni résidu en attente")
  void toutesLesMigrationsSontAppliquees() {
    MigrationInfo[] appliquees = flyway.info().applied();

    assertThat(appliquees).isNotEmpty();
    assertThat(flyway.info().pending()).isEmpty();
    assertThat(appliquees).allMatch(info -> info.getState() == MigrationState.SUCCESS);
    assertThat(appliquees[appliquees.length - 1].getVersion().getVersion())
        .as("la dernière migration appliquée doit être V%s", DERNIERE_MIGRATION)
        .isEqualTo(DERNIERE_MIGRATION);
  }

  @Test
  @DisplayName("aucune fonction n'est branchée deux fois sur la même table")
  void aucuneFonctionDeclencheeEnDouble() {
    // Le dump en contenait trois (paiements ×3, réceptions ×2, audit ×2) : chaque
    // V211 deliberately uses the same helper BEFORE (lock) and AFTER (invalidate).
    // Only duplicate registrations for identical trigger timing/events are forbidden.
    // branchement réexécute la fonction, d'où des écritures et des mouvements de
    // stock en double. Ce garde-fou empêche qu'une migration en réintroduise un.
    assertThat(noms("""
        SELECT c.relname || '/' || p.proname || ' : ' || string_agg(t.tgname, ', ' ORDER BY t.tgname)
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE n.nspname = 'public' AND NOT t.tgisinternal
        GROUP BY c.relname, p.proname, t.tgtype
        HAVING count(*) > 1
        """))
        .as("fonctions déclenchées plusieurs fois sur la même table")
        .isEmpty();
  }

  @Test
  @DisplayName("les tables du schéma reconstruit sont exactement celles du manifeste, plus celle de Flyway")
  void lesTablesCorrespondentAuManifeste() {
    Set<String> reconstruites = new LinkedHashSet<>(noms("""
        SELECT c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND c.relname <> ?
        """, TABLE_HISTORIQUE_FLYWAY));

    memeEnsemble(avec(sans(MANIFESTE.colonne("tables_columns", 0), TABLES_RETIREES), TABLES_AJOUTEES), reconstruites, "tables");
  }

  @Test
  @DisplayName("la seule table hors référentiel métier est celle de Flyway")
  void laSeuleTableHorsReferentielMetierEstCelleDeFlyway() {
    Set<String> toutes = new LinkedHashSet<>(noms("""
        SELECT c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        """));

    Set<String> horsManifeste = new TreeSet<>(toutes);
    horsManifeste.removeAll(avec(sans(MANIFESTE.colonne("tables_columns", 0), TABLES_RETIREES), TABLES_AJOUTEES));

    assertThat(horsManifeste)
        .as("toute autre table inattendue signalerait un objet créé hors des migrations du lot 0")
        .containsExactly(TABLE_HISTORIQUE_FLYWAY);
  }

  @Test
  @DisplayName("les vues, fonctions, déclencheurs, politiques, séquences et clés étrangères correspondent au manifeste")
  void lesAutresObjetsCorrespondentAuManifeste() {
    memeEnsemble(avec(sans(MANIFESTE.colonne("views", 0), VUES_RETIREES), VUES_AJOUTEES), new LinkedHashSet<>(noms("""
        SELECT c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')
        """)), "vues");

    memeEnsemble(avec(sans(MANIFESTE.colonne("functions", 0), FONCTIONS_RETIREES), FONCTIONS_AJOUTEES), new LinkedHashSet<>(noms("""
        SELECT DISTINCT p.proname FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
        """)), "fonctions");

    Set<String> declencheursAttendus = new LinkedHashSet<>(MANIFESTE.cles("triggers", 0, 1));
    assertThat(declencheursAttendus)
        .as("chaque déclencheur déclaré retiré doit exister dans le manifeste de référence")
        .containsAll(DECLENCHEURS_RETIRES);
    declencheursAttendus.removeAll(DECLENCHEURS_RETIRES);
    declencheursAttendus = avec(declencheursAttendus, DECLENCHEURS_AJOUTES);
    memeEnsemble(declencheursAttendus, new LinkedHashSet<>(noms("""
        SELECT c.relname || '/' || t.tgname FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND NOT t.tgisinternal
          AND t.tgname <> 'trg_zz_isolation_societe'
        """)), "déclencheurs"); // V55 : famille générée, couverture vérifiée par IsolationSocietesIT

    memeEnsemble(avec(sans(MANIFESTE.cles("policies", 1, 2), POLITIQUES_RETIREES), POLITIQUES_AJOUTEES), new LinkedHashSet<>(noms("""
        SELECT tablename || '/' || policyname FROM pg_policies WHERE schemaname = 'public'
          AND policyname NOT IN ('company_module_read','company_module_insert','company_module_update','company_module_delete',
            'eam_access_read')
        """)), "politiques RLS"); // V404 : eam_access_read, famille générée sur eam_*, couverture vérifiée par MaintenanceAuditProfondIT

    // La colonne d'identité de V28 (erp_authorization_audit.seq) n'apparaît pas ici :
    // information_schema.sequences ne liste pas les séquences internes des colonnes d'identité,
    // ni celles interdites au rôle de l'API (downtime_pilot_event_number_seq, V431).
    memeEnsemble(MANIFESTE.colonne("sequences", 0), new LinkedHashSet<>(noms("""
        SELECT sequence_name FROM information_schema.sequences WHERE sequence_schema = 'public'
        """)), "séquences");

    memeEnsemble(avec(sans(MANIFESTE.cles("fk_to_auth_users", 0, 1), CLES_AUTH_RETIREES), CLES_AUTH_AJOUTEES), new LinkedHashSet<>(noms("""
        SELECT c.relname || '/' || con.conname FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND con.contype = 'f'
          AND con.confrelid = 'auth.users'::regclass
        """)), "clés étrangères vers auth.users");
  }

  @Test
  @DisplayName("la RLS est active exactement sur les tables du manifeste, et FORCE est absent partout")
  void laRlsEstActiveSansEtreForceeSurLesProprietaires() {
    memeEnsemble(avec(sans(MANIFESTE.tablesAvecRlsActive(), TABLES_RETIREES), TABLES_AJOUTEES), new LinkedHashSet<>(noms("""
        SELECT c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relrowsecurity
        """)), "tables avec RLS activée");

    // FORCE ROW LEVEL SECURITY reste absent : c'est ce qui rend le rôle de
    // connexion critique, donc le garde-fou de démarrage nécessaire. Le jour où
    // une migration l'activera, ce test le dira et DatabaseSecurityGuard
    // pourra être allégé — pas avant.
    assertThat(compter("""
        SELECT count(*) FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relforcerowsecurity
        """))
        .as("tables en FORCE ROW LEVEL SECURITY — attendu 0")
        .isZero();
  }

  @Test
  @DisplayName("la connexion applicative est non propriétaire, sans BYPASSRLS, membre de authenticated")
  void laConnexionApplicativeSubitLaRls() {
    // Ce test passe si le contexte a démarré : DatabaseSecurityGuard refuse le
    // démarrage dans le cas contraire. On rejoue le verdict ici pour que le
    // constat soit lisible dans le rapport, et pas seulement implicite.
    assertThat(compter("""
        SELECT count(*) FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND pg_get_userbyid(c.relowner) = current_user
        """))
        .isZero();

    assertThat(jdbc.queryForObject("SELECT current_user", String.class))
        .isEqualTo(PostgresFixture.API_USER);
  }

  /** Liste de noms, dans l'ordre du serveur, pour que l'écart affiché soit lisible. */
  private Set<String> noms(String sql, Object... parametres) {
    return new LinkedHashSet<>(jdbc.queryForList(sql, String.class, parametres));
  }

  private long compter(String sql) {
    Long valeur = jdbc.queryForObject(sql, Long.class);
    return valeur == null ? -1L : valeur;
  }

  /**
   * Compare deux ensembles et nomme séparément les manquants et les superflus.
   *
   * <p>Un {@code containsExactlyInAnyOrderElementsOf} sur 157 politiques rend, en
   * cas d'écart, un message de 157 lignes où l'objet fautif est invisible. Ici
   * l'échec nomme l'écart, et rien d'autre.
   */
  private void memeEnsemble(Set<String> attendu, Set<String> constate, String quoi) {
    Set<String> manquants = new TreeSet<>(attendu);
    manquants.removeAll(constate);
    Set<String> superflus = new TreeSet<>(constate);
    superflus.removeAll(attendu);

    assertThat(manquants).as("%s du manifeste absents du schéma reconstruit", quoi).isEmpty();
    assertThat(superflus)
        .as("%s absents du manifeste mais présents dans le schéma reconstruit", quoi)
        .isEmpty();
  }
}
