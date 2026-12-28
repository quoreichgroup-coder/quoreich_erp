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
 comp_id uuid; op_id uuid; conf_id uuid; n numeric; label text; debit numeric;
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
 VALUES(t,component,'adjustment',100,50,wh,'2026-02-25',admin,'posted','Stock initial');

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

 -- Création.
 payload:=jsonb_build_object('expected_tenant',t,'request_id',key,'version_id',version->'id','quantity','6','start_date','2026-02-26',
  'issue_warehouse_id',wh,'receipt_warehouse_id',wh);
 PERFORM pg_temp.pp_order_refusal('approver without production.order cannot create an order','create',payload,'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 PERFORM pg_temp.pp_order_refusal('order outside the version validity is refused','create',
  jsonb_set(jsonb_set(payload,'{request_id}',to_jsonb(gen_random_uuid())),'{start_date}','"2029-06-01"'),'22023');
 PERFORM pg_temp.pp_order_refusal('order rejects unknown fields','create',payload||'{"priority":1}','22023');
 o:=public.production_order('create',payload);
 replay:=public.production_order('create',payload);
 IF replay<>o THEN RAISE EXCEPTION 'Create replay differs'; END IF;
 IF o->>'status'<>'created' OR o->>'number' NOT LIKE 'OF-%' OR (o->'components'->0->>'planned_quantity')::numeric<>14
    OR (o->'operations'->0->>'planned_minutes')::numeric<>14 THEN RAISE EXCEPTION 'Wrong order copy: %',o; END IF;
 RAISE NOTICE 'PASS order copies the approved version: 14 components and 14 minutes for 6 products, idempotent';
 comp_id:=(o->'components'->0->>'id')::uuid; op_id:=(o->'operations'->0->>'id')::uuid;
 PERFORM pg_temp.pp_order_refusal('components cannot be issued before release','issue',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
  'id',o->'id','date','2026-02-26','lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','1'))),'55000');

 -- Lancement.
 PERFORM pg_temp.pp_order_refusal('release refuses a stale order','release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','row_version',9),'40001');
 PERFORM pg_temp.pp_order_refusal('release requires an hourly rate by default','release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','row_version',1),'22023');
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_work_centers SET hourly_rate=6000 WHERE id=wc;
 EXECUTE 'SET LOCAL ROLE authenticated';
 o:=public.production_order('release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','row_version',1));
 IF o->>'status'<>'released' OR (o->>'planned_cost')::numeric<>2100 OR (o->>'planned_unit_cost')::numeric<>350 THEN
  RAISE EXCEPTION 'Wrong planned cost: %',o; END IF;
 RAISE NOTICE 'PASS release freezes the planned cost 700 + 1400 = 2100, 350 per product';

 -- Sorties et retours.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 PERFORM pg_temp.pp_order_refusal('reader cannot issue components','issue',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
  'id',o->'id','date','2026-02-26','lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','1'))),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 PERFORM pg_temp.pp_order_refusal('issue beyond stock is refused','issue',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
  'id',o->'id','date','2026-02-26','lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','1000'))),'QG015');
 o:=public.production_order('issue',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2026-02-26',
  'lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','10'))));
 PERFORM pg_temp.pp_order_refusal('return beyond the net issue is refused','return',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
  'id',o->'id','date','2026-02-26','lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','20'))),'22023');
 o:=public.production_order('return',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2026-02-27',
  'lines',jsonb_build_array(jsonb_build_object('component_id',comp_id,'quantity','2'))));
 IF (o->>'issued_value')::numeric<>500 OR (o->>'returned_value')::numeric<>100 OR (o->'components'->0->>'available')::numeric<>92 THEN
  RAISE EXCEPTION 'Wrong issue/return: %',o; END IF;
 EXECUTE 'RESET ROLE';
 SELECT e.description INTO label FROM public.stock_movements m JOIN public.journal_entries e ON e.id=m.journal_entry_id
 WHERE m.tenant_id=t AND m.movement_type='production_issue';
 IF label IS DISTINCT FROM 'Sortie de stock — ordre de fabrication' THEN RAISE EXCEPTION 'Wrong issue entry label: %',label; END IF;
 EXECUTE 'SET LOCAL ROLE authenticated';
 RAISE NOTICE 'PASS 10 issued at 50 then 2 returned at 50: 500 out, 100 back, 92 left, posted as a production issue';

 -- Confirmations.
 o:=public.production_order('confirm',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','operation_id',op_id,
  'date','2026-02-28','yield_quantity','6','minutes','15','final',true));
 conf_id:=(o->'confirmations'->0->>'id')::uuid;
 PERFORM pg_temp.pp_order_refusal('a finally confirmed operation refuses another confirmation','confirm',jsonb_build_object('expected_tenant',t,
  'request_id',gen_random_uuid(),'id',o->'id','operation_id',op_id,'date','2026-02-28','minutes','1'),'55000');
 PERFORM pg_temp.pp_order_refusal('reversal requires a reason','reverse_confirmation',jsonb_build_object('expected_tenant',t,
  'request_id',gen_random_uuid(),'id',o->'id','confirmation_id',conf_id,'date','2026-02-28','reason',' '),'22023');
 o:=public.production_order('reverse_confirmation',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id',
  'confirmation_id',conf_id,'date','2026-02-28','reason','Mauvais temps saisi'));
 IF (o->>'activity_value')::numeric<>0 OR (o->'operations'->0->>'final')::boolean THEN RAISE EXCEPTION 'Reversal incomplete: %',o; END IF;
 o:=public.production_order('confirm',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','operation_id',op_id,
  'date','2026-02-28','yield_quantity','6','minutes','15','final',true));
 IF (o->>'activity_value')::numeric<>1500 THEN RAISE EXCEPTION 'Wrong activity: %',o; END IF;
 RAISE NOTICE 'PASS confirmation 15 min at 6000/h = 1500, reversed then confirmed again';

 -- Entrée du produit fini.
 PERFORM pg_temp.pp_order_refusal('receipt beyond the ordered quantity is refused without tolerance','receive',jsonb_build_object('expected_tenant',t,
  'request_id',gen_random_uuid(),'id',o->'id','date','2026-03-01','quantity','7'),'22023');
 o:=public.production_order('receive',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','date','2026-03-01','quantity','6'));
 IF (o->>'received_value')::numeric<>2100 OR (o->>'received_quantity')::numeric<>6 THEN RAISE EXCEPTION 'Wrong receipt: %',o; END IF;
 RAISE NOTICE 'PASS 6 products received at the planned 350';
 PERFORM pg_temp.pp_order_refusal('a moved order cannot be cancelled','cancel',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
  'id',o->'id','row_version',(o->>'row_version')::integer,'reason','Erreur'),'55000');

 -- Fin technique et clôture : coût réel 500 − 100 + 1 500 = 1 900 ; écart −200 sur un stock entier → coût moyen 316,6667.
 o:=public.production_order('complete',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id','row_version',(o->>'row_version')::integer));
 PERFORM pg_temp.pp_order_refusal('a completed order refuses receipts','receive',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
  'id',o->'id','date','2026-03-01','quantity','1'),'55000');
 o:=public.production_order('close',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o->'id',
  'row_version',(o->>'row_version')::integer,'date','2026-03-31'));
 IF o->>'status'<>'closed' OR (o->>'actual_cost')::numeric<>1900 OR (o->>'variance')::numeric<>-200 OR (o->>'variance_to_stock')::numeric<>-200 THEN
  RAISE EXCEPTION 'Wrong close: %',o; END IF;
 EXECUTE 'RESET ROLE';
 SELECT i.average_cost INTO n FROM public.items i WHERE i.id=product;
 IF n<>316.6667 THEN RAISE EXCEPTION 'Wrong average cost after close: %',n; END IF;
 SELECT sum(l.debit) INTO debit FROM public.journal_lines l JOIN public.journal_entries e ON e.id=l.entry_id
 WHERE e.id=(o->>'close_entry_id')::uuid AND e.status='posted' AND e.source='production_variance';
 IF debit IS DISTINCT FROM 200 THEN RAISE EXCEPTION 'Wrong variance entry: %',debit; END IF;
 RAISE NOTICE 'PASS close: actual 1900, variance -200 moved to stock, average cost 316.6667, one balanced entry';

 -- Consommation automatique : activée pour le composant, elle sort 14 / 6 × 3 = 7 pour 2 bonnes pièces et 1 au rebut (D14).
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM public.production_settings('item_policy',jsonb_build_object('expected_tenant',t,'item_id',component,'backflush',true,'reason','Vrac'));
 o2:=public.production_order('create',payload||jsonb_build_object('request_id',gen_random_uuid()));
 IF (o2->'components'->0->>'backflush')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Item policy ignored: %',o2; END IF;
 o2:=public.production_order('release',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id','row_version',1));
 o2:=public.production_order('confirm',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id',
  'operation_id',o2->'operations'->0->'id','date','2026-03-06','yield_quantity','2','scrap_quantity','1','minutes','5'));
 IF (o2->'components'->0->>'issued_quantity')::numeric<>7 THEN RAISE EXCEPTION 'Backflush missing: %',o2; END IF;
 o2:=public.production_order('reverse_confirmation',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',o2->'id',
  'confirmation_id',o2->'confirmations'->0->'id','date','2026-03-06','reason','Erreur de saisie'));
 IF (o2->'components'->0->>'returned_quantity')::numeric<>7 THEN RAISE EXCEPTION 'Backflush not returned: %',o2; END IF;
 RAISE NOTICE 'PASS backflush issues 7 for yield 2 and scrap 1, and returns them when the confirmation is reversed';

 -- V382 : en-cours au 04/03 = sorties 500 − retours 100 + activité 1 500, aucune entrée encore ; au 05/03 l'entrée
 -- de 2 100 dépasse ce qui a été consommé, au 31/03 l'ordre est clôturé : aucun en-cours.
 replay:=public.production_order('wip_preview',jsonb_build_object('expected_tenant',t,'date','2026-02-28'));
 IF (replay->>'total')::numeric<>1900 OR jsonb_array_length(replay->'rows')<>1 OR (replay->>'posted')::boolean THEN
  RAISE EXCEPTION 'Wrong WIP preview: %',replay; END IF;
 IF (public.production_order('wip_preview',jsonb_build_object('expected_tenant',t,'date','2026-03-01'))->>'total')::numeric<>0
 OR (public.production_order('wip_preview',jsonb_build_object('expected_tenant',t,'date','2026-03-31'))->>'total')::numeric<>0 THEN
  RAISE EXCEPTION 'WIP must be zero once received or closed'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 PERFORM pg_temp.pp_order_refusal('reader cannot post WIP','wip_post',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
  'date','2026-02-28'),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 key:=gen_random_uuid();
 o2:=public.production_order('wip_post',jsonb_build_object('expected_tenant',t,'request_id',key,'date','2026-02-28'));
 IF (o2->>'total')::numeric<>1900 OR o2->>'entry_id' IS NULL THEN RAISE EXCEPTION 'Wrong WIP post: %',o2; END IF;
 IF public.production_order('wip_post',jsonb_build_object('expected_tenant',t,'request_id',key,'date','2026-02-28'))<>o2 THEN
  RAISE EXCEPTION 'WIP post is not idempotent'; END IF;
 PERFORM pg_temp.pp_order_refusal('WIP is posted once per date','wip_post',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
  'date','2026-02-28'),'23505');
 IF jsonb_array_length(public.production_order('wip_runs',jsonb_build_object('expected_tenant',t))->'rows')<>1 THEN
  RAISE EXCEPTION 'WIP run not listed'; END IF;
 EXECUTE 'RESET ROLE';
 SELECT sum(l.debit) INTO debit FROM public.journal_lines l JOIN public.journal_entries e ON e.id=l.entry_id
  JOIN public.gl_accounts g ON g.id=l.account_id
 WHERE e.id=(o2->>'entry_id')::uuid AND e.status='posted' AND e.entry_date='2026-02-28' AND g.code='341';
 IF debit IS DISTINCT FROM 1900 THEN RAISE EXCEPTION 'Wrong WIP entry: %',debit; END IF;
 SELECT sum(l.debit) INTO debit FROM public.journal_lines l JOIN public.journal_entries e ON e.id=l.entry_id
  JOIN public.gl_accounts g ON g.id=l.account_id
 WHERE e.id=(o2->>'reversal_entry_id')::uuid AND e.status='posted' AND e.entry_date='2026-03-01' AND g.code='734';
 IF debit IS DISTINCT FROM 1900 THEN RAISE EXCEPTION 'Wrong WIP reversal: %',debit; END IF;
 EXECUTE 'SET LOCAL ROLE authenticated';
 RAISE NOTICE 'PASS WIP at 28 February: 1900 posted DR 341 / CR 734, reversed on 1 March, once per date, idempotent';

 PERFORM pg_temp.pp_order_refusal('order read refuses another company','read',jsonb_build_object('expected_tenant',gen_random_uuid(),'id',o->'id'),'42501');
 EXECUTE 'RESET ROLE';
END $test$;
ROLLBACK;
