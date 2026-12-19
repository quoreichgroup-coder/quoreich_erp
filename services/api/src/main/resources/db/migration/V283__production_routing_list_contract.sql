-- Correct JSON operator precedence in the routing cursor and qualify empty/full pages.
ALTER FUNCTION public.production_routing(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_routing(text,jsonb) RENAME TO pp_routing_draft_action;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_routing_draft_action(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_routing(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
BEGIN
 IF _action IS DISTINCT FROM 'list' THEN RETURN qerp_module_internal.pp_routing_draft_action(_action,_data); END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
  OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
 IF _data-ARRAY['expected_tenant','after']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
 IF _data ? 'after' AND (jsonb_typeof(_data->'after') IS DISTINCT FROM 'object'
  OR (_data->'after')-ARRAY['code','id']<>'{}'::jsonb
  OR jsonb_typeof(_data->'after'->'code') IS DISTINCT FROM 'string' OR nullif(_data->'after'->>'code','') IS NULL
  OR jsonb_typeof(_data->'after'->'id') IS DISTINCT FROM 'string' OR nullif(_data->'after'->>'id','') IS NULL) THEN
  RAISE EXCEPTION 'Curseur invalide' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code,x.id) FROM (
  SELECT rr.id,rr.code,rr.name,rr.revision,rr.row_version,rr.state,rr.item_id,rr.site_id FROM public.production_routings rr
  WHERE rr.tenant_id=t AND (NOT(_data ? 'after') OR (rr.code,rr.id)>(_data->'after'->>'code',(_data->'after'->>'id')::uuid))
  ORDER BY rr.code,rr.id LIMIT 100) x),'[]'::jsonb));
END $fn$;
REVOKE ALL ON FUNCTION public.production_routing(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_routing(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
