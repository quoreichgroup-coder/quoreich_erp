-- V465 : planification, le réalisé à côté du prévu (Gantt, lignes Plan et Réel).
-- Aucune table, aucune donnée modifiée : deux fonctions de lecture.
--  1. eam_order_actual : premier et dernier jour réellement travaillés et heures réelles d'un ordre, d'après ses
--     confirmations de temps. Une confirmation contre-passée ne compte pas dans les dates ; les heures sont nettes.
--  2. eam_read_planning : chaque ordre ouvert porte son réalisé ; avec with_done, la réponse ajoute « done_orders »,
--     les ordres techniquement clôturés dont le prévu ou le réalisé recoupe la fenêtre. Ils n'entrent ni dans la
--     charge ni dans les conflits, qui restent ceux des ordres ouverts.

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_actual(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object(
    'actual_start',min(t.work_date) FILTER (WHERE t.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r
       WHERE r.tenant_id=t.tenant_id AND r.reversal_of=t.id)),
    'actual_end',max(t.work_date) FILTER (WHERE t.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r
       WHERE r.tenant_id=t.tenant_id AND r.reversal_of=t.id)),
    'actual_hours',coalesce(sum(t.hours),0))
  FROM public.eam_confirmations t WHERE t.tenant_id=_tenant AND t.work_order_id=_order;
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_planning(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _from date; _to date; _orders jsonb; _load jsonb; _conflicts jsonb:='[]'; _done jsonb:='[]';
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to','baseline_id','with_done']);
  _from:=qerp_module_internal.eam_date(_data,'from',CURRENT_DATE-7);
  _to:=qerp_module_internal.eam_date(_data,'to',_from+41);
  IF _to<_from OR _to-_from>186 THEN RAISE EXCEPTION 'Fenêtre de planification de un jour à six mois' USING ERRCODE='22023'; END IF;
  -- Ordres ouverts : carnet (sans date) et planifiés dans la fenêtre.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,
      'priority',w.priority,'equipment_id',w.equipment_id,'equipment_code',e.code,'equipment_name',e.name,'planned_start',w.planned_start,
      'planned_end',coalesce(w.planned_end,w.planned_start),'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,
      'version',w.version,'parent_id',w.parent_id,
      'parent_number',(SELECT x.number FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.id=w.parent_id),
      'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),
      'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'seq',o.seq,'description',o.description,'planned_hours',o.planned_hours,
          'work_center_id',o.work_center_id,'work_center_code',c.code,'scheduled_on',o.scheduled_on) ORDER BY o.seq)
        FROM public.eam_work_order_operations o LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
        WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
      'baseline_start',b.planned_start,'baseline_end',b.planned_end)||qerp_module_internal.eam_order_actual(w.tenant_id,w.id)
      ORDER BY w.planned_start NULLS FIRST,w.priority DESC,w.number),'[]')
    INTO _orders
    FROM public.eam_work_orders w
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.eam_baseline_items b ON b.tenant_id=w.tenant_id AND b.work_order_id=w.id
      AND b.baseline_id=qerp_module_internal.eam_uuid(_data,'baseline_id')
   WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')
     AND (w.planned_start IS NULL OR (w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from));
  -- Ordres terminés de la fenêtre, à la demande : ils servent à comparer le prévu au réalisé, jamais à la charge ni aux conflits.
  IF qerp_module_internal.eam_bool(_data,'with_done',false) THEN
    SELECT coalesce(jsonb_agg(x.j ORDER BY x.start_day,x.number),'[]') INTO _done FROM (
      SELECT w.number,coalesce(w.planned_start,(a.j->>'actual_start')::date) AS start_day,
        jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,'priority',w.priority,
          'equipment_id',w.equipment_id,'equipment_code',e.code,'equipment_name',e.name,'planned_start',w.planned_start,
          'planned_end',coalesce(w.planned_end,w.planned_start),'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,
          'version',w.version,'parent_id',w.parent_id,
          'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id))||a.j AS j
      FROM public.eam_work_orders w
      JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
      CROSS JOIN LATERAL (SELECT qerp_module_internal.eam_order_actual(w.tenant_id,w.id) AS j) a
      WHERE w.tenant_id=_tenant AND w.status='technically_closed'
        AND ((w.planned_start IS NOT NULL AND w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from)
          OR ((a.j->>'actual_start')::date<=_to AND (a.j->>'actual_end')::date>=_from))) x;
  END IF;
  -- Capacité et charge par poste et par jour.
  SELECT coalesce(jsonb_agg(jsonb_build_object('work_center_id',c.id,'code',c.code,'name',c.name,'days',
      (SELECT jsonb_agg(jsonb_build_object('day',d::date,'capacity',qerp_module_internal.eam_capacity(c,d::date),
          'load',coalesce((SELECT sum(o.planned_hours) FROM public.eam_work_order_operations o JOIN public.eam_work_orders w
            ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id WHERE o.tenant_id=c.tenant_id AND o.work_center_id=c.id
            AND o.scheduled_on=d::date AND w.status IN ('draft','released','in_progress')),0)) ORDER BY d)
        FROM generate_series(_from,_to,interval '1 day') d)) ORDER BY c.code),'[]')
    INTO _load FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.active;
  -- Conflits.
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','overload','work_center_code',x->>'code','day',d->>'day',
      'capacity',(d->>'capacity')::numeric,'load',(d->>'load')::numeric))
    FROM jsonb_array_elements(_load) x, jsonb_array_elements(x->'days') d WHERE (d->>'load')::numeric>(d->>'capacity')::numeric),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','outside_window','order_number',w.number,'operation',o.seq,'day',o.scheduled_on))
    FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
    WHERE o.tenant_id=_tenant AND o.scheduled_on BETWEEN _from AND _to AND w.status IN ('draft','released','in_progress')
      AND (w.planned_start IS NULL OR o.scheduled_on<w.planned_start OR o.scheduled_on>coalesce(w.planned_end,w.planned_start))),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','equipment_overlap','equipment_code',e.code,
      'order_number',a.number,'other_number',b.number))
    FROM public.eam_work_orders a JOIN public.eam_work_orders b ON b.tenant_id=a.tenant_id AND b.equipment_id=a.equipment_id AND b.number>a.number
    JOIN public.inventory_equipment e ON e.tenant_id=a.tenant_id AND e.id=a.equipment_id
    WHERE a.tenant_id=_tenant AND a.status IN ('draft','released','in_progress') AND b.status IN ('draft','released','in_progress')
      AND a.planned_start IS NOT NULL AND b.planned_start IS NOT NULL
      AND a.planned_start<=coalesce(b.planned_end,b.planned_start) AND b.planned_start<=coalesce(a.planned_end,a.planned_start)
      AND a.planned_start<=_to AND coalesce(a.planned_end,a.planned_start)>=_from
      -- Un ordre supérieur et ses sous-ordres se recouvrent par construction : ce n'est pas un conflit.
      AND b.id NOT IN (SELECT qerp_module_internal.eam_order_descendants(_tenant,a.id))
      AND a.id NOT IN (SELECT qerp_module_internal.eam_order_descendants(_tenant,b.id))),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','outside_parent','order_number',w.number,
      'other_number',p.number))
    FROM public.eam_work_orders w JOIN public.eam_work_orders p ON p.tenant_id=w.tenant_id AND p.id=w.parent_id
    WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress') AND p.status IN ('draft','released','in_progress')
      AND w.planned_start IS NOT NULL AND p.planned_start IS NOT NULL
      AND (w.planned_start<p.planned_start OR coalesce(w.planned_end,w.planned_start)>coalesce(p.planned_end,p.planned_start))
      AND w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','shutdown_missing','order_number',w.number))
    FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.requires_shutdown AND w.shutdown_id IS NULL
      AND w.status IN ('draft','released','in_progress')),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','material_shortage','order_number',w.number,
      'item_code',x->>'item_code','shortage',(x->>'shortage')::numeric,'residual',(x->>'residual')::numeric))
    FROM public.eam_work_orders w, jsonb_array_elements(qerp_module_internal.eam_availability(w.tenant_id,w.id)) x
    WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress') AND w.planned_start BETWEEN _from AND _to
      AND (x->>'shortage')::numeric>0),'[]');
  RETURN jsonb_build_object('from',_from,'to',_to,'orders',_orders,'done_orders',_done,'work_centers',_load,'conflicts',_conflicts,
    'shutdowns',coalesce((SELECT jsonb_agg(to_jsonb(s)-'tenant_id'||jsonb_build_object('orders',
        (SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=s.tenant_id AND w.shutdown_id=s.id AND w.status<>'cancelled'))
        ORDER BY s.start_date) FROM public.eam_shutdowns s WHERE s.tenant_id=_tenant),'[]'),
    'calendars',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id'||jsonb_build_object('exceptions',
        coalesce((SELECT jsonb_agg(to_jsonb(d)-'tenant_id' ORDER BY d.day) FROM public.eam_calendar_days d WHERE d.calendar_id=c.id),'[]'))
        ORDER BY c.code) FROM public.eam_calendars c WHERE c.tenant_id=_tenant),'[]'),
    'baselines',coalesce((SELECT jsonb_agg(to_jsonb(b)-'tenant_id'||jsonb_build_object('orders',
        (SELECT count(*) FROM public.eam_baseline_items i WHERE i.baseline_id=b.id)) ORDER BY b.created_at DESC)
        FROM public.eam_baselines b WHERE b.tenant_id=_tenant),'[]'));
END $$;

-- Comme V436 à V464 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
