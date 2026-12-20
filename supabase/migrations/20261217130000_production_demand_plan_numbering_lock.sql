-- Plan version numbers are tenant-wide; serialize allocations across independent forecasts.
ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_plan_number_lock;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_plan_number_lock(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
BEGIN
 IF _action<>'publish_bucket' OR _action IS NULL THEN
  RETURN qerp_module_internal.pp_forecast_before_plan_number_lock(_action,_data);
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t
 THEN RETURN qerp_module_internal.pp_forecast_before_plan_number_lock(_action,_data); END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory'); PERFORM public.require_company_module('Sales');
 IF public.has_permission(actor,'production.manage') IS NOT TRUE OR public.can_access_alert_module('Sales') IS NOT TRUE
 THEN RAISE EXCEPTION 'Gestion Production et accès Ventes requis' USING ERRCODE='42501'; END IF;
 IF _data-ARRAY['expected_tenant','id','site','product','date','lines']<>'{}'::jsonb
  OR jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array'
  OR coalesce(_data->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN RETURN qerp_module_internal.pp_forecast_before_plan_number_lock(_action,_data); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('pp-plan-version:'||t::text,0));
 RETURN qerp_module_internal.pp_forecast_before_plan_number_lock(_action,_data);
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
