-- VS-02: explicit approved BOM/routing combinations. No planning priority or stock effect.
CREATE TABLE public.production_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 code text NOT NULL, name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','approved','rejected')),
 active boolean NOT NULL DEFAULT true, row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 bom_id uuid NOT NULL, routing_id uuid NOT NULL, source_snapshot jsonb NOT NULL,
 valid_from date NOT NULL, valid_until date, lot_min numeric, lot_max numeric,
 created_by uuid NOT NULL, updated_by uuid NOT NULL, submitted_by uuid, approved_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,code),
 FOREIGN KEY(bom_id,tenant_id) REFERENCES public.production_boms(id,tenant_id),
 FOREIGN KEY(tenant_id,routing_id) REFERENCES public.production_routings(tenant_id,id),
 CHECK(isfinite(valid_from) AND (valid_until IS NULL OR (isfinite(valid_until) AND valid_until>valid_from))),
 CHECK(lot_min IS NULL OR (lot_min>0 AND lot_min<1e18 AND scale(lot_min)<=9)),
 CHECK(lot_max IS NULL OR (lot_max>0 AND lot_max<1e18 AND scale(lot_max)<=9)),
 CHECK(lot_min IS NULL OR lot_max IS NULL OR lot_min<=lot_max)
);
CREATE TABLE public.production_version_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, version_id uuid NOT NULL,
 actor_id uuid NOT NULL, action text NOT NULL, snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(tenant_id,version_id) REFERENCES public.production_versions(tenant_id,id)
);
CREATE TABLE public.production_version_requests (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id), actor_id uuid NOT NULL, request_id uuid NOT NULL,
 payload jsonb NOT NULL, response jsonb NOT NULL, PRIMARY KEY(tenant_id,actor_id,request_id)
);
CREATE INDEX production_version_bom_scope ON public.production_versions(tenant_id,bom_id) WHERE active AND state IN ('submitted','approved');
CREATE INDEX production_version_event_scope ON public.production_version_events(tenant_id,version_id);
ALTER TABLE public.production_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_version_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_version_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_versions,public.production_version_events,public.production_version_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION qerp_module_internal.pp_version_check(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v public.production_versions; b public.production_boms; r public.production_routings; reasons jsonb:='[]';
BEGIN
 SELECT x.* INTO STRICT v FROM public.production_versions x WHERE x.tenant_id=_tenant AND x.id=_id;
 SELECT x.* INTO STRICT b FROM public.production_boms x WHERE x.tenant_id=_tenant AND x.id=v.bom_id;
 SELECT x.* INTO STRICT r FROM public.production_routings x WHERE x.tenant_id=_tenant AND x.id=v.routing_id;
 IF b.state<>'approved' OR r.state<>'approved' THEN reasons:=reasons||'"sources_unapproved"'::jsonb; END IF;
 IF b.item_id<>r.item_id OR b.site_id<>r.site_id OR b.unit_id<>r.unit_id THEN reasons:=reasons||'"sources_mismatch"'::jsonb; END IF;
 IF v.valid_from<greatest(b.valid_from,r.valid_from)
   OR (least(b.valid_until,r.valid_until) IS NOT NULL AND (v.valid_until IS NULL OR v.valid_until>least(b.valid_until,r.valid_until))) THEN
  reasons:=reasons||'"source_period"'::jsonb; END IF;
 IF NOT EXISTS(SELECT FROM public.core_sites s JOIN public.items i ON i.tenant_id=s.tenant_id
   JOIN public.inventory_units u ON u.tenant_id=i.tenant_id AND u.id=i.unit_id
   WHERE s.tenant_id=_tenant AND s.id=b.site_id AND s.active AND i.id=b.item_id AND i.status='active'
    AND i.item_type='stock' AND i.procurement_mode IN ('manufactured','mixed') AND i.unit_id=b.unit_id AND u.active) THEN
  reasons:=reasons||'"product_unavailable"'::jsonb; END IF;
 IF NOT EXISTS(SELECT FROM public.production_routing_operations o WHERE o.tenant_id=_tenant AND o.routing_id=r.id)
 OR EXISTS(SELECT FROM jsonb_array_elements(qerp_module_internal.pp_routing_document(_tenant,r.id)->'operations') o
   WHERE (o->>'resource_valid')::boolean IS NOT TRUE) THEN reasons:=reasons||'"resource_changed"'::jsonb; END IF;
 -- UNION bounds traversal even if legacy data contains a cycle; pp_walk then diagnoses the graph.
 IF EXISTS(WITH RECURSIVE graph(id) AS (SELECT b.id UNION SELECT l.child_bom_id FROM graph g
   JOIN public.production_bom_lines l ON l.tenant_id=_tenant AND l.bom_id=g.id WHERE l.child_bom_id IS NOT NULL)
  SELECT FROM graph g JOIN public.production_bom_lines l ON l.tenant_id=_tenant AND l.bom_id=g.id
   JOIN public.items i ON i.tenant_id=_tenant AND i.id=l.item_id
   JOIN public.inventory_units u ON u.tenant_id=_tenant AND u.id=l.unit_id
   WHERE i.status<>'active' OR i.item_type<>'stock' OR i.unit_id<>l.unit_id OR NOT u.active) THEN
  reasons:=reasons||'"component_unavailable"'::jsonb; END IF;
 IF EXISTS(WITH RECURSIVE graph(id) AS (SELECT b.id UNION SELECT l.child_bom_id FROM graph g
   JOIN public.production_bom_lines l ON l.tenant_id=_tenant AND l.bom_id=g.id WHERE l.child_bom_id IS NOT NULL)
  SELECT FROM graph g JOIN public.production_boms child ON child.tenant_id=_tenant AND child.id=g.id
   WHERE child.state<>'approved' OR v.valid_from<child.valid_from
    OR (child.valid_until IS NOT NULL AND (v.valid_until IS NULL OR v.valid_until>child.valid_until))) THEN
  reasons:=reasons||'"bom_structure"'::jsonb; END IF;
 BEGIN
  IF NOT EXISTS(SELECT FROM public.production_bom_lines l WHERE l.tenant_id=_tenant AND l.bom_id=b.id) THEN
   reasons:=reasons||'"bom_empty"'::jsonb;
  ELSE
   PERFORM * FROM qerp_module_internal.pp_walk(_tenant,b.id,v.valid_from,1,1);
   IF v.valid_until IS NOT NULL THEN PERFORM * FROM qerp_module_internal.pp_walk(_tenant,b.id,v.valid_until-1,1,1); END IF;
  END IF;
 EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '54000' OR SQLSTATE '42501' THEN reasons:=reasons||'"bom_structure"'::jsonb;
 END;
 RETURN jsonb_build_object('consistent',jsonb_array_length(reasons)=0,'reasons',reasons,
  'selectable',v.active AND v.state='approved' AND jsonb_array_length(reasons)=0);
END $fn$;

CREATE FUNCTION qerp_module_internal.pp_version_document(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT to_jsonb(v)||jsonb_build_object('lot_min',v.lot_min::text,'lot_max',v.lot_max::text,
  'item_id',b.item_id,'item_name',i.name,'item_code',i.code,'site_id',b.site_id,'site_name',s.name,'unit_id',b.unit_id,'unit_name',u.name,
  'bom',jsonb_build_object('id',b.id,'code',b.code,'revision',b.revision,'row_version',b.row_version,'base_quantity',b.base_quantity::text,'valid_from',b.valid_from,'valid_until',b.valid_until),
  'routing',jsonb_build_object('id',r.id,'code',r.code,'revision',r.revision,'row_version',r.row_version,'base_quantity',r.base_quantity::text,'valid_from',r.valid_from,'valid_until',r.valid_until),
  'approved_by_name',(SELECT p.full_name FROM public.profiles p WHERE p.tenant_id=_tenant AND p.id=v.approved_by),
  'check',qerp_module_internal.pp_version_check(_tenant,v.id))
 FROM public.production_versions v JOIN public.production_boms b ON b.tenant_id=_tenant AND b.id=v.bom_id
 JOIN public.production_routings r ON r.tenant_id=_tenant AND r.id=v.routing_id
 JOIN public.items i ON i.tenant_id=_tenant AND i.id=b.item_id
 JOIN public.core_sites s ON s.tenant_id=_tenant AND s.id=b.site_id
 JOIN public.inventory_units u ON u.tenant_id=_tenant AND u.id=b.unit_id
 WHERE v.tenant_id=_tenant AND v.id=_id;
$fn$;

CREATE FUNCTION qerp_module_internal.pp_version_require(_tenant uuid,_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v public.production_versions; check_result jsonb;
BEGIN
 SELECT x.* INTO STRICT v FROM public.production_versions x WHERE x.tenant_id=_tenant AND x.id=_id;
 PERFORM b.id FROM public.production_boms b WHERE b.tenant_id=_tenant AND b.id=v.bom_id FOR SHARE;
 PERFORM r.id FROM public.production_routings r WHERE r.tenant_id=_tenant AND r.id=v.routing_id FOR SHARE;
 PERFORM qerp_module_internal.pp_routing_require_references(_tenant,v.routing_id);
 -- Lock every catalogue row relied upon, including intermediate components.
 PERFORM i.id FROM public.items i WHERE i.tenant_id=_tenant AND i.id IN (
  WITH RECURSIVE graph(id) AS (SELECT v.bom_id UNION SELECT l.child_bom_id FROM graph g
   JOIN public.production_bom_lines l ON l.tenant_id=_tenant AND l.bom_id=g.id WHERE l.child_bom_id IS NOT NULL)
  SELECT b.item_id FROM public.production_boms b JOIN graph g ON g.id=b.id WHERE b.tenant_id=_tenant
  UNION SELECT l.item_id FROM public.production_bom_lines l JOIN graph g ON g.id=l.bom_id WHERE l.tenant_id=_tenant
 ) ORDER BY i.id FOR SHARE;
 PERFORM u.id FROM public.inventory_units u WHERE u.tenant_id=_tenant AND u.id IN (
  WITH RECURSIVE graph(id) AS (SELECT v.bom_id UNION SELECT l.child_bom_id FROM graph g
   JOIN public.production_bom_lines l ON l.tenant_id=_tenant AND l.bom_id=g.id WHERE l.child_bom_id IS NOT NULL)
  SELECT b.unit_id FROM public.production_boms b JOIN graph g ON g.id=b.id WHERE b.tenant_id=_tenant
  UNION SELECT l.unit_id FROM public.production_bom_lines l JOIN graph g ON g.id=l.bom_id WHERE l.tenant_id=_tenant
 ) ORDER BY u.id FOR SHARE;
 check_result:=qerp_module_internal.pp_version_check(_tenant,_id);
 IF (check_result->>'consistent')::boolean IS NOT TRUE THEN
  RAISE EXCEPTION 'Version productive incohérente : %',check_result->'reasons' USING ERRCODE='22023'; END IF;
END $fn$;

CREATE FUNCTION public.production_version(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); allowed text[];
 v public.production_versions; b public.production_boms; r public.production_routings; prior public.production_version_requests;
 req uuid; payload jsonb; result jsonb; before_doc jsonb; version_id uuid; version_name text; reason text; requirements jsonb;
 from_day date; until_day date; min_qty numeric; max_qty numeric; qty numeric; day date; seq integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
 IF _action='context' THEN
  IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'can_manage',public.has_permission(actor,'production.manage'),'can_approve',public.has_permission(actor,'production.approve'),
   'boms',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'code',x.code,'revision',x.revision,'row_version',x.row_version,
    'item_id',x.item_id,'item_name',i.name,'site_id',x.site_id,'site_name',s.name,'unit_id',x.unit_id,'unit_name',u.name,
    'base_quantity',x.base_quantity::text,'valid_from',x.valid_from,'valid_until',x.valid_until) ORDER BY x.code,x.revision)
    FROM public.production_boms x JOIN public.items i ON i.tenant_id=t AND i.id=x.item_id
    JOIN public.core_sites s ON s.tenant_id=t AND s.id=x.site_id JOIN public.inventory_units u ON u.tenant_id=t AND u.id=x.unit_id
    WHERE x.tenant_id=t AND x.state='approved'),'[]'::jsonb),
   'routings',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'code',x.code,'name',x.name,'revision',x.revision,'row_version',x.row_version,
    'item_id',x.item_id,'site_id',x.site_id,'unit_id',x.unit_id,'base_quantity',x.base_quantity::text,'valid_from',x.valid_from,'valid_until',x.valid_until)
    ORDER BY x.code,x.revision) FROM public.production_routings x WHERE x.tenant_id=t AND x.state='approved'),'[]'::jsonb));
 ELSIF _action='list' THEN
  IF _data-ARRAY['expected_tenant','after']<>'{}'::jsonb OR (_data ? 'after' AND (jsonb_typeof(_data->'after') IS DISTINCT FROM 'object'
   OR _data->'after'-ARRAY['code','id']<>'{}'::jsonb OR nullif(_data->'after'->>'code','') IS NULL OR _data->'after'->>'id' IS NULL)) THEN
   RAISE EXCEPTION 'Curseur invalide' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(qerp_module_internal.pp_version_document(t,x.id) ORDER BY x.code,x.id)
   FROM (SELECT vv.id,vv.code FROM public.production_versions vv WHERE vv.tenant_id=t
    AND (NOT(_data ? 'after') OR (vv.code,vv.id)>(_data->'after'->>'code',(_data->'after'->>'id')::uuid)) ORDER BY vv.code,vv.id LIMIT 100) x),'[]'::jsonb));
 ELSIF _action='read' THEN
  IF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  result:=qerp_module_internal.pp_version_document(t,(_data->>'id')::uuid);
  IF result IS NULL THEN RAISE EXCEPTION 'Version inaccessible' USING ERRCODE='42501'; END IF;
  RETURN result||jsonb_build_object('events',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('actor_name',p.full_name)
   ORDER BY (e.snapshot->'after'->>'row_version')::integer,e.created_at,e.id)
   FROM public.production_version_events e LEFT JOIN public.profiles p ON p.tenant_id=t AND p.id=e.actor_id
   WHERE e.tenant_id=t AND e.version_id=(_data->>'id')::uuid),'[]'::jsonb));
 ELSIF _action='calculate' THEN
  IF _data-ARRAY['expected_tenant','id','row_version','date','quantity']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
  SELECT x.* INTO v FROM public.production_versions x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Version inaccessible' USING ERRCODE='42501'; END IF;
  IF v.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Version modifiée : recharger' USING ERRCODE='40001'; END IF;
  IF v.state<>'approved' OR NOT v.active THEN RAISE EXCEPTION 'Version approuvée active requise' USING ERRCODE='55000'; END IF;
  IF coalesce(_data->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'Date ISO requise' USING ERRCODE='22023'; END IF;
  day:=(_data->>'date')::date; qty:=qerp_module_internal.pp_quantity(_data->>'quantity');
  IF day<v.valid_from OR (v.valid_until IS NOT NULL AND day>=v.valid_until) OR qty<coalesce(v.lot_min,qty) OR qty>coalesce(v.lot_max,qty) THEN
   RAISE EXCEPTION 'Date ou quantité hors domaine de la version' USING ERRCODE='22023'; END IF;
  PERFORM qerp_module_internal.pp_version_require(t,v.id);
  SELECT x.* INTO STRICT r FROM public.production_routings x WHERE x.tenant_id=t AND x.id=v.routing_id;
  requirements:=public.production_bom_structure('explode',jsonb_build_object('expected_tenant',t,'id',v.bom_id,'date',day,'quantity',qty::text));
  requirements:=jsonb_set(requirements,'{totals}',coalesce((SELECT jsonb_agg(x.value||jsonb_build_object('item_code',i.code,'item_name',i.name,'unit_name',u.name) ORDER BY i.code,i.id,u.id)
   FROM jsonb_array_elements(requirements->'totals') x JOIN public.items i ON i.tenant_id=t AND i.id=(x.value->>'item_id')::uuid
   JOIN public.inventory_units u ON u.tenant_id=t AND u.id=(x.value->>'unit_id')::uuid),'[]'::jsonb));
  RETURN jsonb_build_object('tenant_id',t,'version',qerp_module_internal.pp_version_document(t,v.id),'date',day,'quantity',qty::text,
   'requirements',requirements,
   'times',public.production_routing('calculate',jsonb_build_object('expected_tenant',t,'id',v.routing_id,'row_version',r.row_version,'quantity',qty::text)));
 END IF;
 IF _action IN ('create','save') THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','bom_id','bom_version','routing_id','routing_version','name','valid_from','valid_until','lot_min','lot_max'];
 ELSIF _action IN ('submit','approve') THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version'];
 ELSIF _action IN ('reject','reopen','deactivate') THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','reason'];
 ELSE RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
 IF _data-allowed<>'{}'::jsonb OR _data->>'request_id' IS NULL OR (_action='create' AND (_data ? 'id' OR _data ? 'row_version')) THEN
  RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 IF public.has_permission(actor,CASE WHEN _action IN ('approve','reject','deactivate') THEN 'production.approve' ELSE 'production.manage' END) IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit insuffisant pour cette action' USING ERRCODE='42501'; END IF;
 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
 SELECT x.* INTO prior FROM public.production_version_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN prior.response;
 END IF;
 IF _action<>'create' THEN
  SELECT x.* INTO v FROM public.production_versions x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Version inaccessible' USING ERRCODE='42501'; END IF;
  IF v.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Version modifiée : recharger' USING ERRCODE='40001'; END IF;
  before_doc:=qerp_module_internal.pp_version_document(t,v.id); version_id:=v.id;
 END IF;
 IF _action IN ('create','save') THEN
  IF _action='save' AND v.state<>'draft' THEN RAISE EXCEPTION 'Brouillon requis' USING ERRCODE='55000'; END IF;
  SELECT x.* INTO b FROM public.production_boms x WHERE x.tenant_id=t AND x.id=(_data->>'bom_id')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
  SELECT x.* INTO r FROM public.production_routings x WHERE x.tenant_id=t AND x.id=(_data->>'routing_id')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gamme inaccessible' USING ERRCODE='42501'; END IF;
  IF b.row_version IS DISTINCT FROM (_data->>'bom_version')::integer OR r.row_version IS DISTINCT FROM (_data->>'routing_version')::integer THEN
   RAISE EXCEPTION 'Source modifiée : recharger et confirmer les références' USING ERRCODE='40001'; END IF;
  IF b.state<>'approved' OR r.state<>'approved' OR b.item_id<>r.item_id OR b.site_id<>r.site_id OR b.unit_id<>r.unit_id THEN
   RAISE EXCEPTION 'Sources approuvées du même produit, site et unité requises' USING ERRCODE='22023'; END IF;
  from_day:=greatest(b.valid_from,r.valid_from); until_day:=least(b.valid_until,r.valid_until);
  IF _data ? 'valid_from' THEN
   IF coalesce(_data->>'valid_from','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'Début ISO requis' USING ERRCODE='22023'; END IF;
   from_day:=(_data->>'valid_from')::date;
  END IF;
  IF _data ? 'valid_until' THEN
   IF _data->>'valid_until' IS NOT NULL AND _data->>'valid_until' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'Fin ISO requise' USING ERRCODE='22023'; END IF;
   until_day:=(_data->>'valid_until')::date;
  END IF;
  IF from_day IS NULL OR NOT isfinite(from_day) OR (until_day IS NOT NULL AND (NOT isfinite(until_day) OR until_day<=from_day)) THEN
   RAISE EXCEPTION 'Les sources ne couvrent pas une période commune valide' USING ERRCODE='22023'; END IF;
  IF _data->>'lot_min' IS NOT NULL THEN min_qty:=qerp_module_internal.pp_quantity(_data->>'lot_min'); END IF;
  IF _data->>'lot_max' IS NOT NULL THEN max_qty:=qerp_module_internal.pp_quantity(_data->>'lot_max'); END IF;
  IF min_qty>max_qty THEN RAISE EXCEPTION 'Plage de lot invalide' USING ERRCODE='22023'; END IF;
  version_name:=coalesce(nullif(btrim(_data->>'name'),''),r.name||' · '||b.code);
  IF length(version_name)>160 THEN RAISE EXCEPTION 'Nom trop long' USING ERRCODE='22023'; END IF;
  IF _action='create' THEN
   SELECT count(*)+1 INTO seq FROM public.production_versions x WHERE x.tenant_id=t;
   INSERT INTO public.production_versions(tenant_id,code,name,bom_id,routing_id,source_snapshot,valid_from,valid_until,lot_min,lot_max,created_by,updated_by)
    VALUES(t,'VER-'||lpad(seq::text,greatest(6,length(seq::text)),'0'),version_name,b.id,r.id,'{}',from_day,until_day,min_qty,max_qty,actor,actor) RETURNING id INTO version_id;
  ELSE
   UPDATE public.production_versions x SET name=version_name,bom_id=b.id,routing_id=r.id,valid_from=from_day,valid_until=until_day,
    lot_min=min_qty,lot_max=max_qty,updated_by=actor,row_version=x.row_version+1,updated_at=clock_timestamp() WHERE x.tenant_id=t AND x.id=v.id;
  END IF;
  UPDATE public.production_versions x SET source_snapshot=jsonb_build_object('bom',qerp_module_internal.pp_bom_document(t,b.id),
   'routing',qerp_module_internal.pp_routing_document(t,r.id)) WHERE x.tenant_id=t AND x.id=version_id;
  PERFORM qerp_module_internal.pp_version_require(t,version_id);
 ELSE
  IF _action='submit' AND v.state<>'draft' OR _action='reopen' AND v.state<>'rejected'
   OR _action IN ('approve','reject') AND v.state<>'submitted' OR _action='deactivate' AND (v.state<>'approved' OR NOT v.active) THEN
   RAISE EXCEPTION 'État incompatible avec cette action' USING ERRCODE='55000'; END IF;
  IF _action IN ('approve','reject') AND (actor IN (v.created_by,v.updated_by,v.submitted_by) OR EXISTS(
   SELECT FROM public.production_version_events e WHERE e.tenant_id=t AND e.version_id=v.id AND e.actor_id=actor AND e.action IN ('create','save','submit'))) THEN
   RAISE EXCEPTION 'Un contributeur ne peut pas valider sa version' USING ERRCODE='42501'; END IF;
  IF _action IN ('reject','reopen','deactivate') THEN
   reason:=btrim(_data->>'reason');
   IF reason IS NULL OR length(reason) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Motif requis (1000 caractères maximum)' USING ERRCODE='22023'; END IF;
  END IF;
  IF _action IN ('submit','approve') THEN PERFORM qerp_module_internal.pp_version_require(t,v.id); END IF;
  UPDATE public.production_versions x SET state=CASE _action WHEN 'submit' THEN 'submitted' WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' WHEN 'reopen' THEN 'draft' ELSE x.state END,
   active=CASE WHEN _action='deactivate' THEN false ELSE x.active END,submitted_by=CASE WHEN _action='submit' THEN actor ELSE x.submitted_by END,
   approved_by=CASE WHEN _action='approve' THEN actor ELSE x.approved_by END,row_version=x.row_version+1,updated_at=clock_timestamp()
   WHERE x.tenant_id=t AND x.id=v.id;
 END IF;
 result:=qerp_module_internal.pp_version_document(t,version_id);
 INSERT INTO public.production_version_events(tenant_id,version_id,actor_id,action,snapshot) VALUES(t,version_id,actor,_action,jsonb_build_object('before',before_doc,'after',result,'reason',reason));
 INSERT INTO public.production_version_requests VALUES(t,actor,req,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_version(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_version(text,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_version_document(uuid,uuid),qerp_module_internal.pp_version_check(uuid,uuid),qerp_module_internal.pp_version_require(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
UPDATE public.erp_permission_catalog SET label='Approuver les documents Engineering Production' WHERE code='production.approve';

-- A BOM replacement must not silently invalidate an already submitted/approved combination.
ALTER FUNCTION public.production_bom(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_bom(text,jsonb) RENAME TO pp_bom_before_versions;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_bom_before_versions(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_bom(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); b public.production_boms; blocking text;
BEGIN
 IF _action='approve' AND t IS NOT NULL AND (_data->>'expected_tenant')::uuid=t
  AND public.has_permission(auth.uid(),'production.approve') IS TRUE THEN
  PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
  PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
  IF NOT EXISTS(SELECT FROM public.production_bom_requests x WHERE x.tenant_id=t AND x.actor_id=auth.uid() AND x.request_id=(_data->>'request_id')::uuid) THEN
   SELECT x.* INTO b FROM public.production_boms x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid
    AND x.state='submitted' AND x.row_version=(_data->>'row_version')::integer;
   IF FOUND AND b.source_id IS NOT NULL AND EXISTS(SELECT FROM public.production_boms s WHERE s.tenant_id=t AND s.id=b.source_id
     AND s.state='approved' AND daterange(s.valid_from,s.valid_until,'[)') && daterange(b.valid_from,b.valid_until,'[)')) THEN
    SELECT v.code INTO blocking FROM public.production_versions v WHERE v.tenant_id=t AND v.bom_id=b.source_id
     AND v.active AND v.state IN ('submitted','approved') AND (v.valid_until IS NULL OR v.valid_until>b.valid_from) ORDER BY v.code LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'La version productive % dépend de cette nomenclature après le remplacement ; traiter explicitement cette version',blocking USING ERRCODE='22023'; END IF;
   END IF;
  END IF;
 END IF;
 RETURN qerp_module_internal.pp_bom_before_versions(_action,_data);
END $fn$;
REVOKE ALL ON FUNCTION public.production_bom(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_bom(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
