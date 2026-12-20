-- Attach the names required by this calculation only, once per distinct item.
ALTER FUNCTION public.production_version(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_version(text,jsonb) RENAME TO pp_version_before_path_labels;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_version_before_path_labels(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_version(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb; labels jsonb;
BEGIN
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
REVOKE ALL ON FUNCTION public.production_version(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_version(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
