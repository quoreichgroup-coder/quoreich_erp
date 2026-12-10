-- V166: depot quantities, traceable transfers, landed costs and reproducible month-end inventory.
-- Public module-activation wrappers (V161/V163) retain their OIDs, ACLs and guards.
-- No historical snapshot is rewritten. An unexplained opening balance is never guessed.

CREATE FUNCTION public.lock_inventory_scope(_tenant uuid, _warehouses uuid[], _items uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _id uuid;
BEGIN
  FOR _id IN SELECT DISTINCT w.id FROM public.warehouses w
    WHERE w.tenant_id=_tenant AND w.id=ANY(_warehouses) ORDER BY w.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('inventory-campaign:'||_id::text,0));
  END LOOP;
  PERFORM i.id FROM public.items i WHERE i.tenant_id=_tenant AND i.id=ANY(_items) ORDER BY i.id FOR UPDATE;
END $$;
REVOKE ALL ON FUNCTION public.lock_inventory_scope(uuid,uuid[],uuid[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.apply_stock_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  _settings public.inventory_settings%ROWTYPE;
  _item public.items%ROWTYPE;
  _qty numeric:=coalesce(NEW.quantity,0); _abs numeric:=abs(_qty);
  _available numeric; _new_qty numeric; _remaining numeric; _take numeric; _layer record;
  _paired boolean:=NEW.reference_type='stock_transfer' AND NEW.reference_id::text=
    current_setting('qerp.stock_transfer_pair',true);
BEGIN
  IF NEW.status<>'posted' OR _qty=0 THEN RETURN NEW; END IF;
  SELECT * INTO _settings FROM public.inventory_settings s WHERE s.tenant_id=NEW.tenant_id;
  SELECT * INTO _item FROM public.items i WHERE i.id=NEW.item_id AND i.tenant_id=NEW.tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='QG015'; END IF;
  IF NEW.unit_cost<0 THEN RAISE EXCEPTION 'Le coût unitaire ne peut pas être négatif' USING ERRCODE='QG015'; END IF;
  IF NEW.warehouse_id IS NULL THEN
    SELECT _item.quantity_on_hand-coalesce(sum(l.quantity_on_hand),0) INTO _available
      FROM public.item_locations l WHERE l.tenant_id=NEW.tenant_id AND l.item_id=NEW.item_id;
  ELSE
    SELECT coalesce(sum(l.quantity_on_hand),0) INTO _available FROM public.item_locations l
      WHERE l.tenant_id=NEW.tenant_id AND l.item_id=NEW.item_id AND l.warehouse_id=NEW.warehouse_id;
  END IF;
  IF _qty<0 AND NOT coalesce(_settings.negative_stock_allowed,false)
     AND (_item.quantity_on_hand<_abs OR _available<_abs) THEN
    RAISE EXCEPTION 'Stock insuffisant pour % dans le dépôt choisi (disponible=%, demandé=%)',_item.code,_available,_abs
      USING ERRCODE='QG015';
  END IF;
  IF NOT coalesce(_paired,false) THEN
    IF _qty>0 THEN
      _new_qty:=_item.quantity_on_hand+_qty;
      IF _new_qty>0 THEN
        UPDATE public.items SET average_cost=round((_item.quantity_on_hand*coalesce(_item.average_cost,0)+_qty*NEW.unit_cost)/_new_qty,4)
          WHERE id=NEW.item_id;
      END IF;
      -- Zero-cost receipts still carry their quantity and age into FIFO.
      INSERT INTO public.stock_valuation_layers(tenant_id,item_id,warehouse_id,layer_date,qty_in,cost_in,qty_remaining,source_type,source_id)
      VALUES(NEW.tenant_id,NEW.item_id,NEW.warehouse_id,NEW.movement_date,_qty,NEW.unit_cost,_qty,NEW.reference_type,NEW.reference_id);
    ELSE
      _remaining:=_abs;
      FOR _layer IN SELECT l.* FROM public.stock_valuation_layers l
        WHERE l.tenant_id=NEW.tenant_id AND l.item_id=NEW.item_id AND l.qty_remaining>0
          AND l.warehouse_id IS NOT DISTINCT FROM NEW.warehouse_id ORDER BY l.layer_date,l.created_at,l.id FOR UPDATE LOOP
        EXIT WHEN _remaining<=0;
        _take:=least(_remaining,_layer.qty_remaining);
        UPDATE public.stock_valuation_layers SET qty_remaining=qty_remaining-_take WHERE id=_layer.id;
        _remaining:=_remaining-_take;
      END LOOP;
    END IF;
    UPDATE public.items SET quantity_on_hand=quantity_on_hand+_qty WHERE id=NEW.item_id;
  END IF;
  IF NEW.warehouse_id IS NOT NULL THEN
    INSERT INTO public.item_locations(tenant_id,item_id,warehouse_id,quantity_on_hand)
    VALUES(NEW.tenant_id,NEW.item_id,NEW.warehouse_id,_qty)
    ON CONFLICT(item_id,warehouse_id) DO UPDATE SET quantity_on_hand=public.item_locations.quantity_on_hand+excluded.quantity_on_hand,updated_at=now();
  END IF;
  IF coalesce(_settings.low_stock_alerts_enabled,true) AND EXISTS(SELECT 1 FROM public.items i WHERE i.id=NEW.item_id
    AND i.quantity_on_hand<=coalesce(nullif(i.safety_stock,0),i.reorder_level,0)
    AND coalesce(nullif(i.safety_stock,0),i.reorder_level,0)>0) THEN
    PERFORM public.notify_inventory(NEW.tenant_id,'warning','Stock bas — '||_item.code,
      'Article '||_item.name||' sous le seuil de réapprovisionnement.',NEW.item_id::text);
  END IF;
  RETURN NEW;
END $$;

-- Both public transfer paths use this owner-only primitive. A transfer never changes global CMP,
-- FIFO value, layer dates or receipt provenance; the two movement legs share one real identifier.
CREATE FUNCTION public.inventory_transfer_pair(_tenant uuid,_item uuid,_from uuid,_to uuid,_qty numeric,_date date,_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  _i public.items%ROWTYPE; _available numeric; _remaining numeric:=_qty; _take numeric; _layer record;
  _id uuid:=gen_random_uuid(); _entry uuid; _previous text:=current_setting('qerp.stock_transfer_pair',true);
BEGIN
  IF _qty IS NULL OR _qty<=0 OR _qty>=10000000000000000 OR _from IS NULL OR _to IS NULL OR _from=_to THEN
    RAISE EXCEPTION 'Choisir deux dépôts différents et une quantité transférée positive' USING ERRCODE='QG015'; END IF;
  PERFORM public.lock_inventory_scope(_tenant,ARRAY[_from,_to],ARRAY[_item]);
  _i:=public.stock_item_of_tenant(_tenant,_item,_from);
  PERFORM public.stock_item_of_tenant(_tenant,_item,_to);
  IF EXISTS(SELECT 1 FROM public.inventory_campaigns c WHERE c.tenant_id=_tenant AND c.warehouse_id IN (_from,_to)
    AND c.state IN ('counting','submitted')) THEN
    RAISE EXCEPTION 'Dépôt gelé par une campagne d’inventaire' USING ERRCODE='55000'; END IF;
  SELECT coalesce(sum(l.quantity_on_hand),0) INTO _available FROM public.item_locations l
    WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.warehouse_id=_from;
  IF _available<_qty THEN RAISE EXCEPTION 'Stock insuffisant dans le dépôt source (disponible=%, demandé=%)',_available,_qty
    USING ERRCODE='QG015'; END IF;
  PERFORM public.assert_fiscal_period_open(_tenant,_date,'INVENTORY');
  FOR _layer IN SELECT l.* FROM public.stock_valuation_layers l
    WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.warehouse_id=_from AND l.qty_remaining>0
    ORDER BY l.layer_date,l.created_at,l.id FOR UPDATE LOOP
    EXIT WHEN _remaining<=0;
    _take:=least(_remaining,_layer.qty_remaining);
    UPDATE public.stock_valuation_layers SET qty_remaining=qty_remaining-_take WHERE id=_layer.id;
    INSERT INTO public.stock_valuation_layers(tenant_id,item_id,warehouse_id,layer_date,qty_in,cost_in,qty_remaining,source_type,source_id,created_at)
    VALUES(_tenant,_item,_to,_layer.layer_date,_take,_layer.cost_in,_take,_layer.source_type,_layer.source_id,_layer.created_at);
    _remaining:=_remaining-_take;
  END LOOP;
  IF _remaining>0 THEN RAISE EXCEPTION 'Transfert refusé : historique des couches de stock incomplet ; rapprochez le stock du dépôt'
    USING ERRCODE='55000'; END IF;
  PERFORM set_config('qerp.stock_transfer_pair',_id::text,true);
  INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
    reference_type,reference_id,created_by,status,reason)
  VALUES(_tenant,_item,'transfer_out',-_qty,coalesce(_i.average_cost,0),_from,_date,'stock_transfer',_id,auth.uid(),'posted',_reason),
        (_tenant,_item,'transfer_in',_qty,coalesce(_i.average_cost,0),_to,_date,'stock_transfer',_id,auth.uid(),'posted',_reason);
  PERFORM set_config('qerp.stock_transfer_pair',coalesce(_previous,''),true);
  _entry:=public.stock_reclass_entry(_tenant,_item,_from,_to,_qty*coalesce(_i.average_cost,0),_date,'Transfert de stock');
  IF _entry IS NOT NULL THEN
    UPDATE public.stock_movements SET journal_entry_id=_entry WHERE tenant_id=_tenant AND reference_type='stock_transfer' AND reference_id=_id;
  END IF;
  RETURN jsonb_build_object('id',_id,'entry_id',_entry,'unit_cost',coalesce(_i.average_cost,0));
END $$;
REVOKE ALL ON FUNCTION public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE UNIQUE INDEX stock_transfer_leg_unique ON public.stock_movements(reference_id,movement_type) WHERE reference_type='stock_transfer';
ALTER TABLE public.stock_movements ADD CONSTRAINT stock_transfer_reference_required CHECK(reference_type IS DISTINCT FROM 'stock_transfer' OR reference_id IS NOT NULL);

CREATE OR REPLACE FUNCTION qerp_module_internal.transfer_stock(_item_id uuid,_from_wh uuid,_to_wh uuid,_qty numeric,_notes text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.has_inventory_perm(auth.uid(),'transfer') THEN
    RAISE EXCEPTION 'Droit insuffisant : transfert de stock' USING ERRCODE='42501'; END IF;
  PERFORM public.inventory_transfer_pair(_tenant,_item_id,_from_wh,_to_wh,_qty,CURRENT_DATE,nullif(btrim(coalesce(_notes,'')),''));
  PERFORM public.notify_inventory(_tenant,'info','Transfert stock',_qty||' unités déplacées',_item_id::text);
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.create_stock_adjustment(_item_id uuid,_warehouse_id uuid,_quantity numeric,
  _unit_cost numeric,_movement_date date,_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _i public.items%ROWTYPE;
  _required boolean; _cost numeric; _id uuid:=gen_random_uuid();
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.adjust') THEN
    RAISE EXCEPTION 'Droit insuffisant : ajustement de stock' USING ERRCODE='42501'; END IF;
  SELECT s.adjustment_reason_required INTO _required FROM public.inventory_settings s WHERE s.tenant_id=_tenant;
  IF coalesce(_required,true) AND coalesce(btrim(_reason),'')='' THEN
    RAISE EXCEPTION 'Motif de l''ajustement obligatoire' USING ERRCODE='QG015'; END IF;
  IF _quantity IS NULL OR _quantity=0 OR abs(_quantity)>=10000000000000000 THEN
    RAISE EXCEPTION 'Quantité d''ajustement nulle ou invalide' USING ERRCODE='QG015'; END IF;
  PERFORM public.lock_inventory_scope(_tenant,ARRAY[_warehouse_id],ARRAY[_item_id]);
  _i:=public.stock_item_of_tenant(_tenant,_item_id,_warehouse_id);
  _cost:=CASE WHEN _quantity<0 OR coalesce(_unit_cost,0)<=0 THEN coalesce(_i.average_cost,0) ELSE _unit_cost END;
  INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
    reference_type,created_by,status,reason)
  VALUES(_id,_tenant,_item_id,'adjustment',_quantity,_cost,_warehouse_id,coalesce(_movement_date,CURRENT_DATE),
    'adjustment',auth.uid(),'posted',nullif(btrim(coalesce(_reason,'')),''));
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.post_inventory_count(_count_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _c public.inventory_counts%ROWTYPE;
  _line record; _expected numeric; _variance numeric; _located numeric;
BEGIN
  IF NOT public.has_inventory_perm(auth.uid(),'post_count') THEN RAISE EXCEPTION 'Droit insuffisant : valider les inventaires' USING ERRCODE='42501'; END IF;
  SELECT c.* INTO _c FROM public.inventory_counts c WHERE c.id=_count_id AND c.tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventaire introuvable dans la société active' USING ERRCODE='QG015'; END IF;
  IF _c.status<>'draft' THEN RAISE EXCEPTION 'Inventaire déjà validé' USING ERRCODE='QG015'; END IF;
  IF EXISTS(SELECT 1 FROM public.inventory_count_lines l WHERE l.count_id=_count_id GROUP BY l.item_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Un article ne peut figurer qu’une fois dans un inventaire' USING ERRCODE='QG015'; END IF;
  PERFORM public.lock_inventory_scope(_tenant,ARRAY[_c.warehouse_id],ARRAY(SELECT l.item_id FROM public.inventory_count_lines l WHERE l.count_id=_count_id));
  FOR _line IN SELECT l.id,l.item_id,l.counted_qty,i.quantity_on_hand,i.average_cost FROM public.inventory_count_lines l
    JOIN public.items i ON i.id=l.item_id AND i.tenant_id=_tenant WHERE l.count_id=_count_id ORDER BY i.id LOOP
    IF _line.counted_qty<0 OR _line.counted_qty>=10000000000000000 THEN
      RAISE EXCEPTION 'La quantité comptée doit être positive ou nulle' USING ERRCODE='QG015'; END IF;
    SELECT coalesce(sum(l.quantity_on_hand),0) INTO _located FROM public.item_locations l WHERE l.tenant_id=_tenant AND l.item_id=_line.item_id;
    IF _c.warehouse_id IS NULL THEN _expected:=_line.quantity_on_hand;
    ELSE
      SELECT coalesce(sum(l.quantity_on_hand),0) INTO _expected FROM public.item_locations l
        WHERE l.tenant_id=_tenant AND l.item_id=_line.item_id AND l.warehouse_id=_c.warehouse_id;
    END IF;
    _variance:=_line.counted_qty-_expected;
    IF _variance>0 AND _c.warehouse_id IS NOT NULL AND _line.quantity_on_hand>_located THEN
      RAISE EXCEPTION 'Le stock global n’est pas entièrement affecté aux dépôts : rapprochez-le avant de valider l’inventaire' USING ERRCODE='55000'; END IF;
    UPDATE public.inventory_count_lines SET expected_qty=_expected,unit_cost=coalesce(_line.average_cost,0) WHERE id=_line.id;
    IF _variance<>0 THEN
      INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,reference_type,reference_id,created_by,status,reason)
      VALUES(_tenant,_line.item_id,'adjustment',_variance,coalesce(_line.average_cost,0),_c.warehouse_id,'inventory_count',_count_id,auth.uid(),'posted','Inventaire '||_c.count_number);
    END IF;
  END LOOP;
  UPDATE public.inventory_counts SET status='posted',posted_by=auth.uid(),posted_at=now() WHERE id=_count_id;
  PERFORM public.notify_inventory(_tenant,'success','Inventaire validé',_c.count_number,_count_id::text);
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.import_file_transit_transfer(_file uuid, _stage text, _date date DEFAULT CURRENT_DATE)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _f public.import_files%ROWTYPE;
  _from uuid; _to uuid;
  _l record; _qty numeric; _avg numeric; _entry uuid; _n integer := 0; _value numeric := 0; _pair jsonb;
BEGIN
  IF NOT (public.has_permission(auth.uid(), 'procurement.import') OR public.has_permission(auth.uid(), 'inventory.transfer')) THEN
    RAISE EXCEPTION 'Droit insuffisant : dossiers d''importation ou transferts de stock' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _f FROM public.import_files WHERE id = _file AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dossier introuvable dans la société active' USING ERRCODE = 'QG033'; END IF;
  IF _stage NOT IN ('ship', 'deliver') THEN RAISE EXCEPTION 'Étape de transfert inconnue : %', _stage USING ERRCODE = 'QG033'; END IF;
  _date := COALESCE(_date, CURRENT_DATE);
  IF _stage = 'ship' THEN _to := _f.transit_warehouse_id; ELSE _from := _f.transit_warehouse_id; _to := _f.destination_warehouse_id; END IF;
  IF _to IS NULL OR (_stage = 'deliver' AND _from IS NULL) THEN
    RAISE EXCEPTION 'Dossier % : renseignez les dépôts de transit et de destination', _f.file_number USING ERRCODE = 'QG033';
  END IF;

  -- One file may span several depots/items: acquire all depot locks before the first article.
  PERFORM public.lock_inventory_scope(_tenant,
    ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id=_tenant),
    ARRAY(SELECT DISTINCT pl.item_id FROM public.import_file_orders o JOIN public.po_lines pl ON pl.po_id=o.po_id
      WHERE o.import_file_id=_file AND pl.item_id IS NOT NULL
      UNION SELECT t.item_id FROM public.import_file_transfers t WHERE t.import_file_id=_file AND t.tenant_id=_tenant));

  FOR _l IN
    -- Expédition : reçu dans un dépôt de consolidation (ou celui du dossier) − déjà expédié ; arrivée : expédié − déjà arrivé.
    SELECT x.item_id, x.from_wh, sum(x.qty) AS qty FROM (
      SELECT COALESCE(gl.item_id, pl.item_id) AS item_id, gr.warehouse_id AS from_wh, gl.quantity_received AS qty
        FROM public.import_file_orders o
        JOIN public.goods_receipts gr ON gr.po_id = o.po_id AND gr.status = 'completed'
        JOIN public.gr_lines gl ON gl.gr_id = gr.id
        JOIN public.po_lines pl ON pl.id = gl.po_line_id
        JOIN public.warehouses w ON w.id = gr.warehouse_id AND w.kind = 'consolidation'
       WHERE _stage = 'ship' AND o.import_file_id = _file AND o.role = 'goods' AND COALESCE(gl.item_id, pl.item_id) IS NOT NULL
      UNION ALL
      SELECT t.item_id, t.from_warehouse_id, -t.quantity FROM public.import_file_transfers t WHERE _stage = 'ship' AND t.import_file_id = _file AND t.stage = 'ship'
      UNION ALL
      SELECT t.item_id, _from, t.quantity FROM public.import_file_transfers t WHERE _stage = 'deliver' AND t.import_file_id = _file AND t.stage = 'ship'
      UNION ALL
      SELECT t.item_id, _from, -t.quantity FROM public.import_file_transfers t WHERE _stage = 'deliver' AND t.import_file_id = _file AND t.stage = 'deliver'
    ) x GROUP BY x.item_id, x.from_wh HAVING sum(x.qty) > 0
  LOOP
    PERFORM public.lock_inventory_scope(_tenant, ARRAY[_l.from_wh,_to], ARRAY[_l.item_id]);
    -- Jamais plus que ce qui est réellement dans le dépôt de départ.
    _qty := least(_l.qty, COALESCE((SELECT il.quantity_on_hand FROM public.item_locations il WHERE il.item_id = _l.item_id AND il.warehouse_id = _l.from_wh), 0));
    CONTINUE WHEN _qty <= 0;
    _pair := public.inventory_transfer_pair(_tenant,_l.item_id,_l.from_wh,_to,_qty,_date,'Transit '||_f.file_number);
    _avg := (_pair->>'unit_cost')::numeric;
    _entry := (_pair->>'entry_id')::uuid;
    INSERT INTO public.import_file_transfers(id,tenant_id,import_file_id,stage,item_id,from_warehouse_id,to_warehouse_id,quantity,unit_cost,transfer_date,journal_entry_id)
    VALUES((_pair->>'id')::uuid,_tenant,_file,_stage,_l.item_id,_l.from_wh,_to,_qty,_avg,_date,_entry);
    _n := _n + 1; _value := _value + _qty * _avg;
  END LOOP;
  IF _n = 0 THEN
    RAISE EXCEPTION 'Dossier % : rien à %', _f.file_number,
      CASE _stage WHEN 'ship' THEN 'expédier (aucune marchandise reçue en dépôt de consolidation non encore expédiée)' ELSE 'réceptionner (rien en transit pour ce dossier)' END
      USING ERRCODE = 'QG033';
  END IF;
  RETURN jsonb_build_object('lines', _n, 'value', round(_value, 2));
END $$;

-- Keep the existing stock/expense split and GL compensation. Only traceable remaining receipt
-- layers receive the capitalized stock share, including layers moved to another depot.
CREATE FUNCTION public.capitalize_inventory_receipt_layers(_tenant uuid,_file uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _allocation record; _qty numeric;
BEGIN
  FOR _allocation IN SELECT a.item_id,g.gr_id,sum(a.to_stock) AS amount
    FROM public.import_file_allocations a JOIN public.gr_lines g ON g.id=a.gr_line_id
    WHERE a.tenant_id=_tenant AND a.import_file_id=_file GROUP BY a.item_id,g.gr_id HAVING sum(a.to_stock)>0 LOOP
    SELECT coalesce(sum(l.qty_remaining),0) INTO _qty FROM public.stock_valuation_layers l
      WHERE l.tenant_id=_tenant AND l.item_id=_allocation.item_id AND l.source_type='goods_receipt'
        AND l.source_id=_allocation.gr_id AND l.qty_remaining>0;
    IF _qty<=0 THEN RAISE EXCEPTION 'Frais refusés : historique des couches de réception incomplet ; rapprochez le stock avant de capitaliser les frais'
      USING ERRCODE='55000'; END IF;
    UPDATE public.stock_valuation_layers l SET cost_in=l.cost_in+_allocation.amount/_qty
      WHERE l.tenant_id=_tenant AND l.item_id=_allocation.item_id AND l.source_type='goods_receipt'
        AND l.source_id=_allocation.gr_id AND l.qty_remaining>0;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.capitalize_inventory_receipt_layers(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE VIEW public.stock_valuation_view WITH(security_invoker=on) AS
WITH located AS (
  SELECT l.tenant_id,l.item_id,sum(l.quantity_on_hand) AS qty FROM public.item_locations l GROUP BY l.tenant_id,l.item_id
), quantities AS (
  SELECT l.tenant_id,l.item_id,l.warehouse_id,l.quantity_on_hand FROM public.item_locations l
  UNION ALL
  SELECT i.tenant_id,i.id,NULL::uuid,i.quantity_on_hand-coalesce(l.qty,0)
    FROM public.items i LEFT JOIN located l ON l.tenant_id=i.tenant_id AND l.item_id=i.id
    WHERE l.item_id IS NULL OR i.quantity_on_hand<>l.qty
)
SELECT i.tenant_id,i.id AS item_id,i.code,i.name,i.unit,q.warehouse_id,w.code AS warehouse_code,w.name AS warehouse_name,
  q.quantity_on_hand,i.average_cost,round(q.quantity_on_hand*coalesce(i.average_cost,0),2) AS stock_value
FROM public.items i JOIN quantities q ON q.tenant_id=i.tenant_id AND q.item_id=i.id
LEFT JOIN public.warehouses w ON w.id=q.warehouse_id AND w.tenant_id=i.tenant_id
WHERE i.item_type='stock' AND i.status='active';

CREATE OR REPLACE VIEW public.inventory_kpis_view WITH(security_invoker=on) AS
SELECT i.tenant_id,count(*) AS active_items,
  count(*) FILTER(WHERE coalesce(i.reorder_level,0)>0 AND i.quantity_on_hand<=i.reorder_level) AS low_stock_items,
  count(*) FILTER(WHERE i.quantity_on_hand<=0) AS out_of_stock_items,
  round(coalesce(sum(i.quantity_on_hand*i.average_cost),0),2) AS total_stock_value
FROM public.items i WHERE i.item_type='stock' AND i.status='active' GROUP BY i.tenant_id;

CREATE OR REPLACE VIEW public.inventory_valuation_by_category_view WITH(security_invoker=on) AS
WITH stock AS (
  SELECT i.* FROM public.items i WHERE i.item_type='stock' AND i.status='active'
), fifo AS (
  SELECT i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie') AS category,sum(l.qty_remaining*l.cost_in) AS value
  FROM stock i LEFT JOIN public.stock_valuation_layers l ON l.item_id=i.id AND l.tenant_id=i.tenant_id
  GROUP BY i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie')
), cmp AS (
  SELECT i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie') AS category,count(*) AS items_count,
    sum(i.quantity_on_hand) AS total_qty,sum(i.quantity_on_hand*coalesce(i.average_cost,i.unit_cost,0)) AS value
  FROM stock i GROUP BY i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie')
)
SELECT a.tenant_id,a.category,a.items_count,a.total_qty,coalesce(f.value,0) AS fifo_value,a.value AS avg_cost_value,
  coalesce(f.value,0)-a.value AS variance FROM cmp a LEFT JOIN fifo f ON f.tenant_id=a.tenant_id AND f.category=a.category;

CREATE OR REPLACE VIEW public.stock_aging_view WITH(security_invoker=on) AS
SELECT l.tenant_id,CASE WHEN CURRENT_DATE-l.layer_date<=30 THEN '0-30 jours' WHEN CURRENT_DATE-l.layer_date<=60 THEN '31-60 jours'
  WHEN CURRENT_DATE-l.layer_date<=90 THEN '61-90 jours' ELSE '90+ jours' END AS age_bucket,
  sum(l.qty_remaining*l.cost_in) AS stock_value,sum(l.qty_remaining) AS qty_remaining,count(DISTINCT l.item_id) AS items_count
FROM public.stock_valuation_layers l JOIN public.items i ON i.id=l.item_id AND i.tenant_id=l.tenant_id
WHERE l.qty_remaining>0 AND i.item_type='stock' AND i.status='active'
GROUP BY l.tenant_id,CASE WHEN CURRENT_DATE-l.layer_date<=30 THEN '0-30 jours' WHEN CURRENT_DATE-l.layer_date<=60 THEN '31-60 jours'
  WHEN CURRENT_DATE-l.layer_date<=90 THEN '61-90 jours' ELSE '90+ jours' END;

CREATE OR REPLACE VIEW public.low_stock_alerts_view WITH(security_invoker=on) AS
SELECT i.tenant_id,i.id AS item_id,i.code,i.name,i.unit,i.quantity_on_hand,coalesce(i.reorder_level,0) AS threshold,
  coalesce(i.reorder_level,0)-i.quantity_on_hand AS gap,coalesce(i.safety_stock,0) AS safety_stock,
  i.quantity_on_hand<=coalesce(i.safety_stock,0) AND coalesce(i.safety_stock,0)>0 AS below_safety
FROM public.items i WHERE i.item_type='stock' AND i.status='active' AND coalesce(i.reorder_level,0)>0 AND i.quantity_on_hand<=i.reorder_level;

-- Replay recorded movements and dated, capitalized receipt costs. Current item/layer totals are
-- consistency checks, never substituted for a historical closing balance. Refuse unknown history.
CREATE FUNCTION public.inventory_month_end_snapshot(_tenant uuid,_as_of date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  _item record; _event record; _layer record; _qty numeric; _avg numeric; _remaining numeric; _take numeric; _layer_qty numeric;
  _closing_qty numeric; _closing_value numeric; _value numeric; _method text; _currency text;
  _lines jsonb:='[]'; _type text;
BEGIN
  SELECT t.currency INTO _currency FROM public.tenants t WHERE t.id=_tenant;
  IF coalesce(btrim(_currency),'')='' THEN RAISE EXCEPTION 'Clôture refusée : devise de la société non renseignée' USING ERRCODE='55000'; END IF;
  DROP TABLE IF EXISTS pg_temp.qerp_inventory_history_layers;
  DROP TABLE IF EXISTS pg_temp.qerp_inventory_history_transfers;
  CREATE TEMP TABLE qerp_inventory_history_layers(id uuid DEFAULT gen_random_uuid(),origin uuid,warehouse uuid,qty numeric,cost numeric,
    layer_date date,created_at timestamptz,source_type text,source_id uuid) ON COMMIT DROP;
  CREATE TEMP TABLE qerp_inventory_history_transfers(pair uuid,origin uuid,qty numeric,cost numeric,layer_date date,
    created_at timestamptz,source_type text,source_id uuid) ON COMMIT DROP;
  FOR _item IN SELECT i.*,s.valuation_method AS default_method FROM public.items i
    LEFT JOIN public.inventory_settings s ON s.tenant_id=i.tenant_id WHERE i.tenant_id=_tenant AND i.item_type='stock' ORDER BY i.id LOOP
    _method:=upper(coalesce(nullif(_item.valuation_method,''),_item.default_method,'CMP'));
    IF _method NOT IN ('CMP','FIFO') THEN RAISE EXCEPTION 'Clôture refusée : méthode de valorisation inconnue pour %',_item.code USING ERRCODE='55000'; END IF;
    IF coalesce((SELECT sum(m.quantity) FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'),0)
      IS DISTINCT FROM _item.quantity_on_hand THEN
      RAISE EXCEPTION 'Clôture refusée : historique des quantités incomplet pour % ; rapprochez le solde d’ouverture',_item.code USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'
      AND m.movement_type IN ('transfer_out','transfer_in') AND (m.reference_type IS DISTINCT FROM 'stock_transfer' OR m.reference_id IS NULL)) THEN
      RAISE EXCEPTION 'Clôture refusée : historique des transferts sans paire traçable pour %',_item.code USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted' AND m.reference_type='stock_transfer'
      GROUP BY m.reference_id HAVING count(*)<>2 OR count(DISTINCT m.movement_date)<>1 OR sum(m.quantity)<>0
        OR count(*) FILTER(WHERE m.movement_type='transfer_in')<>1 OR count(*) FILTER(WHERE m.movement_type='transfer_out')<>1) THEN
      RAISE EXCEPTION 'Clôture refusée : historique de transfert incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'
      GROUP BY m.movement_date,m.created_at HAVING count(DISTINCT m.reference_id) FILTER(WHERE m.reference_type='stock_transfer')>1
        OR (bool_or(m.quantity<0 AND m.reference_type IS DISTINCT FROM 'stock_transfer') AND bool_or(m.quantity>0))) THEN
      RAISE EXCEPTION 'Clôture refusée : ordre de l’historique des mouvements indéterminé pour %',_item.code USING ERRCODE='55000'; END IF;
    -- Original FIFO layer UUIDs and movement UUIDs have independent orders. Equal-time receipts
    -- with different costs/provenance cannot be replayed causally from movement UUIDs, even when
    -- later consumption emptied every current layer and the final reconciliation appears valid.
    IF _method='FIFO' AND EXISTS(SELECT 1 FROM public.stock_movements m
      WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted' AND m.quantity>0
        AND m.reference_type IS DISTINCT FROM 'stock_transfer'
      GROUP BY m.movement_date,m.created_at HAVING count(DISTINCT m.unit_cost)>1
        OR count(DISTINCT ROW(m.reference_type,m.reference_id))>1) THEN
      RAISE EXCEPTION 'Clôture refusée : historique FIFO ambigu pour % ; plusieurs entrées ont la même date et heure sans ordre de coût ou de réception démontrable',_item.code
        USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id
      WHERE a.tenant_id=_tenant AND a.item_id=_item.id AND a.to_stock>0 AND f.status IN ('allocated','closed')
        AND (f.allocation_date IS NULL OR (f.allocation_entry_id IS NULL AND EXISTS(SELECT 1 FROM public.stock_movements m
          WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted' AND m.movement_date=f.allocation_date)))) THEN
      RAISE EXCEPTION 'Clôture refusée : date ou ordre de l’historique des frais indéterminé pour %',_item.code USING ERRCODE='55000'; END IF;
    TRUNCATE pg_temp.qerp_inventory_history_layers,pg_temp.qerp_inventory_history_transfers;
    _qty:=0; _avg:=0; _closing_qty:=0; _closing_value:=0;
    FOR _event IN
      SELECT m.movement_date AS event_date,m.created_at AS event_time,0 AS kind,m.id,m.movement_type,m.quantity,m.unit_cost,
        m.warehouse_id,m.reference_type,m.reference_id,NULL::uuid AS receipt_id,0::numeric AS amount
        FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'
      UNION ALL
      SELECT f.allocation_date,coalesce(j.created_at,f.created_at),1,f.id,NULL::text,0::numeric,0::numeric,NULL::uuid,NULL::text,NULL::uuid,g.gr_id,sum(a.to_stock)
        FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id JOIN public.gr_lines g ON g.id=a.gr_line_id
        LEFT JOIN public.journal_entries j ON j.id=f.allocation_entry_id AND j.tenant_id=_tenant
        WHERE a.tenant_id=_tenant AND a.item_id=_item.id AND a.to_stock>0 AND f.status IN ('allocated','closed')
        GROUP BY f.id,f.allocation_date,j.created_at,f.created_at,g.gr_id
      ORDER BY event_date,event_time,kind,id,receipt_id
    LOOP
      IF _event.kind=1 THEN
        IF _qty<=0 THEN RAISE EXCEPTION 'Clôture refusée : historique des frais sans quantité en stock pour %',_item.code USING ERRCODE='55000'; END IF;
        SELECT coalesce(sum(l.qty),0) INTO _layer_qty FROM pg_temp.qerp_inventory_history_layers l
          WHERE l.source_type='goods_receipt' AND l.source_id=_event.receipt_id AND l.qty>0;
        IF _layer_qty<=0 THEN RAISE EXCEPTION 'Clôture refusée : historique des couches de frais incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
        UPDATE pg_temp.qerp_inventory_history_layers l SET cost=l.cost+_event.amount/_layer_qty
          WHERE l.source_type='goods_receipt' AND l.source_id=_event.receipt_id AND l.qty>0;
        _avg:=round((_qty*_avg+_event.amount)/_qty,4);
      ELSIF _event.reference_type='stock_transfer' THEN
        -- UUID order is not a causal order between the two legs of one inserted pair. Replay
        -- the pair once, from its real source, whichever leg is encountered first.
        IF NOT EXISTS(SELECT 1 FROM pg_temp.qerp_inventory_history_transfers t WHERE t.pair=_event.reference_id) THEN
          _remaining:=abs(_event.quantity);
          FOR _layer IN SELECT l.* FROM pg_temp.qerp_inventory_history_layers l WHERE l.qty>0 AND l.warehouse IS NOT DISTINCT FROM
            (SELECT m.warehouse_id FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.reference_type='stock_transfer'
              AND m.reference_id=_event.reference_id AND m.movement_type='transfer_out') ORDER BY l.layer_date,l.created_at,l.origin,l.id LOOP
            EXIT WHEN _remaining<=0;
            _take:=least(_remaining,_layer.qty);
            UPDATE pg_temp.qerp_inventory_history_layers SET qty=qty-_take WHERE id=_layer.id;
            INSERT INTO pg_temp.qerp_inventory_history_layers(origin,warehouse,qty,cost,layer_date,created_at,source_type,source_id)
              VALUES(_layer.origin,(SELECT m.warehouse_id FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id
                AND m.reference_type='stock_transfer' AND m.reference_id=_event.reference_id AND m.movement_type='transfer_in'),
                _take,_layer.cost,_layer.layer_date,_layer.created_at,_layer.source_type,_layer.source_id);
            _remaining:=_remaining-_take;
          END LOOP;
          IF _remaining>0 THEN RAISE EXCEPTION 'Clôture refusée : historique des couches transférées incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
          INSERT INTO pg_temp.qerp_inventory_history_transfers(pair) VALUES(_event.reference_id);
        END IF;
      ELSIF _event.quantity>0 THEN
        IF _event.unit_cost IS NULL OR _event.unit_cost<0 THEN
          RAISE EXCEPTION 'Clôture refusée : historique des coûts incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
        _avg:=round((_qty*_avg+_event.quantity*_event.unit_cost)/(_qty+_event.quantity),4);
        _qty:=_qty+_event.quantity;
        INSERT INTO pg_temp.qerp_inventory_history_layers(origin,warehouse,qty,cost,layer_date,created_at,source_type,source_id)
        VALUES(_event.id,_event.warehouse_id,_event.quantity,_event.unit_cost,_event.event_date,_event.event_time,_event.reference_type,_event.reference_id);
      ELSIF _event.quantity<0 THEN
        IF _qty+_event.quantity<0 THEN RAISE EXCEPTION 'Clôture refusée : historique de stock négatif non reconstructible pour %',_item.code USING ERRCODE='55000'; END IF;
        _remaining:=-_event.quantity;
        FOR _layer IN SELECT l.* FROM pg_temp.qerp_inventory_history_layers l WHERE l.qty>0
          AND l.warehouse IS NOT DISTINCT FROM _event.warehouse_id ORDER BY l.layer_date,l.created_at,l.origin,l.id LOOP
          EXIT WHEN _remaining<=0;
          _take:=least(_remaining,_layer.qty);
          UPDATE pg_temp.qerp_inventory_history_layers SET qty=qty-_take WHERE id=_layer.id;
          _remaining:=_remaining-_take;
        END LOOP;
        IF _remaining>0 THEN RAISE EXCEPTION 'Clôture refusée : historique des quantités par dépôt incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
        _qty:=_qty+_event.quantity;
      END IF;
      IF _event.event_date<=_as_of THEN
        _closing_qty:=_qty;
        IF _method='FIFO' THEN SELECT coalesce(sum(l.qty*l.cost),0) INTO _closing_value FROM pg_temp.qerp_inventory_history_layers l;
        ELSE _closing_value:=_qty*_avg; END IF;
      END IF;
    END LOOP;
    IF _qty IS DISTINCT FROM _item.quantity_on_hand OR (_qty>0 AND abs(_avg-coalesce(_item.average_cost,0))>0.0001) THEN
      RAISE EXCEPTION 'Clôture refusée : historique des coûts ou des quantités non rapproché pour %',_item.code USING ERRCODE='55000'; END IF;
    -- A plausible CMP is insufficient when old FIFO layers lost their age, receipt provenance,
    -- depot or capitalized cost. Reconcile the whole remaining layer distribution as well.
    IF EXISTS(
      WITH actual AS (
        SELECT l.warehouse_id AS warehouse,l.layer_date,l.source_type,l.source_id,round(l.cost_in,12) AS cost,sum(l.qty_remaining) AS qty
        FROM public.stock_valuation_layers l WHERE l.tenant_id=_tenant AND l.item_id=_item.id AND l.qty_remaining>0
        GROUP BY l.warehouse_id,l.layer_date,l.source_type,l.source_id,round(l.cost_in,12)
      ), replay AS (
        SELECT l.warehouse,l.layer_date,l.source_type,l.source_id,round(l.cost,12) AS cost,sum(l.qty) AS qty
        FROM pg_temp.qerp_inventory_history_layers l WHERE l.qty>0
        GROUP BY l.warehouse,l.layer_date,l.source_type,l.source_id,round(l.cost,12)
      )
      SELECT 1 FROM actual a FULL JOIN replay r ON a.warehouse IS NOT DISTINCT FROM r.warehouse AND a.layer_date=r.layer_date
        AND a.source_type IS NOT DISTINCT FROM r.source_type AND a.source_id IS NOT DISTINCT FROM r.source_id AND a.cost=r.cost
      WHERE a.qty IS DISTINCT FROM r.qty
    ) THEN RAISE EXCEPTION 'Clôture refusée : historique des couches, âges ou frais non rapproché pour %',_item.code USING ERRCODE='55000'; END IF;
    IF _closing_qty<>0 THEN
      _lines:=_lines||jsonb_build_array(jsonb_build_object('item_id',_item.id,'code',_item.code,'name',_item.name,'category',_item.category,
        'unit',_item.unit,'qty',trim_scale(_closing_qty),'unit_cost',round(_closing_value/_closing_qty,4),'value',round(_closing_value,2)));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('currency',_currency,'basis','month_end_movement_history','as_of',_as_of,'lines',_lines);
END $$;
REVOKE ALL ON FUNCTION public.inventory_month_end_snapshot(uuid,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION qerp_module_internal.close_inventory_period(_period text)
RETURNS public.inventory_period_closes LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _existing public.inventory_period_closes; _row public.inventory_period_closes;
  _as_of date; _snapshot jsonb; _qty numeric; _value numeric; _count integer;
BEGIN
  IF _tenant IS NULL OR NOT (public.has_inventory_perm(auth.uid(),'close') OR public.has_permission(auth.uid(),'periods.close')) THEN
    RAISE EXCEPTION 'Droit insuffisant : clôture des stocks' USING ERRCODE='42501'; END IF;
  IF _period IS NULL OR _period!~'^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Période invalide : format AAAA-MM attendu' USING ERRCODE='22023'; END IF;
  _as_of:=(to_date(_period||'-01','YYYY-MM-DD')+interval '1 month - 1 day')::date;
  -- Same order as V140: every depot first, then articles. It also serializes concurrent closes.
  PERFORM public.lock_inventory_scope(_tenant,ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id=_tenant),
    ARRAY(SELECT i.id FROM public.items i WHERE i.tenant_id=_tenant));
  SELECT c.* INTO _existing FROM public.inventory_period_closes c WHERE c.tenant_id=_tenant AND c.period=_period;
  IF FOUND THEN
    INSERT INTO public.inventory_role_audit(tenant_id,target_user_id,role,action,performed_by,comment)
      VALUES(_tenant,auth.uid(),'inventory_controller','period_close_idempotent',auth.uid(),_period);
    RETURN _existing;
  END IF;
  _snapshot:=public.inventory_month_end_snapshot(_tenant,_as_of);
  SELECT coalesce(sum((l->>'qty')::numeric),0),coalesce(sum((l->>'value')::numeric),0),count(*) INTO _qty,_value,_count
    FROM jsonb_array_elements(_snapshot->'lines') l;
  INSERT INTO public.inventory_period_closes(tenant_id,period,closed_by,total_value,total_qty,items_count,snapshot)
    VALUES(_tenant,_period,auth.uid(),_value,_qty,_count,_snapshot) RETURNING * INTO _row;
  PERFORM public.fiscal_period_set(_tenant,_period,'INVENTORY',true);
  INSERT INTO public.inventory_role_audit(tenant_id,target_user_id,role,action,performed_by,comment)
    VALUES(_tenant,auth.uid(),'inventory_controller','period_close',auth.uid(),_period);
  RETURN _row;
END $$;

-- New helpers are never entry points. Existing public functions still enforce active modules.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION qerp_module_internal.allocate_import_costs(_file uuid, _date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _f public.import_files%ROWTYPE;
  _c record;
  _basis text;
  _total numeric;
  _sum numeric;
  _entry uuid;
  _permanent boolean;
  _stock numeric := 0;
  _expense numeric := 0;
  _i record;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'procurement.import') THEN
    RAISE EXCEPTION 'Droit insuffisant : gérer les dossiers d''importation' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _f FROM public.import_files WHERE id = _file AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dossier introuvable dans la société active' USING ERRCODE = 'QG032'; END IF;
  IF _f.status IN ('allocated', 'closed') THEN RAISE EXCEPTION 'Dossier % : frais déjà répartis', _f.file_number USING ERRCODE = 'QG032'; END IF;
  PERFORM public.lock_inventory_scope(_tenant,
    ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id=_tenant),
    ARRAY(SELECT DISTINCT COALESCE(gl.item_id,pl.item_id) FROM public.import_file_orders o
      JOIN public.goods_receipts g ON g.po_id=o.po_id AND g.status='completed'
      JOIN public.gr_lines gl ON gl.gr_id=g.id JOIN public.po_lines pl ON pl.id=gl.po_line_id
      WHERE o.import_file_id=_file));
  _date := COALESCE(_date, CURRENT_DATE);
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'INVENTORY');

  DROP TABLE IF EXISTS _imp_lines;
  CREATE TEMP TABLE _imp_lines ON COMMIT DROP AS SELECT * FROM public.import_file_received_lines(_file);
  IF NOT EXISTS (SELECT 1 FROM _imp_lines) THEN
    RAISE EXCEPTION 'Dossier % : aucune réception validée sur ses commandes, rien à répartir', _f.file_number USING ERRCODE = 'QG032';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.import_file_costs ic JOIN public.landed_cost_types t ON t.id = ic.cost_type_id
                  WHERE ic.import_file_id = _file AND t.capitalize AND NOT ic.is_estimate) THEN
    RAISE EXCEPTION 'Dossier % : aucun frais réel incorporable au coût du stock (les estimations ne se répartissent pas)', _f.file_number USING ERRCODE = 'QG032';
  END IF;

  PERFORM set_config('qerp.import_allocation', 'on', true);
  FOR _c IN SELECT ic.*, t.allocation_basis AS type_basis, t.label AS type_label FROM public.import_file_costs ic
              JOIN public.landed_cost_types t ON t.id = ic.cost_type_id
             WHERE ic.import_file_id = _file AND t.capitalize AND NOT ic.is_estimate ORDER BY ic.created_at, ic.id LOOP
    _basis := COALESCE(_c.allocation_basis, _c.type_basis);
    SELECT sum(CASE _basis WHEN 'value' THEN value WHEN 'quantity' THEN quantity WHEN 'weight' THEN weight ELSE volume END) INTO _total FROM _imp_lines;
    IF COALESCE(_total, 0) <= 0 THEN
      RAISE EXCEPTION 'Frais « % » : base « % » nulle sur les lignes reçues (renseignez le poids ou le volume des articles, ou changez de base)',
        _c.type_label, _basis USING ERRCODE = 'QG032';
    END IF;
    INSERT INTO public.import_file_allocations (tenant_id, import_file_id, cost_id, gr_line_id, item_id, basis, basis_value, allocated)
    SELECT _tenant, _file, _c.id, l.gr_line_id, l.item_id, _basis, b.v, round(_c.amount * b.v / _total, 2)
      FROM _imp_lines l CROSS JOIN LATERAL (SELECT CASE _basis WHEN 'value' THEN l.value WHEN 'quantity' THEN l.quantity WHEN 'weight' THEN l.weight ELSE l.volume END AS v) b
     WHERE b.v > 0;
    -- L'arrondi va à la plus grosse ligne : la somme répartie est exactement le frais.
    SELECT sum(allocated) INTO _sum FROM public.import_file_allocations WHERE cost_id = _c.id;
    UPDATE public.import_file_allocations SET allocated = allocated + (_c.amount - _sum)
     WHERE id = (SELECT id FROM public.import_file_allocations WHERE cost_id = _c.id ORDER BY basis_value DESC, id LIMIT 1);
  END LOOP;

  -- Part en stock (au prorata du stock restant de l'article) et part déjà consommée (reste en charges).
  FOR _i IN SELECT a.item_id, sum(a.allocated) AS share,
                   (SELECT sum(l.quantity) FROM _imp_lines l WHERE l.item_id = a.item_id) AS received,
                   it.quantity_on_hand AS on_hand, it.average_cost AS avg_cost
              FROM public.import_file_allocations a LEFT JOIN public.items it ON it.id = a.item_id
             WHERE a.import_file_id = _file GROUP BY a.item_id, it.quantity_on_hand, it.average_cost LOOP
    IF _i.item_id IS NULL OR COALESCE(_i.on_hand, 0) <= 0 THEN
      UPDATE public.import_file_allocations SET to_expense = allocated, to_stock = 0 WHERE import_file_id = _file AND item_id IS NOT DISTINCT FROM _i.item_id;
    ELSE
      UPDATE public.import_file_allocations
         SET to_stock = round(allocated * least(_i.on_hand / NULLIF(_i.received, 0), 1), 2),
             to_expense = allocated - round(allocated * least(_i.on_hand / NULLIF(_i.received, 0), 1), 2)
       WHERE import_file_id = _file AND item_id = _i.item_id;
      UPDATE public.items
         SET average_cost = round((_i.on_hand * COALESCE(_i.avg_cost, 0)
                                   + (SELECT sum(to_stock) FROM public.import_file_allocations WHERE import_file_id = _file AND item_id = _i.item_id)) / _i.on_hand, 4)
       WHERE id = _i.item_id;
    END IF;
  END LOOP;
  PERFORM public.capitalize_inventory_receipt_layers(_tenant,_file);
  SELECT COALESCE(sum(to_stock), 0), COALESCE(sum(to_expense), 0) INTO _stock, _expense FROM public.import_file_allocations WHERE import_file_id = _file;

  SELECT COALESCE(s.auto_je_on_movement, false) INTO _permanent FROM public.inventory_settings s WHERE s.tenant_id = _tenant;
  IF COALESCE(_permanent, false) AND _stock > 0 THEN
    _entry := gen_random_uuid();
    INSERT INTO public.journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by)
    VALUES (_entry, _tenant, 'JE-IMP-' || to_char(_date, 'YYYYMMDD') || '-' || substr(_entry::text, 1, 8), _date,
            'Frais d''approche du dossier ' || _f.file_number || ' incorporés au stock', 'landed_cost', 'draft', auth.uid());
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    SELECT _entry, public.require_posting_account(_tenant, 'INVENTORY', public.item_account_set(a.item_id)), sum(a.to_stock), 0, 'Stock — frais d''approche ' || _f.file_number
      FROM public.import_file_allocations a WHERE a.import_file_id = _file AND a.to_stock > 0 GROUP BY 2;
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    SELECT _entry, public.require_posting_account(_tenant, 'STOCK_VARIATION', public.item_account_set(a.item_id)), 0, sum(a.to_stock), 'Variation de stock — frais d''approche ' || _f.file_number
      FROM public.import_file_allocations a WHERE a.import_file_id = _file AND a.to_stock > 0 GROUP BY 2;
    UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  END IF;

  UPDATE public.import_files SET status = 'allocated', allocation_date = _date, allocation_entry_id = _entry WHERE id = _file;
  PERFORM set_config('qerp.import_allocation', 'off', true);
  RETURN jsonb_build_object('to_stock', _stock, 'to_expense', _expense, 'entry_id', _entry);
END $function$;

-- Sales may select a source per JSON line. A configured source wins; otherwise use only an
-- unambiguous available depot. NULL denotes real unallocated stock, never another depot's stock.
CREATE FUNCTION public.resolve_inventory_outbound_warehouse(_tenant uuid,_item uuid,_quantity numeric,_requested uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _i public.items%ROWTYPE; _warehouse uuid; _available uuid[]; _located numeric;
BEGIN
  _i:=public.stock_item_of_tenant(_tenant,_item,NULL);
  IF _requested IS NOT NULL THEN
    PERFORM public.stock_item_of_tenant(_tenant,_item,_requested);
    RETURN _requested;
  END IF;
  IF _i.item_type<>'stock' THEN RETURN NULL; END IF;
  SELECT coalesce(_i.default_warehouse_id,s.default_warehouse_id) INTO _warehouse
    FROM public.inventory_settings s WHERE s.tenant_id=_tenant;
  _warehouse:=coalesce(_i.default_warehouse_id,_warehouse);
  IF _warehouse IS NOT NULL THEN
    PERFORM public.stock_item_of_tenant(_tenant,_item,_warehouse);
    RETURN _warehouse;
  END IF;
  SELECT array_agg(l.warehouse_id ORDER BY l.warehouse_id) INTO _available FROM public.item_locations l
    WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.quantity_on_hand>=_quantity;
  IF cardinality(_available)=1 THEN RETURN _available[1]; END IF;
  IF cardinality(_available)>1 THEN RAISE EXCEPTION 'Choisissez le dépôt de livraison : plusieurs dépôts disposent de cet article'
    USING ERRCODE='QG015'; END IF;
  SELECT coalesce(sum(l.quantity_on_hand),0) INTO _located FROM public.item_locations l WHERE l.tenant_id=_tenant AND l.item_id=_item;
  IF _i.quantity_on_hand-_located>=_quantity THEN RETURN NULL; END IF;
  IF EXISTS(SELECT 1 FROM public.item_locations l WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.quantity_on_hand<>0) THEN
    RAISE EXCEPTION 'Stock insuffisant dans un dépôt unique. Choisissez le dépôt de livraison explicitement' USING ERRCODE='QG015'; END IF;
  RETURN NULL; -- The normal movement guard applies the actual negative-stock policy.
END $$;
REVOKE ALL ON FUNCTION public.resolve_inventory_outbound_warehouse(uuid,uuid,numeric,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION qerp_module_internal.post_delivery(_so_id uuid, _lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _s public.sales_orders%ROWTYPE;
  _dn_id uuid;
  _dn_number text;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _line jsonb;
  _so_line public.so_lines%ROWTYPE;
  _quantity numeric;
  _cost numeric;
  _warehouse uuid;
BEGIN
  IF NOT public.has_sales_perm(auth.uid(), 'deliver') THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _s FROM public.sales_orders
   WHERE id = _so_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Commande introuvable dans la société active'; END IF;
  IF _s.status NOT IN ('confirmed', 'partially_delivered') THEN
    RAISE EXCEPTION 'La commande doit être confirmée avant livraison';
  END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Les lignes de livraison doivent être un tableau JSON';
  END IF;
  IF jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'Au moins une ligne de livraison est requise';
  END IF;

  PERFORM public.lock_inventory_scope(_tenant,
    ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id=_tenant),
    ARRAY(SELECT l.item_id FROM public.so_lines l WHERE l.so_id=_so_id AND l.item_id IS NOT NULL
      AND l.id IN (SELECT (v->>'so_line_id')::uuid FROM jsonb_array_elements(_lines) v)));

  INSERT INTO public.delivery_notes
    (tenant_id, dn_number, so_id, customer_id, delivery_date, status, created_by, delivered_by)
  VALUES (_tenant, '', _so_id, _s.customer_id, CURRENT_DATE, 'draft', auth.uid(), auth.uid())
  RETURNING id INTO _dn_id;
  SELECT dn_number INTO _dn_number FROM public.delivery_notes WHERE id = _dn_id;

  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) AS lines(value) LOOP
    IF NULLIF(_line->>'so_line_id', '') IS NULL THEN
      RAISE EXCEPTION 'Identifiant de ligne de commande manquant';
    END IF;
    _quantity := NULLIF(_line->>'quantity', '')::numeric;
    IF _quantity IS NULL OR _quantity <= 0 THEN
      RAISE EXCEPTION 'La quantité livrée doit être positive';
    END IF;
    SELECT * INTO _so_line FROM public.so_lines
     WHERE id = (_line->>'so_line_id')::uuid AND so_id = _so_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'La ligne ne fait pas partie de cette commande'; END IF;
    IF _so_line.quantity_delivered + _quantity > _so_line.quantity THEN
      RAISE EXCEPTION 'La quantité livrée dépasse le reliquat de la ligne';
    END IF;
    IF _so_line.item_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.items WHERE id = _so_line.item_id AND tenant_id = _tenant
    ) THEN
      RAISE EXCEPTION 'Article de la ligne hors de la société active';
    END IF;

    INSERT INTO public.dn_lines(dn_id, so_line_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id)
    VALUES (_dn_id, _so_line.id, _so_line.item_id, _so_line.description, _quantity, _so_line.unit_price,
            _so_line.discount_pct,
            (SELECT id FROM public.tax_codes WHERE id = _so_line.tax_code_id AND is_active));
    UPDATE public.so_lines SET quantity_delivered = quantity_delivered + _quantity WHERE id = _so_line.id;

    IF _so_line.item_id IS NOT NULL THEN
      _warehouse:=public.resolve_inventory_outbound_warehouse(_tenant,_so_line.item_id,_quantity,nullif(_line->>'warehouse_id','')::uuid);
      SELECT COALESCE(average_cost, 0) INTO _cost FROM public.items WHERE id = _so_line.item_id;
      INSERT INTO public.stock_movements
        (tenant_id, item_id, movement_type, quantity, unit_cost, movement_date, reference_type, reference_id, created_by, warehouse_id)
      VALUES (_tenant, _so_line.item_id, 'delivery', -_quantity, _cost, CURRENT_DATE, 'delivery_note', _dn_id, auth.uid(), _warehouse);
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM public.so_lines WHERE so_id = _so_id AND quantity_delivered < quantity
  ) THEN
    UPDATE public.sales_orders SET status = 'delivered' WHERE id = _so_id;
  ELSE
    UPDATE public.sales_orders SET status = 'partially_delivered' WHERE id = _so_id;
  END IF;

  UPDATE public.delivery_notes SET status = 'completed' WHERE id = _dn_id;
  PERFORM public.notify_sales(_tenant, 'info', 'Livraison enregistrée', _dn_number || ' pour ' || _s.so_number, _dn_id::text);
  RETURN _dn_id;
END;
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.create_supplier_return(_gr_id uuid, _reason text, _return_date date, _lines jsonb,
                                                        _replacement_expected boolean DEFAULT false,
                                                        _ap_invoice_id uuid DEFAULT NULL,
                                                        _supplier_reference text DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _gr public.goods_receipts%ROWTYPE;
  _po public.purchase_orders%ROWTYPE;
  _date date := COALESCE(_return_date, CURRENT_DATE);
  _id uuid := gen_random_uuid();
  _l jsonb; _gl record; _qty numeric; _done numeric; _n integer := 0;
  _number text; _value numeric := 0; _item uuid; _stock_cost numeric;
BEGIN
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Aucune société active' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_permission(auth.uid(), 'procurement.return') THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'procurement.return')
      USING ERRCODE = '42501';
  END IF;
  IF _reason IS NULL OR btrim(_reason) = '' THEN
    RAISE EXCEPTION 'Motif du retour obligatoire' USING ERRCODE = 'QG014';
  END IF;
  SELECT * INTO _gr FROM public.goods_receipts WHERE id = _gr_id AND tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Réception introuvable dans la société active' USING ERRCODE = 'QG014'; END IF;
  IF _gr.status <> 'completed' THEN
    RAISE EXCEPTION 'Seule une réception validée se retourne (réception %)', _gr.gr_number USING ERRCODE = 'QG014';
  END IF;
  IF _date < _gr.receipt_date THEN
    RAISE EXCEPTION 'Le retour ne peut pas précéder la réception (%)', _gr.receipt_date USING ERRCODE = 'QG014';
  END IF;
  SELECT * INTO _po FROM public.purchase_orders WHERE id = _gr.po_id FOR UPDATE;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'PURCHASING');
  PERFORM public.lock_inventory_scope(_tenant,ARRAY[_gr.warehouse_id],
    ARRAY(SELECT coalesce(g.item_id,l.item_id) FROM public.gr_lines g JOIN public.po_lines l ON l.id=g.po_line_id WHERE g.gr_id=_gr_id));
  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'Indiquer au moins une ligne à retourner' USING ERRCODE = 'QG014';
  END IF;

  INSERT INTO public.ar_numbering_series (tenant_id, doc_type, prefix, format, next_number, reset_frequency)
  SELECT _tenant, 'supplier_return', 'RTF-', 'RTF-YYYY-####', 1, 'yearly'
   WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series WHERE tenant_id = _tenant AND doc_type = 'supplier_return');
  _number := public.next_document_number(_tenant, 'supplier_return', _date);
  INSERT INTO public.supplier_returns (id, tenant_id, return_number, gr_id, po_id, supplier_id, return_date, reason,
                                       replacement_expected, created_by)
  VALUES (_id, _tenant, _number, _gr.id, _gr.po_id, _po.supplier_id, _date, btrim(_reason),
          COALESCE(_replacement_expected, false), auth.uid());

  FOR _l IN SELECT * FROM jsonb_array_elements(_lines) LOOP
    SELECT gl.id, gl.quantity_received, gl.item_id, pl.id AS po_line_id, pl.item_id AS po_item, pl.unit_cost, pl.description
      INTO _gl
      FROM public.gr_lines gl JOIN public.po_lines pl ON pl.id = gl.po_line_id
     WHERE gl.id = (_l->>'gr_line_id')::uuid AND gl.gr_id = _gr.id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Ligne de retour étrangère à la réception %', _gr.gr_number USING ERRCODE = 'QG014';
    END IF;
    _qty := COALESCE((_l->>'quantity')::numeric, 0);
    IF _qty = 0 THEN CONTINUE; END IF;
    IF _qty < 0 THEN
      RAISE EXCEPTION 'Quantité retournée négative (« % »)', COALESCE(_gl.description, 'ligne') USING ERRCODE = 'QG014';
    END IF;
    SELECT COALESCE(sum(quantity), 0) INTO _done FROM public.supplier_return_lines WHERE gr_line_id = _gl.id;
    IF _done + _qty > _gl.quantity_received THEN
      RAISE EXCEPTION 'Retour supérieur au reçu non encore retourné pour « % » (reste %)', COALESCE(_gl.description, 'ligne'),
        _gl.quantity_received - _done USING ERRCODE = 'QG014';
    END IF;
    _item := COALESCE(_gl.item_id, _gl.po_item);
    _n := _n + 1;
    INSERT INTO public.supplier_return_lines (tenant_id, return_id, gr_line_id, po_line_id, item_id, description, quantity,
                                              unit_cost, replacement_expected)
    VALUES (_tenant, _id, _gl.id, _gl.po_line_id, _item, _gl.description, _qty, COALESCE(_gl.unit_cost, 0),
            COALESCE(_replacement_expected, false));
    _value := _value + ROUND(_qty * COALESCE(_gl.unit_cost, 0), 2);
    IF _item IS NOT NULL THEN
      -- Vendor prices/credit stay at the purchase price. Inventory relief uses the current,
      -- locked stock cost, including capitalized freight. STOCK_VARIATION carries the difference
      -- between that inventory relief and the vendor-price reversal; do not post it twice.
      SELECT coalesce(i.average_cost,0) INTO _stock_cost FROM public.items i WHERE i.id=_item AND i.tenant_id=_tenant;
      INSERT INTO public.stock_movements (tenant_id, item_id, movement_type, quantity, unit_cost, movement_date,
                                          reference_type, reference_id, created_by, warehouse_id)
      VALUES (_tenant, _item, 'supplier_return', -_qty, _stock_cost, _date, 'supplier_return', _id, auth.uid(), _gr.warehouse_id);
    END IF;
  END LOOP;
  IF _n = 0 THEN RAISE EXCEPTION 'Indiquer au moins une quantité à retourner' USING ERRCODE = 'QG014'; END IF;
  UPDATE public.supplier_returns SET total_value = _value WHERE id = _id;

  -- Remplacement attendu : la commande a de nouveau du reste à recevoir.
  IF COALESCE(_replacement_expected, false) AND _po.status = 'received' THEN
    UPDATE public.purchase_orders SET status = 'partially_received' WHERE id = _po.id;
  END IF;

  IF _ap_invoice_id IS NOT NULL THEN
    PERFORM public.credit_supplier_return(_id, _ap_invoice_id, _supplier_reference, _date);
  END IF;
  RETURN _id;
END; $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
