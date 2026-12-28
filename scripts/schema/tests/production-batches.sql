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
 comp_id uuid; n numeric; r jsonb; ba uuid:=gen_random_uuid(); bb uuid:=gen_random_uuid(); pf uuid; fake uuid:=gen_random_uuid(); third uuid:=gen_random_uuid(); bt uuid; k numeric; label text; n0 numeric; k0 numeric; q numeric;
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
 UPDATE public.items SET tracking_mode='batch' WHERE id IN (product,component);
 INSERT INTO public.stock_batches(id,tenant_id,item_id,batch_number,expiry_date) VALUES(ba,t,component,'CA','2027-09-01'),(bb,t,component,'CB','2027-04-01');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(bom,t,'ORD-BOM',site,product,unit,3,admin,admin,'approved','2027-01-01','2030-01-01');
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity) VALUES(t,bom,10,component,unit,7);
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason,batch_id)
 VALUES(t,component,'adjustment',60,50,wh,'2027-03-01',admin,'posted','Stock initial',ba);
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason,batch_id)
 VALUES(t,component,'adjustment',40,50,wh,'2027-03-01',admin,'posted','Stock initial',bb);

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

 -- Lots sur l'ordre (V385).
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_work_centers SET hourly_rate=6000 WHERE id=wc;
 UPDATE public.items SET tracking_mode='serial' WHERE id=product;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN
  PERFORM public.production_order('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'version_id',version->'id',
   'quantity','3','start_date','2027-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
  RAISE EXCEPTION 'A serial-tracked product order was created';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
 BEGIN
  PERFORM public.production_order('convert',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'demand_plan_id',gen_random_uuid(),
   'version_id',version->'id','quantity','3','start_date','2027-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
  RAISE EXCEPTION 'A serial-tracked product was converted';
 EXCEPTION WHEN invalid_parameter_value THEN
  GET STACKED DIAGNOSTICS label=MESSAGE_TEXT;
  IF label NOT LIKE '%numéro de série%' THEN RAISE EXCEPTION 'Convert refused for another reason: %',label; END IF;
 END;
 RAISE NOTICE 'PASS a serial-tracked product cannot be produced (MVP): create and convert refused';
 EXECUTE 'RESET ROLE';
 UPDATE public.items SET tracking_mode='batch' WHERE id=product;
 EXECUTE 'SET LOCAL ROLE authenticated';

 o:=public.production_order('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'version_id',version->'id',
  'quantity','3','start_date','2027-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 o:=public.production_order('release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','row_version',1));
 comp_id:=(o->'components'->0->>'id')::uuid;
 o:=public.production_order('issue',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2027-03-02',
  'lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','3','batch_id',ba))));
 o:=public.production_order('issue',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2027-03-02',
  'lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','2'))));
 EXECUTE 'RESET ROLE';
 SELECT (SELECT quantity FROM public.item_batch_stock WHERE batch_id=ba)*100+(SELECT quantity FROM public.item_batch_stock WHERE batch_id=bb) INTO n;
 IF n<>5738 THEN RAISE EXCEPTION 'Batch stock after issues: % (expected CA 57, CB 38)',n; END IF;
 RAISE NOTICE 'PASS a named batch overrides FEFO, an unnamed issue follows FEFO';
 EXECUTE 'SET LOCAL ROLE authenticated';

 o:=public.production_order('return',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2027-03-02',
  'lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','1'))));
 EXECUTE 'RESET ROLE';
 SELECT (SELECT quantity FROM public.item_batch_stock WHERE batch_id=ba)*100+(SELECT quantity FROM public.item_batch_stock WHERE batch_id=bb) INTO n;
 IF n<>5838 THEN RAISE EXCEPTION 'Unnamed return of 1: % (expected CA 58, CB 38: latest expiry first)',n; END IF;
 EXECUTE 'SET LOCAL ROLE authenticated';
 -- 3 de plus sans lot nommé : 2 dans CA (reste sorti) puis 1 dans CB, réparti sur un seul mouvement.
 o:=public.production_order('return',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2027-03-02',
  'lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','3'))));
 BEGIN
  PERFORM public.production_order('return',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2027-03-02',
   'lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','2','batch_id',bb))));
  RAISE EXCEPTION 'A return beyond the batch net issued was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
 EXECUTE 'RESET ROLE';
 SELECT (SELECT quantity FROM public.item_batch_stock WHERE batch_id=ba)*100+(SELECT quantity FROM public.item_batch_stock WHERE batch_id=bb) INTO n;
 SELECT count(*) INTO k FROM public.stock_batches WHERE tenant_id=t AND item_id=component;
 IF n<>6039 OR k<>2 THEN RAISE EXCEPTION 'Return: stock % batches % (expected CA 60, CB 39, 2 batches)',n,k; END IF;
 RAISE NOTICE 'PASS unnamed returns go back to the issued batches, latest expiry first, and split across them, never into a new batch; beyond a named batch net is refused';
 EXECUTE 'SET LOCAL ROLE authenticated';

 -- V550 : CA périme le 01/09/2027. Nommé après cette date, il sort par défaut et il est refusé sous « tout bloquer ».
 EXECUTE 'RESET ROLE';
 INSERT INTO public.inventory_settings(tenant_id,expired_batch_policy) VALUES(t,'block_all')
 ON CONFLICT(tenant_id) DO UPDATE SET expired_batch_policy='block_all';
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.pp_order_refusal('a named expired batch is refused when Stocks block every issue','issue',jsonb_build_object('expected_tenant',t,
  'request_id',gen_random_uuid(),'id',o->'id','date','2027-09-02','lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','1','batch_id',ba))),'QG053');
 EXECUTE 'RESET ROLE';
 UPDATE public.inventory_settings SET expired_batch_policy='block_deliveries' WHERE tenant_id=t;
 EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN
  PERFORM public.production_order('issue',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2027-09-02',
   'lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','1','batch_id',ba))));
  RAISE EXCEPTION USING ERRCODE='P0099';
 EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
 END;
 RAISE NOTICE 'PASS a named expired batch stays allowed under the default Stocks setting';

 key:=gen_random_uuid();
 o:=public.production_order('receive',jsonb_build_object('expected_tenant',t,'request_id',key,'id',o->'id','date','2027-03-03','quantity','1','batch_number','PF-001'));
 replay:=public.production_order('receive',jsonb_build_object('expected_tenant',t,'request_id',key,'id',o->'id','date','2027-03-03','quantity','1','batch_number','PF-001'));
 o:=public.production_order('receive',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2027-03-03','quantity','1','batch_number','PF-001'));
 EXECUTE 'RESET ROLE';
 SELECT b.id INTO pf FROM public.stock_batches b WHERE b.tenant_id=t AND b.item_id=product AND b.batch_number='PF-001';
 SELECT quantity INTO n FROM public.item_batch_stock WHERE batch_id=pf;
 IF n<>2 OR replay IS DISTINCT FROM (SELECT response FROM public.production_order_requests WHERE request_id=key AND tenant_id=t) THEN
  RAISE EXCEPTION 'Entered batch: % in PF-001 (expected 2, replay without effect)',n; END IF;
 RAISE NOTICE 'PASS an entered batch number is used, reused by the same order, and a replay has no second effect';
 EXECUTE 'SET LOCAL ROLE authenticated';

 o2:=public.production_order('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'version_id',version->'id',
  'quantity','3','start_date','2027-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 o2:=public.production_order('release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id','row_version',1));
 BEGIN
  PERFORM public.production_order('receive',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id','date','2027-03-03','quantity','1','batch_number','PF-001'));
  RAISE EXCEPTION 'Another order reused batch PF-001';
 EXCEPTION WHEN invalid_parameter_value THEN NULL;
 END;
 o2:=public.production_order('receive',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id','date','2027-03-03','quantity','1'));
 EXECUTE 'RESET ROLE';
 SELECT count(*) INTO n FROM public.stock_batches WHERE tenant_id=t AND item_id=product AND batch_number LIKE 'LOT%';
 IF n<>1 THEN RAISE EXCEPTION 'Automatic batch at receipt: %',n; END IF;
 RAISE NOTICE 'PASS another order cannot reuse PF-001; a receipt without number gets an automatic batch';

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 r:=public.production_order('genealogy',jsonb_build_object('expected_tenant',t,'batch_id',pf,'direction','down'));
 IF jsonb_array_length(r->'rows')<>2 OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE x->>'batch_number'='CB' AND (x->>'quantity')::numeric=1) THEN
  RAISE EXCEPTION 'Genealogy down: %',r; END IF;
 r:=public.production_order('genealogy',jsonb_build_object('expected_tenant',t,'batch_id',bb,'direction','up'));
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE x->>'batch_number'='PF-001' AND (x->>'level')::int=1) THEN
  RAISE EXCEPTION 'Genealogy up: %',r; END IF;
 r:=public.production_order('batch_options',jsonb_build_object('expected_tenant',t,'id',o->'id'));
 IF r->>'product_tracking'<>'batch' OR jsonb_array_length(r->'components'->0->'available')<>2
    OR r->'components'->0->'issued'->0->>'batch_number'<>'CB' OR (r->'components'->0->'issued'->0->>'quantity')::numeric<>1 THEN
  RAISE EXCEPTION 'Batch options: %',r; END IF;
 r:=public.production_order('batches',jsonb_build_object('expected_tenant',t,'query','PF-'));
 IF jsonb_array_length(r->'rows')<>1 THEN RAISE EXCEPTION 'Batch search: %',r; END IF;
 RAISE NOTICE 'PASS a reader traces PF-001 down to CB 1 (CA fully returned is not a source), and CB up to PF-001';

 -- Deux niveaux : PF-001 consommé par un autre ordre (mouvements écrits par le propriétaire) qui produit un troisième lot.
 EXECUTE 'RESET ROLE';
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode,tracking_mode) VALUES(third,t,'ORD-T','Top product',unit,'manufactured','batch');
 INSERT INTO public.stock_batches(tenant_id,item_id,batch_number) VALUES(t,third,'TOP-1') RETURNING id INTO bt;
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason,reference_type,reference_id,batch_id)
 VALUES(t,product,'production_issue',-1,10,wh,'2027-03-04',admin,'posted','Synthetic','production_order',fake,pf),
       (t,third,'production_receipt',1,10,wh,'2027-03-04',admin,'posted','Synthetic','production_order',fake,bt);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 r:=public.production_order('genealogy',jsonb_build_object('expected_tenant',t,'batch_id',bt,'direction','down'));
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE x->>'batch_number'='CB' AND (x->>'level')::int=2) THEN
  RAISE EXCEPTION 'Two-level genealogy down: %',r; END IF;
 r:=public.production_order('genealogy',jsonb_build_object('expected_tenant',t,'batch_id',bb,'direction','up'));
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(public.production_order('genealogy',jsonb_build_object('expected_tenant',t,'batch_id',ba,'direction','up'))->'rows') x WHERE (x->>'level')::int>0) THEN
  RAISE EXCEPTION 'A fully returned batch still shows as used'; END IF;
 IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') x WHERE x->>'batch_number'='TOP-1' AND (x->>'level')::int=2) THEN
  RAISE EXCEPTION 'Two-level genealogy up: %',r; END IF;
 RAISE NOTICE 'PASS genealogy runs over two levels both ways';

 -- Contre-passation d'une consommation automatique d'un composant suivi par lot : retour dans les lots sortis, aucun lot nouveau.
 EXECUTE 'RESET ROLE';
 SELECT count(*) INTO k0 FROM public.stock_batches WHERE tenant_id=t AND item_id=component;
 SELECT sum(quantity) INTO n0 FROM public.item_batch_stock WHERE tenant_id=t AND item_id=component AND warehouse_id=wh;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM public.production_settings('item_policy',jsonb_build_object('expected_tenant',t,'item_id',component,'backflush',true,'reason','Vrac'));
 o2:=public.production_order('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'version_id',version->'id',
  'quantity','3','start_date','2027-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 o2:=public.production_order('release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id','row_version',1));
 o2:=public.production_order('confirm',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id',
  'operation_id',o2->'operations'->0->'id','date','2027-03-06','yield_quantity','3','minutes','5'));
 q:=(o2->'components'->0->>'issued_quantity')::numeric;
 IF q IS NULL OR q<=0 THEN RAISE EXCEPTION 'Backflush missing: %',o2; END IF;
 o2:=public.production_order('reverse_confirmation',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id',
  'confirmation_id',o2->'confirmations'->0->'id','date','2027-03-06','reason','Erreur de saisie'));
 IF (o2->'components'->0->>'returned_quantity')::numeric<>q THEN RAISE EXCEPTION 'Backflush not returned: %',o2; END IF;
 EXECUTE 'RESET ROLE';
 SELECT count(*) INTO k FROM public.stock_batches WHERE tenant_id=t AND item_id=component;
 SELECT sum(quantity) INTO n FROM public.item_batch_stock WHERE tenant_id=t AND item_id=component AND warehouse_id=wh;
 IF k<>k0 OR n<>n0 THEN RAISE EXCEPTION 'Backflush reversal: batches % -> %, stock % -> %',k0,k,n0,n; END IF;
 RAISE NOTICE 'PASS a reversed backflush of % goes back into the issued batches, with no new batch',q;
END $test$;
ROLLBACK;
