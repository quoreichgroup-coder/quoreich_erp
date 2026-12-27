-- V509 : plan préventif renforcé (27/12/2026, demande du propriétaire ; modèle : horizon d'appel de SAP).
-- 1. Un ordre n'est jamais créé avant l'échéance précédente de son cycle : un horizon plus long que le cycle ne remplit plus
--    le portefeuille d'ordres que personne ne peut encore faire.
-- 2. Avance d'appel en pourcentage du cycle, au choix, à la place des jours : 80 % d'un cycle de 30 jours = jour 24.
-- 3. Rythme fixe : le plan peut attendre la réalisation de l'ordre précédent, au lieu d'empiler des ordres identiques.
-- 4. Deux cycles qui tombent le même jour font un seul ordre, comme la prévision l'annonce déjà.

ALTER TABLE public.eam_maintenance_plans ADD COLUMN call_horizon_pct smallint,ADD COLUMN wait_previous boolean NOT NULL DEFAULT false;
ALTER TABLE public.eam_maintenance_plans
  ADD CONSTRAINT eam_maintenance_plans_call_horizon_pct_check CHECK (call_horizon_pct BETWEEN 0 AND 100),
  ADD CONSTRAINT eam_maintenance_plans_one_horizon CHECK (num_nonnulls(call_horizon_days,call_horizon_pct)<=1);

-- Même calcul qu'avant ; la recherche part près de la date voulue au lieu de repartir du début du plan.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_cycle_next(_p eam_maintenance_plans, _c eam_plan_cycles, _after_date date, _after_counter numeric, _base_date date, _base_counter numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE k integer; d date; v numeric;
BEGIN
  IF _p.kind='time' THEN
    IF _p.scheduling='from_completion' AND _base_date IS NOT NULL THEN
      RETURN jsonb_build_object('due_date',qerp_module_internal.eam_add_interval(_base_date,_c.interval_value,_c.unit));
    END IF;
    k:=CASE WHEN _after_date IS NULL OR _after_date<=_p.start_date THEN 1 WHEN _c.unit='month'
      THEN greatest(1,floor(((extract(year FROM _after_date)-extract(year FROM _p.start_date))*12
        +extract(month FROM _after_date)-extract(month FROM _p.start_date))/_c.interval_value)::integer-1)
      ELSE greatest(1,floor((_after_date-_p.start_date)/(_c.interval_value*CASE _c.unit WHEN 'week' THEN 7 ELSE 1 END))::integer) END;
    LOOP
      d:=CASE _c.unit WHEN 'month' THEN (_p.start_date+make_interval(months=>(k*_c.interval_value)::integer))::date
        ELSE qerp_module_internal.eam_add_interval(_p.start_date,k*_c.interval_value,_c.unit) END;
      EXIT WHEN _after_date IS NULL OR d>_after_date;
      k:=k+1;
      IF k>100000 THEN RAISE EXCEPTION 'Échéance introuvable' USING ERRCODE='QG050'; END IF;
    END LOOP;
    RETURN jsonb_build_object('due_date',d);
  END IF;
  IF _p.scheduling='from_completion' AND _base_counter IS NOT NULL THEN
    RETURN jsonb_build_object('due_counter',_base_counter+_c.interval_value);
  END IF;
  v:=_p.start_counter+_c.interval_value*greatest(1,floor((coalesce(_after_counter,_p.start_counter)-_p.start_counter)/_c.interval_value)+1);
  RETURN jsonb_build_object('due_counter',v);
END $function$;

-- Première échéance du rythme, après la valeur donnée, que ce cycle n'a pas encore appelée. Une échéance décalée d'un jour
-- (place déjà prise) compte pour son rang : elle n'est pas appelée une seconde fois.
CREATE FUNCTION qerp_module_internal.eam_next_slot(_p public.eam_maintenance_plans, _c public.eam_plan_cycles, _after_date date, _after_counter numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _slot jsonb; _following jsonb;
BEGIN
  LOOP
    _slot:=qerp_module_internal.eam_cycle_next(_p,_c,_after_date,_after_counter,NULL,NULL);
    _following:=qerp_module_internal.eam_cycle_next(_p,_c,(_slot->>'due_date')::date,(_slot->>'due_counter')::numeric,NULL,NULL);
    IF NOT EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_p.tenant_id AND x.plan_id=_p.id AND _c.id=ANY(x.cycle_ids)
        AND CASE WHEN _p.kind='time' THEN x.due_date>=(_slot->>'due_date')::date AND x.due_date<(_following->>'due_date')::date
          ELSE x.due_counter>=(_slot->>'due_counter')::numeric AND x.due_counter<(_following->>'due_counter')::numeric END) THEN
      RETURN _slot;
    END IF;
    _after_date:=(_slot->>'due_date')::date; _after_counter:=(_slot->>'due_counter')::numeric;
  END LOOP;
END $function$;

CREATE FUNCTION qerp_module_internal.eam_horizon_pct(_data jsonb) RETURNS smallint LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _n numeric:=qerp_module_internal.eam_number(_data,'call_horizon_pct');
BEGIN
  IF _n IS NOT NULL AND (_n NOT BETWEEN 0 AND 100 OR _n<>trunc(_n)) THEN
    RAISE EXCEPTION 'Avance d''appel : un pourcentage entier du cycle, de 0 à 100' USING ERRCODE='QG050';
  END IF;
  RETURN _n;
END $function$;

-- Jour de création de l'ordre d'une échéance calendaire : jamais avant l'échéance précédente du cycle, ni avant le départ du plan.
-- Une échéance décalée d'un jour (place déjà prise) garde le rang de sa date normale.
CREATE FUNCTION qerp_module_internal.eam_call_date(_p public.eam_maintenance_plans, _c public.eam_plan_cycles, _due date)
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
  IF _p.call_horizon_pct IS NOT NULL THEN RETURN _previous+ceil((_due-_previous)*_p.call_horizon_pct/100.0)::integer; END IF;
  RETURN greatest(_previous,_due-coalesce(_p.call_horizon_days,
    (qerp_module_internal.eam_settings_of(_p.tenant_id)->>'default_call_horizon_days')::integer));
END $function$;

-- Même règle pour un compteur : valeur relevée à partir de laquelle l'ordre se crée.
CREATE FUNCTION qerp_module_internal.eam_call_counter(_p public.eam_maintenance_plans, _c public.eam_plan_cycles, _due numeric)
 RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog'
AS $function$
  SELECT _due-CASE WHEN _p.call_horizon_pct IS NOT NULL THEN _c.interval_value*(1-_p.call_horizon_pct/100.0) ELSE least(_p.counter_call_offset,_c.interval_value) END
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_plan_dues(_p eam_maintenance_plans, _cycles eam_plan_cycles[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _tenant uuid:=_p.tenant_id; _plan uuid:=_p.id; _c public.eam_plan_cycles%ROWTYPE; _out jsonb:='[]'; _last_date date; _last_counter numeric;
  _base_date date; _base_counter numeric; _next jsonb; _open boolean;
BEGIN
  FOREACH _c IN ARRAY _cycles LOOP
    SELECT max(x.due_date),max(x.due_counter),coalesce(bool_or(x.status='called'),false) INTO _last_date,_last_counter,_open FROM public.eam_plan_calls x
     WHERE x.tenant_id=_tenant AND x.plan_id=_plan AND _c.id=ANY(x.cycle_ids);
    -- Rythme fixe : on cherche la première échéance non appelée, car une échéance commune a pu être appelée en avance.
    IF _p.scheduling='fixed' THEN _last_date:=NULL; _last_counter:=NULL; END IF;
    -- Plan démarré dans le passé, réactivé, ou calcul longtemps arrêté : seule la dernière échéance dépassée de chaque
    -- cycle est rattrapée, jamais toutes (greatest ignore une dernière échéance absente).
    IF _p.kind='time' THEN
      _last_date:=greatest(_last_date,qerp_module_internal.eam_add_interval(CURRENT_DATE,-_c.interval_value,_c.unit));
    ELSE
      _last_counter:=greatest(_last_counter,(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=_tenant
        AND l.point_id=_p.point_id AND l.cancelled_at IS NULL ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1)-_c.interval_value);
    END IF;
    -- Réalisation : un appel ouvert du cycle bloque le mode « depuis réalisation » jusqu'à sa clôture.
    IF _p.scheduling='from_completion' THEN
      IF _open THEN
        _out:=_out||jsonb_build_object('cycle_id',_c.id,'label',_c.label,'waiting_completion',true);
        CONTINUE;
      END IF;
      SELECT x.completed_on,x.completed_counter INTO _base_date,_base_counter FROM public.eam_plan_calls x
       WHERE x.tenant_id=_tenant AND x.plan_id=_plan AND _c.id=ANY(x.cycle_ids) AND x.status IN ('completed','skipped')
       ORDER BY coalesce(x.completed_on,x.due_date) DESC NULLS LAST,x.called_at DESC LIMIT 1;
    ELSE _base_date:=NULL; _base_counter:=NULL;
    END IF;
    _next:=CASE WHEN _p.scheduling='fixed' THEN qerp_module_internal.eam_next_slot(_p,_c,_last_date,_last_counter)
      ELSE qerp_module_internal.eam_cycle_next(_p,_c,_last_date,_last_counter,_base_date,_base_counter) END;
    -- Une échéance n'est appelée qu'une fois par plan. Si un appel occupe déjà cette date ou cette valeur (cycle ajouté
    -- après coup, travaux faits en avance), le cycle prend la suivante libre : sinon il ne serait plus jamais appelé.
    WHILE EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.plan_id=_plan
        AND (x.due_date=(_next->>'due_date')::date OR x.due_counter=(_next->>'due_counter')::numeric)) LOOP
      _next:=CASE WHEN _p.kind='time' THEN jsonb_build_object('due_date',(_next->>'due_date')::date+1)
        ELSE jsonb_build_object('due_counter',(_next->>'due_counter')::numeric+1) END;
    END LOOP;
    _out:=_out||(_next||jsonb_build_object('cycle_id',_c.id,'label',_c.label,'interval_value',_c.interval_value,'unit',_c.unit,
      'task_list_code',_c.task_list_code)
      ||CASE WHEN _open AND _p.wait_previous AND _p.scheduling='fixed' THEN '{"held":true}'::jsonb ELSE '{}'::jsonb END);
  END LOOP;
  RETURN _out;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_schedule(_tenant uuid, _plan uuid, _point uuid, _as_of date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _p public.eam_maintenance_plans%ROWTYPE; _dues jsonb; _all uuid[]; _group record; _counter numeric; _call uuid;
  _order uuid; _number text; _out jsonb:='[]'; _tl uuid; _cycle public.eam_plan_cycles%ROWTYPE; _title text; _plan_out jsonb;
  _msg text; _slot jsonb;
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
        BEGIN
          INSERT INTO public.eam_plan_calls(id,tenant_id,plan_id,due_date,due_counter,cycle_ids,called_by)
          VALUES (_call,_tenant,_p.id,CASE WHEN _p.kind='time' THEN _group.due_date END,_group.due_counter,_all,auth.uid());
        EXCEPTION WHEN unique_violation THEN CONTINUE;  -- déjà appelé : aucun doublon
        END;
        _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
        _order:=gen_random_uuid();
        SELECT string_agg(c.label,' + ' ORDER BY c.seq) INTO _title FROM public.eam_plan_cycles c WHERE c.id=ANY(_all);
        INSERT INTO public.eam_work_orders(id,tenant_id,number,order_type,plan_id,equipment_id,functional_location_id,title,priority,planned_start,
          created_by,created_by_name)
        SELECT _order,_tenant,_number,'preventive',_p.id,_p.equipment_id,o.functional_location_id,left(_p.name||' — '||_title,200),_p.priority,
          greatest(coalesce(_group.due_date,_as_of),_as_of),auth.uid(),qerp_module_internal.eam_actor_name()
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
  _date date; _value numeric; _row jsonb; _truncated boolean:=false; _call date; _before date; _held boolean;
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
      END IF;
      EXIT WHEN _date>_until AND _n>_at_least;
      IF _n>200 THEN _truncated:=true; EXIT; END IF;
      -- Un cycle n'est appelé qu'une fois par lancement ; depuis réalisation, pas avant la fin de l'appel précédent.
      _call:=greatest(_call,CURRENT_DATE,CASE WHEN _p.scheduling='from_completion' OR _p.wait_previous THEN _before ELSE CURRENT_DATE+_n-1 END);
      -- Certaine : échéance calendaire du moteur ou du rythme fixe. Depuis réalisation, la suite suppose des travaux
      -- faits à la date prévue.
      _out:=_out||(_row||jsonb_build_object('due_date',_date,'call_date',CASE WHEN NOT (_held AND _n=1) THEN _call END,'held',_held AND _n=1,
          'estimated',_p.kind='counter' OR (_n>1 AND _p.scheduling='from_completion'))
        ||CASE WHEN _p.kind='counter' THEN jsonb_build_object('due_counter',_value) ELSE '{}'::jsonb END);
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
    'call_horizon_days','call_horizon_pct','wait_previous','counter_call_offset','cycles','months']);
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
    _p.id:=gen_random_uuid(); _p.tenant_id:=_tenant; _p.wait_previous:=false;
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
           bool_or((d->>'estimated')::boolean) AS estimated,coalesce(bool_and((d->>'held')::boolean),false) AS held,jsonb_agg(d->>'cycle' ORDER BY (d->>'cycle_seq')::integer) AS cycles
      FROM jsonb_array_elements(_reply->'dues') d GROUP BY 1,2,3
  ), ranked AS (SELECT *,row_number() OVER (ORDER BY waiting DESC,due_date NULLS LAST,due_counter) AS n,count(*) OVER () AS total FROM calls)
  SELECT coalesce(jsonb_agg(jsonb_build_object('due_date',due_date,'due_counter',due_counter,'call_date',call_date,'estimated',estimated,
           'waiting_completion',waiting,'held',held,'cycles',cycles) ORDER BY n),'[]'),max(total)
    INTO _calls,_total FROM ranked WHERE n<=_limit;
  RETURN jsonb_build_object('calls',_calls,'more',coalesce(_total,0)>_limit OR (_reply->>'truncated')::boolean,'months',_months,'today',CURRENT_DATE);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_coded_save_plan(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _pct smallint; _id uuid;
BEGIN
  IF NOT (_data ?| ARRAY['call_horizon_pct','wait_previous']) THEN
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
  IF _id IS NOT NULL AND _data ? 'call_horizon_pct' THEN
    UPDATE public.eam_maintenance_plans SET call_horizon_pct=NULL WHERE tenant_id=_tenant AND id=_id AND call_horizon_pct IS NOT NULL;
  END IF;
  _id:=(qerp_module_internal.eam_save_plan(_tenant,qerp_module_internal.eam_with_code(_tenant,_data-ARRAY['call_horizon_pct','wait_previous'],
    'eam_plan','public.eam_maintenance_plans'::regclass))->'plan'->>'id')::uuid;
  UPDATE public.eam_maintenance_plans p SET
      call_horizon_pct=CASE WHEN _data ? 'call_horizon_pct' THEN _pct ELSE p.call_horizon_pct END,
      wait_previous=CASE WHEN _data ? 'wait_previous' THEN qerp_module_internal.eam_bool(_data,'wait_previous',false) ELSE p.wait_previous END
   WHERE p.tenant_id=_tenant AND p.id=_id;
  RETURN jsonb_build_object('plan',qerp_module_internal.eam_plan_json(_tenant,_id));
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
