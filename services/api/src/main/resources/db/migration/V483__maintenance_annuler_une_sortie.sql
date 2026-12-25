-- V483 — Maintenance, gestion des travaux : annuler une sortie de pièces, et retour fidèle au magasin.
--
-- Demande du propriétaire (25/12/2026) : « le magasinier veut annuler… est-ce que les items reviennent à l'état normal ? »
-- Avant : le retour passait sans emplacement, sans lot et sans numéro de série. Stocks rangeait donc la pièce ailleurs et
-- lui créait un nouveau lot, avec une nouvelle péremption, ou un nouveau numéro de série.
--
-- Deux gestes distincts, comme dans SAP (annulation du document d'article / retour de composants) :
--   1. Annuler la sortie (cancel_issue) : erreur de saisie. Toute la sortie revient à l'identique (emplacements, lots,
--      numéros de série, coût), avec un motif. Les deux mouvements restent dans l'historique. Si rien d'autre n'a commencé
--      sur l'ordre, il redevient « libéré » et peut de nouveau être annulé.
--   2. Retourner des pièces (return_parts) : pièces non utilisées, même en partie. Elles reprennent leur lot et leur
--      numéro d'origine ; l'emplacement de rangement peut être choisi.
--
-- Stocks n'est pas modifié : ses déclencheurs acceptent déjà un emplacement, un lot et des numéros précis.

ALTER TABLE public.eam_work_order_issues
  ADD COLUMN reversal_of uuid,
  ADD COLUMN reason text,
  ADD CONSTRAINT eam_work_order_issues_reversal_fkey FOREIGN KEY (tenant_id,reversal_of) REFERENCES public.eam_work_order_issues(tenant_id,id),
  ADD CONSTRAINT eam_work_order_issues_reversal_check CHECK (reversal_of IS NULL OR (kind='return' AND reason IS NOT NULL));
CREATE INDEX eam_work_order_issues_reversal_idx ON public.eam_work_order_issues(tenant_id,reversal_of) WHERE reversal_of IS NOT NULL;

-- Lots encore dehors pour une pièce de l'ordre : sorties moins retours.
CREATE FUNCTION qerp_module_internal.eam_issued_batches(_tenant uuid,_material uuid) RETURNS TABLE(batch_id uuid,quantity numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT b.batch_id,-sum(b.quantity) FROM public.eam_work_order_issues x
    JOIN public.stock_movement_batches b ON b.tenant_id=x.tenant_id AND b.movement_id=x.stock_movement_id
   WHERE x.tenant_id=_tenant AND x.material_id=_material GROUP BY b.batch_id HAVING -sum(b.quantity)>0
$$;

-- Numéros de série encore dehors pour une pièce de l'ordre. Un numéro ressorti ailleurs depuis n'est plus à rendre ici.
CREATE FUNCTION qerp_module_internal.eam_issued_serials(_tenant uuid,_material uuid) RETURNS TABLE(serial_id uuid,serial_number text)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT s.id,s.serial_number FROM public.eam_work_order_issues x
    JOIN public.stock_movement_serials ms ON ms.tenant_id=x.tenant_id AND ms.movement_id=x.stock_movement_id
    JOIN public.stock_serials s ON s.tenant_id=ms.tenant_id AND s.id=ms.serial_id
   WHERE x.tenant_id=_tenant AND x.material_id=_material AND s.status='issued'
   GROUP BY s.id,s.serial_number HAVING sum(CASE x.kind WHEN 'issue' THEN 1 ELSE -1 END)>0
$$;

-- Un mouvement de stock et sa trace sur l'ordre, quel que soit le geste.
CREATE FUNCTION qerp_module_internal.eam_post_part(_tenant uuid,_order public.eam_work_orders,_m public.eam_work_order_materials,_kind text,
  _qty numeric,_cost numeric,_date date,_bin uuid DEFAULT NULL,_batch uuid DEFAULT NULL,_serials text[] DEFAULT NULL,
  _reason text DEFAULT NULL,_reversal_of uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _movement uuid:=gen_random_uuid();
BEGIN
  INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
    reference_type,reference_id,created_by,status,reason,bin_id,batch_id,serial_numbers)
  VALUES (_movement,_tenant,_m.item_id,'maintenance_'||_kind,CASE _kind WHEN 'return' THEN _qty ELSE -_qty END,_cost,_m.warehouse_id,_date,
    'eam_work_order',_order.id,auth.uid(),'posted','Maintenance '||_order.number||coalesce(' : '||_reason,''),_bin,_batch,_serials);
  INSERT INTO public.eam_work_order_issues(tenant_id,work_order_id,material_id,kind,quantity,unit_cost,movement_date,stock_movement_id,created_by,
    reversal_of,reason)
  VALUES (_tenant,_order.id,_m.id,_kind,_qty,_cost,_date,_movement,auth.uid(),_reversal_of,_reason);
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_move_parts(_tenant uuid,_data jsonb,_return boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _m public.eam_work_order_materials%ROWTYPE; _qty numeric; _cost numeric;
  _date date; _seen text[]:='{}'; _key text; _item public.items%ROWTYPE; _s jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _over numeric; _reason text; _batch uuid; _serials text[]; _out numeric; _n integer; _unknown text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','movement_date','lines']||CASE WHEN _return THEN ARRAY['reason'] ELSE '{}' END);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,CASE WHEN _return THEN ARRAY['in_progress'] ELSE ARRAY['released','in_progress'] END);
  _reason:=qerp_module_internal.eam_text(_data,'reason',500);
  IF NOT _return AND (_s->>'analytics_required_before_issue')::boolean AND _w.analytic_value_id IS NULL THEN
    RAISE EXCEPTION 'Ordre % : choisissez la section analytique avant de sortir des pièces',_w.number USING ERRCODE='QG050';
  END IF;
  _over:=(_s->>'over_issue_tolerance_pct')::numeric;
  _date:=qerp_module_internal.eam_date(_data,'movement_date',CURRENT_DATE);
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date du mouvement ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines') NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Une à cent lignes de pièces requises' USING ERRCODE='22023';
  END IF;
  FOR _line IN SELECT x FROM jsonb_array_elements(_data->'lines') x LOOP
    IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Ligne de pièce invalide' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['material_id','quantity']||CASE WHEN _return THEN ARRAY['bin_id','batch_id','serial_numbers'] ELSE '{}' END);
    SELECT * INTO _m FROM public.eam_work_order_materials m
     WHERE m.tenant_id=_tenant AND m.work_order_id=_w.id AND m.id=qerp_module_internal.eam_uuid(_line,'material_id',true) FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pièce non prévue sur l''ordre % : ajoutez-la d''abord à l''ordre',_w.number USING ERRCODE='QG050';
    END IF;
    -- Un retour peut citer deux fois la même pièce, une fois par lot.
    _batch:=qerp_module_internal.eam_uuid(_line,'batch_id'); _key:=_m.id||coalesce(_batch::text,'');
    IF _key=ANY(_seen) THEN RAISE EXCEPTION 'Même pièce citée deux fois' USING ERRCODE='QG050'; END IF;
    _seen:=_seen||_key;
    _qty:=qerp_module_internal.eam_number(_line,'quantity',true);
    IF _qty<=0 OR round(_qty,2)<>_qty THEN RAISE EXCEPTION 'Quantité positive à deux décimales au plus requise' USING ERRCODE='QG050'; END IF;
    PERFORM public.lock_inventory_scope(_tenant,ARRAY[_m.warehouse_id],ARRAY[_m.item_id]);
    SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_m.item_id;

    IF NOT _return THEN
      IF _over IS NOT NULL AND _m.issued_quantity-_m.returned_quantity+_qty>round(_m.planned_quantity*(1+_over/100),2) THEN
        RAISE EXCEPTION 'Article % : sortie au-delà du prévu (% , tolérance % %%) : ajoutez la quantité à l''ordre avec son motif',
          _item.code,_m.planned_quantity,_over USING ERRCODE='QG050';
      END IF;
      _cost:=coalesce(_item.average_cost,0);
      PERFORM qerp_module_internal.eam_post_part(_tenant,_w,_m,'issue',_qty,_cost,_date);
      UPDATE public.eam_work_order_materials SET issued_quantity=issued_quantity+_qty,issued_value=issued_value+round(_qty*_cost,4)
       WHERE id=_m.id;
      CONTINUE;
    END IF;

    IF _qty>_m.issued_quantity-_m.returned_quantity THEN
      RAISE EXCEPTION 'Article % : retour supérieur à la quantité sortie non retournée (%)',_item.code,
        _m.issued_quantity-_m.returned_quantity USING ERRCODE='QG050';
    END IF;
    _cost:=CASE WHEN _m.issued_quantity>0 THEN round(_m.issued_value/_m.issued_quantity,4) ELSE 0 END;
    _serials:=NULL;
    IF _line ? 'serial_numbers' AND jsonb_typeof(_line->'serial_numbers')<>'null' THEN
      IF jsonb_typeof(_line->'serial_numbers')<>'array' OR jsonb_array_length(_line->'serial_numbers') NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'Numéros de série attendus sous forme de liste' USING ERRCODE='22023';
      END IF;
      SELECT array_agg(x) INTO _serials FROM jsonb_array_elements_text(_line->'serial_numbers') x;
    END IF;
    IF _item.tracking_mode='batch' THEN
      SELECT count(*),coalesce(sum(b.quantity),0) INTO _n,_out FROM qerp_module_internal.eam_issued_batches(_tenant,_m.id) b;
      -- Un seul lot dehors : pas de question à poser. Plusieurs : l'étiquette de la pièce fait foi.
      IF _batch IS NULL AND _n=1 THEN SELECT b.batch_id INTO _batch FROM qerp_module_internal.eam_issued_batches(_tenant,_m.id) b; END IF;
      IF _batch IS NULL AND _n>1 THEN
        RAISE EXCEPTION 'Article % : plusieurs lots sont sortis sur cet ordre, indiquez le lot retourné',_item.code USING ERRCODE='QG050';
      END IF;
      IF _batch IS NOT NULL THEN
        SELECT b.quantity INTO _out FROM qerp_module_internal.eam_issued_batches(_tenant,_m.id) b WHERE b.batch_id=_batch;
        IF _out IS NULL OR _out<_qty THEN
          RAISE EXCEPTION 'Article % : ce lot n''est pas sorti sur l''ordre en quantité suffisante (%)',_item.code,coalesce(_out,0) USING ERRCODE='QG050';
        END IF;
      END IF;
    ELSIF _item.tracking_mode='serial' THEN
      SELECT count(*) INTO _n FROM qerp_module_internal.eam_issued_serials(_tenant,_m.id);
      IF _serials IS NULL AND _n=_qty THEN
        SELECT array_agg(s.serial_number ORDER BY s.serial_number) INTO _serials FROM qerp_module_internal.eam_issued_serials(_tenant,_m.id) s;
      ELSIF _serials IS NULL AND _n>0 THEN
        RAISE EXCEPTION 'Article % : indiquez les numéros de série retournés',_item.code USING ERRCODE='QG050';
      END IF;
      SELECT min(x) INTO _unknown FROM unnest(_serials) x WHERE NOT EXISTS (
        SELECT 1 FROM qerp_module_internal.eam_issued_serials(_tenant,_m.id) s WHERE upper(s.serial_number)=upper(btrim(x)));
      IF _unknown IS NOT NULL THEN
        RAISE EXCEPTION 'Article % : le numéro de série % n''est pas sorti sur cet ordre',_item.code,_unknown USING ERRCODE='QG050';
      END IF;
    END IF;
    PERFORM qerp_module_internal.eam_post_part(_tenant,_w,_m,'return',_qty,_cost,_date,qerp_module_internal.eam_uuid(_line,'bin_id'),_batch,_serials,_reason);
    UPDATE public.eam_work_order_materials SET returned_quantity=returned_quantity+_qty,
      returned_value=least(issued_value,returned_value+round(_qty*_cost,4)) WHERE id=_m.id;
  END LOOP;
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,CASE WHEN _return THEN 'return_parts' ELSE 'issue_parts' END,
    jsonb_strip_nulls(jsonb_build_object('lines',_data->'lines','movement_date',_date,'reason',_reason)));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_cancel_issue(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _x public.eam_work_order_issues%ROWTYPE; _m public.eam_work_order_materials%ROWTYPE;
  _item public.items%ROWTYPE; _reason text; _part record; _bin text; _done numeric:=0; _managed boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','issue_id','reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['in_progress']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',500,true);
  SELECT * INTO _x FROM public.eam_work_order_issues x
   WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id AND x.id=qerp_module_internal.eam_uuid(_data,'issue_id',true) AND x.kind='issue';
  IF NOT FOUND THEN RAISE EXCEPTION 'Sortie étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_work_order_issues r WHERE r.tenant_id=_tenant AND r.reversal_of=_x.id) THEN
    RAISE EXCEPTION 'Cette sortie est déjà annulée' USING ERRCODE='QG050';
  END IF;
  SELECT * INTO _m FROM public.eam_work_order_materials m WHERE m.tenant_id=_tenant AND m.id=_x.material_id FOR UPDATE;
  PERFORM public.lock_inventory_scope(_tenant,ARRAY[_m.warehouse_id],ARRAY[_m.item_id]);
  SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_m.item_id;
  -- Un retour est valorisé au coût moyen de toutes les sorties : annuler ensuite l'une d'elles fausserait le coût de l'ordre.
  IF _m.returned_quantity>0 THEN
    RAISE EXCEPTION 'Article % : des pièces ont déjà été retournées sur cet ordre, utilisez « Retourner des pièces » pour le reste',_item.code
      USING ERRCODE='QG050';
  END IF;
  SELECT coalesce(h.bin_managed,false) INTO _managed FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_m.warehouse_id;
  IF _managed THEN
    SELECT min(b.code) INTO _bin FROM public.stock_movement_bins mb JOIN public.warehouse_bins b ON b.tenant_id=mb.tenant_id AND b.id=mb.bin_id
     WHERE mb.tenant_id=_tenant AND mb.movement_id=_x.stock_movement_id AND NOT b.active;
    IF _bin IS NOT NULL THEN
      RAISE EXCEPTION 'L''emplacement % n''est plus actif : utilisez « Retourner des pièces » en choisissant un autre emplacement',_bin USING ERRCODE='QG050';
    END IF;
  END IF;

  -- Une sortie peut avoir pris dans plusieurs emplacements et plusieurs lots. Stocks n'accepte qu'un emplacement et un lot
  -- par mouvement : la quantité est découpée là où l'un des deux change.
  FOR _part IN
    WITH bins AS (
      SELECT b.bin_id,sum(-b.quantity) OVER w+b.quantity AS low,sum(-b.quantity) OVER w AS upto
        FROM public.stock_movement_bins b WHERE _managed AND b.tenant_id=_tenant AND b.movement_id=_x.stock_movement_id WINDOW w AS (ORDER BY b.id)
    ), places AS (
      SELECT * FROM bins UNION ALL SELECT NULL,0,_x.quantity WHERE NOT EXISTS (SELECT 1 FROM bins)
    ), lots AS (
      SELECT b.batch_id,sum(-b.quantity) OVER w+b.quantity AS low,sum(-b.quantity) OVER w AS upto
        FROM public.stock_movement_batches b
       WHERE _item.tracking_mode='batch' AND b.tenant_id=_tenant AND b.movement_id=_x.stock_movement_id WINDOW w AS (ORDER BY b.id)
    ), batches AS (
      SELECT * FROM lots UNION ALL SELECT NULL,0,_x.quantity WHERE NOT EXISTS (SELECT 1 FROM lots)
    ), serials AS (
      SELECT s.serial_number,row_number() OVER (ORDER BY s.serial_number) AS n
        FROM public.stock_movement_serials ms JOIN public.stock_serials s ON s.tenant_id=ms.tenant_id AND s.id=ms.serial_id
       WHERE _item.tracking_mode='serial' AND ms.tenant_id=_tenant AND ms.movement_id=_x.stock_movement_id
    )
    SELECT p.bin_id,b.batch_id,least(p.upto,b.upto)-greatest(p.low,b.low) AS quantity,
      (SELECT array_agg(s.serial_number ORDER BY s.n) FROM serials s WHERE s.n>p.low AND s.n<=p.upto) AS serial_numbers
    FROM places p JOIN batches b ON least(p.upto,b.upto)>greatest(p.low,b.low) ORDER BY greatest(p.low,b.low)
  LOOP
    PERFORM qerp_module_internal.eam_post_part(_tenant,_w,_m,'return',_part.quantity,_x.unit_cost,CURRENT_DATE,_part.bin_id,_part.batch_id,
      _part.serial_numbers,_reason,_x.id);
    _done:=_done+_part.quantity;
  END LOOP;
  IF _done<>_x.quantity THEN
    RAISE EXCEPTION 'Trace de stock incomplète pour cette sortie (% sur %) : utilisez « Retourner des pièces »',_done,_x.quantity USING ERRCODE='QG050';
  END IF;

  -- La sortie n'a pas eu lieu : elle quitte les quantités sorties, au lieu de s'ajouter aux retours.
  UPDATE public.eam_work_order_materials SET issued_quantity=issued_quantity-_x.quantity,
    issued_value=greatest(0,issued_value-round(_x.quantity*_x.unit_cost,4)) WHERE id=_m.id;
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  -- Rien d'autre n'a commencé : l'ordre retrouve son état d'avant la sortie.
  IF NOT EXISTS (SELECT 1 FROM public.eam_work_order_materials m WHERE m.tenant_id=_tenant AND m.work_order_id=_w.id AND m.issued_quantity>0)
     AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id)
     AND NOT EXISTS (SELECT 1 FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id
       AND (o.started_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.eam_work_order_checks k
         WHERE k.tenant_id=_tenant AND k.operation_id=o.id AND k.result IS NOT NULL))) THEN
    UPDATE public.eam_work_orders SET status='released',started_at=NULL WHERE tenant_id=_tenant AND id=_w.id;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'cancel_issue',
    jsonb_build_object('issue_id',_x.id,'item_code',_item.code,'quantity',_x.quantity,'reason',_reason));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Mouvements de pièces d'un ordre, lisibles au magasin : d'où vient chaque pièce, ce qui peut encore être annulé ou rendu.
CREATE FUNCTION qerp_module_internal.eam_read_part_moves(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object(
    'moves',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'material_id',x.material_id,'item_code',i.code,'item_name',i.name,
        'quantity',x.quantity,'movement_date',x.movement_date,'created_at',x.created_at,'reason',x.reason,'reversal_of',x.reversal_of,
        'by',qerp_module_internal.eam_person_name(x.created_by),
        'cancelled',EXISTS (SELECT 1 FROM public.eam_work_order_issues r WHERE r.tenant_id=_tenant AND r.reversal_of=x.id),
        'cancellable',_w.status='in_progress' AND x.kind='issue' AND m.returned_quantity=0
          AND NOT EXISTS (SELECT 1 FROM public.eam_work_order_issues r WHERE r.tenant_id=_tenant AND r.reversal_of=x.id),
        'bins',(SELECT coalesce(jsonb_agg(DISTINCT b.code),'[]') FROM public.stock_movement_bins mb JOIN public.warehouse_bins b ON b.id=mb.bin_id
          WHERE mb.tenant_id=_tenant AND mb.movement_id=x.stock_movement_id),
        'batches',(SELECT coalesce(jsonb_agg(DISTINCT b.batch_number),'[]') FROM public.stock_movement_batches mb JOIN public.stock_batches b ON b.id=mb.batch_id
          WHERE mb.tenant_id=_tenant AND mb.movement_id=x.stock_movement_id),
        'serials',(SELECT coalesce(jsonb_agg(DISTINCT s.serial_number),'[]') FROM public.stock_movement_serials ms JOIN public.stock_serials s ON s.id=ms.serial_id
          WHERE ms.tenant_id=_tenant AND ms.movement_id=x.stock_movement_id))
        ORDER BY x.created_at DESC,x.id)
      FROM public.eam_work_order_issues x JOIN public.eam_work_order_materials m ON m.tenant_id=x.tenant_id AND m.id=x.material_id
      JOIN public.items i ON i.tenant_id=x.tenant_id AND i.id=m.item_id WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id),'[]'),
    'returnable',coalesce((SELECT jsonb_agg(jsonb_build_object('material_id',m.id,'tracking_mode',i.tracking_mode,
        'batches',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.batch_id,'number',b.batch_number,'expiry_date',b.expiry_date,'quantity',o.quantity)
            ORDER BY b.batch_number),'[]') FROM qerp_module_internal.eam_issued_batches(_tenant,m.id) o JOIN public.stock_batches b ON b.id=o.batch_id),
        'serials',(SELECT coalesce(jsonb_agg(s.serial_number ORDER BY s.serial_number),'[]') FROM qerp_module_internal.eam_issued_serials(_tenant,m.id) s),
        -- Emplacements proposés au rangement : ceux d'où la pièce est sortie, puis son emplacement fixe et la réception.
        'bins',CASE WHEN h.bin_managed THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'code',b.code) ORDER BY b.code),'[]')
            FROM public.warehouse_bins b WHERE b.tenant_id=_tenant AND b.warehouse_id=m.warehouse_id AND b.active AND (b.id=h.receiving_bin_id
              OR b.id IN (SELECT f.bin_id FROM public.item_fixed_bins f WHERE f.tenant_id=_tenant AND f.item_id=m.item_id AND f.warehouse_id=m.warehouse_id)
              OR b.id IN (SELECT mb.bin_id FROM public.stock_movement_bins mb JOIN public.eam_work_order_issues x ON x.stock_movement_id=mb.movement_id
                WHERE x.tenant_id=_tenant AND x.material_id=m.id))) ELSE '[]' END))
      FROM public.eam_work_order_materials m JOIN public.items i ON i.tenant_id=m.tenant_id AND i.id=m.item_id
      JOIN public.warehouses h ON h.tenant_id=m.tenant_id AND h.id=m.warehouse_id
      WHERE m.tenant_id=_tenant AND m.work_order_id=_w.id AND m.issued_quantity>m.returned_quantity),'[]'));
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('cancel_issue','eam_cancel_issue',false),('read_part_moves','eam_read_part_moves',true);

-- Une sortie annulée ne bloque plus l'annulation de l'ordre.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_cancel_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _reason text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  IF EXISTS (SELECT 1 FROM public.eam_work_order_issues x WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id AND x.kind='issue'
       AND NOT EXISTS (SELECT 1 FROM public.eam_work_order_issues r WHERE r.tenant_id=_tenant AND r.reversal_of=x.id))
     OR EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id) THEN
    RAISE EXCEPTION 'Ordre % : pièces sorties ou temps saisis, annulation impossible',_w.number USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_work_orders SET status='cancelled',cancelled_by=auth.uid(),cancelled_at=now(),cancel_reason=_reason,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  -- La notification redevient disponible pour un autre ordre.
  UPDATE public.eam_notifications SET status='qualified',version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.notification_id AND status='converted';
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'cancel',jsonb_build_object('reason',_reason));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
