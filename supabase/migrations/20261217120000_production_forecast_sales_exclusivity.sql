-- A selected order line can be consumed only once across buckets of one forecast version.
ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_sales_exclusivity;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_sales_exclusivity(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); result jsonb; forecast uuid;
BEGIN
 IF _action<>'publish_bucket' OR _action IS NULL THEN
  RETURN qerp_module_internal.pp_forecast_before_sales_exclusivity(_action,_data);
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t
 THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory'); PERFORM public.require_company_module('Sales');
 IF public.has_permission(actor,'production.manage') IS NOT TRUE OR public.can_access_alert_module('Sales') IS NOT TRUE
 THEN RAISE EXCEPTION 'Gestion Production et accès Ventes requis' USING ERRCODE='42501'; END IF;
 -- Forward malformed requests to the canonical validator without inspecting their contents.
 IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR coalesce(_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN RETURN qerp_module_internal.pp_forecast_before_sales_exclusivity(_action,_data); END IF;
 forecast:=(_data->>'id')::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended('pp-plan:'||t::text||':'||forecast::text,0));
 IF EXISTS (
  SELECT FROM public.production_demand_plans p
  CROSS JOIN LATERAL jsonb_array_elements(p.simulation->'lines') old_line(value)
  CROSS JOIN LATERAL jsonb_array_elements(_data->'lines') new_line(value)
  WHERE p.tenant_id=t AND p.forecast_id=forecast AND old_line.value->>'id'=new_line.value->>'id'
   AND (p.site_code IS DISTINCT FROM _data->>'site' OR p.item_code IS DISTINCT FROM _data->>'product'
    OR p.need_date IS DISTINCT FROM (_data->>'date')::date)
 ) THEN RAISE EXCEPTION 'Cette ligne de commande est déjà affectée à un autre besoin de cette prévision.' USING ERRCODE='55000'; END IF;
 RETURN qerp_module_internal.pp_forecast_before_sales_exclusivity(_action,_data);
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
