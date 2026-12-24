-- V464 : Maintenance. Liste des ordres : retard, période sur les dates prévues, coût prévu et opérations.
-- La liste (V462) ne filtrait que sur la date de création et ne rendait ni le retard, ni le coût prévu, ni les
-- opérations : l'écran ne pouvait donc pas offrir la situation « En retard », la période prévue, la colonne du coût
-- prévu ni le filtre sur une opération sans relire chaque ordre un par un.
-- Ajouts, sans table ni colonne :
--   « late » (vrai) : seulement les ordres en retard. Règle déjà utilisée par les indicateurs (V401, V437) : ordre non
--     terminé dont la fin prévue, à défaut le début prévu, est passée ;
--   « planned_from », « planned_to » : ordres dont les dates prévues recoupent la période ; un ordre sans date prévue
--     n'y entre pas ;
--   par ordre : « late », « planned_cost » (mêmes règles que la fiche de l'ordre et l'écran Coûts ; NULL quand rien
--     n'est prévu, pour ne pas afficher un zéro qui ressemblerait à une estimation) et « operations ».
-- Le reste est celui de V462.

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_orders(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _status text[]; _search text; _from date; _to date; _pfrom date; _pto date; _late boolean; _limit integer; _total integer; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['status','search','from','to','planned_from','planned_to','late','limit']);
  _status:=qerp_module_internal.eam_list_statuses(_data,ARRAY['draft','released','in_progress','technically_closed','cancelled']);
  _search:=nullif(btrim(qerp_module_internal.eam_text(_data,'search',100)),'');
  _from:=qerp_module_internal.eam_date(_data,'from',NULL); _to:=qerp_module_internal.eam_date(_data,'to',NULL);
  _pfrom:=qerp_module_internal.eam_date(_data,'planned_from',NULL); _pto:=qerp_module_internal.eam_date(_data,'planned_to',NULL);
  _late:=qerp_module_internal.eam_bool(_data,'late',false);
  _limit:=qerp_module_internal.eam_list_limit(_data);
  WITH f AS (
    SELECT w.id,w.created_at FROM public.eam_work_orders w
      JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
     WHERE w.tenant_id=_tenant AND (_status IS NULL OR w.status=ANY(_status))
       AND (_from IS NULL OR w.created_at::date>=_from) AND (_to IS NULL OR w.created_at::date<=_to)
       AND ((_pfrom IS NULL AND _pto IS NULL) OR (w.planned_start IS NOT NULL
            AND (_pto IS NULL OR w.planned_start<=_pto) AND (_pfrom IS NULL OR coalesce(w.planned_end,w.planned_start)>=_pfrom)))
       AND (NOT _late OR (w.status IN ('draft','released','in_progress') AND coalesce(w.planned_end,w.planned_start)<CURRENT_DATE))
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
END $$;

-- Comme V436 à V463 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
