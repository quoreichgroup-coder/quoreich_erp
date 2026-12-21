-- Maintenance : comparatif au réel et appels sautés visibles (mandat EAM-REMEDIATION-001, lot C, écarts R08 et PM09).
-- Deux fonctions de LECTURE seulement : aucune table, aucune colonne, aucune donnée modifiée.
--  * comparatif d'un planning figé : heures réelles, premier et dernier jour de travaux de chaque ordre ;
--  * indicateurs : nombre d'appels préventifs sautés dans la période. Le calcul du taux de respect ne change pas.

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_baseline(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _b public.eam_baselines%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  SELECT * INTO _b FROM public.eam_baselines b WHERE b.tenant_id=_tenant AND b.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Référence de planning introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('baseline',to_jsonb(_b)-'tenant_id','items',coalesce((SELECT jsonb_agg(jsonb_build_object('work_order_id',i.work_order_id,
      'number',i.number,'baseline_start',i.planned_start,'baseline_end',i.planned_end,'baseline_hours',i.planned_hours,
      'current_start',w.planned_start,'current_end',w.planned_end,'current_status',w.status,
      'shift_days',w.planned_start-i.planned_start,
      'actual_hours',r.hours,'actual_start',r.first_day,'actual_end',r.last_day) ORDER BY i.planned_start,i.number)
    FROM public.eam_baseline_items i JOIN public.eam_work_orders w ON w.tenant_id=i.tenant_id AND w.id=i.work_order_id
    -- Heures : somme signée, une contre-passation porte des heures négatives. Dates : confirmations encore valables seulement.
    CROSS JOIN LATERAL (SELECT coalesce(sum(c.hours),0) AS hours,min(c.work_date) FILTER (WHERE x.live) AS first_day,
        max(c.work_date) FILTER (WHERE x.live) AS last_day
      FROM public.eam_confirmations c
      CROSS JOIN LATERAL (SELECT c.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations v
        WHERE v.tenant_id=c.tenant_id AND v.reversal_of=c.id) AS live) x
      WHERE c.tenant_id=w.tenant_id AND c.work_order_id=w.id) r
    WHERE i.tenant_id=_tenant AND i.baseline_id=_b.id),'[]'),
    'added',coalesce((SELECT jsonb_agg(jsonb_build_object('number',w.number,'planned_start',w.planned_start) ORDER BY w.planned_start)
      FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.status<>'cancelled' AND w.planned_start BETWEEN _b.period_from AND _b.period_to
        AND NOT EXISTS (SELECT 1 FROM public.eam_baseline_items i WHERE i.baseline_id=_b.id AND i.work_order_id=w.id)),'[]'));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_kpis(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _p daterange; _tol integer; _rel jsonb; _due integer; _on_time integer; _skipped integer; _prev numeric; _corr numeric; _cost jsonb;
  _s jsonb:=qerp_module_internal.eam_settings_of(_tenant); _free boolean; _avail numeric; _avail_n integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  _tol:=(_s->>'preventive_tolerance_days')::integer;
  _free:=coalesce((_s->>'availability_includes_failure_free')::boolean,false);
  _rel:=qerp_module_internal.eam_read_reliability(_tenant,_data);
  -- Respect du préventif : appels échus dans la période (hors sautés), réalisés au plus tard à l'échéance + tolérance.
  -- Un appel au compteur n'a pas de date d'échéance : sa date d'appel en tient lieu.
  SELECT count(*),count(*) FILTER (WHERE x.status='completed' AND x.completed_on<=x.due+_tol) INTO _due,_on_time
    FROM (SELECT c.status,c.completed_on,coalesce(c.due_date,c.called_at::date) AS due FROM public.eam_plan_calls c
           WHERE c.tenant_id=_tenant AND c.status<>'skipped') x
   WHERE x.due<@_p AND x.due+_tol<CURRENT_DATE;
  -- Appels sautés dont l'échéance tombe dans la période : hors du taux, mais montrés à côté de lui.
  SELECT count(*) INTO _skipped FROM public.eam_plan_calls c
   WHERE c.tenant_id=_tenant AND c.status='skipped' AND coalesce(c.due_date,c.called_at::date)<@_p;
  SELECT coalesce(sum(c.hours) FILTER (WHERE w.order_type IN ('preventive','inspection')),0),coalesce(sum(c.hours) FILTER (WHERE w.order_type='corrective'),0)
    INTO _prev,_corr FROM public.eam_confirmations c JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id
   WHERE c.tenant_id=_tenant AND c.work_date<@_p;
  SELECT jsonb_build_object('planned',coalesce(sum((x->>'planned_total')::numeric),0),'actual',coalesce(sum((x->>'actual_total')::numeric),0),
      'committed',coalesce(sum((x->>'committed')::numeric),0))
    INTO _cost FROM jsonb_array_elements(qerp_module_internal.eam_read_costs(_tenant,_data)->'orders') x;
  SELECT round(avg(v),2),count(v) INTO _avail,_avail_n FROM (
    SELECT CASE WHEN x->>'availability_pct' IS NOT NULL THEN (x->>'availability_pct')::numeric
                WHEN _free AND (x->>'failures')::integer=0 THEN 100 END AS v
      FROM jsonb_array_elements(_rel->'equipment') x) a;
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,
    'backlog',(SELECT jsonb_build_object('orders',count(*),'hours',coalesce(sum((SELECT coalesce(sum(o.planned_hours),0)
        FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id)),0),
        'overdue',count(*) FILTER (WHERE coalesce(w.planned_end,w.planned_start)<CURRENT_DATE))
      FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')),
    'open_notifications',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.status IN ('new','qualified')),
    'open_alerts',(SELECT count(*) FROM public.eam_alerts a WHERE a.tenant_id=_tenant AND a.status IN ('open','acknowledged')),
    'preventive_compliance_pct',CASE WHEN _due>0 THEN round(100.0*_on_time/_due,1) END,
    'preventive_due',_due,'preventive_on_time',_on_time,'preventive_skipped',_skipped,
    'preventive_hours',_prev,'corrective_hours',_corr,
    'preventive_share_pct',CASE WHEN _prev+_corr>0 THEN round(100*_prev/(_prev+_corr),1) END,
    'closed_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.closed_at::date<@_p),
    'financially_closed_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.financially_closed_at::date<@_p),
    'failures',(SELECT coalesce(sum((x->>'failures')::integer),0) FROM jsonb_array_elements(_rel->'equipment') x),
    'mttr_hours',(SELECT round(avg((x->>'mttr_hours')::numeric),2) FROM jsonb_array_elements(_rel->'equipment') x WHERE x->>'mttr_hours' IS NOT NULL),
    'mtbf_hours',(SELECT round(avg((x->>'mtbf_hours')::numeric),2) FROM jsonb_array_elements(_rel->'equipment') x WHERE x->>'mtbf_hours' IS NOT NULL),
    'availability_pct',_avail,'availability_equipment_count',_avail_n,
    'failed_plans',(SELECT count(*) FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.last_call_error IS NOT NULL),
    'costs',_cost);
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
