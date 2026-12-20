-- Reuse a validated operation as a copy in a saved draft. The ordinary save
-- contract still validates the entire routing and enforces contributor separation.
ALTER FUNCTION public.production_routing(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_routing(text,jsonb) RENAME TO pp_routing_review_action;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_routing_review_action(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_routing(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 tenant uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 target public.production_routings; source public.production_routings; op public.production_routing_operations;
 prior public.production_routing_requests; req uuid; payload jsonb; result jsonb; operations jsonb; reference jsonb;
BEGIN
 IF _action IS NULL OR _action NOT IN ('operation_options','reuse_operation') THEN
  RETURN qerp_module_internal.pp_routing_review_action(_action,_data);
 END IF;
 IF tenant IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
 OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM tenant THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.manage') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de préparation requis' USING ERRCODE='42501'; END IF;
 IF _action='reuse_operation' THEN
  IF _data-ARRAY['expected_tenant','id','row_version','request_id','source_operation_id','source_routing_version']<>'{}'::jsonb
   OR _data->>'request_id' IS NULL THEN RAISE EXCEPTION 'Paramètres de reprise invalides' USING ERRCODE='22023'; END IF;
  req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
  PERFORM t.id FROM public.tenants t WHERE t.id=tenant FOR UPDATE;
  SELECT x.* INTO prior FROM public.production_routing_requests x WHERE x.tenant_id=tenant AND x.actor_id=actor AND x.request_id=req;
  IF FOUND THEN
   IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé déjà utilisée' USING ERRCODE='22023'; END IF;
   RETURN prior.response;
  END IF;
 ELSIF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023';
 END IF;
 SELECT r.* INTO target FROM public.production_routings r WHERE r.tenant_id=tenant AND r.id=(_data->>'id')::uuid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Gamme inaccessible' USING ERRCODE='42501'; END IF;
 IF target.state<>'draft' THEN RAISE EXCEPTION 'Gamme en brouillon requise' USING ERRCODE='55000'; END IF;
 IF _action='operation_options' THEN
  RETURN jsonb_build_object('tenant_id',tenant,'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',o.id,'code',r.code,'revision',r.revision,'row_version',r.row_version,'position',o.position,'name',o.name,
    'post',o.resource_snapshot->>'code','setup_minutes',o.setup_minutes::text,'run_minutes',o.run_minutes::text)
    ORDER BY r.code,r.revision,o.position)
   FROM public.production_routings r JOIN public.production_routing_operations o ON o.tenant_id=tenant AND o.routing_id=r.id
   JOIN public.production_work_center_bindings b ON b.tenant_id=tenant AND b.id=o.binding_id
   WHERE r.tenant_id=tenant AND r.state='approved' AND r.site_id=target.site_id AND r.unit_id=target.unit_id AND r.base_quantity=target.base_quantity
   AND b.site_id=target.site_id AND b.row_version=o.binding_version AND b.source_snapshot=o.resource_snapshot
   AND (qerp_module_internal.pp_resource_document(tenant,b.id)->>'usable')::boolean),'[]'::jsonb));
 END IF;
 IF target.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Brouillon modifié' USING ERRCODE='40001'; END IF;
 SELECT o.* INTO op FROM public.production_routing_operations o WHERE o.tenant_id=tenant AND o.id=(_data->>'source_operation_id')::uuid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Opération inaccessible' USING ERRCODE='42501'; END IF;
 SELECT r.* INTO STRICT source FROM public.production_routings r WHERE r.tenant_id=tenant AND r.id=op.routing_id;
 IF source.state<>'approved' OR source.site_id<>target.site_id OR source.unit_id<>target.unit_id OR source.base_quantity<>target.base_quantity THEN
  RAISE EXCEPTION 'Opération approuvée du même site, de même unité et de même base requise' USING ERRCODE='22023'; END IF;
 IF source.row_version IS DISTINCT FROM (_data->>'source_routing_version')::integer THEN RAISE EXCEPTION 'Gamme source modifiée' USING ERRCODE='40001'; END IF;
 SELECT jsonb_agg(jsonb_build_object('name',x.name,'binding_id',x.binding_id,'binding_version',x.binding_version,
   'setup_minutes',x.setup_minutes::text,'run_minutes',x.run_minutes::text) ORDER BY x.position) INTO operations
 FROM public.production_routing_operations x WHERE x.tenant_id=tenant AND x.routing_id=target.id;
 operations:=coalesce(operations,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('name',op.name,'binding_id',op.binding_id,
  'binding_version',op.binding_version,'setup_minutes',op.setup_minutes::text,'run_minutes',op.run_minutes::text));
 result:=qerp_module_internal.pp_routing_review_action('save',jsonb_build_object('expected_tenant',tenant,'id',target.id,'row_version',target.row_version,
  'name',target.name,'operations',operations,'request_id',req));
 reference:=jsonb_build_object('routing_id',source.id,'code',source.code,'revision',source.revision,'row_version',source.row_version,
  'operation_id',op.id,'position',op.position,'name',op.name,'binding_id',op.binding_id,'binding_version',op.binding_version,
  'resource_snapshot',op.resource_snapshot,'setup_minutes',op.setup_minutes::text,'run_minutes',op.run_minutes::text,
  'target_position',jsonb_array_length(operations)*10);
 UPDATE public.production_routing_events e SET snapshot=e.snapshot||jsonb_build_object('operation_source',reference)
 WHERE e.tenant_id=tenant AND e.routing_id=target.id AND e.action='save' AND e.snapshot->'after'->>'row_version'=result->>'row_version';
 UPDATE public.production_routing_requests x SET payload=jsonb_build_object('action',_action,'data',_data-'request_id')
 WHERE x.tenant_id=tenant AND x.actor_id=actor AND x.request_id=req;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_routing(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_routing(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
