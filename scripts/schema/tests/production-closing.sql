-- V551 : clôture d'un ordre avec écart, puis clôture mensuelle des Stocks, en CMP et en FIFO.
-- Savon 200 g : base 3, 7 composants à 50 ; 10 min + 2 min par base à 6 000 de l'heure. Ordre de 6 : prévu 2 100, soit 350 pièce.
BEGIN;
CREATE FUNCTION pg_temp.act(_t uuid,_action text,_data jsonb) RETURNS jsonb LANGUAGE sql AS $fn$
 SELECT public.production_order(_action,jsonb_build_object('expected_tenant',_t,'request_id',gen_random_uuid())||_data) $fn$;
-- Ordre lancé, 8 composants sortis, 15 min confirmées, 6 savons entrés, terminé : coût réel 400 + 1 500 = 1 900, écart −200.
CREATE FUNCTION pg_temp.make_order(_t uuid,_version jsonb,_wh uuid,_from date) RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE o jsonb;
BEGIN
 o:=pg_temp.act(_t,'create',jsonb_build_object('version_id',_version,'quantity','6','start_date',_from,'issue_warehouse_id',_wh,'receipt_warehouse_id',_wh));
 o:=pg_temp.act(_t,'release',jsonb_build_object('id',o->'id','row_version',1));
 o:=pg_temp.act(_t,'issue',jsonb_build_object('id',o->'id','date',_from,'lines',jsonb_build_array(jsonb_build_object('component_id',o->'components'->0->'id','quantity','8'))));
 o:=pg_temp.act(_t,'confirm',jsonb_build_object('id',o->'id','operation_id',o->'operations'->0->'id','date',_from,'yield_quantity','6','minutes','15','final',true));
 o:=pg_temp.act(_t,'receive',jsonb_build_object('id',o->'id','date',_from+1,'quantity','6'));
 RETURN pg_temp.act(_t,'complete',jsonb_build_object('id',o->'id','row_version',o->'row_version'));
END $fn$;
CREATE FUNCTION pg_temp.refused(_label text,_t uuid,_action text,_data jsonb,_state text,_text text) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE s text; m text;
BEGIN
 BEGIN PERFORM pg_temp.act(_t,_action,_data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS s=RETURNED_SQLSTATE,m=MESSAGE_TEXT; END;
 IF s IS DISTINCT FROM _state OR m NOT LIKE _text THEN RAISE EXCEPTION '% : attendu % %, obtenu % %',_label,_state,_text,s,m; END IF;
 RAISE NOTICE 'PASS %',_label;
END $fn$;
CREATE FUNCTION pg_temp.expect(_label text,_got numeric,_want numeric) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN IF _got IS DISTINCT FROM _want THEN RAISE EXCEPTION '% : attendu %, obtenu %',_label,_want,_got; END IF; RAISE NOTICE 'PASS %',_label; END $fn$;

DO $test$
DECLARE method text; t uuid; admin uuid; reviewer uuid; review_role uuid; site uuid; wc uuid; wh uuid; wh2 uuid; unit uuid; soap uuid; oil uuid; bom uuid;
 binding jsonb; routing jsonb; version jsonb; o jsonb; o2 jsonb; m text;
BEGIN
FOREACH method IN ARRAY ARRAY['CMP','FIFO'] LOOP
 t:=gen_random_uuid(); admin:=gen_random_uuid(); reviewer:=gen_random_uuid(); review_role:=gen_random_uuid(); site:=gen_random_uuid(); wc:=gen_random_uuid();
 wh:=gen_random_uuid(); wh2:=gen_random_uuid(); soap:=gen_random_uuid(); oil:=gen_random_uuid(); bom:=gen_random_uuid();
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'Savonnerie du Kadiogo '||method,'XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 PERFORM public.apply_accounting_framework_to(t,'SYSCOHADA_REVISE',NULL);
 INSERT INTO auth.users(id) VALUES(admin),(reviewer);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(admin,t,'Awa Ouédraogo'),(reviewer,t,'Issa Traoré');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT admin,x.id,t FROM public.erp_roles x WHERE x.tenant_id=t AND x.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'Approbateur Production');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(review_role,'production.read'),(review_role,'production.approve');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reviewer,review_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active'),(t,'GL','active'),(t,'Treasury','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 UPDATE public.inventory_settings SET valuation_method=method,auto_je_on_movement=true WHERE tenant_id=t;
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'OUA','Usine de Ouagadougou','UTC',admin);
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name,hourly_rate) VALUES(wc,t,'MOULAGE','Ligne de moulage',6000);
 INSERT INTO public.warehouses(id,tenant_id,code,name) VALUES(wh,t,'PF','Produits finis'),(wh2,t,'BOBO','Dépôt de Bobo-Dioulasso');
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(soap,t,'SAVON','Savon 200 g',unit,'manufactured'),(oil,t,'HUILE','Huile de palme',unit,'purchased');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(bom,t,'SAVON-N',site,soap,unit,3,admin,admin,'approved','2026-01-01','2030-01-01');
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity) VALUES(t,bom,10,oil,unit,7);
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,oil,'adjustment',100,50,wh,'2026-06-01',admin,'posted','Stock initial');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 routing:=public.production_routing('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,
  'name','Moulage','operations',jsonb_build_array(jsonb_build_object('name','Mouler','binding_id',binding->'id','binding_version',1,'setup_minutes','10','run_minutes','2'))));
 routing:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',1,'valid_from','2026-02-01','valid_until','2029-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 routing:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',2));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 version:=public.production_version('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'bom_id',bom,'bom_version',1,'routing_id',routing->'id','routing_version',3));
 version:=public.production_version('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',version->'id','row_version',1));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 version:=public.production_version('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',version->'id','row_version',2));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);

 -- 1. Tout est encore en stock : l'écart entier va au stock et la couche passe au coût réel.
 o:=pg_temp.make_order(t,version->'id',wh,'2026-06-10');
 PERFORM pg_temp.refused(method||' : clôture avant la dernière entrée du produit refusée',t,'close',jsonb_build_object('id',o->'id','row_version',o->'row_version','date','2026-06-10'),'22023','%dernier%');
 o:=pg_temp.act(t,'close',jsonb_build_object('id',o->'id','row_version',o->'row_version','date','2026-06-30'));
 PERFORM pg_temp.expect(method||' : écart entier au stock',(o->>'variance_to_stock')::numeric,-200);
 PERFORM pg_temp.expect(method||' : coût moyen au coût réel',(SELECT average_cost FROM public.items WHERE id=soap),316.6667);
 PERFORM pg_temp.expect(method||' : couche au coût réel',(SELECT round(cost_in,4) FROM public.stock_valuation_layers WHERE item_id=soap AND qty_remaining>0),316.6667);
 PERFORM pg_temp.expect(method||' : une revalorisation datée, liée à son écriture',(SELECT count(*) FROM public.stock_revaluations r JOIN public.journal_entries e ON e.id=r.journal_entry_id AND e.entry_date=r.revaluation_date
  WHERE r.tenant_id=t AND r.source_id=(o->>'id')::uuid AND r.amount=-200 AND r.revaluation_date='2026-06-30'),1);
 PERFORM pg_temp.expect(method||' : la clôture des Stocks de juin est rapprochée',(SELECT (l->>'value')::numeric FROM jsonb_array_elements(public.inventory_month_end_snapshot(t,'2026-06-30')->'lines') l WHERE l->>'code'='SAVON'),1900);

 -- 2. Deuxième ordre, 2 transférés à Bobo, 8 vendus : il reste 4 savons de cet ordre, donc 4/6 de l'écart.
 o:=pg_temp.make_order(t,version->'id',wh,'2026-07-02');
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,soap,'adjustment',-8,(SELECT average_cost FROM public.items WHERE id=soap),wh,'2026-07-05',admin,'posted','Vente comptoir');
 PERFORM public.inventory_transfer_pair(t,soap,wh,wh2,2,'2026-07-06','Approvisionnement de Bobo');
 o:=pg_temp.act(t,'close',jsonb_build_object('id',o->'id','row_version',o->'row_version','date','2026-07-31'));
 PERFORM pg_temp.expect(method||' : 4 sur 6 en stock, 133,33 au stock, le reste en charge',(o->>'variance_to_stock')::numeric,-133.33);
 PERFORM pg_temp.expect(method||' : les couches des deux dépôts portent le même coût',(SELECT count(DISTINCT cost_in) FROM public.stock_valuation_layers WHERE item_id=soap AND qty_remaining>0),1);
 PERFORM pg_temp.expect(method||' : la clôture des Stocks de juillet passe',(SELECT (l->>'qty')::numeric FROM jsonb_array_elements(public.inventory_month_end_snapshot(t,'2026-07-31')->'lines') l WHERE l->>'code'='SAVON'),4);
 PERFORM pg_temp.expect(method||' : celle de juin, calculée après, ne change pas',(SELECT (l->>'value')::numeric FROM jsonb_array_elements(public.inventory_month_end_snapshot(t,'2026-06-30')->'lines') l WHERE l->>'code'='SAVON'),1900);

 -- 3. Tout est sorti avant la clôture : aucune part au stock, aucune écriture, aucun refus.
 o:=pg_temp.make_order(t,version->'id',wh,'2026-08-03');
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,soap,'adjustment',-8,(SELECT average_cost FROM public.items WHERE id=soap),wh,'2026-08-05',admin,'posted','Vente comptoir'),
       (t,soap,'adjustment',-2,(SELECT average_cost FROM public.items WHERE id=soap),wh2,'2026-08-06',admin,'posted','Vente à Bobo');
 o:=pg_temp.act(t,'close',jsonb_build_object('id',o->'id','row_version',o->'row_version','date','2026-08-31'));
 PERFORM pg_temp.expect(method||' : stock vide, écart en charge',(o->>'variance_to_stock')::numeric,0);
 PERFORM pg_temp.expect(method||' : stock vide, aucune revalorisation',(SELECT count(*) FROM public.stock_revaluations WHERE source_id=(o->>'id')::uuid),0);
 IF o->>'close_entry_id' IS NOT NULL THEN RAISE EXCEPTION 'Écriture inattendue'; END IF;
 PERFORM public.inventory_month_end_snapshot(t,'2026-08-31');

 -- 4. Mois de stock clôturé : la clôture de l'ordre à cette date est refusée.
 o:=pg_temp.make_order(t,version->'id',wh,'2026-09-02');
 INSERT INTO public.period_locks(tenant_id,period,module,status) VALUES(t,'2026-09','INVENTORY','closed');
 PERFORM pg_temp.refused(method||' : mois de stock clôturé, clôture refusée',t,'close',jsonb_build_object('id',o->'id','row_version',o->'row_version','date','2026-09-30'),'QG003','%2026-09%');
 o:=pg_temp.act(t,'close',jsonb_build_object('id',o->'id','row_version',o->'row_version','date','2026-10-01'));
 PERFORM public.inventory_month_end_snapshot(t,'2026-10-31');
 RAISE NOTICE 'PASS % : quatre ordres clôturés, toutes les clôtures de stock passent',method;

 -- 5. Vraies clôtures de juin : Stocks, puis grand livre.
 FOREACH m IN ARRAY ARRAY['SALES','PURCHASING','AR','AP','TREASURY','ASSETS','PAYROLL','INVENTORY','GL'] LOOP
  PERFORM public.set_period_status('2026-06',m,'closed','Fin de mois');
  PERFORM pg_temp.expect(method||' : juin clôturé, '||m,(SELECT count(*) FROM public.period_locks l WHERE l.tenant_id=t AND l.period='2026-06' AND l.module=m AND l.status='closed'),1);
 END LOOP;
END LOOP;
 -- Un membre ne peut ni écrire le journal, ni appeler la fonction interne.
 IF has_table_privilege('authenticated','public.stock_revaluations','INSERT') OR has_table_privilege('authenticated','public.stock_revaluations','UPDATE')
    OR has_function_privilege('authenticated','public.revalue_receipt_layers(uuid,uuid,text,uuid,numeric,date,text,uuid)','EXECUTE') THEN
  RAISE EXCEPTION 'Revalorisation ouverte aux utilisateurs'; END IF;
 RAISE NOTICE 'PASS revalorisations en lecture seule';
END $test$;
ROLLBACK;
