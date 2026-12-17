-- Add the saved forecast unit label to demand plan summaries and source detail.
ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_plan_units;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_plan_units(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb;
BEGIN
 result:=qerp_module_internal.pp_forecast_before_plan_units(_action,_data);
 IF _action='list_plans' THEN
  SELECT jsonb_set(result,'{rows}',coalesce(jsonb_agg(jsonb_set(entry.value,'{unit}',
   to_jsonb(coalesce((SELECT min(l.unit_name) FROM public.production_forecast_lines l
    WHERE l.forecast_id=(entry.value->>'forecast_id')::uuid AND l.site_code=entry.value->>'site'
     AND l.item_code=entry.value->>'product' AND l.need_date=(entry.value->>'date')::date),'')),true) ORDER BY entry.ordinality),'[]'::jsonb),true)
  INTO result FROM jsonb_array_elements(result->'rows') WITH ORDINALITY entry(value,ordinality);
 ELSIF _action='read_plan' THEN
  result:=jsonb_set(result,'{unit}',to_jsonb(coalesce((SELECT min(l.unit_name) FROM public.production_forecast_lines l
   WHERE l.forecast_id=(result->>'forecast_id')::uuid AND l.site_code=result->>'site'
    AND l.item_code=result->>'product' AND l.need_date=(result->>'date')::date),'')),true);
 END IF;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
