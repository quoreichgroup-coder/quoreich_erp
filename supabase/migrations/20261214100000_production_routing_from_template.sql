-- Start a new independent draft with the operations of an approved revision.
ALTER FUNCTION public.production_routing(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_routing(text,jsonb) RENAME TO pp_routing_operation_action;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_routing_operation_action(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_routing(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 tenant uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); req uuid;
 source public.production_routings; bom public.production_boms; prior public.production_routing_requests;
 fingerprint jsonb; ops jsonb; reference jsonb; result jsonb;
BEGIN
 IF _action IS DISTINCT FROM 'create_from_template' THEN
  RETURN qerp_module_internal.pp_routing_operation_action(_action,_data);
 END IF;
 IF actor IS NULL OR tenant IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
  OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM tenant THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.manage') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de préparation requis' USING ERRCODE='42501'; END IF;
 IF _data-ARRAY['expected_tenant','request_id','template_id','template_version','source_bom_id','source_bom_version']<>'{}'::jsonb
  OR _data->>'request_id' IS NULL THEN RAISE EXCEPTION 'Paramètres de copie invalides' USING ERRCODE='22023'; END IF;
 req:=(_data->>'request_id')::uuid;
 fingerprint:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM t.id FROM public.tenants t WHERE t.id=tenant FOR UPDATE;
 SELECT x.* INTO prior FROM public.production_routing_requests x WHERE x.tenant_id=tenant AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF prior.payload IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN prior.response;
 END IF;
 SELECT r.* INTO source FROM public.production_routings r WHERE r.tenant_id=tenant AND r.id=(_data->>'template_id')::uuid FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Gamme inaccessible' USING ERRCODE='42501'; END IF;
 IF source.row_version IS DISTINCT FROM (_data->>'template_version')::integer THEN RAISE EXCEPTION 'Modèle modifié' USING ERRCODE='40001'; END IF;
 IF source.state<>'approved' THEN RAISE EXCEPTION 'Modèle approuvé requis' USING ERRCODE='55000'; END IF;
 SELECT b.* INTO bom FROM public.production_boms b WHERE b.tenant_id=tenant AND b.id=(_data->>'source_bom_id')::uuid FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
 IF bom.site_id<>source.site_id OR bom.unit_id<>source.unit_id OR bom.base_quantity<>source.base_quantity THEN
  RAISE EXCEPTION 'Le site, l’unité et la base doivent correspondre au modèle' USING ERRCODE='22023'; END IF;
 PERFORM qerp_module_internal.pp_routing_require_references(tenant,source.id);
 SELECT jsonb_agg(jsonb_build_object('name',o.name,'binding_id',o.binding_id,'binding_version',o.binding_version,
   'setup_minutes',o.setup_minutes::text,'run_minutes',o.run_minutes::text) ORDER BY o.position)
 INTO ops FROM public.production_routing_operations o WHERE o.tenant_id=tenant AND o.routing_id=source.id;
 result:=qerp_module_internal.pp_routing_operation_action('create',jsonb_build_object('expected_tenant',tenant,'request_id',req,
  'source_bom_id',bom.id,'source_bom_version',_data->'source_bom_version','name',source.name,'operations',ops));
 reference:=jsonb_build_object('id',source.id,'code',source.code,'revision',source.revision,'row_version',source.row_version,
  'operations',(SELECT jsonb_agg(jsonb_build_object('id',o.id,'position',o.position) ORDER BY o.position)
  FROM public.production_routing_operations o WHERE o.tenant_id=tenant AND o.routing_id=source.id));
 UPDATE public.production_routing_events e SET snapshot=e.snapshot||jsonb_build_object('template_source',reference)
 WHERE e.tenant_id=tenant AND e.routing_id=(result->>'id')::uuid AND e.action='create';
 UPDATE public.production_routing_requests x SET payload=fingerprint WHERE x.tenant_id=tenant AND x.actor_id=actor AND x.request_id=req;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_routing(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_routing(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
