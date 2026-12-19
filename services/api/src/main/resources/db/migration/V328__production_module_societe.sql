-- V328 : tables de la Production rattachées au module Production (activation par société).
-- V271–V308 créent core_sites, core_site_events et les tables production_* avec la RLS, sans
-- module dans company_resource_module() ni les quatre politiques restrictives company_module_*
-- (CompanySetupIT). Les fonctions Production exigent déjà require_company_module('Production').
CREATE OR REPLACE FUNCTION public.company_resource_module(_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
 SELECT CASE
 WHEN _name ~ '^eam_' OR _name='maintenance' THEN 'Maintenance'
 WHEN _name ~ '^(production_|core_site)' THEN 'Production'
 WHEN _name IN ('attachment_categories','attachment_settings','document_templates','document_template_versions','document_counters') THEN 'Admin'
 WHEN _name IN ('request_document_edition','retry_document_edition') THEN 'AR'
 WHEN _name IN ('save_document_template','publish_document_template','set_default_document_template','install_purchase_order_templates','ensure_attachment_categories') THEN 'Admin'
 WHEN _name IN ('workflow_rules','workflow_instances') THEN 'AP'
 WHEN _name IN ('pr','po','gr') THEN 'Procurement'
 WHEN _name IN ('so','dn') THEN 'Sales'
 WHEN _name ~ '(crm|opportunit|contact)' THEN 'CRM'
 WHEN _name ~ '(^|_)(hr|payroll|employee|employees|my_time|time_request)(_|$)' THEN 'HR'
 WHEN _name ~ '(budget)' THEN 'Budget'
 WHEN _name ~ '(inventory|stock|^items$|^item_|warehouse|replenishment)' THEN 'Inventory'
 WHEN _name ~ '(treasury|bank_|cashflow|settlement)' THEN 'Treasury'
 WHEN _name ~ '(asset|depreciation)' THEN 'FixedAssets'
 WHEN _name ~ '(procurement|purchase|^po_|_po$|^gr_|grni|goods_receipt|requisition|rfq|import_file|tracking|shipment|landed_cost|customs)' THEN 'Procurement'
 WHEN _name ~ '(sales|quotation|quote|delivery|^so_|^dn_|customer_return)' THEN 'Sales'
 WHEN _name ~ '(expense)' THEN 'Expenses'
 WHEN _name ~ '(project)' THEN 'ProjectAccounting'
 WHEN _name ~ '(risk)' THEN 'RiskManagement'
 WHEN _name ~ '(compliance)' THEN 'Compliance'
 WHEN _name ~ '(^ar_|_ar_|customer|dunning|receivable)' THEN 'AR'
 WHEN _name ~ '(^ap_|_ap_|supplier|payable|withholding)' THEN 'AP'
 WHEN _name ~ '(report|annex|consolidated_cfo|ai_analysis)' THEN 'Reporting'
 WHEN _name ~ '(accounting|^gl_|chart|journal|fiscal|period|analytic|tax_code|posting|framework|syscohada|^currency|^exchange_rate|^fx_|^payments?$|^mapping_|quality_rule|^import_profiles$|^import_settings$)' THEN 'GL'
 WHEN _name IN ('issued_documents','document_attachments') THEN 'Reporting'
 ELSE NULL END
$function$;

DO $mig$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity
      AND public.company_resource_module(c.relname)='Production'
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname AND p.policyname='company_module_read')
    ORDER BY c.relname
  LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Production'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Production'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Production''))) WITH CHECK ((SELECT public.company_module_active(''Production'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Production'')))', t);
  END LOOP;
END $mig$;

-- V275 : la fonction d'état et l'agrégat de fractions restaient exécutables par tous (PUBLIC).
-- Seules les fonctions Production SECURITY DEFINER (propriétaire) les appellent.
REVOKE ALL ON FUNCTION qerp_module_internal.pp_fraction_add(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_fraction_sum(jsonb) FROM PUBLIC,anon,authenticated;

-- V290 : le point d'entrée production_version déléguait sans contrôler lui-même le module ;
-- la règle commune veut que chaque fonction exposée l'appelle (CompanySetupIT). Corps inchangé sinon,
-- droits conservés par CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION public.production_version(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb; labels jsonb;
BEGIN
 PERFORM public.require_company_module('Production');
 result:=qerp_module_internal.pp_version_before_path_labels(_action,_data);
 IF _action='calculate' THEN
  WITH ids AS (
   SELECT DISTINCT member.id::uuid AS id
   FROM jsonb_array_elements(result->'requirements'->'contributions') AS contribution(value)
   CROSS JOIN LATERAL jsonb_array_elements_text(contribution.value->'path') AS member(id)
  )
  SELECT coalesce(jsonb_object_agg(i.id::text,i.code),'{}'::jsonb) INTO labels
  FROM ids JOIN public.items i ON i.id=ids.id AND i.tenant_id=(result->>'tenant_id')::uuid;
  result:=jsonb_set(result,'{requirements,path_codes}',labels);
 END IF;
 RETURN result;
END $fn$;
