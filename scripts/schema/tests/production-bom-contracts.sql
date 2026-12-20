-- Synthetic, transaction-scoped VS-01 contract regressions. No demo data is changed.
BEGIN;

CREATE FUNCTION pg_temp.pp_expect_state(_label text, _sql text, _expected text) RETURNS void
LANGUAGE plpgsql AS $test$
DECLARE actual text;
BEGIN
 BEGIN EXECUTE _sql;
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE;
 END;
 IF actual IS DISTINCT FROM _expected THEN
  RAISE EXCEPTION '%: expected SQLSTATE %, got %',_label,_expected,coalesce(actual,'success');
 END IF;
 RAISE NOTICE 'PASS %',_label;
END $test$;

DO $test$
DECLARE
 t uuid:=gen_random_uuid(); other_t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 approver uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 review_role uuid:=gen_random_uuid(); read_role uuid:=gen_random_uuid();
 u uuid; s uuid:=gen_random_uuid(); other_s uuid:=gen_random_uuid();
 p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); other_c uuid:=gen_random_uuid();
 payload jsonb; doc jsonb; child jsonb; revised jsonb; saved jsonb; result jsonb; request uuid;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP contracts synthetic','XOF'),(other_t,'PP contracts other','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id IN (t,other_t);
 INSERT INTO auth.users(id) VALUES(actor),(approver),(reader),(outsider);
 INSERT INTO public.profiles(id,tenant_id,full_name)
 VALUES(actor,t,'Author'),(approver,t,'Independent reviewer'),(reader,t,'Reader'),(outsider,other_t,'Other tenant');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT actor,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'Contract reviewer'),(read_role,t,'Contract reader');
 INSERT INTO public.erp_role_permissions(role_id,permission_code)
 VALUES(review_role,'production.read'),(review_role,'production.approve'),(read_role,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(approver,review_role,t),(reader,read_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status)
 VALUES(t,'Production','active'),(t,'Inventory','active'),(other_t,'Production','active'),(other_t,'Inventory','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 SELECT x.id INTO STRICT u FROM public.inventory_units x WHERE x.tenant_id=t ORDER BY x.code LIMIT 1;
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by)
 VALUES(s,t,'TEST','Contract site','UTC',actor),(other_s,other_t,'TEST','Other site','UTC',outsider);
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
 VALUES(p,t,'P','Product',u,'manufactured'),(a,t,'A','Assembly',u,'manufactured'),(c,t,'C','Component',u,'purchased');
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
 SELECT other_c,other_t,'C','Foreign component',x.id,'purchased' FROM public.inventory_units x
 WHERE x.tenant_id=other_t ORDER BY x.code LIMIT 1;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',s,'item_id',p,
   'base_quantity','1','lines',jsonb_build_array(jsonb_build_object('item_id',c,'quantity','2')));

 PERFORM pg_temp.pp_expect_state('zero quantity refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{base_quantity}','"0"')),'22023');
 PERFORM pg_temp.pp_expect_state('negative quantity refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{base_quantity}','"-1"')),'22023');
 PERFORM pg_temp.pp_expect_state('exponent quantity refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{base_quantity}','"1e3"')),'22023');
 PERFORM pg_temp.pp_expect_state('excess decimal precision refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{base_quantity}','"0.1234567891"')),'22023');
 PERFORM pg_temp.pp_expect_state('non-finite quantity refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{base_quantity}','"NaN"')),'22023');
 PERFORM pg_temp.pp_expect_state('empty BOM refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{lines}','[]')),'22023');
 PERFORM pg_temp.pp_expect_state('missing request key refused',format('SELECT public.production_bom(''create'',%L::jsonb)',payload-'request_id'),'22023');
 PERFORM pg_temp.pp_expect_state('unknown header input refused',format('SELECT public.production_bom(''create'',%L::jsonb)',payload||'{"unit_id":"client-unit"}'),'22023');
 PERFORM pg_temp.pp_expect_state('client component unit refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{lines,0,unit_id}','"client-unit"')),'22023');
 PERFORM pg_temp.pp_expect_state('direct self component refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{lines,0,item_id}',to_jsonb(p))),'22023');
 PERFORM pg_temp.pp_expect_state('foreign site refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{site_id}',to_jsonb(other_s))),'42501');
 PERFORM pg_temp.pp_expect_state('foreign component refused',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{lines,0,item_id}',to_jsonb(other_c))),'22023');
 PERFORM pg_temp.pp_expect_state('invalid site timezone refused',format('SELECT public.production_bom(''site_create'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'name','Bad zone','timezone','Mars/Test')),'22023');
 doc:=public.production_bom('create',payload);
 result:=public.production_bom_structure('explode',jsonb_build_object('expected_tenant',t,'id',doc->>'id','row_version',doc->'row_version','date','2027-06-01','quantity','100'));
 IF result->>'bom_id'<>doc->>'id' OR result->'row_version'<>doc->'row_version' OR result->>'date'<>'2027-06-01'
 OR result->>'quantity'<>'100' OR result->'totals'->0->>'numerator'<>'200' THEN
  RAISE EXCEPTION 'Calculation provenance does not match its requested scope'; END IF;
 RAISE NOTICE 'PASS calculation carries its document version date and exact quantity';
 PERFORM pg_temp.pp_expect_state('stale calculation refused',format('SELECT public.production_bom_structure(''explode'',%L::jsonb)',
   jsonb_build_object('expected_tenant',t,'id',doc->>'id','row_version',0,'date','2027-06-01','quantity','100')),'40001');
 PERFORM pg_temp.pp_expect_state('request key cannot change payload',format('SELECT public.production_bom(''create'',%L::jsonb)',jsonb_set(payload,'{base_quantity}','"2"')),'22023');
 PERFORM pg_temp.pp_expect_state('stale save refused',format('SELECT public.production_bom(''save'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->>'id','row_version',0,'base_quantity','2','lines',payload->'lines')),'40001');
 PERFORM pg_temp.pp_expect_state('revising draft refused',format('SELECT public.production_bom(''revise'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->>'id','row_version',doc->'row_version')),'55000');
 PERFORM pg_temp.pp_expect_state('null structure action refused',format('SELECT public.production_bom_structure(NULL,%L::jsonb)',jsonb_build_object('expected_tenant',t,'id',doc->>'id')),'22023');
 PERFORM pg_temp.pp_expect_state('unknown structure option input refused',format('SELECT public.production_bom_structure(''options'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'tenant_id',other_t)),'22023');
 PERFORM pg_temp.pp_expect_state('unknown explosion input refused',format('SELECT public.production_bom_structure(''explode'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'id',doc->>'id','date','2027-06-01','quantity','1','ignore_validity',true)),'22023');

 -- Used item identity is protected by the Inventory FK discovery guard.
 EXECUTE 'RESET ROLE';
 PERFORM pg_temp.pp_expect_state('PP header protects item identity',format('UPDATE public.items SET code=''CHANGED'' WHERE id=%L::uuid',p),'QG015');
 PERFORM pg_temp.pp_expect_state('PP line protects item identity',format('UPDATE public.items SET code=''CHANGED'' WHERE id=%L::uuid',c),'QG015');
 PERFORM pg_temp.pp_expect_state('PP line protects component deletion',format('DELETE FROM public.items WHERE id=%L::uuid',c),'QG015');
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 result:=public.production_bom('read',jsonb_build_object('expected_tenant',t,'id',doc->>'id'));
 IF result->>'id'<>doc->>'id' THEN RAISE EXCEPTION 'Reader did not receive correct document'; END IF;
 RAISE NOTICE 'PASS read-only PP permission can read';
 PERFORM pg_temp.pp_expect_state('reader cannot create',format('SELECT public.production_bom(''create'',%L::jsonb)',payload||jsonb_build_object('request_id',gen_random_uuid())),'42501');
 PERFORM pg_temp.pp_expect_state('reader cannot approve',format('SELECT public.production_bom(''approve'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->>'id','row_version',doc->'row_version')),'42501');
 PERFORM pg_temp.pp_expect_state('reader cannot call private arithmetic',format('SELECT qerp_module_internal.pp_walk(%L::uuid,%L::uuid,''2027-06-01'',1,1)',t,doc->>'id'),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',outsider)::text,true);
 PERFORM pg_temp.pp_expect_state('foreign profile cannot read BOM',format('SELECT public.production_bom(''read'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'id',doc->>'id')),'42501');

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 child:=public.production_bom('create',payload||jsonb_build_object('request_id',gen_random_uuid(),'item_id',a));
 child:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',child->>'id','row_version',child->'row_version','valid_from','2027-01-01','valid_until','2028-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',approver)::text,true);
 child:=public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',child->>'id','row_version',child->'row_version'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 revised:=public.production_bom('revise',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',child->>'id','row_version',child->'row_version'));
 PERFORM pg_temp.pp_expect_state('second successor from same source refused',format('SELECT public.production_bom(''revise'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',child->>'id','row_version',child->'row_version')),'55000');
 IF revised->>'source_id'<>child->>'id' OR (revised->>'revision')::integer<>(child->>'revision')::integer+1 THEN
  RAISE EXCEPTION 'Revision source traceability lost'; END IF;
 RAISE NOTICE 'PASS approved revision source traceability';

 -- A header quantity change preserves child references and line identity.
 doc:=public.production_bom('save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->>'id','row_version',doc->'row_version','base_quantity','1',
   'lines',jsonb_build_array(jsonb_build_object('item_id',a,'quantity','3'))));
 doc:=public.production_bom_structure('link',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->>'id','row_version',doc->'row_version',
   'line_id',doc->'lines'->0->>'id','child_bom_id',child->>'id'));
 saved:=public.production_bom('save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->>'id','row_version',doc->'row_version','base_quantity','2',
   'lines',jsonb_build_array(jsonb_build_object('item_id',a,'quantity','3'))));
 IF saved->'lines'->0->>'child_bom_id'<>child->>'id' OR saved->'lines'->0->>'id'<>doc->'lines'->0->>'id' THEN
  RAISE EXCEPTION 'Unchanged child links or line identity were discarded'; END IF;
 RAISE NOTICE 'PASS header-only edit preserves child links and line identity';
 PERFORM pg_temp.pp_expect_state('linked line changes require unlinking',format('SELECT public.production_bom(''save'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',saved->>'id','row_version',saved->'row_version','base_quantity','2',
   'lines',jsonb_build_array(jsonb_build_object('item_id',c,'quantity','3')))),'55000');
 EXECUTE 'RESET ROLE';
 UPDATE public.tenant_modules SET status='inactive' WHERE tenant_id=t AND module_name='Production';
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.pp_expect_state('inactive PP module refuses reads',format('SELECT public.production_bom(''read'',%L::jsonb)',jsonb_build_object('expected_tenant',t,'id',doc->>'id')),'42501');
END $test$;
ROLLBACK;
