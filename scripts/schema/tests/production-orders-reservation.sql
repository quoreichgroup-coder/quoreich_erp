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
 n numeric; r jsonb;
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
 VALUES(bom,t,'ORD-BOM',site,product,unit,3,admin,admin,'approved','2026-01-01','2030-01-01');
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity) VALUES(t,bom,10,component,unit,7);
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,component,'adjustment',100,50,wh,'2026-03-01',admin,'posted','Stock initial');

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 routing:=public.production_routing('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,
  'name','Order assembly','operations',jsonb_build_array(jsonb_build_object('name','Assembly','binding_id',binding->'id','binding_version',1,'setup_minutes','10','run_minutes','2'))));
 routing:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',1,'valid_from','2026-02-01','valid_until','2029-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 routing:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',2));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 version:=public.production_version('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'bom_id',bom,'bom_version',1,
  'routing_id',routing->'id','routing_version',3));
 version:=public.production_version('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',version->'id','row_version',1));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 version:=public.production_version('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',version->'id','row_version',2));
 IF version->>'state'<>'approved' THEN RAISE EXCEPTION 'Version not approved: %',version; END IF;

 -- VS-07 (V384) : stock 100 ; un ordre de 30 réserve 70 composants, un ordre de 15 en demande 35 de plus.
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_work_centers SET hourly_rate=6000 WHERE id=wc;
 INSERT INTO public.inventory_settings(tenant_id,availability_check) VALUES(t,'block')
 ON CONFLICT(tenant_id) DO UPDATE SET availability_check='block';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 o:=public.production_order('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'version_id',version->'id','quantity','30',
  'start_date','2026-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 o:=public.production_order('release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','row_version',1));
 IF o->>'status'<>'released' THEN RAISE EXCEPTION 'First order not released: %',o; END IF;
 o2:=public.production_order('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'version_id',version->'id','quantity','15',
  'start_date','2026-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 PERFORM pg_temp.pp_order_refusal('block: releasing beyond free stock net of reservations is refused','release',
  jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id','row_version',1),'QG057');
 IF public.production_order('read',jsonb_build_object('expected_tenant',t,'id',o2->'id'))->>'status'<>'created' THEN
  RAISE EXCEPTION 'A refused release left the order changed'; END IF;
 RAISE NOTICE 'PASS a released order reserves its components: 70 + 35 > 100 refused in block mode';

 EXECUTE 'RESET ROLE';
 UPDATE public.inventory_settings SET availability_check='warn' WHERE tenant_id=t;
 EXECUTE 'SET LOCAL ROLE authenticated';
 o2:=public.production_order('release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id','row_version',1));
 EXECUTE 'RESET ROLE';
 SELECT count(*) INTO n FROM public.stock_availability_warnings w
  WHERE w.tenant_id=t AND w.source_kind='production_order' AND w.source_id=(o2->>'id')::uuid AND w.shortfall=5;
 IF o2->>'status'<>'released' OR n<>1 THEN RAISE EXCEPTION 'Warn mode: status %, % warning(s)',o2->>'status',n; END IF;
 RAISE NOTICE 'PASS warn mode releases and records a shortfall of 5 against the order';

 -- La réservation tombe à la fin technique ; le stock redevient libre pour les autres.
 EXECUTE 'SET LOCAL ROLE authenticated';
 o2:=public.production_order('cancel',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id',
  'row_version',(o2->>'row_version')::integer,'reason','Plan revu'));
 EXECUTE 'RESET ROLE';
 SELECT count(*) INTO n FROM qerp_module_internal.availability_shortfalls(t,ARRAY[component]);
 IF n<>0 THEN RAISE EXCEPTION 'Cancelled order still reserves stock'; END IF;
 RAISE NOTICE 'PASS a cancelled order releases its reservation';

 -- Une sortie réduit la réservation ; Stocks la voit (réservation manuelle) ; la fin technique la libère.
 EXECUTE 'RESET ROLE';
 UPDATE public.inventory_settings SET availability_check='block' WHERE tenant_id=t;
 EXECUTE 'SET LOCAL ROLE authenticated';
 o:=public.production_order('issue',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2026-03-02',
  'lines',jsonb_build_array(jsonb_build_object('component_id',o->'components'->0->>'id','quantity','10'))));
 -- Stock 90, réservé par l'ordre 70 − 10 = 60 : 31 de plus est refusé, 30 passe.
 BEGIN
  PERFORM public.stock_reservation('create',jsonb_build_object('item_id',component,'warehouse_id',wh,'quantity','31',
   'needed_date','2026-03-03','reason','Besoin atelier'));
  RAISE EXCEPTION 'A manual reservation beyond free stock net of the production order was accepted';
 EXCEPTION WHEN SQLSTATE 'QG057' THEN NULL;
 END;
 r:=public.stock_reservation('create',jsonb_build_object('item_id',component,'warehouse_id',wh,'quantity','30',
  'needed_date','2026-03-03','reason','Besoin atelier'));
 RAISE NOTICE 'PASS an issue reduces the reservation and Stock counts it: 60 + 31 > 90 refused, 60 + 30 accepted';
 PERFORM public.stock_reservation('cancel',jsonb_build_object('id',r->>'id','reason','Essai'));
 o:=public.production_order('complete',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id',
  'row_version',(o->>'row_version')::integer));
 r:=public.stock_reservation('create',jsonb_build_object('item_id',component,'warehouse_id',wh,'quantity','90',
  'needed_date','2026-03-03','reason','Besoin atelier'));
 RAISE NOTICE 'PASS a completed order frees its reservation: 90 reservable again';

 EXECUTE 'RESET ROLE';
 BEGIN
  INSERT INTO public.production_settings(tenant_id,release_requires_availability) VALUES(t,true)
  ON CONFLICT(tenant_id) DO UPDATE SET release_requires_availability=true;
  RAISE EXCEPTION 'The removed Production availability option was accepted';
 EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS the Production availability option is gone: Stock governs the release';
 END;
END $test$;
ROLLBACK;
