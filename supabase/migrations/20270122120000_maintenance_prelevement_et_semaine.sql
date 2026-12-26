-- V500 — Maintenance : prélèvement à part, sortie non prévue, semaine des ressources.
--
-- Référence : retours du propriétaire du 26/12/2026. SAP sépare la liste de prélèvement de l'ordre et distingue deux sorties :
-- prévue (elle consomme la réservation de l'ordre) et non prévue (mouvement 261 saisi avec le numéro de l'ordre).
--
--   read_pick_orders   : ordres ouverts qui ont encore des pièces à sortir ; point de départ du magasinier.
--   read_issue_stock   : articles présents dans un dépôt, avec la part déjà promise aux ordres.
--   issue_unplanned    : sortie d'un consommable ou d'une pièce non prévus, sur un ordre ouvert. La quantité prévue restante
--                        est servie d'abord ; seul l'excédent s'ajoute à l'ordre. Le mouvement et l'écriture restent ceux de
--                        eam_move_parts, sans copie : un seul chemin de sortie du stock.
--   read_week_resources: disponible, prévu, réalisé et travail ajouté, par jour et par personne ; motifs de report.
--   objectif « load »  : taux de charge visé, facultatif, avec les autres objectifs de la société.

CREATE FUNCTION qerp_module_internal.eam_read_pick_orders(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object('today',CURRENT_DATE,'orders',coalesce((
    WITH need AS (
      SELECT m.work_order_id,h.code AS warehouse,m.planned_quantity-(m.issued_quantity-m.returned_quantity) AS qty,
        (SELECT coalesce(sum(l.quantity_on_hand),0) FROM public.item_locations l
          WHERE l.tenant_id=_tenant AND l.item_id=m.item_id AND l.warehouse_id=m.warehouse_id) AS on_hand
      FROM public.eam_work_order_materials m JOIN public.eam_work_orders w ON w.tenant_id=m.tenant_id AND w.id=m.work_order_id
      JOIN public.warehouses h ON h.tenant_id=m.tenant_id AND h.id=m.warehouse_id
      WHERE m.tenant_id=_tenant AND w.status IN ('released','in_progress') AND m.planned_quantity>m.issued_quantity-m.returned_quantity),
    line AS (SELECT n.work_order_id,count(*) AS lines,count(*) FILTER (WHERE n.on_hand<n.qty) AS short,
        string_agg(DISTINCT n.warehouse,', ' ORDER BY n.warehouse) AS warehouses FROM need n GROUP BY n.work_order_id)
    SELECT jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'status',w.status,'priority',w.priority,
        'planned_start',w.planned_start,'equipment_code',e.code,'equipment_name',e.name,'lines',l.lines,'short',l.short,
        'warehouses',l.warehouses) ORDER BY w.planned_start NULLS LAST,w.number)
    FROM line l JOIN public.eam_work_orders w ON w.tenant_id=_tenant AND w.id=l.work_order_id
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id),'[]'));
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_issue_stock(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _wh uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['warehouse_id']);
  _wh:=qerp_module_internal.eam_uuid(_data,'warehouse_id',true);
  PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_wh;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('items',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',i.id,'code',i.code,'name',i.name,'unit',i.unit,'tracking_mode',i.tracking_mode,
        'on_hand',s.qty,'reserved',coalesce(r.qty,0)) ORDER BY i.code)
    FROM (SELECT l.item_id,sum(l.quantity_on_hand) AS qty FROM public.item_locations l
           WHERE l.tenant_id=_tenant AND l.warehouse_id=_wh GROUP BY l.item_id HAVING sum(l.quantity_on_hand)>0) s
    JOIN public.items i ON i.tenant_id=_tenant AND i.id=s.item_id AND i.status='active' AND coalesce(i.item_type,'stock')='stock'
    LEFT JOIN (SELECT m.item_id,sum(m.planned_quantity-(m.issued_quantity-m.returned_quantity)) AS qty
        FROM public.eam_work_order_materials m JOIN public.eam_work_orders w ON w.tenant_id=m.tenant_id AND w.id=m.work_order_id
       WHERE m.tenant_id=_tenant AND m.warehouse_id=_wh AND w.status IN ('released','in_progress')
         AND m.planned_quantity>m.issued_quantity-m.returned_quantity GROUP BY m.item_id) r ON r.item_id=i.id),'[]'));
END $$;

CREATE FUNCTION qerp_module_internal.eam_issue_unplanned(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _item public.items%ROWTYPE; _wh uuid; _qty numeric; _extra numeric; _left numeric;
  _id uuid; _reason text; _moves jsonb:='[]'; _seen text[]:='{}'; _key text;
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
    _id:=NULL;
    SELECT m.id,greatest(m.planned_quantity-(m.issued_quantity-m.returned_quantity),0) INTO _id,_left
      FROM public.eam_work_order_materials m
     WHERE m.tenant_id=_tenant AND m.work_order_id=_w.id AND m.item_id=_item.id AND m.warehouse_id=_wh FOR UPDATE;
    IF _id IS NULL THEN
      INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity,added_quantity)
      VALUES (_tenant,_w.id,_item.id,_wh,_qty,_qty) RETURNING id INTO _id;
    ELSE
      _extra:=greatest(_qty-_left,0);
      IF _extra>0 THEN
        UPDATE public.eam_work_order_materials SET planned_quantity=planned_quantity+_extra,added_quantity=added_quantity+_extra WHERE id=_id;
      END IF;
    END IF;
    _moves:=_moves||jsonb_build_object('material_id',_id,'quantity',_qty);
  END LOOP;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'issue_unplanned',jsonb_build_object('reason',_reason,'lines',_data->'lines'));
  -- Même transaction : si la sortie est refusée (stock, période, section analytique), l'ajout à l'ordre disparaît avec elle.
  RETURN qerp_module_internal.eam_move_parts(_tenant,jsonb_strip_nulls(jsonb_build_object('id',_w.id,'expected_version',_w.version,
    'movement_date',_data->'movement_date','lines',_moves)),false);
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_week_resources(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _first date; _last date; _center uuid; _hr boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['week','work_center_id']);
  _first:=date_trunc('week',qerp_module_internal.eam_date(_data,'week',CURRENT_DATE))::date; _last:=_first+6;
  _center:=qerp_module_internal.eam_uuid(_data,'work_center_id');
  IF _center IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_center) THEN
    RAISE EXCEPTION 'Poste de travail introuvable dans la société active' USING ERRCODE='42501';
  END IF;
  _hr:=(qerp_module_internal.eam_settings_of(_tenant)->>'hr_holidays_off')::boolean;
  RETURN (WITH day AS (SELECT _first+g AS d FROM generate_series(0,6) g),
  -- Terminée dans sa semaine : même règle que le respect du planning (V486).
  op AS (
    SELECT o.id,o.seq,o.description,o.scheduled_on AS d,coalesce(o.planned_hours,0) AS hours,coalesce(o.crew_size,1) AS crew,o.assigned_to,
        w.id AS order_id,w.number,w.title,w.emergency,wc.code AS center,
        EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=o.tenant_id AND c.work_order_id=o.work_order_id
            AND (c.operation_id=o.id OR c.operation_id IS NULL) AND c.is_final AND c.reversal_of IS NULL AND c.work_date<=_last
            AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=c.tenant_id AND r.reversal_of=c.id)) AS done
      FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
      LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=o.tenant_id AND wc.id=o.work_center_id
     WHERE o.tenant_id=_tenant AND o.scheduled_on BETWEEN _first AND _last AND w.status<>'cancelled'
       AND (_center IS NULL OR o.work_center_id=_center)),
  -- Travail ajouté : urgence, ou heures passées sur une opération qui n'était pas prévue cette semaine-là.
  spent AS (
    SELECT c.work_date AS d,c.technician_id,c.hours,
        w.emergency OR coalesce(o.added_after_release,false)
          OR NOT EXISTS (SELECT 1 FROM public.eam_work_order_operations x WHERE x.tenant_id=c.tenant_id AND x.work_order_id=c.work_order_id
              AND (c.operation_id IS NULL OR x.id=c.operation_id) AND x.scheduled_on BETWEEN _first AND _last) AS extra
      FROM public.eam_confirmations c JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id
      LEFT JOIN public.eam_work_order_operations o ON o.tenant_id=c.tenant_id AND o.id=c.operation_id
     WHERE c.tenant_id=_tenant AND c.work_date BETWEEN _first AND _last AND (_center IS NULL OR o.work_center_id=_center)
    UNION ALL
    SELECT n.observed_at::date,n.reported_by,n.activity_hours,true FROM public.eam_notifications n
     WHERE n.tenant_id=_tenant AND n.activity_hours IS NOT NULL AND n.observed_at::date BETWEEN _first AND _last AND _center IS NULL),
  member AS (
    SELECT DISTINCT m.employee_id,(SELECT e.user_id FROM public.employees e WHERE e.tenant_id=_tenant AND e.id=m.employee_id) AS user_id
      FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
     WHERE m.tenant_id=_tenant AND c.active AND (_center IS NULL OR c.work_center_id=_center)
       AND m.valid_from<=_last AND (m.valid_to IS NULL OR m.valid_to>=_first)),
  person AS (
    SELECT employee_id::text AS id,employee_id,user_id,qerp_module_internal.eam_employee_name(_tenant,employee_id) AS name FROM member
    UNION ALL
    SELECT u.id::text,NULL,u.id,qerp_module_internal.eam_person_name(u.id)
      FROM (SELECT assigned_to AS id FROM op UNION SELECT technician_id FROM spent) u
     WHERE u.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM member m WHERE m.user_id=u.id))
  SELECT jsonb_build_object('from',_first,'to',_last,'today',CURRENT_DATE,
    'days',(SELECT jsonb_agg(jsonb_build_object('day',day.d,
        'available',(SELECT round(coalesce(sum(qerp_module_internal.eam_capacity(c,day.d)),0),2) FROM public.eam_work_centers c
           WHERE c.tenant_id=_tenant AND c.active AND (_center IS NULL OR c.id=_center)),
        'planned',(SELECT coalesce(sum(op.hours),0) FROM op WHERE op.d=day.d),
        'done',(SELECT coalesce(sum(op.hours),0) FROM op WHERE op.d=day.d AND op.done),
        'operations',(SELECT count(*) FROM op WHERE op.d=day.d),
        'operations_done',(SELECT count(*) FROM op WHERE op.d=day.d AND op.done),
        'actual',(SELECT coalesce(sum(s.hours),0) FROM spent s WHERE s.d=day.d),
        'extra',(SELECT coalesce(sum(s.hours),0) FROM spent s WHERE s.d=day.d AND s.extra)) ORDER BY day.d) FROM day),
    'people',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'in_crew',p.employee_id IS NOT NULL,
        'days',(SELECT jsonb_agg(jsonb_build_object('day',day.d)||CASE WHEN p.employee_id IS NULL
              THEN jsonb_build_object('state','unknown','capacity',NULL)
              ELSE (SELECT jsonb_build_object('state',x->>'state','capacity',(x->>'hours')::numeric)
                FROM qerp_module_internal.eam_person_day(_tenant,p.employee_id,day.d,_hr) x) END
            ||jsonb_build_object('planned',(SELECT round(coalesce(sum(op.hours/op.crew),0),2) FROM op WHERE op.assigned_to=p.user_id AND op.d=day.d),
              'actual',(SELECT coalesce(sum(s.hours),0) FROM spent s WHERE s.technician_id=p.user_id AND s.d=day.d)) ORDER BY day.d) FROM day))
        ORDER BY (p.employee_id IS NULL),lower(p.name),p.id) FROM person p),'[]'),
    'unassigned',(SELECT coalesce(sum(op.hours),0) FROM op WHERE op.assigned_to IS NULL AND NOT op.done),
    'pending',coalesce((SELECT jsonb_agg(x.j ORDER BY x.d,x.number,x.seq) FROM (SELECT op.d,op.number,op.seq,jsonb_build_object('id',op.id,
          'order_id',op.order_id,'number',op.number,'title',op.title,'seq',op.seq,'description',op.description,'day',op.d,'hours',op.hours,
          'center',op.center,'person',qerp_module_internal.eam_person_name(op.assigned_to)) AS j
        FROM op WHERE NOT op.done AND op.d<CURRENT_DATE ORDER BY op.d,op.number,op.seq LIMIT 200) x),'[]'),
    'reasons',coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.label,'orders',x.n) ORDER BY x.n DESC,x.label) FROM (
        SELECT f.label,count(DISTINCT s.work_order_id) AS n FROM public.eam_order_reschedules s
          LEFT JOIN public.eam_references f ON f.tenant_id=s.tenant_id AND f.id=s.reason_id
         WHERE s.tenant_id=_tenant AND s.old_start BETWEEN _first AND _last AND s.new_start>s.old_start
           AND (_center IS NULL OR EXISTS (SELECT 1 FROM public.eam_work_order_operations o
             WHERE o.tenant_id=s.tenant_id AND o.work_order_id=s.work_order_id AND o.work_center_id=_center))
         GROUP BY f.label) x),'[]')));
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_pick_orders','eam_read_pick_orders',true),
  ('read_issue_stock','eam_read_issue_stock',true),
  ('issue_unplanned','eam_issue_unplanned',false),
  ('read_week_resources','eam_read_week_resources',true);

-- Reprise de V487 avec un objectif de plus : « load », taux de charge visé.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_reliability_settings(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _old public.eam_reliability_settings%ROWTYPE; _criteria jsonb; _targets jsonb; _k text; _v jsonb; _n numeric; _active integer:=0;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['expected_version','criteria','targets']);
  SELECT * INTO _old FROM public.eam_reliability_settings s WHERE s.tenant_id=_tenant FOR UPDATE;
  PERFORM qerp_module_internal.eam_version(_data,coalesce(_old.version,0));
  _criteria:=coalesce(_old.criteria,'{}'); _targets:=coalesce(_old.targets,'{}');
  IF _data ? 'criteria' THEN
    IF jsonb_typeof(_data->'criteria')<>'object' THEN RAISE EXCEPTION 'Classes de conséquence attendues' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_data->'criteria',ARRAY['safety','environment','production','cost']);
    FOR _k,_v IN SELECT * FROM jsonb_each(_data->'criteria') LOOP
      IF jsonb_typeof(_v)<>'object' THEN RAISE EXCEPTION 'Classe de conséquence invalide : %',_k USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_v,ARRAY['active','low','medium','high']);
      _criteria:=_criteria||jsonb_build_object(_k,jsonb_build_object('active',qerp_module_internal.eam_bool(_v,'active',true),
        'low',qerp_module_internal.eam_text(_v,'low',300),'medium',qerp_module_internal.eam_text(_v,'medium',300),
        'high',qerp_module_internal.eam_text(_v,'high',300)));
    END LOOP;
    SELECT count(*) INTO _active FROM unnest(ARRAY['safety','environment','production','cost']) d(code)
     WHERE coalesce((_criteria->d.code->>'active')::boolean,true);
    IF _active=0 THEN RAISE EXCEPTION 'Gardez au moins une conséquence à évaluer' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _data ? 'targets' THEN
    IF jsonb_typeof(_data->'targets')<>'object' THEN RAISE EXCEPTION 'Objectifs attendus' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_data->'targets',
      ARRAY['compliance','availability','schedule','planned_work','backlog_weeks','cost_ratio','load']);
    FOR _k IN SELECT jsonb_object_keys(_data->'targets') LOOP
      _n:=qerp_module_internal.eam_number(_data->'targets',_k);
      IF _n<=0 OR (_k NOT IN ('backlog_weeks','cost_ratio') AND _n>100) OR _n>1000 THEN
        RAISE EXCEPTION 'Objectif hors limites : plus de 0, et 100 au plus pour un pourcentage' USING ERRCODE='QG050';
      END IF;
      _targets:=CASE WHEN _n IS NULL THEN _targets-_k ELSE _targets||jsonb_build_object(_k,_n) END;
    END LOOP;
  END IF;
  INSERT INTO public.eam_reliability_settings(tenant_id,criteria,targets,updated_by) VALUES (_tenant,_criteria,_targets,auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET criteria=excluded.criteria,targets=excluded.targets,updated_by=excluded.updated_by,
    version=eam_reliability_settings.version+1,updated_at=now();
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'reliability_settings',_data-'expected_version');
  RETURN qerp_module_internal.eam_reliability_settings_of(_tenant);
END $function$
;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
