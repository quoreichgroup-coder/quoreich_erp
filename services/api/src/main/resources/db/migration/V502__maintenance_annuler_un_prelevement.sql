-- V502 — Maintenance : annuler toute une sortie de pièces, depuis l'écran du magasinier.
--
-- Référence : audit WM-7 du 26/12/2026. V483 annulait une ligne à la fois. Une sortie de dix pièces se défait ici en un geste :
-- les lignes choisies passent toutes, ou aucune. SAP garde les deux documents, la sortie et son annulation : QERP aussi.
--
--   cancel_issue       : accepte « issue_ids » (plusieurs lignes, un motif) ; « issue_id » reste admis.
--   issue_unplanned    : chaque ligne garde la quantité qu'elle a ajoutée à l'ordre ; l'annuler la retire.
--   reverse_confirmation : l'ordre où plus rien n'a commencé redevient « libéré », comme après une sortie annulée.
--   cancel_order       : un temps contre-passé n'empêche plus d'annuler l'ordre.
--   read_recent_issues : sorties de la période, tous ordres confondus.
-- Aucune écriture comptable nouvelle : la pièce revient par le même mouvement que V483.

ALTER TABLE public.eam_work_order_issues ADD COLUMN added_quantity numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE public.eam_work_order_issues ADD CONSTRAINT eam_work_order_issues_added_quantity
  CHECK (added_quantity>=0 AND added_quantity<=quantity);
-- Une pièce venue d'une sortie non prévue annulée n'est plus prévue du tout : zéro devient possible.
ALTER TABLE public.eam_work_order_materials DROP CONSTRAINT eam_work_order_materials_planned_quantity_check;
ALTER TABLE public.eam_work_order_materials ADD CONSTRAINT eam_work_order_materials_planned_quantity_check CHECK (planned_quantity>=0);
CREATE INDEX eam_work_order_issues_recent ON public.eam_work_order_issues(tenant_id,created_at DESC) WHERE kind='issue';

-- L'ordre où il ne reste ni pièce sortie, ni temps, ni opération commencée, ni contrôle saisi redevient « libéré ».
CREATE FUNCTION qerp_module_internal.eam_back_to_released(_tenant uuid,_order uuid) RETURNS void
LANGUAGE sql SET search_path=pg_catalog,public AS $$
  UPDATE public.eam_work_orders w SET status='released',started_at=NULL
   WHERE w.tenant_id=_tenant AND w.id=_order AND w.status='in_progress'
     AND NOT EXISTS (SELECT 1 FROM public.eam_work_order_materials m WHERE m.tenant_id=_tenant AND m.work_order_id=_order AND m.issued_quantity>0)
     AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_order AND c.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=c.id))
     AND NOT EXISTS (SELECT 1 FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_order
       AND (o.started_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.eam_work_order_checks k
         WHERE k.tenant_id=_tenant AND k.operation_id=o.id AND k.result IS NOT NULL)))
$$;

-- Corps de V483, pour une ligne ; l'appelant tient l'ordre et a vérifié le droit.
CREATE FUNCTION qerp_module_internal.eam_cancel_one_issue(_tenant uuid,_w public.eam_work_orders,_issue uuid,_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _x public.eam_work_order_issues%ROWTYPE; _m public.eam_work_order_materials%ROWTYPE;
  _item public.items%ROWTYPE; _part record; _bin text; _done numeric:=0; _managed boolean;
BEGIN
  SELECT * INTO _x FROM public.eam_work_order_issues x
   WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id AND x.id=_issue AND x.kind='issue';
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

  -- La sortie n'a pas eu lieu : elle quitte les quantités sorties, au lieu de s'ajouter aux retours. Ce qu'une sortie non
  -- prévue avait ajouté à l'ordre part avec elle, sinon la pièce serait encore demandée au magasin.
  UPDATE public.eam_work_order_materials SET issued_quantity=issued_quantity-_x.quantity,
    planned_quantity=planned_quantity-_x.added_quantity,added_quantity=added_quantity-_x.added_quantity,
    issued_value=greatest(0,issued_value-round(_x.quantity*_x.unit_cost,4)) WHERE id=_m.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'cancel_issue',
    jsonb_build_object('issue_id',_x.id,'item_code',_item.code,'quantity',_x.quantity,'reason',_reason));
END $function$
;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_cancel_issue(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _reason text; _ids uuid[]; _id uuid; _found integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','issue_id','issue_ids','reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['in_progress']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',500,true);
  IF _data ? 'issue_ids' THEN
    IF _data ? 'issue_id' OR jsonb_typeof(_data->'issue_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'issue_ids') NOT BETWEEN 1 AND 100 THEN
      RAISE EXCEPTION 'Une à cent lignes de sortie requises' USING ERRCODE='22023';
    END IF;
    SELECT array_agg(DISTINCT qerp_module_internal.eam_uuid(jsonb_build_object('id',x),'id',true)) INTO _ids FROM jsonb_array_elements(_data->'issue_ids') x;
  ELSE
    _ids:=ARRAY[qerp_module_internal.eam_uuid(_data,'issue_id',true)];
  END IF;
  SELECT count(*) INTO _found FROM public.eam_work_order_issues x
   WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id AND x.kind='issue' AND x.id=ANY(_ids);
  IF _found<>cardinality(_ids) THEN RAISE EXCEPTION 'Sortie étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  -- Dépôts et articles verrouillés ensemble, dans un ordre fixe : deux annulations croisées ne se bloquent pas.
  PERFORM public.lock_inventory_scope(_tenant,array_agg(DISTINCT m.warehouse_id),array_agg(DISTINCT m.item_id))
    FROM public.eam_work_order_issues x JOIN public.eam_work_order_materials m ON m.tenant_id=x.tenant_id AND m.id=x.material_id
   WHERE x.tenant_id=_tenant AND x.id=ANY(_ids);
  FOREACH _id IN ARRAY _ids LOOP
    PERFORM qerp_module_internal.eam_cancel_one_issue(_tenant,_w,_id,_reason);
  END LOOP;
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_back_to_released(_tenant,_w.id);
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Une sortie = les lignes enregistrées ensemble sur un ordre (même transaction, donc même instant).
CREATE FUNCTION qerp_module_internal.eam_read_recent_issues(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _days numeric;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['days']);
  _days:=coalesce(qerp_module_internal.eam_number(_data,'days'),30);
  IF _days NOT BETWEEN 1 AND 366 OR _days<>trunc(_days) THEN RAISE EXCEPTION 'Période de 1 à 366 jours requise' USING ERRCODE='22023'; END IF;
  RETURN (WITH picks AS (
      SELECT x.work_order_id,x.created_at,min(x.id::text) AS id,min(x.movement_date) AS movement_date,min(x.created_by::text)::uuid AS created_by,
        string_agg(DISTINCT h.code,', ' ORDER BY h.code) AS warehouses,
        jsonb_agg(jsonb_build_object('id',x.id,'item_code',i.code,'item_name',i.name,'unit',i.unit,'quantity',x.quantity,
          'cancelled',c.cancelled,'cancellable',w.status='in_progress' AND m.returned_quantity=0 AND NOT c.cancelled) ORDER BY i.code,x.id) AS lines
      FROM public.eam_work_order_issues x JOIN public.eam_work_orders w ON w.tenant_id=x.tenant_id AND w.id=x.work_order_id
      JOIN public.eam_work_order_materials m ON m.tenant_id=x.tenant_id AND m.id=x.material_id
      JOIN public.items i ON i.tenant_id=x.tenant_id AND i.id=m.item_id JOIN public.warehouses h ON h.tenant_id=x.tenant_id AND h.id=m.warehouse_id
      CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.eam_work_order_issues r WHERE r.tenant_id=_tenant AND r.reversal_of=x.id) AS cancelled) c
      WHERE x.tenant_id=_tenant AND x.kind='issue' AND x.created_at>=CURRENT_DATE-_days::integer
      GROUP BY x.work_order_id,x.created_at ORDER BY x.created_at DESC LIMIT 501),
    kept AS (SELECT * FROM picks ORDER BY created_at DESC LIMIT 500)
    SELECT jsonb_build_object('truncated',(SELECT count(*)>500 FROM picks),'picks',coalesce(jsonb_agg(jsonb_build_object('id',k.id,
        'order_id',w.id,'order_number',w.number,'order_title',w.title,'order_version',w.version,'created_at',k.created_at,'movement_date',k.movement_date,
        'by',qerp_module_internal.eam_person_name(k.created_by),'warehouses',k.warehouses,'lines',k.lines) ORDER BY k.created_at DESC,k.id),'[]'))
    FROM kept k JOIN public.eam_work_orders w ON w.tenant_id=_tenant AND w.id=k.work_order_id);
END $$;

-- Reprise de V500 : la sortie retient ce qu'elle ajoute à l'ordre.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_issue_unplanned(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _item public.items%ROWTYPE; _wh uuid; _qty numeric; _extra numeric; _left numeric;
  _id uuid; _reason text; _moves jsonb:='[]'; _reply jsonb; _seen text[]:='{}'; _key text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','movement_date','reason','lines']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['released','in_progress']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',500);
  IF _reason IS NULL THEN
    RAISE EXCEPTION 'Ordre % : motif de la sortie non prévue requis',_w.number USING ERRCODE='QG050';
  END IF;
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines') NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Une à cent lignes de pièces requises' USING ERRCODE='22023';
  END IF;
  FOR _line IN SELECT x FROM jsonb_array_elements(_data->'lines') x LOOP
    IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Ligne de pièce invalide' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['item_id','warehouse_id','quantity']);
    SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=qerp_module_internal.eam_uuid(_line,'item_id',true);
    IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF _item.status IS DISTINCT FROM 'active' OR coalesce(_item.item_type,'stock')<>'stock' THEN
      RAISE EXCEPTION 'Article % : seul un article stocké et actif peut sortir du stock',_item.code USING ERRCODE='QG050';
    END IF;
    _wh:=qerp_module_internal.eam_uuid(_line,'warehouse_id',true);
    PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_wh AND h.status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt inconnu ou inactif dans la société' USING ERRCODE='QG050'; END IF;
    _key:=_item.id||' '||_wh;
    IF _key=ANY(_seen) THEN RAISE EXCEPTION 'Article % cité deux fois pour le même dépôt',_item.code USING ERRCODE='QG050'; END IF;
    _seen:=_seen||_key;
    _qty:=qerp_module_internal.eam_number(_line,'quantity',true);
    IF _qty<=0 OR round(_qty,2)<>_qty THEN
      RAISE EXCEPTION 'Quantité positive à deux décimales au plus requise (article %)',_item.code USING ERRCODE='QG050';
    END IF;
    _id:=NULL; _left:=NULL;
    SELECT m.id,greatest(m.planned_quantity-(m.issued_quantity-m.returned_quantity),0) INTO _id,_left
      FROM public.eam_work_order_materials m
     WHERE m.tenant_id=_tenant AND m.work_order_id=_w.id AND m.item_id=_item.id AND m.warehouse_id=_wh FOR UPDATE;
    _extra:=greatest(_qty-coalesce(_left,0),0);
    IF _id IS NULL THEN
      INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity,added_quantity)
      VALUES (_tenant,_w.id,_item.id,_wh,_qty,_qty) RETURNING id INTO _id;
    ELSE
      IF _extra>0 THEN
        UPDATE public.eam_work_order_materials SET planned_quantity=planned_quantity+_extra,added_quantity=added_quantity+_extra WHERE id=_id;
      END IF;
    END IF;
    _moves:=_moves||jsonb_build_object('material_id',_id,'quantity',_qty,'extra',_extra);
  END LOOP;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'issue_unplanned',jsonb_build_object('reason',_reason,'lines',_data->'lines'));
  -- Même transaction : si la sortie est refusée (stock, période, section analytique), l'ajout à l'ordre disparaît avec elle.
  _reply:=qerp_module_internal.eam_move_parts(_tenant,jsonb_strip_nulls(jsonb_build_object('id',_w.id,'expected_version',_w.version,
    'movement_date',_data->'movement_date','lines',(SELECT jsonb_agg(x-'extra') FROM jsonb_array_elements(_moves) x))),false);
  -- Chaque sortie garde ce qu'elle a ajouté à l'ordre : son annulation saura le retirer.
  UPDATE public.eam_work_order_issues x SET added_quantity=(l->>'extra')::numeric FROM jsonb_array_elements(_moves) l
   WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id AND x.kind='issue' AND x.created_at=now()
     AND x.material_id=(l->>'material_id')::uuid AND (l->>'extra')::numeric>0;
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$
;

-- Reprise de V441 : l'ordre peut redevenir « libéré ».
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_reverse_confirmation(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _c public.eam_confirmations%ROWTYPE; _reason text; _new uuid:=gen_random_uuid();
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','confirmation_id','reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['in_progress']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  SELECT * INTO _c FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id
     AND c.id=qerp_module_internal.eam_uuid(_data,'confirmation_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Confirmation étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  IF _c.reversal_of IS NOT NULL OR EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=_c.id) THEN
    RAISE EXCEPTION 'Confirmation déjà contre-passée ou elle-même une contre-passation' USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_confirmations(id,tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,reversal_of,
    created_by,created_by_name,hourly_rate,technician_id)
  VALUES (_new,_tenant,_w.id,_c.operation_id,_c.work_date,-_c.hours,false,_c.technician_name,'Contre-passation : '||_reason,_c.id,
    auth.uid(),qerp_module_internal.eam_actor_name(),_c.hourly_rate,_c.technician_id);
  PERFORM qerp_module_internal.eam_reverse_confirmation_labour(_tenant,_w,_c,_new);
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_back_to_released(_tenant,_w.id);
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'reverse_confirmation',jsonb_build_object('confirmation_id',_c.id,'reason',_reason));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$
;

-- Reprise de V483 : seuls les temps encore valables retiennent l'ordre.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_cancel_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _reason text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  IF EXISTS (SELECT 1 FROM public.eam_work_order_issues x WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id AND x.kind='issue'
       AND NOT EXISTS (SELECT 1 FROM public.eam_work_order_issues r WHERE r.tenant_id=_tenant AND r.reversal_of=x.id))
     OR EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id AND c.reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=c.id)) THEN
    RAISE EXCEPTION 'Ordre % : pièces sorties ou temps saisis, annulation impossible',_w.number USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_work_orders SET status='cancelled',cancelled_by=auth.uid(),cancelled_at=now(),cancel_reason=_reason,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  -- La notification redevient disponible pour un autre ordre.
  UPDATE public.eam_notifications SET status='qualified',version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.notification_id AND status='converted';
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'cancel',jsonb_build_object('reason',_reason));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$
;

-- Reprise de V266 : les pièces qui ne sont plus prévues quittent la liste des composants.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_detail(_tenant uuid, _id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r jsonb;
BEGIN
  SELECT to_jsonb(w)-'tenant_id'||jsonb_build_object(
    'equipment_code',e.code,'equipment_name',e.name,'notification_number',n.number,
    'task_list_code',t.code,'task_list_revision',t.revision,
    'operations',coalesce((SELECT jsonb_agg(to_jsonb(o)-'tenant_id'||jsonb_build_object('actual_hours',
        (SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=o.tenant_id AND c.operation_id=o.id),
        'work_center_code',wc.code,
        'checks',coalesce((SELECT jsonb_agg(to_jsonb(k)-'tenant_id' ORDER BY k.seq) FROM public.eam_work_order_checks k
                           WHERE k.tenant_id=o.tenant_id AND k.operation_id=o.id),'[]'))
        ORDER BY o.seq)
      FROM public.eam_work_order_operations o LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=o.tenant_id AND wc.id=o.work_center_id
      WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
    'materials',coalesce((SELECT jsonb_agg(to_jsonb(m)-'tenant_id'||jsonb_build_object('item_code',i.code,'item_name',i.name,'unit',i.unit,
        'warehouse_name',h.name,
        'available',(SELECT coalesce(sum(l.quantity_on_hand),0) FROM public.item_locations l
                      WHERE l.tenant_id=m.tenant_id AND l.item_id=m.item_id AND l.warehouse_id=m.warehouse_id))
        ORDER BY i.code,m.id)
      FROM public.eam_work_order_materials m JOIN public.items i ON i.id=m.item_id
      JOIN public.warehouses h ON h.id=m.warehouse_id
      -- Une pièce ajoutée par une sortie annulée n'est plus un composant ; ses mouvements restent lisibles.
      WHERE m.tenant_id=w.tenant_id AND m.work_order_id=w.id AND m.planned_quantity>0),'[]'),
    'issues',coalesce((SELECT jsonb_agg(to_jsonb(x)-'tenant_id' ORDER BY x.created_at,x.id)
      FROM public.eam_work_order_issues x WHERE x.tenant_id=w.tenant_id AND x.work_order_id=w.id),'[]'),
    'confirmations',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id' ORDER BY c.created_at,c.id)
      FROM public.eam_confirmations c WHERE c.tenant_id=w.tenant_id AND c.work_order_id=w.id),'[]'),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id' ORDER BY v.seq)
      FROM public.eam_events v WHERE v.tenant_id=w.tenant_id AND v.object_type='work_order' AND v.object_id=w.id),'[]'),
    'extra',qerp_module_internal.eam_order_extra(_tenant,w.id))
  INTO r
  FROM public.eam_work_orders w
  JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
  LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
  LEFT JOIN public.eam_task_lists t ON t.tenant_id=w.tenant_id AND t.id=w.task_list_id
  WHERE w.tenant_id=_tenant AND w.id=_id;
  IF r IS NULL THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN r;
END $function$
;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES ('read_recent_issues','eam_read_recent_issues',true);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
