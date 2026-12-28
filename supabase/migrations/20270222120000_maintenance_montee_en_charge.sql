-- V522 Maintenance : montée en charge. Aucune règle de calcul ne change : index manquants et lectures allégées.

-- L'avis d'un ordre, annulé compris (l'unique existant exclut les ordres annulés).
CREATE INDEX IF NOT EXISTS eam_work_orders_notification_all_idx ON public.eam_work_orders(tenant_id,notification_id) WHERE notification_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS eam_work_orders_plan_idx ON public.eam_work_orders(tenant_id,plan_id) WHERE plan_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS eam_work_orders_shutdown_idx ON public.eam_work_orders(tenant_id,shutdown_id) WHERE shutdown_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS eam_work_orders_created_idx ON public.eam_work_orders(tenant_id,created_at DESC,id);
-- Le carnet ouvert reste petit même quand l'historique grandit.
CREATE INDEX IF NOT EXISTS eam_work_orders_open_idx ON public.eam_work_orders(tenant_id,planned_start) WHERE status IN ('draft','released','in_progress');
CREATE INDEX IF NOT EXISTS eam_notifications_reported_idx ON public.eam_notifications(tenant_id,reported_at DESC,id);
CREATE INDEX IF NOT EXISTS eam_notifications_breakdown_idx ON public.eam_notifications(tenant_id,equipment_id,breakdown_start) WHERE breakdown;
CREATE INDEX IF NOT EXISTS eam_confirmations_order_idx ON public.eam_confirmations(tenant_id,work_order_id);
CREATE INDEX IF NOT EXISTS eam_confirmations_operation_idx ON public.eam_confirmations(tenant_id,operation_id) WHERE operation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS eam_confirmations_work_date_idx ON public.eam_confirmations(tenant_id,work_date);
CREATE INDEX IF NOT EXISTS eam_work_order_issues_order_idx ON public.eam_work_order_issues(tenant_id,work_order_id);
CREATE INDEX IF NOT EXISTS eam_work_order_issues_material_idx ON public.eam_work_order_issues(tenant_id,material_id);
CREATE INDEX IF NOT EXISTS eam_work_order_services_order_idx ON public.eam_work_order_services(tenant_id,work_order_id);
CREATE INDEX IF NOT EXISTS eam_work_order_materials_item_idx ON public.eam_work_order_materials(tenant_id,item_id,warehouse_id);

-- Fiabilité : le détail (ordres par équipement, paretos) ne sert qu'à son écran, pas aux indicateurs ni aux tendances.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_reliability(_tenant uuid, _data jsonb, _full boolean)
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
          'orders',CASE WHEN _full THEN (SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.equipment_id=e.id AND w.status<>'cancelled'
            AND w.created_at::date<@_p) END,
          'corrective_orders',CASE WHEN _full THEN (SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.equipment_id=e.id
            AND w.order_type='corrective' AND w.status<>'cancelled' AND w.created_at::date<@_p) END,
          -- Criticité simple : rang de criticité déclaré × fréquence des pannes (aucune pondération inventée).
          'risk_score',CASE o.criticality WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 END*coalesce(a.failures,0))
        ORDER BY coalesce(a.downtime,0) DESC,e.code)
      FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
      LEFT JOIN t a ON a.equipment_id=o.equipment_id
      WHERE o.tenant_id=_tenant),'[]'),
    'pareto',CASE WHEN _full THEN jsonb_build_object(
      'cause',qerp_module_internal.eam_pareto(_tenant,_p,'cause'),
      'damage',qerp_module_internal.eam_pareto(_tenant,_p,'damage'),
      'object_part',qerp_module_internal.eam_pareto(_tenant,_p,'object_part'),
      'symptom',qerp_module_internal.eam_pareto(_tenant,_p,'symptom'),
      'detection',qerp_module_internal.eam_pareto(_tenant,_p,'detection'),
      'unqualified',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.status<>'rejected'
        AND n.reported_at::date<@_p AND n.cause_id IS NULL AND n.damage_id IS NULL)) END);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_reliability(_tenant uuid, _data jsonb)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$ SELECT qerp_module_internal.eam_reliability(_tenant,_data,true) $function$;

-- Indicateurs : le coût détaillé des ordres n'est calculé que pour l'écran qui le montre.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_kpis(_tenant uuid, _data jsonb, _costs boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _p daterange; _tol integer; _rel jsonb; _due integer; _on_time integer; _skipped integer; _prev numeric; _corr numeric; _cost jsonb;
  _s jsonb:=qerp_module_internal.eam_settings_of(_tenant); _free boolean; _avail numeric; _avail_n integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  _tol:=(_s->>'preventive_tolerance_days')::integer;
  _free:=coalesce((_s->>'availability_includes_failure_free')::boolean,false);
  _rel:=qerp_module_internal.eam_reliability(_tenant,_data,false);
  -- Respect du préventif : appels échus dans la période (hors sautés), réalisés au plus tard à l'échéance + tolérance.
  -- Un appel au compteur n'a pas de date d'échéance : sa date d'appel en tient lieu.
  SELECT count(*),count(*) FILTER (WHERE x.status='completed' AND x.completed_on<=x.due+_tol) INTO _due,_on_time
    FROM (SELECT c.status,c.completed_on,coalesce(greatest(c.due_date,c.planned_on),c.called_at::date) AS due FROM public.eam_plan_calls c
           WHERE c.tenant_id=_tenant AND c.status<>'skipped') x
   WHERE x.due<@_p AND x.due+_tol<CURRENT_DATE;
  -- Appels sautés dont l'échéance tombe dans la période : hors du taux, mais montrés à côté de lui.
  SELECT count(*) INTO _skipped FROM public.eam_plan_calls c
   WHERE c.tenant_id=_tenant AND c.status='skipped' AND coalesce(c.due_date,c.called_at::date)<@_p;
  SELECT coalesce(sum(c.hours) FILTER (WHERE w.order_type IN ('preventive','inspection')),0),coalesce(sum(c.hours) FILTER (WHERE w.order_type='corrective'),0)
    INTO _prev,_corr FROM public.eam_confirmations c JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id
   WHERE c.tenant_id=_tenant AND c.work_date<@_p;
  IF _costs THEN
  SELECT jsonb_build_object('planned',coalesce(sum((x->>'planned_total')::numeric),0),'actual',coalesce(sum((x->>'actual_total')::numeric),0),
      'committed',coalesce(sum((x->>'committed')::numeric),0))
    INTO _cost FROM jsonb_array_elements(qerp_module_internal.eam_read_costs(_tenant,_data)->'orders') x;
  END IF;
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
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_kpis(_tenant uuid, _data jsonb)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$ SELECT qerp_module_internal.eam_kpis(_tenant,_data,true) $function$;

-- Tendances : douze fois les indicateurs, sans le coût des ordres (elles ont leurs propres coûts datés).
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_trends(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _months integer; _today date:=CURRENT_DATE; _m date; _end date; _k jsonb; _rows jsonb:='[]'::jsonb;
  _labour numeric; _missing numeric; _parts numeric; _services numeric; _recovered numeric; _i integer;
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
    _k:=qerp_module_internal.eam_kpis(_tenant,jsonb_build_object('from',_m,'to',_end),false);

    -- Coûts datés : même calcul que le coût par équipement (eam_dated_costs).
    SELECT coalesce(sum(d.labour),0),coalesce(sum(d.missing_hours),0),coalesce(sum(d.parts),0),coalesce(sum(d.services),0)
      INTO _labour,_missing,_parts,_services FROM qerp_module_internal.eam_dated_costs(_tenant,_m,_end) d;

    -- Garantie : montants accordés des réclamations soldées dans le mois (date du solde). Montré à part, jamais déduit du total.
    SELECT coalesce(sum(l.granted_amount),0) INTO _recovered
      FROM public.eam_warranty_claims c JOIN public.eam_warranty_claim_lines l ON l.tenant_id=c.tenant_id AND l.claim_id=c.id
     WHERE c.tenant_id=_tenant AND c.status='settled' AND c.settled_on BETWEEN _m AND _end;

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
        'total',round(_labour+_parts+_services,2),'labour_hours_without_rate',_missing,
        'warranty_recovered',round(_recovered,2))));
  END LOOP;
  RETURN jsonb_build_object('months',_months,'today',_today,'points',_rows);
END $function$;

-- Échéancier : une seule requête ; la liste n'est plus recopiée en entier à chaque plan.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_simulation(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _days integer; _plan uuid; _dues jsonb; _truncated boolean;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['plan_id','days']);
  _days:=coalesce(qerp_module_internal.eam_number(_data,'days'),365);
  _plan:=qerp_module_internal.eam_uuid(_data,'plan_id');
  IF _days NOT BETWEEN 1 AND 1830 THEN RAISE EXCEPTION 'Horizon de simulation entre 1 et 1830 jours' USING ERRCODE='22023'; END IF;
  WITH f AS MATERIALIZED (
    SELECT p.code,qerp_module_internal.eam_plan_forecast(p,ARRAY(SELECT c FROM public.eam_plan_cycles c
      WHERE c.tenant_id=_tenant AND c.plan_id=p.id ORDER BY c.seq),CURRENT_DATE+_days,0) AS r
    FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.status='active' AND (_plan IS NULL OR p.id=_plan)
      AND NOT EXISTS (SELECT 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=p.equipment_id
        AND o.technical_status='decommissioned')
  )
  SELECT coalesce(bool_or((f.r->>'truncated')::boolean),false),
      (SELECT coalesce(jsonb_agg(x.d ORDER BY x.d->>'due_date' NULLS LAST,x.d->>'plan_code',x.n),'[]')
        FROM (SELECT d.d,d.n FROM f g CROSS JOIN LATERAL jsonb_array_elements(g.r->'dues') WITH ORDINALITY d(d,n)) x)
    INTO _truncated,_dues FROM f;
  RETURN jsonb_build_object('truncated',_truncated,'dues',_dues);
END $function$;

-- Jour d'appel : le jour travaillé déjà calculé est réutilisé, au lieu d'être recherché deux fois.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_call_date(_p eam_maintenance_plans, _c eam_plan_cycles, _due date, _planned date)
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _previous date; _step integer; _n integer;
BEGIN
  IF _p.scheduling='from_completion' OR _due<=_p.start_date THEN
    _previous:=qerp_module_internal.eam_add_interval(_due,-_c.interval_value,_c.unit);
  ELSIF _c.unit='month' THEN
    _n:=floor(((extract(year FROM _due)-extract(year FROM _p.start_date))*12+extract(month FROM _due)-extract(month FROM _p.start_date))/_c.interval_value);
    SELECT x.d INTO _previous FROM (SELECT qerp_module_internal.eam_add_interval(_p.start_date,g*_c.interval_value,'month') AS d
      FROM generate_series(greatest(_n-2,0),greatest(_n,0)) g) x WHERE x.d<=_due ORDER BY x.d DESC OFFSET 1 LIMIT 1;
    _previous:=coalesce(_previous,_p.start_date);
  ELSE
    _step:=_c.interval_value::integer*CASE _c.unit WHEN 'week' THEN 7 ELSE 1 END;
    _previous:=_p.start_date+greatest((_due-_p.start_date)/_step-1,0)*_step;
  END IF;
  -- Travaux avancés au jour travaillé précédent : l'ordre existe au plus tard ce jour-là.
  IF _p.call_horizon_pct IS NOT NULL THEN RETURN least(_planned,_previous+ceil((_due-_previous)*_p.call_horizon_pct/100.0)::integer); END IF;
  RETURN least(_planned,greatest(_previous,_due-coalesce(_p.call_horizon_days,
    (qerp_module_internal.eam_settings_of(_p.tenant_id)->>'default_call_horizon_days')::integer)));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_call_date(_p eam_maintenance_plans, _c eam_plan_cycles, _due date)
 RETURNS date LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$ BEGIN RETURN qerp_module_internal.eam_call_date(_p,_c,_due,qerp_module_internal.eam_planned_day(_p,_c,_due)); END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_plan_forecast(_p eam_maintenance_plans, _cycles eam_plan_cycles[], _until date, _at_least integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _c public.eam_plan_cycles%ROWTYPE; _out jsonb:='[]'; _due jsonb; _counter numeric; _rate numeric; _base date; _n integer;
  _date date; _value numeric; _row jsonb; _truncated boolean:=false; _call date; _before date; _held boolean; _planned date; _reply jsonb;
BEGIN
  -- Échéances proches regroupées : même calcul que le lancement réel, une ligne par cycle de chaque ordre.
  IF _p.group_days>0 THEN
    _reply:=qerp_module_internal.eam_due_groups(_p,_cycles,CURRENT_DATE,_until,_at_least);
    RETURN jsonb_build_object('truncated',_reply->'truncated','dues',coalesce((SELECT jsonb_agg(jsonb_build_object('plan_id',_p.id,'plan_code',_p.code,
        'plan_name',_p.name,'cycle',c.label,'cycle_seq',c.seq,'due_date',g->'due_date','call_date',g->'call_date','planned_on',g->'planned_on','held',false,
        'estimated',false)||CASE WHEN g->'dues'->c.id::text<>g->'due_date' THEN jsonb_build_object('cycle_due',g->'dues'->c.id::text) ELSE '{}'::jsonb END
        ORDER BY g->>'due_date',c.seq)
      FROM jsonb_array_elements(_reply->'groups') g JOIN unnest(_cycles) c ON g->'dues' ? c.id::text),'[]'::jsonb));
  END IF;
  IF _p.kind='counter' THEN
    SELECT nullif(m.annual_estimate,0)/365.0 INTO _rate FROM public.eam_measuring_points m WHERE m.tenant_id=_p.tenant_id AND m.id=_p.point_id;
    SELECT l.total_value,l.reading_at::date INTO _counter,_base FROM public.eam_measurements l WHERE l.tenant_id=_p.tenant_id
      AND l.point_id=_p.point_id AND l.cancelled_at IS NULL ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1;
  END IF;
  -- La première échéance vient du moteur lui-même : la prévision ne peut pas annoncer autre chose que l'appel réel.
  FOR _due IN SELECT d FROM jsonb_array_elements(qerp_module_internal.eam_plan_dues(_p,_cycles)) d LOOP
    SELECT * INTO _c FROM unnest(_cycles) c WHERE c.id=(_due->>'cycle_id')::uuid;
    _row:=jsonb_build_object('plan_id',_p.id,'plan_code',_p.code,'plan_name',_p.name,'cycle',_c.label,'cycle_seq',_c.seq);
    IF coalesce((_due->>'waiting_completion')::boolean,false) THEN
      _out:=_out||(_row||jsonb_build_object('due_date',NULL,'estimated',true,'waiting_completion',true));
      CONTINUE;
    END IF;
    _date:=(_due->>'due_date')::date; _value:=(_due->>'due_counter')::numeric; _n:=0; _before:=NULL;
    _held:=coalesce((_due->>'held')::boolean,false);
    LOOP
      _n:=_n+1;
      IF _p.kind='counter' THEN
        IF _rate IS NULL OR _counter IS NULL THEN  -- rythme inconnu : valeur certaine, aucune date inventée
          _out:=_out||(_row||jsonb_build_object('due_counter',_value,'due_date',NULL,'estimated',true,
            'call_date',CASE WHEN NOT _held AND _counter>=qerp_module_internal.eam_call_counter(_p,_c,_value) THEN CURRENT_DATE END,'held',_held));
          EXIT;
        END IF;
        _date:=_base+least(ceil(greatest(_value-_counter,0)/_rate),100000)::integer;
        _call:=_base+least(ceil(greatest(qerp_module_internal.eam_call_counter(_p,_c,_value)-_counter,0)/_rate),100000)::integer;
      ELSE
        _planned:=qerp_module_internal.eam_planned_day(_p,_c,_date);
        _call:=qerp_module_internal.eam_call_date(_p,_c,_date,_planned);
      END IF;
      EXIT WHEN _date>_until AND _n>_at_least;
      IF _n>200 THEN _truncated:=true; EXIT; END IF;
      -- Un cycle n'est appelé qu'une fois par lancement ; depuis réalisation, pas avant la fin de l'appel précédent.
      _call:=greatest(_call,CURRENT_DATE,CASE WHEN _p.scheduling='from_completion' OR _p.wait_previous THEN _before ELSE CURRENT_DATE+_n-1 END);
      -- Certaine : échéance calendaire du moteur ou du rythme fixe. Depuis réalisation, la suite suppose des travaux
      -- faits à la date prévue.
      _out:=_out||(_row||jsonb_build_object('due_date',_date,'call_date',CASE WHEN NOT (_held AND _n=1) THEN _call END,'held',_held AND _n=1,
          'estimated',_p.kind='counter' OR (_n>1 AND _p.scheduling='from_completion'))
        ||CASE WHEN _p.kind='counter' THEN jsonb_build_object('due_counter',_value) ELSE jsonb_build_object('planned_on',_planned) END);
      _before:=greatest(_date,CURRENT_DATE);
      IF _p.scheduling='from_completion' THEN
        IF _p.kind='time' THEN _date:=qerp_module_internal.eam_add_interval(greatest(_date,CURRENT_DATE),_c.interval_value,_c.unit);
        ELSE _value:=greatest(_value,_counter)+_c.interval_value;
        END IF;
      ELSIF _p.kind='time' THEN
        _date:=(qerp_module_internal.eam_next_slot(_p,_c,greatest(_date,
          qerp_module_internal.eam_add_interval(CURRENT_DATE,-_c.interval_value,_c.unit)),NULL)->>'due_date')::date;
      ELSE
        _value:=(qerp_module_internal.eam_next_slot(_p,_c,NULL,greatest(_value,_counter-_c.interval_value))->>'due_counter')::numeric;
      END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('dues',_out,'truncated',_truncated);
END $function$;

-- Planification : la disponibilité n'est calculée que pour les ordres qui prévoient des pièces.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_planning(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _from date; _to date; _orders jsonb; _load jsonb; _conflicts jsonb:='[]'; _done jsonb:='[]'; _spread jsonb; _open jsonb; _late jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to','baseline_id','with_done']);
  _from:=qerp_module_internal.eam_date(_data,'from',CURRENT_DATE-7);
  _to:=qerp_module_internal.eam_date(_data,'to',_from+41);
  IF _to<_from OR _to-_from>186 THEN RAISE EXCEPTION 'Fenêtre de planification de un jour à six mois' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_object_agg(l.k,l.hours),'{}') INTO _spread FROM (SELECT x.work_center_id::text||x.day::text AS k,round(sum(x.hours),2) AS hours
    FROM qerp_module_internal.eam_load_days(_tenant,_from,_to) x GROUP BY 1) l;
  SELECT coalesce(jsonb_object_agg(x.operation_id,x.hours),'{}') INTO _open FROM qerp_module_internal.eam_open_work(_tenant) x;
  SELECT coalesce(jsonb_object_agg(l.work_center_id,l.hours),'{}') INTO _late FROM (SELECT x.work_center_id,sum(x.hours) AS hours
    FROM qerp_module_internal.eam_open_work(_tenant) x WHERE x.work_center_id IS NOT NULL AND x.end_on<CURRENT_DATE GROUP BY 1) l;
  -- Ordres ouverts : carnet (sans date) et planifiés dans la fenêtre.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,
      'priority',w.priority,'equipment_id',w.equipment_id,'equipment_code',e.code,'equipment_name',e.name,'planned_start',w.planned_start,
      'planned_end',coalesce(w.planned_end,w.planned_start),'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,
      'version',w.version,'parent_id',w.parent_id,
      'parent_number',(SELECT x.number FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.id=w.parent_id),
      'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),
      'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'seq',o.seq,'description',o.description,'planned_hours',o.planned_hours,
          'work_center_id',o.work_center_id,'work_center_code',c.code,'scheduled_on',o.scheduled_on,
          -- Heures encore à faire : zéro pour une opération terminée.
          'remaining_hours',coalesce((_open->>o.id::text)::numeric,0)) ORDER BY o.seq)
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
  SELECT coalesce(jsonb_agg(jsonb_build_object('work_center_id',c.id,'code',c.code,'name',c.name,'hours_per_day',c.hours_per_day,'headcount',c.headcount,
      -- Ce que suit la capacité : équipes et cycles, sinon le calendrier du poste.
      'crews',coalesce((SELECT jsonb_agg(jsonb_build_object('code',k.code,'name',k.name,'day_hours',p.day_hours,'headcount',k.headcount,
          'members',(SELECT count(*) FROM public.eam_crew_members m WHERE m.tenant_id=k.tenant_id AND m.crew_id=k.id
             AND m.valid_from<=_to AND (m.valid_to IS NULL OR m.valid_to>=_from))) ORDER BY k.code)
        FROM public.eam_crews k LEFT JOIN public.eam_rotation_patterns p ON p.tenant_id=k.tenant_id AND p.id=k.rotation_id
       WHERE k.tenant_id=c.tenant_id AND k.work_center_id=c.id AND k.active),'[]'),
      'late_hours',coalesce((_late->>c.id::text)::numeric,0),
      'days',
      (SELECT jsonb_agg(jsonb_build_object('day',d::date,'capacity',qerp_module_internal.eam_capacity(c,d::date),
          'load',coalesce((_spread->>(c.id::text||d::date::text))::numeric,0)) ORDER BY d)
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
      AND EXISTS (SELECT 1 FROM public.eam_work_order_materials pm WHERE pm.tenant_id=_tenant AND pm.work_order_id=w.id)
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

-- Liste des ordres : même règle pour le filtre « pièces manquantes ».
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
            AND EXISTS (SELECT 1 FROM public.eam_work_order_materials pm WHERE pm.tenant_id=_tenant AND pm.work_order_id=w.id)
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

-- Fiche d'un équipement : ses ordres seulement, au lieu du résumé de tous les ordres de la société.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_one_equipment(_tenant uuid, _equipment uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT jsonb_build_object(
      'id',e.id,'code',e.code,'name',e.name,'model',e.model,'manufacturer_serial',e.manufacturer_serial,
      'asset_id',e.asset_id,'asset_code',e.asset_code,'location',e.location,'condition',e.condition,'origin',e.origin,
      'functional_location_id',o.functional_location_id,'parent_equipment_id',o.parent_equipment_id,
      'criticality',o.criticality,'technical_status',o.technical_status,'class_id',o.class_id,'is_mobile',coalesce(o.is_mobile,false),
      'commissioned_on',o.commissioned_on,'decommissioned_on',o.decommissioned_on,'object_version',coalesce(o.version,0))
  FROM public.inventory_equipment e
  LEFT JOIN public.eam_technical_objects o ON o.tenant_id=e.tenant_id AND o.equipment_id=e.id
  WHERE e.tenant_id=_tenant AND e.id=_equipment
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_equipment_orders(_tenant uuid, _equipment uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT coalesce(jsonb_agg(to_jsonb(w)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
      'notification_number',n.number,
      'actual_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=w.tenant_id AND c.work_order_id=w.id),
      'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),
      'parts_value',(SELECT coalesce(sum(m.issued_value-m.returned_value),0) FROM public.eam_work_order_materials m WHERE m.tenant_id=w.tenant_id AND m.work_order_id=w.id))
    ORDER BY w.created_at DESC,w.id),'[]')
  FROM public.eam_work_orders w
  JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
  LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
  WHERE w.tenant_id=_tenant AND w.equipment_id=_equipment
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_equipment_detail(_tenant uuid, _id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r jsonb; _money boolean:=public.has_permission(auth.uid(),'maintenance.reports') IS TRUE
  OR public.has_permission(auth.uid(),'maintenance.master_data') IS TRUE;
BEGIN
  SELECT jsonb_build_object(
    'equipment',qerp_module_internal.eam_one_equipment(_tenant,_id),
    'object',(SELECT to_jsonb(o)-'tenant_id'-CASE WHEN _money THEN '{}'::text[] ELSE ARRAY['replacement_value'] END||jsonb_build_object('class_code',c.code,'class_name',c.name)
              FROM public.eam_technical_objects o LEFT JOIN public.eam_classes c ON c.tenant_id=o.tenant_id AND c.id=o.class_id
              WHERE o.tenant_id=_tenant AND o.equipment_id=_id),
    'assessment',(SELECT to_jsonb(a)-'tenant_id' FROM public.eam_criticality_assessments a WHERE a.tenant_id=_tenant AND a.equipment_id=_id),
    'characteristics',coalesce((SELECT jsonb_agg(jsonb_build_object('characteristic_id',c.id,'code',c.code,'label',c.label,'unit',c.unit,
        'data_type',c.data_type,'value',v.value) ORDER BY c.code)
      FROM public.eam_object_values v JOIN public.eam_characteristics c ON c.tenant_id=v.tenant_id AND c.id=v.characteristic_id
      WHERE v.tenant_id=_tenant AND v.equipment_id=_id),'[]'),
    'installations',coalesce((SELECT jsonb_agg(to_jsonb(i)-'tenant_id'||jsonb_build_object('location_code',l.code,'location_name',l.name,
        'parent_code',p.code,'parent_name',p.name) ORDER BY i.installed_at DESC)
      FROM public.eam_installations i LEFT JOIN public.eam_functional_locations l ON l.tenant_id=i.tenant_id AND l.id=i.functional_location_id
      LEFT JOIN public.inventory_equipment p ON p.tenant_id=i.tenant_id AND p.id=i.parent_equipment_id
      WHERE i.tenant_id=_tenant AND i.equipment_id=_id),'[]'),
    'children',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'code',e.code,'name',e.name) ORDER BY e.code)
      FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
      WHERE o.tenant_id=_tenant AND o.parent_equipment_id=_id),'[]'),
    'bom',coalesce((SELECT jsonb_agg(jsonb_build_object('item_id',b.item_id,'item_code',i.code,'item_name',i.name,'unit',i.unit,
        'quantity',b.quantity,'note',b.note) ORDER BY i.code)
      FROM public.eam_equipment_bom b JOIN public.items i ON i.id=b.item_id WHERE b.tenant_id=_tenant AND b.equipment_id=_id),'[]'),
    'task_lists',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'code',t.code,'revision',t.revision,'name',t.name,'status',t.status,'kind',t.kind)
        ORDER BY t.code,t.revision)
      FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND t.status='released'
        AND (t.equipment_id=_id OR (t.kind='generic' AND (t.class_id IS NULL OR t.class_id=(SELECT o.class_id FROM public.eam_technical_objects o
             WHERE o.tenant_id=_tenant AND o.equipment_id=_id))))),'[]'),
    'custody',coalesce((SELECT jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'occurred_on',h.occurred_on,
        'holder',h.holder,'location',h.location,'condition',h.condition,'reason',h.reason,'actor_name',h.actor_name) ORDER BY h.version DESC)
      FROM public.inventory_equipment_events h WHERE h.tenant_id=_tenant AND h.equipment_id=_id),'[]'),
    'notifications',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,n.id) ORDER BY n.reported_at DESC)
      FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.equipment_id=_id),'[]'),
    'orders',qerp_module_internal.eam_equipment_orders(_tenant,_id),
    'attachments',(SELECT count(*) FROM public.document_attachments a WHERE a.tenant_id=_tenant AND a.doc_type='eam_equipment'
      AND a.doc_id=_id AND a.deleted_at IS NULL),
    'events',coalesce((SELECT jsonb_agg(CASE WHEN v.action='replacement_value' AND NOT _money THEN to_jsonb(v)-'tenant_id'-'data' ELSE to_jsonb(v)-'tenant_id' END ORDER BY v.seq DESC) FROM public.eam_events v
      WHERE v.tenant_id=_tenant AND v.object_type IN ('object','installation') AND v.object_id=_id),'[]'))
  INTO r;
  IF r->'equipment' IS NULL OR r->'equipment'='null'::jsonb THEN
    RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501';
  END IF;
  RETURN r;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read(_tenant uuid, _action text, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _id uuid; r jsonb;
BEGIN
  CASE _action
    WHEN 'read_setup' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
      RETURN jsonb_build_object('tenant_id',_tenant,'today',CURRENT_DATE,
        'settings',qerp_module_internal.eam_settings_of(_tenant),
        'permissions',(SELECT jsonb_object_agg(p.code,public.has_permission(auth.uid(),p.code))
                         FROM public.erp_permission_catalog p WHERE p.code LIKE 'maintenance.%'),
        'locations',coalesce((SELECT jsonb_agg(to_jsonb(l)-'tenant_id' ORDER BY l.code)
                                FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant),'[]'),
        'references',coalesce((SELECT jsonb_agg(to_jsonb(x)-'tenant_id' ORDER BY x.kind,x.code)
                                 FROM public.eam_references x WHERE x.tenant_id=_tenant),'[]'),
        'equipment',qerp_module_internal.eam_equipment_json(_tenant),
        'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'code',i.code,'name',i.name,'unit',i.unit) ORDER BY i.code)
                            FROM public.items i WHERE i.tenant_id=_tenant AND i.status='active' AND coalesce(i.item_type,'stock')='stock'),'[]'),
        'warehouses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',h.id,'name',h.name) ORDER BY h.name)
                                 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.status='active'),'[]'));
    WHEN 'read_notifications' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
      RETURN jsonb_build_object('notifications',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,n.id)
               ORDER BY n.reported_at DESC,n.id) FROM public.eam_notifications n WHERE n.tenant_id=_tenant),'[]'));
    WHEN 'read_orders' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
      RETURN jsonb_build_object('orders',qerp_module_internal.eam_order_summary(_tenant));
    WHEN 'read_order' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
      RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,qerp_module_internal.eam_uuid(_data,'id',true)));
    WHEN 'read_equipment' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
      _id:=qerp_module_internal.eam_uuid(_data,'id',true);
      SELECT jsonb_build_object(
        'equipment',qerp_module_internal.eam_one_equipment(_tenant,_id),
        'custody',coalesce((SELECT jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'occurred_on',h.occurred_on,
            'holder',h.holder,'location',h.location,'condition',h.condition,'reason',h.reason,'actor_name',h.actor_name) ORDER BY h.version DESC)
          FROM public.inventory_equipment_events h WHERE h.tenant_id=_tenant AND h.equipment_id=_id),'[]'),
        'notifications',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,n.id) ORDER BY n.reported_at DESC)
          FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.equipment_id=_id),'[]'),
        'orders',qerp_module_internal.eam_equipment_orders(_tenant,_id))
      INTO r;
      IF r->'equipment' IS NULL OR r->'equipment'='null'::jsonb THEN
        RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501';
      END IF;
      RETURN r;
    ELSE RAISE EXCEPTION 'Lecture inconnue : %',_action USING ERRCODE='22023';
  END CASE;
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
