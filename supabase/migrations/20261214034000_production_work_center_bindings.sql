-- VS-02: user chose existing Maintenance work centers, explicitly bound to Core sites.
-- Maintenance owns resource identity and calendars; Production records validated provenance.
INSERT INTO public.erp_permission_catalog(code,module,action,label)
VALUES('production.resources_manage','production','resources_manage','Rattacher les postes Maintenance aux sites Production');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES('admin','production.resources_manage');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'production.resources_manage' FROM public.erp_roles r WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE TABLE public.production_work_center_bindings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 site_id uuid NOT NULL, work_center_id uuid NOT NULL, active boolean NOT NULL DEFAULT true,
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0), source_snapshot jsonb NOT NULL,
 created_by uuid NOT NULL, updated_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,work_center_id),
 FOREIGN KEY(site_id,tenant_id) REFERENCES public.core_sites(id,tenant_id),
 FOREIGN KEY(tenant_id,work_center_id) REFERENCES public.eam_work_centers(tenant_id,id)
);
CREATE TABLE public.production_resource_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, binding_id uuid NOT NULL,
 actor_id uuid NOT NULL, action text NOT NULL CHECK(action IN ('bind','disable')),
 before_snapshot jsonb, after_snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,binding_id) REFERENCES public.production_work_center_bindings(tenant_id,id)
);
CREATE TABLE public.production_resource_requests (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id), actor_id uuid NOT NULL, request_id uuid NOT NULL,
 payload jsonb NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE public.production_work_center_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_resource_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_resource_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_work_center_bindings,public.production_resource_events,public.production_resource_requests FROM PUBLIC,anon,authenticated,service_role;

-- Deliberately excludes Maintenance rates: this is provenance, not cost authorization.
CREATE FUNCTION qerp_module_internal.pp_work_center_source(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('id',w.id,'code',w.code,'name',w.name,'version',w.version,'active',w.active,
  'hours_per_day',w.hours_per_day::text,'headcount',w.headcount,'calendar_id',w.calendar_id,
  'calendar_version',c.version,'calendar_name',c.name,'calendar_active',c.active)
 FROM public.eam_work_centers w LEFT JOIN public.eam_calendars c ON c.tenant_id=w.tenant_id AND c.id=w.calendar_id
 WHERE w.tenant_id=_tenant AND w.id=_id;
$fn$;
CREATE FUNCTION qerp_module_internal.pp_resource_document(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT to_jsonb(b)||jsonb_build_object('site_code',s.code,'site_name',s.name,
  'current_source',x.source,'source_changed',x.source IS DISTINCT FROM b.source_snapshot,
  'usable',b.active AND s.active AND coalesce((x.source->>'active')::boolean,false)
    AND x.source=b.source_snapshot AND EXISTS(SELECT FROM public.tenant_modules m WHERE m.tenant_id=_tenant AND m.module_name='Maintenance' AND m.status='active'),
  'availability','UNKNOWN')
 FROM public.production_work_center_bindings b JOIN public.core_sites s ON s.tenant_id=b.tenant_id AND s.id=b.site_id
 CROSS JOIN LATERAL(SELECT qerp_module_internal.pp_work_center_source(_tenant,b.work_center_id) source) x
 WHERE b.tenant_id=_tenant AND b.id=_id;
$fn$;

CREATE FUNCTION public.production_resources(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); can_manage boolean;
 req uuid; payload jsonb; previous public.production_resource_requests; b public.production_work_center_bindings;
 source jsonb; before_doc jsonb; result jsonb; allowed text[]; wc uuid; site uuid;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
  OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production');
 can_manage:=public.has_permission(actor,'production.resources_manage') IS TRUE;
 IF public.has_permission(actor,'production.read') IS NOT TRUE AND NOT can_manage THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
 IF _action='context' THEN
  IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'can_manage',can_manage,
   'maintenance_active',EXISTS(SELECT FROM public.tenant_modules m WHERE m.tenant_id=t AND m.module_name='Maintenance' AND m.status='active'),
   'sites',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.code) FROM public.core_sites s WHERE s.tenant_id=t),'[]'::jsonb),
   'bindings',coalesce((SELECT jsonb_agg(qerp_module_internal.pp_resource_document(t,bx.id) ORDER BY s.code,w.code,bx.id)
     FROM public.production_work_center_bindings bx JOIN public.core_sites s ON s.tenant_id=t AND s.id=bx.site_id
     JOIN public.eam_work_centers w ON w.tenant_id=t AND w.id=bx.work_center_id WHERE bx.tenant_id=t),'[]'::jsonb),
   'work_centers',CASE WHEN can_manage THEN coalesce((SELECT jsonb_agg(qerp_module_internal.pp_work_center_source(t,w.id) ORDER BY w.code,w.id)
     FROM public.eam_work_centers w WHERE w.tenant_id=t),'[]'::jsonb) ELSE '[]'::jsonb END);
 ELSIF _action='history' THEN
  IF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  result:=qerp_module_internal.pp_resource_document(t,(_data->>'id')::uuid);
  IF result IS NULL THEN RAISE EXCEPTION 'Rattachement inaccessible' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'binding',result,'events',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('actor_name',p.full_name) ORDER BY e.created_at,e.id)
    FROM public.production_resource_events e LEFT JOIN public.profiles p ON p.tenant_id=t AND p.id=e.actor_id
    WHERE e.tenant_id=t AND e.binding_id=(_data->>'id')::uuid),'[]'::jsonb));
 END IF;
 IF NOT can_manage THEN RAISE EXCEPTION 'Droit de rattachement des postes requis' USING ERRCODE='42501'; END IF;
 IF _action='bind' THEN allowed:=ARRAY['expected_tenant','request_id','site_id','work_center_id','source_version','calendar_version','row_version'];
 ELSIF _action='disable' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version'];
 ELSE RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
 IF _data-allowed<>'{}'::jsonb OR _data->>'request_id' IS NULL THEN RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
 SELECT x.* INTO previous FROM public.production_resource_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF previous.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN previous.response;
 END IF;
 IF _action='bind' THEN
  PERFORM public.require_company_module('Maintenance');
  wc:=(_data->>'work_center_id')::uuid; site:=(_data->>'site_id')::uuid;
  PERFORM x.id FROM public.core_sites x WHERE x.tenant_id=t AND x.id=site AND x.active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Site actif requis' USING ERRCODE='22023'; END IF;
  PERFORM w.id FROM public.eam_work_centers w WHERE w.tenant_id=t AND w.id=wc AND w.active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Poste Maintenance actif requis' USING ERRCODE='22023'; END IF;
  PERFORM c.id FROM public.eam_calendars c JOIN public.eam_work_centers w ON w.calendar_id=c.id AND w.tenant_id=c.tenant_id
   WHERE w.tenant_id=t AND w.id=wc FOR SHARE OF c;
  source:=qerp_module_internal.pp_work_center_source(t,wc);
  IF (source->>'version')::integer IS DISTINCT FROM (_data->>'source_version')::integer
   OR (source->>'calendar_version')::integer IS DISTINCT FROM (_data->>'calendar_version')::integer THEN
   RAISE EXCEPTION 'Source Maintenance modifiée : recharger avant validation' USING ERRCODE='40001'; END IF;
  IF source->>'calendar_id' IS NOT NULL AND (source->>'calendar_active')::boolean IS NOT TRUE THEN
   RAISE EXCEPTION 'Le calendrier du poste est inactif' USING ERRCODE='22023'; END IF;
  SELECT x.* INTO b FROM public.production_work_center_bindings x WHERE x.tenant_id=t AND x.work_center_id=wc;
  IF FOUND THEN
   IF b.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Rattachement modifié : recharger' USING ERRCODE='40001'; END IF;
   before_doc:=to_jsonb(b);
   UPDATE public.production_work_center_bindings x SET site_id=site,active=true,source_snapshot=source,row_version=x.row_version+1,updated_by=actor,updated_at=clock_timestamp()
    WHERE x.id=b.id AND x.tenant_id=t RETURNING x.* INTO b;
  ELSE
   IF coalesce((_data->>'row_version')::integer,0)<>0 THEN RAISE EXCEPTION 'Rattachement modifié : recharger' USING ERRCODE='40001'; END IF;
   INSERT INTO public.production_work_center_bindings(tenant_id,site_id,work_center_id,source_snapshot,created_by,updated_by)
    VALUES(t,site,wc,source,actor,actor) RETURNING * INTO b;
  END IF;
 ELSE
  SELECT x.* INTO b FROM public.production_work_center_bindings x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rattachement inaccessible' USING ERRCODE='42501'; END IF;
  IF b.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Rattachement modifié : recharger' USING ERRCODE='40001'; END IF;
  IF NOT b.active THEN RAISE EXCEPTION 'Rattachement déjà désactivé' USING ERRCODE='55000'; END IF;
  before_doc:=to_jsonb(b);
  UPDATE public.production_work_center_bindings x SET active=false,row_version=x.row_version+1,updated_by=actor,updated_at=clock_timestamp()
   WHERE x.id=b.id AND x.tenant_id=t RETURNING x.* INTO b;
 END IF;
 INSERT INTO public.production_resource_events(tenant_id,binding_id,actor_id,action,before_snapshot,after_snapshot)
 VALUES(t,b.id,actor,_action,before_doc,to_jsonb(b));
 result:=qerp_module_internal.pp_resource_document(t,b.id);
 INSERT INTO public.production_resource_requests(tenant_id,actor_id,request_id,payload,response) VALUES(t,actor,req,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_resources(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_resources(text,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_work_center_source(uuid,uuid),qerp_module_internal.pp_resource_document(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
