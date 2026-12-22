-- Maintenance après MVP, lot E1 (22/12/2026) : tendances mensuelles pour les graphiques.
-- Lecture seule : une fonction ajoutée au registre des lectures, sans table, colonne ni donnée modifiée ; la lecture
-- de fiabilité existante est rendue plus rapide sans changer son résultat.
-- Règles :
--  * chaque mois reprend exactement les indicateurs de période de l'écran Indicateurs (eam_read_kpis sur le mois) ;
--  * le carnet d'ordres est reconstruit à la fin du mois (création, clôture technique, annulation) : nombre d'ordres
--    seulement, car les heures prévues et les dates planifiées d'hier ne sont pas conservées ;
--  * les coûts sont rattachés au mois des travaux (décision D-A) : heures au jour des travaux au taux figé,
--    pièces à la date de sortie ou de retour, prestations à la date de la facture fournisseur approuvée ;
--  * un indicateur inconnu reste null (jamais 0) ; le mois en cours est signalé partiel ; les heures sans taux sont
--    comptées à part au lieu d'être valorisées à zéro.

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_trends(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _months integer; _today date:=CURRENT_DATE; _m date; _end date; _k jsonb; _rows jsonb:='[]'::jsonb;
  _labour numeric; _missing numeric; _parts numeric; _services numeric; _i integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['months']);
  IF _data ? 'months' AND coalesce(_data->>'months','') NOT IN ('3','6','12') THEN
    RAISE EXCEPTION 'Période de tendance : 3, 6 ou 12 mois' USING ERRCODE='22023';
  END IF;
  _months:=coalesce((_data->>'months')::integer,12);

  FOR _i IN REVERSE _months-1..0 LOOP
    _m:=(date_trunc('month',_today)-make_interval(months=>_i))::date;
    _end:=least((_m+interval '1 month')::date-1,_today);
    _k:=qerp_module_internal.eam_read_kpis(_tenant,jsonb_build_object('from',_m,'to',_end));

    -- Coûts datés, mêmes règles que eam_order_costs (écran Coûts), ordres annulés exclus comme dans eam_read_costs.
    -- Main-d'œuvre : taux figé sur la confirmation ; sinon, sans opération, le taux commun des opérations de l'ordre ;
    -- avec opération, le taux de son poste. Contre-passations comprises (heures signées).
    SELECT coalesce(sum(c.hours*r.rate),0),coalesce(sum(c.hours) FILTER (WHERE r.rate IS NULL),0) INTO _labour,_missing
      FROM public.eam_confirmations c
      JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id AND w.status<>'cancelled'
      LEFT JOIN public.eam_work_order_operations o ON o.tenant_id=c.tenant_id AND o.id=c.operation_id
      LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=o.tenant_id AND wc.id=o.work_center_id
      CROSS JOIN LATERAL (SELECT coalesce(c.hourly_rate,CASE WHEN c.operation_id IS NULL THEN (
          SELECT CASE WHEN count(*)>0 AND count(*)=count(c2.hourly_rate) AND count(DISTINCT c2.hourly_rate)=1 THEN max(c2.hourly_rate) END
            FROM public.eam_work_order_operations o2
            LEFT JOIN public.eam_work_centers c2 ON c2.tenant_id=o2.tenant_id AND c2.id=o2.work_center_id
           WHERE o2.tenant_id=c.tenant_id AND o2.work_order_id=c.work_order_id)
        ELSE wc.hourly_rate END) AS rate) r
     WHERE c.tenant_id=_tenant AND c.work_date BETWEEN _m AND _end;

    -- Pièces : sorties moins retours, à la date et au coût enregistrés par eam_move_parts (la même valeur que
    -- issued_value / returned_value de l'ordre, ligne par ligne).
    SELECT coalesce(sum(CASE i.kind WHEN 'issue' THEN 1 ELSE -1 END*round(i.quantity*i.unit_cost,4)),0) INTO _parts
      FROM public.eam_work_order_issues i
      JOIN public.eam_work_orders w ON w.tenant_id=i.tenant_id AND w.id=i.work_order_id AND w.status<>'cancelled'
     WHERE i.tenant_id=_tenant AND i.movement_date BETWEEN _m AND _end;

    -- Prestations : factures fournisseur approuvées des demandes d'achat de prestation, à la date de facture.
    SELECT coalesce(sum(il.net_amount),0) INTO _services
      FROM public.eam_order_requisitions x
      JOIN public.eam_work_orders w ON w.tenant_id=x.tenant_id AND w.id=x.work_order_id AND w.status<>'cancelled'
      JOIN public.po_lines pl ON pl.requisition_line_id=x.requisition_line_id
      JOIN public.purchase_orders po ON po.id=pl.po_id AND po.tenant_id=_tenant AND po.status NOT IN ('cancelled','rejected')
      JOIN public.ap_invoice_lines il ON il.po_line_id=pl.id
      JOIN public.ap_invoices ai ON ai.id=il.invoice_id AND ai.tenant_id=_tenant
     WHERE x.tenant_id=_tenant AND x.service_id IS NOT NULL AND ai.approval_status='approved'
       AND ai.invoice_date BETWEEN _m AND _end;

    _rows:=_rows||jsonb_build_array(jsonb_build_object(
      'month',to_char(_m,'YYYY-MM'),'from',_m,'to',_end,'partial',_end<(_m+interval '1 month')::date-1,
      'backlog_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.created_at::date<=_end
          AND (w.closed_at IS NULL OR w.closed_at::date>_end) AND (w.cancelled_at IS NULL OR w.cancelled_at::date>_end)),
      'created_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.created_at::date BETWEEN _m AND _end),
      'closed_orders',_k->'closed_orders',
      'preventive_compliance_pct',_k->'preventive_compliance_pct','preventive_due',_k->'preventive_due',
      'preventive_on_time',_k->'preventive_on_time','preventive_skipped',_k->'preventive_skipped',
      'preventive_hours',_k->'preventive_hours','corrective_hours',_k->'corrective_hours',
      'failures',_k->'failures','mttr_hours',_k->'mttr_hours','mtbf_hours',_k->'mtbf_hours',
      'availability_pct',_k->'availability_pct','availability_equipment_count',_k->'availability_equipment_count',
      'costs',jsonb_build_object('labour',round(_labour,2),'parts',round(_parts,2),'services',round(_services,2),
        'total',round(_labour+_parts+_services,2),'labour_hours_without_rate',_missing)));
  END LOOP;
  RETURN jsonb_build_object('months',_months,'today',_today,'points',_rows);
END $$;

-- Performance de l'écran Indicateurs (constat du 22/12/2026) : sans MATERIALIZED, PostgreSQL recalculait les pannes et le
-- temps d'ouverture de chaque équipement pour chaque ligne de la jointure. Un mois avec 2 000 pannes sur 40 équipements
-- prenait 86 s ; 0,16 s ainsi, pour un résultat identique. Corps repris de V270 sans autre changement.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_reliability(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _p daterange; _start timestamptz; _end timestamptz; _hours numeric; _set jsonb:=qerp_module_internal.eam_settings_of(_tenant);
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  _start:=lower(_p)::timestamptz; _end:=least(upper(_p)::timestamptz,now());
  _hours:=greatest(extract(epoch FROM _end-_start)/3600.0,0);
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,'period_hours',round(_hours,2),
    'time_model',jsonb_build_object('basis',_set->>'availability_basis',
      'calendar_code',(SELECT c.code FROM public.eam_calendars c WHERE c.tenant_id=_tenant AND c.id=(_set->>'availability_calendar_id')::uuid),
      'hours_per_day',(_set->>'availability_hours_per_day')::numeric),
    'equipment',coalesce((
      WITH b AS MATERIALIZED (
        SELECT n.equipment_id,n.breakdown_start,n.breakdown_end,
          extract(epoch FROM least(coalesce(n.breakdown_end,_end),_end)-greatest(n.breakdown_start,_start))/3600.0 AS down_hours
        FROM public.eam_notifications n
        WHERE n.tenant_id=_tenant AND n.breakdown AND n.status<>'rejected' AND n.breakdown_start<_end AND coalesce(n.breakdown_end,_end)>_start
      ), agg AS (
        SELECT equipment_id,count(*) AS failures,count(breakdown_end) AS repaired,sum(greatest(down_hours,0)) AS downtime,
          avg(extract(epoch FROM breakdown_end-breakdown_start)/3600.0) FILTER (WHERE breakdown_end IS NOT NULL) AS mttr
        FROM b GROUP BY equipment_id
      ), t AS MATERIALIZED (
        -- Temps d'ouverture calculé seulement pour les équipements en panne sur la période (les autres n'ont pas d'indicateur).
        SELECT agg.*,x.operating_hours,x.downtime_hours AS operating_downtime
        FROM agg CROSS JOIN LATERAL qerp_module_internal.eam_equipment_time(_tenant,agg.equipment_id,_start,_end) x
      )
      SELECT jsonb_agg(jsonb_build_object('equipment_id',e.id,'equipment_code',e.code,'equipment_name',e.name,'criticality',o.criticality,
          'failures',coalesce(a.failures,0),'downtime_hours',round(coalesce(a.downtime,0),2),
          'operating_hours',a.operating_hours,'operating_downtime_hours',a.operating_downtime,
          'time_model',CASE WHEN o.operating_calendar_id IS NOT NULL OR o.operating_hours_per_day IS NOT NULL THEN 'equipment' ELSE 'company' END,
          'mttr_hours',CASE WHEN a.repaired>0 THEN round(a.mttr,2) END,
          'mtbf_hours',CASE WHEN a.repaired>0 THEN round((a.operating_hours-a.operating_downtime)/a.failures,2) END,
          'availability_pct',CASE WHEN a.failures>0 AND a.operating_hours>0
            THEN round(100*(a.operating_hours-a.operating_downtime)/a.operating_hours,2) END,
          'orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.equipment_id=e.id AND w.status<>'cancelled'
            AND w.created_at::date<@_p),
          'corrective_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.equipment_id=e.id
            AND w.order_type='corrective' AND w.status<>'cancelled' AND w.created_at::date<@_p),
          -- Criticité simple : rang de criticité déclaré × fréquence des pannes (aucune pondération inventée).
          'risk_score',CASE o.criticality WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 END*coalesce(a.failures,0))
        ORDER BY coalesce(a.downtime,0) DESC,e.code)
      FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
      LEFT JOIN t a ON a.equipment_id=o.equipment_id
      WHERE o.tenant_id=_tenant),'[]'),
    'pareto',jsonb_build_object(
      'cause',qerp_module_internal.eam_pareto(_tenant,_p,'cause'),
      'damage',qerp_module_internal.eam_pareto(_tenant,_p,'damage'),
      'object_part',qerp_module_internal.eam_pareto(_tenant,_p,'object_part'),
      'symptom',qerp_module_internal.eam_pareto(_tenant,_p,'symptom'),
      'unqualified',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.status<>'rejected'
        AND n.reported_at::date<@_p AND n.cause_id IS NULL AND n.damage_id IS NULL)));
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES ('read_trends','eam_read_trends',true);

-- Comme V436 et V437 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
