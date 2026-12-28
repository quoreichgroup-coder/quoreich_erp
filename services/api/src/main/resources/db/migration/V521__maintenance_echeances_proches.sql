-- V521 : regrouper les échéances proches d'un plan préventif (27/12/2026, accord du propriétaire).
-- Réglage par plan calendaire à rythme fixe : tolérance en jours, 0 par défaut (rien ne change).
-- 1. La première échéance fixe la date de l'ordre ; les échéances des autres cycles qui suivent dans la tolérance y entrent.
--    Un travail est donc avancé, jamais retardé.
-- 2. Chaque cycle garde sa propre échéance (cycle_dues) : son rythme ne glisse pas.
-- 3. Les ordres d'un plan regroupé naissent dans l'ordre des échéances : prévision et lancement partagent eam_due_groups.
-- 4. Tolérance plus courte que le cycle le plus court ; pas avec un compteur, un calcul depuis la réalisation ou l'attente de l'ordre
--    précédent, où la suite dépend de travaux qui ne sont pas encore faits.

ALTER TABLE public.eam_maintenance_plans ADD COLUMN group_days smallint NOT NULL DEFAULT 0;
ALTER TABLE public.eam_maintenance_plans ADD CONSTRAINT eam_maintenance_plans_group_days_check CHECK (group_days BETWEEN 0 AND 30);
-- Échéance propre de chaque cycle, seulement quand l'ordre en avance au moins une : {"<cycle>": "AAAA-MM-JJ"}.
ALTER TABLE public.eam_plan_calls ADD COLUMN cycle_dues jsonb;

CREATE FUNCTION qerp_module_internal.eam_group_days(_data jsonb, _current smallint)
 RETURNS smallint LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _n numeric;
BEGIN
  IF NOT (_data ? 'group_days') THEN RETURN coalesce(_current,0); END IF;
  _n:=coalesce(qerp_module_internal.eam_number(_data,'group_days'),0);
  IF _n<>trunc(_n) OR _n NOT BETWEEN 0 AND 30 THEN
    RAISE EXCEPTION 'Regroupement : nombre entier de jours, de 0 à 30' USING ERRCODE='QG050';
  END IF;
  RETURN _n;
END $function$;

CREATE FUNCTION qerp_module_internal.eam_check_grouping(_p public.eam_maintenance_plans, _cycles public.eam_plan_cycles[])
 RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _shortest numeric;
BEGIN
  IF coalesce(_p.group_days,0)=0 THEN RETURN; END IF;
  IF _p.kind<>'time' OR _p.scheduling<>'fixed' OR _p.wait_previous THEN
    RAISE EXCEPTION 'Regroupement : réservé aux plans calendaires à rythme fixe, sans attente de l''ordre précédent' USING ERRCODE='QG050';
  END IF;
  SELECT min(c.interval_value*CASE c.unit WHEN 'month' THEN 28 WHEN 'week' THEN 7 ELSE 1 END) INTO _shortest FROM unnest(_cycles) c;
  IF _p.group_days>=_shortest THEN
    RAISE EXCEPTION 'Regroupement : % jour(s) au plus, moins que le cycle le plus court',_shortest::integer-1 USING ERRCODE='QG050';
  END IF;
END $function$;

CREATE FUNCTION qerp_module_internal.eam_check_plan_grouping(_tenant uuid, _plan uuid)
 RETURNS void LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT qerp_module_internal.eam_check_grouping(p,ARRAY(SELECT c FROM public.eam_plan_cycles c WHERE c.tenant_id=p.tenant_id AND c.plan_id=p.id))
    FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_plan
$function$;

-- Ordres successifs d'un plan regroupé. _until nul : ceux que le lancement du jour _today doit créer (un par cycle au plus).
-- Sinon : prévision jusqu'à _until, avec au moins _at_least échéance(s) par cycle.
CREATE FUNCTION qerp_module_internal.eam_due_groups(_p public.eam_maintenance_plans, _cycles public.eam_plan_cycles[], _today date, _until date, _at_least integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _pending jsonb; _dues jsonb; _seen jsonb:='{}'; _out jsonb:='[]'; _anchor date; _call date; _last date; _planned date; _n integer:=0;
  _c public.eam_plan_cycles%ROWTYPE; _turn integer; _done boolean;
BEGIN
  SELECT jsonb_object_agg(d->>'cycle_id',d->>'due_date') INTO _pending FROM jsonb_array_elements(qerp_module_internal.eam_plan_dues(_p,_cycles)) d;
  LOOP
    SELECT min(m.value::date) INTO _anchor FROM jsonb_each_text(_pending) m;
    EXIT WHEN _anchor IS NULL;
    -- Une échéance dépassée se fait au plus tôt aujourd'hui : la tolérance part de ce jour-là.
    SELECT jsonb_object_agg(m.key,m.value),max(coalesce((_seen->>m.key)::integer,0)),bool_and(coalesce((_seen->>m.key)::integer,0)>=_at_least)
      INTO _dues,_turn,_done FROM jsonb_each_text(_pending) m WHERE m.value::date<=greatest(_anchor,_today)+_p.group_days;
    IF _until IS NULL THEN EXIT WHEN _turn>0;
    ELSE EXIT WHEN _anchor>_until AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(_pending) k WHERE coalesce((_seen->>k)::integer,0)<_at_least);
    END IF;
    _n:=_n+1;
    IF _n>1000 THEN RETURN jsonb_build_object('groups',_out,'truncated',true); END IF;
    IF _until IS NULL OR _anchor<=_until OR NOT _done THEN
      SELECT min(qerp_module_internal.eam_call_date(_p,c,(_dues->>c.id::text)::date)),
          CASE _p.non_working_day WHEN 'before' THEN min(qerp_module_internal.eam_planned_day(_p,c,_anchor)) ELSE max(qerp_module_internal.eam_planned_day(_p,c,_anchor)) END
        INTO _call,_planned FROM unnest(_cycles) c WHERE _dues ? c.id::text;
      -- Un cycle n'est appelé qu'une fois par lancement, et un ordre ne passe pas devant le précédent.
      _call:=greatest(least(_call,_planned),_last,CASE WHEN _until IS NOT NULL THEN _today+_turn END);
      EXIT WHEN _until IS NULL AND _call>_today;
      _last:=_call;
      _out:=_out||jsonb_build_object('due_date',_anchor,'call_date',_call,'planned_on',_planned,'dues',_dues);
    END IF;
    FOR _c IN SELECT c.* FROM unnest(_cycles) c WHERE _dues ? c.id::text LOOP
      _seen:=_seen||jsonb_build_object(_c.id,coalesce((_seen->>_c.id::text)::integer,0)+1);
      _pending:=_pending||jsonb_build_object(_c.id,qerp_module_internal.eam_next_slot(_p,_c,greatest((_dues->>_c.id::text)::date,
        qerp_module_internal.eam_add_interval(_today,-_c.interval_value,_c.unit)),NULL)->'due_date');
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('groups',_out,'truncated',false);
END $function$;

-- Une échéance avancée dans un ordre commun est faite : son cycle ne la redemande pas.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_next_slot(_p public.eam_maintenance_plans, _c public.eam_plan_cycles, _after_date date, _after_counter numeric)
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
        AND CASE WHEN _p.kind='time' THEN coalesce((x.cycle_dues->>_c.id::text)::date,x.due_date)>=(_slot->>'due_date')::date
            AND coalesce((x.cycle_dues->>_c.id::text)::date,x.due_date)<(_following->>'due_date')::date
          ELSE x.due_counter>=(_slot->>'due_counter')::numeric AND x.due_counter<(_following->>'due_counter')::numeric END) THEN
      RETURN _slot;
    END IF;
    _after_date:=(_slot->>'due_date')::date; _after_counter:=(_slot->>'due_counter')::numeric;
  END LOOP;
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
        SELECT (d->>'due_date')::date AS due_date,(d->>'due_counter')::numeric AS due_counter,array_agg(k.id) AS cycles,NULL::jsonb AS cycle_dues
          FROM jsonb_array_elements(_dues) d JOIN public.eam_plan_cycles k ON k.tenant_id=_tenant AND k.id=(d->>'cycle_id')::uuid
         WHERE _p.group_days=0 AND NOT coalesce((d->>'waiting_completion')::boolean,false) AND NOT coalesce((d->>'held')::boolean,false)
           AND ((_p.kind='time' AND qerp_module_internal.eam_call_date(_p,k,(d->>'due_date')::date)<=_as_of)
             OR (_p.kind='counter' AND _counter IS NOT NULL AND _counter>=qerp_module_internal.eam_call_counter(_p,k,(d->>'due_counter')::numeric)))
         GROUP BY 1,2
        UNION ALL
        SELECT (g->>'due_date')::date,NULL,ARRAY(SELECT jsonb_object_keys(g->'dues')::uuid),
               CASE WHEN EXISTS (SELECT 1 FROM jsonb_each_text(g->'dues') m WHERE m.value<>g->>'due_date') THEN g->'dues' END
          FROM jsonb_array_elements(CASE WHEN _p.group_days>0 THEN qerp_module_internal.eam_due_groups(_p,ARRAY(SELECT c FROM public.eam_plan_cycles c
            WHERE c.tenant_id=_tenant AND c.plan_id=_p.id ORDER BY c.seq),_as_of,NULL,0)->'groups' ELSE '[]'::jsonb END) g
         ORDER BY 1,2 LOOP
        _call:=gen_random_uuid();
        _all:=_group.cycles;
        -- Les autres cycles du plan qui tombent sur la même échéance entrent dans le même ordre.
        IF _p.scheduling='fixed' AND _p.group_days=0 THEN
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
          INSERT INTO public.eam_plan_calls(id,tenant_id,plan_id,due_date,due_counter,cycle_ids,called_by,planned_on,cycle_dues)
          VALUES (_call,_tenant,_p.id,CASE WHEN _p.kind='time' THEN _group.due_date END,_group.due_counter,_all,auth.uid(),nullif(_planned,_group.due_date),_group.cycle_dues);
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
    'call_horizon_days','call_horizon_pct','wait_previous','non_working_day','group_days','counter_call_offset','cycles','months']);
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
    _p.id:=gen_random_uuid(); _p.tenant_id:=_tenant; _p.wait_previous:=false; _p.non_working_day:='keep'; _p.group_days:=0;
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
  _p.group_days:=qerp_module_internal.eam_group_days(_data,_p.group_days);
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

  PERFORM qerp_module_internal.eam_check_grouping(_p,_cycles);
  _reply:=qerp_module_internal.eam_plan_forecast(_p,_cycles,(CURRENT_DATE+make_interval(months=>_months))::date,1);
  -- Des cycles échus ensemble font un seul appel, donc un seul ordre (même regroupement que le lancement réel).
  WITH calls AS (
    SELECT (d->>'due_date')::date AS due_date,(d->>'due_counter')::numeric AS due_counter,
           coalesce((d->>'waiting_completion')::boolean,false) AS waiting,min((d->>'call_date')::date) AS call_date,
           CASE _p.non_working_day WHEN 'before' THEN min((d->>'planned_on')::date) ELSE max((d->>'planned_on')::date) END AS planned_on,
           bool_or((d->>'estimated')::boolean) AS estimated,coalesce(bool_and((d->>'held')::boolean),false) AS held,jsonb_agg(d->>'cycle' ORDER BY (d->>'cycle_seq')::integer) AS cycles,
           jsonb_agg(jsonb_build_object('cycle',d->>'cycle','due_date',d->>'cycle_due') ORDER BY (d->>'cycle_seq')::integer) FILTER (WHERE d ? 'cycle_due') AS advanced
      FROM jsonb_array_elements(_reply->'dues') d GROUP BY 1,2,3
  ), ranked AS (SELECT *,row_number() OVER (ORDER BY waiting DESC,due_date NULLS LAST,due_counter) AS n,count(*) OVER () AS total FROM calls)
  SELECT coalesce(jsonb_agg(jsonb_build_object('due_date',due_date,'due_counter',due_counter,'call_date',call_date,'planned_on',planned_on,'estimated',estimated,
           'waiting_completion',waiting,'held',held,'cycles',cycles,'advanced',coalesce(advanced,'[]'::jsonb)) ORDER BY n),'[]'),max(total)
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
DECLARE _pct smallint; _id uuid; _kind text; _reply jsonb;
BEGIN
  IF NOT (_data ?| ARRAY['call_horizon_pct','wait_previous','non_working_day','group_days']) THEN
    -- Des jours saisis remplacent un pourcentage enregistré.
    IF _data ? 'call_horizon_days' AND _data ? 'id' THEN
      PERFORM qerp_module_internal.eam_require('maintenance.preventive');
      UPDATE public.eam_maintenance_plans SET call_horizon_pct=NULL
       WHERE tenant_id=_tenant AND id=qerp_module_internal.eam_uuid(_data,'id') AND call_horizon_pct IS NOT NULL;
    END IF;
    _reply:=qerp_module_internal.eam_save_plan(_tenant,qerp_module_internal.eam_with_code(_tenant,_data,'eam_plan','public.eam_maintenance_plans'::regclass));
    PERFORM qerp_module_internal.eam_check_plan_grouping(_tenant,(_reply->'plan'->>'id')::uuid);
    RETURN _reply;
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
  _id:=(qerp_module_internal.eam_save_plan(_tenant,qerp_module_internal.eam_with_code(_tenant,_data-ARRAY['call_horizon_pct','wait_previous','non_working_day','group_days'],
    'eam_plan','public.eam_maintenance_plans'::regclass))->'plan'->>'id')::uuid;
  SELECT p.kind INTO _kind FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_id;
  UPDATE public.eam_maintenance_plans p SET
      non_working_day=qerp_module_internal.eam_non_working_day(_data,_kind,p.non_working_day),
      group_days=qerp_module_internal.eam_group_days(_data,p.group_days),
      call_horizon_pct=CASE WHEN _data ? 'call_horizon_pct' THEN _pct ELSE p.call_horizon_pct END,
      wait_previous=CASE WHEN _data ? 'wait_previous' THEN qerp_module_internal.eam_bool(_data,'wait_previous',false) ELSE p.wait_previous END
   WHERE p.tenant_id=_tenant AND p.id=_id;
  PERFORM qerp_module_internal.eam_check_plan_grouping(_tenant,_id);
  RETURN jsonb_build_object('plan',qerp_module_internal.eam_plan_json(_tenant,_id));
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
