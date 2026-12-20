-- V401 : Maintenance, audit approfondi du 20/12/2026, tranche B (préventif et ordonnanceur).
-- M-03 : un plan en échec (gamme sans version libérée, dépôt inactif…) n'annule plus tout le calcul : chaque plan est
--        traité à part, son erreur est gardée sur le plan (last_call_error) et rendue par run_scheduling ; un relevé de
--        compteur n'est plus refusé à cause du calcul qui le suit. Une gamme avec pièces exige un dépôt dès
--        l'enregistrement du plan. Deux cycles échus le même jour avec la même gamme ne la copient qu'une fois (M-14,
--        partiel : la hiérarchie de paquets reste à décider).
-- M-04 : qerp_jobs.eam_scheduling_tick() lance le calcul pour chaque société dont le module Maintenance est actif et
--        qui n'a pas désactivé auto_scheduling (mandat FC-05-P0-05). Sur site : MaintenanceScheduler (API Java) ; nuage :
--        pg_cron (scripts/schema/supabase-platform.sql). Le calcul s'exécute au nom d'un membre de la société qui détient
--        maintenance.preventive (un administrateur d'abord) ; la séparation des tâches ne vise pas ces ordres (V400).
-- M-22 : le même passage purge les réponses idempotentes plus anciennes que request_retention_days (défaut 90 jours).
--        Le journal eam_events n'est jamais purgé.
-- M-19 : respect du préventif : un appel au compteur compte à sa date d'appel.
-- M-05 : moyenne de disponibilité : les équipements sans panne comptent pour 100 % si la société le choisit
--        (availability_includes_failure_free, défaut non) ; le nombre d'équipements pris en compte est rendu.

ALTER TABLE public.eam_maintenance_plans
  ADD COLUMN last_call_error text CHECK (last_call_error IS NULL OR length(last_call_error)<=1000),
  ADD COLUMN last_call_error_at timestamptz;

-- M-03 : une gamme qui prévoit des pièces exige le dépôt de sortie du plan.
CREATE FUNCTION qerp_module_internal.eam_plan_cycle_warehouse() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _plan public.eam_maintenance_plans%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='eam_plan_cycles' THEN
    IF NEW.task_list_code IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO _plan FROM public.eam_maintenance_plans p WHERE p.tenant_id=NEW.tenant_id AND p.id=NEW.plan_id;
    IF EXISTS (SELECT 1 FROM public.eam_task_lists t JOIN public.eam_task_list_materials m ON m.tenant_id=t.tenant_id AND m.task_list_id=t.id
               WHERE t.tenant_id=NEW.tenant_id AND upper(t.code)=upper(NEW.task_list_code) AND t.status='released')
       AND NOT EXISTS (SELECT 1 FROM public.warehouses h WHERE h.tenant_id=_plan.tenant_id AND h.id=_plan.warehouse_id AND h.status='active') THEN
      RAISE EXCEPTION 'Plan % : la gamme % prévoit des pièces, choisissez le dépôt de sortie (actif)',_plan.code,NEW.task_list_code
        USING ERRCODE='QG050';
    END IF;
  ELSIF NEW.warehouse_id IS NULL AND OLD.warehouse_id IS NOT NULL AND NEW.status='active' AND EXISTS (
      SELECT 1 FROM public.eam_plan_cycles c JOIN public.eam_task_lists t ON t.tenant_id=c.tenant_id AND upper(t.code)=c.task_list_code
      JOIN public.eam_task_list_materials m ON m.tenant_id=t.tenant_id AND m.task_list_id=t.id
      WHERE c.tenant_id=NEW.tenant_id AND c.plan_id=NEW.id AND t.status='released') THEN
    RAISE EXCEPTION 'Plan % : une de ses gammes prévoit des pièces, le dépôt de sortie est requis',NEW.code USING ERRCODE='QG050';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_plan_cycle_warehouse BEFORE INSERT OR UPDATE OF task_list_code ON public.eam_plan_cycles
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_plan_cycle_warehouse();
CREATE TRIGGER trg_eam_plan_warehouse BEFORE UPDATE OF warehouse_id ON public.eam_maintenance_plans
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_plan_cycle_warehouse();

-- M-03 : un bloc par plan ; seule une erreur métier (QG050) est rattrapée, jamais un conflit ou un blocage.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_schedule(_tenant uuid,_plan uuid,_point uuid,_as_of date) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _p public.eam_maintenance_plans%ROWTYPE; _horizon integer; _dues jsonb; _group record; _counter numeric; _call uuid;
  _order uuid; _number text; _out jsonb:='[]'; _tl uuid; _cycle public.eam_plan_cycles%ROWTYPE; _title text; _plan_out jsonb;
  _msg text;
BEGIN
  FOR _p IN SELECT * FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.status='active'
      AND (_plan IS NULL OR p.id=_plan) AND (_point IS NULL OR p.point_id=_point) ORDER BY p.code FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_p.equipment_id
               AND o.technical_status='decommissioned') THEN CONTINUE; END IF;
    _plan_out:='[]';
    BEGIN
      _horizon:=coalesce(_p.call_horizon_days,(qerp_module_internal.eam_settings_of(_tenant)->>'default_call_horizon_days')::integer);
      _counter:=(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=_tenant AND l.point_id=_p.point_id AND l.cancelled_at IS NULL
                 ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1);
      _dues:=qerp_module_internal.eam_next_dues(_tenant,_p.id);
      FOR _group IN
        SELECT (d->>'due_date')::date AS due_date,(d->>'due_counter')::numeric AS due_counter,array_agg((d->>'cycle_id')::uuid) AS cycles
          FROM jsonb_array_elements(_dues) d
         WHERE NOT coalesce((d->>'waiting_completion')::boolean,false)
           AND ((_p.kind='time' AND (d->>'due_date')::date<=_as_of+_horizon)
             OR (_p.kind='counter' AND _counter IS NOT NULL AND _counter>=(d->>'due_counter')::numeric-_p.counter_call_offset))
         GROUP BY 1,2 ORDER BY 1,2 LOOP
        _call:=gen_random_uuid();
        BEGIN
          INSERT INTO public.eam_plan_calls(id,tenant_id,plan_id,due_date,due_counter,cycle_ids,called_by)
          VALUES (_call,_tenant,_p.id,CASE WHEN _p.kind='time' THEN _group.due_date END,_group.due_counter,_group.cycles,auth.uid());
        EXCEPTION WHEN unique_violation THEN CONTINUE;  -- déjà appelé : aucun doublon
        END;
        _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
        _order:=gen_random_uuid();
        SELECT string_agg(c.label,' + ' ORDER BY c.seq) INTO _title FROM public.eam_plan_cycles c WHERE c.id=ANY(_group.cycles);
        INSERT INTO public.eam_work_orders(id,tenant_id,number,order_type,plan_id,equipment_id,functional_location_id,title,priority,planned_start,
          created_by,created_by_name)
        SELECT _order,_tenant,_number,'preventive',_p.id,_p.equipment_id,o.functional_location_id,left(_p.name||' — '||_title,200),_p.priority,
          greatest(coalesce(_group.due_date,_as_of),_as_of),auth.uid(),qerp_module_internal.eam_actor_name()
          FROM (SELECT 1) one LEFT JOIN public.eam_technical_objects o ON o.tenant_id=_tenant AND o.equipment_id=_p.equipment_id;
        -- Une même gamme citée par deux cycles échus ensemble n'est copiée qu'une fois.
        FOR _cycle IN SELECT DISTINCT ON (c.task_list_code) * FROM public.eam_plan_cycles c
            WHERE c.id=ANY(_group.cycles) AND c.task_list_code IS NOT NULL ORDER BY c.task_list_code,c.seq LOOP
          SELECT t.id INTO _tl FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND upper(t.code)=_cycle.task_list_code AND t.status='released';
          IF _tl IS NULL THEN RAISE EXCEPTION 'Plan % : la gamme % n''a plus de version libérée',_p.code,_cycle.task_list_code USING ERRCODE='QG050'; END IF;
          PERFORM qerp_module_internal.eam_copy_task_list(_tenant,_order,_tl,_p.warehouse_id);
          UPDATE public.eam_work_orders SET task_list_id=coalesce(task_list_id,_tl) WHERE id=_order;
        END LOOP;
        UPDATE public.eam_plan_calls SET work_order_id=_order WHERE id=_call;
        PERFORM qerp_module_internal.eam_log(_tenant,'plan',_p.id,'call',jsonb_build_object('due_date',_group.due_date,'due_counter',_group.due_counter,
          'order',_number));
        PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_order,'create',jsonb_build_object('number',_number,'plan',_p.code));
        _plan_out:=_plan_out||jsonb_build_object('plan_code',_p.code,'due_date',_group.due_date,'due_counter',_group.due_counter,
          'order_id',_order,'order_number',_number);
      END LOOP;
      IF _p.last_call_error IS NOT NULL THEN
        UPDATE public.eam_maintenance_plans SET last_call_error=NULL,last_call_error_at=NULL WHERE id=_p.id;
      END IF;
      _out:=_out||_plan_out;
    EXCEPTION WHEN SQLSTATE 'QG050' THEN
      GET STACKED DIAGNOSTICS _msg=MESSAGE_TEXT;
      UPDATE public.eam_maintenance_plans SET last_call_error=left(_msg,1000),last_call_error_at=now() WHERE id=_p.id;
      PERFORM qerp_module_internal.eam_log(_tenant,'plan',_p.id,'call_failed',jsonb_build_object('error',left(_msg,1000)));
    END;
  END LOOP;
  RETURN _out;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_run_scheduling(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _as_of date; _calls jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.preventive');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['plan_id','as_of']);
  _as_of:=qerp_module_internal.eam_date(_data,'as_of',CURRENT_DATE);
  IF _as_of<>CURRENT_DATE THEN RAISE EXCEPTION 'La planification se lance à la date du jour (utilisez la simulation pour une autre date)' USING ERRCODE='QG050'; END IF;
  _calls:=qerp_module_internal.eam_schedule(_tenant,qerp_module_internal.eam_uuid(_data,'plan_id'),NULL,_as_of);
  RETURN jsonb_build_object('calls',_calls,
    'failures',coalesce((SELECT jsonb_agg(jsonb_build_object('plan_id',p.id,'plan_code',p.code,'error',p.last_call_error) ORDER BY p.code)
      FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.last_call_error IS NOT NULL),'[]'));
END $$;

-- M-19 / M-05.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_kpis(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _p daterange; _tol integer; _rel jsonb; _due integer; _on_time integer; _prev numeric; _corr numeric; _cost jsonb;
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
    'preventive_due',_due,'preventive_on_time',_on_time,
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

-- M-04 / M-22 : passage automatique, une société à la fois (une erreur d'une société n'arrête pas les autres).
CREATE SCHEMA IF NOT EXISTS qerp_jobs;
REVOKE ALL ON SCHEMA qerp_jobs FROM PUBLIC;

CREATE FUNCTION qerp_jobs.eam_scheduling_tick()
RETURNS TABLE (tenant_id uuid, run_as uuid, calls integer, failures integer, purged integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _t record; _actor uuid; _calls jsonb; _purged integer; _failed integer;
  _prev text := pg_catalog.current_setting('request.jwt.claims', true);
BEGIN
  FOR _t IN SELECT m.tenant_id AS id FROM public.tenant_modules m
             WHERE m.module_name = 'Maintenance' AND m.status = 'active' ORDER BY m.tenant_id LOOP
    DELETE FROM qerp_module_internal.eam_requests r
     WHERE r.tenant_id = _t.id
       AND r.created_at < pg_catalog.now() - pg_catalog.make_interval(days => COALESCE(
             (SELECT s.request_retention_days FROM public.eam_settings s WHERE s.tenant_id = _t.id), 90));
    GET DIAGNOSTICS _purged = ROW_COUNT;
    _actor := NULL; _calls := '[]'::jsonb; _failed := 0;
    IF COALESCE((SELECT s.auto_scheduling FROM public.eam_settings s WHERE s.tenant_id = _t.id), true)
       AND EXISTS (SELECT 1 FROM public.eam_maintenance_plans p WHERE p.tenant_id = _t.id AND p.status = 'active') THEN
      SELECT p.id INTO _actor FROM public.profiles p
       WHERE p.tenant_id = _t.id AND public.has_permission(p.id, 'maintenance.preventive')
       ORDER BY EXISTS (SELECT 1 FROM public.user_role_assignments ura
                          JOIN public.erp_roles r ON r.id = ura.role_id AND r.tenant_id = _t.id AND r.code = 'admin'
                         WHERE ura.tenant_id = _t.id AND ura.user_id = p.id) DESC, p.id
       LIMIT 1;
      IF _actor IS NOT NULL THEN
        PERFORM pg_catalog.set_config('request.jwt.claims',
          pg_catalog.jsonb_build_object('sub', _actor, 'role', 'authenticated')::text, true);
        BEGIN
          _calls := qerp_module_internal.eam_schedule(_t.id, NULL, NULL, CURRENT_DATE);
        EXCEPTION WHEN OTHERS THEN
          -- Erreur hors plan (le calcul isole déjà chaque plan) : la société suivante est traitée quand même.
          RAISE WARNING 'Calcul préventif de la société % : %', _t.id, SQLERRM;
        END;
        PERFORM pg_catalog.set_config('request.jwt.claims', COALESCE(_prev, ''), true);
        SELECT count(*) INTO _failed FROM public.eam_maintenance_plans p
         WHERE p.tenant_id = _t.id AND p.last_call_error IS NOT NULL;
      END IF;
    END IF;
    tenant_id := _t.id; run_as := _actor; calls := pg_catalog.jsonb_array_length(_calls);
    failures := _failed; purged := _purged;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_jobs FROM PUBLIC;

DO $$
DECLARE
  _r text;
BEGIN
  FOREACH _r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA qerp_jobs FROM %I', _r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_jobs FROM %I', _r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'qerp_api') THEN
    GRANT USAGE ON SCHEMA qerp_jobs TO qerp_api;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA qerp_jobs TO qerp_api;
  END IF;
END;
$$;
