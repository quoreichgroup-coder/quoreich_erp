-- V815 : corrections de l'audit Production et Maintenance.
-- 1. Production : une seule quantité, celle du stock (deux décimales), arrondie une fois ; la valeur portée par l'ordre est celle
--    du mouvement de stock. Une quantité saisie plus fine que le stock est refusée.
-- 2. Production : un ordre dont les entrées dépassent les coûts est signalé dans l'aperçu de l'en-cours et à la clôture du mois,
--    sans bloquer et sans entrer dans l'écriture.
-- 3. Maintenance : un avoir fournisseur baisse le coût des prestations d'un ordre non clôturé financièrement, à la date de l'avoir.
-- 4. Grand livre : étape « Maintenance » de la clôture du mois, en avertissement, si le module est actif et lisible par l'utilisateur.

-- ---------- 1. Quantités et valeurs de l'ordre ----------
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_stock_quantity(_qty numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF _qty<>round(_qty,2) THEN
  RAISE EXCEPTION 'Quantité % : le stock se suit à deux décimales au plus',trim_scale(_qty) USING ERRCODE='22023'; END IF;
 RETURN _qty;
END $function$;

-- Valeur du mouvement de stock : la seule que l'ordre reprend.
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_movement_value(_movement uuid,_qty numeric,_cost numeric)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT coalesce((SELECT m.total_value FROM public.stock_movements m WHERE m.id=_movement),round(_qty*_cost,2))
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_stock_quantity(numeric),qerp_module_internal.pp_movement_value(uuid,numeric,numeric)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION qerp_module_internal.pp_order_issue(_o production_orders, _component uuid, _qty numeric, _date date, _confirmation uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE c public.production_order_components; cost numeric; val numeric; m uuid;
BEGIN
 SELECT x.* INTO c FROM public.production_order_components x
 WHERE x.tenant_id=_o.tenant_id AND x.order_id=_o.id AND x.id=_component FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Composant absent de l''ordre %',_o.number USING ERRCODE='22023'; END IF;
 PERFORM public.lock_inventory_scope(_o.tenant_id,ARRAY[_o.issue_warehouse_id],ARRAY[c.item_id]);
 cost:=qerp_module_internal.stock_issue_cost(_o.tenant_id,c.item_id,_o.issue_warehouse_id,_qty);
 m:=qerp_module_internal.pp_order_stock(_o,c.item_id,_o.issue_warehouse_id,-_qty,cost,'production_issue',_date);
 val:=qerp_module_internal.pp_movement_value(m,_qty,cost);
 INSERT INTO public.production_order_movements(tenant_id,order_id,kind,component_id,confirmation_id,quantity,unit_cost,value,
  movement_date,stock_movement_id,created_by)
 VALUES (_o.tenant_id,_o.id,'issue',c.id,_confirmation,_qty,cost,val,_date,m,auth.uid());
 UPDATE public.production_order_components x SET issued_quantity=x.issued_quantity+_qty,issued_value=x.issued_value+val WHERE x.id=c.id;
 UPDATE public.production_orders x SET issued_value=x.issued_value+val WHERE x.id=_o.id;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.pp_order_return(_o production_orders, _component uuid, _qty numeric, _date date, _confirmation uuid, _cost numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE c public.production_order_components; cost numeric; val numeric; m uuid; i_code text; rest_q numeric; rest_v numeric;
BEGIN
 SELECT x.* INTO c FROM public.production_order_components x
 WHERE x.tenant_id=_o.tenant_id AND x.order_id=_o.id AND x.id=_component FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Composant absent de l''ordre %',_o.number USING ERRCODE='22023'; END IF;
 rest_q:=c.issued_quantity-c.returned_quantity; rest_v:=c.issued_value-c.returned_value;
 IF _qty>rest_q THEN
  SELECT i.code INTO i_code FROM public.items i WHERE i.tenant_id=_o.tenant_id AND i.id=c.item_id;
  RAISE EXCEPTION 'Article % : retour supérieur à la quantité sortie non retournée (%)',i_code,rest_q
   USING ERRCODE='22023'; END IF;
 cost:=coalesce(_cost,round(rest_v/rest_q,4));
 -- Tout rendu, ou valeur restante dépassée par l'arrondi : le prix solde exactement la sortie, au stock comme sur l'ordre.
 IF _qty=rest_q OR round(_qty*cost,2)>rest_v THEN cost:=round(rest_v/_qty,10); END IF;
 PERFORM public.lock_inventory_scope(_o.tenant_id,ARRAY[_o.issue_warehouse_id],ARRAY[c.item_id]);
 m:=qerp_module_internal.pp_order_stock(_o,c.item_id,_o.issue_warehouse_id,_qty,cost,'production_return',_date);
 -- La borne ne sert qu'aux sorties d'avant V815, gardées à quatre décimales.
 val:=least(qerp_module_internal.pp_movement_value(m,_qty,cost),rest_v);
 INSERT INTO public.production_order_movements(tenant_id,order_id,kind,component_id,confirmation_id,quantity,unit_cost,value,
  movement_date,stock_movement_id,created_by)
 VALUES (_o.tenant_id,_o.id,'return',c.id,_confirmation,_qty,cost,val,_date,m,auth.uid());
 UPDATE public.production_order_components x SET returned_quantity=x.returned_quantity+_qty,returned_value=x.returned_value+val WHERE x.id=c.id;
 UPDATE public.production_orders x SET returned_value=x.returned_value+val WHERE x.id=_o.id;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.pp_order_receive(_o production_orders, _qty numeric, _date date, _confirmation uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE o public.production_orders; s public.production_settings; limit_qty numeric; val numeric; m uuid;
BEGIN
 s:=qerp_module_internal.pp_exec_settings(_o.tenant_id);
 SELECT x.* INTO STRICT o FROM public.production_orders x WHERE x.tenant_id=_o.tenant_id AND x.id=_o.id FOR UPDATE;
 limit_qty:=o.quantity*(1+s.over_receipt_pct/100)-o.received_quantity;
 IF _qty>limit_qty THEN
  RAISE EXCEPTION 'Entrée supérieure au reste autorisé (%) : ajustez la tolérance dans les paramètres si nécessaire',greatest(limit_qty,0)
   USING ERRCODE='22023'; END IF;
 PERFORM public.lock_inventory_scope(o.tenant_id,ARRAY[o.receipt_warehouse_id],ARRAY[o.item_id]);
 m:=qerp_module_internal.pp_order_stock(o,o.item_id,o.receipt_warehouse_id,_qty,o.planned_unit_cost,'production_receipt',_date);
 val:=qerp_module_internal.pp_movement_value(m,_qty,o.planned_unit_cost);
 INSERT INTO public.production_order_movements(tenant_id,order_id,kind,confirmation_id,quantity,unit_cost,value,movement_date,stock_movement_id,created_by)
 VALUES (o.tenant_id,o.id,'receipt',_confirmation,_qty,o.planned_unit_cost,val,_date,m,auth.uid());
 UPDATE public.production_orders x SET received_quantity=x.received_quantity+_qty,received_value=x.received_value+val WHERE x.id=o.id;
 PERFORM qerp_module_internal.pp_order_log(o.tenant_id,o.id,'receive',jsonb_build_object('date',_date,'quantity',_qty));
END $function$;

-- ---------- 2. En-cours négatif ----------
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_wip_balances(_tenant uuid, _date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT coalesce(jsonb_agg(jsonb_build_object('order_id',w.id,'number',w.number,'item_id',w.item_id,'item_code',w.item_code,
   'item_name',w.item_name,'status',w.status,'issued',w.issued,'returned',w.returned,'activity',w.activity,'received',w.received,
   'value',w.value) ORDER BY w.number),'[]'::jsonb)
 FROM (
  SELECT o.id,o.number,o.item_id,i.code AS item_code,i.name AS item_name,o.status,m.issued,m.returned,c.activity,m.received,
   round(m.issued-m.returned+c.activity-m.received,2) AS value
  FROM public.production_orders o
  JOIN public.items i ON i.tenant_id=o.tenant_id AND i.id=o.item_id
  CROSS JOIN LATERAL (SELECT
     coalesce(sum(x.value) FILTER (WHERE x.kind='issue'),0) AS issued,
     coalesce(sum(x.value) FILTER (WHERE x.kind='return'),0) AS returned,
     coalesce(sum(CASE x.kind WHEN 'receipt' THEN x.value ELSE -x.value END) FILTER (WHERE x.kind IN ('receipt','receipt_return')),0) AS received
    FROM public.production_order_movements x WHERE x.tenant_id=o.tenant_id AND x.order_id=o.id AND x.movement_date<=_date) m
  CROSS JOIN LATERAL (SELECT coalesce(sum(x.activity_value),0) AS activity
    FROM public.production_order_confirmations x WHERE x.tenant_id=o.tenant_id AND x.order_id=o.id AND x.confirmation_date<=_date) c
  WHERE o.tenant_id=_tenant AND o.status IN ('released','completed','closed')
    AND (o.status<>'closed' OR o.close_date>_date)
 ) w
 WHERE w.value<>0
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.pp_wip_rows(_tenant uuid, _date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT coalesce(jsonb_agg(r ORDER BY r->>'number'),'[]'::jsonb)
 FROM jsonb_array_elements(qerp_module_internal.pp_wip_balances(_tenant,_date)) r WHERE (r->>'value')::numeric>0
$function$;

-- Sous une unité de monnaie, c'est l'arrondi des entrées partielles, pas un coût manquant.
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_wip_anomalies(_tenant uuid, _date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT coalesce(jsonb_agg(r ORDER BY r->>'number'),'[]'::jsonb)
 FROM jsonb_array_elements(qerp_module_internal.pp_wip_balances(_tenant,_date)) r WHERE (r->>'value')::numeric<=-1
$function$;

-- ---------- 3. Avoirs fournisseur d'une ligne de prestation ----------
-- L'avoir se répartit au prorata des lignes de la facture. L'avoir d'un retour de marchandise ne touche que les lignes des commandes retournées.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_service_credits(_line uuid)
 RETURNS TABLE(credit_date date, created_at timestamptz, amount numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT c.credit_date,c.created_at,round(il.net_amount*c.subtotal/ai.subtotal,2)
    FROM public.ap_invoice_lines il
    JOIN public.ap_invoices ai ON ai.id=il.invoice_id
    JOIN public.ap_credit_notes c ON c.tenant_id=ai.tenant_id AND c.invoice_id=ai.id
   WHERE il.id=_line AND ai.subtotal>0
     AND (c.supplier_return_id IS NULL OR EXISTS (SELECT 1 FROM public.supplier_return_lines l
       WHERE l.return_id=c.supplier_return_id AND l.po_line_id=il.po_line_id))
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_wip_balances(uuid,date),qerp_module_internal.pp_wip_anomalies(uuid,date),
 qerp_module_internal.eam_service_credits(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Remplacements contrôlés : chaque ancre doit paraître exactement le nombre de fois attendu.
DO $mig$
DECLARE p record; f regprocedure; d text; n integer;
BEGIN
 FOR p IN SELECT * FROM (VALUES
  -- Coût de l'annulation d'entrée inchangé ; seule la valeur suit le mouvement.
  (1,'qerp_module_internal.pp_order_unreceive(production_orders,uuid,date,text,uuid)',
   $a$ val:=round(r.quantity*cost,4);$a$,
   $b$$b$,1),
  (2,'qerp_module_internal.pp_order_unreceive(production_orders,uuid,date,text,uuid)',
   $a$ PERFORM set_config('qerp.pp_batches','',true);$a$,
   $b$ PERFORM set_config('qerp.pp_batches','',true);
 val:=qerp_module_internal.pp_movement_value(m,r.quantity,cost);$b$,1),
  -- Ordre créé ou modifié, entrée en stock : quantité saisie au pas du stock.
  (3,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$qty:=qerp_module_internal.pp_quantity(_data->>'quantity');$a$,
   $b$qty:=qerp_module_internal.pp_stock_quantity(qerp_module_internal.pp_quantity(_data->>'quantity'));$b$,3),
  -- Besoin d'un composant : arrondi une fois, ici. Un besoin infime reste visible au plus petit pas du stock.
  (4,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$round(l.quantity*qty/b.base_quantity,9)$a$,
   $b$greatest(round(l.quantity*qty/b.base_quantity,2),0.01)$b$,2),
  (5,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$trim_scale(x.planned_quantity-x.issued_quantity+x.returned_quantity)::text$a$,
   $b$trim_scale(round(x.planned_quantity-x.issued_quantity+x.returned_quantity,2))::text$b$,1),
  (6,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$AND x.planned_quantity-x.issued_quantity+x.returned_quantity>0;$a$,
   $b$AND round(x.planned_quantity-x.issued_quantity+x.returned_quantity,2)>0;$b$,1),
  (7,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$qty:=qerp_module_internal.pp_quantity(line->>'quantity');$a$,
   $b$qty:=qerp_module_internal.pp_stock_quantity(qerp_module_internal.pp_quantity(line->>'quantity'));$b$,1),
  (8,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$  IF op.final THEN RAISE EXCEPTION 'Opération % déjà confirmée en final$a$,
   $b$  -- À la dernière opération, la quantité bonne entre en stock et le total consomme les composants.
  IF NOT EXISTS (SELECT 1 FROM public.production_order_operations x WHERE x.tenant_id=t AND x.order_id=o.id AND x.position>op.position) THEN
   PERFORM qerp_module_internal.pp_stock_quantity(yield_q),qerp_module_internal.pp_stock_quantity(scrap_q); END IF;
  IF op.final THEN RAISE EXCEPTION 'Opération % déjà confirmée en final$b$,1),
  -- Consommation automatique : besoin cumulé arrondi, moins ce que les confirmations précédentes ont déjà appelé.
  (9,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$qty:=round(c.planned_quantity/o.quantity*(yield_q+scrap_q),9);$a$,
   $b$qty:=round(c.planned_quantity/o.quantity*(op.yield_quantity+op.scrap_quantity+yield_q+scrap_q),2)
     -round(c.planned_quantity/o.quantity*(op.yield_quantity+op.scrap_quantity),2);$b$,1),
  (10,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$(op.yield_quantity+op.scrap_quantity+yield_q+scrap_q),9)-c.issued_quantity+c.returned_quantity;$a$,
   $b$(op.yield_quantity+op.scrap_quantity+yield_q+scrap_q)-c.issued_quantity+c.returned_quantity,2);$b$,1),
  (11,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$qty:=op.yield_quantity+yield_q-(SELECT x.received_quantity FROM public.production_orders x WHERE x.id=o.id);$a$,
   $b$qty:=trunc(op.yield_quantity+yield_q-(SELECT x.received_quantity FROM public.production_orders x WHERE x.id=o.id),2);$b$,1),
  -- Contre-passation : chaque sortie revient à sa propre valeur, pas à un prix arrondi.
  (12,'qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
   $a$SELECT x.component_id,x.quantity,x.unit_cost FROM public.production_order_movements x$a$,
   $b$SELECT x.component_id,x.quantity,round(x.value/x.quantity,10) AS unit_cost FROM public.production_order_movements x$b$,1),
  -- 2. Aperçu de l'en-cours : ordres négatifs à part.
  (13,'qerp_module_internal.pp_order_before_conversion_v383(text,jsonb)',
   $a$   'posted',EXISTS(SELECT FROM public.production_wip_runs x$a$,
   $b$   'anomalies',qerp_module_internal.pp_wip_anomalies(t,day),
   'posted',EXISTS(SELECT FROM public.production_wip_runs x$b$,1),
  (14,'public.production_close_issues(text)',
   $a$ SELECT x.* INTO run FROM public.production_wip_runs x$a$,
   $b$ -- En-cours négatif : signalé, jamais bloquant ; il se corrige sur l'ordre ou se solde à sa clôture.
 SELECT count(*),string_agg(r->>'number',', ' ORDER BY r->>'number') INTO n,names FROM jsonb_array_elements(qerp_module_internal.pp_wip_anomalies(t,last)) r;
 IF n>0 THEN RETURN QUERY SELECT 'WIP_NEGATIVE'::text,'ordres entrés en stock pour plus que leurs coûts (sorties ou confirmations manquantes ?) : '
   ||CASE WHEN sees THEN left(names,200) ELSE n::text END,n,CASE mode WHEN 'block' THEN 'warning' ELSE mode END; END IF;
 SELECT x.* INTO run FROM public.production_wip_runs x$b$,1),
  -- 3. Coût des prestations net des avoirs (la jointure d'abord : chaque étape doit rester valide). « service_credits » garde la trace de ce qui est déduit, aussi dans le coût figé.
  (16,'qerp_module_internal.eam_order_costs(uuid,uuid)',
   $a$    SELECT coalesce(sum(il.net_amount),0) AS amount FROM req$a$,
   $b$    SELECT coalesce(sum(il.net_amount-k.credited),0) AS amount,coalesce(sum(k.credited),0) AS credited FROM req$b$,1),
  (15,'qerp_module_internal.eam_order_costs(uuid,uuid)',
   $a$    WHERE req.service_id IS NOT NULL AND ai.approval_status='approved'$a$,
   $b$    CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount),0) AS credited FROM qerp_module_internal.eam_service_credits(il.id) r) k
    WHERE req.service_id IS NOT NULL AND ai.approval_status='approved'$b$,1),
  (17,'qerp_module_internal.eam_order_costs(uuid,uuid)',
   $a$    'committed',(SELECT amount FROM committed),$a$,
   $b$    'committed',(SELECT amount FROM committed),
    'service_credits',(SELECT credited FROM svc_actual),$b$,1),
  -- Coûts datés : l'avoir compte à sa date. Ordre clôturé financièrement : seulement ce que son coût figé a déjà déduit.
  (19,'qerp_module_internal.eam_dated_costs(uuid,date,date)',
   $a$AND ai.approval_status='approved' AND ai.invoice_date BETWEEN _from AND _to$a$,
   $b$AND ai.approval_status='approved' AND ai.invoice_date BETWEEN _from AND _to
  UNION ALL
  SELECT w.equipment_id,0,0,0,-k.amount
    FROM public.eam_order_requisitions x
    JOIN public.eam_work_orders w ON w.tenant_id=x.tenant_id AND w.id=x.work_order_id AND w.status<>'cancelled'
    JOIN public.po_lines pl ON pl.requisition_line_id=x.requisition_line_id
    JOIN public.purchase_orders po ON po.id=pl.po_id AND po.tenant_id=_tenant AND po.status NOT IN ('cancelled','rejected')
    JOIN public.ap_invoice_lines il ON il.po_line_id=pl.id
    JOIN public.ap_invoices ai ON ai.id=il.invoice_id AND ai.tenant_id=_tenant AND ai.approval_status='approved'
    CROSS JOIN LATERAL qerp_module_internal.eam_service_credits(il.id) k
   WHERE x.tenant_id=_tenant AND x.service_id IS NOT NULL AND k.credit_date BETWEEN _from AND _to
     AND (w.financially_closed_at IS NULL OR (w.financial_costs ? 'service_credits' AND k.created_at<=w.financially_closed_at))$b$,1),
  -- 4. Clôture du mois. Coûts masqués à qui n'a pas accès à la Maintenance (D-D) : pour lui, l'étape est absente.
  (18,'public.gl_close_checklist(text)',
   $a$  -- 14. Production (V552)$a$,
   $b$  -- 17. Maintenance (V815) : pièces et temps du mois sans écriture ou d'un autre montant ; avertissement seulement.
  IF public.company_module_active('Maintenance') AND public.can_access_alert_module('Maintenance') THEN
    SELECT count(DISTINCT r.order_id), string_agg(DISTINCT r.order_number, ', ' ORDER BY r.order_number) INTO _n, _txt
      FROM public.maintenance_gl_reconciliation(_from, _to) r
     WHERE r.reason IN ('no_entry', 'amount_differs', 'labour_awaiting_close')
        OR (r.reason = 'no_rate' AND COALESCE((SELECT s.post_labour_cost FROM public.eam_settings s WHERE s.tenant_id = _tenant), false));
    RETURN QUERY SELECT 17, 'MAINTENANCE'::text, 'Coûts de maintenance au grand livre'::text,
      CASE WHEN _n = 0 THEN 'pass' ELSE 'warning' END, false, _n,
      CASE WHEN _n = 0 THEN 'Les pièces et les temps de la période sont au grand livre, ou écartés par les réglages.'
           ELSE format('%s ordre(s) dont des pièces ou des temps manquent au grand livre : %s. Grand livre → Contrôle → Concordance.', _n, left(_txt, 200)) END;
  END IF;

  -- 14. Production (V552)$b$,1)
 ) x(ord,fn,old,new,times) ORDER BY x.ord LOOP
  f:=p.fn::regprocedure; d:=pg_get_functiondef(f); n:=(length(d)-length(replace(d,p.old,'')))/length(p.old);
  IF n<>p.times THEN RAISE EXCEPTION 'V815 : ancre % de % trouvée % fois, % attendue(s)',p.ord,p.fn,n,p.times; END IF;
  EXECUTE replace(d,p.old,p.new);
 END LOOP;
END $mig$;

-- Besoins des ordres encore ouverts, au pas du stock. Les sorties déjà faites ne changent pas.
UPDATE public.production_order_components c SET planned_quantity=greatest(round(c.planned_quantity,2),0.01)
 FROM public.production_orders o
 WHERE o.tenant_id=c.tenant_id AND o.id=c.order_id AND o.status IN ('created','released') AND c.planned_quantity<>greatest(round(c.planned_quantity,2),0.01);
