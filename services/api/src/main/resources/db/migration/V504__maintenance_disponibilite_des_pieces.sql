-- Disponibilité des pièces d'un ordre de travail (WM-5) : pour chaque pièce, un statut, la date de livraison prévue, les demandes
-- et commandes liées et le stock des autres dépôts ; pour l'ordre, le pire statut. Tout est calculé à la lecture : aucune colonne
-- ni réglage. Le contrôle de libération et le planning parlent de la livraison prévue.

CREATE INDEX IF NOT EXISTS eam_order_requisitions_material_idx ON public.eam_order_requisitions(tenant_id,material_id);
CREATE INDEX IF NOT EXISTS eam_order_requisitions_order_idx ON public.eam_order_requisitions(tenant_id,work_order_id);

-- Statuts : done (plus rien à sortir), stock, delivery (livrée au plus tard le jour du début prévu), at_risk (en retard, sans date
-- ou après le début), requested (demandée, pas encore commandée), missing (reste à demander).
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_availability(_tenant uuid, _order uuid)
RETURNS jsonb LANGUAGE sql STABLE COST 1000 SET search_path TO 'pg_catalog','public' AS $function$
  WITH need AS (
    SELECT m.*,i.code AS item_code,i.name AS item_name,h.name AS warehouse_name,w.planned_start AS need_on,
      greatest(m.planned_quantity-m.issued_quantity+m.returned_quantity,0) AS to_issue,
      coalesce((SELECT sum(l.quantity_on_hand) FROM public.item_locations l WHERE l.tenant_id=m.tenant_id AND l.item_id=m.item_id
        AND l.warehouse_id=m.warehouse_id),0) AS on_hand,
      -- Demandé encore attendu : quantité demandée moins ce qui a déjà été reçu (réceptions validées) sur les
      -- lignes de commande issues de la ligne de demande.
      coalesce((SELECT sum(greatest(x.quantity-coalesce((SELECT sum(g.quantity_received) FROM public.po_lines pl
            JOIN public.gr_lines g ON g.po_line_id=pl.id JOIN public.goods_receipts r2 ON r2.id=g.gr_id AND r2.status='completed'
           WHERE pl.requisition_line_id=x.requisition_line_id),0),0))
        FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
        WHERE x.tenant_id=m.tenant_id AND x.material_id=m.id AND r.status NOT IN ('rejected','cancelled')
          -- Convertie en commandes toutes annulées : plus personne n'achète la pièce, elle redevient à demander.
          AND (NOT EXISTS (SELECT 1 FROM public.po_lines pl WHERE pl.requisition_line_id=x.requisition_line_id)
            OR EXISTS (SELECT 1 FROM public.po_lines pl JOIN public.purchase_orders p ON p.id=pl.po_id
               WHERE pl.requisition_line_id=x.requisition_line_id AND p.status<>'cancelled'))),0) AS requested
    FROM public.eam_work_order_materials m
    JOIN public.eam_work_orders w ON w.tenant_id=m.tenant_id AND w.id=m.work_order_id
    JOIN public.items i ON i.tenant_id=m.tenant_id AND i.id=m.item_id
    JOIN public.warehouses h ON h.tenant_id=m.tenant_id AND h.id=m.warehouse_id
    WHERE m.tenant_id=_tenant AND m.work_order_id=_order
  ), others AS (
    SELECT n.id,
      coalesce((SELECT sum(greatest(l.quantity-coalesce(l.quantity_delivered,0),0)) FROM public.so_lines l JOIN public.sales_orders s ON s.id=l.so_id
        WHERE s.tenant_id=n.tenant_id AND s.status IN ('confirmed','partially_delivered') AND l.item_id=n.item_id AND l.warehouse_id=n.warehouse_id),0)
      +coalesce((SELECT sum(greatest(o.planned_quantity-o.issued_quantity+o.returned_quantity,0)) FROM public.eam_work_order_materials o
        JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
        WHERE o.tenant_id=n.tenant_id AND o.item_id=n.item_id AND o.warehouse_id=n.warehouse_id AND o.id<>n.id
          AND w.status IN ('released','in_progress')),0) AS reserved_by_others
    FROM need n
  ), orders AS (
    -- Commandes nées des demandes de l'ordre ; seules les commandes approuvées promettent une livraison.
    SELECT n.id,p.id AS po_id,p.po_number,p.status,s.name AS supplier_name,
      coalesce(p.supplier_confirmed_date,pl.expected_date,p.expected_date) AS expected_on,
      p.status IN ('approved','ordered','partially_received') AS firm,
      greatest(pl.quantity-coalesce((SELECT sum(g.quantity_received) FROM public.gr_lines g
        JOIN public.goods_receipts r2 ON r2.id=g.gr_id AND r2.status='completed' WHERE g.po_line_id=pl.id),0),0) AS open_quantity
    FROM need n JOIN public.eam_order_requisitions x ON x.tenant_id=n.tenant_id AND x.material_id=n.id
    JOIN public.po_lines pl ON pl.requisition_line_id=x.requisition_line_id
    JOIN public.purchase_orders p ON p.tenant_id=n.tenant_id AND p.id=pl.po_id AND p.status<>'cancelled'
    LEFT JOIN public.suppliers s ON s.tenant_id=p.tenant_id AND s.id=p.supplier_id
  ), firm AS (
    SELECT o.id,sum(o.open_quantity) AS ordered,bool_or(o.expected_on IS NULL) AS undated,
      min(o.expected_on) AS first_on,max(o.expected_on) AS last_on
    FROM orders o WHERE o.firm AND o.open_quantity>0 GROUP BY o.id
  ), figures AS (
    SELECT n.*,o.reserved_by_others,greatest(n.on_hand-o.reserved_by_others,0) AS available,
      greatest(n.to_issue-greatest(n.on_hand-o.reserved_by_others,0),0) AS shortage,
      greatest(n.to_issue-greatest(n.on_hand-o.reserved_by_others,0)-n.requested,0) AS residual,
      coalesce(f.ordered,0) AS ordered,f.undated,f.first_on,f.last_on
    FROM need n JOIN others o ON o.id=n.id LEFT JOIN firm f ON f.id=n.id
  ), judged AS (
    SELECT g.*,CASE
        WHEN g.to_issue=0 THEN 'done' WHEN g.shortage=0 THEN 'stock' WHEN g.residual>0 THEN 'missing'
        WHEN g.ordered<g.shortage THEN 'requested'
        WHEN g.undated OR g.first_on<CURRENT_DATE OR g.last_on>g.need_on THEN 'at_risk' ELSE 'delivery' END AS part_status
    FROM figures g
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('material_id',j.id,'item_id',j.item_id,'item_code',j.item_code,'item_name',j.item_name,
      'warehouse_id',j.warehouse_id,'warehouse_name',j.warehouse_name,'planned',j.planned_quantity,'to_issue',j.to_issue,
      'on_hand',j.on_hand,'reserved_by_others',j.reserved_by_others,'available',j.available,'shortage',j.shortage,
      'requested',j.requested,'residual',j.residual,
      'status',j.part_status,'need_on',j.need_on,
      'expected_on',CASE WHEN j.part_status IN ('delivery','at_risk') AND NOT j.undated THEN j.last_on END,
      'overdue',j.part_status='at_risk' AND coalesce(j.first_on<CURRENT_DATE,false),
      'purchases',CASE WHEN j.to_issue=0 THEN '[]'::jsonb ELSE
        coalesce((SELECT jsonb_agg(jsonb_build_object('kind','po','id',o.po_id,'number',o.po_number,'status',o.status,
            'supplier_name',o.supplier_name,'quantity',o.open_quantity,'expected_on',o.expected_on) ORDER BY o.expected_on NULLS LAST,o.po_number)
          FROM orders o WHERE o.id=j.id AND o.open_quantity>0),'[]')
        ||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','pr','id',r.id,'number',r.pr_number,'status',r.status,
            'quantity',x.quantity) ORDER BY r.pr_number)
          FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
          WHERE x.tenant_id=j.tenant_id AND x.material_id=j.id AND r.status NOT IN ('rejected','cancelled')
            AND NOT EXISTS (SELECT 1 FROM public.po_lines pl WHERE pl.requisition_line_id=x.requisition_line_id)),'[]') END,
      'elsewhere',CASE WHEN j.shortage=0 THEN '[]'::jsonb ELSE
        coalesce((SELECT jsonb_agg(jsonb_build_object('warehouse_name',h.name,'on_hand',s.quantity) ORDER BY h.name)
          FROM (SELECT l.warehouse_id,sum(l.quantity_on_hand) AS quantity FROM public.item_locations l
                 WHERE l.tenant_id=j.tenant_id AND l.item_id=j.item_id AND l.warehouse_id<>j.warehouse_id GROUP BY 1) s
          JOIN public.warehouses h ON h.tenant_id=j.tenant_id AND h.id=s.warehouse_id AND h.status='active' WHERE s.quantity>0),'[]') END)
    ORDER BY j.item_code),'[]')
  FROM judged j
$function$;

-- L'ordre a le pire statut de ses pièces encore à sortir ; sa date est la dernière livraison quand toutes sont datées.
CREATE FUNCTION qerp_module_internal.eam_order_parts(_tenant uuid, _order uuid)
RETURNS jsonb LANGUAGE sql STABLE COST 1000 SET search_path TO 'pg_catalog','public' AS $function$
  SELECT CASE WHEN count(*)>0 THEN jsonb_build_object(
      'status',(ARRAY['stock','delivery','at_risk','requested','missing'])[max(array_position(ARRAY['stock','delivery','at_risk','requested','missing'],a->>'status'))],
      'short',count(*) FILTER (WHERE a->>'status'<>'stock'),
      'expected_on',CASE WHEN bool_and(a->>'status'='stock' OR a->>'expected_on' IS NOT NULL) THEN max((a->>'expected_on')::date) END) END
  FROM jsonb_array_elements(qerp_module_internal.eam_availability(_tenant,_order)) a WHERE a->>'status'<>'done'
$function$;

-- Liste des ordres : disponibilité des pièces, et filtre des ordres dont une pièce n'est pas en stock.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_orders(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _status text[]; _search text; _from date; _to date; _pfrom date; _pto date; _late boolean; _waiting boolean; _short boolean; _limit integer; _total integer; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['status','search','from','to','planned_from','planned_to','late','waiting','parts_short','limit']);
  _status:=qerp_module_internal.eam_list_statuses(_data,ARRAY['draft','released','in_progress','technically_closed','cancelled']);
  _search:=nullif(btrim(qerp_module_internal.eam_text(_data,'search',100)),'');
  _from:=qerp_module_internal.eam_date(_data,'from',NULL); _to:=qerp_module_internal.eam_date(_data,'to',NULL);
  _pfrom:=qerp_module_internal.eam_date(_data,'planned_from',NULL); _pto:=qerp_module_internal.eam_date(_data,'planned_to',NULL);
  _late:=qerp_module_internal.eam_bool(_data,'late',false); _waiting:=qerp_module_internal.eam_bool(_data,'waiting',false);
  _short:=qerp_module_internal.eam_bool(_data,'parts_short',false);
  _limit:=qerp_module_internal.eam_list_limit(_data);
  WITH f AS (
    SELECT w.id,w.created_at FROM public.eam_work_orders w
      JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
     WHERE w.tenant_id=_tenant AND (_status IS NULL OR w.status=ANY(_status))
       AND (_from IS NULL OR w.created_at::date>=_from) AND (_to IS NULL OR w.created_at::date<=_to)
       AND ((_pfrom IS NULL AND _pto IS NULL) OR (w.planned_start IS NOT NULL
            AND (_pto IS NULL OR w.planned_start<=_pto) AND (_pfrom IS NULL OR coalesce(w.planned_end,w.planned_start)>=_pfrom)))
       AND (NOT _late OR (w.status IN ('draft','released','in_progress') AND coalesce(w.planned_end,w.planned_start)<CURRENT_DATE))
       AND (NOT _waiting OR EXISTS (SELECT 1 FROM public.eam_order_waits x WHERE x.tenant_id=_tenant AND x.work_order_id=w.id AND x.ended_at IS NULL))
       AND (NOT _short OR (w.status IN ('draft','released','in_progress')
            AND coalesce(qerp_module_internal.eam_order_parts(_tenant,w.id)->>'status','stock')<>'stock'))
       AND (_search IS NULL OR w.number ILIKE '%'||_search||'%' OR w.title ILIKE '%'||_search||'%'
            OR e.code ILIKE '%'||_search||'%' OR e.name ILIKE '%'||_search||'%')),
  page AS (SELECT f.id FROM f ORDER BY f.created_at DESC,f.id LIMIT _limit),
  c AS (SELECT c.work_order_id,sum(c.hours) AS h FROM public.eam_confirmations c JOIN page p ON p.id=c.work_order_id
         WHERE c.tenant_id=_tenant GROUP BY 1),
  o AS (SELECT o.work_order_id,sum(o.planned_hours) AS h FROM public.eam_work_order_operations o JOIN page p ON p.id=o.work_order_id
         WHERE o.tenant_id=_tenant GROUP BY 1),
  m AS (SELECT m.work_order_id,sum(m.issued_value-m.returned_value) AS v,count(*) AS n FROM public.eam_work_order_materials m JOIN page p ON p.id=m.work_order_id
         WHERE m.tenant_id=_tenant GROUP BY 1)
  SELECT (SELECT count(*) FROM f),
    coalesce((SELECT jsonb_agg(to_jsonb(w)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
        'notification_number',n.number,
        'parent_number',(SELECT x.number FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.id=w.parent_id),
        'children',(SELECT count(*) FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.parent_id=w.id),
        'actual_hours',coalesce(c.h,0),'planned_hours',coalesce(o.h,0),'parts_value',coalesce(m.v,0),
        'late',w.status IN ('draft','released','in_progress') AND coalesce(w.planned_end,w.planned_start)<CURRENT_DATE,
        'waiting',qerp_module_internal.eam_open_wait(_tenant,w.id),
        'parts',CASE WHEN m.n>0 AND w.status IN ('draft','released','in_progress') THEN qerp_module_internal.eam_order_parts(_tenant,w.id) END,
        'planned_cost',CASE WHEN k.total=0 AND o.h IS NULL AND m.n IS NULL THEN NULL ELSE k.total END,
        'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'seq',p.seq,'description',p.description,
            'planned_hours',p.planned_hours,'crew_size',p.crew_size,'work_center_code',wc.code,
            'actual_hours',coalesce((SELECT sum(t.hours) FROM public.eam_confirmations t
               WHERE t.tenant_id=p.tenant_id AND t.work_order_id=p.work_order_id AND t.operation_id=p.id),0),
            -- Terminée : une confirmation finale la vise (ou vise tout l'ordre) et n'a pas été contre-passée.
            'done',EXISTS (SELECT 1 FROM public.eam_confirmations t
               WHERE t.tenant_id=p.tenant_id AND t.work_order_id=p.work_order_id AND t.is_final
                 AND (t.operation_id=p.id OR t.operation_id IS NULL)
                 AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=t.tenant_id AND r.reversal_of=t.id)))
            ORDER BY p.seq)
          FROM public.eam_work_order_operations p
          LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=p.tenant_id AND wc.id=p.work_center_id
          WHERE p.tenant_id=w.tenant_id AND p.work_order_id=w.id),'[]'))
      ORDER BY w.created_at DESC,w.id)
    FROM page p JOIN public.eam_work_orders w ON w.tenant_id=_tenant AND w.id=p.id
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
    LEFT JOIN c ON c.work_order_id=w.id LEFT JOIN o ON o.work_order_id=w.id LEFT JOIN m ON m.work_order_id=w.id
    CROSS JOIN LATERAL (SELECT (coalesce(w.financial_costs,qerp_module_internal.eam_costs_with_totals(
        qerp_module_internal.eam_order_costs(_tenant,w.id)))->>'planned_total')::numeric AS total) k),'[]')
    INTO _total,_rows;
  RETURN jsonb_build_object('orders',_rows,'total',_total,'limit',_limit);
END $function$;

-- Contrôle de libération : la livraison prévue est écrite à côté de la pièce qui manque.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_release_findings(_tenant uuid, _order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _c record; _out jsonb:='[]'; _msg text; _list text;
BEGIN
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order;
  IF NOT FOUND THEN RETURN _out; END IF;
  FOR _c IN SELECT c.check_code,c.mode FROM public.eam_release_checks c WHERE c.tenant_id=_tenant
            ORDER BY array_position(ARRAY['description','dates','planned_hours','crew_size','work_center','scheduled_day','assignee','parts'],c.check_code) LOOP
    _msg:=NULL;
    IF _c.check_code='dates' THEN
      IF _w.planned_start IS NULL OR _w.planned_end IS NULL THEN _msg:='Début et fin prévus à saisir'; END IF;
    ELSIF _c.check_code='description' THEN
      IF nullif(btrim(_w.description),'') IS NULL THEN _msg:='Description à saisir'; END IF;
    ELSIF _c.check_code='planned_hours' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND coalesce(o.planned_hours,0)=0;
      IF _list IS NOT NULL THEN _msg:='Durée prévue manquante (opération '||_list||')'; END IF;
    ELSIF _c.check_code='crew_size' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.crew_size IS NULL;
      IF _list IS NOT NULL THEN _msg:='Effectif manquant (opération '||_list||')'; END IF;
    ELSIF _c.check_code='work_center' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.work_center_id IS NULL;
      IF _list IS NOT NULL THEN _msg:='Poste de travail manquant (opération '||_list||')'; END IF;
    ELSIF _c.check_code='scheduled_day' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.scheduled_on IS NULL;
      IF _list IS NOT NULL THEN _msg:='Jour prévu manquant (opération '||_list||')';
      ELSE
        SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
         WHERE o.tenant_id=_tenant AND o.work_order_id=_order
           AND ((_w.planned_start IS NOT NULL AND o.scheduled_on<_w.planned_start) OR (_w.planned_end IS NOT NULL AND o.scheduled_on>_w.planned_end));
        IF _list IS NOT NULL THEN _msg:='Jour prévu hors des dates de l''ordre (opération '||_list||')'; END IF;
      END IF;
    ELSIF _c.check_code='assignee' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.assigned_to IS NULL;
      IF _list IS NOT NULL THEN _msg:='Personne non affectée (opération '||_list||')'; END IF;
    ELSIF _c.check_code='parts' THEN
      SELECT string_agg((a->>'item_code')||coalesce(' : livraison prévue le '||to_char((a->>'expected_on')::date,'DD/MM/YYYY'),''),', ' ORDER BY a->>'item_code') INTO _list
        FROM jsonb_array_elements(qerp_module_internal.eam_availability(_tenant,_order)) a WHERE (a->>'shortage')::numeric>0;
      IF _list IS NOT NULL THEN _msg:='Pièces non disponibles ('||_list||')'; END IF;
    END IF;
    IF _msg IS NOT NULL THEN
      _out:=_out||jsonb_build_object('check',_c.check_code,'mode',_c.mode,'message',_msg);
    END IF;
  END LOOP;
  RETURN _out;
END $function$;

-- Planning : une pièce qui arrive à temps n'est plus un conflit ; les autres donnent leur date.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_planning(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
      'item_code',x->>'item_code','shortage',(x->>'shortage')::numeric,'residual',(x->>'residual')::numeric,
      'expected_on',x->>'expected_on'))
    FROM public.eam_work_orders w, jsonb_array_elements(qerp_module_internal.eam_availability(w.tenant_id,w.id)) x
    WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress') AND w.planned_start BETWEEN _from AND _to
      -- Une pièce livrée au plus tard le jour du début n'est pas un conflit.
      AND x->>'status' IN ('at_risk','requested','missing')),'[]');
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
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
