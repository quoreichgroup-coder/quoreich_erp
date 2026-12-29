-- V555 : atelier simple. Modifier, sortir le reste, déclarer la production, annuler une entrée, annuler une fin technique, chercher.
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

 INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)
 VALUES(t,oil,'adjustment',30,50,wh,'2026-05-01',admin,'posted','Stock initial');
 PERFORM pg_temp.setting(t,'{"check_confirmed_quantity":true}');

 -- Modifier un ordre créé : composants et temps suivent.
 o:=pg_temp.act(t,'create',jsonb_build_object('version_id',version->'id','quantity','10','start_date','2026-05-04','issue_warehouse_id',wh,'receipt_warehouse_id',wh));
 id:=jsonb_build_object('id',o->'id');
 r:=id||jsonb_build_object('start_date','2026-05-05','due_date','2026-05-08','issue_warehouse_id',wh,'receipt_warehouse_id',wh);
 o:=pg_temp.act(t,'update',r||'{"row_version":1,"quantity":"40"}');
 PERFORM pg_temp.expect('ordre modifié : besoin recalculé',trim_scale((o->'components'->0->>'planned_quantity')::numeric)::text,'40');
 PERFORM pg_temp.expect('ordre modifié : temps recalculé',trim_scale((o->'operations'->0->>'planned_minutes')::numeric)::text,'40');
 PERFORM pg_temp.expect('manquant visible avant le lancement',trim_scale((o->'components'->0->>'missing')::numeric)::text,'10');
 PERFORM pg_temp.expect('modification au journal',(SELECT e.data->'before'->>'quantity' FROM public.production_order_events e WHERE e.order_id=(o->>'id')::uuid AND e.action='update'),'10');
 PERFORM pg_temp.refused('version de ligne périmée refusée',t,'update',r||'{"row_version":1,"quantity":"20"}','40001','%');
 PERFORM pg_temp.expect('liste : filtre des manquants',(pg_temp.act(t,'list','{"missing":true}'::jsonb)->>'total'),'1');
 o:=pg_temp.act(t,'update',r||'{"row_version":2,"quantity":"20"}');
 PERFORM pg_temp.expect('manquant levé',(pg_temp.act(t,'list','{"missing":true}'::jsonb)->>'total'),'0');
 o:=pg_temp.act(t,'release',id||'{"row_version":3}');
 PERFORM pg_temp.refused('ordre lancé : plus de modification',t,'update',r||'{"row_version":4,"quantity":"15"}','55000','Seul un ordre créé%');

 -- Déclarer la production en deux gestes : lancer, puis déclarer.
 run_id:=jsonb_build_object('request_id',gen_random_uuid());
 r:=id||run_id||jsonb_build_object('row_version',4,'date','2026-05-06','yield_quantity','18','scrap_quantity','2','issue_remaining',true,'receive',true);
 o:=pg_temp.act(t,'finish',r);
 PERFORM pg_temp.expect('déclaration : composants sortis, rebut compris',trim_scale((o->'components'->0->>'issued_quantity')::numeric)::text,'20');
 PERFORM pg_temp.expect('déclaration : produit entré, sans le rebut',trim_scale((o->>'received_quantity')::numeric)::text,'18');
 PERFORM pg_temp.expect('première opération : quantité passée à la suivante',trim_scale((o->'operations'->0->>'yield_quantity')::numeric)::text,'20');
 PERFORM pg_temp.expect('toutes les opérations finales',(SELECT bool_and((x->>'final')::boolean)::text FROM jsonb_array_elements(o->'operations') x),'true');
 o2:=pg_temp.act(t,'finish',r);
 PERFORM pg_temp.expect('double envoi : une seule déclaration',(SELECT count(*)::text FROM public.production_order_confirmations c WHERE c.order_id=(o->>'id')::uuid),'2');
 PERFORM pg_temp.expect('en-cours avant annulation : écart seulement',(SELECT (o->>'received_value')::numeric>0)::text,'true');

 -- Contre-passer la dernière confirmation annule aussi la sortie et l'entrée faites avec elle.
 SELECT c.id INTO wc FROM public.production_order_confirmations c JOIN public.production_order_operations p ON p.id=c.operation_id
 WHERE c.order_id=(o->>'id')::uuid ORDER BY p.position DESC LIMIT 1;
 o:=pg_temp.act(t,'reverse_confirmation',id||jsonb_build_object('confirmation_id',wc,'date','2026-05-07','reason','Mauvaise quantité'));
 PERFORM pg_temp.expect('contre-passation : entrée annulée',trim_scale((o->>'received_quantity')::numeric)::text,'0');
 PERFORM pg_temp.expect('contre-passation : composants rentrés',trim_scale((o->'components'->0->>'returned_quantity')::numeric)::text,'20');
 PERFORM pg_temp.expect('stock du produit revenu à zéro',(SELECT trim_scale(i.quantity_on_hand)::text FROM public.items i WHERE i.id=soap),'0');
 PERFORM pg_temp.expect('stock du composant revenu à 30',(SELECT trim_scale(i.quantity_on_hand)::text FROM public.items i WHERE i.id=oil),'30');

 -- Tout sortir, puis entrée automatique par réglage.
 o:=pg_temp.act(t,'issue',id||'{"date":"2026-05-08","all":true}');
 PERFORM pg_temp.expect('tout sortir : le reste exact',trim_scale((o->'components'->0->>'remaining')::numeric)::text,'0');
 PERFORM pg_temp.refused('tout sortir deux fois : rien à sortir',t,'issue',id||'{"date":"2026-05-08","all":true}','22023','Aucun composant%');
 PERFORM pg_temp.expect('réglage arrêté par défaut',(public.production_settings('read',jsonb_build_object('expected_tenant',t))->>'auto_receipt'),'false');
 PERFORM pg_temp.setting(t,'{"auto_receipt":true}');
 SELECT x INTO op2 FROM jsonb_array_elements(o->'operations') x ORDER BY (x->>'position')::integer DESC LIMIT 1;
 o:=pg_temp.act(t,'confirm',id||jsonb_build_object('operation_id',op2->'id','date','2026-05-08','yield_quantity','20','minutes','20','final',true));
 PERFORM pg_temp.expect('entrée automatique à la confirmation finale',trim_scale((o->>'received_quantity')::numeric)::text,'20');

 -- Annuler une entrée, puis la refaire.
 SELECT m.id INTO wc FROM public.production_order_movements m WHERE m.order_id=(o->>'id')::uuid AND m.kind='receipt'
  AND NOT EXISTS (SELECT 1 FROM public.production_order_movements y WHERE y.reversal_of=m.id);
 PERFORM pg_temp.refused('annulation sans motif refusée',t,'reverse_receipt',id||jsonb_build_object('movement_id',wc,'date','2026-05-09','reason',' '),'22023','Motif requis');
 o:=pg_temp.act(t,'reverse_receipt',id||jsonb_build_object('movement_id',wc,'date','2026-05-09','reason','Mauvais dépôt'));
 PERFORM pg_temp.expect('entrée annulée',trim_scale((o->>'received_quantity')::numeric)::text,'0');
 PERFORM pg_temp.refused('entrée annulée une seule fois',t,'reverse_receipt',id||jsonb_build_object('movement_id',wc,'date','2026-05-09','reason','Encore'),'55000','Entrée déjà annulée');
 o:=pg_temp.act(t,'receive',id||'{"date":"2026-05-09","quantity":"20"}');
 PERFORM pg_temp.expect('écritures de stock équilibrées',(SELECT coalesce(sum(l.debit-l.credit),0)::numeric(20,2)::text FROM public.journal_lines l JOIN public.journal_entries e ON e.id=l.entry_id WHERE e.tenant_id=t),'0.00');

 -- Fin technique annulée avec un motif, puis clôture.
 o:=pg_temp.act(t,'complete',id||jsonb_build_object('row_version',o->'row_version'));
 UPDATE public.inventory_settings SET availability_check='block' WHERE tenant_id=t;
 PERFORM pg_temp.refused('annuler la fin technique : motif requis',t,'reopen',id||jsonb_build_object('row_version',o->'row_version'),'22023','Motif requis');
 o:=pg_temp.act(t,'reopen',id||jsonb_build_object('row_version',o->'row_version','reason','Un carton oublié'));
 PERFORM pg_temp.expect('ordre de nouveau lancé',o->>'status','released');
 o:=pg_temp.act(t,'complete',id||jsonb_build_object('row_version',o->'row_version'));
 o:=pg_temp.act(t,'close',id||jsonb_build_object('row_version',o->'row_version','date','2026-05-31'));
 PERFORM pg_temp.expect('ordre clôturé',o->>'status','closed');
 PERFORM pg_temp.refused('ordre clôturé : pas de retour',t,'reopen',id||jsonb_build_object('row_version',o->'row_version','reason','x'),'55000','%');
 -- Une seule transaction dans ce test : on rend à chaque mouvement son heure propre, comme dans la réalité.
 ALTER TABLE public.stock_movements DISABLE TRIGGER USER;
 UPDATE public.stock_movements m SET created_at=m.created_at+m.posting_seq*interval '1 second' WHERE m.tenant_id=t;
 ALTER TABLE public.stock_movements ENABLE TRIGGER USER;
 PERFORM pg_temp.expect('clôture mensuelle du stock rejouée',(SELECT (public.inventory_month_end_snapshot(t,'2026-05-31') IS NOT NULL)::text),'true');

 -- Recherche, total et limite.
 FOR i IN 1..3 LOOP PERFORM pg_temp.act(t,'create',jsonb_build_object('version_id',version->'id','quantity','5','start_date','2026-06-01','due_date','2026-06-02','issue_warehouse_id',wh,'receipt_warehouse_id',wh)); END LOOP;
 r:=pg_temp.act(t,'list','{"search":"savon","limit":"2"}'::jsonb);
 PERFORM pg_temp.expect('liste coupée : total annoncé',(r->>'total')||'/'||jsonb_array_length(r->'rows'),'4/2');
 PERFORM pg_temp.expect('recherche sans résultat',(pg_temp.act(t,'list','{"search":"50%"}'::jsonb)->>'total'),'0');
 PERFORM pg_temp.expect('plusieurs statuts',(pg_temp.act(t,'list','{"status":"created,closed"}'::jsonb)->>'total'),'4');
 PERFORM pg_temp.refused('statut inconnu refusé',t,'list','{"status":"autre"}','22023','Paramètre inconnu');

 -- Pièces jointes : module et droits.
 PERFORM pg_temp.expect('ordre clôturé : pièces verrouillées',(SELECT i.locked::text FROM public.attachment_doc_info('production_order',(o->>'id')::uuid) i),'true');
END $test$;
ROLLBACK;
