-- V561 : Arrêts, lot A « fiabilité », seconde partie : rôles et gestes.
-- 1. Trois rôles système et le droit de corriger. 2. Constat de marche oublié, retrait motivé, heures corrigées.
-- 3. Avis de maintenance créé comme panne, au choix, et ordre de travail lisible depuis l'arrêt.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Droits et rôles.
-- ───────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('downtime.correct','downtime','correct','Corriger les heures d''un arrêt et retirer un constat de marche');
UPDATE public.erp_permission_catalog c SET label=v.label FROM (VALUES
  ('downtime.read','Consulter les arrêts'),
  ('downtime.observe','Constater la marche d''un point'),
  ('downtime.declare','Déclarer, reprendre et qualifier les arrêts')) v(code,label) WHERE c.code=v.code;
INSERT INTO public.erp_system_roles(code,label,module) VALUES
  ('downtime_operator','Opérateur','downtime'),
  ('downtime_shift_lead','Chef de quart','downtime'),
  ('downtime_manager','Responsable des arrêts','downtime');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
SELECT v.r,p.code FROM (VALUES
    ('admin',ARRAY['downtime.correct']),
    ('downtime_operator',ARRAY['downtime.read','downtime.observe','downtime.declare']),
    ('downtime_shift_lead',ARRAY['downtime.read','downtime.observe','downtime.declare','downtime.correct']),
    ('downtime_manager',ARRAY['downtime.read','downtime.observe','downtime.declare','downtime.correct','downtime.master','downtime.settings'])) AS v(r,codes)
  JOIN public.erp_permission_catalog p ON p.code=ANY(v.codes);
-- Sociétés existantes : seulement les trois nouveaux rôles et le nouveau droit de l'administrateur (même règle que V402).
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_roles(tenant_id,name,description,is_system,code)
SELECT t.id,
       CASE WHEN EXISTS (SELECT 1 FROM public.erp_roles x WHERE x.tenant_id=t.id AND x.name=s.label) THEN s.label||' (système)' ELSE s.label END,
       'Rôle système',true,s.code
  FROM public.tenants t CROSS JOIN public.erp_system_roles s
 WHERE s.code IN ('downtime_operator','downtime_shift_lead','downtime_manager')
   AND NOT EXISTS (SELECT 1 FROM public.erp_roles r WHERE r.tenant_id=t.id AND r.code=s.code);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code=r.code
 WHERE r.code IN ('downtime_operator','downtime_shift_lead','downtime_manager') OR (r.is_system AND r.code='admin' AND p.permission_code='downtime.correct')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ───────────────────────────────────────────────────────────────────────────────
-- 2 et 3. Registre. Fonctions reprises de V433 ; seuls les gestes ci-dessus changent.
-- ───────────────────────────────────────────────────────────────────────────────
-- Motif d'une correction ou d'une annulation, gardé avec la version qu'il explique.
ALTER TABLE public.downtime_stop_history ADD COLUMN reason text CHECK (length(reason)<=500);
UPDATE public.downtime_stop_history SET reason=snapshot->>'cancel_reason' WHERE action='cancel';

CREATE OR REPLACE FUNCTION qerp_module_internal.dt_stop_json(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object('id',x.id,'number',x.number,'status',x.status,'version',x.version,'point_id',x.point_id,'point_code',p.code,'point_name',p.name,
    'line_code',l.code,'timezone',z.timezone,'equipment_code',q.code,'started',qerp_module_internal.dt_local(x.started_at,z.timezone),
    'ended',qerp_module_internal.dt_local(x.ended_at,z.timezone),
    'minutes',floor(extract(epoch FROM coalesce(x.ended_at,greatest(now(),x.started_at))-x.started_at)/60)::integer,
    'observation',x.observation,'cancel_reason',x.cancel_reason,'notice_number',n.number,'notice_status',n.status,'order_id',w.id,'order_number',w.number,
    'segments',(SELECT jsonb_agg(jsonb_build_object('from',qerp_module_internal.dt_local(g.from_at,z.timezone),'until',qerp_module_internal.dt_local(g.until_at,z.timezone),
        'minutes',floor(extract(epoch FROM coalesce(g.until_at,greatest(now(),g.from_at))-g.from_at)/60)::integer,
        'reason_id',g.reason_id,'reason_code',r.code,'reason_name',r.name,'time_element',g.time_element,'note',g.note) ORDER BY g.seq)
      FROM public.downtime_stop_segments g LEFT JOIN public.downtime_reasons r ON r.tenant_id=g.tenant_id AND r.id=g.reason_id
      WHERE g.tenant_id=x.tenant_id AND g.stop_id=x.id))
  FROM public.downtime_stops x JOIN public.downtime_points p ON p.tenant_id=x.tenant_id AND p.id=x.point_id
  JOIN public.downtime_lines l ON l.tenant_id=x.tenant_id AND l.id=x.line_id JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
  LEFT JOIN public.inventory_equipment q ON q.tenant_id=x.tenant_id AND q.id=x.equipment_id
  LEFT JOIN public.eam_notifications n ON n.tenant_id=x.tenant_id AND n.id=x.notification_id
  -- L'ordre se lit chez la Maintenance, par l'avis : rien n'est copié.
  LEFT JOIN LATERAL (SELECT o.id,o.number FROM public.eam_work_orders o WHERE o.tenant_id=n.tenant_id AND o.notification_id=n.id AND o.status<>'cancelled' ORDER BY o.number DESC LIMIT 1) w ON true
  WHERE x.tenant_id=_tenant AND x.id=_id
$fn$;

CREATE OR REPLACE FUNCTION public.downtime_stop(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $stops$
DECLARE
  actor uuid := auth.uid();
  t uuid := public.get_user_tenant_id(auth.uid());
  -- L'écran saisit à la minute et les horloges diffèrent un peu.
  latest constant timestamptz := now()+interval '5 minutes';
  stop public.downtime_stops; point public.downtime_points; notice public.eam_notifications;
  tz text; other text; result jsonb; item jsonb; old_reasons jsonb;
  _id uuid; _key uuid; _reason uuid; _start timestamptz; _end timestamptz; _from timestamptz; _until timestamptz;
  _element text; _text text; _limit integer; _offset integer; _seq integer := 0; _count integer; _late integer; _required boolean; _line uuid; _type uuid; _note text; _check public.downtime_point_checks;
BEGIN
  IF actor IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
     OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Downtime');
  IF _action IS NULL OR _action NOT IN ('snapshot','detail','declare','resume','qualify','cancel','correct','confirm_running','checks','withdraw_check','search_notices','link_notice','create_notice') THEN
    RAISE EXCEPTION 'Action Downtime inconnue' USING ERRCODE='22023';
  END IF;
  IF public.has_permission(actor,'downtime.read') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de lecture Downtime requis' USING ERRCODE='42501'; END IF;

  IF _action='snapshot' THEN
    IF coalesce(_data->>'limit','25') !~ '^[0-9]{1,3}$' OR coalesce(_data->>'offset','0') !~ '^[0-9]{1,6}$' THEN RAISE EXCEPTION 'Pagination invalide' USING ERRCODE='22023'; END IF;
    _limit := least(greatest(coalesce((_data->>'limit')::integer,25),1),100); _offset := coalesce((_data->>'offset')::integer,0);
    BEGIN
      WITH kept AS (
        SELECT x.id,x.started_at FROM public.downtime_stops x JOIN public.downtime_lines l ON l.tenant_id=x.tenant_id AND l.id=x.line_id
          JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
        WHERE x.tenant_id=t AND (nullif(_data->>'status','') IS NULL OR x.status=_data->>'status')
          AND (nullif(_data->>'point_id','') IS NULL OR x.point_id=(_data->>'point_id')::uuid)
          -- Les arrêts qui touchent la période, en jours du site.
          AND (nullif(_data->>'from','') IS NULL OR coalesce(x.ended_at,'infinity')>(_data->>'from')::date::timestamp AT TIME ZONE z.timezone)
          AND (nullif(_data->>'to','') IS NULL OR x.started_at<((_data->>'to')::date+1)::timestamp AT TIME ZONE z.timezone)
          AND ((_data->>'to_qualify')::boolean IS NOT TRUE OR x.status<>'CANCELLED' AND EXISTS (SELECT 1 FROM public.downtime_stop_segments g
            WHERE g.tenant_id=t AND g.stop_id=x.id AND g.reason_id IS NULL)))
      SELECT jsonb_build_object('total',(SELECT count(*) FROM kept),'stops',(SELECT coalesce(jsonb_agg(qerp_module_internal.dt_stop_json(t,k.id) ORDER BY k.started_at DESC,k.id),'[]')
        FROM (SELECT * FROM kept ORDER BY started_at DESC,id LIMIT _limit OFFSET _offset) k)) INTO result;
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'Filtre invalide' USING ERRCODE='22023';
    END;
    RETURN result||jsonb_build_object('tenant_id',t,'limit',_limit,'offset',_offset,
      'open',(SELECT count(*) FROM public.downtime_stops WHERE tenant_id=t AND status='OPEN'),
      'to_qualify',(SELECT count(DISTINCT g.stop_id) FROM public.downtime_stop_segments g JOIN public.downtime_stops x ON x.tenant_id=g.tenant_id AND x.id=g.stop_id
        WHERE g.tenant_id=t AND g.reason_id IS NULL AND x.status<>'CANCELLED'),
      'points',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'code',p.code,'name',p.name,'line_code',l.code,'timezone',z.timezone,'equipment_code',q.code,
          'now',qerp_module_internal.dt_local(now(),z.timezone),
          'state',CASE WHEN o.id IS NOT NULL THEN 'STOPPED' WHEN seen.at>=since.at THEN 'RUNNING' ELSE 'UNKNOWN' END,
          'state_since',qerp_module_internal.dt_local(coalesce(o.started_at,seen.at),z.timezone),'open_stop',o.number) ORDER BY l.code,p.code),'[]')
        FROM public.downtime_points p JOIN public.downtime_lines l ON l.tenant_id=p.tenant_id AND l.id=p.line_id
        JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
        LEFT JOIN public.inventory_equipment q ON q.tenant_id=p.tenant_id AND q.id=p.equipment_id
        LEFT JOIN public.downtime_stops o ON o.tenant_id=t AND o.point_id=p.id AND o.status='OPEN'
        -- Preuves de marche : constat, ou reprise du dernier arrêt.
        CROSS JOIN LATERAL (SELECT greatest((SELECT max(c.confirmed_at) FROM public.downtime_point_checks c WHERE c.tenant_id=t AND c.point_id=p.id AND c.withdrawn_at IS NULL),
          (SELECT max(e.ended_at) FROM public.downtime_stops e WHERE e.tenant_id=t AND e.point_id=p.id AND e.status='CLOSED')) AS at) seen
        CROSS JOIN LATERAL (SELECT coalesce((SELECT max(lower(w.span)) FROM qerp_module_internal.dt_shift_windows(t,p.line_id,now(),now()) w WHERE w.span @> now()),
          date_trunc('day',now() AT TIME ZONE z.timezone) AT TIME ZONE z.timezone) AS at) since
        WHERE p.tenant_id=t AND (p.active OR o.id IS NOT NULL)));
  END IF;

  IF _action='declare' THEN
    IF public.has_permission(actor,'downtime.declare') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de déclaration Downtime requis' USING ERRCODE='42501'; END IF;
    BEGIN _key := nullif(_data->>'request_key','')::uuid; _id := nullif(_data->>'point_id','')::uuid; _reason := nullif(_data->>'reason_id','')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Référence invalide' USING ERRCODE='22023'; END;
    IF _key IS NULL THEN RAISE EXCEPTION 'Clé de requête requise' USING ERRCODE='22023'; END IF;
    -- Le verrou du point met en file les déclarations concurrentes : les contrôles suivants restent vrais.
    SELECT * INTO point FROM public.downtime_points WHERE tenant_id=t AND id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Point d''arrêt inconnu' USING ERRCODE='22023'; END IF;
    SELECT z.timezone INTO tz FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id WHERE l.tenant_id=t AND l.id=point.line_id;
    _start := qerp_module_internal.dt_instant(_data->>'started',tz,'Début'); _end := qerp_module_internal.dt_instant(_data->>'ended',tz,'Reprise');
    -- Même requête renvoyée après une coupure : la première réponse, jamais un second arrêt.
    SELECT * INTO stop FROM public.downtime_stops WHERE tenant_id=t AND request_key=_key;
    IF FOUND THEN
      IF stop.point_id<>point.id OR stop.created_by<>actor OR stop.started_at IS DISTINCT FROM _start THEN
        RAISE EXCEPTION 'Une requête déjà enregistrée ne peut pas changer' USING ERRCODE='22023';
      END IF;
      RETURN jsonb_build_object('tenant_id',t,'stop',qerp_module_internal.dt_stop_json(t,stop.id));
    END IF;
    IF _start IS NULL THEN RAISE EXCEPTION 'Début requis' USING ERRCODE='22023'; END IF;
    -- Un arrêt saisi après coup appartient à la ligne du point ce jour-là.
    _line := qerp_module_internal.dt_point_line(t,point.id,(_start AT TIME ZONE tz)::date);
    IF NOT point.active OR _line IS NULL OR NOT (_start AT TIME ZONE tz)::date BETWEEN point.valid_from AND coalesce(point.valid_to,'infinity') THEN
      RAISE EXCEPTION 'Le point % n''est pas suivi à cette date',point.code USING ERRCODE='22023';
    END IF;
    IF _start>latest OR _end>latest THEN RAISE EXCEPTION 'Le début et la reprise ne peuvent pas être dans le futur' USING ERRCODE='22023'; END IF;
    IF _end<=_start THEN RAISE EXCEPTION 'La reprise doit suivre le début' USING ERRCODE='22023'; END IF;
    SELECT s.late_entry_hours,s.reason_required INTO _late,_required FROM public.downtime_settings s WHERE s.tenant_id=t;
    IF coalesce(_end,_start)<now()-make_interval(hours=>_late) THEN
      RAISE EXCEPTION 'Saisie tardive refusée : le délai est de % heures (Paramètres des arrêts)',_late USING ERRCODE='22023';
    END IF;
    SELECT x.number INTO other FROM public.downtime_stops x WHERE x.tenant_id=t AND x.point_id=point.id AND x.status<>'CANCELLED'
      AND tstzrange(x.started_at,x.ended_at) && tstzrange(_start,_end) ORDER BY x.started_at LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'L''arrêt % couvre déjà une partie de cette période sur ce point',other USING ERRCODE='22023'; END IF;
    SELECT to_char(min(c.confirmed_at) AT TIME ZONE tz,'DD/MM/YYYY HH24:MI') INTO other FROM public.downtime_point_checks c WHERE c.tenant_id=t AND c.point_id=point.id
      AND c.withdrawn_at IS NULL AND date_trunc('minute',c.confirmed_at)>_start AND (_end IS NULL OR c.confirmed_at<_end);
    IF other IS NOT NULL THEN
      RAISE EXCEPTION 'Le point a été constaté en marche le % : corrigez les heures, ou faites retirer ce constat s''il est faux',other USING ERRCODE='22023';
    END IF;
    _element := qerp_module_internal.dt_reason_element(t,_reason,point.id);
    IF _end IS NOT NULL AND _required AND _reason IS NULL THEN RAISE EXCEPTION 'Motif requis pour clore un arrêt (Paramètres des arrêts)' USING ERRCODE='22023'; END IF;
    _text := nullif(btrim(_data->>'observation'),'');
    IF length(_text)>500 THEN RAISE EXCEPTION 'Observation trop longue (500 caractères au plus)' USING ERRCODE='22023'; END IF;
    INSERT INTO public.downtime_stops(tenant_id,number,point_id,line_id,work_center_id,equipment_id,started_at,ended_at,status,observation,request_key,created_by,updated_by)
      VALUES (t,public.next_document_number(t,'downtime_stop',(_start AT TIME ZONE tz)::date),point.id,_line,point.work_center_id,point.equipment_id,
        _start,_end,CASE WHEN _end IS NULL THEN 'OPEN' ELSE 'CLOSED' END,_text,_key,actor,actor) RETURNING * INTO stop;
    INSERT INTO public.downtime_stop_segments(tenant_id,stop_id,seq,from_at,until_at,reason_id,time_element) VALUES (t,stop.id,1,_start,_end,_reason,_element);

  ELSIF _action IN ('confirm_running','checks','withdraw_check') THEN
    IF _action='confirm_running' AND public.has_permission(actor,'downtime.observe') IS NOT TRUE THEN RAISE EXCEPTION 'Droit d''observation Downtime requis' USING ERRCODE='42501'; END IF;
    IF _action='withdraw_check' AND public.has_permission(actor,'downtime.correct') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de correction des arrêts requis' USING ERRCODE='42501'; END IF;
    BEGIN _id := nullif(_data->>'point_id','')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Référence invalide' USING ERRCODE='22023'; END;
    IF _action='checks' THEN SELECT * INTO point FROM public.downtime_points WHERE tenant_id=t AND id=_id;
    ELSE SELECT * INTO point FROM public.downtime_points WHERE tenant_id=t AND id=_id FOR UPDATE; END IF;
    IF NOT FOUND OR (_action='confirm_running' AND NOT point.active) THEN RAISE EXCEPTION 'Point d''arrêt inconnu ou inactif' USING ERRCODE='22023'; END IF;
    SELECT z.timezone INTO tz FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id WHERE l.tenant_id=t AND l.id=point.line_id;

    IF _action='checks' THEN
      RETURN jsonb_build_object('tenant_id',t,'point_id',point.id,'checks',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,
          'observed',qerp_module_internal.dt_local(c.confirmed_at,tz),'recorded',qerp_module_internal.dt_local(c.recorded_at,tz),'actor',f.full_name,'reason',c.reason,
          'withdrawn',qerp_module_internal.dt_local(c.withdrawn_at,tz),'withdrawn_by',g.full_name,'withdraw_reason',c.withdraw_reason) ORDER BY c.confirmed_at DESC,c.id DESC),'[]')
        FROM (SELECT * FROM public.downtime_point_checks WHERE tenant_id=t AND point_id=point.id ORDER BY confirmed_at DESC,id DESC LIMIT 50) c
        LEFT JOIN public.profiles f ON f.id=c.actor_id LEFT JOIN public.profiles g ON g.id=c.withdrawn_by));
    END IF;

    _text := nullif(btrim(_data->>'reason'),'');
    IF length(_text)>500 THEN RAISE EXCEPTION 'Motif trop long (500 caractères au plus)' USING ERRCODE='22023'; END IF;
    IF _action='withdraw_check' THEN
      IF _text IS NULL THEN RAISE EXCEPTION 'Motif du retrait requis' USING ERRCODE='22023'; END IF;
      SELECT * INTO _check FROM public.downtime_point_checks c WHERE c.tenant_id=t AND c.point_id=point.id AND c.id::text=_data->>'check_id';
      IF NOT FOUND THEN RAISE EXCEPTION 'Constat introuvable' USING ERRCODE='22023'; END IF;
      IF _check.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION 'Ce constat est déjà retiré' USING ERRCODE='22023'; END IF;
      UPDATE public.downtime_point_checks SET withdrawn_at=now(),withdrawn_by=actor,withdraw_reason=_text WHERE tenant_id=t AND id=_check.id;
      RETURN jsonb_build_object('tenant_id',t,'point_id',point.id);
    END IF;

    -- Sans heure : le geste vaut maintenant. Avec une heure passée : constat oublié, motivé, dont l'heure de saisie reste écrite.
    _start := qerp_module_internal.dt_instant(_data->>'observed',tz,'Heure observée');
    IF _start IS NOT NULL THEN
      IF _start>latest THEN RAISE EXCEPTION 'L''heure observée ne peut pas être dans le futur' USING ERRCODE='22023'; END IF;
      IF _start<now()-interval '5 minutes' AND _text IS NULL THEN RAISE EXCEPTION 'Motif requis pour un constat saisi après coup' USING ERRCODE='22023'; END IF;
      IF qerp_module_internal.dt_point_line(t,point.id,(_start AT TIME ZONE tz)::date) IS NULL
         OR NOT (_start AT TIME ZONE tz)::date BETWEEN point.valid_from AND coalesce(point.valid_to,'infinity') THEN
        RAISE EXCEPTION 'Le point % n''est pas suivi à cette date',point.code USING ERRCODE='22023';
      END IF;
      SELECT s.late_entry_hours INTO _late FROM public.downtime_settings s WHERE s.tenant_id=t;
      IF _start<now()-make_interval(hours=>_late) THEN
        RAISE EXCEPTION 'Saisie tardive refusée : le délai est de % heures (Paramètres des arrêts)',_late USING ERRCODE='22023';
      END IF;
    END IF;
    _start := coalesce(_start,now());
    SELECT * INTO stop FROM public.downtime_stops x WHERE x.tenant_id=t AND x.point_id=point.id AND x.status<>'CANCELLED' AND tstzrange(x.started_at,x.ended_at) @> _start;
    IF stop.status='OPEN' THEN RAISE EXCEPTION 'L''arrêt % est ouvert sur ce point : confirmez d''abord sa reprise',stop.number USING ERRCODE='22023'; END IF;
    IF FOUND THEN RAISE EXCEPTION 'L''arrêt % couvre cette heure : corrigez l''arrêt ou l''heure observée',stop.number USING ERRCODE='22023'; END IF;
    -- Double clic ou renvoi après coupure : un seul constat par minute.
    IF NOT EXISTS (SELECT 1 FROM public.downtime_point_checks c WHERE c.tenant_id=t AND c.point_id=point.id AND c.withdrawn_at IS NULL
        AND c.confirmed_at>=date_trunc('minute',_start) AND c.confirmed_at<date_trunc('minute',_start)+interval '1 minute') THEN
      INSERT INTO public.downtime_point_checks(tenant_id,point_id,confirmed_at,reason,actor_id) VALUES (t,point.id,_start,_text,actor);
    END IF;
    RETURN jsonb_build_object('tenant_id',t,'point_id',point.id);

  ELSE
    BEGIN _id := nullif(_data->>'stop_id','')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Référence invalide' USING ERRCODE='22023'; END;
    SELECT * INTO stop FROM public.downtime_stops WHERE tenant_id=t AND id=_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Arrêt introuvable' USING ERRCODE='22023'; END IF;
    SELECT z.timezone INTO tz FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id WHERE l.tenant_id=t AND l.id=stop.line_id;

    IF _action='detail' THEN
      -- Découpe par quart, calculée à la lecture : le registre garde un seul arrêt.
      _end := coalesce(stop.ended_at,greatest(now(),stop.started_at));
      RETURN jsonb_build_object('tenant_id',t,'stop',qerp_module_internal.dt_stop_json(t,stop.id),
        'shifts',(SELECT coalesce(jsonb_agg(jsonb_build_object('code',w.code,'name',w.name,'day',w.day,'from',qerp_module_internal.dt_local(lower(w.part),tz),
            'until',qerp_module_internal.dt_local(upper(w.part),tz),'minutes',floor(extract(epoch FROM upper(w.part)-lower(w.part))/60)::integer) ORDER BY lower(w.part)),'[]')
          FROM (SELECT s.code,s.name,s.day,s.span*tstzrange(stop.started_at,_end) AS part
            FROM qerp_module_internal.dt_shift_windows(t,stop.line_id,stop.started_at,_end) s) w WHERE NOT isempty(w.part)),
        'off_shift_minutes',(SELECT coalesce(floor(sum(extract(epoch FROM upper(u)-lower(u)))/60),0)::integer
          FROM unnest(tstzmultirange(tstzrange(stop.started_at,_end))
            -coalesce((SELECT range_agg(s.span) FROM qerp_module_internal.dt_shift_windows(t,stop.line_id,stop.started_at,_end) s),'{}'::tstzmultirange)) u),
        'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'actor',f.full_name,'reason',h.reason,'started',h.snapshot->>'started','ended',h.snapshot->>'ended','at',qerp_module_internal.dt_local(h.occurred_at,tz)) ORDER BY h.version),'[]')
          FROM public.downtime_stop_history h LEFT JOIN public.profiles f ON f.id=h.actor_id WHERE h.tenant_id=t AND h.stop_id=stop.id));
    END IF;

    IF _action='correct' THEN
      IF public.has_permission(actor,'downtime.correct') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de correction des arrêts requis' USING ERRCODE='42501'; END IF;
    ELSIF public.has_permission(actor,'downtime.declare') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de déclaration Downtime requis' USING ERRCODE='42501'; END IF;
    IF _action IN ('search_notices','link_notice','create_notice') THEN
      -- La Maintenance reste propriétaire des avis : module actif et accès de l'appelant, sinon rien n'est montré ni lié.
      PERFORM public.require_company_module('Maintenance');
      IF public.can_access_alert_module('Maintenance') IS NOT TRUE THEN RAISE EXCEPTION 'Accès Maintenance requis' USING ERRCODE='42501'; END IF;
      IF stop.equipment_id IS NULL THEN RAISE EXCEPTION 'Aucun équipement sur ce point : l''arrêt ne peut pas porter d''avis de maintenance' USING ERRCODE='22023'; END IF;
    END IF;
    IF _action='search_notices' THEN
      RETURN jsonb_build_object('tenant_id',t,'notices',(SELECT coalesce(jsonb_agg(jsonb_build_object('number',n.number,'title',n.title,'status',n.status,'breakdown',n.covers) ORDER BY n.covers DESC,n.reported_at DESC),'[]')
        -- L'avis de la panne qui couvre l'arrêt vient en premier.
        FROM (SELECT o.*,o.breakdown AND o.breakdown_start IS NOT NULL AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity'),'[]')
              && tstzrange(stop.started_at,coalesce(stop.ended_at,'infinity'),'[]') AS covers
            FROM public.eam_notifications o WHERE o.tenant_id=t AND o.equipment_id=stop.equipment_id AND o.status<>'rejected' ORDER BY covers DESC,o.reported_at DESC LIMIT 50) n));
    END IF;

    -- Même ordre de verrouillage que la déclaration : le point, puis l'arrêt.
    PERFORM 1 FROM public.downtime_points WHERE tenant_id=t AND id=stop.point_id FOR UPDATE;
    SELECT * INTO stop FROM public.downtime_stops WHERE tenant_id=t AND id=_id FOR UPDATE;
    IF stop.version::text IS DISTINCT FROM _data->>'version' THEN RAISE EXCEPTION 'L''arrêt % a été modifié : rechargez la page',stop.number USING ERRCODE='40001'; END IF;
    IF stop.status='CANCELLED' THEN RAISE EXCEPTION 'L''arrêt % est annulé',stop.number USING ERRCODE='22023'; END IF;
    _required := coalesce((SELECT s.reason_required FROM public.downtime_settings s WHERE s.tenant_id=t),false);

    IF _action='resume' THEN
      IF stop.status<>'OPEN' THEN RAISE EXCEPTION 'L''arrêt % est déjà clos',stop.number USING ERRCODE='22023'; END IF;
      _end := qerp_module_internal.dt_instant(_data->>'ended',tz,'Reprise');
      IF _end IS NULL OR _end<=stop.started_at THEN RAISE EXCEPTION 'La reprise doit suivre le début' USING ERRCODE='22023'; END IF;
      IF _end>latest THEN RAISE EXCEPTION 'La reprise ne peut pas être dans le futur' USING ERRCODE='22023'; END IF;
      SELECT max(g.from_at) INTO _from FROM public.downtime_stop_segments g WHERE g.tenant_id=t AND g.stop_id=stop.id;
      IF _end<=_from THEN RAISE EXCEPTION 'La reprise précède la dernière part de motif : corrigez d''abord les parts' USING ERRCODE='22023'; END IF;
      UPDATE public.downtime_stop_segments SET until_at=_end WHERE tenant_id=t AND stop_id=stop.id AND until_at IS NULL;
      UPDATE public.downtime_stops SET ended_at=_end,status='CLOSED' WHERE tenant_id=t AND id=stop.id;

    ELSIF _action='qualify' THEN
      _count := CASE WHEN jsonb_typeof(_data->'segments')='array' THEN jsonb_array_length(_data->'segments') ELSE 0 END;
      IF _count NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Une à cinquante parts de motif attendues' USING ERRCODE='22023'; END IF;
      -- Un motif déjà porté par l'arrêt garde son effet d'alors, même désactivé depuis.
      SELECT coalesce(jsonb_object_agg(g.reason_id,g.time_element),'{}') INTO old_reasons FROM public.downtime_stop_segments g
        WHERE g.tenant_id=t AND g.stop_id=stop.id AND g.reason_id IS NOT NULL;
      DELETE FROM public.downtime_stop_segments WHERE tenant_id=t AND stop_id=stop.id;
      _from := stop.started_at;
      FOR item IN SELECT v FROM jsonb_array_elements(_data->'segments') WITH ORDINALITY a(v,n) ORDER BY n LOOP
        _seq := _seq+1;
        _until := CASE WHEN _seq=_count THEN stop.ended_at ELSE qerp_module_internal.dt_instant(item->>'until',tz,'Fin de part') END;
        IF _seq<_count AND (_until IS NULL OR _until<=_from OR _until>=coalesce(stop.ended_at,latest)) THEN
          RAISE EXCEPTION 'Part % : sa fin doit tomber après son début et avant la reprise',_seq USING ERRCODE='22023';
        END IF;
        BEGIN _reason := nullif(item->>'reason_id','')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Référence invalide' USING ERRCODE='22023'; END;
        _text := nullif(btrim(item->>'note'),'');
        IF length(_text)>500 THEN RAISE EXCEPTION 'Commentaire trop long (500 caractères au plus)' USING ERRCODE='22023'; END IF;
        INSERT INTO public.downtime_stop_segments(tenant_id,stop_id,seq,from_at,until_at,reason_id,time_element,note)
          VALUES (t,stop.id,_seq,_from,_until,_reason,coalesce(old_reasons->>(_reason::text),qerp_module_internal.dt_reason_element(t,_reason,stop.point_id)),_text);
        _from := _until;
      END LOOP;

    ELSIF _action='correct' THEN
      _note := nullif(btrim(_data->>'reason'),'');
      IF _note IS NULL OR length(_note)>500 THEN RAISE EXCEPTION 'Motif de la correction requis (500 caractères au plus)' USING ERRCODE='22023'; END IF;
      _start := qerp_module_internal.dt_instant(_data->>'started',tz,'Début'); _end := qerp_module_internal.dt_instant(_data->>'ended',tz,'Reprise');
      IF _start IS NULL THEN RAISE EXCEPTION 'Début requis' USING ERRCODE='22023'; END IF;
      IF stop.status='OPEN' AND _end IS NOT NULL THEN RAISE EXCEPTION 'L''arrêt % est encore ouvert : enregistrez sa reprise',stop.number USING ERRCODE='22023'; END IF;
      IF stop.status='CLOSED' AND _end IS NULL THEN RAISE EXCEPTION 'Reprise requise : l''arrêt % est clos',stop.number USING ERRCODE='22023'; END IF;
      IF _start=stop.started_at AND _end IS NOT DISTINCT FROM stop.ended_at THEN RAISE EXCEPTION 'Aucune heure n''a changé' USING ERRCODE='22023'; END IF;
      IF _start>latest OR _end>latest THEN RAISE EXCEPTION 'Le début et la reprise ne peuvent pas être dans le futur' USING ERRCODE='22023'; END IF;
      IF _end<=_start THEN RAISE EXCEPTION 'La reprise doit suivre le début' USING ERRCODE='22023'; END IF;
      SELECT * INTO point FROM public.downtime_points WHERE tenant_id=t AND id=stop.point_id;
      _line := qerp_module_internal.dt_point_line(t,point.id,(_start AT TIME ZONE tz)::date);
      IF _line IS NULL OR NOT (_start AT TIME ZONE tz)::date BETWEEN point.valid_from AND coalesce(point.valid_to,'infinity') THEN
        RAISE EXCEPTION 'Le point % n''est pas suivi à cette date',point.code USING ERRCODE='22023';
      END IF;
      SELECT s.late_entry_hours INTO _late FROM public.downtime_settings s WHERE s.tenant_id=t;
      -- Le délai vaut pour l'ancienne et la nouvelle période : corriger ne permet pas de réécrire un vieux mois.
      IF least(stop.ended_at,coalesce(_end,_start))<now()-make_interval(hours=>_late) THEN
        RAISE EXCEPTION 'Correction tardive refusée : le délai est de % heures (Paramètres des arrêts)',_late USING ERRCODE='22023';
      END IF;
      SELECT o.number INTO other FROM public.downtime_stops o WHERE o.tenant_id=t AND o.point_id=stop.point_id AND o.id<>stop.id AND o.status<>'CANCELLED'
        AND tstzrange(o.started_at,o.ended_at) && tstzrange(_start,_end) ORDER BY o.started_at LIMIT 1;
      IF FOUND THEN RAISE EXCEPTION 'L''arrêt % couvre déjà une partie de cette période sur ce point',other USING ERRCODE='22023'; END IF;
      SELECT to_char(min(c.confirmed_at) AT TIME ZONE tz,'DD/MM/YYYY HH24:MI') INTO other FROM public.downtime_point_checks c WHERE c.tenant_id=t AND c.point_id=stop.point_id
        AND c.withdrawn_at IS NULL AND date_trunc('minute',c.confirmed_at)>_start AND (_end IS NULL OR c.confirmed_at<_end);
      IF other IS NOT NULL THEN
        RAISE EXCEPTION 'Le point a été constaté en marche le % : corrigez les heures, ou faites retirer ce constat s''il est faux',other USING ERRCODE='22023';
      END IF;
      -- La première et la dernière part suivent les nouvelles heures ; aucune part ne disparaît sans qu'on le dise.
      SELECT max(g.seq) INTO _count FROM public.downtime_stop_segments g WHERE g.tenant_id=t AND g.stop_id=stop.id;
      IF EXISTS (SELECT 1 FROM public.downtime_stop_segments g WHERE g.tenant_id=t AND g.stop_id=stop.id
          AND (g.seq<_count AND g.until_at<=_start OR g.seq>1 AND g.from_at>=_end)) THEN
        RAISE EXCEPTION 'Une part de motif tomberait hors de l''arrêt : corrigez d''abord les parts' USING ERRCODE='22023';
      END IF;
      UPDATE public.downtime_stop_segments SET from_at=CASE WHEN seq=1 THEN _start ELSE from_at END,until_at=CASE WHEN seq=_count THEN _end ELSE until_at END
        WHERE tenant_id=t AND stop_id=stop.id AND seq IN (1,_count);
      UPDATE public.downtime_stops SET started_at=_start,ended_at=_end,line_id=_line WHERE tenant_id=t AND id=stop.id;

    ELSIF _action='cancel' THEN
      _text := nullif(btrim(_data->>'reason'),'');
      IF _text IS NULL OR length(_text)>500 THEN RAISE EXCEPTION 'Motif d''annulation requis (500 caractères au plus)' USING ERRCODE='22023'; END IF;
      UPDATE public.downtime_stops SET status='CANCELLED',cancel_reason=_text WHERE tenant_id=t AND id=stop.id;
      _note := _text;

    ELSIF _action='link_notice' THEN
      IF nullif(btrim(_data->>'notice_number'),'') IS NOT NULL THEN
        SELECT * INTO notice FROM public.eam_notifications WHERE tenant_id=t AND number=btrim(_data->>'notice_number');
        IF NOT FOUND OR notice.equipment_id<>stop.equipment_id OR notice.status='rejected' THEN
          RAISE EXCEPTION 'Avis inconnu, rejeté ou d''un autre équipement' USING ERRCODE='22023';
        END IF;
      END IF;
      UPDATE public.downtime_stops SET notification_id=notice.id WHERE tenant_id=t AND id=stop.id;

    ELSIF _action='create_notice' THEN
      IF stop.notification_id IS NOT NULL THEN RAISE EXCEPTION 'L''arrêt % porte déjà un avis',stop.number USING ERRCODE='22023'; END IF;
      IF _data->>'breakdown'='true' THEN
        -- L'utilisateur l'a coché : l'avis naît comme panne, au début de l'arrêt. La reprise n'est jamais écrite d'ici.
        PERFORM qerp_module_internal.eam_ensure_notification_types(t);
        SELECT y.id INTO _type FROM public.eam_notification_types y WHERE y.tenant_id=t AND y.active AND y.category='malfunction'
          ORDER BY y.breakdown_default DESC,y.is_default DESC,y.sort_order,y.code LIMIT 1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Aucun type d''avis « panne » n''est actif : activez-en un dans Paramètres Maintenance' USING ERRCODE='22023'; END IF;
        -- Même règle que la Maintenance, dite plus clairement : quel avis bloque, et que faire.
        SELECT * INTO notice FROM public.eam_notifications n WHERE n.tenant_id=t AND n.equipment_id=stop.equipment_id AND n.breakdown AND n.status<>'rejected'
          AND tstzrange(n.breakdown_start,coalesce(n.breakdown_end,'infinity')) && tstzrange(stop.started_at,'infinity') ORDER BY n.breakdown_start LIMIT 1;
        IF FOUND AND notice.breakdown_start<=coalesce(stop.ended_at,'infinity') THEN
          RAISE EXCEPTION 'L''avis % déclare déjà une panne pendant cet arrêt : liez cet avis',notice.number USING ERRCODE='22023';
        ELSIF FOUND THEN
          RAISE EXCEPTION 'L''avis % déclare une panne plus récente sur cet équipement : créez l''avis sans la case panne',notice.number USING ERRCODE='22023';
        END IF;
      END IF;
      -- Point d'entrée de la Maintenance : ses droits, son numéro et son journal.
      SELECT code||' · '||name INTO other FROM public.downtime_points WHERE tenant_id=t AND id=stop.point_id;
      result := public.maintenance('notify',jsonb_strip_nulls(jsonb_build_object('expected_tenant_id',t,'request_id',gen_random_uuid(),'equipment_id',stop.equipment_id,
        'title',left('Arrêt '||stop.number||' : '||other,200),'description',stop.observation,'priority',coalesce(nullif(_data->>'priority',''),'medium'),'observed_at',stop.started_at,
        'type_id',_type,'breakdown',CASE WHEN _type IS NOT NULL THEN true END,'breakdown_start',CASE WHEN _type IS NOT NULL THEN stop.started_at END)));
      UPDATE public.downtime_stops SET notification_id=(result->'notification'->>'id')::uuid WHERE tenant_id=t AND id=stop.id;
    END IF;

    IF _required AND _action IN ('resume','qualify') AND EXISTS (SELECT 1 FROM public.downtime_stops x JOIN public.downtime_stop_segments g ON g.tenant_id=x.tenant_id AND g.stop_id=x.id
        WHERE x.tenant_id=t AND x.id=stop.id AND x.status='CLOSED' AND g.reason_id IS NULL) THEN
      RAISE EXCEPTION 'Motif requis pour clore un arrêt (Paramètres des arrêts)' USING ERRCODE='22023';
    END IF;
    UPDATE public.downtime_stops SET version=version+1,updated_by=actor,updated_at=now() WHERE tenant_id=t AND id=stop.id RETURNING * INTO stop;
  END IF;

  result := qerp_module_internal.dt_stop_json(t,stop.id);
  INSERT INTO public.downtime_stop_history(tenant_id,stop_id,version,action,actor_id,reason,snapshot) VALUES (t,stop.id,stop.version,_action,actor,_note,result);
  RETURN jsonb_build_object('tenant_id',t,'stop',result);
END $stops$;
