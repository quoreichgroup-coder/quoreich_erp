-- V520 : échéance préventive qui tombe un jour non travaillé (27/12/2026, accord du propriétaire).
-- Réglage par plan calendaire : garder la date (défaut, rien ne change), avancer au jour travaillé précédent, reculer au suivant.
-- 1. Seul le jour prévu des travaux bouge. L'échéance, donc le rythme du plan, reste la même : aucun décalage ne s'accumule.
-- 2. Jour travaillé : celui du poste de travail de la première opération de la gamme (équipes et leur cycle, sinon calendrier du poste,
--    jours exceptionnels et jours fériés RH si la société les retient). Un arrêt planifié n'est pas un repos : on y fait la maintenance.
-- 3. Un ordre n'atteint jamais l'échéance voisine de son cycle : un plan quotidien garde donc ses dates.

ALTER TABLE public.eam_maintenance_plans ADD COLUMN non_working_day text NOT NULL DEFAULT 'keep';
ALTER TABLE public.eam_maintenance_plans
  ADD CONSTRAINT eam_maintenance_plans_non_working_day_check CHECK (non_working_day IN ('keep','before','after') AND (kind='time' OR non_working_day='keep'));
-- Jour prévu des travaux quand il diffère de l'échéance.
ALTER TABLE public.eam_plan_calls ADD COLUMN planned_on date;

CREATE FUNCTION qerp_module_internal.eam_non_working_day(_data jsonb, _kind text, _current text)
 RETURNS text LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _mode text:=coalesce(qerp_module_internal.eam_choice(_data,'non_working_day',ARRAY['keep','before','after'],_current),'keep');
BEGIN
  IF _mode<>'keep' AND _kind='counter' THEN
    RAISE EXCEPTION 'Jour non travaillé : réglage réservé aux plans calendaires' USING ERRCODE='QG050';
  END IF;
  RETURN _mode;
END $function$;

-- Poste de travail qui commence les travaux d'un cycle : première opération de sa gamme libérée qui en porte un.
CREATE FUNCTION qerp_module_internal.eam_cycle_center(_tenant uuid, _task_list_code text)
 RETURNS uuid LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT o.work_center_id FROM public.eam_task_lists t JOIN public.eam_task_list_operations o ON o.tenant_id=t.tenant_id AND o.task_list_id=t.id
   WHERE t.tenant_id=_tenant AND upper(t.code)=upper(_task_list_code) AND t.status='released' AND o.work_center_id IS NOT NULL ORDER BY o.seq LIMIT 1
$function$;

CREATE FUNCTION qerp_module_internal.eam_center_works(_wc public.eam_work_centers, _day date, _hr_holidays boolean)
 RETURNS boolean LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF qerp_module_internal.eam_shift_hours(_wc,_day,_hr_holidays)<=0 THEN RETURN false; END IF;
  -- Les équipes tiennent déjà compte des fériés ; un jour exceptionnel saisi au calendrier passe avant le férié.
  RETURN NOT (_hr_holidays AND public.company_module_active('HR')
    AND NOT EXISTS (SELECT 1 FROM public.eam_crews c WHERE c.tenant_id=_wc.tenant_id AND c.work_center_id=_wc.id AND c.active)
    AND NOT EXISTS (SELECT 1 FROM public.eam_calendar_days d WHERE d.tenant_id=_wc.tenant_id AND d.calendar_id=_wc.calendar_id AND d.day=_day)
    AND EXISTS (SELECT 1 FROM public.hr_holiday_dates(_wc.tenant_id,_day,_day)));
END $function$;

-- Jour prévu des travaux d'une échéance. Aucun jour travaillé avant l'échéance voisine, ou poste inconnu : la date reste.
CREATE FUNCTION qerp_module_internal.eam_planned_day(_p public.eam_maintenance_plans, _c public.eam_plan_cycles, _due date)
 RETURNS date LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _wc public.eam_work_centers%ROWTYPE; _hr boolean; _limit integer; _day date;
BEGIN
  IF _due IS NULL OR _p.kind<>'time' OR _p.non_working_day='keep' THEN RETURN _due; END IF;
  _limit:=least(_c.interval_value*CASE _c.unit WHEN 'month' THEN 28 WHEN 'week' THEN 7 ELSE 1 END-1,31);
  IF _limit<1 THEN RETURN _due; END IF;
  SELECT * INTO _wc FROM public.eam_work_centers w WHERE w.tenant_id=_p.tenant_id AND w.id=qerp_module_internal.eam_cycle_center(_p.tenant_id,_c.task_list_code);
  IF NOT FOUND THEN RETURN _due; END IF;
  _hr:=coalesce((qerp_module_internal.eam_settings_of(_p.tenant_id)->>'hr_holidays_off')::boolean,false);
  FOR _i IN 0.._limit LOOP
    _day:=_due+CASE _p.non_working_day WHEN 'before' THEN -_i ELSE _i END;
    IF qerp_module_internal.eam_center_works(_wc,_day,_hr) THEN RETURN _day; END IF;
  END LOOP;
  RETURN _due;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_call_date(_p public.eam_maintenance_plans, _c public.eam_plan_cycles, _due date)
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _previous date; _step integer; _n integer; _planned date;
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
  _planned:=qerp_module_internal.eam_planned_day(_p,_c,_due);
  IF _p.call_horizon_pct IS NOT NULL THEN RETURN least(_planned,_previous+ceil((_due-_previous)*_p.call_horizon_pct/100.0)::integer); END IF;
  RETURN least(_planned,greatest(_previous,_due-coalesce(_p.call_horizon_days,
    (qerp_module_internal.eam_settings_of(_p.tenant_id)->>'default_call_horizon_days')::integer)));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_schedule(_tenant uuid, _plan uuid, _point uuid, _as_of date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _p public.eam_maintenance_plans%ROWTYPE; _dues jsonb; _all uuid[]; _group record; _counter numeric; _call uuid;
  _order uuid; _number text; _out jsonb:='[]'; _tl uuid; _cycle public.eam_plan_cycles%ROWTYPE; _title text; _plan_out jsonb;
  _msg text; _slot jsonb; _planned date; _start date;
BEGIN
  FOR _p IN SELECT * FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.status='active'
      AND (_plan IS NULL OR p.id=_plan) AND (_point IS NULL OR p.point_id=_point) ORDER BY p.code FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_p.equipment_id
               AND o.technical_status='decommissioned') THEN CONTINUE; END IF;
    _plan_out:='[]';
    BEGIN
      _counter:=(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=_tenant AND l.point_id=_p.point_id AND l.cancelled_at IS NULL
                 ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1);
      _dues:=qerp_module_internal.eam_next_dues(_tenant,_p.id);
      FOR _group IN
        SELECT (d->>'due_date')::date AS due_date,(d->>'due_counter')::numeric AS due_counter,array_agg(k.id) AS cycles
          FROM jsonb_array_elements(_dues) d JOIN public.eam_plan_cycles k ON k.tenant_id=_tenant AND k.id=(d->>'cycle_id')::uuid
         WHERE NOT coalesce((d->>'waiting_completion')::boolean,false) AND NOT coalesce((d->>'held')::boolean,false)
           AND ((_p.kind='time' AND qerp_module_internal.eam_call_date(_p,k,(d->>'due_date')::date)<=_as_of)
             OR (_p.kind='counter' AND _counter IS NOT NULL AND _counter>=qerp_module_internal.eam_call_counter(_p,k,(d->>'due_counter')::numeric)))
         GROUP BY 1,2 ORDER BY 1,2 LOOP
        _call:=gen_random_uuid();
        _all:=_group.cycles;
        -- Les autres cycles du plan qui tombent sur la même échéance entrent dans le même ordre.
        IF _p.scheduling='fixed' THEN
          FOR _cycle IN SELECT * FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.plan_id=_p.id AND NOT c.id=ANY(_all) LOOP
            _slot:=qerp_module_internal.eam_next_slot(_p,_cycle,_group.due_date-1,
              CASE WHEN _p.kind='counter' THEN greatest(_group.due_counter-_cycle.interval_value,_p.start_counter) END);
            IF (_slot->>'due_date')::date=_group.due_date OR (_slot->>'due_counter')::numeric=_group.due_counter THEN _all:=_all||_cycle.id; END IF;
          END LOOP;
        END IF;
        -- Jour des travaux : l'échéance, ou le jour travaillé voisin selon le réglage du plan. L'échéance elle-même ne bouge pas.
        SELECT CASE _p.non_working_day WHEN 'before' THEN min(x.d) ELSE max(x.d) END,CASE WHEN _p.non_working_day='after' THEN max(x.late) ELSE _as_of END
          INTO _planned,_start FROM (SELECT qerp_module_internal.eam_planned_day(_p,c,_group.due_date) AS d,
            qerp_module_internal.eam_planned_day(_p,c,_as_of) AS late FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.id=ANY(_all)) x;
        _start:=CASE WHEN _planned>=_as_of THEN _planned ELSE _start END;
        BEGIN
          INSERT INTO public.eam_plan_calls(id,tenant_id,plan_id,due_date,due_counter,cycle_ids,called_by,planned_on)
          VALUES (_call,_tenant,_p.id,CASE WHEN _p.kind='time' THEN _group.due_date END,_group.due_counter,_all,auth.uid(),nullif(_planned,_group.due_date));
        EXCEPTION WHEN unique_violation THEN CONTINUE;  -- déjà appelé : aucun doublon
        END;
        _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
        _order:=gen_random_uuid();
        SELECT string_agg(c.label,' + ' ORDER BY c.seq) INTO _title FROM public.eam_plan_cycles c WHERE c.id=ANY(_all);
        INSERT INTO public.eam_work_orders(id,tenant_id,number,order_type,plan_id,equipment_id,functional_location_id,title,priority,planned_start,
          created_by,created_by_name)
        SELECT _order,_tenant,_number,'preventive',_p.id,_p.equipment_id,o.functional_location_id,left(_p.name||' — '||_title,200),_p.priority,
          _start,auth.uid(),qerp_module_internal.eam_actor_name()
          FROM (SELECT 1) one LEFT JOIN public.eam_technical_objects o ON o.tenant_id=_tenant AND o.equipment_id=_p.equipment_id;
        -- Une même gamme citée par deux cycles échus ensemble n'est copiée qu'une fois.
        FOR _cycle IN SELECT DISTINCT ON (c.task_list_code) * FROM public.eam_plan_cycles c
            WHERE c.id=ANY(_all) AND c.task_list_code IS NOT NULL ORDER BY c.task_list_code,c.seq LOOP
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
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_plan_forecast(_p eam_maintenance_plans, _cycles eam_plan_cycles[], _until date, _at_least integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _c public.eam_plan_cycles%ROWTYPE; _out jsonb:='[]'; _due jsonb; _counter numeric; _rate numeric; _base date; _n integer;
  _date date; _value numeric; _row jsonb; _truncated boolean:=false; _call date; _before date; _held boolean; _planned date;
BEGIN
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
        _call:=qerp_module_internal.eam_call_date(_p,_c,_date);
        _planned:=qerp_module_internal.eam_planned_day(_p,_c,_date);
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

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_plan_forecast(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _p public.eam_maintenance_plans%ROWTYPE; _c public.eam_plan_cycles%ROWTYPE; _old public.eam_plan_cycles%ROWTYPE;
  _cycles public.eam_plan_cycles[]:='{}'; _line jsonb; _id uuid; _months integer; _reply jsonb; _seq integer:=0; _limit constant integer:=12;
  _calls jsonb; _total integer;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','kind','equipment_id','point_id','scheduling','start_date','start_counter',
    'call_horizon_days','call_horizon_pct','wait_previous','non_working_day','counter_call_offset','cycles','months']);
  _months:=coalesce(qerp_module_internal.eam_number(_data,'months'),12);
  IF _months NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'Période de prévision entre 1 et 60 mois' USING ERRCODE='22023'; END IF;
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    SELECT * INTO _p FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Plan introuvable dans la société active' USING ERRCODE='42501'; END IF;
    _p.scheduling:=qerp_module_internal.eam_choice(_data,'scheduling',ARRAY['fixed','from_completion'],_p.scheduling);
    _p.start_date:=qerp_module_internal.eam_date(_data,'start_date',_p.start_date);
    _p.start_counter:=coalesce(qerp_module_internal.eam_number(_data,'start_counter'),_p.start_counter);
    IF _data ? 'call_horizon_days' THEN _p.call_horizon_days:=qerp_module_internal.eam_number(_data,'call_horizon_days'); END IF;
    _p.counter_call_offset:=coalesce(qerp_module_internal.eam_number(_data,'counter_call_offset'),_p.counter_call_offset);
  ELSE
    _p.id:=gen_random_uuid(); _p.tenant_id:=_tenant; _p.wait_previous:=false; _p.non_working_day:='keep';
    _p.kind:=qerp_module_internal.eam_choice(_data,'kind',ARRAY['time','counter'],NULL);
    _p.equipment_id:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
    PERFORM 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_p.equipment_id AND o.technical_status<>'decommissioned';
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement à décrire en maintenance (et non déclassé) avant de planifier' USING ERRCODE='QG050'; END IF;
    _p.scheduling:=qerp_module_internal.eam_choice(_data,'scheduling',ARRAY['fixed','from_completion'],'fixed');
    _p.start_date:=qerp_module_internal.eam_date(_data,'start_date',CURRENT_DATE);
    _p.call_horizon_days:=qerp_module_internal.eam_number(_data,'call_horizon_days');
    _p.counter_call_offset:=coalesce(qerp_module_internal.eam_number(_data,'counter_call_offset'),0);
    IF _p.kind='counter' THEN
      _p.point_id:=qerp_module_internal.eam_uuid(_data,'point_id');
      _p.start_counter:=qerp_module_internal.eam_number(_data,'start_counter',true);
      PERFORM 1 FROM public.eam_measuring_points m WHERE m.tenant_id=_tenant AND m.id=_p.point_id AND m.kind='counter'
        AND m.equipment_id=_p.equipment_id AND m.active;
      IF NOT FOUND THEN RAISE EXCEPTION 'Plan compteur : compteur actif de l''équipement requis' USING ERRCODE='QG050'; END IF;
    END IF;
  END IF;
  IF _data ? 'wait_previous' THEN _p.wait_previous:=qerp_module_internal.eam_bool(_data,'wait_previous',false); END IF;
  _p.non_working_day:=qerp_module_internal.eam_non_working_day(_data,_p.kind,_p.non_working_day);
  IF _data ? 'call_horizon_pct' THEN _p.call_horizon_pct:=qerp_module_internal.eam_horizon_pct(_data); END IF;
  IF _p.call_horizon_pct IS NOT NULL THEN _p.call_horizon_days:=NULL; END IF;
  IF _p.call_horizon_days NOT BETWEEN 0 AND 365 OR _p.counter_call_offset<0 OR _p.start_counter<0 THEN
    RAISE EXCEPTION 'Avance d''appel ou compteur de départ hors limites' USING ERRCODE='QG050';
  END IF;
  IF _data ? 'cycles' THEN
    IF jsonb_typeof(_data->'cycles')<>'array' OR jsonb_array_length(_data->'cycles') NOT BETWEEN 1 AND 50 THEN
      RAISE EXCEPTION 'Un à cinquante cycles' USING ERRCODE='22023';
    END IF;
    FOR _line IN SELECT x FROM jsonb_array_elements(_data->'cycles') x LOOP
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['id','label','interval_value','unit','task_list_code']);
      _seq:=_seq+1; _c:=NULL;
      _c.tenant_id:=_tenant; _c.plan_id:=_p.id; _c.seq:=_seq;
      _c.unit:=qerp_module_internal.eam_choice(_line,'unit',ARRAY['day','week','month','counter'],CASE WHEN _p.kind='counter' THEN 'counter' ELSE 'month' END);
      IF (_c.unit='counter')<>(_p.kind='counter') THEN RAISE EXCEPTION 'Unité de cycle incompatible avec le type du plan' USING ERRCODE='QG050'; END IF;
      _c.interval_value:=qerp_module_internal.eam_number(_line,'interval_value',true);
      IF _c.interval_value<=0 OR (_c.unit<>'counter' AND (_c.interval_value<>trunc(_c.interval_value) OR _c.interval_value>1200)) THEN
        RAISE EXCEPTION 'Intervalle du cycle % : nombre entier positif, 1200 au plus',_seq USING ERRCODE='QG050';
      END IF;
      -- Même reconnaissance que save_plan : un cycle enregistré garde son identifiant, donc ses appels passés.
      SELECT k.* INTO _old FROM public.eam_plan_cycles k WHERE k.tenant_id=_tenant AND k.plan_id=_p.id
        AND CASE WHEN qerp_module_internal.eam_uuid(_line,'id') IS NOT NULL THEN k.id=qerp_module_internal.eam_uuid(_line,'id')
          ELSE k.unit=_c.unit AND k.interval_value=_c.interval_value AND NOT EXISTS (SELECT 1 FROM unnest(_cycles) u WHERE u.id=k.id)
            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_data->'cycles') y WHERE lower(y->>'id')=k.id::text) END
        ORDER BY k.seq LIMIT 1;
      _c.id:=coalesce(_old.id,gen_random_uuid());
      _c.label:=coalesce(qerp_module_internal.eam_text(_line,'label',200),_old.label,'Cycle '||_seq);
      _c.task_list_code:=CASE WHEN _line ? 'task_list_code' THEN upper(qerp_module_internal.eam_text(_line,'task_list_code',30)) ELSE _old.task_list_code END;
      _cycles:=_cycles||_c;
    END LOOP;
  ELSE
    _cycles:=ARRAY(SELECT c FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.plan_id=_p.id ORDER BY c.seq);
  END IF;
  IF cardinality(_cycles)=0 THEN RAISE EXCEPTION 'Plan sans cycle : indiquez au moins un cycle' USING ERRCODE='QG050'; END IF;

  _reply:=qerp_module_internal.eam_plan_forecast(_p,_cycles,(CURRENT_DATE+make_interval(months=>_months))::date,1);
  -- Des cycles échus ensemble font un seul appel, donc un seul ordre (même regroupement que le lancement réel).
  WITH calls AS (
    SELECT (d->>'due_date')::date AS due_date,(d->>'due_counter')::numeric AS due_counter,
           coalesce((d->>'waiting_completion')::boolean,false) AS waiting,min((d->>'call_date')::date) AS call_date,
           CASE _p.non_working_day WHEN 'before' THEN min((d->>'planned_on')::date) ELSE max((d->>'planned_on')::date) END AS planned_on,
           bool_or((d->>'estimated')::boolean) AS estimated,coalesce(bool_and((d->>'held')::boolean),false) AS held,jsonb_agg(d->>'cycle' ORDER BY (d->>'cycle_seq')::integer) AS cycles
      FROM jsonb_array_elements(_reply->'dues') d GROUP BY 1,2,3
  ), ranked AS (SELECT *,row_number() OVER (ORDER BY waiting DESC,due_date NULLS LAST,due_counter) AS n,count(*) OVER () AS total FROM calls)
  SELECT coalesce(jsonb_agg(jsonb_build_object('due_date',due_date,'due_counter',due_counter,'call_date',call_date,'planned_on',planned_on,'estimated',estimated,
           'waiting_completion',waiting,'held',held,'cycles',cycles) ORDER BY n),'[]'),max(total)
    INTO _calls,_total FROM ranked WHERE n<=_limit;
  RETURN jsonb_build_object('calls',_calls,'more',coalesce(_total,0)>_limit OR (_reply->>'truncated')::boolean,'months',_months,'today',CURRENT_DATE,
    -- Sans poste de travail dans la gamme, aucun jour de repos n'est connu : la date reste.
    'no_center',_p.non_working_day<>'keep' AND EXISTS (SELECT 1 FROM unnest(_cycles) c WHERE qerp_module_internal.eam_cycle_center(_tenant,c.task_list_code) IS NULL));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_coded_save_plan(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _pct smallint; _id uuid; _kind text;
BEGIN
  IF NOT (_data ?| ARRAY['call_horizon_pct','wait_previous','non_working_day']) THEN
    -- Des jours saisis remplacent un pourcentage enregistré.
    IF _data ? 'call_horizon_days' AND _data ? 'id' THEN
      PERFORM qerp_module_internal.eam_require('maintenance.preventive');
      UPDATE public.eam_maintenance_plans SET call_horizon_pct=NULL
       WHERE tenant_id=_tenant AND id=qerp_module_internal.eam_uuid(_data,'id') AND call_horizon_pct IS NOT NULL;
    END IF;
    RETURN qerp_module_internal.eam_save_plan(_tenant,qerp_module_internal.eam_with_code(_tenant,_data,'eam_plan','public.eam_maintenance_plans'::regclass));
  END IF;
  PERFORM qerp_module_internal.eam_require('maintenance.preventive');
  _pct:=qerp_module_internal.eam_horizon_pct(_data);
  IF _pct IS NOT NULL THEN
    IF jsonb_typeof(_data->'call_horizon_days')='number' THEN
      RAISE EXCEPTION 'Avance d''appel : en jours ou en pourcentage du cycle, pas les deux' USING ERRCODE='QG050';
    END IF;
    _data:=_data||'{"call_horizon_days":null}';
  END IF;
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL AND _data ?| ARRAY['call_horizon_pct','call_horizon_days'] THEN
    UPDATE public.eam_maintenance_plans SET call_horizon_pct=NULL WHERE tenant_id=_tenant AND id=_id AND call_horizon_pct IS NOT NULL;
  END IF;
  _id:=(qerp_module_internal.eam_save_plan(_tenant,qerp_module_internal.eam_with_code(_tenant,_data-ARRAY['call_horizon_pct','wait_previous','non_working_day'],
    'eam_plan','public.eam_maintenance_plans'::regclass))->'plan'->>'id')::uuid;
  SELECT p.kind INTO _kind FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_id;
  UPDATE public.eam_maintenance_plans p SET
      non_working_day=qerp_module_internal.eam_non_working_day(_data,_kind,p.non_working_day),
      call_horizon_pct=CASE WHEN _data ? 'call_horizon_pct' THEN _pct ELSE p.call_horizon_pct END,
      wait_previous=CASE WHEN _data ? 'wait_previous' THEN qerp_module_internal.eam_bool(_data,'wait_previous',false) ELSE p.wait_previous END
   WHERE p.tenant_id=_tenant AND p.id=_id;
  RETURN jsonb_build_object('plan',qerp_module_internal.eam_plan_json(_tenant,_id));
END $function$;

-- Respect du préventif : un ordre reculé au jour travaillé suivant et fait ce jour-là est à l'heure.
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
    FROM (SELECT c.status,c.completed_on,coalesce(greatest(c.due_date,c.planned_on),c.called_at::date) AS due FROM public.eam_plan_calls c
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
