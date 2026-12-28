BEGIN;
CREATE FUNCTION pg_temp.pp_order_refusal(_label text,_action text,_data jsonb,_state text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE actual text;
BEGIN
 BEGIN PERFORM public.production_order(_action,_data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 IF actual IS DISTINCT FROM _state THEN RAISE EXCEPTION '% expected %, got %',_label,_state,coalesce(actual,'success'); END IF;
 RAISE NOTICE 'PASS %',_label;
END $fn$;
-- Ordre de 6 produits ; nomenclature de base 3 avec 7 composants (soit 14 prévus) ; gamme : 10 min de réglage
-- + 2 min par base de 3 (soit 14 min prévues) ; composant à 50, poste à 6 000 de l'heure.
-- Coût prévu = 14 × 50 + 14 / 60 × 6 000 = 700 + 1 400 = 2 100, soit 350 par produit.
DO $test$
DECLARE t uuid:=gen_random_uuid(); admin uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid();
 review_role uuid:=gen_random_uuid(); read_role uuid:=gen_random_uuid(); site uuid:=gen_random_uuid(); wc uuid:=gen_random_uuid();
 wh uuid:=gen_random_uuid(); unit uuid; product uuid:=gen_random_uuid(); component uuid:=gen_random_uuid(); bom uuid:=gen_random_uuid();
 binding jsonb; routing jsonb; version jsonb; o jsonb; o2 jsonb; replay jsonb; payload jsonb; key uuid:=gen_random_uuid();
 f1 uuid; f2 uuid; p1 uuid; p2 uuid; d jsonb; r jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP orders synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 PERFORM public.apply_accounting_framework_to(t,'SYSCOHADA_REVISE',NULL);
 INSERT INTO auth.users(id) VALUES(admin),(reviewer),(reader);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(admin,t,'Order admin'),(reviewer,t,'Order reviewer'),(reader,t,'Order reader');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT admin,x.id,t FROM public.erp_roles x WHERE x.tenant_id=t AND x.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'Order approver'),(read_role,t,'Order reader');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(review_role,'production.read'),(review_role,'production.approve'),
  (read_role,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reviewer,review_role,t),(reader,read_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'ORD','Order site','UTC',admin);
 -- Taux horaire absent au départ : le lancement doit le réclamer.
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name) VALUES(wc,t,'ORD-WC','Order line');
 INSERT INTO public.warehouses(id,tenant_id,code,name) VALUES(wh,t,'ORD-WH','Order warehouse');
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(product,t,'ORD-P','Order product',unit,'manufactured'),
  (component,t,'ORD-C','Order component',unit,'purchased');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(bom,t,'ORD-BOM',site,product,unit,3,admin,admin,'approved','2027-01-01','2030-01-01');
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity) VALUES(t,bom,10,component,unit,7);
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,component,'adjustment',100,50,wh,'2027-03-01',admin,'posted','Stock initial');

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 routing:=public.production_routing('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,
  'name','Order assembly','operations',jsonb_build_array(jsonb_build_object('name','Assembly','binding_id',binding->'id','binding_version',1,'setup_minutes','10','run_minutes','2'))));
 routing:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',1,'valid_from','2027-02-01','valid_until','2029-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 routing:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',2));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 version:=public.production_version('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'bom_id',bom,'bom_version',1,
  'routing_id',routing->'id','routing_version',3));
 version:=public.production_version('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',version->'id','row_version',1));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 version:=public.production_version('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',version->'id','row_version',2));
 IF version->>'state'<>'approved' THEN RAISE EXCEPTION 'Version not approved: %',version; END IF;

 -- VS-06 (V383) : besoins publiés convertis en ordres.
 EXECUTE 'RESET ROLE';
 f1:=gen_random_uuid(); f2:=gen_random_uuid();
 INSERT INTO public.production_forecasts(id,tenant_id,version,filename,created_by,request_id,payload_hash,line_count)
 VALUES(f1,t,1,'v1.csv',admin,gen_random_uuid(),'\x01',2),(f2,t,2,'v2.csv',admin,gen_random_uuid(),'\x02',1);
 INSERT INTO public.production_forecast_lines(forecast_id,position,source_ref,site_id,site_code,item_id,item_code,unit_id,unit_name,need_date,quantity)
 VALUES(f1,1,'L1',site,'ORD',product,'ORD-P',unit,'u','2027-03-10',10),(f1,2,'L2',site,'ORD',component,'ORD-C',unit,'u','2027-03-10',5),
  (f2,1,'L1',site,'ORD',product,'ORD-P',unit,'u','2027-03-10',12);
 p1:=gen_random_uuid();
 INSERT INTO public.production_demand_plans(id,tenant_id,version,forecast_id,site_code,item_code,need_date,forecast_quantity,sales_quantity,demand_quantity,simulation,created_by)
 VALUES(p1,t,1,f1,'ORD','ORD-P','2027-03-10',10,0,10,'{}',admin),(gen_random_uuid(),t,2,f1,'ORD','ORD-C','2027-03-10',5,0,5,'{}',admin);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'demand_plan_id',p1,'version_id',version->'id','quantity','3',
  'start_date','2027-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh);
 o:=public.production_order('convert',payload);
 replay:=public.production_order('convert',payload);
 IF replay<>o OR o->>'demand_plan_id'<>p1::text OR (o->>'quantity')::numeric<>3 OR o->>'status'<>'created' THEN
  RAISE EXCEPTION 'Wrong conversion: %',o; END IF;
 RAISE NOTICE 'PASS a published requirement becomes a created order linked to it, idempotent';

 -- Nouvelle version du besoin : l'ancienne n'est plus convertible, l'ordre déjà créé compte sur la nouvelle.
 EXECUTE 'RESET ROLE';
 p2:=gen_random_uuid();
 INSERT INTO public.production_demand_plans(id,tenant_id,version,forecast_id,site_code,item_code,need_date,forecast_quantity,sales_quantity,demand_quantity,simulation,created_by)
 VALUES(p2,t,3,f2,'ORD','ORD-P','2027-03-10',12,0,12,'{}',admin);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 d:=public.production_order('demands',jsonb_build_object('expected_tenant',t));
 IF jsonb_array_length(d->'rows')<>2 OR (d->>'can_convert')::boolean THEN RAISE EXCEPTION 'Wrong demand list: %',d; END IF;
 SELECT x INTO r FROM jsonb_array_elements(d->'rows') x WHERE x->>'item_code'='ORD-P';
 IF r->>'id'<>p2::text OR (r->>'demand_quantity')::numeric<>12 OR (r->>'converted_quantity')::numeric<>3
    OR (r->>'remaining_quantity')::numeric<>9 OR jsonb_array_length(r->'versions')<>1 OR jsonb_array_length(r->'orders')<>1 THEN
  RAISE EXCEPTION 'Wrong latest requirement: %',r; END IF;
 SELECT x INTO r FROM jsonb_array_elements(d->'rows') x WHERE x->>'item_code'='ORD-C';
 IF jsonb_array_length(r->'versions')<>0 THEN RAISE EXCEPTION 'A purchased component got a version: %',r; END IF;
 RAISE NOTICE 'PASS only the latest requirement per key is listed; older orders count (12 - 3 = 9); reader sees, cannot convert';
 PERFORM pg_temp.pp_order_refusal('reader cannot convert','convert',
  jsonb_set(payload,'{request_id}',to_jsonb(gen_random_uuid()))||jsonb_build_object('demand_plan_id',p2),'42501');

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 PERFORM pg_temp.pp_order_refusal('an older requirement version is refused','convert',jsonb_set(payload,'{request_id}',to_jsonb(gen_random_uuid())),'55000');
 PERFORM pg_temp.pp_order_refusal('more than the remaining quantity is refused','convert',
  jsonb_set(payload,'{request_id}',to_jsonb(gen_random_uuid()))||jsonb_build_object('demand_plan_id',p2,'quantity','10'),'22023');
 PERFORM pg_temp.pp_order_refusal('a version of another item is refused','convert',
  jsonb_set(payload,'{request_id}',to_jsonb(gen_random_uuid()))||jsonb_build_object('demand_plan_id',r->>'id','quantity','1'),'22023');
 PERFORM pg_temp.pp_order_refusal('conversion rejects unknown fields','convert',
  jsonb_set(payload,'{request_id}',to_jsonb(gen_random_uuid()))||jsonb_build_object('demand_plan_id',p2,'priority',1),'22023');
 PERFORM pg_temp.pp_order_refusal('conversion refuses another company','convert',
  jsonb_set(payload,'{expected_tenant}',to_jsonb(gen_random_uuid())),'42501');
 o2:=public.production_order('convert',jsonb_set(payload,'{request_id}',to_jsonb(gen_random_uuid()))||jsonb_build_object('demand_plan_id',p2,'quantity','9'));
 d:=public.production_order('demands',jsonb_build_object('expected_tenant',t,'open_only',true));
 IF EXISTS (SELECT FROM jsonb_array_elements(d->'rows') x WHERE x->>'item_code'='ORD-P') THEN RAISE EXCEPTION 'Fully converted key still open: %',d; END IF;
 RAISE NOTICE 'PASS several orders cover one requirement up to its quantity (3 + 9 = 12), then it leaves the open list';

 o:=public.production_order('cancel',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','row_version',o->'row_version',
  'reason','Plan revu'));
 d:=public.production_order('demands',jsonb_build_object('expected_tenant',t,'open_only',true));
 SELECT x INTO r FROM jsonb_array_elements(d->'rows') x WHERE x->>'item_code'='ORD-P';
 IF (r->>'remaining_quantity')::numeric<>3 THEN RAISE EXCEPTION 'Cancelled order did not give back its quantity: %',r; END IF;
 RAISE NOTICE 'PASS a cancelled order gives its quantity back to the requirement';
 EXECUTE 'RESET ROLE';
END $test$;
ROLLBACK;
