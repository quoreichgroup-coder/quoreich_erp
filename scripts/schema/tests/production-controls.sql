-- V552 : contrôles des faits d'atelier, en-cours annulable, étape Production de la clôture du grand livre.
BEGIN;
CREATE FUNCTION pg_temp.act(_t uuid,_action text,_data jsonb) RETURNS jsonb LANGUAGE sql AS $fn$
 SELECT public.production_order(_action,jsonb_build_object('expected_tenant',_t)||CASE WHEN _action IN ('wip_preview','wip_runs','get') THEN '{}'::jsonb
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
CREATE FUNCTION pg_temp.protected(_label text,_entry uuid) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE s text;
BEGIN
 BEGIN PERFORM public.reverse_journal_entry(_entry,CURRENT_DATE,'Essai'); EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS s=RETURNED_SQLSTATE; END;
 IF s IS DISTINCT FROM 'QG040' THEN RAISE EXCEPTION '% : attendu QG040, obtenu %',_label,s; END IF; RAISE NOTICE 'PASS %',_label;
END $fn$;
CREATE FUNCTION pg_temp.setting(_t uuid,_data jsonb) RETURNS void LANGUAGE sql AS $fn$
 SELECT public.production_settings('save',jsonb_build_object('expected_tenant',_t,'reason','Essai')||_data) $fn$;

DO $test$
DECLARE t uuid:=gen_random_uuid(); admin uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); review_role uuid:=gen_random_uuid(); site uuid:=gen_random_uuid();
 wc uuid:=gen_random_uuid(); wh uuid:=gen_random_uuid(); unit uuid; soap uuid:=gen_random_uuid(); oil uuid:=gen_random_uuid(); bom uuid:=gen_random_uuid();
 binding jsonb; routing jsonb; version jsonb; o jsonb; o2 jsonb; op1 jsonb; op2 jsonb; r jsonb; id jsonb; run_id jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'Savonnerie du Houet','XOF');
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
 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,oil,'adjustment',100,50,wh,'2026-05-01',admin,'posted','Stock initial');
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
 o:=pg_temp.act(t,'release',id||'{"row_version":1}');
 op1:=id||jsonb_build_object('operation_id',o->'operations'->0->'id'); op2:=id||jsonb_build_object('operation_id',o->'operations'->1->'id');

 -- D15 : date future, refusée par défaut, réglable.
 PERFORM pg_temp.refused('date future refusée',t,'confirm',op1||jsonb_build_object('date',CURRENT_DATE+1,'minutes','5'),'22023','%dans le futur%');
 PERFORM pg_temp.setting(t,'{"allow_future_dates":true}');
 o2:=pg_temp.act(t,'create',jsonb_build_object('version_id',version->'id','quantity','1','start_date','2026-05-04','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 o2:=pg_temp.act(t,'release',jsonb_build_object('id',o2->'id','row_version',1));
 PERFORM pg_temp.act(t,'confirm',jsonb_build_object('id',o2->'id','operation_id',o2->'operations'->0->'id','date',CURRENT_DATE+1,'minutes','5'));
 RAISE NOTICE 'PASS date future acceptée si le réglage le permet';
 PERFORM pg_temp.setting(t,'{"allow_future_dates":false}');

 -- D13 : enchaînement et quantité de l'ordre.
 PERFORM pg_temp.refused('couper avant de mouler refusé',t,'confirm',op2||'{"date":"2026-05-05","yield_quantity":"1"}','22023','%opération précédente (reste 0)%');
 o:=pg_temp.act(t,'confirm',op1||'{"date":"2026-05-05","yield_quantity":"12","minutes":"10"}');
 PERFORM pg_temp.refused('plus que l''ordre refusé',t,'confirm',op2||'{"date":"2026-05-06","yield_quantity":"11"}','22023','%reste de l''ordre (10)%');
 PERFORM pg_temp.refused('bon et rebut au-delà des pièces moulées refusé',t,'confirm',op2||'{"date":"2026-05-06","yield_quantity":"10","scrap_quantity":"3"}','22023','%(reste 12)%');
 o:=pg_temp.act(t,'confirm',op2||'{"date":"2026-05-06","yield_quantity":"9","scrap_quantity":"2","minutes":"10"}');
 PERFORM pg_temp.refused('contre-passer le moulage avant la coupe refusé',t,'reverse_confirmation',id||jsonb_build_object('confirmation_id',
  (SELECT c.id FROM public.production_order_confirmations c WHERE c.tenant_id=t AND c.yield_quantity=12),'date','2026-05-06','reason','Erreur'),'55000','%opération suivante%');
 PERFORM pg_temp.setting(t,'{"check_confirmed_quantity":false}');
 o:=pg_temp.act(t,'confirm',op2||'{"date":"2026-05-06","yield_quantity":"5"}');
 o:=pg_temp.act(t,'reverse_confirmation',id||jsonb_build_object('confirmation_id',
  (SELECT c.id FROM public.production_order_confirmations c WHERE c.tenant_id=t AND c.yield_quantity=5),'date','2026-05-06','reason','Erreur'));
 PERFORM pg_temp.setting(t,'{"check_confirmed_quantity":true}');
 RAISE NOTICE 'PASS contrôle des quantités désactivable';

 -- D6 : en-cours au dernier jour du mois, annulation, reprise.
 PERFORM pg_temp.refused('en-cours hors fin de mois refusé',t,'wip_post','{"date":"2026-05-30"}','22023','%dernier jour d''un mois%');
 PERFORM pg_temp.refused('en-cours d''un mois non terminé refusé',t,'wip_post',jsonb_build_object('date',(date_trunc('month',CURRENT_DATE)+interval '2 month -1 day')::date),'22023','%Mois non terminé%');
 PERFORM pg_temp.expect('clôture GL : en-cours à comptabiliser',(SELECT string_agg(kind||':'||control,',') FROM public.production_close_issues('2026-05')),'WIP_TO_POST:warning');
 r:=pg_temp.act(t,'wip_post','{"date":"2026-05-31"}'); run_id:=r->'id';
 PERFORM pg_temp.expect('en-cours de mai : 20 minutes à 6 000',r->>'total','2000.00');
 PERFORM pg_temp.expect('clôture GL : en-cours à jour',(SELECT status||':'||issues FROM public.gl_close_checklist('2026-05') WHERE code='PRODUCTION'),'pass:0');
 o:=pg_temp.act(t,'issue',id||jsonb_build_object('date','2026-05-20','lines',jsonb_build_array(jsonb_build_object('component_id',o->'components'->0->'id','quantity','10'))));
 PERFORM pg_temp.expect('fait ajouté après coup : en-cours à refaire',pg_temp.act(t,'wip_runs','{}')->'rows'->0->>'stale','true');
 PERFORM pg_temp.expect('clôture GL : en-cours à refaire',(SELECT status||':'||blocking FROM public.gl_close_checklist('2026-05') WHERE code='PRODUCTION'),'warning:false');
 PERFORM pg_temp.refused('annulation sans motif refusée',t,'wip_cancel',jsonb_build_object('id',run_id,'reason',' '),'22023','Motif requis');
 PERFORM pg_temp.act(t,'wip_cancel',jsonb_build_object('id',run_id,'reason','Sortie de composants oubliée'));
 PERFORM pg_temp.refused('double annulation refusée',t,'wip_cancel',jsonb_build_object('id',run_id,'reason','Encore'),'55000','%déjà annulé%');
 PERFORM pg_temp.expect('compte 341 soldé dans les deux mois',(SELECT string_agg(m||'='||s,',' ORDER BY m) FROM (SELECT to_char(e.entry_date,'YYYY-MM') m,sum(l.debit-l.credit) s
  FROM public.journal_lines l JOIN public.journal_entries e ON e.id=l.entry_id JOIN public.gl_accounts a ON a.id=l.account_id
  WHERE e.tenant_id=t AND a.code LIKE '341%' AND e.status IN ('posted','reversed') GROUP BY 1) q),'2026-05=0.00,2026-06=0.00');
 r:=pg_temp.act(t,'wip_post','{"date":"2026-05-31"}');
 PERFORM pg_temp.expect('en-cours refait avec les composants',r->>'total','2500.00');
 -- V551 : ces écritures se défont dans la Production, jamais seules depuis le grand livre.
 PERFORM pg_temp.protected('écriture d''en-cours protégée',(r->>'entry_id')::uuid);
 PERFORM pg_temp.protected('contre-passation d''en-cours protégée',(r->>'reversal_entry_id')::uuid);
 PERFORM pg_temp.expect('annulé et refait listés',jsonb_array_length(pg_temp.act(t,'wip_runs','{}')->'rows')::text,'2');

 -- D4 : période de stock clôturée.
 INSERT INTO public.period_locks(tenant_id,period,module,status) VALUES(t,'2026-05','INVENTORY','closed');
 PERFORM pg_temp.refused('temps confirmé dans un mois clôturé refusé',t,'confirm',op1||'{"date":"2026-05-31","minutes":"5"}','QG003','%2026-05%');
 PERFORM pg_temp.refused('contre-passation dans un mois clôturé refusée',t,'reverse_confirmation',id||jsonb_build_object('confirmation_id',
  (SELECT c.id FROM public.production_order_confirmations c WHERE c.tenant_id=t AND c.yield_quantity=9),'date','2026-05-31','reason','Erreur'),'QG003','%2026-05%');

 -- D10 et D15 : ordre terminé non clôturé, niveau bloquant, date de clôture.
 o:=pg_temp.act(t,'receive',id||'{"date":"2026-06-03","quantity":"9"}');
 o:=pg_temp.act(t,'complete',id||jsonb_build_object('row_version',o->'row_version'));
 PERFORM pg_temp.setting(t,'{"close_control":"info"}');
 PERFORM pg_temp.expect('niveau informer : signalé sans justification',(SELECT status||':'||issues FROM public.gl_close_checklist('2026-06') WHERE code='PRODUCTION'),'pass:2');
 PERFORM pg_temp.setting(t,'{"close_control":"block"}');
 PERFORM pg_temp.expect('clôture GL bloquée par l''ordre à clôturer',(SELECT status||':'||blocking FROM public.gl_close_checklist('2026-06') WHERE code='PRODUCTION'),'fail:true');
 PERFORM pg_temp.refused('clôture avant le dernier fait refusée',t,'close',id||jsonb_build_object('row_version',o->'row_version','date','2026-06-02'),'22023','%antérieure au dernier mouvement%');
 DELETE FROM public.erp_role_permissions WHERE role_id=review_role;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 PERFORM pg_temp.expect('sans droit : le nombre, pas les numéros',(SELECT label FROM public.production_close_issues('2026-06') WHERE kind='ORDER_TO_CLOSE'),'ordres terminés à clôturer : 1');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 o:=pg_temp.act(t,'close',id||jsonb_build_object('row_version',o->'row_version','date','2026-06-30'));
 PERFORM pg_temp.protected('écriture d''écart protégée',(o->>'close_entry_id')::uuid);
 PERFORM pg_temp.expect('clôture GL libérée',(SELECT status||':'||blocking FROM public.gl_close_checklist('2026-06') WHERE code='PRODUCTION'),'pass:false');
 PERFORM pg_temp.setting(t,'{"close_control":"off"}');
 PERFORM pg_temp.expect('étape absente si désactivée',(SELECT count(*)::text FROM public.gl_close_checklist('2026-06') WHERE code='PRODUCTION'),'0');
 PERFORM pg_temp.expect('changements de réglage journalisés',(public.production_settings('read',jsonb_build_object('expected_tenant',t))->'events'->0->'after'->>'close_control'),'off');
END $test$;
ROLLBACK;
