-- Isolated PostgreSQL only. Everything is rolled back, including synthetic identities.
BEGIN;
CREATE TEMP TABLE pp_test_ids(k text PRIMARY KEY,id uuid);
INSERT INTO pp_test_ids SELECT k,gen_random_uuid() FROM unnest(ARRAY['tenant','other','actor','unit','site','P','A','B','C','bp','ba','bb']) k;
DO $t$
DECLARE t uuid:=(SELECT id FROM pp_test_ids WHERE k='tenant'); actor uuid:=(SELECT id FROM pp_test_ids WHERE k='actor');
 u uuid; s uuid; p uuid; a uuid; b uuid; c uuid; bp uuid; ba uuid; bb uuid; total numeric; failed boolean;
 approver uuid:=gen_random_uuid(); review_role uuid:=gen_random_uuid(); j jsonb; payload jsonb; saved jsonb; save_payload jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP qualification synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(actor);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'PP qualification');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT actor,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 SELECT x.id INTO u FROM public.inventory_units x WHERE x.tenant_id=t LIMIT 1;
 s:=(SELECT id FROM pp_test_ids WHERE k='site');
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(s,t,'TEST','Test','UTC',actor);
 p:=(SELECT id FROM pp_test_ids WHERE k='P'); a:=(SELECT id FROM pp_test_ids WHERE k='A');
 b:=(SELECT id FROM pp_test_ids WHERE k='B'); c:=(SELECT id FROM pp_test_ids WHERE k='C');
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
 SELECT x.id,t,x.k,x.k,u,'manufactured' FROM pp_test_ids x WHERE x.k IN ('P','A','B','C');
 INSERT INTO auth.users(id) VALUES(approver);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(approver,t,'PP approver');
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'PP review test');
 INSERT INTO public.erp_role_permissions(role_id,permission_code)
 VALUES(review_role,'production.approve'),(review_role,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 VALUES(actor,review_role,t),(approver,review_role,t);
 EXECUTE 'SET LOCAL ROLE authenticated';
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',s,'item_id',p,'base_quantity','1',
   'lines',jsonb_build_array(jsonb_build_object('item_id',c,'quantity','14')));
 j:=public.production_bom('create',payload);
 IF j<>public.production_bom('create',payload) THEN RAISE EXCEPTION 'Create replay failed'; END IF;
 RAISE NOTICE 'PASS create replay';
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version',
   'base_quantity','2','lines',jsonb_build_array(jsonb_build_object('item_id',c,'quantity','28')));
 j:=public.production_bom('save',payload); saved:=j; save_payload:=payload;
 IF j<>public.production_bom('save',payload) THEN RAISE EXCEPTION 'Save replay failed'; END IF;
 RAISE NOTICE 'PASS save replay';
 j:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id',
   'row_version',j->'row_version','valid_from','2030-01-01','valid_until','2031-01-01'));
 failed:=false;
 BEGIN PERFORM public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version'));
 EXCEPTION WHEN insufficient_privilege THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Self approval accepted'; END IF;
 RAISE NOTICE 'PASS self approval refused';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',approver)::text,true);
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version');
 j:=public.production_bom('approve',payload);
 IF j->>'state'<>'approved' OR j<>public.production_bom('approve',payload) THEN RAISE EXCEPTION 'Approval/replay failed'; END IF;
 RAISE NOTICE 'PASS independent approval and replay';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 -- A lost save response must still replay after the document has subsequently been submitted.
 IF saved<>public.production_bom('save',save_payload) THEN RAISE EXCEPTION 'Late replay failed'; END IF; RAISE NOTICE 'PASS late save replay';
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version');
 j:=public.production_bom('revise',payload);
 IF j->>'state'<>'draft' OR j->>'source_id' IS DISTINCT FROM saved->>'id' OR j->'lines'->0->>'quantity'<>'28' THEN
  RAISE EXCEPTION 'Approved revision copy invalid: %',j;
 END IF;
 RAISE NOTICE 'PASS revision created from approved BOM';
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version',
   'base_quantity','2','lines',jsonb_build_array(jsonb_build_object('item_id',c,'quantity','30')));
 j:=public.production_bom('save',payload);
 j:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id',
   'row_version',j->'row_version','valid_from','2031-01-01','valid_until','2032-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',approver)::text,true);
 j:=public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version'));
 IF j->>'state'<>'approved' THEN RAISE EXCEPTION 'New revision approval failed'; END IF;
 RAISE NOTICE 'PASS revised BOM submitted and approved';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version');
 j:=public.production_bom('revise',payload);
 j:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id',
   'row_version',j->'row_version','valid_from','2030-06-01','valid_until','2031-06-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',approver)::text,true);
 failed:=false;
 BEGIN PERFORM public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version'));
 EXCEPTION WHEN SQLSTATE '22023' THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Overlapping approved versions accepted'; END IF;
 RAISE NOTICE 'PASS overlapping approved validity rejected';
 EXECUTE 'RESET ROLE';
 bp:=(SELECT id FROM pp_test_ids WHERE k='bp'); ba:=(SELECT id FROM pp_test_ids WHERE k='ba'); bb:=(SELECT id FROM pp_test_ids WHERE k='bb');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(bp,t,'P',s,p,u,1,actor,actor,'draft','2027-01-01','2028-01-01'),
 (ba,t,'A',s,a,u,1,actor,actor,'approved','2027-01-01','2028-01-01'),
 (bb,t,'B',s,b,u,1,actor,actor,'approved','2027-01-01','2028-01-01');
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)
 VALUES(t,ba,1,c,u,4),(t,bb,1,c,u,2),(t,bp,1,a,u,2),(t,bp,2,b,u,3);
 UPDATE public.production_bom_lines SET child_bom_id=ba WHERE bom_id=bp AND position=1;
 UPDATE public.production_bom_lines SET child_bom_id=bb WHERE bom_id=bp AND position=2;
 SELECT sum(w.numerator/w.denominator) INTO total FROM qerp_module_internal.pp_walk(t,bp,'2027-06-01',100,1) w;
 IF total<>1400 THEN RAISE EXCEPTION 'Golden 1400 failed: %',total; END IF;
 RAISE NOTICE 'PASS golden 1400 and shared component';
 UPDATE public.production_boms SET base_quantity=7 WHERE id=bp;
 IF EXISTS(SELECT FROM qerp_module_internal.pp_walk(t,bp,'2027-06-01',1,1) w WHERE w.denominator<>7 OR w.numerator NOT IN (8,6)) THEN
  RAISE EXCEPTION 'Exact fraction lost';
 END IF;
 SELECT qerp_module_internal.pp_fraction_sum(jsonb_build_object('numerator',w.numerator::text,'denominator',w.denominator::text))
 INTO j FROM qerp_module_internal.pp_walk(t,bp,'2027-06-01',1,1) w WHERE w.item_id=c;
 IF j->>'numerator'<>'2' OR j->>'denominator'<>'1' THEN RAISE EXCEPTION 'Exact fractional aggregation failed: %',j; END IF;
 RAISE NOTICE 'PASS exact fractions 8/7 and 6/7';
 UPDATE public.production_boms SET base_quantity=1 WHERE id=bp;
 failed:=false;
 BEGIN PERFORM * FROM qerp_module_internal.pp_walk(t,bp,'2028-01-01',1,1); EXCEPTION WHEN SQLSTATE '22023' THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Expired child accepted'; END IF;
 RAISE NOTICE 'PASS expired child';
 failed:=false;
 BEGIN PERFORM * FROM qerp_module_internal.pp_walk((SELECT id FROM pp_test_ids WHERE k='other'),bp,'2027-06-01',1,1); EXCEPTION WHEN insufficient_privilege THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Cross-tenant graph accepted'; END IF;
 RAISE NOTICE 'PASS tenant scope';
 failed:=false;
 BEGIN PERFORM public.production_bom('save',jsonb_build_object('expected_tenant',t,'id',ba,'row_version',1,'request_id',gen_random_uuid(),'base_quantity','2','lines','[]'::jsonb)); EXCEPTION WHEN SQLSTATE '55000' THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Approved revision edited'; END IF;
 RAISE NOTICE 'PASS approved content frozen';
 EXECUTE 'SET LOCAL ROLE authenticated';
 j:=public.production_bom_structure('explode',jsonb_build_object('expected_tenant',t,'id',bp,'date','2027-06-01','quantity','100'));
 IF jsonb_array_length(j->'contributions')<>2 OR jsonb_array_length(j->'totals')<>1 OR
    j->'totals'->0->>'numerator'<>'1400' OR j->'totals'->0->>'denominator'<>'1' THEN
  RAISE EXCEPTION 'Exact aggregation/shared component failed: %',j; END IF;
 RAISE NOTICE 'PASS exact aggregate by component and unit';
 RAISE NOTICE 'PASS authenticated calculation';
 failed:=false;
 BEGIN PERFORM public.production_bom('read',jsonb_build_object('expected_tenant',gen_random_uuid(),'id',bp)); EXCEPTION WHEN insufficient_privilege THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Authenticated cross-tenant request accepted'; END IF;
 RAISE NOTICE 'PASS authenticated tenant refusal';
 failed:=false;
 BEGIN PERFORM 1 FROM public.production_boms; EXCEPTION WHEN insufficient_privilege THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Direct table access accepted'; END IF;
 RAISE NOTICE 'PASS direct table access denied';
 EXECUTE 'RESET ROLE';
 UPDATE public.production_bom_lines SET item_id=p WHERE bom_id=ba;
 failed:=false;
 BEGIN PERFORM * FROM qerp_module_internal.pp_walk(t,bp,'2027-06-01',1,1); EXCEPTION WHEN SQLSTATE '22023' THEN failed:=true; END;
 IF NOT failed THEN RAISE EXCEPTION 'Cycle accepted'; END IF;
 RAISE NOTICE 'PASS indirect cycle';
END $t$;
ROLLBACK;

