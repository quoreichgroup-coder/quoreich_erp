-- V558 : les ordres de fabrication lancés entrent dans le réapprovisionnement. Besoins, entrées attendues, retard, réglage, droits, sociétés.
BEGIN;
CREATE FUNCTION pg_temp.act(_t uuid,_action text,_data jsonb) RETURNS jsonb LANGUAGE sql AS $fn$
 SELECT public.production_order(_action,jsonb_build_object('expected_tenant',_t,'request_id',gen_random_uuid())||_data) $fn$;
CREATE FUNCTION pg_temp.expect(_label text,_actual text,_expected text) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN IF _actual IS DISTINCT FROM _expected THEN RAISE EXCEPTION '% : attendu %, obtenu %',_label,_expected,_actual; END IF; RAISE NOTICE 'PASS %',_label; END $fn$;
-- « attendu en fabrication / attendu / en retard / réservé / prévisionnel » d'un article, par article puis par dépôt : les deux doivent concorder.
CREATE FUNCTION pg_temp.proj(_item uuid) RETURNS text LANGUAGE plpgsql AS $fn$
DECLARE a text; b text;
BEGIN
 SELECT concat_ws('/',trim_scale(v.on_order_production),trim_scale(v.on_order),trim_scale(v.overdue_on_order),trim_scale(v.reserved),trim_scale(v.projected)) INTO a
  FROM public.stock_projection_view v WHERE v.item_id=_item;
 SELECT concat_ws('/',trim_scale(sum(v.on_order_production)),trim_scale(sum(v.on_order)),trim_scale(sum(v.overdue_on_order)),trim_scale(sum(v.reserved)),trim_scale(sum(v.projected))) INTO b
  FROM public.stock_projection_by_warehouse_view v WHERE v.item_id=_item;
 IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'Article % et dépôts % ne concordent pas',a,b; END IF;
 RETURN a;
END $fn$;
CREATE FUNCTION pg_temp.as_user(_user uuid) RETURNS void LANGUAGE sql AS $fn$ SELECT set_config('request.jwt.claims',jsonb_build_object('sub',_user)::text,true) $fn$;
DO $test$
DECLARE t uuid:=gen_random_uuid(); admin uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid();
 review_role uuid:=gen_random_uuid(); read_role uuid:=gen_random_uuid(); site uuid:=gen_random_uuid(); wc uuid:=gen_random_uuid();
 wh uuid:=gen_random_uuid(); unit uuid; product uuid:=gen_random_uuid(); component uuid:=gen_random_uuid(); bom uuid:=gen_random_uuid();
 binding jsonb; routing jsonb; version jsonb; o jsonb; o2 jsonb; replay jsonb; payload jsonb; key uuid:=gen_random_uuid();
 buyer uuid:=gen_random_uuid(); buy_role uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); other_admin uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP orders synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 PERFORM public.apply_accounting_framework_to(t,'SYSCOHADA_REVISE',NULL);
 INSERT INTO auth.users(id) VALUES(admin),(reviewer),(reader),(buyer),(other_admin);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(admin,t,'Order admin'),(reviewer,t,'Order reviewer'),(reader,t,'Order reader'),(buyer,t,'Buyer');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT admin,x.id,t FROM public.erp_roles x WHERE x.tenant_id=t AND x.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'Order approver'),(read_role,t,'Order reader'),(buy_role,t,'Buyer');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(review_role,'production.read'),(review_role,'production.approve'),
  (read_role,'production.read'),(buy_role,'procurement.replenish');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reviewer,review_role,t),(reader,read_role,t),(buyer,buy_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active'),(t,'Procurement','active')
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

 EXECUTE 'RESET ROLE';
 UPDATE public.eam_work_centers SET hourly_rate=6000 WHERE id=wc;
 INSERT INTO public.procurement_settings(tenant_id) SELECT t WHERE NOT EXISTS (SELECT 1 FROM public.procurement_settings x WHERE x.tenant_id=t);
 PERFORM pg_temp.expect('réglage activé par défaut',(SELECT x.replenishment_include_production::text FROM public.procurement_settings x WHERE x.tenant_id=t),'true');
 PERFORM pg_temp.expect('activé aussi sans ligne de réglages',(public.procurement_setting(gen_random_uuid())).replenishment_include_production::text,'true');
 INSERT INTO public.item_replenishment_rules(tenant_id,item_id,warehouse_id,method,reorder_point,order_qty) VALUES(t,component,wh,'reorder_point',50,40);
 PERFORM pg_temp.as_user(admin); EXECUTE 'SET LOCAL ROLE authenticated';

 -- Créé : rien. Lancé : 70 composants réservés, 30 produits attendus, en retard car la fin est passée.
 o:=pg_temp.act(t,'create',jsonb_build_object('version_id',version->'id','quantity','30','start_date','2026-03-02','due_date','2026-03-10','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 PERFORM pg_temp.expect('ordre créé : composant libre',pg_temp.proj(component),'0/0/0/0/100');
 PERFORM pg_temp.expect('ordre créé : rien d''attendu',pg_temp.proj(product),'0/0/0/0/0');
 PERFORM pg_temp.expect('aucune proposition avant le lancement',public.generate_replenishment_proposals()::text,'0');
 o:=pg_temp.act(t,'release',jsonb_build_object('id',o->'id','row_version',1));
 PERFORM pg_temp.expect('lancé : composants réservés',pg_temp.proj(component),'0/0/0/70/30');
 PERFORM pg_temp.expect('lancé : produit attendu, en retard',pg_temp.proj(product),'30/30/30/0/30');
 PERFORM pg_temp.expect('une proposition d''achat pour le composant',public.generate_replenishment_proposals()::text,'1');
 PERFORM pg_temp.expect('règle : même prévisionnel',(SELECT trim_scale(v.projected)||'/'||trim_scale(v.on_order_production) FROM public.replenishment_rule_scope_view v WHERE v.item_id=component),'30/0');

 -- Sans date de fin : attendu, jamais en retard.
 o2:=pg_temp.act(t,'create',jsonb_build_object('version_id',version->'id','quantity','3','start_date','2026-03-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 o2:=pg_temp.act(t,'release',jsonb_build_object('id',o2->'id','row_version',1));
 PERFORM pg_temp.expect('sans date de fin : pas en retard',pg_temp.proj(product),'33/33/30/0/33');
 o2:=pg_temp.act(t,'cancel',jsonb_build_object('id',o2->'id','row_version',o2->'row_version','reason','Plan revu'));
 PERFORM pg_temp.expect('annulé : plus attendu',pg_temp.proj(product),'30/30/30/0/30');

 -- Sortie, retour et entrée partielle : le reste seulement.
 o:=pg_temp.act(t,'issue',jsonb_build_object('id',o->'id','date','2026-03-02','lines',jsonb_build_array(jsonb_build_object('component_id',o->'components'->0->>'id','quantity','70'))));
 PERFORM pg_temp.expect('tout sorti : plus de besoin',pg_temp.proj(component),'0/0/0/0/30');
 o:=pg_temp.act(t,'return',jsonb_build_object('id',o->'id','date','2026-03-02','lines',jsonb_build_array(jsonb_build_object('component_id',o->'components'->0->>'id','quantity','10'))));
 PERFORM pg_temp.expect('retour : besoin rouvert, prévisionnel inchangé',pg_temp.proj(component),'0/0/0/10/30');
 o:=pg_temp.act(t,'confirm',jsonb_build_object('id',o->'id','operation_id',o->'operations'->0->'id','date','2026-03-02','yield_quantity','28','scrap_quantity','2','minutes','10'));
 PERFORM pg_temp.expect('rebut confirmé : déduit de l''attendu',pg_temp.proj(product),'28/28/28/0/28');
 o:=pg_temp.act(t,'receive',jsonb_build_object('id',o->'id','date','2026-03-02','quantity','12'));
 PERFORM pg_temp.expect('entrée partielle : le reste est attendu, sans double compte',pg_temp.proj(product),'16/16/16/0/28');

 -- Droits : acheteur oui, lecteur de Production seul non, autre société non.
 PERFORM pg_temp.as_user(buyer);
 PERFORM pg_temp.expect('l''acheteur voit la fabrication attendue',pg_temp.proj(product),'16/16/16/0/28');
 PERFORM pg_temp.expect('mais ne lit aucun ordre',(SELECT has_table_privilege('authenticated','public.production_orders','SELECT')::text),'false');
 PERFORM pg_temp.as_user(reader);
 PERFORM pg_temp.expect('sans droit Stocks ni Achats : rien',(SELECT count(*)::text FROM public.stock_expected_production()),'0');
 EXECUTE 'RESET ROLE';
 INSERT INTO public.tenants(id,name,currency) VALUES(other,'Autre société','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=other;
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(other_admin,other,'Autre');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT other_admin,x.id,other FROM public.erp_roles x WHERE x.tenant_id=other AND x.code='admin';
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(other,'Production','active'),(other,'Inventory','active') ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 PERFORM pg_temp.as_user(other_admin); EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.expect('autre société : rien',(SELECT count(*)::text FROM public.stock_expected_production())||(SELECT count(*)::text FROM public.stock_planning_reservations()),'00');

 -- Réglage arrêté, puis module arrêté : la projection revient à celle d'avant V558.
 EXECUTE 'RESET ROLE';
 UPDATE public.procurement_settings SET replenishment_include_production=false WHERE tenant_id=t;
 PERFORM pg_temp.as_user(admin); EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.expect('réglage arrêté',pg_temp.proj(component)||' '||pg_temp.proj(product),'0/0/0/0/40 0/0/0/0/12');
 EXECUTE 'RESET ROLE';
 UPDATE public.procurement_settings SET replenishment_include_production=true WHERE tenant_id=t;
 UPDATE public.tenant_modules SET status='inactive' WHERE tenant_id=t AND module_name='Production';
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.expect('module Production arrêté',pg_temp.proj(component)||' '||pg_temp.proj(product),'0/0/0/0/40 0/0/0/0/12');
 EXECUTE 'RESET ROLE';
 UPDATE public.tenant_modules SET status='active' WHERE tenant_id=t AND module_name='Production';
 EXECUTE 'SET LOCAL ROLE authenticated';

 -- Fin technique : plus rien d'attendu ni de réservé, même incomplet.
 o:=pg_temp.act(t,'complete',jsonb_build_object('id',o->'id','row_version',o->'row_version'));
 PERFORM pg_temp.expect('fin technique',pg_temp.proj(component)||' '||pg_temp.proj(product),'0/0/0/0/40 0/0/0/0/12');
 PERFORM pg_temp.expect('fermé au public',has_function_privilege('anon','public.stock_expected_production()','EXECUTE')::text,'false');
END $test$;
ROLLBACK;
