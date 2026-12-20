-- Approved replacement closes only its own source, atomically and with history.
BEGIN;
DO $test$
DECLARE
 t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); r uuid:=gen_random_uuid();
 site uuid:=gen_random_uuid(); unit uuid; item uuid:=gen_random_uuid(); component uuid:=gen_random_uuid(); parent_item uuid:=gen_random_uuid();
 source jsonb; successor jsonb; response jsonb; parent jsonb; before_doc jsonb; candidate jsonb;
 request jsonb; failed boolean; events_before integer; source_id uuid; successor_id uuid;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP supersession synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(actor),(reviewer);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'Author'),(reviewer,t,'Reviewer');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT actor,id,t FROM public.erp_roles WHERE tenant_id=t AND code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(r,t,'Independent approver');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(r,'production.read'),(r,'production.approve');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reviewer,r,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 SELECT id INTO unit FROM public.inventory_units WHERE tenant_id=t ORDER BY code LIMIT 1;
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'TEST','Replacement site','UTC',actor);
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
 VALUES(item,t,'P','Product',unit,'manufactured'),(component,t,'C','Component',unit,'purchased'),(parent_item,t,'PARENT','Parent',unit,'manufactured');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 source:=public.production_bom('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'item_id',item,'base_quantity','1',
   'lines',jsonb_build_array(jsonb_build_object('item_id',component,'quantity','2'))));
 source:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',source->>'id','row_version',source->'row_version','valid_from','2027-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 source:=public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',source->>'id','row_version',source->'row_version'));
 source_id:=(source->>'id')::uuid;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 successor:=public.production_bom('revise',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',source_id,'row_version',source->'row_version'));
 successor:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',successor->>'id','row_version',successor->'row_version','valid_from','2027-06-01'));
 successor_id:=(successor->>'id')::uuid;
 request:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',successor_id,'row_version',successor->'row_version');
 before_doc:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',source_id));
 EXECUTE 'RESET ROLE';
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(actor,r,t);
 EXECUTE 'SET LOCAL ROLE authenticated';
 failed:=false;
 BEGIN PERFORM public.production_bom('approve',request);
 EXCEPTION WHEN insufficient_privilege THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'A contributor approved the replacement'; END IF;
 response:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',source_id));
 IF response IS DISTINCT FROM before_doc THEN RAISE EXCEPTION 'Self-approval refusal changed the source'; END IF;
 RAISE NOTICE 'PASS separation of duties refusal rolls back source closure and audit';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 successor:=public.production_bom('approve',request);
 IF successor->>'state'<>'approved' OR successor<>public.production_bom('approve',request) THEN
  RAISE EXCEPTION 'Replacement approval or replay failed'; END IF;
 RAISE NOTICE 'PASS open-ended source is replaced by an approved successor with exact replay';
 source:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',source_id));
 IF source->>'valid_until'<>'2027-06-01' OR source->>'state'<>'approved'
 OR source->>'base_quantity'<>'1' OR source->'lines'->0->>'quantity'<>'2' THEN
  RAISE EXCEPTION 'Source structure changed or effectivity did not close: %',source; END IF;
 RAISE NOTICE 'PASS replacement closes source dates without changing approved quantities';
 IF source->'replacement'->>'id'<>successor_id::text THEN RAISE EXCEPTION 'Replacement traceability missing'; END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(source->'events') e WHERE e->>'action'='supersede'
   AND e->'snapshot'->'before'->>'valid_until' IS NULL
   AND e->'snapshot'->'after'->>'valid_until'='2027-06-01'
   AND e->'snapshot'->'replacement'->>'id'=successor_id::text) THEN
  RAISE EXCEPTION 'Before/after replacement audit missing'; END IF;
 RAISE NOTICE 'PASS source history retains before/after effectivity and replacement identity';
 response:=public.production_bom_structure('explode',jsonb_build_object('expected_tenant',t,'id',source_id,'date','2027-05-31','quantity','1'));
 IF response->'totals'->0->>'numerator'<>'2' THEN RAISE EXCEPTION 'Historical calculation changed'; END IF;
 failed:=false;
 BEGIN PERFORM public.production_bom_structure('explode',jsonb_build_object('expected_tenant',t,'id',source_id,'date','2027-06-01','quantity','1'));
 EXCEPTION WHEN SQLSTATE '22023' THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Source still applicable on replacement boundary'; END IF;
 response:=public.production_bom_structure('explode',jsonb_build_object('expected_tenant',t,'id',successor_id,'date','2027-06-01','quantity','1'));
 IF response->'totals'->0->>'numerator'<>'2' THEN RAISE EXCEPTION 'Successor not applicable on boundary'; END IF;
 RAISE NOTICE 'PASS source and successor have an exclusive nonoverlapping boundary';

 -- A stale approval cannot create an effectivity side effect.
 before_doc:=source;
 failed:=false;
 BEGIN PERFORM public.production_bom('approve',request||jsonb_build_object('request_id',gen_random_uuid(),'row_version',0));
 EXCEPTION WHEN SQLSTATE '40001' THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Stale replacement approval accepted'; END IF;
 source:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',source_id));
 IF source IS DISTINCT FROM before_doc THEN RAISE EXCEPTION 'Failed approval changed source history'; END IF;
 RAISE NOTICE 'PASS stale approval has no effect on source dates or audit';

 -- New current source is still referenced by an approved parent beyond a proposed cutoff.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 parent:=public.production_bom('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'item_id',parent_item,'base_quantity','1',
   'lines',jsonb_build_array(jsonb_build_object('item_id',item,'quantity','3'))));
 parent:=public.production_bom_structure('link',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',parent->>'id','row_version',parent->'row_version',
   'line_id',parent->'lines'->0->>'id','child_bom_id',successor_id));
 parent:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',parent->>'id','row_version',parent->'row_version','valid_from','2027-06-01','valid_until','2030-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 parent:=public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',parent->>'id','row_version',parent->'row_version'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 candidate:=public.production_bom('revise',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',successor_id,'row_version',successor->'row_version'));
 candidate:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',candidate->>'id','row_version',candidate->'row_version','valid_from','2028-01-01'));
 request:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',candidate->>'id','row_version',candidate->'row_version');
 before_doc:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',successor_id));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 failed:=false;
 BEGIN PERFORM public.production_bom('approve',request);
 EXCEPTION WHEN SQLSTATE '22023' THEN
  IF SQLERRM NOT LIKE '%parent%' THEN RAISE; END IF;
  failed:=true;
 END;
 IF NOT failed THEN RAISE EXCEPTION 'Replacement invalidated an approved parent'; END IF;
 response:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',successor_id));
 IF response IS DISTINCT FROM before_doc THEN RAISE EXCEPTION 'Rejected replacement changed current source'; END IF;
 RAISE NOTICE 'PASS replacement refuses to invalidate approved parent references and rolls back';

 -- Moving the candidate before the source start is never a historical rewrite.
 EXECUTE 'RESET ROLE';
 UPDATE public.production_boms SET valid_from='2027-01-01' WHERE id=(candidate->>'id')::uuid;
 EXECUTE 'SET LOCAL ROLE authenticated';
 failed:=false;
 BEGIN PERFORM public.production_bom('approve',request);
 EXCEPTION WHEN SQLSTATE '22023' THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Backdated source replacement accepted'; END IF;
 RAISE NOTICE 'PASS replacement cannot rewrite the period before its source';
END $test$;
ROLLBACK;
