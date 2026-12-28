-- V540 : index des clés étrangères du grand livre, droits ramenés au nécessaire.
-- Supprimer un brouillon ou un compte, ou changer un compte, relisait en entier chaque table qui les cite.
CREATE INDEX gl_control_reviews_entry_idx ON public.gl_control_reviews (entry_id);
CREATE INDEX gl_recurring_runs_entry_idx ON public.gl_recurring_runs (entry_id);
CREATE INDEX gl_recurring_runs_reversal_idx ON public.gl_recurring_runs (reversal_entry_id) WHERE reversal_entry_id IS NOT NULL;
CREATE INDEX gl_transfer_links_reversal_idx ON public.gl_transfer_links (reversal_entry_id) WHERE reversal_entry_id IS NOT NULL;
CREATE INDEX gl_transfer_links_tenant_idx ON public.gl_transfer_links (tenant_id);
CREATE INDEX gl_lettering_lines_tenant_idx ON public.gl_lettering_lines (tenant_id);
CREATE INDEX gl_account_history_tenant_idx ON public.gl_account_history (tenant_id);
CREATE INDEX gl_accounts_parent_idx ON public.gl_accounts (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX gl_accounts_replaced_by_idx ON public.gl_accounts (replaced_by) WHERE replaced_by IS NOT NULL;
CREATE INDEX chart_import_rows_account_idx ON public.chart_import_rows (account_id) WHERE account_id IS NOT NULL;
CREATE INDEX chart_mapping_lines_account_idx ON public.chart_mapping_lines (source_account_id);

-- Index couverts par un autre index commençant par les mêmes colonnes.
DROP INDEX public.idx_gl_audit_logs_tenant;
DROP INDEX public.chart_mapping_lines_source;

-- Tables écrites seulement par les fonctions de la base : aucune règle n'autorisait déjà d'écriture directe.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  public.accounting_journals, public.annex_note_groups, public.annex_notes, public.chart_import_rows, public.chart_import_runs,
  public.chart_mapping_lines, public.chart_mappings, public.chart_migrations, public.fiscal_calendar_audit, public.fiscal_modules,
  public.fiscal_periods, public.fiscal_years, public.framework_keyword_hints, public.framework_quality_rules,
  public.framework_reference_accounts, public.framework_role_expectations, public.framework_versions, public.fx_revaluation_runs,
  public.gl_account_history, public.journal_batches, public.report_layouts, public.report_line_rules, public.report_lines
  FROM authenticated;
