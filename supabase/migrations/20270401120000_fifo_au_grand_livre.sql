-- V572 : Stocks et Grand livre, la méthode FIFO va jusqu'au grand livre (audit 74, lot C ; S2 acceptée le 28/12/2026).
--
-- Avant : les couches et la clôture suivaient FIFO, mais chaque sortie passait au grand livre au coût moyen. La méthode choisie
-- pour la société ne servait à rien : tout article naissait en coût moyen (CMP).
-- Maintenant, pour un article en FIFO :
--   1. la sortie vaut le coût des couches qu'elle consomme, dans le mouvement comme dans l'écriture ;
--   2. la valeur du stock est la somme des couches restantes ;
--   3. transferts, pièces de maintenance, composants de production et retours clients reprennent ce coût.
-- La méthode d'un article est figée dès son premier mouvement. En CMP, rien ne change. Aucun historique n'est réécrit : un article
-- FIFO qui avait déjà bougé retrouve la valeur de ses couches à son prochain mouvement.

-- ─── 1. Choix de la méthode ───
ALTER TABLE public.items ALTER COLUMN valuation_method DROP DEFAULT;
COMMENT ON COLUMN public.items.valuation_method IS 'CMP ou FIFO ; vide à la création = méthode de la société ; figée dès le premier mouvement (V572)';

CREATE FUNCTION public.guard_item_valuation_method() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.valuation_method IS NOT DISTINCT FROM OLD.valuation_method THEN RETURN NEW; END IF; END IF;
  NEW.valuation_method:=upper(coalesce(nullif(btrim(NEW.valuation_method),''),
    (SELECT s.valuation_method FROM public.inventory_settings s WHERE s.tenant_id=NEW.tenant_id),'CMP'));
  IF NEW.valuation_method NOT IN ('CMP','FIFO') THEN
    RAISE EXCEPTION 'Méthode de valorisation inconnue : % (CMP ou FIFO)',NEW.valuation_method USING ERRCODE='QG015'; END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.valuation_method IS DISTINCT FROM upper(OLD.valuation_method)
       AND (OLD.quantity_on_hand<>0 OR EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.item_id=OLD.id)) THEN
      RAISE EXCEPTION 'Article % : la méthode de valorisation ne change plus après le premier mouvement de stock',OLD.code USING ERRCODE='QG015'; END IF;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_item_valuation_method() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_item_valuation_method BEFORE INSERT OR UPDATE OF valuation_method ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.guard_item_valuation_method();

-- La méthode de la société vaut pour les nouveaux articles et pour ceux qui n'ont jamais bougé.
CREATE FUNCTION public.apply_company_valuation_method() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
  IF upper(coalesce(NEW.valuation_method,'')) NOT IN ('CMP','FIFO') THEN
    RAISE EXCEPTION 'Méthode de valorisation inconnue : % (CMP ou FIFO)',NEW.valuation_method USING ERRCODE='QG015'; END IF;
  UPDATE public.items i SET valuation_method=upper(NEW.valuation_method)
   WHERE i.tenant_id=NEW.tenant_id AND i.valuation_method IS DISTINCT FROM upper(NEW.valuation_method) AND i.quantity_on_hand=0
     AND NOT EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.item_id=i.id);
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.apply_company_valuation_method() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_company_valuation_method_insert AFTER INSERT ON public.inventory_settings
  FOR EACH ROW WHEN (NEW.valuation_method<>'CMP') EXECUTE FUNCTION public.apply_company_valuation_method();
CREATE TRIGGER trg_company_valuation_method_update AFTER UPDATE OF valuation_method ON public.inventory_settings
  FOR EACH ROW WHEN (NEW.valuation_method IS DISTINCT FROM OLD.valuation_method) EXECUTE FUNCTION public.apply_company_valuation_method();

-- ─── 2. Couches : ordre certain et coût d'une sortie ───
-- Deux entrées d'une même opération portent la même heure : leur rang d'enregistrement les départage.
ALTER TABLE public.stock_valuation_layers ADD COLUMN posting_seq bigint;
COMMENT ON COLUMN public.stock_valuation_layers.posting_seq IS 'Rang du mouvement d''entrée ; vide avant V572';

-- Coût unitaire qu'aura une sortie : coût moyen en CMP, couches consommées en FIFO. À appeler article verrouillé.
CREATE FUNCTION qerp_module_internal.stock_issue_cost(_tenant uuid,_item uuid,_warehouse uuid,_qty numeric) RETURNS numeric
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $fn$
DECLARE _i public.items%ROWTYPE; _value numeric; _covered numeric;
BEGIN
  SELECT * INTO _i FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_item;
  IF _i.valuation_method IS DISTINCT FROM 'FIFO' OR coalesce(_qty,0)<=0 THEN RETURN coalesce(_i.average_cost,0); END IF;
  SELECT coalesce(sum(x.take*x.cost_in),0),coalesce(sum(x.take),0) INTO _value,_covered FROM (
    SELECT l.cost_in,least(l.qty_remaining,_qty-coalesce(sum(l.qty_remaining) OVER (ORDER BY l.layer_date,l.created_at,l.posting_seq NULLS FIRST,l.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0)) AS take
      FROM public.stock_valuation_layers l
     WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.qty_remaining>0 AND l.warehouse_id IS NOT DISTINCT FROM _warehouse) x WHERE x.take>0;
  RETURN round((_value+(_qty-_covered)*coalesce(_i.average_cost,0))/_qty,6);
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_issue_cost(uuid,uuid,uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;

-- ─── 3. Mouvement : valeur et écriture au coût des couches ───
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$_target numeric; _avg numeric;$o$,
$n$_target numeric; _avg numeric; _fifo boolean; _cost numeric:=0; _layers numeric; _layered numeric;$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$  IF NEW.unit_cost<0 THEN RAISE$o$,
$n$  _fifo:=_item.valuation_method='FIFO';
  IF NEW.unit_cost<0 THEN RAISE$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$qty_remaining,source_type,source_id)
      VALUES(NEW.tenant_id,NEW.item_id,NEW.warehouse_id,NEW.movement_date,_qty,NEW.unit_cost,_qty,NEW.reference_type,NEW.reference_id);$o$,
$n$qty_remaining,source_type,source_id,posting_seq)
      -- V572 : la part qui couvre un stock négatif est déjà sortie, elle ne reste pas en couche.
      VALUES(NEW.tenant_id,NEW.item_id,NEW.warehouse_id,NEW.movement_date,_qty,NEW.unit_cost,_qty-least(_qty,greatest(0,-_available)),NEW.reference_type,NEW.reference_id,NEW.posting_seq);$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$NEW.warehouse_id ORDER BY l.layer_date,l.created_at,l.id FOR UPDATE LOOP$o$,
$n$NEW.warehouse_id ORDER BY l.layer_date,l.created_at,l.posting_seq NULLS FIRST,l.id FOR UPDATE LOOP$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$        _remaining:=_remaining-_take;
$o$,
$n$        _remaining:=_remaining-_take; _cost:=_cost+_take*_layer.cost_in;
$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$      ELSE _book+round(_qty*NEW.unit_cost,2) END;
$o$,
$n$      ELSE _book+round(_qty*NEW.unit_cost,2) END;
    IF _fifo THEN
      -- V572 : la valeur est la somme des couches ; un manque (stock négatif) vaut le dernier coût connu.
      SELECT coalesce(sum(l.qty_remaining*l.cost_in),0),coalesce(sum(l.qty_remaining),0) INTO _layers,_layered FROM public.stock_valuation_layers l
        WHERE l.tenant_id=NEW.tenant_id AND l.item_id=NEW.item_id AND l.qty_remaining>0;
      _target:=round(_layers+(_new_qty-_layered)*_avg,2);
      IF _layered>0 THEN UPDATE public.items SET average_cost=round(_layers/_layered,4) WHERE id=NEW.item_id; END IF;
    END IF;
$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$    IF _target-_book IS DISTINCT FROM sign$o$,
$n$    IF _fifo THEN
      UPDATE public.stock_movements SET book_value=_target-_book,
        unit_cost=CASE WHEN _qty<0 THEN round((_cost+_remaining*_avg)/_abs,6) ELSE unit_cost END WHERE id=NEW.id;
    ELSIF _target-_book IS DISTINCT FROM sign$n$);

-- ─── 4. Transferts : la valeur des couches déplacées ───
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$_layer record;
$o$,
$n$_layer record; _value numeric:=0; _unit numeric; _fifo boolean;
$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$ORDER BY l.layer_date,l.created_at,l.id FOR UPDATE LOOP$o$,
$n$ORDER BY l.layer_date,l.created_at,l.posting_seq NULLS FIRST,l.id FOR UPDATE LOOP$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$source_type,source_id,created_at)$o$,
$n$source_type,source_id,created_at,posting_seq)$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$_layer.source_id,_layer.created_at);
    _remaining:=_remaining-_take;$o$,
$n$_layer.source_id,_layer.created_at,_layer.posting_seq);
    _remaining:=_remaining-_take; _value:=_value+_take*_layer.cost_in;$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$  PERFORM set_config('qerp.stock_transfer_pair',_id::text,true);$o$,
$n$  _fifo:=_i.valuation_method='FIFO';
  _unit:=CASE WHEN _fifo THEN round(_value/_qty,6) ELSE coalesce(_i.average_cost,0) END;
  _value:=CASE WHEN _fifo THEN round(_value,2) ELSE _qty*_unit END;
  PERFORM set_config('qerp.stock_transfer_pair',_id::text,true);$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$created_by,status,reason)
  VALUES(_tenant,_item,'transfer_out',-_qty,coalesce(_i.average_cost,0),_from,_date,'stock_transfer',_id,auth.uid(),'posted',_reason),$o$,
$n$created_by,status,reason,book_value)
  VALUES(_tenant,_item,'transfer_out',-_qty,_unit,_from,_date,'stock_transfer',_id,auth.uid(),'posted',_reason,CASE WHEN _fifo THEN -_value END),$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$'transfer_in',_qty,coalesce(_i.average_cost,0),_to,_date,'stock_transfer',_id,auth.uid(),'posted',_reason);$o$,
$n$'transfer_in',_qty,_unit,_to,_date,'stock_transfer',_id,auth.uid(),'posted',_reason,CASE WHEN _fifo THEN _value END);$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$_from,_to,_qty*coalesce(_i.average_cost,0),_date$o$,
$n$_from,_to,_value,_date$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$'unit_cost',coalesce(_i.average_cost,0))$o$,
$n$'unit_cost',_unit)$n$);

-- ─── 5. Autres modules : même coût que le mouvement (une ligne par fonction, valeur identique en CMP) ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_move_parts(uuid,jsonb,boolean)',
$o$_cost:=coalesce(_item.average_cost,0);$o$,
$n$_cost:=qerp_module_internal.stock_issue_cost(_tenant,_m.item_id,_m.warehouse_id,_qty);$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_issue(production_orders,uuid,numeric,date,uuid)',
$o$SELECT coalesce(i.average_cost,0) INTO cost FROM public.items i WHERE i.tenant_id=_o.tenant_id AND i.id=c.item_id;$o$,
$n$cost:=qerp_module_internal.stock_issue_cost(_o.tenant_id,c.item_id,_o.issue_warehouse_id,_qty);$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_customer_return(uuid,text,date,jsonb,boolean)',
$o$(V42 : coût moyen au jour de la livraison).
      SELECT COALESCE(MAX(unit_cost), 0) INTO _cost$o$,
$n$(V572 : moyenne pondérée si l'article est sorti en plusieurs lignes).
      SELECT COALESCE(CASE WHEN MIN(unit_cost) = MAX(unit_cost) THEN MAX(unit_cost)
                           ELSE round(SUM(ABS(quantity) * unit_cost) / NULLIF(SUM(ABS(quantity)), 0), 6) END, 0) INTO _cost$n$);

-- ─── 6. Valeur du stock en route et par dépôt ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_values_at(uuid,date)',
$o$  ), parts AS ($o$,
$n$  ), layers AS (
    SELECT l.item_id,sum(l.qty_remaining*l.cost_in) AS value FROM public.stock_valuation_layers l
      JOIN public.items x ON x.id=l.item_id AND x.valuation_method='FIFO' JOIN public.warehouses w ON w.id=l.warehouse_id AND w.kind IN ('consolidation','transit')
     WHERE l.tenant_id=_tenant AND l.qty_remaining>0 GROUP BY l.item_id
  ), parts AS ($n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_values_at(uuid,date)',
$o$CASE WHEN t.only THEN i.value ELSE round(t.qty*i.avg_cost,2) END AS value
      FROM i JOIN transit t ON t.item_id=i.id WHERE$o$,
$n$CASE WHEN t.only THEN i.value ELSE round(coalesce(c.value,t.qty*i.avg_cost),2) END AS value
      FROM i JOIN transit t ON t.item_id=i.id LEFT JOIN layers c ON c.item_id=i.id WHERE$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_values_at(uuid,date)',
$o$WHEN t.only THEN i.value ELSE round(t.qty*i.avg_cost,2) END
      FROM i LEFT JOIN transit t ON t.item_id=i.id$o$,
$n$WHEN t.only THEN i.value ELSE round(coalesce(c.value,t.qty*i.avg_cost),2) END
      FROM i LEFT JOIN transit t ON t.item_id=i.id LEFT JOIN layers c ON c.item_id=i.id$n$);

-- Reprise du stock de départ : en FIFO, chaque dépôt garde le coût du fichier ; la contrepartie est la valeur entrée en stock.
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_opening(date,text,jsonb,boolean)',
$o$='GOODS_IN_TRANSIT'),0) AS route
        FROM$o$,
$n$='GOODS_IN_TRANSIT'),0) AS route,
          CASE WHEN (SELECT z.valuation_method FROM public.items z WHERE z.id=x.item_id)='FIFO'
            THEN coalesce(sum(x.value) FILTER (WHERE public.warehouse_stock_role(x.warehouse_id)='GOODS_IN_TRANSIT'),0) END AS route_layers
        FROM$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_opening(date,text,jsonb,boolean)',
$o$CASE WHEN i.route=i.qty THEN i.value ELSE round(i.route*round(i.value/i.qty,4),2) END AS value$o$,
$n$CASE WHEN i.route=i.qty THEN i.value ELSE coalesce(i.route_layers,round(i.route*round(i.value/i.qty,4),2)) END AS value$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_opening(date,text,jsonb,boolean)',
$o$CASE WHEN i.route=0 THEN 0 ELSE round(i.route*round(i.value/i.qty,4),2) END FROM$o$,
$n$CASE WHEN i.route=0 THEN 0 ELSE coalesce(i.route_layers,round(i.route*round(i.value/i.qty,4),2)) END FROM$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_opening(date,text,jsonb,boolean)',
$o$UNION ALL SELECT _entry,_counter.id,0,_total,_label;$o$,
$n$UNION ALL SELECT _entry,_counter.id,0,(SELECT sum((a->>'taken')::numeric) FROM jsonb_array_elements(_accounts) a),_label;$n$);

-- Valeur d'un article dans un dépôt : ses couches en FIFO, quantité × coût moyen en CMP.
CREATE VIEW public.stock_warehouse_layers WITH (security_invoker=true) AS
  SELECT l.tenant_id,l.item_id,l.warehouse_id,sum(l.qty_remaining) AS qty,sum(l.qty_remaining*l.cost_in) AS value
    FROM public.stock_valuation_layers l JOIN public.items i ON i.id=l.item_id AND i.tenant_id=l.tenant_id AND i.valuation_method='FIFO'
   WHERE l.qty_remaining>0 GROUP BY l.tenant_id,l.item_id,l.warehouse_id;
COMMENT ON VIEW public.stock_warehouse_layers IS 'Couches FIFO restantes par article et dépôt (V572)';
REVOKE ALL ON public.stock_warehouse_layers FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.stock_warehouse_layers TO authenticated;

CREATE OR REPLACE VIEW public.stock_valuation_view WITH (security_invoker=on) AS
 WITH located AS (
         SELECT l.tenant_id,
            l.item_id,
            sum(l.quantity_on_hand) AS qty
           FROM item_locations l
          GROUP BY l.tenant_id, l.item_id
        ), quantities AS (
         SELECT l.tenant_id,
            l.item_id,
            l.warehouse_id,
            l.quantity_on_hand
           FROM item_locations l
        UNION ALL
         SELECT i_1.tenant_id,
            i_1.id,
            NULL::uuid AS uuid,
            i_1.quantity_on_hand - COALESCE(l.qty, 0::numeric)
           FROM items i_1
             LEFT JOIN located l ON l.tenant_id = i_1.tenant_id AND l.item_id = i_1.id
          WHERE l.item_id IS NULL OR i_1.quantity_on_hand <> l.qty
        )
 SELECT i.tenant_id,
    i.id AS item_id,
    i.code,
    i.name,
    i.unit,
    q.warehouse_id,
    w.code AS warehouse_code,
    w.name AS warehouse_name,
    q.quantity_on_hand,
    i.average_cost,
    round(COALESCE(y.value + (q.quantity_on_hand - y.qty) * COALESCE(i.average_cost, 0::numeric), q.quantity_on_hand * COALESCE(i.average_cost, 0::numeric)), 2) AS stock_value
   FROM items i
     JOIN quantities q ON q.tenant_id = i.tenant_id AND q.item_id = i.id
     LEFT JOIN warehouses w ON w.id = q.warehouse_id AND w.tenant_id = i.tenant_id
     LEFT JOIN stock_warehouse_layers y ON y.tenant_id = i.tenant_id AND y.item_id = i.id AND y.warehouse_id IS NOT DISTINCT FROM q.warehouse_id
  WHERE i.item_type = 'stock'::text AND (i.status = 'active'::text OR q.quantity_on_hand <> 0::numeric);

CREATE OR REPLACE VIEW public.consolidation_stock WITH (security_invoker=true) AS
 SELECT il.tenant_id,
    w.id AS warehouse_id,
    w.code AS warehouse_code,
    w.name AS warehouse_name,
    w.kind,
    i.id AS item_id,
    i.code AS item_code,
    i.name AS item_name,
    il.quantity_on_hand,
    round(COALESCE(y.value + (il.quantity_on_hand - y.qty) * COALESCE(i.average_cost, 0::numeric), il.quantity_on_hand * COALESCE(i.average_cost, 0::numeric)), 2) AS value
   FROM item_locations il
     JOIN warehouses w ON w.id = il.warehouse_id AND (w.kind = ANY (ARRAY['consolidation'::text, 'transit'::text]))
     JOIN items i ON i.id = il.item_id
     LEFT JOIN stock_warehouse_layers y ON y.tenant_id = i.tenant_id AND y.item_id = i.id AND y.warehouse_id IS NOT DISTINCT FROM il.warehouse_id
  WHERE il.quantity_on_hand <> 0::numeric;

CREATE OR REPLACE VIEW public.stock_by_site WITH (security_invoker=true) AS
 SELECT l.tenant_id,
    w.site_id,
    l.item_id,
    sum(l.quantity_on_hand) AS quantity,
    sum(COALESCE(y.value + (l.quantity_on_hand - y.qty) * COALESCE(i.average_cost, 0::numeric), l.quantity_on_hand * COALESCE(i.average_cost, 0::numeric))) AS value,
    count(DISTINCT l.warehouse_id) AS warehouses
   FROM item_locations l
     JOIN warehouses w ON w.tenant_id = l.tenant_id AND w.id = l.warehouse_id
     JOIN items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
     LEFT JOIN stock_warehouse_layers y ON y.tenant_id = i.tenant_id AND y.item_id = i.id AND y.warehouse_id IS NOT DISTINCT FROM l.warehouse_id
  WHERE l.quantity_on_hand <> 0::numeric
  GROUP BY l.tenant_id, w.site_id, l.item_id;

-- ─── 7. Clôture : même ordre que les mouvements ───
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$    layer_date date,created_at timestamptz,source_type text,source_id uuid) ON COMMIT DROP;
  CREATE TEMP TABLE qerp_inventory_history_transfers$o$,
$n$    layer_date date,created_at timestamptz,source_type text,source_id uuid,seq bigint) ON COMMIT DROP;
  CREATE TEMP TABLE qerp_inventory_history_transfers$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$        AND m.reference_type IS DISTINCT FROM 'stock_transfer'
      GROUP BY$o$,
$n$        AND m.reference_type IS DISTINCT FROM 'stock_transfer'
        -- V572 : une couche qui porte son rang d'enregistrement a un ordre certain.
        AND EXISTS(SELECT 1 FROM public.stock_valuation_layers l WHERE l.tenant_id=_tenant AND l.item_id=_item.id AND l.posting_seq IS NULL
          AND l.layer_date=m.movement_date AND l.created_at=m.created_at)
      GROUP BY$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$m.movement_type='transfer_out') ORDER BY l.layer_date,l.created_at,l.origin,l.id LOOP$o$,
$n$m.movement_type='transfer_out') ORDER BY l.layer_date,l.created_at,l.seq,l.origin,l.id LOOP$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$layers(origin,warehouse,qty,cost,layer_date,created_at,source_type,source_id)
              VALUES$o$,
$n$layers(origin,warehouse,qty,cost,layer_date,created_at,source_type,source_id,seq)
              VALUES$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$_layer.source_type,_layer.source_id);$o$,
$n$_layer.source_type,_layer.source_id,_layer.seq);$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$layers(origin,warehouse,qty,cost,layer_date,created_at,source_type,source_id)
        VALUES$o$,
$n$layers(origin,warehouse,qty,cost,layer_date,created_at,source_type,source_id,seq)
        VALUES$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$_event.event_time,_event.reference_type,_event.reference_id);$o$,
$n$_event.event_time,_event.reference_type,_event.reference_id,_event.posting_seq);$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$_event.warehouse_id ORDER BY l.layer_date,l.created_at,l.origin,l.id LOOP$o$,
$n$_event.warehouse_id ORDER BY l.layer_date,l.created_at,l.seq,l.origin,l.id LOOP$n$);
SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)',
$o$(_qty>0 AND abs(_avg$o$,
$n$(_qty>0 AND _method<>'FIFO' AND abs(_avg$n$);
