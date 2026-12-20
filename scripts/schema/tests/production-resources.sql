-- Maintenance owns resources; Production validates explicit site bindings. All fixtures roll back.
BEGIN;
CREATE FUNCTION pg_temp.pp_resource_refusal(_label text,_action text,_data jsonb,_state text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE actual text;
BEGIN
 BEGIN PERFORM public.production_resources(_action,_data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 IF actual IS DISTINCT FROM _state THEN RAISE EXCEPTION '% expected %, got %',_label,_state,coalesce(actual,'success'); END IF;
 RAISE NOTICE 'PASS %',_label;
END $fn$;
DO $test$
DECLARE
 t uuid:=gen_random_uuid(); other_t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid();
 role_id uuid:=gen_random_uuid(); site uuid:=gen_random_uuid(); site2 uuid:=gen_random_uuid(); foreign_site uuid:=gen_random_uuid();
 wc uuid:=gen_random_uuid(); foreign_wc uuid:=gen_random_uuid(); cal uuid:=gen_random_uuid(); payload jsonb; b jsonb; result jsonb; ctx jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP resources synthetic','XOF'),(other_t,'PP resources other','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id IN(t,other_t);
 INSERT INTO auth.users(id) VALUES(actor),(reader);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'Resource manager'),(reader,t,'Resource reader');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT actor,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(role_id,t,'Resources read only');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(role_id,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reader,role_id,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by)
 VALUES(site,t,'S1','Site one','UTC',actor),(site2,t,'S2','Site two','UTC',actor),(foreign_site,other_t,'S3','Foreign site','UTC',actor);
 INSERT INTO public.eam_calendars(id,tenant_id,code,name,working_days) VALUES(cal,t,'CAL','Resource calendar',ARRAY[1,2,3,4,5]::smallint[]);
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name,calendar_id,hourly_rate)
 VALUES(wc,t,'WC','Resource source',cal,999),(foreign_wc,other_t,'OTHER','Foreign source',NULL,888);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1,'calendar_version',1,'row_version',0);
 PERFORM pg_temp.pp_resource_refusal('cross-tenant site rejected','bind',payload||jsonb_build_object('site_id',foreign_site),'22023');
 PERFORM pg_temp.pp_resource_refusal('cross-tenant resource rejected','bind',payload||jsonb_build_object('work_center_id',foreign_wc),'22023');
 PERFORM pg_temp.pp_resource_refusal('source version must be explicitly validated','bind',payload-'source_version','40001');
 PERFORM pg_temp.pp_resource_refusal('calendar version must be explicitly validated','bind',payload-'calendar_version','40001');
 PERFORM pg_temp.pp_resource_refusal('client capacity override rejected','bind',payload||'{"hours_per_day":"24"}','22023');
 b:=public.production_resources('bind',payload);
 IF NOT (b->>'usable')::boolean OR b->>'availability'<>'UNKNOWN' OR b->'source_snapshot'->>'name'<>'Resource source'
  OR b->'source_snapshot' ? 'hourly_rate' THEN RAISE EXCEPTION 'Invalid resource provenance or leaked rate'; END IF;
 RAISE NOTICE 'PASS binding inherits Maintenance identity and versions without rates or fabricated availability';
 result:=public.production_resources('bind',payload);
 IF result<>b THEN RAISE EXCEPTION 'Replay differs'; END IF;
 RAISE NOTICE 'PASS exact request replay returns the original resource response';
 PERFORM pg_temp.pp_resource_refusal('conflicting request key rejected','bind',payload||jsonb_build_object('site_id',site2),'22023');
 PERFORM pg_temp.pp_resource_refusal('second site requires current binding version','bind',payload||jsonb_build_object('request_id',gen_random_uuid(),'site_id',site2),'40001');
 result:=public.production_resources('history',jsonb_build_object('expected_tenant',t,'id',b->>'id'));
 IF jsonb_array_length(result->'events')<>1 OR result->'events'->0->>'actor_name'<>'Resource manager' THEN RAISE EXCEPTION 'Missing audit or replay duplicated it'; END IF;
 RAISE NOTICE 'PASS binding audit identifies the actor and replay does not duplicate events';
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_work_centers SET version=version+1,name='Changed source' WHERE id=wc;
 EXECUTE 'SET LOCAL ROLE authenticated';
 ctx:=public.production_resources('context',jsonb_build_object('expected_tenant',t));
 IF NOT (ctx->'bindings'->0->>'source_changed')::boolean OR (ctx->'bindings'->0->>'usable')::boolean
  OR ctx->'bindings'->0->'source_snapshot'->>'name'<>'Resource source' THEN RAISE EXCEPTION 'Source drift silently accepted'; END IF;
 RAISE NOTICE 'PASS Maintenance edits invalidate use while preserving the validated snapshot';
 PERFORM pg_temp.pp_resource_refusal('stale source cannot be revalidated','bind',payload||jsonb_build_object('request_id',gen_random_uuid(),'row_version',1),'40001');
 b:=public.production_resources('bind',payload||jsonb_build_object('request_id',gen_random_uuid(),'row_version',1,'source_version',2,'site_id',site2));
 IF b->>'site_id'<>site2::text OR (b->>'row_version')::int<>2 OR NOT(b->>'usable')::boolean THEN RAISE EXCEPTION 'Revalidation failed'; END IF;
 RAISE NOTICE 'PASS explicit revalidation changes site and records the new Maintenance version';
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_calendars SET version=version+1 WHERE id=cal;
 EXECUTE 'SET LOCAL ROLE authenticated';
 ctx:=public.production_resources('context',jsonb_build_object('expected_tenant',t));
 IF NOT(ctx->'bindings'->0->>'source_changed')::boolean THEN RAISE EXCEPTION 'Calendar drift ignored'; END IF;
 RAISE NOTICE 'PASS calendar version changes require explicit revalidation';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 ctx:=public.production_resources('context',jsonb_build_object('expected_tenant',t));
 IF (ctx->>'can_manage')::boolean OR jsonb_array_length(ctx->'work_centers')<>0 OR jsonb_array_length(ctx->'bindings')<>1 THEN RAISE EXCEPTION 'Reader scope invalid'; END IF;
 RAISE NOTICE 'PASS reader sees bindings without unbound Maintenance resources';
 PERFORM pg_temp.pp_resource_refusal('reader cannot bind resources','bind',payload,'42501');
 PERFORM pg_temp.pp_resource_refusal('reader cannot change selected tenant','context',jsonb_build_object('expected_tenant',other_t),'42501');
 PERFORM pg_temp.pp_resource_refusal('foreign or missing history rejected','history',jsonb_build_object('expected_tenant',t,'id',gen_random_uuid()),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 b:=public.production_resources('disable',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',b->>'id','row_version',2));
 IF (b->>'active')::boolean OR (b->>'usable')::boolean OR (b->>'row_version')::int<>3 THEN RAISE EXCEPTION 'Disable failed'; END IF;
 RAISE NOTICE 'PASS disabling retains binding identity and source history';
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_calendars SET active=false WHERE id=cal;
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.pp_resource_refusal('inactive calendar cannot be validated','bind',payload||jsonb_build_object('request_id',gen_random_uuid(),'row_version',3,'source_version',2,'calendar_version',2),'22023');
 EXECUTE 'RESET ROLE';
 UPDATE public.tenant_modules SET status='inactive' WHERE tenant_id=t AND module_name='Maintenance';
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.pp_resource_refusal('Maintenance activation required for binding','bind',payload||jsonb_build_object('request_id',gen_random_uuid()),'42501');
 BEGIN
  EXECUTE 'SELECT * FROM public.production_work_center_bindings';
  RAISE EXCEPTION 'Direct binding access accepted';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS direct table access remains denied'; END;
END $test$;
ROLLBACK;
