-- V433 : Arrêts, registre réel (lot MII-2 ; modèle SAP MII / OEE, décisions M5, M6, M10 et M13).
-- Un arrêt = un point, un début, une reprise et des parts de motif contiguës qui couvrent toute sa durée.
-- Le type (planifié, non planifié, flux) vient du motif de chaque part ; sans motif, le temps est non planifié.
-- Aucun indicateur ici, et aucune écriture dans les tables de la Maintenance.
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order)
VALUES ('downtime_stop','Downtime','Arrêt de production','ARR-','ARR-YYYY-#####','yearly',90);

CREATE TABLE public.downtime_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  number text NOT NULL,
  point_id uuid NOT NULL,
  -- Photographie : un point déplacé ou réaffecté ne réécrit pas les arrêts passés.
  line_id uuid NOT NULL,
  work_center_id uuid NOT NULL,
  equipment_id uuid,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED','CANCELLED')),
  observation text CHECK (length(observation)<=500),
  cancel_reason text CHECK (length(cancel_reason)<=500),
  notification_id uuid,
  request_key uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id), UNIQUE (tenant_id,number), UNIQUE (tenant_id,request_key),
  CHECK (ended_at>started_at), CHECK (status<>'OPEN' OR ended_at IS NULL), CHECK (status<>'CLOSED' OR ended_at IS NOT NULL),
  CHECK ((status='CANCELLED')=(cancel_reason IS NOT NULL)),
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.downtime_points(tenant_id,id),
  FOREIGN KEY (tenant_id,line_id) REFERENCES public.downtime_lines(tenant_id,id),
  FOREIGN KEY (tenant_id,work_center_id) REFERENCES public.eam_work_centers(tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id),
  FOREIGN KEY (tenant_id,notification_id) REFERENCES public.eam_notifications(tenant_id,id)
);
CREATE UNIQUE INDEX downtime_stops_open ON public.downtime_stops(tenant_id,point_id) WHERE status='OPEN';
CREATE INDEX downtime_stops_point ON public.downtime_stops(tenant_id,point_id,started_at DESC);
CREATE INDEX downtime_stops_started ON public.downtime_stops(tenant_id,started_at DESC);

CREATE TABLE public.downtime_stop_segments (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  stop_id uuid NOT NULL,
  seq smallint NOT NULL CHECK (seq BETWEEN 1 AND 50),
  from_at timestamptz NOT NULL,
  until_at timestamptz, -- NULL : dernière part d'un arrêt ouvert
  reason_id uuid,
  -- Photographie : changer l'effet d'un motif ne reclasse pas les arrêts passés.
  time_element text NOT NULL DEFAULT 'unscheduled' CHECK (time_element IN ('scheduled','unscheduled','flow')),
  note text CHECK (length(note)<=500),
  PRIMARY KEY (tenant_id,stop_id,seq),
  CHECK (until_at>from_at),
  FOREIGN KEY (tenant_id,stop_id) REFERENCES public.downtime_stops(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,reason_id) REFERENCES public.downtime_reasons(tenant_id,id)
);

CREATE TABLE public.downtime_stop_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  stop_id uuid NOT NULL, version integer NOT NULL, action text NOT NULL,
  actor_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(), snapshot jsonb NOT NULL,
  UNIQUE (tenant_id,stop_id,version),
  FOREIGN KEY (tenant_id,stop_id) REFERENCES public.downtime_stops(tenant_id,id) ON DELETE CASCADE
);

-- Marche constatée. Sans constat depuis le début du quart, l'état d'un point reste inconnu, jamais « en marche ».
CREATE TABLE public.downtime_point_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  point_id uuid NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid NOT NULL,
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.downtime_points(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX downtime_point_checks_last ON public.downtime_point_checks(tenant_id,point_id,confirmed_at DESC);

DO $close$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['downtime_stops','downtime_stop_segments','downtime_stop_history','downtime_point_checks'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Downtime''))) WITH CHECK ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))', t);
  END LOOP;
END $close$;

-- Heure du site, à la minute, telle que l'écran la montre et la renvoie.
CREATE FUNCTION qerp_module_internal.dt_local(_at timestamptz,_tz text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$ SELECT to_char(_at AT TIME ZONE _tz,'YYYY-MM-DD"T"HH24:MI') $fn$;

CREATE FUNCTION qerp_module_internal.dt_instant(_local text,_tz text,_label text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
BEGIN
  IF nullif(_local,'') IS NULL THEN RETURN NULL; END IF;
  IF _local !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' THEN RAISE EXCEPTION '% : date et heure invalides',_label USING ERRCODE='22023'; END IF;
  RETURN _local::timestamp AT TIME ZONE _tz;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION '% : date et heure invalides',_label USING ERRCODE='22023';
END $fn$;

-- Quarts réels qui touchent une période : ceux de la ligne remplacent ceux du site ; une exception du calendrier l'emporte.
CREATE FUNCTION qerp_module_internal.dt_shift_windows(_tenant uuid,_line uuid,_from timestamptz,_to timestamptz)
RETURNS TABLE(shift_id uuid,code text,name text,day date,span tstzrange)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT s.id,s.code,s.name,d.day,w.span
  FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
  CROSS JOIN LATERAL (SELECT g::date AS day FROM generate_series((_from AT TIME ZONE z.timezone)::date-1,(_to AT TIME ZONE z.timezone)::date,interval '1 day') g) d
  JOIN public.downtime_shifts s ON s.tenant_id=l.tenant_id AND s.site_id=l.site_id AND s.active AND d.day BETWEEN s.valid_from AND coalesce(s.valid_to,'infinity')
    AND s.line_id IS NOT DISTINCT FROM (SELECT l.id WHERE EXISTS (SELECT 1 FROM public.downtime_shifts o
      WHERE o.tenant_id=l.tenant_id AND o.line_id=l.id AND o.active AND d.day BETWEEN o.valid_from AND coalesce(o.valid_to,'infinity')))
  LEFT JOIN public.eam_calendars c ON c.tenant_id=s.tenant_id AND c.id=s.calendar_id
  LEFT JOIN public.eam_calendar_days e ON e.tenant_id=s.tenant_id AND e.calendar_id=s.calendar_id AND e.day=d.day
  CROSS JOIN LATERAL (SELECT tstzrange((d.day+s.start_time) AT TIME ZONE z.timezone,
    (d.day+s.end_time+CASE WHEN s.end_time<=s.start_time THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE z.timezone) AS span) w
  WHERE l.tenant_id=_tenant AND l.id=_line AND w.span && tstzrange(_from,_to,'[]')
    AND (s.calendar_id IS NULL OR CASE WHEN e.day IS NULL THEN extract(isodow FROM d.day)::smallint=ANY(c.working_days) ELSE e.hours>0 END)
$fn$;

CREATE FUNCTION qerp_module_internal.dt_stop_json(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object('id',x.id,'number',x.number,'status',x.status,'version',x.version,'point_id',x.point_id,'point_code',p.code,'point_name',p.name,
    'line_code',l.code,'timezone',z.timezone,'equipment_code',q.code,'started',qerp_module_internal.dt_local(x.started_at,z.timezone),
    'ended',qerp_module_internal.dt_local(x.ended_at,z.timezone),
    'minutes',floor(extract(epoch FROM coalesce(x.ended_at,greatest(now(),x.started_at))-x.started_at)/60)::integer,
    'observation',x.observation,'cancel_reason',x.cancel_reason,'notice_number',n.number,'notice_status',n.status,
    'segments',(SELECT jsonb_agg(jsonb_build_object('from',qerp_module_internal.dt_local(g.from_at,z.timezone),'until',qerp_module_internal.dt_local(g.until_at,z.timezone),
        'minutes',floor(extract(epoch FROM coalesce(g.until_at,greatest(now(),g.from_at))-g.from_at)/60)::integer,
        'reason_id',g.reason_id,'reason_code',r.code,'reason_name',r.name,'time_element',g.time_element,'note',g.note) ORDER BY g.seq)
      FROM public.downtime_stop_segments g LEFT JOIN public.downtime_reasons r ON r.tenant_id=g.tenant_id AND r.id=g.reason_id
      WHERE g.tenant_id=x.tenant_id AND g.stop_id=x.id))
  FROM public.downtime_stops x JOIN public.downtime_points p ON p.tenant_id=x.tenant_id AND p.id=x.point_id
  JOIN public.downtime_lines l ON l.tenant_id=x.tenant_id AND l.id=x.line_id JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
  LEFT JOIN public.inventory_equipment q ON q.tenant_id=x.tenant_id AND q.id=x.equipment_id
  LEFT JOIN public.eam_notifications n ON n.tenant_id=x.tenant_id AND n.id=x.notification_id
  WHERE x.tenant_id=_tenant AND x.id=_id
$fn$;

-- Un motif s'emploie s'il est actif, de dernier niveau et permis sur le point. Rend son effet sur le temps.
CREATE FUNCTION qerp_module_internal.dt_reason_element(_tenant uuid,_reason uuid,_point uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
DECLARE _r public.downtime_reasons;
BEGIN
  IF _reason IS NULL THEN RETURN 'unscheduled'; END IF;
  SELECT * INTO _r FROM public.downtime_reasons WHERE tenant_id=_tenant AND id=_reason;
  IF _r.id IS NULL OR NOT _r.active OR _r.level<>3 THEN RAISE EXCEPTION 'Motif inconnu, inactif ou trop général : choisissez un motif de dernier niveau' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.downtime_reason_points WHERE tenant_id=_tenant AND reason_id=_reason)
     AND NOT EXISTS (SELECT 1 FROM public.downtime_reason_points WHERE tenant_id=_tenant AND reason_id=_reason AND point_id=_point) THEN
    RAISE EXCEPTION 'Le motif % ne s''applique pas à ce point',_r.code USING ERRCODE='22023';
  END IF;
  RETURN _r.time_element;
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.dt_local(timestamptz,text),qerp_module_internal.dt_instant(text,text,text),
  qerp_module_internal.dt_shift_windows(uuid,uuid,timestamptz,timestamptz),qerp_module_internal.dt_stop_json(uuid,uuid),
  qerp_module_internal.dt_reason_element(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.downtime_stop(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $stops$
DECLARE
  actor uuid := auth.uid();
  t uuid := public.get_user_tenant_id(auth.uid());
  -- L'écran saisit à la minute et les horloges diffèrent un peu.
  latest constant timestamptz := now()+interval '5 minutes';
  stop public.downtime_stops; point public.downtime_points; notice public.eam_notifications;
  tz text; other text; result jsonb; item jsonb; old_reasons jsonb;
  _id uuid; _key uuid; _reason uuid; _start timestamptz; _end timestamptz; _from timestamptz; _until timestamptz;
  _element text; _text text; _limit integer; _offset integer; _seq integer := 0; _count integer; _late integer; _required boolean;
BEGIN
  IF actor IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
     OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Downtime');
  IF _action IS NULL OR _action NOT IN ('snapshot','detail','declare','resume','qualify','cancel','confirm_running','search_notices','link_notice','create_notice') THEN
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
        CROSS JOIN LATERAL (SELECT greatest((SELECT max(c.confirmed_at) FROM public.downtime_point_checks c WHERE c.tenant_id=t AND c.point_id=p.id),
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
    IF NOT point.active OR NOT (_start AT TIME ZONE tz)::date BETWEEN point.valid_from AND coalesce(point.valid_to,'infinity') THEN
      RAISE EXCEPTION 'Le point % n''est pas suivi à cette date',point.code USING ERRCODE='22023';
    END IF;
    IF _start>latest OR _end>latest THEN RAISE EXCEPTION 'Le début et la reprise ne peuvent pas être dans le futur' USING ERRCODE='22023'; END IF;
    IF _end<=_start THEN RAISE EXCEPTION 'La reprise doit suivre le début' USING ERRCODE='22023'; END IF;
    SELECT s.late_entry_hours,s.reason_required INTO _late,_required FROM public.downtime_settings s WHERE s.tenant_id=t;
    IF coalesce(_end,_start)<now()-make_interval(hours=>_late) THEN
      RAISE EXCEPTION 'Saisie tardive refusée : le délai est de % heures (Paramètres Downtime)',_late USING ERRCODE='22023';
    END IF;
    SELECT x.number INTO other FROM public.downtime_stops x WHERE x.tenant_id=t AND x.point_id=point.id AND x.status<>'CANCELLED'
      AND tstzrange(x.started_at,x.ended_at) && tstzrange(_start,_end) ORDER BY x.started_at LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'L''arrêt % couvre déjà une partie de cette période sur ce point',other USING ERRCODE='22023'; END IF;
    IF EXISTS (SELECT 1 FROM public.downtime_point_checks c WHERE c.tenant_id=t AND c.point_id=point.id
        AND date_trunc('minute',c.confirmed_at)>_start AND (_end IS NULL OR c.confirmed_at<_end)) THEN
      RAISE EXCEPTION 'Le point a été constaté en marche pendant cette période : corrigez les heures' USING ERRCODE='22023';
    END IF;
    _element := qerp_module_internal.dt_reason_element(t,_reason,point.id);
    IF _end IS NOT NULL AND _required AND _reason IS NULL THEN RAISE EXCEPTION 'Motif requis pour clore un arrêt (Paramètres Downtime)' USING ERRCODE='22023'; END IF;
    _text := nullif(btrim(_data->>'observation'),'');
    IF length(_text)>500 THEN RAISE EXCEPTION 'Observation trop longue (500 caractères au plus)' USING ERRCODE='22023'; END IF;
    INSERT INTO public.downtime_stops(tenant_id,number,point_id,line_id,work_center_id,equipment_id,started_at,ended_at,status,observation,request_key,created_by,updated_by)
      VALUES (t,public.next_document_number(t,'downtime_stop',(_start AT TIME ZONE tz)::date),point.id,point.line_id,point.work_center_id,point.equipment_id,
        _start,_end,CASE WHEN _end IS NULL THEN 'OPEN' ELSE 'CLOSED' END,_text,_key,actor,actor) RETURNING * INTO stop;
    INSERT INTO public.downtime_stop_segments(tenant_id,stop_id,seq,from_at,until_at,reason_id,time_element) VALUES (t,stop.id,1,_start,_end,_reason,_element);

  ELSIF _action='confirm_running' THEN
    IF public.has_permission(actor,'downtime.observe') IS NOT TRUE THEN RAISE EXCEPTION 'Droit d''observation Downtime requis' USING ERRCODE='42501'; END IF;
    BEGIN _id := nullif(_data->>'point_id','')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Référence invalide' USING ERRCODE='22023'; END;
    SELECT * INTO point FROM public.downtime_points WHERE tenant_id=t AND id=_id FOR UPDATE;
    IF NOT FOUND OR NOT point.active THEN RAISE EXCEPTION 'Point d''arrêt inconnu ou inactif' USING ERRCODE='22023'; END IF;
    SELECT x.number INTO other FROM public.downtime_stops x WHERE x.tenant_id=t AND x.point_id=point.id AND x.status='OPEN';
    IF FOUND THEN RAISE EXCEPTION 'L''arrêt % est ouvert sur ce point : confirmez d''abord sa reprise',other USING ERRCODE='22023'; END IF;
    INSERT INTO public.downtime_point_checks(tenant_id,point_id,actor_id) VALUES (t,point.id,actor);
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
        'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'actor',f.full_name,'at',qerp_module_internal.dt_local(h.occurred_at,tz)) ORDER BY h.version),'[]')
          FROM public.downtime_stop_history h LEFT JOIN public.profiles f ON f.id=h.actor_id WHERE h.tenant_id=t AND h.stop_id=stop.id));
    END IF;

    IF public.has_permission(actor,'downtime.declare') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de déclaration Downtime requis' USING ERRCODE='42501'; END IF;
    IF _action IN ('search_notices','link_notice','create_notice') THEN
      -- La Maintenance reste propriétaire des avis : module actif et accès de l'appelant, sinon rien n'est montré ni lié.
      PERFORM public.require_company_module('Maintenance');
      IF public.can_access_alert_module('Maintenance') IS NOT TRUE THEN RAISE EXCEPTION 'Accès Maintenance requis' USING ERRCODE='42501'; END IF;
      IF stop.equipment_id IS NULL THEN RAISE EXCEPTION 'Aucun équipement sur ce point : l''arrêt ne peut pas porter d''avis de maintenance' USING ERRCODE='22023'; END IF;
    END IF;
    IF _action='search_notices' THEN
      RETURN jsonb_build_object('tenant_id',t,'notices',(SELECT coalesce(jsonb_agg(jsonb_build_object('number',n.number,'title',n.title,'status',n.status) ORDER BY n.reported_at DESC),'[]')
        FROM (SELECT * FROM public.eam_notifications WHERE tenant_id=t AND equipment_id=stop.equipment_id AND status<>'rejected' ORDER BY reported_at DESC LIMIT 50) n));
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

    ELSIF _action='cancel' THEN
      _text := nullif(btrim(_data->>'reason'),'');
      IF _text IS NULL OR length(_text)>500 THEN RAISE EXCEPTION 'Motif d''annulation requis (500 caractères au plus)' USING ERRCODE='22023'; END IF;
      UPDATE public.downtime_stops SET status='CANCELLED',cancel_reason=_text WHERE tenant_id=t AND id=stop.id;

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
      -- Point d'entrée de la Maintenance : ses droits, son numéro et son journal.
      SELECT code||' · '||name INTO other FROM public.downtime_points WHERE tenant_id=t AND id=stop.point_id;
      result := public.maintenance('notify',jsonb_strip_nulls(jsonb_build_object('expected_tenant_id',t,'request_id',gen_random_uuid(),'equipment_id',stop.equipment_id,
        'title',left('Arrêt '||stop.number||' : '||other,200),'description',stop.observation,'priority',coalesce(nullif(_data->>'priority',''),'medium'),'observed_at',stop.started_at)));
      UPDATE public.downtime_stops SET notification_id=(result->'notification'->>'id')::uuid WHERE tenant_id=t AND id=stop.id;
    END IF;

    IF _required AND _action IN ('resume','qualify') AND EXISTS (SELECT 1 FROM public.downtime_stops x JOIN public.downtime_stop_segments g ON g.tenant_id=x.tenant_id AND g.stop_id=x.id
        WHERE x.tenant_id=t AND x.id=stop.id AND x.status='CLOSED' AND g.reason_id IS NULL) THEN
      RAISE EXCEPTION 'Motif requis pour clore un arrêt (Paramètres Downtime)' USING ERRCODE='22023';
    END IF;
    UPDATE public.downtime_stops SET version=version+1,updated_by=actor,updated_at=now() WHERE tenant_id=t AND id=stop.id RETURNING * INTO stop;
  END IF;

  result := qerp_module_internal.dt_stop_json(t,stop.id);
  INSERT INTO public.downtime_stop_history(tenant_id,stop_id,version,action,actor_id,snapshot) VALUES (t,stop.id,stop.version,_action,actor,result);
  RETURN jsonb_build_object('tenant_id',t,'stop',result);
END $stops$;
REVOKE ALL ON FUNCTION public.downtime_stop(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.downtime_stop(text,jsonb) TO authenticated;

CREATE FUNCTION qerp_module_internal.dt_attachment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.doc_type='downtime_stop' AND auth.uid() IS NOT NULL
     AND (public.company_module_active('Downtime') AND public.has_permission(auth.uid(),'downtime.declare')) IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit de déclaration Downtime requis pour les pièces jointes d''un arrêt' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.dt_attachment_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_dt_attachment_guard BEFORE INSERT OR UPDATE ON public.document_attachments
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.dt_attachment_guard();
CREATE POLICY "Pièces jointes des arrêts : module et droit" ON public.document_attachments AS RESTRICTIVE FOR SELECT TO authenticated
  USING (doc_type<>'downtime_stop' OR ((SELECT public.company_module_active('Downtime')) AND (SELECT public.has_permission(auth.uid(),'downtime.read'))));

-- Règle commune (V55) : contrôle de société sur les nouvelles clés étrangères.
SELECT public.install_tenant_isolation_triggers();

-- Pièces jointes d'un arrêt (V138). Dernière définition : V266 ; seul le type downtime_stop est ajouté.
CREATE OR REPLACE FUNCTION public.attachment_doc_info(_doc_type text, _doc_id uuid, OUT tenant_id uuid, OUT locked boolean)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  CASE _doc_type
    WHEN 'purchase_requisition' THEN SELECT d.tenant_id, d.status NOT IN ('draft', 'rejected') INTO tenant_id, locked FROM public.purchase_requisitions d WHERE d.id = _doc_id;
    WHEN 'purchase_order' THEN SELECT d.tenant_id, d.status NOT IN ('draft', 'rejected') INTO tenant_id, locked FROM public.purchase_orders d WHERE d.id = _doc_id;
    WHEN 'goods_receipt' THEN SELECT d.tenant_id, d.status = 'completed' INTO tenant_id, locked FROM public.goods_receipts d WHERE d.id = _doc_id;
    WHEN 'ap_invoice' THEN SELECT d.tenant_id, d.approval_status = 'approved' INTO tenant_id, locked FROM public.ap_invoices d WHERE d.id = _doc_id;
    WHEN 'ap_credit_note' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.ap_credit_notes d WHERE d.id = _doc_id;
    WHEN 'supplier_return' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.supplier_returns d WHERE d.id = _doc_id;
    WHEN 'import_file' THEN SELECT d.tenant_id, d.status IN ('allocated', 'closed') INTO tenant_id, locked FROM public.import_files d WHERE d.id = _doc_id;
    WHEN 'supplier' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.suppliers d WHERE d.id = _doc_id;
    WHEN 'customer' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.customers d WHERE d.id = _doc_id;
    WHEN 'quotation' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.quotations d WHERE d.id = _doc_id;
    WHEN 'sales_order' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.sales_orders d WHERE d.id = _doc_id;
    WHEN 'delivery_note' THEN SELECT d.tenant_id, d.status = 'completed' INTO tenant_id, locked FROM public.delivery_notes d WHERE d.id = _doc_id;
    WHEN 'ar_invoice' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.ar_invoices d WHERE d.id = _doc_id;
    WHEN 'ar_credit_note' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.ar_credit_notes d WHERE d.id = _doc_id;
    WHEN 'customer_return' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.customer_returns d WHERE d.id = _doc_id;
    WHEN 'payment' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.payments d WHERE d.id = _doc_id;
    WHEN 'bank_statement' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.bank_statements d WHERE d.id = _doc_id;
    WHEN 'journal_entry' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.journal_entries d WHERE d.id = _doc_id;
    WHEN 'asset' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.assets d WHERE d.id = _doc_id;
    WHEN 'project' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.projects d WHERE d.id = _doc_id;
    WHEN 'employee' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.employees d WHERE d.id = _doc_id;
    WHEN 'employee_movement' THEN SELECT d.tenant_id, d.status <> 'pending' INTO tenant_id, locked FROM public.employee_movements d WHERE d.id = _doc_id;
    WHEN 'eam_equipment' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.inventory_equipment d WHERE d.id = _doc_id;
    WHEN 'eam_notification' THEN SELECT d.tenant_id, d.status IN ('rejected','converted') INTO tenant_id, locked FROM public.eam_notifications d WHERE d.id = _doc_id;
    WHEN 'eam_work_order' THEN SELECT d.tenant_id, d.status IN ('technically_closed','cancelled') INTO tenant_id, locked FROM public.eam_work_orders d WHERE d.id = _doc_id;
    WHEN 'eam_task_list' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.eam_task_lists d WHERE d.id = _doc_id;
    WHEN 'downtime_stop' THEN SELECT d.tenant_id, d.status <> 'OPEN' INTO tenant_id, locked FROM public.downtime_stops d WHERE d.id = _doc_id;
    ELSE RAISE EXCEPTION 'Type de pièce non pris en charge : %', _doc_type USING ERRCODE = 'QG035';
  END CASE;
  IF tenant_id IS NULL THEN
    RAISE EXCEPTION 'Document introuvable' USING ERRCODE = 'QG035';
  END IF;
END
$function$;
