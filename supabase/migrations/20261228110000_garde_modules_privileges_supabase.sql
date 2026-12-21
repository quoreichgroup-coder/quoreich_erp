-- V411 : fonctions internes rendues exécutables par « authenticated » sur Supabase seulement (dérive de privilèges).
--
-- Constat du 20/12/2026 sur la production : 31 fonctions de public sont exécutables par authenticated dans le nuage et
-- pas sur site (privilèges par défaut de Supabase sur les fonctions créées par postgres ; les migrations ne retirent
-- que PUBLIC). Les boucles de garde de module (V163 et suivantes) enveloppent toute fonction SECURITY DEFINER
-- exécutable par authenticated : dans le nuage seulement, elles ont donc mis une garde « GL » / « AR » sur six
-- fonctions internes. seed_tenant_system_roles, appelée à la création d'une société (qui n'a pas encore le module
-- GL), refusait alors toute création de société (42501 module_inactive). Les mêmes fonctions, appelables par un
-- utilisateur avec n'importe quelle société en paramètre, contredisaient V101 (isolation des sociétés).
--
-- Correction, sans effet là où il n'y a pas de dérive (sur site) :
--  1. pour chacune des six fonctions enveloppées, le corps d'origine (copie gardée dans qerp_module_internal) est
--     remis dans public, puis la copie est supprimée ;
--  2. l'exécution est retirée à PUBLIC, anon et authenticated sur les 30 fonctions de la dérive (les fonctions de
--     déclencheur ne s'appellent pas directement : le retrait les aligne sur le site, sans autre effet).
DO $correctif$
DECLARE
  _nom text;
  _interne oid;
  _publique oid;
  _def text;
BEGIN
  FOREACH _nom IN ARRAY ARRAY['apply_accounting_framework_to','document_analytic_values','impute_ar_revenue_line',
                              'posting_account','posting_roles_label','seed_tenant_system_roles'] LOOP
    SELECT p.oid INTO _publique FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = _nom AND p.prosrc LIKE '%company_module_guard%';
    SELECT p.oid INTO _interne FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'qerp_module_internal' AND p.proname = _nom;
    IF _publique IS NOT NULL AND _interne IS NOT NULL THEN
      _def := regexp_replace(pg_catalog.pg_get_functiondef(_interne),
                             '^CREATE OR REPLACE FUNCTION qerp_module_internal\.', 'CREATE OR REPLACE FUNCTION public.');
      EXECUTE _def;
      EXECUTE format('DROP FUNCTION qerp_module_internal.%I(%s)', _nom, pg_catalog.pg_get_function_identity_arguments(_interne));
      RAISE NOTICE 'Garde retirée : public.%', _nom;
    END IF;
  END LOOP;
END $correctif$;

DO $privileges$
DECLARE
  _f record;
BEGIN
  FOR _f IN
    SELECT p.oid::regprocedure AS sig FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN (
       'apply_accounting_framework_to','document_analytic_values','impute_ar_revenue_line','posting_account',
       'posting_roles_label','seed_tenant_system_roles','next_document_number',
       'ap_invoice_withholding','assert_required_attachments','assign_ar_invoice_number','audit_authorizations',
       'commercial_document_currency_lines','compute_ar_invoice_line','eam_requisition_line_section','enforce_analytics',
       'guard_analytic_value_hierarchy','guard_ap_opening_invoice','guard_ar_invoice_analytics',
       'guard_journal_line_analytics','guard_profile_tenant','guard_role_assignments','guard_role_in_use',
       'guard_system_roles','guard_tax_code','import_costs_from_ap_invoice','non_stock_item_movement',
       'on_tenant_seed_system_roles','payment_withholding','service_acceptance_check','sum_ar_invoice_lines')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', _f.sig);
  END LOOP;
END $privileges$;
