BEGIN;
CREATE FUNCTION pg_temp.pp_supersede_refusal(_label text,_action text,_data jsonb,_state text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE actual text;
BEGIN
 BEGIN PERFORM public.production_routing(_action,_data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 IF actual IS DISTINCT FROM _state THEN RAISE EXCEPTION '% expected %, got %',_label,_state,coalesce(actual,'success'); END IF;
 RAISE NOTICE 'PASS %',_label;
END $fn$;
-- V389 (revue PR #49) : une gamme approuvée sans date de fin n'empêche plus la révision suivante ; l'approbation la clôt.
DO $test$
DECLARE
 t uuid:=gen_random_uuid(); author uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); review_role uuid:=gen_random_uuid();
 site uuid:=gen_random_uuid(); wc uuid:=gen_random_uuid(); unit uuid; product uuid:=gen_random_uuid(); bom uuid:=gen_random_uuid();
 binding jsonb; ops jsonb; first jsonb; second jsonb; result jsonb; version uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP routing supersede synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(author),(reviewer);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(author,t,'Routing preparer'),(reviewer,t,'Routing reviewer');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT author,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'Routing independent approver');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(review_role,'production.read'),(review_role,'production.approve');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reviewer,review_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'SUPERSEDE','Supersede site','UTC',author);
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name) VALUES(wc,t,'SUP-WC','Supersede resource');
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(product,t,'SUP-P','Supersede product',unit,'manufactured');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from)
 VALUES(bom,t,'SUP-BOM',site,product,unit,1,author,author,'approved','2027-01-01');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 ops:=jsonb_build_array(jsonb_build_object('name','Prepare','binding_id',binding->'id','binding_version',1,'setup_minutes','10','run_minutes','2'));
 first:=public.production_routing('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,'name','Open routing','operations',ops));
 first:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',first->'id','row_version',1,'valid_from','2027-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 first:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',first->'id','row_version',2));
 IF first->>'state'<>'approved' OR first->>'valid_until' IS NOT NULL THEN RAISE EXCEPTION 'Open-ended routing not approved'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 second:=public.production_routing('revise',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',first->'id','row_version',3));
 second:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',second->'id','row_version',1,'valid_from','2027-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 PERFORM pg_temp.pp_supersede_refusal('replacement must start after the open-ended source','approve',
  jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',second->'id','row_version',2),'22023');
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',first->'id'));
 IF result->>'valid_until' IS NOT NULL OR result->>'row_version'<>'3' THEN RAISE EXCEPTION 'Refused replacement changed the source'; END IF;
 RAISE NOTICE 'PASS refused replacement leaves the open-ended source unchanged';
 second:=public.production_routing('reject',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',second->'id','row_version',2,'reason','Start later'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 second:=public.production_routing('reopen',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',second->'id','row_version',3,'reason','Start in June'));
 second:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',second->'id','row_version',4,'valid_from','2027-06-01'));
 -- Une version de production active sur la gamme source et sans fin bloque le remplacement ; une fin à la date
 -- de remplacement le laisse passer.
 EXECUTE 'RESET ROLE';
 INSERT INTO public.production_versions(id,tenant_id,code,name,state,bom_id,routing_id,source_snapshot,valid_from,created_by,updated_by)
 VALUES(version,t,'SUP-VER','Version on the source','submitted',bom,(first->>'id')::uuid,'{}'::jsonb,'2027-01-01',author,author);
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 PERFORM pg_temp.pp_supersede_refusal('an active production version past the replacement date blocks it','approve',
  jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',second->'id','row_version',5),'22023');
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',first->'id'));
 IF result->>'valid_until' IS NOT NULL THEN RAISE EXCEPTION 'Blocked replacement changed the source'; END IF;
 EXECUTE 'RESET ROLE';
 UPDATE public.production_versions SET valid_until='2027-06-01' WHERE id=version;
 EXECUTE 'SET LOCAL ROLE authenticated';
 RAISE NOTICE 'PASS a version ending at the replacement date no longer blocks it';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 second:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',second->'id','row_version',5));
 IF second->>'state'<>'approved' THEN RAISE EXCEPTION 'Revision after an open-ended source was not approved'; END IF;
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',first->'id'));
 IF result->>'valid_until'<>'2027-06-01' OR result->>'state'<>'approved' OR result->>'row_version'<>'4'
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(result->'events') e WHERE e->>'action'='supersede'
   AND e->'snapshot'->'replacement'->>'id'=second->>'id') THEN RAISE EXCEPTION 'Source period not closed with an audited supersession'; END IF;
 RAISE NOTICE 'PASS approval closes an open-ended source at the replacement date and records it';
END $test$;
-- V389 : sans le module Ventes, la liste des commandes d'une prévision est vide au lieu d'une erreur.
DO $test$
DECLARE t uuid:=gen_random_uuid(); author uuid:=gen_random_uuid(); result jsonb;
BEGIN
 EXECUTE 'RESET ROLE';
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP forecast without sales','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(author);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(author,t,'Planner');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT author,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 DELETE FROM public.tenant_modules WHERE tenant_id=t AND module_name='Sales';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 result:=public.production_forecast('sales_candidates',jsonb_build_object('expected_tenant',t,'id',gen_random_uuid(),'site','S','product','P','date','2027-01-01'));
 IF result->'rows'<>'[]'::jsonb OR (result->>'sales_module_active')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'Sales candidates without Sales: %',result; END IF;
 RAISE NOTICE 'PASS forecast sales candidates are empty when the Sales module is inactive';
END $test$;
ROLLBACK;
