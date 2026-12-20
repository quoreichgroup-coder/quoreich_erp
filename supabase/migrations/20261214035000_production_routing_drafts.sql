-- VS-02 step 2: discrete routing preparation. No approval, scheduling, capacity or stock effect.
CREATE TABLE public.production_routings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 code text NOT NULL, revision integer NOT NULL DEFAULT 1 CHECK(revision=1),
 state text NOT NULL DEFAULT 'draft' CHECK(state='draft'), row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 source_bom_id uuid NOT NULL, source_bom_snapshot jsonb NOT NULL, site_id uuid NOT NULL, item_id uuid NOT NULL, unit_id uuid NOT NULL,
 base_quantity numeric NOT NULL CHECK(base_quantity>0 AND base_quantity<1e18 AND scale(base_quantity)<=9),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
 created_by uuid NOT NULL, updated_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,code,revision),
 FOREIGN KEY(source_bom_id,tenant_id) REFERENCES public.production_boms(id,tenant_id),
 FOREIGN KEY(site_id,tenant_id) REFERENCES public.core_sites(id,tenant_id),
 FOREIGN KEY(item_id,tenant_id) REFERENCES public.items(id,tenant_id),
 FOREIGN KEY(unit_id,tenant_id) REFERENCES public.inventory_units(id,tenant_id)
);
CREATE TABLE public.production_routing_operations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, routing_id uuid NOT NULL,
 position integer NOT NULL CHECK(position>0 AND position<=2000 AND position%10=0),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160), binding_id uuid NOT NULL,
 binding_version integer NOT NULL, resource_snapshot jsonb NOT NULL,
 setup_minutes numeric NOT NULL CHECK(setup_minutes>=0 AND setup_minutes<1e18 AND scale(setup_minutes)<=9),
 run_minutes numeric NOT NULL CHECK(run_minutes>=0 AND run_minutes<1e18 AND scale(run_minutes)<=9),
 CHECK(setup_minutes+run_minutes>0), UNIQUE(routing_id,position),
 FOREIGN KEY(tenant_id,routing_id) REFERENCES public.production_routings(tenant_id,id),
 FOREIGN KEY(tenant_id,binding_id) REFERENCES public.production_work_center_bindings(tenant_id,id)
);
CREATE TABLE public.production_routing_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, routing_id uuid NOT NULL,
 actor_id uuid NOT NULL, action text NOT NULL, snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,routing_id) REFERENCES public.production_routings(tenant_id,id)
);
CREATE TABLE public.production_routing_requests (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id), actor_id uuid NOT NULL, request_id uuid NOT NULL,
 payload jsonb NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE public.production_routings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_routing_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_routing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_routing_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_routings,public.production_routing_operations,public.production_routing_events,public.production_routing_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION qerp_module_internal.pp_minutes(_value text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $fn$
BEGIN
 IF _value IS NULL OR _value !~ '^[0-9]{1,18}([.][0-9]{1,9})?$' THEN
  RAISE EXCEPTION 'Temps en minutes positif ou nul requis (18 chiffres, 9 décimales maximum)' USING ERRCODE='22023'; END IF;
 RETURN _value::numeric;
END $fn$;
CREATE FUNCTION qerp_module_internal.pp_routing_document(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT to_jsonb(r)||jsonb_build_object('base_quantity',r.base_quantity::text,
  'item_name',i.name,'item_code',i.code,'site_name',s.name,'unit_name',u.name,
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

CREATE FUNCTION public.production_routing(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); can_manage boolean; allowed text[];
 r public.production_routings; bom public.production_boms; req uuid; payload jsonb; prior public.production_routing_requests;
 op jsonb; binding jsonb; result jsonb; before_doc jsonb; normalized jsonb:='[]'; pos integer:=0; seq integer;
 setup_time numeric; run_time numeric; routing_name text; qty numeric; quantity_n numeric; quantity_d numeric; n numeric; d numeric; g numeric;
 base_n numeric; base_d numeric; top numeric; bottom numeric; calculation jsonb:='[]'; totals jsonb:='{"numerator":"0","denominator":"1"}';
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
  OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 can_manage:=public.has_permission(actor,'production.manage') IS TRUE;
 IF public.has_permission(actor,'production.read') IS NOT TRUE AND NOT can_manage THEN RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
 IF _action='context' THEN
  IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'can_manage',can_manage,
   'sources',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'code',b.code,'revision',b.revision,'row_version',b.row_version,
    'item_id',b.item_id,'item_name',i.name,'site_id',b.site_id,'site_name',s.name,'unit_id',b.unit_id,'unit_name',u.name,
    'base_quantity',b.base_quantity::text,'valid_from',b.valid_from,'valid_until',b.valid_until) ORDER BY b.code,b.revision)
    FROM public.production_boms b JOIN public.items i ON i.tenant_id=t AND i.id=b.item_id JOIN public.core_sites s ON s.tenant_id=t AND s.id=b.site_id
    JOIN public.inventory_units u ON u.tenant_id=t AND u.id=b.unit_id
    WHERE b.tenant_id=t AND b.state='approved' AND s.active AND i.status='active' AND u.active),'[]'::jsonb),
   'bindings',coalesce((SELECT jsonb_agg(qerp_module_internal.pp_resource_document(t,b.id) ORDER BY b.id)
    FROM public.production_work_center_bindings b WHERE b.tenant_id=t),'[]'::jsonb));
 ELSIF _action='list' THEN
  IF _data-ARRAY['expected_tenant','after']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  IF _data ? 'after' AND (jsonb_typeof(_data->'after') IS DISTINCT FROM 'object' OR _data->'after'-ARRAY['code','id']<>'{}'::jsonb
   OR nullif(_data->'after'->>'code','') IS NULL OR _data->'after'->>'id' IS NULL) THEN RAISE EXCEPTION 'Curseur invalide' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code,x.id) FROM (
   SELECT rr.id,rr.code,rr.name,rr.revision,rr.row_version,rr.state,rr.item_id,rr.site_id FROM public.production_routings rr WHERE rr.tenant_id=t
   AND (NOT(_data ? 'after') OR (rr.code,rr.id)>(_data->'after'->>'code',(_data->'after'->>'id')::uuid)) ORDER BY rr.code,rr.id LIMIT 100) x),'[]'::jsonb));
 ELSIF _action IN ('read','calculate') THEN
  allowed:=CASE WHEN _action='read' THEN ARRAY['expected_tenant','id'] ELSE ARRAY['expected_tenant','id','row_version','quantity'] END;
  IF _data-allowed<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  result:=qerp_module_internal.pp_routing_document(t,(_data->>'id')::uuid);
  IF result IS NULL THEN RAISE EXCEPTION 'Gamme inaccessible' USING ERRCODE='42501'; END IF;
  IF _action='read' THEN
   RETURN result||jsonb_build_object('events',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('actor_name',p.full_name) ORDER BY e.created_at,e.id)
    FROM public.production_routing_events e LEFT JOIN public.profiles p ON p.tenant_id=t AND p.id=e.actor_id
    WHERE e.tenant_id=t AND e.routing_id=(_data->>'id')::uuid),'[]'::jsonb));
  END IF;
  IF (result->>'row_version')::integer IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Gamme modifiée : recharger' USING ERRCODE='40001'; END IF;
  qty:=qerp_module_internal.pp_quantity(_data->>'quantity');
  quantity_d:=power(10::numeric,scale(qty)); quantity_n:=qty*quantity_d;
  base_d:=power(10::numeric,scale((result->>'base_quantity')::numeric)); base_n:=(result->>'base_quantity')::numeric*base_d;
  FOR op IN SELECT value FROM jsonb_array_elements(result->'operations') LOOP
   IF (op->>'resource_valid')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Poste modifié ou indisponible : revalider puis enregistrer la gamme' USING ERRCODE='55000'; END IF;
   setup_time:=(op->>'setup_minutes')::numeric; run_time:=(op->>'run_minutes')::numeric;
   d:=power(10::numeric,scale(run_time)); n:=run_time*d;
   top:=n*quantity_n*base_d; bottom:=d*quantity_d*base_n; g:=gcd(top,bottom);
   binding:=qerp_module_internal.pp_fraction_add(jsonb_build_object('numerator',div(top,g)::text,'denominator',div(bottom,g)::text),
    jsonb_build_object('numerator',(setup_time*power(10::numeric,scale(setup_time)))::text,'denominator',power(10::numeric,scale(setup_time))::text));
   totals:=qerp_module_internal.pp_fraction_add(totals,binding);
   calculation:=calculation||jsonb_build_array(jsonb_build_object('position',op->'position','name',op->>'name','minutes',binding));
  END LOOP;
  RETURN jsonb_build_object('tenant_id',t,'routing_id',result->'id','row_version',result->'row_version','quantity',qty::text,'unit','minute',
   'operations',calculation,'total_minutes',totals,'availability','UNKNOWN');
 END IF;
 IF NOT can_manage THEN RAISE EXCEPTION 'Droit de préparation Production requis' USING ERRCODE='42501'; END IF;
 IF _action='create' THEN allowed:=ARRAY['expected_tenant','request_id','source_bom_id','source_bom_version','name','operations'];
 ELSIF _action='save' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','name','operations'];
 ELSE RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
 IF _data-allowed<>'{}'::jsonb OR _data->>'request_id' IS NULL THEN RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
 SELECT x.* INTO prior FROM public.production_routing_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN prior.response;
 END IF;
 routing_name:=btrim(_data->>'name');
 IF routing_name IS NULL OR length(routing_name) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'Nom de gamme requis (160 caractères maximum)' USING ERRCODE='22023'; END IF;
 IF _action='create' THEN
  SELECT b.* INTO bom FROM public.production_boms b WHERE b.tenant_id=t AND b.id=(_data->>'source_bom_id')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source nomenclature inaccessible' USING ERRCODE='42501'; END IF;
  IF bom.state<>'approved' THEN RAISE EXCEPTION 'Nomenclature approuvée requise' USING ERRCODE='22023'; END IF;
  IF bom.row_version IS DISTINCT FROM (_data->>'source_bom_version')::integer THEN RAISE EXCEPTION 'Nomenclature source modifiée : recharger' USING ERRCODE='40001'; END IF;
  r.site_id:=bom.site_id; r.item_id:=bom.item_id; r.unit_id:=bom.unit_id; r.base_quantity:=bom.base_quantity;
 ELSE
  SELECT x.* INTO r FROM public.production_routings x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gamme inaccessible' USING ERRCODE='42501'; END IF;
  IF r.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Gamme modifiée : recharger' USING ERRCODE='40001'; END IF;
  before_doc:=qerp_module_internal.pp_routing_document(t,r.id);
 END IF;
 PERFORM s.id FROM public.core_sites s WHERE s.tenant_id=t AND s.id=r.site_id AND s.active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Site actif requis' USING ERRCODE='22023'; END IF;
 PERFORM i.id FROM public.items i WHERE i.tenant_id=t AND i.id=r.item_id AND i.status='active' AND i.item_type='stock' AND i.procurement_mode IN ('manufactured','mixed') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Produit fabriqué actif requis' USING ERRCODE='22023'; END IF;
 PERFORM u.id FROM public.inventory_units u WHERE u.tenant_id=t AND u.id=r.unit_id AND u.active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unité active requise' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(_data->'operations') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'operations') NOT BETWEEN 1 AND 200 THEN
  RAISE EXCEPTION 'Une à 200 opérations requises' USING ERRCODE='22023'; END IF;
 FOR op IN SELECT value FROM jsonb_array_elements(_data->'operations') LOOP
  IF jsonb_typeof(op) IS DISTINCT FROM 'object' OR op-ARRAY['name','binding_id','binding_version','setup_minutes','run_minutes']<>'{}'::jsonb
   OR nullif(btrim(op->>'name'),'') IS NULL OR length(btrim(op->>'name'))>160 THEN RAISE EXCEPTION 'Opération invalide' USING ERRCODE='22023'; END IF;
  PERFORM w.id FROM public.eam_work_centers w JOIN public.production_work_center_bindings b ON b.work_center_id=w.id AND b.tenant_id=w.tenant_id
   WHERE b.tenant_id=t AND b.id=(op->>'binding_id')::uuid FOR SHARE OF w;
  PERFORM c.id FROM public.eam_calendars c JOIN public.eam_work_centers w ON w.calendar_id=c.id AND w.tenant_id=c.tenant_id
   JOIN public.production_work_center_bindings b ON b.work_center_id=w.id AND b.tenant_id=w.tenant_id
   WHERE b.tenant_id=t AND b.id=(op->>'binding_id')::uuid FOR SHARE OF c;
  binding:=qerp_module_internal.pp_resource_document(t,(op->>'binding_id')::uuid);
  IF binding IS NULL OR binding->>'site_id'<>r.site_id::text OR (binding->>'usable')::boolean IS NOT TRUE THEN
   RAISE EXCEPTION 'Poste validé du même site requis' USING ERRCODE='22023'; END IF;
  IF (binding->>'row_version')::integer IS DISTINCT FROM (op->>'binding_version')::integer THEN RAISE EXCEPTION 'Rattachement modifié : recharger' USING ERRCODE='40001'; END IF;
  setup_time:=qerp_module_internal.pp_minutes(op->>'setup_minutes'); run_time:=qerp_module_internal.pp_minutes(op->>'run_minutes');
  IF setup_time+run_time=0 THEN RAISE EXCEPTION 'Au moins un temps positif par opération est requis' USING ERRCODE='22023'; END IF;
  pos:=pos+10;
  normalized:=normalized||jsonb_build_array(jsonb_build_object('position',pos,'name',btrim(op->>'name'),'binding_id',binding->'id',
   'binding_version',binding->'row_version','resource_snapshot',binding->'source_snapshot','setup_minutes',setup_time::text,'run_minutes',run_time::text));
 END LOOP;
 IF _action='create' THEN
  SELECT count(*)+1 INTO seq FROM public.production_routings x WHERE x.tenant_id=t;
  INSERT INTO public.production_routings(tenant_id,code,name,source_bom_id,source_bom_snapshot,site_id,item_id,unit_id,base_quantity,created_by,updated_by)
   VALUES(t,'RTG-'||lpad(seq::text,6,'0'),routing_name,bom.id,jsonb_build_object('id',bom.id,'code',bom.code,'revision',bom.revision,'row_version',bom.row_version,
    'site_id',bom.site_id,'item_id',bom.item_id,'unit_id',bom.unit_id,'base_quantity',bom.base_quantity::text,'valid_from',bom.valid_from,'valid_until',bom.valid_until),
    r.site_id,r.item_id,r.unit_id,r.base_quantity,actor,actor) RETURNING * INTO r;
 ELSE
  UPDATE public.production_routings x SET name=routing_name,row_version=x.row_version+1,updated_by=actor,updated_at=clock_timestamp()
   WHERE x.tenant_id=t AND x.id=r.id RETURNING x.* INTO r;
  DELETE FROM public.production_routing_operations x WHERE x.tenant_id=t AND x.routing_id=r.id;
 END IF;
 INSERT INTO public.production_routing_operations(tenant_id,routing_id,position,name,binding_id,binding_version,resource_snapshot,setup_minutes,run_minutes)
 SELECT t,r.id,(x->>'position')::int,x->>'name',(x->>'binding_id')::uuid,(x->>'binding_version')::int,x->'resource_snapshot',(x->>'setup_minutes')::numeric,(x->>'run_minutes')::numeric
 FROM jsonb_array_elements(normalized) x;
 result:=qerp_module_internal.pp_routing_document(t,r.id);
 INSERT INTO public.production_routing_events(tenant_id,routing_id,actor_id,action,snapshot) VALUES(t,r.id,actor,_action,jsonb_build_object('before',before_doc,'after',result));
 INSERT INTO public.production_routing_requests(tenant_id,actor_id,request_id,payload,response) VALUES(t,actor,req,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_routing(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_routing(text,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_minutes(text),qerp_module_internal.pp_routing_document(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
