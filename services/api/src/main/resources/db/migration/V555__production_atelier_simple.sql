-- V555 : Production, atelier simple (audit du 28/12/2026, lot 3 : D8, D9, D12, D22).
--
--   liste      recherche, plusieurs statuts, retards, composants manquants, total et limite (plus de coupure silencieuse) ;
--   update     un ordre créé se modifie avant son lancement (SAP CO02) ;
--   reopen     la fin technique s'annule avec un motif, avant la clôture ;
--   issue      « Tout sortir » : le reste de chaque composant, calculé par la base ;
--   confirm    peut sortir le reste des composants et entrer le produit ; sa contre-passation annule le tout ;
--   finish     « Déclarer la production » (SAP CO15) : toutes les opérations, les composants et l'entrée en un geste ;
--   reverse_receipt  annule une entrée en stock (SAP mouvement 102).

-- ─── 1. Réglage : entrée automatique à la confirmation finale de la dernière opération ───
ALTER TABLE public.production_settings ADD COLUMN auto_receipt boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.production_settings.auto_receipt IS 'Entrée du produit en stock à la confirmation finale de la dernière opération (V555)';

SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_exec_settings(uuid)',
$o$s.missing_cost_control:='warning';$o$, $n$s.missing_cost_control:='warning'; s.auto_receipt:=false;$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'missing_cost_control',coalesce(s.missing_cost_control,'warning'),$o$,
$n$'missing_cost_control',coalesce(s.missing_cost_control,'warning'),'auto_receipt',coalesce(s.auto_receipt,false),$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'close_control','missing_cost_control']<>'{}'::jsonb THEN$o$, $n$'close_control','missing_cost_control','auto_receipt']<>'{}'::jsonb THEN$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'allow_future_dates','check_confirmed_quantity'] LOOP$o$, $n$'allow_future_dates','check_confirmed_quantity','auto_receipt'] LOOP$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'missing_cost_control',s.missing_cost_control);$o$, $n$'missing_cost_control',s.missing_cost_control,'auto_receipt',s.auto_receipt);$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$    missing_cost_control=after_value->>'missing_cost_control',$o$,
$n$    missing_cost_control=after_value->>'missing_cost_control',auto_receipt=(after_value->>'auto_receipt')::boolean,$n$);

-- ─── 2. Entrée en stock, et son annulation ───
ALTER TABLE public.production_order_movements ADD COLUMN reversal_of uuid REFERENCES public.production_order_movements(id);
CREATE UNIQUE INDEX production_order_movements_reversal ON public.production_order_movements(reversal_of) WHERE reversal_of IS NOT NULL;
ALTER TABLE public.production_order_movements DROP CONSTRAINT production_order_movements_kind_check;
ALTER TABLE public.production_order_movements ADD CONSTRAINT production_order_movements_kind_check
 CHECK (kind IN ('issue','return','receipt','receipt_return'));
ALTER TABLE public.production_order_movements DROP CONSTRAINT production_order_movements_check;
ALTER TABLE public.production_order_movements ADD CONSTRAINT production_order_movements_check
 CHECK ((kind IN ('receipt','receipt_return'))=(component_id IS NULL) AND (kind='receipt_return')=(reversal_of IS NOT NULL));

CREATE FUNCTION qerp_module_internal.pp_order_receive(_o public.production_orders,_qty numeric,_date date,_confirmation uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE o public.production_orders; s public.production_settings; limit_qty numeric; val numeric; m uuid;
BEGIN
 s:=qerp_module_internal.pp_exec_settings(_o.tenant_id);
 SELECT x.* INTO STRICT o FROM public.production_orders x WHERE x.tenant_id=_o.tenant_id AND x.id=_o.id FOR UPDATE;
 limit_qty:=o.quantity*(1+s.over_receipt_pct/100)-o.received_quantity;
 IF _qty>limit_qty THEN
  RAISE EXCEPTION 'Entrée supérieure au reste autorisé (%) : ajustez la tolérance dans les paramètres si nécessaire',greatest(limit_qty,0)
   USING ERRCODE='22023'; END IF;
 PERFORM public.lock_inventory_scope(o.tenant_id,ARRAY[o.receipt_warehouse_id],ARRAY[o.item_id]);
 val:=round(_qty*o.planned_unit_cost,4);
 m:=qerp_module_internal.pp_order_stock(o,o.item_id,o.receipt_warehouse_id,_qty,o.planned_unit_cost,'production_receipt',_date);
 INSERT INTO public.production_order_movements(tenant_id,order_id,kind,confirmation_id,quantity,unit_cost,value,movement_date,stock_movement_id,created_by)
 VALUES (o.tenant_id,o.id,'receipt',_confirmation,_qty,o.planned_unit_cost,val,_date,m,auth.uid());
 UPDATE public.production_orders x SET received_quantity=x.received_quantity+_qty,received_value=x.received_value+val WHERE x.id=o.id;
 PERFORM qerp_module_internal.pp_order_log(o.tenant_id,o.id,'receive',jsonb_build_object('date',_date,'quantity',_qty));
END $fn$;

-- Le produit ressort au coût moyen du jour, comme toute sortie. L'écart éventuel avec le coût d'entrée reste dans l'ordre et se règle à sa clôture.
CREATE FUNCTION qerp_module_internal.pp_order_unreceive(_o public.production_orders,_movement uuid,_date date,_reason text,_confirmation uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE r public.production_order_movements; cost numeric; val numeric; m uuid; batches uuid[]; on_hand numeric; code text;
BEGIN
 SELECT x.* INTO r FROM public.production_order_movements x
 WHERE x.tenant_id=_o.tenant_id AND x.order_id=_o.id AND x.id=_movement AND x.kind='receipt' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Entrée absente de l''ordre %',_o.number USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM public.production_order_movements x WHERE x.reversal_of=r.id) THEN
  RAISE EXCEPTION 'Entrée déjà annulée' USING ERRCODE='55000'; END IF;
 IF _date<r.movement_date THEN RAISE EXCEPTION 'Annulation datée avant l''entrée du %',to_char(r.movement_date,'DD/MM/YYYY') USING ERRCODE='22023'; END IF;
 PERFORM public.lock_inventory_scope(_o.tenant_id,ARRAY[_o.receipt_warehouse_id],ARRAY[_o.item_id]);
 SELECT i.code,coalesce(i.average_cost,0) INTO code,cost FROM public.items i WHERE i.tenant_id=_o.tenant_id AND i.id=_o.item_id;
 on_hand:=qerp_module_internal.pp_available(_o.tenant_id,_o.item_id,_o.receipt_warehouse_id);
 IF on_hand<r.quantity THEN
  RAISE EXCEPTION 'Article % : % en stock, l''entrée de % ne peut plus être annulée car une partie est déjà sortie',code,trim_scale(on_hand),trim_scale(r.quantity)
   USING ERRCODE='QG015'; END IF;
 -- Même lot que l'entrée annulée, jamais un autre.
 SELECT array_agg(DISTINCT b.batch_id) INTO batches FROM public.stock_movement_batches b WHERE b.tenant_id=_o.tenant_id AND b.movement_id=r.stock_movement_id;
 PERFORM set_config('qerp.pp_batches',CASE WHEN array_length(batches,1)=1 THEN jsonb_build_object(_o.item_id::text,batches[1])::text ELSE '' END,true);
 val:=round(r.quantity*cost,4);
 m:=qerp_module_internal.pp_order_stock(_o,_o.item_id,_o.receipt_warehouse_id,-r.quantity,cost,'production_receipt_return',_date);
 PERFORM set_config('qerp.pp_batches','',true);
 INSERT INTO public.production_order_movements(tenant_id,order_id,kind,confirmation_id,quantity,unit_cost,value,movement_date,stock_movement_id,created_by,reversal_of)
 VALUES (_o.tenant_id,_o.id,'receipt_return',_confirmation,r.quantity,cost,val,_date,m,auth.uid(),r.id);
 UPDATE public.production_orders x SET received_quantity=x.received_quantity-r.quantity,received_value=x.received_value-val WHERE x.id=_o.id;
 PERFORM qerp_module_internal.pp_order_log(_o.tenant_id,_o.id,'reverse_receipt',jsonb_build_object('date',_date,'quantity',r.quantity,'reason',_reason));
END $fn$;

-- L'en-cours et la généalogie comptent les entrées nettes de leurs annulations.
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_wip_rows(uuid,date)',
$o$coalesce(sum(x.value) FILTER (WHERE x.kind='receipt'),0) AS received$o$,
$n$coalesce(sum(CASE x.kind WHEN 'receipt' THEN x.value ELSE -x.value END) FILTER (WHERE x.kind IN ('receipt','receipt_return')),0) AS received$n$);
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_batch_links(_tenant uuid)
RETURNS TABLE(order_id uuid, kind text, batch_id uuid, quantity numeric)
LANGUAGE sql STABLE AS $fn$
 SELECT sm.reference_id, CASE WHEN sm.movement_type IN ('production_receipt','production_receipt_return') THEN 'output' ELSE 'input' END, smb.batch_id,
  CASE WHEN sm.movement_type IN ('production_receipt','production_receipt_return') THEN sum(smb.quantity) ELSE -sum(smb.quantity) END
 FROM public.stock_movement_batches smb JOIN public.stock_movements sm ON sm.id=smb.movement_id
 WHERE sm.tenant_id=_tenant AND smb.tenant_id=_tenant AND sm.reference_type='production_order'
   AND sm.movement_type IN ('production_issue','production_return','production_receipt','production_receipt_return')
 GROUP BY sm.reference_id, sm.movement_type IN ('production_receipt','production_receipt_return'), smb.batch_id
 HAVING (CASE WHEN sm.movement_type IN ('production_receipt','production_receipt_return') THEN sum(smb.quantity) ELSE -sum(smb.quantity) END)>0
$fn$;

-- ─── 3. Manquants, au dépôt de sortie, sur ce qui reste à sortir ───
CREATE FUNCTION qerp_module_internal.pp_order_missing_count(_tenant uuid,_order uuid,_warehouse uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT count(*)::integer FROM (
  SELECT c.item_id,sum(greatest(c.planned_quantity-c.issued_quantity+c.returned_quantity,0)) AS needed
  FROM public.production_order_components c WHERE c.tenant_id=_tenant AND c.order_id=_order GROUP BY c.item_id) n
 WHERE n.needed>0 AND n.needed>qerp_module_internal.pp_available(_tenant,n.item_id,_warehouse)
$fn$;
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_document(uuid,uuid,boolean)',
$o$'version_code',o.version_snapshot->>'code','version_name',o.version_snapshot->>'name')$o$,
$n$'version_code',o.version_snapshot->>'code','version_name',o.version_snapshot->>'name',
  'missing_count',CASE WHEN o.status IN ('created','released') THEN qerp_module_internal.pp_order_missing_count(_tenant,o.id,o.issue_warehouse_id) ELSE 0 END)$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_document(uuid,uuid,boolean)',
$o$'average_cost',coalesce(ci.average_cost,0))$o$,
$n$'average_cost',coalesce(ci.average_cost,0),
     'remaining',greatest(c.planned_quantity-c.issued_quantity+c.returned_quantity,0),
     'missing',CASE WHEN o.status IN ('created','released') THEN greatest(c.planned_quantity-c.issued_quantity+c.returned_quantity
       -qerp_module_internal.pp_available(_tenant,c.item_id,o.issue_warehouse_id),0) ELSE 0 END)$n$);

-- ─── 4. Actions de l'ordre ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$      'require_activity_rate',s.require_activity_rate,'release_requires_availability',s.release_requires_availability),$o$,
$n$      'require_activity_rate',s.require_activity_rate,'release_requires_availability',s.release_requires_availability,'auto_receipt',s.auto_receipt),$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$   IF _data-ARRAY['expected_tenant','status']<>'{}'::jsonb
      OR (_data ? 'status' AND _data->>'status' NOT IN ('created','released','completed','closed','cancelled')) THEN
    RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
   RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(qerp_module_internal.pp_order_document(t,x.id,false) ORDER BY x.number DESC)
    FROM (SELECT oo.id,oo.number FROM public.production_orders oo WHERE oo.tenant_id=t
      AND (NOT (_data ? 'status') OR oo.status=_data->>'status') ORDER BY oo.number DESC LIMIT 200) x),'[]'::jsonb));$o$,
$n$   RETURN qerp_module_internal.pp_order_list(t,_data);$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$ ELSIF _action='cancel' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','reason']; right_code:='production.order';$o$,
$n$ ELSIF _action='cancel' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','reason']; right_code:='production.order';
 ELSIF _action='reopen' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','reason']; right_code:='production.close';
 ELSIF _action='update' THEN
  allowed:=ARRAY['expected_tenant','request_id','id','row_version','quantity','start_date','due_date','issue_warehouse_id','receipt_warehouse_id'];
  right_code:='production.order';
 ELSIF _action='reverse_receipt' THEN allowed:=ARRAY['expected_tenant','request_id','id','movement_id','date','reason']; right_code:='production.execute';$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$allowed:=ARRAY['expected_tenant','request_id','id','date','lines']; right_code:='production.execute';$o$,
$n$allowed:=ARRAY['expected_tenant','request_id','id','date','lines']||CASE _action WHEN 'issue' THEN ARRAY['all'] ELSE '{}'::text[] END;
  right_code:='production.execute';$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$'date','yield_quantity','scrap_quantity','minutes','final'];$o$,
$n$'date','yield_quantity','scrap_quantity','minutes','final','issue_remaining','receive'];$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$_action IN ('release','complete','cancel','close') AND o.row_version$o$,
$n$_action IN ('release','complete','cancel','close','update','reopen') AND o.row_version$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$ ELSIF _action='release' THEN
  IF o.status<>'created'$o$,
$n$ ELSIF _action='update' THEN
  IF o.status<>'created' THEN RAISE EXCEPTION 'Seul un ordre créé se modifie : après le lancement, annulez-le ou ajustez ses mouvements' USING ERRCODE='55000'; END IF;
  SELECT x.* INTO STRICT v FROM public.production_versions x WHERE x.tenant_id=t AND x.id=o.version_id;
  SELECT x.* INTO STRICT b FROM public.production_boms x WHERE x.tenant_id=t AND x.id=v.bom_id;
  SELECT x.* INTO STRICT r FROM public.production_routings x WHERE x.tenant_id=t AND x.id=v.routing_id;
  day:=qerp_module_internal.pp_iso_date(_data->>'start_date','Début');
  due:=CASE WHEN _data->>'due_date' IS NOT NULL THEN qerp_module_internal.pp_iso_date(_data->>'due_date','Fin prévue') END;
  IF due<day THEN RAISE EXCEPTION 'La fin prévue précède le début' USING ERRCODE='22023'; END IF;
  IF day<v.valid_from OR (v.valid_until IS NOT NULL AND day>=v.valid_until) THEN RAISE EXCEPTION 'Version non valide au %',day USING ERRCODE='22023'; END IF;
  qty:=qerp_module_internal.pp_quantity(_data->>'quantity');
  IF qty<coalesce(v.lot_min,qty) OR qty>coalesce(v.lot_max,qty) THEN
   RAISE EXCEPTION 'Quantité hors des tailles de lot de la version (% à %)',coalesce(v.lot_min::text,'—'),coalesce(v.lot_max::text,'—') USING ERRCODE='22023'; END IF;
  -- Ordre issu du programme directeur : une hausse ne dépasse pas ce qui reste à convertir.
  IF o.demand_plan_id IS NOT NULL AND qty>o.quantity THEN
   SELECT l.demand_quantity-coalesce((SELECT sum(x.quantity) FROM public.production_orders x JOIN public.production_demand_plans k
      ON k.tenant_id=t AND k.id=x.demand_plan_id WHERE x.tenant_id=t AND x.id<>o.id AND x.status<>'cancelled'
      AND k.site_code=l.site_code AND k.item_code=l.item_code AND k.need_date=l.need_date),0) INTO limit_qty
   FROM public.production_demand_plans p JOIN public.production_demand_plans l ON l.tenant_id=t AND l.site_code=p.site_code
     AND l.item_code=p.item_code AND l.need_date=p.need_date
   WHERE p.tenant_id=t AND p.id=o.demand_plan_id ORDER BY l.version DESC LIMIT 1;
   IF qty>limit_qty THEN RAISE EXCEPTION 'Quantité supérieure au besoin du programme directeur (% au plus pour cet ordre)',trim_scale(greatest(limit_qty,0))
    USING ERRCODE='22023'; END IF;
  END IF;
  IF (SELECT count(DISTINCT w.id) FROM public.warehouses w WHERE w.tenant_id=t AND w.status='active' AND w.purpose='stock' AND w.kind='standard'
      AND w.id IN ((_data->>'issue_warehouse_id')::uuid,(_data->>'receipt_warehouse_id')::uuid))
     <>(CASE WHEN _data->>'issue_warehouse_id'=_data->>'receipt_warehouse_id' THEN 1 ELSE 2 END) THEN
   RAISE EXCEPTION 'Dépôts de sortie et d''entrée : dépôts de stock actifs de la société requis' USING ERRCODE='22023'; END IF;
  UPDATE public.production_order_components x SET planned_quantity=round(l.quantity*qty/b.base_quantity,9)
  FROM public.production_bom_lines l WHERE x.tenant_id=t AND x.order_id=o.id AND l.tenant_id=t AND l.bom_id=b.id AND l.position=x.position;
  UPDATE public.production_order_operations x SET planned_minutes=round(ro.setup_minutes+ro.run_minutes*qty/r.base_quantity,4)
  FROM public.production_routing_operations ro WHERE x.tenant_id=t AND x.order_id=o.id AND ro.tenant_id=t AND ro.routing_id=r.id AND ro.position=x.position;
  UPDATE public.production_orders x SET quantity=qty,start_date=day,due_date=due,issue_warehouse_id=(_data->>'issue_warehouse_id')::uuid,
   receipt_warehouse_id=(_data->>'receipt_warehouse_id')::uuid WHERE x.id=o.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'update',jsonb_build_object(
   'before',jsonb_build_object('quantity',o.quantity,'start_date',o.start_date,'due_date',o.due_date,'issue_warehouse_id',o.issue_warehouse_id,'receipt_warehouse_id',o.receipt_warehouse_id),
   'after',_data-ARRAY['expected_tenant','request_id','id','row_version']));

 ELSIF _action='reopen' THEN
  IF o.status<>'completed' THEN RAISE EXCEPTION 'Seule la fin technique d''un ordre non clôturé s''annule' USING ERRCODE='55000'; END IF;
  reason:=nullif(btrim(_data->>'reason'),'');
  IF reason IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;
  UPDATE public.production_orders x SET status='released',completed_by=NULL,completed_at=NULL WHERE x.id=o.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'reopen',jsonb_build_object('reason',reason));

 ELSIF _action='reverse_receipt' THEN
  IF o.status<>'released' THEN RAISE EXCEPTION 'Ordre lancé requis' USING ERRCODE='55000'; END IF;
  day:=qerp_module_internal.pp_fact_date(t,o.site_id,_data->>'date','Date d''annulation');
  reason:=nullif(btrim(_data->>'reason'),'');
  IF reason IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;
  PERFORM qerp_module_internal.pp_order_unreceive(o,(_data->>'movement_id')::uuid,day,reason,NULL);

 ELSIF _action='release' THEN
  IF o.status<>'created'$n$);

-- « Tout sortir » : le reste de chaque composant sorti à la main. Un composant à consommation automatique sort à la confirmation.
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length$o$,
$n$  IF _data ? 'all' THEN
   IF _data->'all'<>'true'::jsonb OR _data ? 'lines' THEN RAISE EXCEPTION 'Tout sortir : sans liste de lignes' USING ERRCODE='22023'; END IF;
   SELECT _data||jsonb_build_object('lines',coalesce(jsonb_agg(jsonb_build_object('component_id',x.id,
     'quantity',trim_scale(x.planned_quantity-x.issued_quantity+x.returned_quantity)::text) ORDER BY x.position),'[]'::jsonb)) INTO _data
   FROM public.production_order_components x WHERE x.tenant_id=t AND x.order_id=o.id AND NOT x.backflush
    AND x.planned_quantity-x.issued_quantity+x.returned_quantity>0;
   IF _data->'lines'='[]'::jsonb THEN RAISE EXCEPTION 'Aucun composant ne reste à sortir' USING ERRCODE='22023'; END IF;
  END IF;
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length$n$);

-- Confirmation : composants restants et entrée du produit, rattachés à la confirmation pour être annulés avec elle.
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  PERFORM qerp_module_internal.pp_order_log(t,o.id,'confirm',$o$,
$n$  IF (_data ? 'issue_remaining' AND jsonb_typeof(_data->'issue_remaining') IS DISTINCT FROM 'boolean')
     OR (_data ? 'receive' AND jsonb_typeof(_data->'receive') IS DISTINCT FROM 'boolean') THEN
   RAISE EXCEPTION 'issue_remaining et receive : vrai ou faux' USING ERRCODE='22023'; END IF;
  IF op.position<last_position THEN
   IF coalesce((_data->>'issue_remaining')::boolean,false) OR coalesce((_data->>'receive')::boolean,false) THEN
    RAISE EXCEPTION 'Sortie du reste et entrée du produit : à la dernière opération seulement' USING ERRCODE='22023'; END IF;
  ELSE
   IF coalesce((_data->>'issue_remaining')::boolean,false) THEN
    -- Au prorata de ce qui est réellement fabriqué, rebut compris ; ce qui est déjà sorti est déduit.
    FOR c IN SELECT x.* FROM public.production_order_components x WHERE x.tenant_id=t AND x.order_id=o.id AND NOT x.backflush ORDER BY x.position LOOP
     qty:=round(c.planned_quantity/o.quantity*(op.yield_quantity+op.scrap_quantity+yield_q+scrap_q),9)-c.issued_quantity+c.returned_quantity;
     IF qty>0 THEN PERFORM qerp_module_internal.pp_order_issue(o,c.id,qty,day,cf.id); END IF;
    END LOOP;
   END IF;
   IF coalesce((_data->>'receive')::boolean,s.auto_receipt AND is_final) THEN
    qty:=op.yield_quantity+yield_q-(SELECT x.received_quantity FROM public.production_orders x WHERE x.id=o.id);
    IF qty>0 THEN PERFORM qerp_module_internal.pp_order_receive(o,qty,day,cf.id); END IF;
   END IF;
  END IF;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'confirm',$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  FOR mv IN SELECT x.component_id,x.quantity,x.unit_cost FROM public.production_order_movements x$o$,
$n$  FOR mv IN SELECT x.id FROM public.production_order_movements x WHERE x.tenant_id=t AND x.order_id=o.id AND x.confirmation_id=cf.id AND x.kind='receipt'
     AND NOT EXISTS (SELECT 1 FROM public.production_order_movements y WHERE y.reversal_of=x.id) LOOP
   PERFORM qerp_module_internal.pp_order_unreceive(o,mv.id,day,reason,new_id);
  END LOOP;
  FOR mv IN SELECT x.component_id,x.quantity,x.unit_cost FROM public.production_order_movements x$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  limit_qty:=o.quantity*(1+s.over_receipt_pct/100)-o.received_quantity;
  IF qty>limit_qty THEN
   RAISE EXCEPTION 'Entrée supérieure au reste autorisé (%) : ajustez la tolérance dans les paramètres si nécessaire',greatest(limit_qty,0)
    USING ERRCODE='22023'; END IF;
  PERFORM public.lock_inventory_scope(t,ARRAY[o.receipt_warehouse_id],ARRAY[o.item_id]);
  val:=round(qty*o.planned_unit_cost,4);
  m:=qerp_module_internal.pp_order_stock(o,o.item_id,o.receipt_warehouse_id,qty,o.planned_unit_cost,'production_receipt',day);
  INSERT INTO public.production_order_movements(tenant_id,order_id,kind,quantity,unit_cost,value,movement_date,stock_movement_id,created_by)
  VALUES (t,o.id,'receipt',qty,o.planned_unit_cost,val,day,m,actor);
  UPDATE public.production_orders x SET received_quantity=x.received_quantity+qty,received_value=x.received_value+val WHERE x.id=o.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'receive',jsonb_build_object('date',day,'quantity',qty));$o$,
$n$  PERFORM qerp_module_internal.pp_order_receive(o,qty,day,NULL);$n$);

-- Annuler une fin technique n'est pas un nouveau lancement : le contrôle de disponibilité ne se rejoue pas.
SELECT qerp_module_internal.patch_function('public.check_availability_on_production_order()',
$o$IF NEW.status <> 'released' OR OLD.status = 'released' THEN$o$, $n$IF NEW.status <> 'released' OR OLD.status <> 'created' THEN$n$);

-- ─── 5. Liste ───
CREATE FUNCTION qerp_module_internal.pp_order_list(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
DECLARE statuses text[]; needle text; cap integer; ids uuid[]; total bigint;
BEGIN
 IF _data-ARRAY['expected_tenant','status','search','late','missing','from','to','limit']<>'{}'::jsonb
    OR length(coalesce(_data->>'search',''))>100 OR coalesce(_data->>'limit','500') !~ '^\d{1,4}$'
    OR (_data ? 'late' AND jsonb_typeof(_data->'late') IS DISTINCT FROM 'boolean') OR (_data ? 'missing' AND jsonb_typeof(_data->'missing') IS DISTINCT FROM 'boolean') THEN
  RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
 statuses:=string_to_array(nullif(_data->>'status',''),',');
 IF NOT coalesce(statuses,'{}')<@ARRAY['created','released','completed','closed','cancelled'] THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
 needle:='%'||replace(replace(replace(btrim(coalesce(_data->>'search','')),'\','\\'),'%','\%'),'_','\_')||'%';
 cap:=least(greatest(coalesce((_data->>'limit')::integer,500),1),2000);
 SELECT array_agg(o.id ORDER BY o.number DESC) INTO ids
 FROM public.production_orders o JOIN public.items i ON i.tenant_id=_tenant AND i.id=o.item_id
 WHERE o.tenant_id=_tenant AND (statuses IS NULL OR o.status=ANY(statuses))
  AND (needle='%%' OR o.number ILIKE needle OR i.code ILIKE needle OR i.name ILIKE needle)
  AND (NOT coalesce((_data->>'late')::boolean,false) OR (o.status IN ('created','released') AND o.due_date<CURRENT_DATE))
  AND (nullif(_data->>'from','') IS NULL OR o.start_date>=qerp_module_internal.pp_iso_date(_data->>'from','Début'))
  AND (nullif(_data->>'to','') IS NULL OR o.start_date<=qerp_module_internal.pp_iso_date(_data->>'to','Fin'))
  AND (NOT coalesce((_data->>'missing')::boolean,false) OR (o.status IN ('created','released')
   AND qerp_module_internal.pp_order_missing_count(_tenant,o.id,o.issue_warehouse_id)>0));
 total:=coalesce(array_length(ids,1),0);
 RETURN jsonb_build_object('tenant_id',_tenant,'total',total,'rows',coalesce((SELECT jsonb_agg(qerp_module_internal.pp_order_document(_tenant,x.id,false) ORDER BY x.n)
  FROM unnest(ids[1:cap]) WITH ORDINALITY x(id,n)),'[]'::jsonb));
END $fn$;

-- ─── 6. Déclarer la production ───
CREATE FUNCTION qerp_module_internal.pp_order_finish(_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); o public.production_orders; prior public.production_order_requests;
 req uuid; payload jsonb; op record; good numeric; scrap numeric; passed numeric; todo numeric; mins numeric; steps jsonb:='[]'; step jsonb; result jsonb; first boolean:=true;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF _data-ARRAY['expected_tenant','request_id','id','row_version','date','yield_quantity','scrap_quantity','minutes','issue_remaining','receive']<>'{}'::jsonb
    OR _data->>'request_id' IS NULL OR (_data ? 'minutes' AND jsonb_typeof(_data->'minutes') IS DISTINCT FROM 'object') THEN
  RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 IF public.has_permission(actor,'production.execute') IS NOT TRUE THEN RAISE EXCEPTION 'Droit production.execute requis' USING ERRCODE='42501'; END IF;
 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action','finish','data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR NO KEY UPDATE;
 SELECT x.* INTO prior FROM public.production_order_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN prior.response;
 END IF;
 SELECT x.* INTO o FROM public.production_orders x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ordre inaccessible' USING ERRCODE='42501'; END IF;
 IF o.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Ordre modifié : recharger' USING ERRCODE='40001'; END IF;
 good:=qerp_module_internal.pp_nonnegative(_data->>'yield_quantity','Quantité bonne');
 scrap:=qerp_module_internal.pp_nonnegative(_data->>'scrap_quantity','Quantité rebutée');
 IF good+scrap<=0 THEN RAISE EXCEPTION 'Saisissez la quantité bonne ou le rebut' USING ERRCODE='22023'; END IF;

 -- De la dernière à la première opération : chacune laisse passer ce que la suivante traite. Le rebut saisi est celui de la dernière.
 FOR op IN SELECT x.* FROM public.production_order_operations x WHERE x.tenant_id=t AND x.order_id=o.id ORDER BY x.position DESC LOOP
  IF first THEN todo:=good; IF op.final THEN RAISE EXCEPTION 'Production déjà déclarée en final : contre-passez d''abord' USING ERRCODE='55000'; END IF;
  ELSE todo:=greatest(passed-op.yield_quantity,0); END IF;
  passed:=op.yield_quantity+op.scrap_quantity+todo+CASE WHEN first THEN scrap ELSE 0 END;
  IF NOT op.final OR todo>0 THEN
   mins:=CASE WHEN _data->'minutes' ? op.id::text THEN qerp_module_internal.pp_nonnegative(_data->'minutes'->>op.id::text,'Minutes')
    ELSE greatest(op.planned_minutes-op.confirmed_minutes,0) END;
   steps:=jsonb_build_array(jsonb_build_object('operation_id',op.id,'yield_quantity',trim_scale(todo)::text,'minutes',trim_scale(mins)::text,'final',true)
    ||CASE WHEN first THEN jsonb_build_object('scrap_quantity',trim_scale(scrap)::text,
      'issue_remaining',coalesce(_data->'issue_remaining','false'::jsonb),'receive',coalesce(_data->'receive','false'::jsonb)) ELSE '{}'::jsonb END)||steps;
  END IF;
  first:=false;
 END LOOP;
 FOR step IN SELECT x.value FROM jsonb_array_elements(steps) WITH ORDINALITY x(value,n) ORDER BY x.n LOOP
  result:=qerp_module_internal.pp_order_before_wip_v382('confirm',step||jsonb_build_object('expected_tenant',t,'id',o.id,'date',_data->>'date',
   'request_id',md5(req::text||(step->>'operation_id'))::uuid));
 END LOOP;
 INSERT INTO public.production_order_requests(tenant_id,actor_id,request_id,payload,response) VALUES (t,actor,req,payload,result);
 RETURN result;
END $fn$;
SELECT qerp_module_internal.patch_function('public.production_order(text,jsonb)',
$o$ IF _action IS NULL OR _action NOT IN ('create'$o$,
$n$ IF _action='finish' THEN RETURN qerp_module_internal.pp_order_finish(_data); END IF;
 IF _action IS NULL OR _action NOT IN ('create'$n$);

-- ─── 7. Pièces jointes de l'ordre ───
SELECT qerp_module_internal.patch_function('public.attachment_doc_info(text,uuid)',
$o$    WHEN 'eam_work_order' THEN$o$,
$n$    WHEN 'production_order' THEN SELECT d.tenant_id, d.status IN ('closed','cancelled') INTO tenant_id, locked FROM public.production_orders d WHERE d.id = _doc_id;
    WHEN 'eam_work_order' THEN$n$);
CREATE FUNCTION qerp_module_internal.pp_attachment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
BEGIN
 IF NEW.doc_type='production_order' AND auth.uid() IS NOT NULL AND (public.company_module_active('Production')
   AND (public.has_permission(auth.uid(),'production.order') OR public.has_permission(auth.uid(),'production.execute'))) IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis pour les pièces jointes d''un ordre de fabrication' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER trg_pp_attachment_guard BEFORE INSERT OR UPDATE ON public.document_attachments
 FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.pp_attachment_guard();
CREATE POLICY "Pièces jointes des ordres de fabrication : module et droit" ON public.document_attachments AS RESTRICTIVE FOR SELECT TO authenticated
 USING (doc_type<>'production_order' OR ((SELECT public.company_module_active('Production')) AND ((SELECT public.has_permission(auth.uid(),'production.read'))
  OR (SELECT public.has_permission(auth.uid(),'production.order')) OR (SELECT public.has_permission(auth.uid(),'production.execute')) OR (SELECT public.has_permission(auth.uid(),'production.close')))));

SELECT public.install_tenant_isolation_triggers();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
