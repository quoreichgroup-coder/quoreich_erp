-- V163: retain activation boundaries after V162 and close shared-entry gaps.
-- Financial calculations, periods and accessible-tenant resolution remain in their original bodies.

CREATE OR REPLACE FUNCTION public.resolve_all_erp_alerts(_module text DEFAULT NULL::text,_severity text DEFAULT NULL::text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _count integer;
BEGIN
 IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.is_tenant_admin() THEN
   RAISE EXCEPTION 'Administrateur de la société requis' USING ERRCODE='42501'; END IF;
 UPDATE public.erp_alerts a SET is_resolved=true,resolved_at=now(),resolved_by=auth.uid()
 WHERE a.tenant_id=_tenant AND NOT a.is_resolved AND public.can_access_alert_module(a.module)
   AND (_module IS NULL OR a.module=_module) AND (_severity IS NULL OR a.severity=_severity);
 GET DIAGNOSTICS _count=ROW_COUNT;
 RETURN _count;
END $function$;

-- Supported singular payment documents share the existing payments table's GL ownership.
CREATE OR REPLACE FUNCTION public.company_resource_module(_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
 SELECT CASE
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

DO $migration$
DECLARE _table record; _module text; _read text; _write text;
BEGIN
 FOR _table IN SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity ORDER BY c.relname
 LOOP
   _module:=public.company_resource_module(_table.relname);
   IF _module IS NULL OR _module='Admin' THEN CONTINUE; END IF;
   -- An uncorrelated subquery lets PostgreSQL resolve a fixed module once per statement.
   _write:=format('(SELECT public.company_module_active(%L))',_module); _read:=_write;
   IF _table.relname='customers' THEN
     _read:='((SELECT public.company_module_active(''AR'')) OR (SELECT public.company_module_active(''Sales'')) OR (SELECT public.company_module_active(''CRM'')))';
   ELSIF _table.relname IN ('items','warehouses') THEN
     _read:='((SELECT public.company_module_active(''Inventory'')) OR (SELECT public.company_module_active(''Procurement'')) OR (SELECT public.company_module_active(''Sales'')))';
   ELSIF _table.relname='document_attachments' THEN
     _write:='public.company_module_active(public.company_resource_module(doc_type))'; _read:=_write;
   ELSIF _table.relname='issued_documents' THEN
     _write:='public.company_module_active(CASE WHEN po_id IS NULL THEN ''AR'' ELSE ''Procurement'' END)'; _read:=_write;
   ELSIF _table.relname='workflow_rules' THEN
     _write:='public.company_module_active(module)'; _read:=_write;
   ELSIF _table.relname='workflow_instances' THEN
     _write:='public.company_module_active(public.company_resource_module(reference_type))'; _read:=_write;
   END IF;
   EXECUTE format('DROP POLICY IF EXISTS company_module_read ON public.%I',_table.relname);
   EXECUTE format('DROP POLICY IF EXISTS company_module_insert ON public.%I',_table.relname);
   EXECUTE format('DROP POLICY IF EXISTS company_module_update ON public.%I',_table.relname);
   EXECUTE format('DROP POLICY IF EXISTS company_module_delete ON public.%I',_table.relname);
   EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (%s)',_table.relname,_read);
   EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)',_table.relname,_write);
   EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',_table.relname,_write,_write);
   EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (%s)',_table.relname,_write);
 END LOOP;
END $migration$;

-- This helper checks only requested sources that were already accessible to the caller.
-- Missing activation aborts the whole consolidation; it never filters financial source rows.
CREATE OR REPLACE FUNCTION public.require_consolidated_company_modules(_tenant_ids uuid[],_include_operational boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE _source record; _missing text[]; _required text[]:=ARRAY['Reporting','GL','AR','AP','Treasury']::text[];
BEGIN
 PERFORM public.require_company_module('Reporting');
 IF coalesce(_include_operational,false) THEN _required:=_required||ARRAY['ProjectAccounting','RiskManagement']::text[]; END IF;
 FOR _source IN SELECT a.id,a.name FROM public.get_accessible_tenants() a WHERE a.id=ANY(_tenant_ids) ORDER BY a.id
 LOOP
   SELECT array_agg(r.module ORDER BY r.module) INTO _missing
   FROM unnest(_required) r(module)
   WHERE NOT EXISTS (
     SELECT 1 FROM public.company_setup s JOIN public.tenant_modules m ON m.tenant_id=s.tenant_id
     WHERE s.tenant_id=_source.id AND s.status='complete' AND m.module_name=r.module AND m.status='active');
   IF cardinality(_missing)>0 THEN
     RAISE EXCEPTION 'module_inactive: société sélectionnée « % » : activez les modules % avant de consolider',
       _source.name,array_to_string(_missing,', ') USING ERRCODE='42501';
   END IF;
 END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public.require_consolidated_company_modules(uuid[],boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Capture only newly introduced/replaced business functions. Already guarded bodies are never copied over originals.
DO $migration$
DECLARE _fn record; _definition text; _module text; _call text; _body text; _guard text; _out text;
BEGIN
 FOR _fn IN SELECT p.*,pg_get_functiondef(p.oid) AS definition,pg_get_function_arguments(p.oid) AS arguments,
     pg_get_function_result(p.oid) AS result
   FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.prokind='f' AND p.prosecdef AND p.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype)
     AND has_function_privilege('authenticated',p.oid,'EXECUTE')
     AND p.prosrc NOT LIKE '%company_module_guard%'
     AND p.proname NOT LIKE 'company_%'
     AND p.proname NOT LIKE 'has_%' AND p.proname NOT LIKE 'legacy_has_%'
     AND p.proname NOT IN ('get_user_tenant_id','get_accessible_tenants','is_tenant_admin','my_access','tenant_has_any_role',
       'set_erp_role_permissions',
       'module_role_held','module_role_tenant','module_role_set','caller_tenant_matches','language_allowed',
       'create_tenant_for_user','join_tenant','create_tenant_invitation','revoke_tenant_invitation',
       'set_company_identity','set_company_language_settings','set_my_language_preferences','my_language_context',
       'save_company_setup_step','finish_company_setup','preview_module_activation','activate_module_group','deactivate_company_module',
       'canonical_company_module','require_company_module','can_access_alert_module','mark_all_erp_alerts_read','resolve_all_erp_alerts','resolve_erp_alert')
   ORDER BY p.oid
 LOOP
   _module:=coalesce(public.company_resource_module(_fn.proname),'GL');
   _guard:=format('PERFORM public.require_company_module(%L);',_module);
   IF _fn.proname IN ('register_attachment','attachment_doc_in_my_tenant') THEN
     _guard:='PERFORM public.require_company_module(public.company_resource_module($1));';
   ELSIF _fn.proname='delete_attachment' THEN
     _guard:='PERFORM public.require_company_module((SELECT public.company_resource_module(a.doc_type) FROM public.document_attachments a WHERE a.id=$1 AND a.tenant_id=public.get_user_tenant_id(auth.uid())));';
   END IF;
   _definition:=regexp_replace(_fn.definition,'^CREATE OR REPLACE FUNCTION public\.','CREATE OR REPLACE FUNCTION qerp_module_internal.');
   EXECUTE _definition;
   SELECT string_agg('$'||x.i,',' ORDER BY x.i) INTO _call FROM generate_series(1,_fn.pronargs) x(i);
   _call:=format('qerp_module_internal.%I(%s)',_fn.proname,coalesce(_call,''));
   IF _fn.proretset THEN _body:='RETURN QUERY SELECT * FROM '||_call||';';
   ELSIF _fn.prorettype='void'::regtype THEN _body:='PERFORM '||_call||'; RETURN;';
   ELSIF _fn.proargmodes IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(_fn.proargmodes) m WHERE m IN ('o','b')) THEN
     SELECT string_agg(quote_ident(_fn.proargnames[i]),',' ORDER BY i) INTO _out
       FROM generate_subscripts(_fn.proargmodes,1) i WHERE _fn.proargmodes[i] IN ('o','b');
     _body:='SELECT * INTO '||_out||' FROM '||_call||'; RETURN;';
   ELSE _body:='RETURN '||_call||';'; END IF;
   EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS %s LANGUAGE plpgsql %s SECURITY DEFINER %s PARALLEL UNSAFE SET search_path=pg_catalog,public AS %L',
     _fn.proname,_fn.arguments,_fn.result,CASE WHEN _fn.provolatile='v' THEN 'VOLATILE' ELSE 'STABLE' END,
     CASE WHEN _fn.proisstrict THEN 'STRICT' ELSE 'CALLED ON NULL INPUT' END,
     'BEGIN /* company_module_guard */ '||_guard||' '||_body||' END;');
 END LOOP;
END $migration$;

-- Both consolidated entry points share the same source precondition and unchanged private calculations.
DO $migration$
DECLARE _fn record; _call text;
BEGIN
 FOR _fn IN SELECT p.*,pg_get_function_arguments(p.oid) AS arguments,pg_get_function_result(p.oid) AS result
   FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname IN ('get_consolidated_cfo_kpis','get_consolidated_cfo_trends')
 LOOP
   SELECT string_agg('$'||x.i,',' ORDER BY x.i) INTO _call FROM generate_series(1,_fn.pronargs) x(i);
   EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS %s LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL UNSAFE SET search_path=pg_catalog,public AS %L',
     _fn.proname,_fn.arguments,_fn.result,
     'BEGIN /* company_module_guard */ PERFORM public.require_consolidated_company_modules($1,'
       ||CASE WHEN _fn.proname='get_consolidated_cfo_kpis' THEN 'true' ELSE 'false' END||'); RETURN QUERY SELECT * FROM '
       ||format('qerp_module_internal.%I(%s)',_fn.proname,_call)||'; END;');
 END LOOP;
END $migration$;

-- Issued purchase orders and customer invoices retain their own module boundary on retries.
CREATE OR REPLACE FUNCTION public.retry_document_edition(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE _module text;
BEGIN
 /* company_module_guard */
 SELECT CASE WHEN d.po_id IS NULL THEN 'AR' ELSE 'Procurement' END INTO _module
 FROM public.issued_documents d WHERE d.id=_id AND d.tenant_id=public.get_user_tenant_id(auth.uid());
 IF _module IS NULL THEN RAISE EXCEPTION 'Édition introuvable' USING ERRCODE='QG038'; END IF;
 PERFORM public.require_company_module(_module);
 RETURN qerp_module_internal.retry_document_edition(_id);
END $function$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
