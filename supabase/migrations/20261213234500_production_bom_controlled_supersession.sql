-- User decision 2026-12-13: approving a successor closes its own source's effectivity.
-- Approved component quantities stay immutable; period changes are atomic and audited.
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_bom_document(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT to_jsonb(b)||jsonb_build_object('base_quantity',b.base_quantity::text,
  'is_latest',NOT EXISTS(SELECT FROM public.production_boms newer WHERE newer.tenant_id=b.tenant_id AND newer.code=b.code AND newer.revision>b.revision),
  'source',(SELECT jsonb_build_object('id',s.id,'code',s.code,'revision',s.revision,'state',s.state,'valid_from',s.valid_from,'valid_until',s.valid_until)
    FROM public.production_boms s WHERE s.id=b.source_id AND s.tenant_id=_tenant),
  'replacement',(SELECT e.snapshot->'replacement' FROM public.production_bom_events e
    WHERE e.tenant_id=_tenant AND e.bom_id=b.id AND e.action='supersede' ORDER BY e.created_at DESC,e.id DESC LIMIT 1),
  'created_by_name',(SELECT p.full_name FROM public.profiles p WHERE p.id=b.created_by AND p.tenant_id=_tenant),
  'submitted_by_name',(SELECT p.full_name FROM public.profiles p WHERE p.id=b.submitted_by AND p.tenant_id=_tenant),
  'approved_by_name',(SELECT p.full_name FROM public.profiles p WHERE p.id=b.approved_by AND p.tenant_id=_tenant),
  'lines',coalesce((SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object('quantity',l.quantity::text) ORDER BY l.position)
    FROM public.production_bom_lines l WHERE l.bom_id=b.id AND l.tenant_id=_tenant),'[]'::jsonb))
 FROM public.production_boms b WHERE b.id=_id AND b.tenant_id=_tenant;
$fn$;

ALTER FUNCTION public.production_bom(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_bom(text,jsonb) RENAME TO pp_review_action;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_review_action(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_bom(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 b public.production_boms; source public.production_boms; blocking public.production_boms;
 r jsonb; before_doc jsonb; after_doc jsonb; replacement jsonb;
BEGIN
 IF _action IS DISTINCT FROM 'approve' THEN
  r:=qerp_module_internal.pp_review_action(_action,_data);
  IF _action='read' AND jsonb_typeof(r->'events')='array' THEN
   r:=jsonb_set(r,'{events}',coalesce((SELECT jsonb_agg(e.value||jsonb_build_object('actor_name',p.full_name) ORDER BY e.ordinality)
    FROM jsonb_array_elements(r->'events') WITH ORDINALITY e(value,ordinality)
    LEFT JOIN public.profiles p ON p.id=(e.value->>'actor_id')::uuid AND p.tenant_id=t),'[]'::jsonb));
  END IF;
  RETURN r;
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
 OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production');
 PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.approve') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit insuffisant pour cette décision' USING ERRCODE='42501'; END IF;
 -- Same tenant lock as all PP mutations: date closure, approval and audit commit together.
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
 IF EXISTS(SELECT FROM public.production_bom_requests x WHERE x.tenant_id=t AND x.actor_id=actor
   AND x.request_id=(_data->>'request_id')::uuid) THEN
  RETURN qerp_module_internal.pp_review_action(_action,_data);
 END IF;
 SELECT x.* INTO b FROM public.production_boms x WHERE x.id=(_data->>'id')::uuid AND x.tenant_id=t;
 IF NOT FOUND OR b.state<>'submitted' OR b.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN
  RETURN qerp_module_internal.pp_review_action(_action,_data);
 END IF;
 IF b.source_id IS NOT NULL THEN
  SELECT x.* INTO source FROM public.production_boms x WHERE x.id=b.source_id AND x.tenant_id=t
    AND x.code=b.code AND x.item_id=b.item_id AND x.site_id=b.site_id AND x.state='approved';
  IF FOUND AND daterange(source.valid_from,source.valid_until,'[)') && daterange(b.valid_from,b.valid_until,'[)') THEN
   IF source.valid_from IS NULL OR b.valid_from IS NULL OR b.valid_from<=source.valid_from THEN
    RAISE EXCEPTION 'Le remplacement doit commencer après le début de la version source' USING ERRCODE='22023'; END IF;
   SELECT parent.* INTO blocking FROM public.production_bom_lines l
    JOIN public.production_boms parent ON parent.id=l.bom_id AND parent.tenant_id=t
    WHERE l.tenant_id=t AND l.child_bom_id=source.id AND parent.state IN ('submitted','approved')
      AND (parent.valid_until IS NULL OR parent.valid_until>b.valid_from)
    ORDER BY parent.code,parent.revision LIMIT 1;
   IF FOUND THEN
    RAISE EXCEPTION 'La nomenclature parente % révision % dépend de la version source après la date de remplacement',blocking.code,blocking.revision
      USING ERRCODE='22023'; END IF;
   before_doc:=qerp_module_internal.pp_bom_document(t,source.id);
   replacement:=jsonb_build_object('id',b.id,'code',b.code,'revision',b.revision,'valid_from',b.valid_from);
   UPDATE public.production_boms x SET valid_until=b.valid_from,row_version=x.row_version+1,updated_at=clock_timestamp()
    WHERE x.id=source.id AND x.tenant_id=t;
   after_doc:=qerp_module_internal.pp_bom_document(t,source.id)||jsonb_build_object('replacement',replacement);
   INSERT INTO public.production_bom_events(tenant_id,bom_id,actor_id,action,snapshot)
    VALUES(t,source.id,actor,'supersede',jsonb_build_object('before',before_doc,'after',after_doc,'replacement',replacement));
  END IF;
 END IF;
 -- The existing approval contract still enforces SoD, exact request replay, dates,
 -- active references, applicable children, graph validity and all other overlaps.
 -- Any refusal rolls back the source update and its audit event as well.
 RETURN qerp_module_internal.pp_review_action(_action,_data);
END $fn$;
REVOKE ALL ON FUNCTION public.production_bom(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_bom(text,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_bom_document(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
