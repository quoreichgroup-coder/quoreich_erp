BEGIN;
CREATE FUNCTION pg_temp.pp_routing_refusal(_label text,_action text,_data jsonb,_state text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE actual text;
BEGIN
 BEGIN PERFORM public.production_routing(_action,_data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 IF actual IS DISTINCT FROM _state THEN RAISE EXCEPTION '% expected %, got %',_label,_state,coalesce(actual,'success'); END IF;
 RAISE NOTICE 'PASS %',_label;
END $fn$;
DO $test$
DECLARE
 t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid(); read_role uuid:=gen_random_uuid();
 site uuid:=gen_random_uuid(); site2 uuid:=gen_random_uuid(); wc uuid:=gen_random_uuid(); unit uuid; product uuid:=gen_random_uuid();
 bom uuid:=gen_random_uuid(); binding jsonb; payload jsonb; doc jsonb; result jsonb; operations jsonb; after_save jsonb; cursor jsonb; page2 jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP routing synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(actor),(reader);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'Routing author'),(reader,t,'Routing reader');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT actor,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(read_role,t,'Routing read only');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(read_role,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reader,read_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'S1','Routing site','UTC',actor),(site2,t,'S2','Other site','UTC',actor);
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name) VALUES(wc,t,'WC','Routing work center');
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(product,t,'ROUTE','Routing product',unit,'manufactured');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from)
 VALUES(bom,t,'BOM-ROUTE',site,product,unit,3,actor,actor,'approved','2027-01-01');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 operations:=jsonb_build_array(jsonb_build_object('name','Prepare','binding_id',binding->'id','binding_version',1,'setup_minutes','10','run_minutes','1'),
  jsonb_build_object('name','Finish','binding_id',binding->'id','binding_version',1,'setup_minutes','0','run_minutes','2'));
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,'name','Routing test','operations',operations);
 result:=public.production_routing('list',jsonb_build_object('expected_tenant',t));
 IF result->'rows'<>'[]'::jsonb THEN RAISE EXCEPTION 'Initial list not empty'; END IF;
 RAISE NOTICE 'PASS empty routing list loads without a cursor';
 PERFORM pg_temp.pp_routing_refusal('routing rejects client inherited header overrides','create',payload||jsonb_build_object('site_id',site2),'22023');
 PERFORM pg_temp.pp_routing_refusal('routing requires source version confirmation','create',payload-'source_bom_version','40001');
 PERFORM pg_temp.pp_routing_refusal('routing requires at least one operation','create',payload||'{"operations":[]}','22023');
 PERFORM pg_temp.pp_routing_refusal('routing rejects client operation numbering','create',jsonb_set(payload,'{operations,0,position}','15'),'22023');
 PERFORM pg_temp.pp_routing_refusal('routing rejects negative time','create',jsonb_set(payload,'{operations,0,setup_minutes}','"-1"'),'22023');
 PERFORM pg_temp.pp_routing_refusal('routing rejects exponent time strings','create',jsonb_set(payload,'{operations,0,run_minutes}','"1e3"'),'22023');
 PERFORM pg_temp.pp_routing_refusal('routing rejects excess decimal precision','create',jsonb_set(payload,'{operations,0,run_minutes}','"0.1234567891"'),'22023');
 PERFORM pg_temp.pp_routing_refusal('routing rejects operations without positive time','create',jsonb_set(jsonb_set(payload,'{operations,0,run_minutes}','"0"'),'{operations,0,setup_minutes}','"0"'),'22023');
 doc:=public.production_routing('create',payload);
 IF doc->>'base_quantity'<>'3' OR doc->>'site_id'<>site::text OR doc->>'unit_id'<>unit::text OR doc->>'item_id'<>product::text
  OR doc->'source_bom_snapshot'->>'code'<>'BOM-ROUTE' OR doc->'operations'->0->>'position'<>'10' OR doc->'operations'->1->>'position'<>'20'
  OR doc->>'state'<>'draft' THEN RAISE EXCEPTION 'Routing inheritance/numbering failed'; END IF;
 RAISE NOTICE 'PASS routing inherits the approved BOM header and server assigns operation numbers';
 result:=public.production_routing('create',payload);
 IF result<>doc THEN RAISE EXCEPTION 'Routing replay differs'; END IF;
 RAISE NOTICE 'PASS routing create replay returns the exact original document';
 result:=public.production_routing('list',jsonb_build_object('expected_tenant',t));
 IF jsonb_array_length(result->'rows')<>1 OR result->'rows'->0->>'id'<>doc->>'id' THEN RAISE EXCEPTION 'Created routing not listed'; END IF;
 RAISE NOTICE 'PASS routing list exposes the created document';
 PERFORM pg_temp.pp_routing_refusal('routing rejects conflicting request keys','create',payload||'{"name":"Changed"}','22023');
 result:=public.production_routing('calculate',jsonb_build_object('expected_tenant',t,'id',doc->'id','row_version',1,'quantity','1'));
 IF result->'operations'->0->'minutes'<>'{"numerator":"31","denominator":"3"}'::jsonb
  OR result->'operations'->1->'minutes'<>'{"numerator":"2","denominator":"3"}'::jsonb
  OR result->'total_minutes'<>'{"numerator":"11","denominator":"1"}'::jsonb OR result->>'availability'<>'UNKNOWN' THEN
  RAISE EXCEPTION 'Exact fixed plus proportional time calculation failed: %',result; END IF;
 RAISE NOTICE 'PASS exact operation fractions aggregate independently to 11 minutes without rounding';
 result:=public.production_routing('calculate',jsonb_build_object('expected_tenant',t,'id',doc->'id','row_version',1,'quantity','9007199254740993.123456789'));
 IF result->>'quantity'<>'9007199254740993.123456789' OR result->'total_minutes'->>'numerator'<>'9007199254741003123456789'
  OR result->'total_minutes'->>'denominator'<>'1000000000' THEN RAISE EXCEPTION 'Large exact time rounded: %',result; END IF;
 RAISE NOTICE 'PASS routing time keeps decimals beyond JavaScript integer precision';
 after_save:=public.production_routing('save',jsonb_build_object('expected_tenant',t,'id',doc->'id','request_id',gen_random_uuid(),'row_version',1,'name','Renamed routing',
  'operations',jsonb_build_array(operations->1,operations->0)));
 IF after_save->>'row_version'<>'2' OR after_save->>'name'<>'Renamed routing' OR after_save->'operations'->0->>'name'<>'Finish'
  OR after_save->'operations'->0->>'position'<>'10' THEN RAISE EXCEPTION 'Save/reorder failed: %',after_save; END IF;
 RAISE NOTICE 'PASS saving a reordered routing increments its version and renumbers operations';
 PERFORM pg_temp.pp_routing_refusal('routing refuses a stale editor','save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->'id','row_version',1,'name','Stale','operations',operations),'40001');
 PERFORM pg_temp.pp_routing_refusal('routing refuses calculation on stale content','calculate',jsonb_build_object('expected_tenant',t,'id',doc->'id','row_version',1,'quantity','1'),'40001');
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',doc->'id'));
 IF jsonb_array_length(result->'events')<>2 OR result->'events'->0->>'actor_name'<>'Routing author' THEN RAISE EXCEPTION 'Routing audit missing'; END IF;
 RAISE NOTICE 'PASS routing history identifies the author without duplicate replay events';
 EXECUTE 'RESET ROLE';
 INSERT INTO public.production_routings(tenant_id,code,source_bom_id,source_bom_snapshot,site_id,item_id,unit_id,base_quantity,name,created_by,updated_by)
 SELECT t,'RTG-PAGE-'||lpad(i::text,3,'0'),bom,'{}'::jsonb,site,product,unit,3,'Page fixture',actor,actor FROM generate_series(1,105) i;
 EXECUTE 'SET LOCAL ROLE authenticated';
 result:=public.production_routing('list',jsonb_build_object('expected_tenant',t));
 IF jsonb_array_length(result->'rows')<>100 THEN RAISE EXCEPTION 'Wrong first page'; END IF;
 cursor:=jsonb_build_object('code',result->'rows'->99->>'code','id',result->'rows'->99->>'id');
 page2:=public.production_routing('list',jsonb_build_object('expected_tenant',t,'after',cursor));
 IF jsonb_array_length(page2->'rows')<>6 OR EXISTS(SELECT FROM jsonb_array_elements(result->'rows') a CROSS JOIN jsonb_array_elements(page2->'rows') b WHERE a->>'id'=b->>'id') THEN
  RAISE EXCEPTION 'Routing pages missing or duplicate'; END IF;
 RAISE NOTICE 'PASS routing cursor loads all 106 records without duplicate page boundaries';
 PERFORM pg_temp.pp_routing_refusal('routing cursor rejects incomplete objects','list',jsonb_build_object('expected_tenant',t,'after',cursor-'id'),'22023');
 PERFORM pg_temp.pp_routing_refusal('routing cursor rejects JSON null','list',jsonb_build_object('expected_tenant',t,'after',NULL),'22023');
 PERFORM pg_temp.pp_routing_refusal('routing cursor rejects extra fields','list',jsonb_build_object('expected_tenant',t,'after',cursor||'{"extra":1}'),'22023');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 result:=public.production_routing('context',jsonb_build_object('expected_tenant',t));
 IF (result->>'can_manage')::boolean THEN RAISE EXCEPTION 'Reader can manage'; END IF;
 PERFORM pg_temp.pp_routing_refusal('routing reader cannot create','create',payload,'42501');
 PERFORM pg_temp.pp_routing_refusal('routing reader cannot cross tenant scope','read',jsonb_build_object('expected_tenant',gen_random_uuid(),'id',doc->'id'),'42501');
 BEGIN EXECUTE 'SELECT * FROM public.production_routings'; RAISE EXCEPTION 'Direct access accepted';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS routing direct table access denied'; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_work_centers SET version=version+1 WHERE id=wc;
 EXECUTE 'SET LOCAL ROLE authenticated';
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',doc->'id'));
 IF (result->'operations'->0->>'resource_valid')::boolean THEN RAISE EXCEPTION 'Stale source accepted'; END IF;
 RAISE NOTICE 'PASS routing read identifies invalidated Maintenance provenance';
 PERFORM pg_temp.pp_routing_refusal('routing calculation refuses changed Maintenance sources','calculate',jsonb_build_object('expected_tenant',t,'id',doc->'id','row_version',2,'quantity','1'),'55000');
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',2,'row_version',1));
 PERFORM pg_temp.pp_routing_refusal('routing save requires acceptance of revalidated resource version','save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->'id','row_version',2,'name','Routing','operations',operations),'40001');
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site2,'work_center_id',wc,'source_version',2,'row_version',2));
 PERFORM pg_temp.pp_routing_refusal('routing refuses work center moved to another site','save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',doc->'id','row_version',2,'name','Routing','operations',operations),'22023');
END $test$;
ROLLBACK;
