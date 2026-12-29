-- V551 : Production et Stocks, l'écart de coût d'un ordre devient une revalorisation de stock datée (audit du 28/12/2026, D1).
--
-- Avant : la clôture d'un ordre changeait items.average_cost sans toucher aux couches et sans laisser de trace datée. La
-- clôture mensuelle des Stocks rejoue l'historique (V166) ; elle ne retrouvait pas ce coût et refusait la clôture.
-- Maintenant :
--   1. stock_revaluations garde chaque changement de valeur sans quantité : article, réception d'origine, montant, date.
--   2. La clôture d'un ordre répartit l'écart sur les couches de cet ordre encore en stock, quel que soit le dépôt. La part
--      des quantités déjà sorties reste en charge.
--   3. inventory_month_end_snapshot rejoue ces revalorisations avec le même calcul.
--   4. Les ordres déjà clôturés sont repris quand rien n'a changé depuis ; sinon ils sont signalés, jamais devinés.

-- ─── 1. Journal des revalorisations (Stocks) ───
CREATE TABLE public.stock_revaluations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
 item_id uuid NOT NULL REFERENCES public.items(id),
 source_type text NOT NULL CHECK (btrim(source_type)<>''),
 source_id uuid NOT NULL,
 amount numeric(22,2) NOT NULL CHECK (amount<>0),
 revaluation_date date NOT NULL,
 reason text NOT NULL CHECK (btrim(reason)<>''),
 journal_entry_id uuid REFERENCES public.journal_entries(id),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE public.stock_revaluations IS 'Changements de valeur du stock sans mouvement de quantité, rejoués par la clôture mensuelle (V551)';
CREATE INDEX stock_revaluations_item ON public.stock_revaluations(tenant_id,item_id,revaluation_date);
ALTER TABLE public.stock_revaluations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.stock_revaluations FOR SELECT TO authenticated USING (tenant_id=public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.stock_revaluations AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_insert ON public.stock_revaluations AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_update ON public.stock_revaluations AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Inventory'))) WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_delete ON public.stock_revaluations AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Inventory')));
REVOKE ALL ON public.stock_revaluations FROM PUBLIC,anon;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.stock_revaluations FROM authenticated;
GRANT SELECT ON public.stock_revaluations TO authenticated;
SELECT public.install_tenant_isolation_triggers();

-- ─── 2. Revaloriser les couches d'une réception ───
-- L'appelant tient déjà lock_inventory_scope. L'heure est prise après le verrou : elle suit tout mouvement déjà appliqué.
CREATE FUNCTION public.revalue_receipt_layers(_tenant uuid,_item uuid,_source_type text,_source_id uuid,_amount numeric,_date date,
 _reason text,_entry uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE i public.items%ROWTYPE; layer_qty numeric; last_day date;
BEGIN
 IF coalesce(_amount,0)=0 THEN RETURN; END IF;
 PERFORM public.assert_fiscal_period_open(_tenant,_date,'INVENTORY');
 SELECT * INTO STRICT i FROM public.items x WHERE x.tenant_id=_tenant AND x.id=_item;
 last_day:=greatest((SELECT max(m.movement_date) FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item AND m.status='posted'),
  (SELECT max(r.revaluation_date) FROM public.stock_revaluations r WHERE r.tenant_id=_tenant AND r.item_id=_item));
 IF _date<last_day THEN
  RAISE EXCEPTION 'Date antérieure au dernier mouvement de stock de % : choisissez le % ou une date suivante',i.code,to_char(last_day,'DD/MM/YYYY')
   USING ERRCODE='22023'; END IF;
 SELECT coalesce(sum(l.qty_remaining),0) INTO layer_qty FROM public.stock_valuation_layers l
 WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.source_type=_source_type AND l.source_id=_source_id AND l.qty_remaining>0;
 IF layer_qty<=0 OR coalesce(i.quantity_on_hand,0)<=0 THEN
  RAISE EXCEPTION 'Aucun stock de cette réception à revaloriser pour %',i.code USING ERRCODE='55000'; END IF;
 IF i.quantity_on_hand*coalesce(i.average_cost,0)+_amount<0 THEN
  RAISE EXCEPTION 'Écart négatif supérieur à la valeur du stock de % : vérifiez les mouvements de l''ordre',i.code USING ERRCODE='22023'; END IF;
 UPDATE public.stock_valuation_layers l SET cost_in=l.cost_in+_amount/layer_qty
 WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.source_type=_source_type AND l.source_id=_source_id AND l.qty_remaining>0;
 UPDATE public.items x SET average_cost=round((x.quantity_on_hand*coalesce(x.average_cost,0)+_amount)/x.quantity_on_hand,4)
 WHERE x.tenant_id=_tenant AND x.id=_item;
 INSERT INTO public.stock_revaluations(tenant_id,item_id,source_type,source_id,amount,revaluation_date,reason,journal_entry_id,created_by,created_at)
 VALUES (_tenant,_item,_source_type,_source_id,_amount,_date,_reason,_entry,auth.uid(),clock_timestamp());
END $fn$;
REVOKE ALL ON FUNCTION public.revalue_receipt_layers(uuid,uuid,text,uuid,numeric,date,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- ─── 3. Clôture d'un ordre ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$   SELECT i.quantity_on_hand,coalesce(i.average_cost,0) INTO on_hand,avg_cost FROM public.items i WHERE i.tenant_id=t AND i.id=o.item_id;
   IF on_hand>0 THEN
    share:=least(on_hand/o.received_quantity,1);
    to_stock:=round(v_variance*share,2);
    IF on_hand*avg_cost+to_stock<0 THEN
     RAISE EXCEPTION 'Écart négatif supérieur à la valeur du stock de l''article : vérifiez les mouvements de l''ordre' USING ERRCODE='22023'; END IF;
    IF to_stock<>0 THEN
     UPDATE public.items i SET average_cost=round((on_hand*avg_cost+to_stock)/on_hand,4) WHERE i.tenant_id=t AND i.id=o.item_id;
$o$,
$n$   -- V551 : seules les quantités de CET ordre encore en stock portent l'écart ; le reste demeure en charge.
   SELECT coalesce(sum(l.qty_remaining),0) INTO on_hand FROM public.stock_valuation_layers l
   WHERE l.tenant_id=t AND l.item_id=o.item_id AND l.source_type='production_order' AND l.source_id=o.id AND l.qty_remaining>0;
   IF on_hand>0 THEN
    share:=least(on_hand/o.received_quantity,1);
    to_stock:=round(v_variance*share,2);
    IF to_stock<>0 THEN
$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$      UPDATE public.journal_entries x SET status='posted',posted_by=actor,posted_at=now() WHERE x.id=entry;
     END IF;
$o$,
$n$      UPDATE public.journal_entries x SET status='posted',posted_by=actor,posted_at=now() WHERE x.id=entry;
     END IF;
     PERFORM public.revalue_receipt_layers(t,o.item_id,'production_order',o.id,to_stock,day,'Écart de coût de l''ordre '||o.number,entry);
$n$);

-- ─── 4. Clôture mensuelle des Stocks : rejouer les revalorisations ───
SELECT qerp_module_internal.patch_function('public.inventory_month_end_snapshot(uuid,date)',
$o$        GROUP BY f.id,f.allocation_date,j.created_at,f.created_at,g.gr_id
$o$,
$n$        GROUP BY f.id,f.allocation_date,j.created_at,f.created_at,g.gr_id
      UNION ALL
      SELECT v.revaluation_date,v.created_at,2,v.id,NULL::text,0::numeric,0::numeric,NULL::uuid,v.source_type,v.source_id,NULL::uuid,v.amount
        FROM public.stock_revaluations v WHERE v.tenant_id=_tenant AND v.item_id=_item.id
$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_snapshot(uuid,date)',
$o$      ELSIF _event.reference_type='stock_transfer' THEN
$o$,
$n$      ELSIF _event.kind=2 THEN
        SELECT coalesce(sum(l.qty),0) INTO _layer_qty FROM pg_temp.qerp_inventory_history_layers l
          WHERE l.source_type=_event.reference_type AND l.source_id=_event.reference_id AND l.qty>0;
        IF _qty<=0 OR _layer_qty<=0 THEN RAISE EXCEPTION 'Clôture refusée : revalorisation sans stock d’origine pour %',_item.code USING ERRCODE='55000'; END IF;
        UPDATE pg_temp.qerp_inventory_history_layers l SET cost=l.cost+_event.amount/_layer_qty
          WHERE l.source_type=_event.reference_type AND l.source_id=_event.reference_id AND l.qty>0;
        _avg:=round((_qty*_avg+_event.amount)/_qty,4);
      ELSIF _event.reference_type='stock_transfer' THEN
$n$);

-- ─── 5. Une écriture d'ordre ou d'en-cours ne se contrepasse pas seule depuis le grand livre ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)',
$o$      ('project_costs', 'journal_entry_id', 'un coût de projet (Projets)')
$o$,
$n$      ('production_orders', 'close_entry_id', 'l''écart de coût d''un ordre de fabrication (Production)'),
      ('production_wip_runs', 'entry_id', 'un en-cours de production (Production)'),
      ('production_wip_runs', 'reversal_entry_id', 'la contre-passation d''un en-cours de production (Production)'),
      ('project_costs', 'journal_entry_id', 'un coût de projet (Projets)')
$n$);

-- ─── 6. Ordres déjà clôturés avec écart ───
-- Repris si l'écart entier est allé au stock et si toutes les quantités de l'ordre y sont encore : le calcul est alors exact.
DO $mig$
DECLARE o record; layer_qty numeric;
BEGIN
 FOR o IN SELECT x.*,i.code AS item_code FROM public.production_orders x JOIN public.items i ON i.id=x.item_id
   WHERE x.status='closed' AND coalesce(x.variance_to_stock,0)<>0 ORDER BY x.closed_at,x.id LOOP
  SELECT coalesce(sum(l.qty_remaining),0) INTO layer_qty FROM public.stock_valuation_layers l
  WHERE l.tenant_id=o.tenant_id AND l.item_id=o.item_id AND l.source_type='production_order' AND l.source_id=o.id AND l.qty_remaining>0;
  IF o.variance_to_stock=o.variance AND layer_qty=o.received_quantity
     AND NOT EXISTS (SELECT 1 FROM public.stock_movements m WHERE m.tenant_id=o.tenant_id AND m.item_id=o.item_id AND m.status='posted'
       AND (m.created_at<=o.closed_at)<>((m.movement_date,m.created_at)<=(o.close_date,o.closed_at))) THEN
   UPDATE public.stock_valuation_layers l SET cost_in=l.cost_in+o.variance_to_stock/layer_qty
   WHERE l.tenant_id=o.tenant_id AND l.item_id=o.item_id AND l.source_type='production_order' AND l.source_id=o.id AND l.qty_remaining>0;
   INSERT INTO public.stock_revaluations(tenant_id,item_id,source_type,source_id,amount,revaluation_date,reason,journal_entry_id,created_by,created_at)
   VALUES (o.tenant_id,o.item_id,'production_order',o.id,o.variance_to_stock,o.close_date,'Écart de coût de l''ordre '||o.number,o.close_entry_id,o.closed_by,o.closed_at);
  ELSE
   RAISE WARNING 'Ordre % (article %) : écart non repris, des quantités ont bougé. La clôture des Stocks restera refusée pour cet article',o.number,o.item_code;
  END IF;
 END LOOP;
END $mig$;
