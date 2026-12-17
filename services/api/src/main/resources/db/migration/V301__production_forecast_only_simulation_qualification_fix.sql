-- Allow a forecast bucket to be simulated without consuming any Sales order lines.
ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_forecast_only_v300;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_forecast_only_v300(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); v_qty numeric; v_item uuid; v_unit uuid;
BEGIN
 IF _action IS DISTINCT FROM 'simulate_sales' OR jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines')<>0 THEN
  RETURN qerp_module_internal.pp_forecast_before_forecast_only(_action,_data);
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Tenant inaccessible' USING ERRCODE='42501';
 END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory'); PERFORM public.require_company_module('Sales');
 IF (public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE)
  OR public.can_access_alert_module('Sales') IS NOT TRUE THEN RAISE EXCEPTION 'Production and Sales access required' USING ERRCODE='42501'; END IF;
 IF _data-ARRAY['expected_tenant','id','site','product','date','lines']<>'{}'::jsonb THEN
  RAISE EXCEPTION 'Unknown parameter' USING ERRCODE='22023';
 END IF;
 SELECT sum(l.quantity),l.item_id,l.unit_id INTO v_qty,v_item,v_unit
 FROM public.production_forecasts f JOIN public.production_forecast_lines l ON l.forecast_id=f.id
 WHERE f.tenant_id=t AND f.id=(_data->>'id')::uuid AND l.site_code=_data->>'site' AND l.item_code=_data->>'product' AND l.need_date=(_data->>'date')::date
 GROUP BY l.item_id,l.unit_id;
 IF v_qty IS NULL THEN RAISE EXCEPTION 'Forecast bucket inaccessible' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.items i WHERE i.tenant_id=t AND i.id=v_item AND i.unit_id=v_unit) THEN
  RAISE EXCEPTION 'Product unit changed' USING ERRCODE='22023';
 END IF;
 RETURN jsonb_build_object('tenant_id',t,'forecast',v_qty::text,'sales','0','consumed','0','residual',v_qty::text,'demand',v_qty::text,'rows','[]'::jsonb);
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
