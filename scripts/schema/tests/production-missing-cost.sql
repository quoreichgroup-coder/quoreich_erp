-- V554 : composant sans coût moyen au lancement : avertir (défaut), bloquer ou ne pas contrôler.
BEGIN;
CREATE FUNCTION pg_temp.act(_t uuid,_action text,_data jsonb) RETURNS jsonb LANGUAGE sql AS $fn$
 SELECT public.production_order(_action,jsonb_build_object('expected_tenant',_t)||CASE WHEN _action IN ('read') THEN '{}'::jsonb
  ELSE jsonb_build_object('request_id',gen_random_uuid()) END||_data) $fn$;
CREATE FUNCTION pg_temp.refused(_label text,_t uuid,_action text,_data jsonb,_state text,_text text) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE s text; m text;
BEGIN
 BEGIN PERFORM pg_temp.act(_t,_action,_data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS s=RETURNED_SQLSTATE,m=MESSAGE_TEXT; END;
 IF s IS DISTINCT FROM _state OR m NOT LIKE _text THEN RAISE EXCEPTION '% : attendu % %, obtenu % %',_label,_state,_text,s,m; END IF;
 RAISE NOTICE 'PASS %',_label;
END $fn$;
CREATE FUNCTION pg_temp.expect(_label text,_got text,_want text) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN IF _got IS DISTINCT FROM _want THEN RAISE EXCEPTION '% : attendu %, obtenu %',_label,_want,_got; END IF; RAISE NOTICE 'PASS %',_label; END $fn$;
CREATE FUNCTION pg_temp.setting(_t uuid,_data jsonb) RETURNS void LANGUAGE sql AS $fn$
 SELECT public.production_settings('save',jsonb_build_object('expected_tenant',_t,'reason','Essai')||_data) $fn$;

DO $test$
DECLARE t uuid:=gen_random_uuid(); admin uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); review_role uuid:=gen_random_uuid(); site uuid:=gen_random_uuid();
 wc uuid:=gen_random_uuid(); wh uuid:=gen_random_uuid(); unit uuid; soap uuid:=gen_random_uuid(); oil uuid:=gen_random_uuid(); bom uuid:=gen_random_uuid();
 binding jsonb; routing jsonb; version jsonb; o jsonb; o2 jsonb; op1 jsonb; op2 jsonb; r jsonb; id jsonb; run_id jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'Savonnerie du Sanmatenga','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 PERFORM public.apply_accounting_framework_to(t,'SYSCOHADA_REVISE',NULL);
 INSERT INTO auth.users(id) VALUES(admin),(reviewer);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(admin,t,'Awa Ouédraogo'),(reviewer,t,'Issa Traoré');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT admin,x.id,t FROM public.erp_roles x WHERE x.tenant_id=t AND x.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'Approbateur Production');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(review_role,'production.read'),(review_role,'production.approve');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reviewer,review_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active'),(t,'GL','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 UPDATE public.inventory_settings SET auto_je_on_movement=true WHERE tenant_id=t;
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'BOBO','Usine de Bobo-Dioulasso','UTC',admin);
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name,hourly_rate) VALUES(wc,t,'LIGNE','Ligne de savon',6000);
 INSERT INTO public.warehouses(id,tenant_id,code,name) VALUES(wh,t,'PF','Produits finis');
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(soap,t,'SAVON','Savon 200 g',unit,'manufactured'),(oil,t,'HUILE','Huile de palme',unit,'purchased');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(bom,t,'SAVON-N',site,soap,unit,1,admin,admin,'approved','2026-01-01','2030-01-01');
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity) VALUES(t,bom,10,oil,unit,1);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 routing:=public.production_routing('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,
  'name','Moulage et coupe','operations',jsonb_build_array(
   jsonb_build_object('name','Mouler','binding_id',binding->'id','binding_version',1,'setup_minutes','0','run_minutes','1'),
   jsonb_build_object('name','Couper','binding_id',binding->'id','binding_version',1,'setup_minutes','0','run_minutes','1'))));
 routing:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',1,'valid_from','2026-02-01','valid_until','2029-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 routing:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',2));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 version:=public.production_version('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'bom_id',bom,'bom_version',1,'routing_id',routing->'id','routing_version',3));
 version:=public.production_version('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',version->'id','row_version',1));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 version:=public.production_version('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',version->'id','row_version',2));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);

 o:=pg_temp.act(t,'create',jsonb_build_object('version_id',version->'id','quantity','10','start_date','2026-05-04','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 id:=jsonb_build_object('id',o->'id');
 PERFORM pg_temp.expect('ordre créé : composant sans coût signalé',o->'missing_costs'->0->>'item_code','HUILE');
 PERFORM pg_temp.setting(t,'{"missing_cost_control":"block"}');
 PERFORM pg_temp.refused('réglage bloquer : lancement refusé, composant nommé',t,'release',id||'{"row_version":1}','22023','Coût moyen absent pour HUILE%');
 PERFORM pg_temp.setting(t,'{"missing_cost_control":"off"}');
 PERFORM pg_temp.expect('réglage arrêté : rien de signalé',(pg_temp.act(t,'read',id)->'missing_costs')::text,'[]');
 PERFORM pg_temp.setting(t,'{"missing_cost_control":"warning"}');
 o:=pg_temp.act(t,'release',id||'{"row_version":1}');
 PERFORM pg_temp.expect('réglage avertir : ordre lancé',o->>'status','released');
 PERFORM pg_temp.expect('avertissement gardé après le lancement',o->'missing_costs'->0->>'kind','planned');
 -- Entrée gratuite : la sortie se fait à 0, le coût réel est sous-évalué.
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,oil,'adjustment',10,0,wh,'2026-05-01',admin,'posted','Don reçu');
 o:=pg_temp.act(t,'issue',id||jsonb_build_object('date','2026-05-04','lines',jsonb_build_array(jsonb_build_object('component_id',o->'components'->0->'id','quantity','5'))));
 PERFORM pg_temp.expect('sortie à un coût de 0 signalée',o->'missing_costs'->0->>'kind','issued');
 -- Avec un prix, l'ordre suivant ne signale rien.
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,oil,'adjustment',95,50,wh,'2026-05-05',admin,'posted','Achat');
 PERFORM pg_temp.setting(t,'{"missing_cost_control":"block"}');
 o:=pg_temp.act(t,'create',jsonb_build_object('version_id',version->'id','quantity','10','start_date','2026-05-06','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 o:=pg_temp.act(t,'release',jsonb_build_object('id',o->'id','row_version',1));
 PERFORM pg_temp.expect('composant valorisé : lancé sans avertissement',(o->>'status')||(o->'missing_costs')::text,'released[]');
 PERFORM pg_temp.expect('changement de réglage journalisé',(public.production_settings('read',jsonb_build_object('expected_tenant',t))->'events'->0->'after'->>'missing_cost_control'),'block');
END $test$;
ROLLBACK;
