-- V765 : relecture du lot F (audit 86). Panne partagée par plusieurs arrêts, retrait d'avis, alertes qui suivent leur cause, lectures restantes.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Une panne partagée finit avec le dernier de ses arrêts, pas avec le premier qui reprend.
-- ───────────────────────────────────────────────────────────────────────────────
-- Les autres arrêts du même avis : encore en panne, premier début, dernière fin. Sans part « panne », tout l'arrêt compte, comme pour dt_align_notice.
CREATE FUNCTION qerp_module_internal.dt_notice_others(_tenant uuid, _stop uuid, _notice uuid, OUT still_down boolean, OUT from_at timestamptz, OUT until_at timestamptz)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce(bool_or(k.until_at IS NULL),false),min(k.from_at),max(k.until_at)
  FROM public.downtime_stops o LEFT JOIN LATERAL qerp_module_internal.dt_breakdown(_tenant,o.id) b ON true
  CROSS JOIN LATERAL (SELECT coalesce(b.from_at,o.started_at) AS from_at,CASE WHEN b.from_at IS NULL THEN o.ended_at ELSE b.until_at END AS until_at) k
  WHERE o.tenant_id=_tenant AND o.notification_id=_notice AND o.id<>_stop AND o.status<>'CANCELLED'
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.dt_notice_others(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION qerp_module_internal.dt_align_notice(_tenant uuid, _id uuid, _from timestamptz, _until timestamptz, _set_end boolean) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE x public.downtime_stops; n public.eam_notifications; b record; o record; _start timestamptz; _end timestamptz;
BEGIN
  SELECT * INTO x FROM public.downtime_stops WHERE tenant_id=_tenant AND id=_id;
  SELECT * INTO b FROM qerp_module_internal.dt_breakdown(_tenant,_id);
  IF NOT FOUND THEN SELECT x.started_at AS from_at,x.ended_at AS until_at INTO b; END IF;
  -- Le verrou sur l'avis passe d'abord : deux reprises au même moment se voient l'une l'autre.
  SELECT * INTO n FROM public.eam_notifications WHERE tenant_id=_tenant AND id=x.notification_id FOR UPDATE;
  IF NOT FOUND OR NOT n.breakdown OR n.status IN ('rejected','closed') THEN RETURN; END IF;
  SELECT * INTO o FROM qerp_module_internal.dt_notice_others(_tenant,_id,n.id);
  _start := CASE WHEN n.breakdown_start=_from THEN least(b.from_at,o.from_at,now()) ELSE n.breakdown_start END;
  -- L'heure envoyée a pu être ramenée à celle du serveur : elle se reconnaît à quelques minutes près. Une autre heure vient de la Maintenance et reste.
  _end := CASE
    WHEN n.breakdown_end IS NULL AND (NOT _set_end OR o.still_down) THEN NULL
    WHEN n.breakdown_end IS NOT NULL AND (_until IS NULL OR o.still_down OR abs(extract(epoch FROM n.breakdown_end-greatest(_until,o.until_at)))>300) THEN n.breakdown_end
    WHEN b.until_at IS NOT NULL THEN least(greatest(b.until_at,o.until_at),now()) END;
  IF _start IS NOT DISTINCT FROM n.breakdown_start AND _end IS NOT DISTINCT FROM n.breakdown_end THEN RETURN; END IF;
  PERFORM qerp_module_internal.eam_qualify_failure_core(_tenant,jsonb_build_object('id',n.id,'expected_version',n.version,'breakdown_start',_start,'breakdown_end',_end));
END $$;
-- Tant qu'un autre arrêt du même avis est en panne, l'avis n'attend pas de fin.
SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_notice_gap(uuid,uuid)'::regprocedure,
  'WHEN b.until_at IS NOT NULL AND n.breakdown_end IS NULL THEN ''end_missing''',
  'WHEN b.until_at IS NOT NULL AND n.breakdown_end IS NULL AND NOT (SELECT o.still_down FROM qerp_module_internal.dt_notice_others(_tenant,x.id,n.id) o) THEN ''end_missing''');

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Retirer ou délier un avis suit la règle de l'annulation : ses propres arrêts, dans le délai ; sinon, le droit de correction.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('public.downtime_stop(text,jsonb)'::regprocedure,
  '    IF public.has_permission(actor,''downtime.correct'') IS NOT TRUE AND _action IN (''resume'',''cancel'') THEN',
  '    IF public.has_permission(actor,''downtime.correct'') IS NOT TRUE AND (_action=''withdraw_notice'' OR _action=''link_notice'' AND nullif(btrim(_data->>''notice_number''),'''') IS NULL) THEN
      SELECT s.late_entry_hours INTO _late FROM public.downtime_settings s WHERE s.tenant_id=t;
      IF stop.created_by<>actor AND (SELECT k.cancel_own_only FROM qerp_module_internal.dt_notice_settings(t) k) THEN
        RAISE EXCEPTION ''L''''arrêt % a été déclaré par une autre personne : le retrait de son avis demande le droit de correction'',stop.number USING ERRCODE=''42501'';
      END IF;
      IF stop.ended_at<now()-make_interval(hours=>_late) THEN
        RAISE EXCEPTION ''Retrait tardif refusé : au-delà de % heures, il faut le droit de correction (Paramètres des arrêts)'',_late USING ERRCODE=''42501'';
      END IF;
    END IF;
    IF public.has_permission(actor,''downtime.correct'') IS NOT TRUE AND _action IN (''resume'',''cancel'') THEN');

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Envoi de l'avis : un blocage passager se réessaie ; une société en erreur n'arrête pas les autres.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_follow_notice(uuid,uuid,timestamptz,timestamptz,boolean)'::regprocedure,
  '  EXCEPTION WHEN OTHERS THEN',
  '  EXCEPTION WHEN serialization_failure OR deadlock_detected OR lock_not_available THEN NULL;
  WHEN OTHERS THEN');
CREATE OR REPLACE FUNCTION qerp_jobs.downtime_notice_tick() RETURNS TABLE(tenant_id uuid, sent integer, failed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
#variable_conflict use_column
DECLARE w record; x public.downtime_stops; _claims text := current_setting('request.jwt.claims',true); _sent integer; _failed integer; company uuid;
BEGIN
  FOR company IN SELECT m.tenant_id FROM public.tenant_modules m WHERE m.module_name='Downtime' AND m.status='active' AND qerp_module_internal.dt_maintenance_on(m.tenant_id) ORDER BY 1 LOOP
    BEGIN
    _sent := 0; _failed := 0;
    FOR w IN SELECT s.id,s.point_id FROM public.downtime_stops s WHERE s.tenant_id=company AND s.status='OPEN' AND s.notification_id IS NULL AND s.notice_error IS NULL AND NOT s.notice_waived
        AND s.shutdown_id IS NULL AND s.equipment_id IS NOT NULL ORDER BY s.started_at LOOP
      -- Quelqu'un travaille sur ce point : le prochain passage s'en chargera.
      PERFORM 1 FROM public.downtime_points p WHERE p.tenant_id=company AND p.id=w.point_id FOR UPDATE SKIP LOCKED;
      CONTINUE WHEN NOT FOUND;
      SELECT * INTO x FROM public.downtime_stops s WHERE s.tenant_id=company AND s.id=w.id AND s.status='OPEN' AND s.notification_id IS NULL FOR UPDATE;
      CONTINUE WHEN NOT FOUND;
      -- L'avis est au nom de la personne qui a déclaré l'arrêt.
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',x.created_by,'role','authenticated')::text,true);
      PERFORM qerp_module_internal.dt_follow_notice(company,x.id,x.started_at,NULL,false);
      SELECT * INTO x FROM public.downtime_stops s WHERE s.tenant_id=company AND s.id=w.id;
      _sent := _sent+(x.notification_id IS NOT NULL)::integer; _failed := _failed+(x.notice_error IS NOT NULL)::integer;
    END LOOP;
    PERFORM set_config('request.jwt.claims',coalesce(_claims,''),true);
    RETURN QUERY SELECT company,_sent,_failed;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Avis des arrêts, société % : %',company,SQLERRM;
    END;
  END LOOP;
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. Une alerte de stock ouverte suit sa cause. Si elle devient critique, elle redevient non lue.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION qerp_jobs.inventory_alert_tick() RETURNS TABLE(tenant_id uuid, opened integer, closed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
#variable_conflict use_column
DECLARE company uuid; added integer; ended integer;
BEGIN
  UPDATE public.erp_alerts a SET is_resolved=true,resolved_at=now(),resolved_by='system' WHERE a.module='Inventory' AND a.source_key LIKE 'stock-%' AND NOT a.is_resolved
    AND NOT EXISTS (SELECT 1 FROM public.tenant_modules m WHERE m.tenant_id=a.tenant_id AND m.module_name='Inventory' AND m.status='active');
  FOR company IN SELECT m.tenant_id FROM public.tenant_modules m WHERE m.module_name='Inventory' AND m.status='active' ORDER BY 1 LOOP
    WITH due AS MATERIALIZED (SELECT * FROM qerp_module_internal.stock_alerts(company)),
    added_rows AS (
      INSERT INTO public.erp_alerts(tenant_id,module,alert_type,severity,title,message,action_required,source_key,link,params)
      SELECT company,'Inventory',w.alert_type,w.severity,w.title,w.message,true,w.source_key,w.link,w.params FROM due w
      ON CONFLICT (tenant_id,source_key) WHERE source_key IS NOT NULL DO UPDATE SET is_resolved=false,resolved_at=NULL,resolved_by=NULL,read_at=NULL,created_at=now(),
        severity=excluded.severity,title=excluded.title,message=excluded.message,params=excluded.params
        WHERE erp_alerts.is_resolved AND erp_alerts.resolved_by='system' RETURNING 1),
    refreshed AS (
      UPDATE public.erp_alerts a SET severity=w.severity,title=w.title,message=w.message,params=w.params,
        read_at=CASE WHEN w.severity='critical' AND a.severity<>'critical' THEN NULL ELSE a.read_at END
      FROM due w WHERE a.tenant_id=company AND a.source_key=w.source_key AND NOT a.is_resolved AND (a.severity,a.params) IS DISTINCT FROM (w.severity,w.params) RETURNING 1),
    -- Cause disparue : l'alerte se ferme ; fermée par une personne, elle pourra revenir au prochain manque.
    ended_rows AS (
      UPDATE public.erp_alerts a SET is_resolved=true,resolved_at=coalesce(a.resolved_at,now()),resolved_by='system'
      WHERE a.tenant_id=company AND a.module='Inventory' AND a.source_key LIKE 'stock-%' AND (NOT a.is_resolved OR a.resolved_by IS DISTINCT FROM 'system')
        AND NOT EXISTS (SELECT 1 FROM due w WHERE w.source_key=a.source_key) RETURNING 1)
    SELECT (SELECT count(*) FROM added_rows),(SELECT count(*) FROM ended_rows) INTO added,ended;
    RETURN QUERY SELECT company,added,ended;
  END LOOP;
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 5. Une alerte réservée à un droit ne se lit ni ne se ferme sans ce droit.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function(v.f::regprocedure,v.old,v.new) FROM (VALUES
  ('public.mark_all_erp_alerts_read()','public.can_access_alert_module(a.module)','public.can_access_alert_module(a.module) AND (a.permission IS NULL OR public.has_permission(auth.uid(),a.permission))'),
  ('public.resolve_all_erp_alerts(text,text)','public.can_access_alert_module(a.module)','public.can_access_alert_module(a.module) AND (a.permission IS NULL OR public.has_permission(auth.uid(),a.permission))'),
  ('public.resolve_erp_alert(uuid)','OR NOT public.can_access_alert_module(_module) THEN','OR NOT public.can_access_alert_module(_module)
     OR EXISTS (SELECT 1 FROM public.erp_alerts a WHERE a.id = _alert_id AND a.permission IS NOT NULL AND public.has_permission(auth.uid(), a.permission) IS NOT TRUE) THEN')) v(f,old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 6. Emplacements, lots par mouvement, numéros de série et types de stock : même lecture que les quantités (V760, S-23).
-- ───────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['item_bin_stock','stock_movement_bins','stock_movement_batches','stock_serials','stock_movement_serials','item_stock_types','stock_type_postings'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Lecture société" ON public.%I',_t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.can_read_quantities_and_costs()))',_t);
  END LOOP;
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 7. Une machine non classée suit la règle de la classe B : elle garde un score de risque.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_reliability(uuid,jsonb,boolean)'::regprocedure,
  'CASE o.criticality WHEN ''high'' THEN 3','CASE coalesce(o.criticality,''medium'') WHEN ''high'' THEN 3');
