-- V556 : rôles standard et pilotage. Un planificateur, un opérateur et un responsable déroulent le cycle sans administrateur.
BEGIN;
CREATE FUNCTION pg_temp.act(_t uuid,_action text,_data jsonb) RETURNS jsonb LANGUAGE sql AS $fn$
 SELECT public.production_order(_action,jsonb_build_object('expected_tenant',_t)||CASE WHEN _action IN ('read','list','context','dashboard','wip_preview') THEN '{}'::jsonb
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

CREATE FUNCTION pg_temp.become(_who uuid) RETURNS void LANGUAGE sql AS $fn$ SELECT set_config('request.jwt.claims',jsonb_build_object('sub',_who)::text,true) $fn$;

DO $test$
DECLARE t uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); admin uuid:=gen_random_uuid(); planner uuid:=gen_random_uuid(); operator uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); shop uuid:=gen_random_uuid(); shop_role uuid:=gen_random_uuid();
 site uuid:=gen_random_uuid(); wc uuid:=gen_random_uuid(); wh uuid:=gen_random_uuid(); unit uuid; soap uuid:=gen_random_uuid(); oil uuid:=gen_random_uuid(); bom uuid:=gen_random_uuid();
 binding jsonb; routing jsonb; version jsonb; o jsonb; o2 jsonb; d jsonb; id jsonb; base jsonb; r record; today date:=(now() AT TIME ZONE 'UTC')::date;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'Huilerie du Kadiogo','XOF'),(other,'Savonnerie du Sahel','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id IN (t,other);
 PERFORM public.apply_accounting_framework_to(t,'SYSCOHADA_REVISE',NULL);
 INSERT INTO auth.users(id) VALUES(admin),(planner),(operator),(manager),(shop);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(admin,t,'Awa Ouédraogo'),(planner,t,'Issa Traoré'),(operator,t,'Moussa Sanou'),(manager,t,'Salimata Kaboré'),(shop,t,'Rasmané Zongo');
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(shop_role,t,'Atelier seul');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(shop_role,'production.execute');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(shop,shop_role,t);
 FOR r IN SELECT * FROM (VALUES(admin,'admin'),(planner,'production_planner'),(operator,'production_operator'),(manager,'production_manager')) v(who,code) LOOP
  INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT r.who,x.id,t FROM public.erp_roles x WHERE x.tenant_id=t AND x.code=r.code;
 END LOOP;
 PERFORM pg_temp.expect('trois rôles standard dans une société créée après V556',(SELECT count(*)::text FROM public.erp_roles x WHERE x.tenant_id=t AND x.code IN ('production_operator','production_planner','production_manager')),'3');
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active'),(t,'GL','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 UPDATE public.inventory_settings SET auto_je_on_movement=true WHERE tenant_id=t;
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'BOBO','Usine de Bobo-Dioulasso','UTC',admin);
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name,hourly_rate) VALUES(wc,t,'LIGNE','Ligne de savon',6000);
 INSERT INTO public.warehouses(id,tenant_id,code,name) VALUES(wh,t,'PF','Produits finis');
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(soap,t,'SAVON','Savon 200 g',unit,'manufactured'),(oil,t,'HUILE','Huile de palme',unit,'purchased');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(bom,t,'SAVON-N',site,soap,unit,1,planner,planner,'approved','2026-01-01','2099-01-01');
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity) VALUES(t,bom,10,oil,unit,1);
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,oil,'adjustment',30,50,wh,today-1,admin,'posted','Stock initial');

 -- Le planificateur prépare, le responsable approuve : aucun administrateur.
 base:=jsonb_build_object('expected_tenant',t);
 PERFORM pg_temp.become(manager);
 binding:=public.production_resources('bind',base||jsonb_build_object('request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 PERFORM pg_temp.become(planner);
 routing:=public.production_routing('create',base||jsonb_build_object('request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,'name','Moulage',
  'operations',jsonb_build_array(jsonb_build_object('name','Mouler','binding_id',binding->'id','binding_version',1,'setup_minutes','0','run_minutes','1'))));
 routing:=public.production_routing('submit',base||jsonb_build_object('request_id',gen_random_uuid(),'id',routing->'id','row_version',1,'valid_from','2026-02-01','valid_until','2098-01-01'));
 d:=pg_temp.act(t,'dashboard','{}');
 PERFORM pg_temp.expect('tableau de bord : une gamme à valider',d->'reviews'->>'routings','1');
 PERFORM pg_temp.become(manager);
 routing:=public.production_routing('approve',base||jsonb_build_object('request_id',gen_random_uuid(),'id',routing->'id','row_version',2));
 PERFORM pg_temp.become(planner);
 version:=public.production_version('create',base||jsonb_build_object('request_id',gen_random_uuid(),'bom_id',bom,'bom_version',1,'routing_id',routing->'id','routing_version',3));
 version:=public.production_version('submit',base||jsonb_build_object('request_id',gen_random_uuid(),'id',version->'id','row_version',1));
 PERFORM pg_temp.become(manager);
 version:=public.production_version('approve',base||jsonb_build_object('request_id',gen_random_uuid(),'id',version->'id','row_version',2));

 -- Le cycle, chacun avec son seul droit.
 PERFORM pg_temp.become(operator);
 id:=jsonb_build_object('version_id',version->'id','quantity','20','start_date',today-1,'due_date',today,'issue_warehouse_id',wh,'receipt_warehouse_id',wh);
 PERFORM pg_temp.refused('opérateur : ne crée pas d''ordre',t,'create',id,'42501','Droit production.order requis');
 PERFORM pg_temp.expect('opérateur : pas d''export',pg_temp.act(t,'context','{}')->>'can_export','false');
 PERFORM pg_temp.become(planner);
 PERFORM pg_temp.expect('planificateur : export',pg_temp.act(t,'context','{}')->>'can_export','true');
 o:=pg_temp.act(t,'create',id);
 o2:=pg_temp.act(t,'create',id||jsonb_build_object('quantity','25','start_date',today-9,'due_date',today-3));
 PERFORM pg_temp.act(t,'create',id||jsonb_build_object('quantity','500','due_date',NULL));
 id:=jsonb_build_object('id',o->'id');
 o:=pg_temp.act(t,'release',id||jsonb_build_object('row_version',o->'row_version'));
 PERFORM pg_temp.refused('planificateur : ne déclare pas la production',t,'finish',id||jsonb_build_object('row_version',o->'row_version','date',today,'yield_quantity','20'),'42501','Droit production.execute requis');

 d:=pg_temp.act(t,'dashboard','{}');
 PERFORM pg_temp.expect('compteurs : créés, lancés, à clôturer',(d->'orders'->>'created')||'/'||(d->'orders'->>'released')||'/'||(d->'orders'->>'completed'),'2/1/0');
 PERFORM pg_temp.expect('retards : même nombre que la liste',d->'orders'->>'late',pg_temp.act(t,'list','{"late":true}')->>'total');
 PERFORM pg_temp.expect('un seul retard',d->'orders'->>'late','1');
 PERFORM pg_temp.expect('manquants : même nombre que la liste',d->'orders'->>'missing',pg_temp.act(t,'list','{"missing":true}')->>'total');

 -- Un rôle propre à la société, limité à l'atelier : les ordres, sans montants ni fiches à valider.
 PERFORM pg_temp.become(shop);
 d:=pg_temp.act(t,'dashboard','{}');
 PERFORM pg_temp.expect('atelier seul : ni en-cours, ni validations',jsonb_typeof(d->'wip')||'/'||jsonb_typeof(d->'reviews')||'/'||(d->'orders'->>'released'),'null/null/1');
 PERFORM pg_temp.become(operator);
 o:=pg_temp.act(t,'finish',id||jsonb_build_object('row_version',o->'row_version','date',today,'yield_quantity','20','issue_remaining',true));
 d:=pg_temp.act(t,'dashboard','{}');
 PERFORM pg_temp.expect('en-cours : composants et temps, avant l''entrée',trim_scale((d->'wip'->>'value')::numeric)::text,'3000');
 o:=pg_temp.act(t,'receive',id||jsonb_build_object('date',today,'quantity','20'));
 PERFORM pg_temp.refused('opérateur : ne clôture pas',t,'complete',id||jsonb_build_object('row_version',o->'row_version'),'42501','Droit production.close requis');
 PERFORM pg_temp.become(manager);
 o:=pg_temp.act(t,'complete',id||jsonb_build_object('row_version',o->'row_version'));
 PERFORM pg_temp.expect('un ordre à clôturer',pg_temp.act(t,'dashboard','{}')->'orders'->>'completed','1');
 o:=pg_temp.act(t,'close',id||jsonb_build_object('row_version',o->'row_version','date',today));
 PERFORM pg_temp.expect('responsable : ordre clôturé',o->>'status','closed');
 d:=pg_temp.act(t,'dashboard','{}');
 PERFORM pg_temp.expect('six mois, le dernier en cours',jsonb_array_length(d->'months')||'/'||(d->'months'->5->>'partial'),'6/true');
 PERFORM pg_temp.expect('ordre fini à temps',(d->'months'->5->>'on_time')||'/'||(d->'months'->5->>'late'),'1/0');
 BEGIN
  PERFORM public.production_settings('save',base||'{"auto_receipt":true,"reason":"Essai"}');
  RAISE EXCEPTION 'le responsable a changé les paramètres';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS responsable : paramètres réservés à l''administrateur'; END;

 -- Réponses rejouables : gardées 90 jours, puis effacées par l'écriture suivante de la même société.
 PERFORM pg_temp.become(admin);
 UPDATE public.production_order_requests x SET created_at=now()-interval '80 days' WHERE x.tenant_id=t AND x.actor_id=planner;
 UPDATE public.production_order_requests x SET created_at=now()-interval '100 days' WHERE x.tenant_id=t AND x.actor_id=operator;
 INSERT INTO public.production_order_requests(tenant_id,actor_id,request_id,payload,response) VALUES(other,admin,gen_random_uuid(),'{}','{}');
 UPDATE public.production_order_requests x SET created_at=now()-interval '100 days' WHERE x.tenant_id=other;
 o2:=pg_temp.act(t,'cancel',jsonb_build_object('id',o2->'id','row_version',o2->'row_version','reason','Besoin annulé'));
 PERFORM pg_temp.expect('réponses de 100 jours effacées',(SELECT count(*)::text FROM public.production_order_requests x WHERE x.tenant_id=t AND x.actor_id=operator),'0');
 PERFORM pg_temp.expect('réponses de 80 jours gardées',(SELECT (count(*)>0)::text FROM public.production_order_requests x WHERE x.tenant_id=t AND x.actor_id=planner),'true');
 PERFORM pg_temp.expect('autre société intacte',(SELECT count(*)::text FROM public.production_order_requests x WHERE x.tenant_id=other),'1');
 PERFORM pg_temp.setting(t,'{"request_retention_days":45}');
 PERFORM pg_temp.expect('durée réglable',public.production_settings('read',base)->>'request_retention_days','45');
 BEGIN
  PERFORM pg_temp.setting(t,'{"request_retention_days":5}');
  RAISE EXCEPTION 'durée trop courte acceptée';
 EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'PASS durée trop courte refusée'; END;

 -- Signal : écrit à la validation, une seule ligne par société.
 SET CONSTRAINTS ALL IMMEDIATE;
 PERFORM pg_temp.expect('un signal pour la société',(SELECT count(*)::text FROM public.production_signals s WHERE s.tenant_id=t),'1');
 PERFORM pg_temp.expect('comptes d''en-cours dans le groupe Production',(SELECT string_agg(DISTINCT p.module,',') FROM public.posting_roles p WHERE p.code LIKE 'PRODUCTION_WIP%'),'PRD');
END $test$;
ROLLBACK;
