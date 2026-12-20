-- VS-02: independent engineering review. Overlapping routing revision periods are
-- refused; no automatic closure policy is inferred from the separate BOM decision.
ALTER TABLE public.production_routings DROP CONSTRAINT production_routings_state_check;
ALTER TABLE public.production_routings DROP CONSTRAINT production_routings_revision_check;
ALTER TABLE public.production_routings ADD CONSTRAINT production_routings_state_check CHECK(state IN ('draft','submitted','approved','rejected')),
 ADD CONSTRAINT production_routings_revision_check CHECK(revision>0),
 ADD COLUMN source_id uuid, ADD COLUMN valid_from date, ADD COLUMN valid_until date,
 ADD COLUMN submitted_by uuid, ADD COLUMN approved_by uuid,
 ADD CONSTRAINT production_routings_source FOREIGN KEY(tenant_id,source_id) REFERENCES public.production_routings(tenant_id,id),
 ADD CONSTRAINT production_routings_no_fork UNIQUE(tenant_id,source_id),
 ADD CONSTRAINT production_routings_dates CHECK((valid_until IS NULL OR valid_until>valid_from) AND (state='draft' OR valid_from IS NOT NULL));
UPDATE public.erp_permission_catalog SET label='Approuver les nomenclatures et les gammes' WHERE code='production.approve';
ALTER TABLE public.production_routing_events ALTER COLUMN created_at SET DEFAULT clock_timestamp();

CREATE OR REPLACE FUNCTION qerp_module_internal.pp_routing_document(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT to_jsonb(r)||jsonb_build_object('base_quantity',r.base_quantity::text,
  'item_name',i.name,'item_code',i.code,'site_name',s.name,'unit_name',u.name,'site_timezone',s.timezone,
  'is_latest',NOT EXISTS(SELECT FROM public.production_routings newer WHERE newer.tenant_id=_tenant AND newer.code=r.code AND newer.revision>r.revision),
  'source',(SELECT jsonb_build_object('id',x.id,'code',x.code,'revision',x.revision,'valid_from',x.valid_from,'valid_until',x.valid_until)
    FROM public.production_routings x WHERE x.tenant_id=_tenant AND x.id=r.source_id),
  'created_by_name',(SELECT p.full_name FROM public.profiles p WHERE p.tenant_id=_tenant AND p.id=r.created_by),
  'submitted_by_name',(SELECT p.full_name FROM public.profiles p WHERE p.tenant_id=_tenant AND p.id=r.submitted_by),
  'approved_by_name',(SELECT p.full_name FROM public.profiles p WHERE p.tenant_id=_tenant AND p.id=r.approved_by),
  'operations',coalesce((SELECT jsonb_agg(to_jsonb(o)||jsonb_build_object('setup_minutes',o.setup_minutes::text,'run_minutes',o.run_minutes::text,
    'resource_current',qerp_module_internal.pp_resource_document(_tenant,o.binding_id),
    'resource_valid',coalesce((qerp_module_internal.pp_resource_document(_tenant,o.binding_id)->>'usable')::boolean,false)
      AND o.binding_version=b.row_version AND b.site_id=r.site_id) ORDER BY o.position)
   FROM public.production_routing_operations o JOIN public.production_work_center_bindings b ON b.tenant_id=o.tenant_id AND b.id=o.binding_id
   WHERE o.tenant_id=_tenant AND o.routing_id=r.id),'[]'::jsonb))
 FROM public.production_routings r JOIN public.items i ON i.tenant_id=r.tenant_id AND i.id=r.item_id
 JOIN public.core_sites s ON s.tenant_id=r.tenant_id AND s.id=r.site_id
 JOIN public.inventory_units u ON u.tenant_id=r.tenant_id AND u.id=r.unit_id
 WHERE r.tenant_id=_tenant AND r.id=_id;
$fn$;

CREATE FUNCTION qerp_module_internal.pp_routing_require_references(_tenant uuid,_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE r public.production_routings; op public.production_routing_operations; binding jsonb; n integer:=0;
BEGIN
 SELECT x.* INTO STRICT r FROM public.production_routings x WHERE x.tenant_id=_tenant AND x.id=_id;
 PERFORM s.id FROM public.core_sites s WHERE s.tenant_id=_tenant AND s.id=r.site_id AND s.active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Site actif requis' USING ERRCODE='22023'; END IF;
 PERFORM i.id FROM public.items i JOIN public.inventory_units u ON u.tenant_id=i.tenant_id AND u.id=i.unit_id
  WHERE i.tenant_id=_tenant AND i.id=r.item_id AND i.unit_id=r.unit_id AND i.status='active' AND i.item_type='stock'
    AND i.procurement_mode IN ('manufactured','mixed') AND u.active FOR SHARE OF i,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'Produit fabriqué et unité active cohérente requis' USING ERRCODE='22023'; END IF;
 PERFORM b.id FROM public.production_boms b WHERE b.tenant_id=_tenant AND b.id=r.source_bom_id AND b.state='approved'
  AND b.item_id=r.item_id AND b.site_id=r.site_id AND b.unit_id=r.unit_id AND b.base_quantity=r.base_quantity FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'La source approuvée de la gamme est incohérente' USING ERRCODE='22023'; END IF;
 FOR op IN SELECT x.* FROM public.production_routing_operations x WHERE x.tenant_id=_tenant AND x.routing_id=_id ORDER BY x.position LOOP
  n:=n+1;
  PERFORM w.id FROM public.eam_work_centers w JOIN public.production_work_center_bindings b ON b.tenant_id=w.tenant_id AND b.work_center_id=w.id
   WHERE b.tenant_id=_tenant AND b.id=op.binding_id FOR SHARE OF w;
  PERFORM c.id FROM public.eam_calendars c JOIN public.eam_work_centers w ON w.tenant_id=c.tenant_id AND w.calendar_id=c.id
   JOIN public.production_work_center_bindings b ON b.tenant_id=w.tenant_id AND b.work_center_id=w.id
   WHERE b.tenant_id=_tenant AND b.id=op.binding_id FOR SHARE OF c;
  binding:=qerp_module_internal.pp_resource_document(_tenant,op.binding_id);
  IF binding IS NULL OR (binding->>'usable')::boolean IS NOT TRUE OR binding->>'site_id'<>r.site_id::text
   OR (binding->>'row_version')::integer<>op.binding_version OR binding->'source_snapshot' IS DISTINCT FROM op.resource_snapshot THEN
   RAISE EXCEPTION 'Poste modifié ou indisponible : revalider sa source dans le brouillon' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF n NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Une à 200 opérations requises' USING ERRCODE='22023'; END IF;
END $fn$;

ALTER FUNCTION public.production_routing(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_routing(text,jsonb) RENAME TO pp_routing_list_action;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_routing_list_action(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_routing(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); allowed text[];
 r public.production_routings; old public.production_routing_requests; req uuid; payload jsonb; result jsonb; before_doc jsonb;
 new_id uuid; from_date date; until_date date; reason text;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
 IF _action IN ('context','list','read','calculate') THEN
  result:=qerp_module_internal.pp_routing_list_action(_action,_data);
  IF _action='context' THEN result:=result||jsonb_build_object('can_approve',public.has_permission(actor,'production.approve')); END IF;
  IF _action='read' THEN
   result:=jsonb_set(result,'{events}',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('actor_name',p.full_name)
    ORDER BY coalesce((e.snapshot->'after'->>'row_version')::integer,0),e.created_at,e.id)
    FROM public.production_routing_events e LEFT JOIN public.profiles p ON p.tenant_id=t AND p.id=e.actor_id
    WHERE e.tenant_id=t AND e.routing_id=(_data->>'id')::uuid),'[]'::jsonb));
  END IF;
  RETURN result;
 END IF;
 IF _action='create' THEN allowed:=ARRAY['expected_tenant','request_id','source_bom_id','source_bom_version','name','operations'];
 ELSIF _action='save' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','name','operations'];
 ELSIF _action='submit' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','valid_from','valid_until'];
 ELSIF _action IN ('approve','revise') THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version'];
 ELSIF _action IN ('reject','reopen') THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','reason'];
 ELSE RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
 IF _data-allowed<>'{}'::jsonb OR _data->>'request_id' IS NULL THEN RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 IF public.has_permission(actor,CASE WHEN _action IN ('approve','reject') THEN 'production.approve' ELSE 'production.manage' END) IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit insuffisant pour cette décision' USING ERRCODE='42501'; END IF;
 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
 SELECT x.* INTO old FROM public.production_routing_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF old.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN old.response;
 END IF;
 IF _action='create' THEN RETURN qerp_module_internal.pp_routing_list_action(_action,_data); END IF;
 SELECT x.* INTO r FROM public.production_routings x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Gamme inaccessible' USING ERRCODE='42501'; END IF;
 IF r.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Gamme modifiée : recharger' USING ERRCODE='40001'; END IF;
 IF _action IN ('save','submit','revise') AND EXISTS(SELECT FROM public.production_routings x WHERE x.tenant_id=t AND x.code=r.code AND x.revision>r.revision) THEN
  RAISE EXCEPTION 'Utiliser la dernière révision de la gamme' USING ERRCODE='55000'; END IF;
 IF _action='save' THEN
  IF r.state<>'draft' THEN RAISE EXCEPTION 'Seul un brouillon peut être modifié' USING ERRCODE='55000'; END IF;
  RETURN qerp_module_internal.pp_routing_list_action(_action,_data);
 END IF;
 before_doc:=qerp_module_internal.pp_routing_document(t,r.id);
 IF _action='revise' THEN
  IF r.state<>'approved' THEN RAISE EXCEPTION 'Révision approuvée requise' USING ERRCODE='55000'; END IF;
  INSERT INTO public.production_routings(tenant_id,code,revision,source_id,source_bom_id,source_bom_snapshot,site_id,item_id,unit_id,base_quantity,name,created_by,updated_by)
   VALUES(t,r.code,r.revision+1,r.id,r.source_bom_id,r.source_bom_snapshot,r.site_id,r.item_id,r.unit_id,r.base_quantity,r.name,actor,actor) RETURNING id INTO new_id;
  INSERT INTO public.production_routing_operations(tenant_id,routing_id,position,name,binding_id,binding_version,resource_snapshot,setup_minutes,run_minutes)
   SELECT t,new_id,x.position,x.name,x.binding_id,x.binding_version,x.resource_snapshot,x.setup_minutes,x.run_minutes
   FROM public.production_routing_operations x WHERE x.tenant_id=t AND x.routing_id=r.id;
  result:=qerp_module_internal.pp_routing_document(t,new_id);
  INSERT INTO public.production_routing_events(tenant_id,routing_id,actor_id,action,snapshot)
   VALUES(t,new_id,actor,'revise',jsonb_build_object('source',before_doc,'after',result));
 ELSE
  IF _action='submit' THEN
   IF r.state<>'draft' THEN RAISE EXCEPTION 'Brouillon requis' USING ERRCODE='55000'; END IF;
   IF coalesce(_data->>'valid_from','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR (_data->>'valid_until' IS NOT NULL AND _data->>'valid_until' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN
    RAISE EXCEPTION 'Dates métier ISO requises' USING ERRCODE='22023'; END IF;
   from_date:=(_data->>'valid_from')::date; until_date:=(_data->>'valid_until')::date;
   IF NOT isfinite(from_date) OR (until_date IS NOT NULL AND (NOT isfinite(until_date) OR until_date<=from_date)) THEN
    RAISE EXCEPTION 'Période de validité invalide' USING ERRCODE='22023'; END IF;
  ELSIF _action='reopen' THEN
   IF r.state<>'rejected' THEN RAISE EXCEPTION 'Gamme rejetée requise' USING ERRCODE='55000'; END IF;
  ELSE
   IF r.state<>'submitted' THEN RAISE EXCEPTION 'Gamme non soumise' USING ERRCODE='55000'; END IF;
   IF actor IN (r.created_by,r.updated_by,r.submitted_by) OR EXISTS(SELECT FROM public.production_routing_events e
    WHERE e.tenant_id=t AND e.routing_id=r.id AND e.actor_id=actor AND e.action IN ('create','save','revise','submit')) THEN
    RAISE EXCEPTION 'Un contributeur ne peut pas approuver ou rejeter sa gamme' USING ERRCODE='42501'; END IF;
  END IF;
  IF _action IN ('reject','reopen') THEN
   reason:=btrim(_data->>'reason');
   IF reason IS NULL OR length(reason) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Motif requis (1000 caractères maximum)' USING ERRCODE='22023'; END IF;
  END IF;
  IF _action IN ('submit','approve') THEN PERFORM qerp_module_internal.pp_routing_require_references(t,r.id); END IF;
  IF _action='approve' AND EXISTS(SELECT FROM public.production_routings x WHERE x.tenant_id=t AND x.code=r.code AND x.id<>r.id AND x.state='approved'
    AND daterange(x.valid_from,x.valid_until,'[)') && daterange(r.valid_from,r.valid_until,'[)')) THEN
   RAISE EXCEPTION 'Une révision approuvée couvre déjà cette période ; aucun remplacement automatique de gamme n’est appliqué' USING ERRCODE='22023'; END IF;
  UPDATE public.production_routings x SET state=CASE _action WHEN 'submit' THEN 'submitted' WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'draft' END,
   valid_from=CASE WHEN _action='submit' THEN from_date ELSE x.valid_from END,
   valid_until=CASE WHEN _action='submit' THEN until_date ELSE x.valid_until END,
   submitted_by=CASE WHEN _action='submit' THEN actor ELSE x.submitted_by END,
   approved_by=CASE WHEN _action='approve' THEN actor ELSE x.approved_by END,
   row_version=x.row_version+1,updated_at=clock_timestamp() WHERE x.tenant_id=t AND x.id=r.id;
  result:=qerp_module_internal.pp_routing_document(t,r.id);
  INSERT INTO public.production_routing_events(tenant_id,routing_id,actor_id,action,snapshot)
   VALUES(t,r.id,actor,_action,jsonb_build_object('before',before_doc,'after',result,'reason',reason));
 END IF;
 INSERT INTO public.production_routing_requests(tenant_id,actor_id,request_id,payload,response) VALUES(t,actor,req,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_routing(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_routing(text,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_routing_document(uuid,uuid),qerp_module_internal.pp_routing_require_references(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
