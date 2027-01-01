-- V741 : Maintenance, base de l'avis créé depuis un arrêt (audit 86 : M1 à M3, M5 à M9, M11 à M14, M16 ; lot F : F4, F6).

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. « Non classée » n'est pas « B » (M2). Une classe moyenne jamais évaluée venait de la valeur par défaut : elle redevient non classée.
--    Non classée suit les mêmes règles que B ; seul l'affichage change, et la machine reste à classer.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.eam_technical_objects ALTER COLUMN criticality DROP NOT NULL, ALTER COLUMN criticality DROP DEFAULT;
UPDATE public.eam_technical_objects o SET criticality=NULL WHERE o.criticality='medium'
  AND NOT EXISTS (SELECT 1 FROM public.eam_criticality_assessments a WHERE a.tenant_id=o.tenant_id AND a.equipment_id=o.equipment_id);
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_guard_assessed_criticality()'::regprocedure,'NEW.criticality<>_level','NEW.criticality IS DISTINCT FROM _level');
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_save_object(uuid,jsonb)'::regprocedure,
  '_criticality:=qerp_module_internal.eam_choice(_data,''criticality'',ARRAY[''low'',''medium'',''high''],coalesce(_row.criticality,''medium''));',
  '_criticality:=CASE WHEN NOT _data ? ''criticality'' THEN _row.criticality WHEN _data->>''criticality'' IS NOT NULL
    THEN qerp_module_internal.eam_choice(_data,''criticality'',ARRAY[''low'',''medium'',''high''],NULL) END;');
-- Un import sans la colonne ne change pas la classe (M8).
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_import_master_data(uuid,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('_crit:=qerp_module_internal.eam_choice(_row,''criticality'',ARRAY[''low'',''medium'',''high''],''medium'');',
   '_crit:=CASE WHEN nullif(btrim(_row->>''criticality''),'''') IS NOT NULL THEN qerp_module_internal.eam_choice(_row,''criticality'',ARRAY[''low'',''medium'',''high''],NULL) END;'),
  ('criticality=EXCLUDED.criticality','criticality=coalesce(EXCLUDED.criticality,eam_technical_objects.criticality)')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Réglages de la société.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.eam_settings
  ADD COLUMN close_breakdown_mode text NOT NULL DEFAULT 'warn' CHECK (close_breakdown_mode IN ('off','warn','block')),
  ADD COLUMN finance_breakdown_end boolean NOT NULL DEFAULT true,
  ADD COLUMN alert_notices text NOT NULL DEFAULT 'breakdown' CHECK (alert_notices IN ('off','breakdown','all')),
  ADD COLUMN priority_by_class jsonb NOT NULL DEFAULT '{"running":{"high":"high","medium":"medium","low":"low","none":"medium"},"stopped":{"high":"high","medium":"high","low":"medium","none":"high"}}';
-- Table complète et valeurs admises : deux états de la machine, trois classes et « non classée ».
CREATE FUNCTION qerp_module_internal.eam_priority_rules(_rules jsonb, _current jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
DECLARE _state text; _class text; _value text; _out jsonb := _current;
BEGIN
  IF jsonb_typeof(_rules)<>'object' THEN RAISE EXCEPTION 'Priorités par classe attendues' USING ERRCODE='22023'; END IF;
  PERFORM qerp_module_internal.eam_only(_rules,ARRAY['running','stopped']);
  FOREACH _state IN ARRAY ARRAY['running','stopped'] LOOP
    CONTINUE WHEN NOT _rules ? _state;
    IF jsonb_typeof(_rules->_state)<>'object' THEN RAISE EXCEPTION 'Priorités par classe attendues' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_rules->_state,ARRAY['high','medium','low','none']);
    FOR _class,_value IN SELECT * FROM jsonb_each_text(_rules->_state) LOOP
      -- « Urgente » reste une décision humaine.
      IF _value IS NULL OR _value NOT IN ('low','medium','high') THEN RAISE EXCEPTION 'Priorité proposée : basse, moyenne ou haute' USING ERRCODE='22023'; END IF;
      _out := jsonb_set(_out,ARRAY[_state,_class],to_jsonb(_value));
    END LOOP;
  END LOOP;
  RETURN _out;
END $$;
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_settings_of(uuid)'::regprocedure,v.old,v.new) FROM (VALUES
  ('''order_max_depth'',s.order_max_depth,','''order_max_depth'',s.order_max_depth,''close_breakdown_mode'',s.close_breakdown_mode,''finance_breakdown_end'',s.finance_breakdown_end,
                       ''alert_notices'',s.alert_notices,''priority_by_class'',s.priority_by_class,'),
  ('''order_max_depth'',3,','''order_max_depth'',3,''close_breakdown_mode'',''warn'',''finance_breakdown_end'',true,''alert_notices'',''breakdown'',
                    ''priority_by_class'',''{"running":{"high":"high","medium":"medium","low":"low","none":"medium"},"stopped":{"high":"high","medium":"high","low":"medium","none":"high"}}''::jsonb,')) v(old,new);
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_save_settings(uuid,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('''order_max_depth'',''expected_version'']','''order_max_depth'',''close_breakdown_mode'',''finance_breakdown_end'',''alert_notices'',''priority_by_class'',''expected_version'']'),
  ('PERFORM qerp_module_internal.eam_log(_tenant,''settings''','UPDATE public.eam_settings SET
    close_breakdown_mode=qerp_module_internal.eam_choice(_data,''close_breakdown_mode'',ARRAY[''off'',''warn'',''block''],_cur->>''close_breakdown_mode''),
    finance_breakdown_end=qerp_module_internal.eam_bool(_data,''finance_breakdown_end'',(_cur->>''finance_breakdown_end'')::boolean),
    alert_notices=qerp_module_internal.eam_choice(_data,''alert_notices'',ARRAY[''off'',''breakdown'',''all''],_cur->>''alert_notices''),
    priority_by_class=CASE WHEN jsonb_typeof(_data->''priority_by_class'')<>''null'' THEN qerp_module_internal.eam_priority_rules(_data->''priority_by_class'',_cur->''priority_by_class'')
      ELSE _cur->''priority_by_class'' END WHERE tenant_id=_tenant;
  PERFORM qerp_module_internal.eam_log(_tenant,''settings''')) v(old,new);

-- Priorité proposée selon la classe de la machine et son état (F6).
CREATE FUNCTION qerp_module_internal.eam_priority_for(_tenant uuid, _equipment uuid, _stopped boolean) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT qerp_module_internal.eam_settings_of(_tenant)->'priority_by_class'->CASE WHEN _stopped THEN 'stopped' ELSE 'running' END
    ->>coalesce((SELECT o.criticality FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_equipment),'none')
$$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Fiche Maintenance créée au premier avis, non classée (M1) : sans elle la panne n'entrait dans aucun indicateur.
--    Une panne à la fois par machine, même pour deux déclarations simultanées (M13).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_ensure_object(_tenant uuid, _equipment uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
  INSERT INTO public.eam_technical_objects(tenant_id,equipment_id) VALUES (_tenant,_equipment) ON CONFLICT DO NOTHING;
  IF FOUND THEN PERFORM qerp_module_internal.eam_log(_tenant,'object',_equipment,'create',jsonb_build_object('origin','notification')); END IF;
END $$;
CREATE FUNCTION qerp_module_internal.eam_breakdown_lock(_tenant uuid, _equipment uuid) RETURNS void
LANGUAGE sql SET search_path TO 'pg_catalog' AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('eam-breakdown:'||_tenant::text||':'||_equipment::text,0))
$$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. Avis : une panne finie se déclare en une fois (M6), la priorité suit la classe. Le corps est séparé du droit : le module Arrêts
--    l'appelle pour un opérateur qui n'a pas accès à la Maintenance, et pour lui seul. Ces fonctions restent fermées aux utilisateurs.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_notify(uuid,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('''type_id'',''breakdown'',''breakdown_start'']','''type_id'',''breakdown'',''breakdown_start'',''breakdown_end'']'),
  ('_breakdown boolean; _start timestamptz;','_breakdown boolean; _start timestamptz; _end timestamptz;'),
  ('SELECT o.functional_location_id INTO _location','PERFORM qerp_module_internal.eam_ensure_object(_tenant,_eq);
  SELECT o.functional_location_id INTO _location'),
  ('ARRAY[''low'',''medium'',''high'',''urgent''],''medium'')','ARRAY[''low'',''medium'',''high'',''urgent''],
    qerp_module_internal.eam_priority_for(_tenant,_eq,qerp_module_internal.eam_bool(_data,''breakdown'',false)))'),
  ('    IF EXISTS (SELECT 1 FROM public.eam_notifications o','    IF _data->>''breakdown_end'' IS NOT NULL THEN
      _end:=qerp_module_internal.eam_moment(_data,''breakdown_end'');
      IF _end<_start THEN RAISE EXCEPTION ''Fin de panne antérieure à son début'' USING ERRCODE=''QG050''; END IF;
    END IF;
    PERFORM qerp_module_internal.eam_breakdown_lock(_tenant,_eq);
    IF EXISTS (SELECT 1 FROM public.eam_notifications o'),
  ('tstzrange(_start,''infinity'')','tstzrange(_start,coalesce(_end,''infinity''))'),
  ('ELSIF _data->>''breakdown_start'' IS NOT NULL THEN','ELSIF _data->>''breakdown_start'' IS NOT NULL OR _data->>''breakdown_end'' IS NOT NULL THEN'),
  ('Début de panne sans équipement à l''''arrêt','Début ou fin de panne sans équipement à l''''arrêt'),
  ('breakdown,breakdown_start,desired_start,desired_end)','breakdown,breakdown_start,breakdown_end,desired_start,desired_end)'),
  ('_type.id,_breakdown,_start,','_type.id,_breakdown,_start,_end,')) v(old,new);
DO $$
BEGIN
  EXECUTE replace(replace(pg_get_functiondef('qerp_module_internal.eam_notify(uuid,jsonb)'::regprocedure),
    'FUNCTION qerp_module_internal.eam_notify(','FUNCTION qerp_module_internal.eam_notify_core('),'PERFORM qerp_module_internal.eam_require(''maintenance.notify'');','');
END $$;
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_notify(_tenant uuid, _data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.notify');
  RETURN qerp_module_internal.eam_notify_core(_tenant,_data);
END $$;
-- L'alerte de mesure convertie suit la même table de priorité (M14).
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_handle_alert(uuid,jsonb)'::regprocedure,'''priority'',coalesce(_data->>''priority'',''medium'')','''priority'',_data->''priority''');

-- ───────────────────────────────────────────────────────────────────────────────
-- 5. Défaillance : la fin donnée après la clôture de l'ordre clôt l'avis (M3) ; une panne oubliée se termine même après la clôture financière.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_qualify_failure(uuid,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('IF EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.financially_closed_at IS NOT NULL) THEN',
   'IF EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.financially_closed_at IS NOT NULL)
     AND NOT (_n.breakdown AND _n.breakdown_end IS NULL AND _data-ARRAY[''id'',''expected_version'',''breakdown_end'']=''{}'') THEN'),
  ('  -- Deux pannes déclarées du même équipement','  IF _breakdown THEN PERFORM qerp_module_internal.eam_breakdown_lock(_tenant,_n.equipment_id); END IF;
  -- Deux pannes déclarées du même équipement'),
  ('  RETURN jsonb_build_object(''notification''','  IF _n.status=''converted'' AND _breakdown AND _end IS NOT NULL AND (SELECT t.closes_with_order FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.id=_n.type_id)
     AND EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.status=''technically_closed'')
     AND NOT EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.status NOT IN (''technically_closed'',''cancelled'')) THEN
    UPDATE public.eam_notifications SET status=''closed'',closed_at=now(),closed_by=auth.uid() WHERE id=_n.id;
    PERFORM qerp_module_internal.eam_log(_tenant,''notification'',_n.id,''close'',jsonb_build_object(''after_order'',true));
  END IF;
  RETURN jsonb_build_object(''notification''')) v(old,new);
DO $$
DECLARE _right constant text := '  IF public.has_permission(auth.uid(),''maintenance.execute'') IS NOT TRUE AND public.has_permission(auth.uid(),''maintenance.plan'') IS NOT TRUE THEN
    PERFORM qerp_module_internal.eam_require(''maintenance.execute'');
  END IF;
'; _def text := replace(pg_get_functiondef('qerp_module_internal.eam_qualify_failure(uuid,jsonb)'::regprocedure),chr(13),'');
BEGIN
  IF strpos(_def,_right)=0 THEN RAISE EXCEPTION 'eam_qualify_failure : contrôle du droit introuvable'; END IF;
  EXECUTE replace(replace(_def,'FUNCTION qerp_module_internal.eam_qualify_failure(','FUNCTION qerp_module_internal.eam_qualify_failure_core('),_right,'');
END $$;
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_qualify_failure(_tenant uuid, _data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN
  IF public.has_permission(auth.uid(),'maintenance.execute') IS NOT TRUE AND public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    PERFORM qerp_module_internal.eam_require('maintenance.execute');
  END IF;
  RETURN qerp_module_internal.eam_qualify_failure_core(_tenant,_data);
END $$;
-- Un avis « converti » dont tous les ordres sont finis se clôt aussi à la main : il restait bloqué pour toujours.
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_close_notification(uuid,jsonb)'::regprocedure,
  'IF _n.status NOT IN (''new'',''qualified'') THEN','IF _n.status NOT IN (''new'',''qualified'') AND (_n.status<>''converted'' OR EXISTS (SELECT 1 FROM public.eam_work_orders w
     WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.status NOT IN (''technically_closed'',''cancelled''))) THEN');

-- ───────────────────────────────────────────────────────────────────────────────
-- 6. Ordre fini, panne encore ouverte : avertir à la clôture technique, refuser à la clôture financière (F4, réglable).
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_close_findings(uuid,uuid,uuid,uuid)'::regprocedure,'  RETURN _out;
END','  IF _n.breakdown AND _n.breakdown_end IS NULL AND qerp_module_internal.eam_settings_of(_tenant)->>''close_breakdown_mode''<>''off'' THEN
    _out:=_out||jsonb_build_object(''check'',''close_breakdown'',''mode'',qerp_module_internal.eam_settings_of(_tenant)->>''close_breakdown_mode'',
      ''message'',''Panne encore ouverte : donnez l''''heure de remise en marche'');
  END IF;
  RETURN _out;
END');
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_close_order(uuid,jsonb)'::regprocedure,'_findings:=qerp_module_internal.eam_close_findings(_tenant,_w.id,_cause,_damage);',
  '_findings:=qerp_module_internal.eam_close_findings(_tenant,_w.id,_cause,_damage);
  IF _data->>''breakdown_end'' IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(f),''[]'') INTO _findings FROM jsonb_array_elements(_findings) f WHERE f->>''check''<>''close_breakdown'';
  END IF;');
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_financial_close(uuid,jsonb)'::regprocedure,'  _c:=qerp_module_internal.eam_costs_with_totals(',
  '  IF (_s->>''finance_breakdown_end'')::boolean AND EXISTS (SELECT 1 FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_w.notification_id
      AND n.breakdown AND n.breakdown_end IS NULL AND n.status<>''rejected'') THEN
    RAISE EXCEPTION ''Ordre % : la panne est encore ouverte. Donnez la fin de la panne sur l''''avis % avant la clôture financière'',_w.number,
      (SELECT n.number FROM public.eam_notifications n WHERE n.id=_w.notification_id) USING ERRCODE=''QG050'';
  END IF;
  _c:=qerp_module_internal.eam_costs_with_totals(');

-- ───────────────────────────────────────────────────────────────────────────────
-- 7. Dates souhaitées recalculées quand la qualification change la priorité (M9).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_follow_priority(_tenant uuid, _id uuid, _before text) RETURNS void
LANGUAGE sql SET search_path TO 'pg_catalog' AS $$
  -- Des dates saisies à la main ne correspondent plus au calcul : elles restent.
  UPDATE public.eam_notifications n SET desired_start=n.observed_at::date+a.start_days,desired_end=n.observed_at::date+a.end_days
  FROM public.eam_priority_delays b,public.eam_priority_delays a
  WHERE n.tenant_id=_tenant AND n.id=_id AND n.priority<>_before AND b.tenant_id=_tenant AND b.priority=_before AND a.tenant_id=_tenant AND a.priority=n.priority
    AND n.desired_start IS NOT DISTINCT FROM n.observed_at::date+b.start_days AND n.desired_end IS NOT DISTINCT FROM n.observed_at::date+b.end_days
$$;
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_qualify_notification(uuid,jsonb,boolean)'::regprocedure,'PERFORM qerp_module_internal.eam_require_complete(_tenant,_id);',
  'PERFORM qerp_module_internal.eam_follow_priority(_tenant,_id,_n.priority);
    PERFORM qerp_module_internal.eam_require_complete(_tenant,_id);');

-- ───────────────────────────────────────────────────────────────────────────────
-- 8. Équipement : pas de déclassement avec une panne ouverte (M11), pas d'avis déplacé vers un équipement déclassé (M12),
--    pas de changement de machine sur l'avis d'un arrêt (A12, M7).
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_decommission(uuid,jsonb)'::regprocedure,'  IF EXISTS (SELECT 1 FROM public.eam_installations i',
  '  SELECT string_agg(n.number,'', '' ORDER BY n.number) INTO _open FROM public.eam_notifications n
   WHERE n.tenant_id=_tenant AND n.equipment_id=_o.equipment_id AND n.breakdown AND n.breakdown_end IS NULL AND n.status<>''rejected'';
  IF _open IS NOT NULL THEN RAISE EXCEPTION ''Panne encore ouverte sur l''''équipement (avis %) : donnez sa fin avant le déclassement'',_open USING ERRCODE=''QG050''; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_installations i');
CREATE TRIGGER trg_eam_notification_moved_equipment BEFORE UPDATE OF equipment_id ON public.eam_notifications
  FOR EACH ROW WHEN (NEW.equipment_id IS DISTINCT FROM OLD.equipment_id) EXECUTE FUNCTION qerp_module_internal.eam_refuse_decommissioned();
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_update_notification(uuid,jsonb)'::regprocedure,
  '    SELECT o.functional_location_id INTO _location','    IF EXISTS (SELECT 1 FROM public.downtime_stops x WHERE x.tenant_id=_tenant AND x.notification_id=_n.id AND x.status<>''CANCELLED'') THEN
      RAISE EXCEPTION ''Avis % : il vient d''''un arrêt de cette machine, l''''équipement ne se change pas ici. Déliez d''''abord l''''avis dans Arrêts'',_n.number USING ERRCODE=''QG050'';
    END IF;
    PERFORM qerp_module_internal.eam_ensure_object(_tenant,_equipment);
    SELECT o.functional_location_id INTO _location');

-- ───────────────────────────────────────────────────────────────────────────────
-- 9. Un avis rejeté par erreur se rouvre, avec motif (M16).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_reopen_notification(_tenant uuid, _data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _n public.eam_notifications%ROWTYPE; _reason text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason']);
  SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status<>'rejected' THEN RAISE EXCEPTION 'Avis % : seul un avis rejeté se rouvre',_n.number USING ERRCODE='QG050'; END IF;
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  IF _n.breakdown THEN
    PERFORM qerp_module_internal.eam_breakdown_lock(_tenant,_n.equipment_id);
    IF EXISTS (SELECT 1 FROM public.eam_notifications o WHERE o.tenant_id=_tenant AND o.equipment_id=_n.equipment_id AND o.id<>_n.id AND o.breakdown AND o.status<>'rejected'
        AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity')) && tstzrange(_n.breakdown_start,coalesce(_n.breakdown_end,'infinity'))) THEN
      RAISE EXCEPTION 'Une autre panne de cet équipement couvre déjà cette période' USING ERRCODE='QG050';
    END IF;
  END IF;
  UPDATE public.eam_notifications SET status='new',rejection_reason=NULL,qualified_by=NULL,qualified_at=NULL,version=version+1,updated_at=now() WHERE id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'reopen',jsonb_build_object('reason',_reason,'rejection_reason',_n.rejection_reason));
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_n.id));
END $$;
INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES ('reopen_notification','eam_reopen_notification',false);

-- ───────────────────────────────────────────────────────────────────────────────
-- 10. Un avis à traiter se voit dans la cloche de ceux qui planifient (M5).
-- ───────────────────────────────────────────────────────────────────────────────
-- Une alerte peut viser un droit précis, et non tout le module.
ALTER TABLE public.erp_alerts ADD COLUMN permission text;
CREATE POLICY alert_permission_select ON public.erp_alerts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (permission IS NULL OR (SELECT public.has_permission(auth.uid(),permission)));
CREATE FUNCTION qerp_module_internal.eam_notice_alert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _mode text; _equipment record; _kind text;
BEGIN
  IF NEW.status='new' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'new') THEN
    _mode:=qerp_module_internal.eam_settings_of(NEW.tenant_id)->>'alert_notices';
    IF _mode='all' OR _mode='breakdown' AND NEW.breakdown THEN
      SELECT e.code,e.name,o.criticality INTO _equipment FROM public.inventory_equipment e LEFT JOIN public.eam_technical_objects o ON o.tenant_id=e.tenant_id AND o.equipment_id=e.id
        WHERE e.tenant_id=NEW.tenant_id AND e.id=NEW.equipment_id;
      SELECT t.code INTO _kind FROM public.eam_notification_types t WHERE t.tenant_id=NEW.tenant_id AND t.id=NEW.type_id;
      INSERT INTO public.erp_alerts(tenant_id,module,alert_type,severity,title,message,action_required,source_key,link,params,permission)
      VALUES (NEW.tenant_id,'Maintenance',CASE WHEN NEW.breakdown THEN 'maintenance_breakdown_notice' ELSE 'maintenance_notice' END,
        CASE WHEN NEW.breakdown AND _equipment.criticality='high' THEN 'critical' WHEN NEW.breakdown THEN 'warning' ELSE 'info' END,
        CASE WHEN NEW.breakdown THEN 'Panne à traiter : ' ELSE 'Avis à traiter : ' END||NEW.number,_equipment.code||' · '||NEW.title,true,
        'maintenance-notice:'||NEW.id,'/maintenance/transactions?notification='||NEW.id,
        jsonb_build_object('number',NEW.number,'type',_kind,'equipment',_equipment.code,'title',NEW.title,'criticality',_equipment.criticality),'maintenance.plan')
      ON CONFLICT (tenant_id,source_key) WHERE source_key IS NOT NULL DO UPDATE SET is_resolved=false,resolved_at=NULL,resolved_by=NULL,read_at=NULL,created_at=now();
    END IF;
  ELSIF TG_OP='UPDATE' AND NEW.status<>'new' AND OLD.status='new' THEN
    UPDATE public.erp_alerts SET is_resolved=true,resolved_at=now(),resolved_by='system' WHERE tenant_id=NEW.tenant_id AND source_key='maintenance-notice:'||NEW.id AND NOT is_resolved;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_eam_notice_alert AFTER INSERT OR UPDATE OF status ON public.eam_notifications FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_notice_alert();

REVOKE ALL ON FUNCTION qerp_module_internal.eam_priority_rules(jsonb,jsonb), qerp_module_internal.eam_priority_for(uuid,uuid,boolean), qerp_module_internal.eam_ensure_object(uuid,uuid),
  qerp_module_internal.eam_breakdown_lock(uuid,uuid), qerp_module_internal.eam_notify(uuid,jsonb), qerp_module_internal.eam_notify_core(uuid,jsonb), qerp_module_internal.eam_qualify_failure(uuid,jsonb),
  qerp_module_internal.eam_qualify_failure_core(uuid,jsonb), qerp_module_internal.eam_follow_priority(uuid,uuid,text), qerp_module_internal.eam_reopen_notification(uuid,jsonb),
  qerp_module_internal.eam_notice_alert() FROM PUBLIC, anon, authenticated;
