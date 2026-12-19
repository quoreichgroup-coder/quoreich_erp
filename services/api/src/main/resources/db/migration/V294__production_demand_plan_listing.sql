-- Read-only, tenant-scoped publication history for the Production reporting workspace.
ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_plan_listing;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_plan_listing(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); result jsonb;
BEGIN
 IF _action<>'list_plans' OR _action IS NULL THEN RETURN qerp_module_internal.pp_forecast_before_plan_listing(_action,_data); END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t
 THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE
 THEN RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
 IF _data-ARRAY['expected_tenant','after']<>'{}'::jsonb OR (_data ? 'after' AND (_data->>'after') !~ '^[1-9][0-9]{0,8}$')
 THEN RAISE EXCEPTION 'Curseur invalide' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.version DESC) INTO result FROM (
  SELECT d.id,d.version,d.forecast_id,f.version AS forecast_version,f.filename AS forecast_filename,
   d.site_code AS site,d.item_code AS product,d.need_date AS date,d.forecast_quantity::text AS forecast_quantity,
   d.sales_quantity::text AS sales_quantity,d.demand_quantity::text AS demand_quantity,
   (SELECT coalesce(jsonb_agg(DISTINCT l.source_ref ORDER BY l.source_ref),'[]'::jsonb)
    FROM public.production_forecast_lines l WHERE l.forecast_id=d.forecast_id AND l.site_code=d.site_code
     AND l.item_code=d.item_code AND l.need_date=d.need_date) AS forecast_sources,
   coalesce((SELECT jsonb_agg(x.value->>'id' ORDER BY x.value->>'id') FROM jsonb_array_elements(d.simulation->'lines') x(value)),'[]'::jsonb) AS sales_line_ids,
   d.created_at
  FROM public.production_demand_plans d JOIN public.production_forecasts f ON f.id=d.forecast_id AND f.tenant_id=d.tenant_id
  WHERE d.tenant_id=t AND (NOT (_data ? 'after') OR d.version<(_data->>'after')::integer)
  ORDER BY d.version DESC LIMIT 50
 ) p;
 RETURN jsonb_build_object('tenant_id',t,'rows',coalesce(result,'[]'::jsonb));
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
