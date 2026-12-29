-- V557 : heures de confirmation. Heure du site, règles de saisie, réglage, déclaration, lecture interne pour les Arrêts.
BEGIN;
CREATE FUNCTION pg_temp.act(_t uuid,_action text,_data jsonb) RETURNS jsonb LANGUAGE sql AS $fn$
 SELECT public.production_order(_action,jsonb_build_object('expected_tenant',_t)||CASE WHEN _action IN ('read','list') THEN '{}'::jsonb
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
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'Huilerie du Kadiogo','XOF');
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
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'PARIS','Atelier de Paris','Europe/Paris',admin);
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
   jsonb_build_object('name','Mouler','binding_id',binding->'id','binding_version',1,'setup_minutes','15','run_minutes','1'),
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

 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,oil,'adjustment',100,50,wh,'2026-05-01',admin,'posted','Stock initial');
 o:=pg_temp.act(t,'create',jsonb_build_object('version_id',version->'id','quantity','20','start_date','2026-05-04','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 id:=jsonb_build_object('id',o->'id');
 op1:=o->'operations'->0; op2:=o->'operations'->1;
 PERFORM pg_temp.expect('préparation figée, comprise dans le temps prévu',trim_scale((op1->>'setup_minutes')::numeric)||' / '||trim_scale((op1->>'planned_minutes')::numeric),'15 / 35');
 o:=pg_temp.act(t,'release',id||'{"row_version":1}');
 r:=id||jsonb_build_object('operation_id',op1->'id','date','2026-05-07','yield_quantity','8','scrap_quantity','2','minutes','25');

 -- Règles de saisie.
 PERFORM pg_temp.refused('début seul refusé',t,'confirm',r||'{"started_at":"2026-05-06T22:00"}','22023','%les deux, ou aucune');
 PERFORM pg_temp.refused('fin avant début refusée',t,'confirm',r||'{"started_at":"2026-05-07T08:00","ended_at":"2026-05-07T08:00"}','22023','La fin du travail doit suivre%');
 PERFORM pg_temp.refused('date de confirmation avant le travail refusée',t,'confirm',r||'{"started_at":"2026-05-08T08:00","ended_at":"2026-05-08T09:00"}','22023','%précède le début%');
 PERFORM pg_temp.refused('fin future refusée',t,'confirm',r||jsonb_build_object('started_at','2026-05-07T08:00','ended_at',to_char((now() AT TIME ZONE 'Europe/Paris')+interval '1 hour','YYYY-MM-DD"T"HH24:MI')),'22023','%dans le futur%');
 PERFORM pg_temp.refused('format refusé',t,'confirm',r||'{"started_at":"07/05/2026 08:00","ended_at":"2026-05-07T09:00"}','22023','Début du travail : date et heure requises');
 PERFORM pg_temp.refused('heure impossible refusée',t,'confirm',r||'{"started_at":"2026-05-07T08:00","ended_at":"2026-05-07T27:00"}','22023','Fin du travail : date et heure requises');

 -- Poste de nuit : 22:00 à 02:00 à Paris, soit 20:00 à 00:00 UTC en mai.
 o:=pg_temp.act(t,'confirm',r||'{"started_at":"2026-05-06T22:00","ended_at":"2026-05-07T02:00"}');
 PERFORM pg_temp.expect('heure du site convertie',(SELECT to_char(c.started_at AT TIME ZONE 'UTC','DD HH24:MI') FROM public.production_order_confirmations c WHERE c.order_id=(o->>'id')::uuid),'06 20:00');
 PERFORM pg_temp.expect('heure du site rendue',o->'confirmations'->0->>'started_local'||' → '||(o->'confirmations'->0->>'ended_local'),'2026-05-06T22:00 → 2026-05-07T02:00');
 PERFORM pg_temp.expect('les minutes seules valorisent',trim_scale((o->>'activity_value')::numeric)::text,'2500');

 -- Sans heures, puis réglage activé.
 o:=pg_temp.act(t,'confirm',r||'{"yield_quantity":"1","scrap_quantity":"0","minutes":"1"}');
 PERFORM pg_temp.expect('réglage arrêté par défaut',public.production_settings('read',jsonb_build_object('expected_tenant',t))->>'confirmation_times_required','false');
 PERFORM pg_temp.setting(t,'{"confirmation_times_required":true}');
 PERFORM pg_temp.expect('réglage rendu à l''écran',public.production_order('context',jsonb_build_object('expected_tenant',t))->'settings'->>'confirmation_times_required','true');
 PERFORM pg_temp.refused('heures exigées par le réglage',t,'confirm',r||'{"yield_quantity":"1","scrap_quantity":"0"}','22023','Heures de début et de fin requises%');
 PERFORM pg_temp.setting(t,'{"check_confirmed_quantity":false}');

 -- Lecture pour les Arrêts.
 PERFORM pg_temp.expect('fait rendu, heures non coupées',(SELECT string_agg(concat_ws(' ',to_char(f.started_at AT TIME ZONE 'UTC','HH24:MI'),to_char(f.ended_at AT TIME ZONE 'UTC','HH24:MI'),
   trim_scale(f.minutes),trim_scale(f.yield_quantity),trim_scale(f.scrap_quantity),trim_scale(f.order_quantity),trim_scale(f.setup_minutes),trim_scale(f.run_minutes)),' ; ')
  FROM qerp_module_internal.pp_confirmation_facts(t,wc,'2026-05-06 23:00Z','2026-05-07 12:00Z') f),'20:00 00:00 25 8 2 20 15 20');
 PERFORM pg_temp.expect('période qui touche sans chevaucher : rien',(SELECT count(*)::text FROM qerp_module_internal.pp_confirmation_facts(t,wc,'2026-05-07 00:00Z','2026-05-07 12:00Z')),'0');
 PERFORM pg_temp.expect('autre société : rien',(SELECT count(*)::text FROM qerp_module_internal.pp_confirmation_facts(gen_random_uuid(),wc,'2026-05-01','2026-06-01')),'0');
 PERFORM pg_temp.expect('sans heures, jour du site',qerp_module_internal.pp_confirmations_without_times(t,wc,'2026-05-06 22:00Z','2026-05-07 22:00Z')::text,'1');
 PERFORM pg_temp.expect('sans heures, veille',qerp_module_internal.pp_confirmations_without_times(t,wc,'2026-05-05 22:00Z','2026-05-06 22:00Z')::text,'0');

 -- Déclarer la production : heures par opération.
 r:=id||jsonb_build_object('row_version',o->'row_version','date','2026-05-07','yield_quantity','18','scrap_quantity','0','issue_remaining',true,'receive',true);
 PERFORM pg_temp.refused('déclaration sans heures refusée par le réglage',t,'finish',r,'22023','Heures de début et de fin requises%');
 PERFORM pg_temp.refused('champ inconnu dans les heures',t,'finish',r||jsonb_build_object('times',jsonb_build_object(op1->>'id','{"date":"2026-05-01"}'::jsonb)),'22023','Contrat%');
 PERFORM pg_temp.refused('opération d''un autre ordre',t,'finish',r||jsonb_build_object('times',jsonb_build_object(gen_random_uuid()::text,'{}'::jsonb)),'22023','Contrat%');
 PERFORM pg_temp.expect('refus : aucune confirmation gardée',(SELECT count(*)::text FROM public.production_order_confirmations c WHERE c.order_id=(o->>'id')::uuid),'2');
 o:=pg_temp.act(t,'finish',r||jsonb_build_object('times',jsonb_build_object(op1->>'id','{"started_at":"2026-05-07T08:00","ended_at":"2026-05-07T08:30"}'::jsonb,
  op2->>'id','{"started_at":"2026-05-07T09:00","ended_at":"2026-05-07T10:00"}'::jsonb)));
 PERFORM pg_temp.expect('déclaration : heures gardées par opération',(SELECT string_agg(c->>'started_local',' ' ORDER BY c->>'started_local') FROM jsonb_array_elements(o->'confirmations') c WHERE c->>'started_local' LIKE '2026-05-07%'),'2026-05-07T08:00 2026-05-07T09:00');

 -- Une confirmation contre-passée sort de la lecture, avec sa contre-passation.
 SELECT c->'id' INTO run_id FROM jsonb_array_elements(o->'confirmations') c WHERE c->>'started_local'='2026-05-07T09:00';
 o:=pg_temp.act(t,'reverse_confirmation',id||jsonb_build_object('confirmation_id',run_id,'date','2026-05-07','reason','Mauvaise heure'));
 PERFORM pg_temp.expect('contre-passation : fait retiré',(SELECT count(*)::text FROM qerp_module_internal.pp_confirmation_facts(t,wc,'2026-05-06','2026-05-08')),'2');
 PERFORM pg_temp.expect('contre-passation : pas comptée sans heures',qerp_module_internal.pp_confirmations_without_times(t,wc,'2026-05-06 22:00Z','2026-05-07 22:00Z')::text,'1');
 PERFORM pg_temp.expect('fonctions fermées aux utilisateurs',(SELECT count(*)::text FROM pg_catalog.pg_proc p WHERE p.proname IN ('pp_confirmation_facts','pp_confirmations_without_times','pp_site_instant')
  AND has_function_privilege('authenticated',p.oid,'EXECUTE')),'0');
END $test$;
ROLLBACK;
