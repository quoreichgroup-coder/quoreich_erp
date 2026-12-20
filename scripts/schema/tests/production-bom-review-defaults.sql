BEGIN;
DO $test$
DECLARE
 t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); site uuid:=gen_random_uuid(); unit uuid;
 product uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); root uuid:=gen_random_uuid();
 child_a uuid:=gen_random_uuid(); child_b uuid:=gen_random_uuid(); result jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP review defaults synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(actor);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'Review author');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT actor,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'DEF','Review site','UTC',actor);
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
 VALUES(product,t,'ROOT','Parent',unit,'manufactured'),(a,t,'A','Child A',unit,'manufactured'),(b,t,'B','Child B',unit,'manufactured');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(root,t,'ROOT',site,product,unit,1,actor,actor,'draft',NULL,NULL),
 (child_a,t,'CHILD-A',site,a,unit,1,actor,actor,'approved','2030-01-01','2034-01-01'),
 (child_b,t,'CHILD-B',site,b,unit,1,actor,actor,'approved','2031-01-01','2033-01-01');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 result:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',root));
 IF result->'review_constraints'->'children'<>'[]'::jsonb OR result->'review_constraints'->>'valid_from' IS NOT NULL
  OR result->'review_constraints'->>'valid_until' IS NOT NULL THEN RAISE EXCEPTION 'No-child defaults fabricated'; END IF;
 RAISE NOTICE 'PASS unlinked BOM has no invented child validity limits';
 EXECUTE 'RESET ROLE';
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity,child_bom_id)
 VALUES(t,root,1,a,unit,1,child_a),(t,root,2,b,unit,1,child_b),(t,root,3,a,unit,2,child_a);
 -- The insertion trigger intentionally initializes links from an existing source.
 -- Link this direct synthetic fixture explicitly after insertion, as the RPC does.
 UPDATE public.production_bom_lines SET child_bom_id=CASE WHEN item_id=a THEN child_a ELSE child_b END WHERE tenant_id=t AND bom_id=root;
 EXECUTE 'SET LOCAL ROLE authenticated';
 result:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',root));
 IF result->'review_constraints'->>'valid_from'<>'2031-01-01' OR result->'review_constraints'->>'valid_until'<>'2033-01-01'
  OR jsonb_array_length(result->'review_constraints'->'children')<>2 OR NOT(result->'review_constraints'->>'has_common_period')::boolean THEN
  RAISE EXCEPTION 'Wrong inherited child period'; END IF;
 RAISE NOTICE 'PASS child limits use the common interval and deduplicate repeated child references';
 IF result->'review_constraints'->'children'->0->>'code'<>'CHILD-A' OR result->'review_constraints'->'children'->0->>'row_version'<>'1' THEN
  RAISE EXCEPTION 'Child provenance missing'; END IF;
 RAISE NOTICE 'PASS inherited review limits identify the exact child revisions and observed versions';
 EXECUTE 'RESET ROLE';
 UPDATE public.production_boms SET valid_from='2035-01-01',valid_until=NULL WHERE id=child_b;
 EXECUTE 'SET LOCAL ROLE authenticated';
 result:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',root));
 IF (result->'review_constraints'->>'has_common_period')::boolean THEN RAISE EXCEPTION 'Disjoint periods treated as feasible'; END IF;
 RAISE NOTICE 'PASS disjoint linked child periods are exposed rather than silently extended';
 EXECUTE 'RESET ROLE';
 UPDATE public.production_boms SET valid_until=NULL WHERE id=child_a;
 EXECUTE 'SET LOCAL ROLE authenticated';
 result:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',root));
 IF result->'review_constraints'->>'valid_until' IS NOT NULL OR NOT(result->'review_constraints'->>'has_common_period')::boolean THEN
  RAISE EXCEPTION 'Unbounded children received a fabricated end'; END IF;
 RAISE NOTICE 'PASS unbounded child periods retain a null end date';
END $test$;
ROLLBACK;
