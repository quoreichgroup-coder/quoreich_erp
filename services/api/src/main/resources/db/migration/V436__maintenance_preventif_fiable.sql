-- Maintenance : préventif fiable (mandat EAM-REMEDIATION-001, lot B, constats PM01 à PM07, exigences FC-05).
-- Corps de fonctions seulement : aucune table, aucune colonne, aucun statut, aucune donnée existante modifiés.
--  * modifier un plan garde l'identifiant de ses cycles : les appels passés restent rattachés ;
--  * un cycle déjà appelé ne se retire plus et son intervalle ne change plus ; libellé et gamme restent modifiables ;
--  * la gamme d'un cycle respecte la classe de l'équipement, comme sur un ordre ;
--  * un appel est réalisé à la date des derniers travaux confirmés, avec le compteur connu ce jour-là ;
--  * un plan réactivé rattrape une échéance, pas toutes celles de la suspension ;
--  * la simulation part de la même échéance que le moteur et ignore les équipements déclassés.

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_plan(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_maintenance_plans%ROWTYPE; _kind text; _eq uuid; _point uuid; _strategy public.eam_strategies%ROWTYPE;
  _c jsonb; _seq integer; _unit text; _tl text; _wh uuid; _called boolean;
  _cycles jsonb; _resolved jsonb:='[]'; _cid uuid; _keep uuid[]:='{}'; _old public.eam_plan_cycles%ROWTYPE; _labels text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.preventive');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','equipment_id','kind','point_id','strategy_id',
    'scheduling','start_date','start_counter','call_horizon_days','counter_call_offset','priority','warehouse_id','status','cycles']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  _wh:=qerp_module_internal.eam_uuid(_data,'warehouse_id');
  IF _wh IS NOT NULL THEN
    PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_wh AND h.status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt inconnu ou inactif dans la société' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _id IS NULL THEN
    _kind:=qerp_module_internal.eam_choice(_data,'kind',ARRAY['time','counter'],NULL);
    _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
    PERFORM 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq AND o.technical_status<>'decommissioned';
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement à décrire en maintenance (et non déclassé) avant de planifier' USING ERRCODE='QG050'; END IF;
    _point:=qerp_module_internal.eam_uuid(_data,'point_id');
    IF _kind='counter' THEN
      PERFORM 1 FROM public.eam_measuring_points m WHERE m.tenant_id=_tenant AND m.id=_point AND m.kind='counter' AND m.equipment_id=_eq AND m.active;
      IF NOT FOUND THEN RAISE EXCEPTION 'Plan compteur : compteur actif de l''équipement requis' USING ERRCODE='QG050'; END IF;
      IF qerp_module_internal.eam_number(_data,'start_counter',true)<0 THEN RAISE EXCEPTION 'Compteur de départ négatif' USING ERRCODE='QG050'; END IF;
    ELSE _point:=NULL;
    END IF;
    INSERT INTO public.eam_maintenance_plans(tenant_id,code,name,equipment_id,kind,point_id,scheduling,start_date,start_counter,
      call_horizon_days,counter_call_offset,priority,warehouse_id,created_by)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),_eq,_kind,_point,
      qerp_module_internal.eam_choice(_data,'scheduling',ARRAY['fixed','from_completion'],'fixed'),
      qerp_module_internal.eam_date(_data,'start_date',CURRENT_DATE),
      CASE WHEN _kind='counter' THEN qerp_module_internal.eam_number(_data,'start_counter',true) END,
      qerp_module_internal.eam_number(_data,'call_horizon_days'),coalesce(qerp_module_internal.eam_number(_data,'counter_call_offset'),0),
      qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],'medium'),_wh,auth.uid())
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Plan introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    _called:=EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.plan_id=_id);
    IF (_data ? 'code' AND upper(_data->>'code')<>upper(_row.code)) OR (_data ? 'kind' AND _data->>'kind'<>_row.kind)
       OR (_data ? 'equipment_id' AND qerp_module_internal.eam_uuid(_data,'equipment_id') IS DISTINCT FROM _row.equipment_id)
       OR (_data ? 'point_id' AND qerp_module_internal.eam_uuid(_data,'point_id') IS DISTINCT FROM _row.point_id) THEN
      RAISE EXCEPTION 'Code, type, équipement et compteur d''un plan ne changent pas' USING ERRCODE='QG050';
    END IF;
    IF _called AND ((_data ? 'start_date' AND qerp_module_internal.eam_date(_data,'start_date',NULL) IS DISTINCT FROM _row.start_date)
       OR (_data ? 'start_counter' AND qerp_module_internal.eam_number(_data,'start_counter') IS DISTINCT FROM _row.start_counter)
       OR (_data ? 'scheduling' AND _data->>'scheduling'<>_row.scheduling)) THEN
      RAISE EXCEPTION 'Plan déjà appelé : départ et mode de calcul ne changent plus (créez un nouveau plan)' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_maintenance_plans SET name=coalesce(qerp_module_internal.eam_text(_data,'name',200),name),
      scheduling=qerp_module_internal.eam_choice(_data,'scheduling',ARRAY['fixed','from_completion'],scheduling),
      start_date=qerp_module_internal.eam_date(_data,'start_date',start_date),
      start_counter=CASE WHEN kind='counter' THEN coalesce(qerp_module_internal.eam_number(_data,'start_counter'),start_counter) END,
      call_horizon_days=CASE WHEN _data ? 'call_horizon_days' THEN qerp_module_internal.eam_number(_data,'call_horizon_days') ELSE call_horizon_days END,
      counter_call_offset=coalesce(qerp_module_internal.eam_number(_data,'counter_call_offset'),counter_call_offset),
      priority=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],priority),
      warehouse_id=CASE WHEN _data ? 'warehouse_id' THEN _wh ELSE warehouse_id END,
      status=qerp_module_internal.eam_choice(_data,'status',ARRAY['active','inactive'],status),
      version=version+1,updated_at=now() WHERE id=_id RETURNING * INTO _row;
  END IF;
  -- Cycles : donnés explicitement, ou copiés des packages de la stratégie.
  IF _data ? 'strategy_id' AND qerp_module_internal.eam_uuid(_data,'strategy_id') IS NOT NULL THEN
    SELECT * INTO _strategy FROM public.eam_strategies s WHERE s.tenant_id=_tenant AND s.id=qerp_module_internal.eam_uuid(_data,'strategy_id') AND s.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stratégie inconnue ou inactive' USING ERRCODE='QG050'; END IF;
    IF (_strategy.unit='counter')<>(_row.kind='counter') THEN RAISE EXCEPTION 'Stratégie incompatible avec le type du plan' USING ERRCODE='QG050'; END IF;
    UPDATE public.eam_maintenance_plans SET strategy_id=_strategy.id WHERE id=_row.id;
    IF NOT (_data ? 'cycles') THEN
      _cycles:=(SELECT jsonb_agg(jsonb_build_object('label',p.label,'interval_value',p.interval_value,'unit',_strategy.unit)
          ORDER BY p.interval_value,p.code)
        FROM public.eam_strategy_packages p WHERE p.tenant_id=_tenant AND p.strategy_id=_strategy.id);
    END IF;
  END IF;
  IF _data ? 'cycles' THEN
    IF jsonb_typeof(_data->'cycles')<>'array' OR jsonb_array_length(_data->'cycles') NOT BETWEEN 1 AND 50 THEN
      RAISE EXCEPTION 'Un à cinquante cycles' USING ERRCODE='22023';
    END IF;
    _cycles:=_data->'cycles';
  END IF;
  IF _cycles IS NOT NULL THEN
    -- 1. Chaque cycle garde son identifiant : cité par « id », sinon reconnu par son intervalle et son unité.
    FOR _c IN SELECT x FROM jsonb_array_elements(_cycles) x LOOP
      PERFORM qerp_module_internal.eam_only(_c,ARRAY['id','label','interval_value','unit','task_list_code']);
      _unit:=qerp_module_internal.eam_choice(_c,'unit',ARRAY['day','week','month','counter'],CASE WHEN _row.kind='counter' THEN 'counter' ELSE 'month' END);
      IF (_unit='counter')<>(_row.kind='counter') THEN RAISE EXCEPTION 'Unité de cycle incompatible avec le type du plan' USING ERRCODE='QG050'; END IF;
      _cid:=qerp_module_internal.eam_uuid(_c,'id');
      IF _cid IS NOT NULL THEN
        SELECT * INTO _old FROM public.eam_plan_cycles k WHERE k.tenant_id=_tenant AND k.plan_id=_row.id AND k.id=_cid;
        IF NOT FOUND OR _cid=ANY(_keep) THEN RAISE EXCEPTION 'Cycle étranger au plan ou cité deux fois' USING ERRCODE='QG050'; END IF;
        IF (_old.unit<>_unit OR _old.interval_value<>qerp_module_internal.eam_number(_c,'interval_value',true))
           AND EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.plan_id=_row.id AND _cid=ANY(x.cycle_ids)) THEN
          RAISE EXCEPTION 'Cycle « % » déjà appelé : son intervalle ne change plus (ajoutez un cycle ou créez un nouveau plan)',_old.label
            USING ERRCODE='QG050';
        END IF;
      ELSE
        SELECT k.id INTO _cid FROM public.eam_plan_cycles k WHERE k.tenant_id=_tenant AND k.plan_id=_row.id AND k.unit=_unit
          AND k.interval_value=qerp_module_internal.eam_number(_c,'interval_value',true) AND NOT k.id=ANY(_keep)
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_cycles) y WHERE lower(y->>'id')=k.id::text)
          ORDER BY k.seq LIMIT 1;
      END IF;
      IF _cid IS NOT NULL THEN _keep:=_keep||_cid; END IF;
      _resolved:=_resolved||jsonb_build_array(_c||jsonb_build_object('id',_cid,'unit',_unit));
    END LOOP;
    -- 2. Un cycle déjà appelé ne se retire pas : l'historique de ses appels perdrait son origine.
    SELECT string_agg(k.label,', ' ORDER BY k.seq) INTO _labels FROM public.eam_plan_cycles k
     WHERE k.tenant_id=_tenant AND k.plan_id=_row.id AND NOT k.id=ANY(_keep)
       AND EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.plan_id=_row.id AND k.id=ANY(x.cycle_ids));
    IF _labels IS NOT NULL THEN
      RAISE EXCEPTION 'Cycle déjà appelé, il ne se retire plus : % (suspendez le plan et créez-en un nouveau)',_labels USING ERRCODE='QG050';
    END IF;
    DELETE FROM public.eam_plan_cycles k WHERE k.tenant_id=_tenant AND k.plan_id=_row.id AND NOT k.id=ANY(_keep);
    -- 3. Mise à jour sur place ; un nouveau cycle prend le premier rang libre.
    FOR _c IN SELECT x FROM jsonb_array_elements(_resolved) x LOOP
      _cid:=qerp_module_internal.eam_uuid(_c,'id');
      _tl:=qerp_module_internal.eam_text(_c,'task_list_code',30);
      IF _tl IS NOT NULL THEN
        PERFORM 1 FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND upper(t.code)=upper(_tl) AND t.status='released'
          AND (t.kind='generic' OR t.equipment_id=_row.equipment_id)
          AND (t.class_id IS NULL OR t.class_id=(SELECT o.class_id FROM public.eam_technical_objects o
                 WHERE o.tenant_id=_tenant AND o.equipment_id=_row.equipment_id));
        IF NOT FOUND THEN RAISE EXCEPTION 'Gamme % : aucune version libérée applicable à l''équipement',_tl USING ERRCODE='QG050'; END IF;
      END IF;
      IF _cid IS NOT NULL THEN
        UPDATE public.eam_plan_cycles SET label=coalesce(qerp_module_internal.eam_text(_c,'label',200),label),
          interval_value=qerp_module_internal.eam_number(_c,'interval_value',true),unit=_c->>'unit',
          task_list_code=CASE WHEN _c ? 'task_list_code' THEN upper(_tl) ELSE task_list_code END
         WHERE tenant_id=_tenant AND id=_cid;
      ELSE
        SELECT min(g) INTO _seq FROM generate_series(1,50) g
         WHERE NOT EXISTS (SELECT 1 FROM public.eam_plan_cycles k WHERE k.tenant_id=_tenant AND k.plan_id=_row.id AND k.seq=g);
        INSERT INTO public.eam_plan_cycles(tenant_id,plan_id,seq,label,interval_value,unit,task_list_code)
        VALUES (_tenant,_row.id,_seq,coalesce(qerp_module_internal.eam_text(_c,'label',200),'Cycle '||_seq),
          qerp_module_internal.eam_number(_c,'interval_value',true),_c->>'unit',upper(_tl));
      END IF;
    END LOOP;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.plan_id=_row.id) THEN
    RAISE EXCEPTION 'Plan sans cycle : indiquez au moins un cycle ou une stratégie' USING ERRCODE='QG050';
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'plan',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'status',_row.status));
  RETURN jsonb_build_object('plan',qerp_module_internal.eam_plan_json(_tenant,_row.id));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_next_dues(_tenant uuid,_plan uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _p public.eam_maintenance_plans%ROWTYPE; _c public.eam_plan_cycles%ROWTYPE; _out jsonb:='[]'; _last_date date; _last_counter numeric;
  _base_date date; _base_counter numeric; _next jsonb;
BEGIN
  SELECT * INTO _p FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_plan;
  FOR _c IN SELECT * FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.plan_id=_plan ORDER BY c.seq LOOP
    SELECT max(x.due_date),max(x.due_counter) INTO _last_date,_last_counter FROM public.eam_plan_calls x
     WHERE x.tenant_id=_tenant AND x.plan_id=_plan AND _c.id=ANY(x.cycle_ids);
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
      IF EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.plan_id=_plan AND _c.id=ANY(x.cycle_ids) AND x.status='called') THEN
        _out:=_out||jsonb_build_object('cycle_id',_c.id,'label',_c.label,'waiting_completion',true);
        CONTINUE;
      END IF;
      SELECT x.completed_on,x.completed_counter INTO _base_date,_base_counter FROM public.eam_plan_calls x
       WHERE x.tenant_id=_tenant AND x.plan_id=_plan AND _c.id=ANY(x.cycle_ids) AND x.status IN ('completed','skipped')
       ORDER BY coalesce(x.completed_on,x.due_date) DESC NULLS LAST,x.called_at DESC LIMIT 1;
    ELSE _base_date:=NULL; _base_counter:=NULL;
    END IF;
    _next:=qerp_module_internal.eam_cycle_next(_p,_c,_last_date,_last_counter,_base_date,_base_counter);
    -- Une échéance n'est appelée qu'une fois par plan. Si un appel occupe déjà cette date ou cette valeur (cycle ajouté
    -- après coup, travaux faits en avance), le cycle prend la suivante libre : sinon il ne serait plus jamais appelé.
    WHILE EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.plan_id=_plan
        AND (x.due_date=(_next->>'due_date')::date OR x.due_counter=(_next->>'due_counter')::numeric)) LOOP
      _next:=CASE WHEN _p.kind='time' THEN jsonb_build_object('due_date',(_next->>'due_date')::date+1)
        ELSE jsonb_build_object('due_counter',(_next->>'due_counter')::numeric+1) END;
    END LOOP;
    _out:=_out||(_next||jsonb_build_object('cycle_id',_c.id,'label',_c.label,'interval_value',_c.interval_value,'unit',_c.unit,
      'task_list_code',_c.task_list_code));
  END LOOP;
  RETURN _out;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_simulation(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _days integer; _p public.eam_maintenance_plans%ROWTYPE; _c public.eam_plan_cycles%ROWTYPE; _out jsonb:='[]'; _due jsonb;
  _counter numeric; _rate numeric; _base date; _n integer; _date date; _value numeric; _row jsonb; _truncated boolean:=false;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['plan_id','days']);
  _days:=coalesce(qerp_module_internal.eam_number(_data,'days'),365);
  IF _days NOT BETWEEN 1 AND 1830 THEN RAISE EXCEPTION 'Horizon de simulation entre 1 et 1830 jours' USING ERRCODE='22023'; END IF;
  FOR _p IN SELECT * FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.status='active'
      AND (qerp_module_internal.eam_uuid(_data,'plan_id') IS NULL OR p.id=qerp_module_internal.eam_uuid(_data,'plan_id'))
      AND NOT EXISTS (SELECT 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=p.equipment_id
        AND o.technical_status='decommissioned') ORDER BY p.code LOOP
    _counter:=NULL; _base:=NULL; _rate:=NULL;
    IF _p.kind='counter' THEN
      SELECT m.annual_estimate/365.0 INTO _rate FROM public.eam_measuring_points m WHERE m.tenant_id=_tenant AND m.id=_p.point_id;
      SELECT l.total_value,l.reading_at::date INTO _counter,_base FROM public.eam_measurements l WHERE l.tenant_id=_tenant AND l.point_id=_p.point_id
        AND l.cancelled_at IS NULL ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1;
    END IF;
    -- La première échéance vient du moteur lui-même : la simulation ne peut pas annoncer autre chose que l'appel réel.
    FOR _due IN SELECT d FROM jsonb_array_elements(qerp_module_internal.eam_next_dues(_tenant,_p.id)) d LOOP
      SELECT * INTO _c FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.id=(_due->>'cycle_id')::uuid;
      _row:=jsonb_build_object('plan_id',_p.id,'plan_code',_p.code,'plan_name',_p.name,'cycle',_c.label);
      IF coalesce((_due->>'waiting_completion')::boolean,false) THEN
        _out:=_out||(_row||jsonb_build_object('due_date',NULL,'estimated',true,'waiting_completion',true));
        CONTINUE;
      END IF;
      _date:=(_due->>'due_date')::date; _value:=(_due->>'due_counter')::numeric; _n:=0;
      LOOP
        _n:=_n+1;
        IF _p.kind='counter' THEN
          IF _rate IS NULL OR _counter IS NULL THEN  -- rythme inconnu : valeur certaine, aucune date inventée
            _out:=_out||(_row||jsonb_build_object('due_counter',_value,'due_date',NULL,'estimated',true));
            EXIT;
          END IF;
          _date:=_base+least(ceil(greatest(_value-_counter,0)/_rate),100000)::integer;
        END IF;
        EXIT WHEN _date>CURRENT_DATE+_days;
        IF _n>200 THEN _truncated:=true; EXIT; END IF;
        -- Certaine : échéance calendaire du moteur ou du rythme fixe. Depuis réalisation, la suite suppose des travaux
        -- faits à la date prévue.
        _out:=_out||(_row||jsonb_build_object('due_date',_date,'estimated',_p.kind='counter' OR (_n>1 AND _p.scheduling='from_completion'))
          ||CASE WHEN _p.kind='counter' THEN jsonb_build_object('due_counter',_value) ELSE '{}'::jsonb END);
        IF _p.scheduling='from_completion' THEN
          IF _p.kind='time' THEN _date:=qerp_module_internal.eam_add_interval(greatest(_date,CURRENT_DATE),_c.interval_value,_c.unit);
          ELSE _value:=greatest(_value,_counter)+_c.interval_value;
          END IF;
        ELSIF _p.kind='time' THEN
          _date:=(qerp_module_internal.eam_cycle_next(_p,_c,greatest(_date,
            qerp_module_internal.eam_add_interval(CURRENT_DATE,-_c.interval_value,_c.unit)),NULL,NULL,NULL)->>'due_date')::date;
        ELSE
          _value:=(qerp_module_internal.eam_cycle_next(_p,_c,NULL,greatest(_value,_counter-_c.interval_value),NULL,NULL)->>'due_counter')::numeric;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('truncated',_truncated,'dues',coalesce((SELECT jsonb_agg(x ORDER BY x->>'due_date' NULLS LAST,x->>'plan_code')
    FROM jsonb_array_elements(_out) x),'[]'));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_call_follow_order() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _point uuid; _done date;
BEGIN
  IF NEW.status='technically_closed' AND OLD.status<>'technically_closed' THEN
    SELECT p.point_id INTO _point FROM public.eam_maintenance_plans p WHERE p.tenant_id=NEW.tenant_id AND p.id=NEW.plan_id;
    -- Réalisé = date des derniers travaux confirmés (hors contre-passations), pas le jour où l'ordre est clôturé.
    SELECT max(c.work_date) INTO _done FROM public.eam_confirmations c WHERE c.tenant_id=NEW.tenant_id AND c.work_order_id=NEW.id
      AND c.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=c.tenant_id AND r.reversal_of=c.id);
    _done:=coalesce(_done,NEW.closed_at::date);
    -- Compteur connu ce jour-là ; un relevé postérieur aux travaux n'est jamais repris (vide si aucun relevé antérieur).
    UPDATE public.eam_plan_calls SET status='completed',completed_on=_done,
      completed_counter=(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=NEW.tenant_id AND l.point_id=_point
        AND l.cancelled_at IS NULL AND l.reading_at::date<=_done ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1)
     WHERE tenant_id=NEW.tenant_id AND work_order_id=NEW.id AND status='called';
  ELSIF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
    UPDATE public.eam_plan_calls SET status='skipped',skip_reason=coalesce(NEW.cancel_reason,'Ordre annulé'),completed_on=NEW.cancelled_at::date
     WHERE tenant_id=NEW.tenant_id AND work_order_id=NEW.id AND status='called';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
