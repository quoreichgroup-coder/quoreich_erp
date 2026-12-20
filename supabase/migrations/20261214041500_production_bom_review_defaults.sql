-- Present constraints inherited from explicitly linked child revisions before submission.
-- These are proposals only; the existing transactional submission/approval remains authoritative.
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
  'review_constraints',(SELECT jsonb_build_object('valid_from',max(c.valid_from),'valid_until',min(c.valid_until),
    'has_common_period',coalesce(min(c.valid_until)>max(c.valid_from),true),
    'children',coalesce(jsonb_agg(jsonb_build_object('id',c.id,'code',c.code,'revision',c.revision,'row_version',c.row_version,
      'state',c.state,'valid_from',c.valid_from,'valid_until',c.valid_until) ORDER BY c.code,c.revision),'[]'::jsonb))
    FROM (SELECT DISTINCT child.id,child.code,child.revision,child.row_version,child.state,child.valid_from,child.valid_until
      FROM public.production_bom_lines l JOIN public.production_boms child ON child.tenant_id=_tenant AND child.id=l.child_bom_id
      WHERE l.tenant_id=_tenant AND l.bom_id=b.id) c),
  'lines',coalesce((SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object('quantity',l.quantity::text) ORDER BY l.position)
    FROM public.production_bom_lines l WHERE l.bom_id=b.id AND l.tenant_id=_tenant),'[]'::jsonb))
 FROM public.production_boms b WHERE b.id=_id AND b.tenant_id=_tenant;
$fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_bom_document(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
