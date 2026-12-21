-- Downtime, lot MII-3 : temps requis, couverture, disponibilité par point, Pareto et compteurs d'arrêts.
-- Chiffres provisoires, calculés à la lecture : rien n'est figé ni publié avant l'approbation du quart (lot MII-4).

ALTER TABLE public.downtime_settings
  -- Une preuve (constat, arrêt ou reprise) donnée dans ce délai vaut depuis le début du quart ; 0 : aucune tolérance.
  ADD COLUMN check_grace_minutes integer NOT NULL DEFAULT 15 CHECK (check_grace_minutes BETWEEN 0 AND 240),
  -- Vrai (SAP) : planifié et flux réduisent le temps requis. Faux : ils comptent comme indisponibilité.
  ADD COLUMN exclude_scheduled boolean NOT NULL DEFAULT true;

-- downtime_master lit et enregistre les deux règles ; un écran qui ne les envoie pas les laisse inchangées.
DO $rules$
DECLARE
  _def text := pg_get_functiondef('public.downtime_master(text,jsonb)'::regprocedure);
  _pair text[];
BEGIN
  FOREACH _pair SLICE 1 IN ARRAY ARRAY[
    ['s.late_entry_hours,coalesce(s.reason_required,false) AS reason_required,',
     's.late_entry_hours,coalesce(s.reason_required,false) AS reason_required,coalesce(s.check_grace_minutes,15) AS check_grace_minutes,coalesce(s.exclude_scheduled,true) AS exclude_scheduled,'],
    ['line_rule,late_entry_hours,reason_required,updated_by)', 'line_rule,late_entry_hours,reason_required,check_grace_minutes,exclude_scheduled,updated_by)'],
    ['(_data->>''reason_required'')::boolean,actor)',
     '(_data->>''reason_required'')::boolean,coalesce((_data->>''check_grace_minutes'')::integer,setting.check_grace_minutes,15),coalesce((_data->>''exclude_scheduled'')::boolean,setting.exclude_scheduled,true),actor)'],
    ['reason_required=excluded.reason_required,', 'reason_required=excluded.reason_required,check_grace_minutes=excluded.check_grace_minutes,exclude_scheduled=excluded.exclude_scheduled,']
  ] LOOP
    IF (length(_def)-length(replace(_def,_pair[1],'')))/length(_pair[1])<>1 THEN
      RAISE EXCEPTION 'V434 : downtime_master ne correspond pas à la définition attendue (%)',_pair[1];
    END IF;
    _def := replace(_def,_pair[1],_pair[2]);
  END LOOP;
  EXECUTE _def;
END $rules$;

CREATE FUNCTION qerp_module_internal.dt_minutes(_m tstzmultirange) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  SELECT coalesce(sum(extract(epoch FROM upper(r)-lower(r)))/60,0)::integer FROM unnest(_m) r
$fn$;

-- Arrêts non annulés qui touchent un intervalle. Ceux d'un point ne se chevauchent jamais : ceux qui y débutent, plus le dernier commencé avant.
-- Sans cette borne, chaque quart relirait tous les arrêts de l'année. Pas de SET : PostgreSQL doit pouvoir intégrer la fonction à la requête.
CREATE FUNCTION qerp_module_internal.dt_stops_in(_tenant uuid,_point uuid,_from timestamptz,_to timestamptz)
RETURNS TABLE(id uuid,started_at timestamptz,ended_at timestamptz)
LANGUAGE sql STABLE AS $fn$
  SELECT a.id,a.started_at,a.ended_at FROM public.downtime_stops a
    WHERE a.tenant_id=_tenant AND a.point_id=_point AND a.status<>'CANCELLED' AND a.started_at>=_from AND a.started_at<_to
  UNION ALL
  SELECT b.id,b.started_at,b.ended_at FROM (SELECT o.id,o.started_at,o.ended_at FROM public.downtime_stops o
      WHERE o.tenant_id=_tenant AND o.point_id=_point AND o.status<>'CANCELLED' AND o.started_at<_from ORDER BY o.started_at DESC LIMIT 1) b
    WHERE coalesce(b.ended_at,'infinity')>=_from
$fn$;

-- Temps d'ouverture : une ligne par point et par quart réel de la période (jour du quart), pauses retirées, borné à maintenant.
-- unknown : ouverture sans arrêt et sans preuve de marche. Une absence de saisie n'est jamais lue comme une marche.
CREATE FUNCTION qerp_module_internal.dt_opening(_tenant uuid,_from date,_to date,_site uuid,_line uuid,_point uuid,_shift uuid,_until timestamptz,_grace integer)
RETURNS TABLE(point_id uuid,day date,shift_id uuid,opening tstzmultirange,unknown integer)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  WITH windows AS MATERIALIZED (
    SELECT l.id AS line_id,z.timezone,w.day,w.shift_id,w.span,tstzmultirange(w.span*tstzrange(NULL,_until))-coalesce(b.breaks,'{}'::tstzmultirange) AS opening
    FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
    CROSS JOIN LATERAL qerp_module_internal.dt_shift_windows(_tenant,l.id,_from::timestamp AT TIME ZONE z.timezone,(_to+1)::timestamp AT TIME ZONE z.timezone) w
    JOIN public.downtime_shifts s ON s.tenant_id=l.tenant_id AND s.id=w.shift_id
    -- Une pause de nuit tombe le lendemain du jour du quart.
    LEFT JOIN LATERAL (SELECT range_agg(tstzrange(
        (w.day+(e->>'start')::time+CASE WHEN (e->>'start')::time<s.start_time THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE z.timezone,
        (w.day+(e->>'end')::time+CASE WHEN (e->>'end')::time<=s.start_time THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE z.timezone)) AS breaks
      FROM jsonb_array_elements(s.breaks) e) b ON true
    WHERE l.tenant_id=_tenant AND w.day BETWEEN _from AND _to AND lower(w.span)<_until
      AND (_site IS NULL OR l.site_id=_site) AND (_line IS NULL OR l.id=_line) AND (_shift IS NULL OR w.shift_id=_shift))
  SELECT p.id,w.day,w.shift_id,w.opening,
    qerp_module_internal.dt_minutes(w.opening-coalesce(stops.held,'{}'::tstzmultirange)
      -tstzmultirange(tstzrange(CASE WHEN proof.at<=lower(w.span)+make_interval(mins=>_grace) THEN lower(w.span) ELSE coalesce(proof.at,'infinity') END,'infinity','[]')))
  FROM windows w JOIN public.downtime_points p ON p.tenant_id=_tenant AND p.line_id=w.line_id AND (_point IS NULL OR p.id=_point)
    AND w.day>=p.valid_from AND w.day<=coalesce(p.valid_to,'infinity')
    -- Désactiver un point arrête son suivi, sans effacer les jours passés.
    AND (p.active OR w.day<=(p.updated_at AT TIME ZONE w.timezone)::date)
  CROSS JOIN LATERAL (SELECT range_agg(tstzrange(x.started_at,coalesce(x.ended_at,_until))) FILTER (WHERE x.started_at<_until) AS held,
      least(min(x.started_at) FILTER (WHERE x.started_at>=lower(w.span)),min(x.ended_at) FILTER (WHERE x.ended_at<upper(w.span))) AS seen
    FROM qerp_module_internal.dt_stops_in(_tenant,p.id,lower(w.span),upper(w.span)) x) stops
  CROSS JOIN LATERAL (SELECT least(stops.seen,min(date_trunc('minute',c.confirmed_at))) AS at FROM public.downtime_point_checks c
    WHERE c.tenant_id=_tenant AND c.point_id=p.id AND c.confirmed_at>=lower(w.span) AND c.confirmed_at<upper(w.span)) proof
$fn$;

-- Début du jour de production : premier quart du jour, sinon la fin du quart de nuit de la veille, sinon minuit.
-- Les arrêts sont comptés sur ce même jour que les minutes, y compris hors quart ; deux périodes voisines ne se recouvrent jamais.
CREATE FUNCTION qerp_module_internal.dt_day_start(_tenant uuid,_line uuid,_day date,_timezone text) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT coalesce(min(lower(w.span)) FILTER (WHERE w.day=_day),greatest(_day::timestamp AT TIME ZONE _timezone,max(upper(w.span)) FILTER (WHERE w.day=_day-1)))
  FROM qerp_module_internal.dt_shift_windows(_tenant,_line,_day::timestamp AT TIME ZONE _timezone,(_day+1)::timestamp AT TIME ZONE _timezone) w
$fn$;

-- Une seule définition des mesures, pour un point, un jour ou un total : on additionne des minutes, jamais des pourcentages.
CREATE FUNCTION qerp_module_internal.dt_measures(_opening bigint,_unknown bigint,_scheduled bigint,_flow bigint,_minor bigint,_unscheduled bigint,_exclude boolean) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object('opening',v.opening,'scheduled',v.scheduled,'flow',v.flow,'minor',v.minor,'unscheduled',v.unscheduled,'unknown',v.unknown,
    'required',m.required,'retained',m.retained,
    'coverage',CASE WHEN m.required>0 THEN trunc((m.required-v.unknown)*100.0/m.required,2) END,
    'availability',CASE WHEN m.required>0 AND v.unknown=0 THEN round((m.required-m.retained)*100.0/m.required,2) END,
    'status',CASE WHEN m.required=0 THEN 'no_required' WHEN v.unknown>0 THEN 'unknown' ELSE 'ok' END)
  FROM (SELECT coalesce(_opening,0) AS opening,coalesce(_unknown,0) AS unknown,coalesce(_scheduled,0) AS scheduled,coalesce(_flow,0) AS flow,
    coalesce(_minor,0) AS minor,coalesce(_unscheduled,0) AS unscheduled) v
  CROSS JOIN LATERAL (SELECT v.opening-CASE WHEN _exclude THEN v.scheduled+v.flow ELSE 0 END AS required,
    v.unscheduled+CASE WHEN _exclude THEN 0 ELSE v.scheduled+v.flow END AS retained) m
$fn$;

CREATE FUNCTION public.downtime_report(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $report$
DECLARE
  actor uuid := auth.uid();
  t uuid := public.get_user_tenant_id(auth.uid());
  -- Les saisies sont à la minute : le calcul aussi, pour que les sommes tombent juste.
  _now constant timestamptz := date_trunc('minute',now());
  _from date; _to date; _site uuid; _line uuid; _point uuid; _shift uuid; _reason text; _element text;
  _threshold integer; _include boolean; _grace integer; _exclude boolean; result jsonb;
BEGIN
  IF actor IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
     OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Downtime');
  IF _action IS NULL OR _action NOT IN ('summary','contributions') THEN RAISE EXCEPTION 'Action Downtime inconnue' USING ERRCODE='22023'; END IF;
  IF public.has_permission(actor,'downtime.read') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de lecture Downtime requis' USING ERRCODE='42501'; END IF;
  BEGIN
    _from := (_data->>'from')::date; _to := (_data->>'to')::date;
    _site := nullif(_data->>'site_id','')::uuid; _line := nullif(_data->>'line_id','')::uuid;
    _point := nullif(_data->>'point_id','')::uuid; _shift := nullif(_data->>'shift_id','')::uuid;
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'Filtre invalide' USING ERRCODE='22023';
  END;
  IF _from IS NULL OR _to IS NULL OR _to<_from OR _to-_from>365 THEN
    RAISE EXCEPTION 'Période invalide : un an au plus, la fin après le début' USING ERRCODE='22023';
  END IF;
  _reason := nullif(_data->>'reason',''); _element := nullif(_data->>'time_element','');
  SELECT coalesce(s.minor_stop_minutes,10),coalesce(s.include_minor_stops,false),coalesce(s.check_grace_minutes,15),coalesce(s.exclude_scheduled,true)
    INTO _threshold,_include,_grace,_exclude FROM (SELECT t AS id) k LEFT JOIN public.downtime_settings s ON s.tenant_id=k.id;

  WITH opened AS MATERIALIZED (SELECT * FROM qerp_module_internal.dt_opening(t,_from,_to,_site,_line,_point,_shift,_now,_grace)),
  -- Part de chaque segment d'arrêt qui tombe dans l'ouverture. minor : micro-arrêt laissé hors disponibilité par la règle de la société.
  losses AS MATERIALIZED (
    SELECT o.point_id,o.day,x.id AS stop_id,g.reason_id,g.time_element,
      NOT _include AND g.time_element='unscheduled' AND coalesce(x.ended_at,_now)-x.started_at<=make_interval(mins=>_threshold) AS minor,
      qerp_module_internal.dt_minutes(o.opening*tstzmultirange(tstzrange(g.from_at,coalesce(g.until_at,_now)))) AS minutes
    FROM opened o CROSS JOIN LATERAL qerp_module_internal.dt_stops_in(t,o.point_id,lower(o.opening),upper(o.opening)) x
    -- OFFSET 0 : lire les parts arrêt par arrêt, même quand PostgreSQL n'a pas encore de statistiques.
    CROSS JOIN LATERAL (SELECT n.reason_id,n.time_element,n.from_at,n.until_at FROM public.downtime_stop_segments n WHERE n.tenant_id=t AND n.stop_id=x.id AND n.from_at<_now OFFSET 0) g
    WHERE o.opening && tstzrange(g.from_at,coalesce(g.until_at,_now))),
  cells AS MATERIALIZED (
    SELECT o.point_id,o.day,o.opening,o.unknown,l.scheduled,l.flow,l.minor,l.unscheduled
    FROM (SELECT point_id,day,sum(qerp_module_internal.dt_minutes(opened.opening)) AS opening,sum(opened.unknown) AS unknown FROM opened GROUP BY 1,2) o
    LEFT JOIN (SELECT point_id,day,sum(minutes) FILTER (WHERE time_element='scheduled') AS scheduled,sum(minutes) FILTER (WHERE time_element='flow') AS flow,
        sum(minutes) FILTER (WHERE losses.minor) AS minor,sum(minutes) FILTER (WHERE time_element='unscheduled' AND NOT losses.minor) AS unscheduled
      FROM losses GROUP BY 1,2) l USING (point_id,day)),
  scope AS MATERIALIZED (
    SELECT p.id,p.code,p.name,p.active,l.code AS line_code,z.code AS site_code,z.timezone,
      -- Sans filtre de quart, les jours de production entiers ; sinon les seules heures de ce quart.
      CASE WHEN _shift IS NULL THEN tstzmultirange(tstzrange(qerp_module_internal.dt_day_start(t,l.id,_from,z.timezone),qerp_module_internal.dt_day_start(t,l.id,_to+1,z.timezone)))
        ELSE coalesce((SELECT range_agg(w.span) FROM qerp_module_internal.dt_shift_windows(t,l.id,_from::timestamp AT TIME ZONE z.timezone,(_to+1)::timestamp AT TIME ZONE z.timezone) w
          WHERE w.shift_id=_shift AND w.day BETWEEN _from AND _to),'{}') END AS span
    FROM public.downtime_points p JOIN public.downtime_lines l ON l.tenant_id=p.tenant_id AND l.id=p.line_id JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
    WHERE p.tenant_id=t AND (_site IS NULL OR z.id=_site) AND (_line IS NULL OR l.id=_line) AND (_point IS NULL OR p.id=_point)),
  -- Les arrêts eux-mêmes, chacun compté une fois, quel que soit le nombre de quarts ou de parts.
  stops AS MATERIALIZED (
    SELECT x.id,x.point_id,x.status,x.started_at,x.ended_at,s.span @> x.started_at AS is_new,x.status='CLOSED' AND s.span @> x.ended_at AS is_ended,
      s.span && tstzrange(x.started_at,coalesce(x.ended_at,greatest(_now,x.started_at)),'[)') OR s.span @> x.started_at AS is_active,
      EXISTS (SELECT 1 FROM public.downtime_stop_segments g WHERE g.tenant_id=t AND g.stop_id=x.id AND g.reason_id IS NULL) AS to_qualify
    FROM scope s JOIN public.downtime_stops x ON x.tenant_id=t AND x.point_id=s.id AND x.status<>'CANCELLED')
  SELECT CASE WHEN _action='summary' THEN jsonb_build_object(
    'rules',jsonb_build_object('minor_stop_minutes',_threshold,'include_minor_stops',_include,'check_grace_minutes',_grace,'exclude_scheduled',_exclude),
    'totals',(SELECT qerp_module_internal.dt_measures(sum(c.opening)::bigint,sum(c.unknown)::bigint,sum(c.scheduled)::bigint,sum(c.flow)::bigint,sum(c.minor)::bigint,sum(c.unscheduled)::bigint,_exclude) FROM cells c),
    'counts',(SELECT jsonb_build_object('started',count(*) FILTER (WHERE is_new),'active',count(*) FILTER (WHERE is_active),'ended',count(*) FILTER (WHERE is_ended),
        'open',count(*) FILTER (WHERE status='OPEN'),'to_qualify',count(*) FILTER (WHERE is_active AND to_qualify),
        'mean_minutes',round(avg(extract(epoch FROM ended_at-started_at)/60) FILTER (WHERE is_ended),1)) FROM stops),
    'points',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'code',s.code,'name',s.name,'line_code',s.line_code,'site_code',s.site_code,
          'stops',(SELECT count(*) FROM stops x WHERE x.point_id=s.id AND x.is_active))||m.v ORDER BY s.site_code,s.line_code,s.code),'[]')
        FROM scope s CROSS JOIN LATERAL (SELECT qerp_module_internal.dt_measures(sum(c.opening)::bigint,sum(c.unknown)::bigint,sum(c.scheduled)::bigint,sum(c.flow)::bigint,sum(c.minor)::bigint,sum(c.unscheduled)::bigint,_exclude) AS v
          FROM cells c WHERE c.point_id=s.id) m
        WHERE s.active OR (m.v->>'opening')::integer>0 OR EXISTS (SELECT 1 FROM stops x WHERE x.point_id=s.id AND x.is_active)),
    'days',(SELECT coalesce(jsonb_agg(jsonb_build_object('day',d.day)||d.v ORDER BY d.day),'[]') FROM (SELECT c.day,
        qerp_module_internal.dt_measures(sum(c.opening)::bigint,sum(c.unknown)::bigint,sum(c.scheduled)::bigint,sum(c.flow)::bigint,sum(c.minor)::bigint,sum(c.unscheduled)::bigint,_exclude) AS v
        FROM cells c GROUP BY c.day) d),
    'pareto',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.minutes DESC,p.code NULLS LAST,p.time_element),'[]') FROM (
        SELECT l.reason_id,r.code,r.name,c.name AS category,l.time_element,sum(l.minutes) AS minutes,coalesce(sum(l.minutes) FILTER (WHERE l.minor),0) AS minor_minutes,count(DISTINCT l.stop_id) AS stops
        FROM losses l LEFT JOIN public.downtime_reasons r ON r.tenant_id=t AND r.id=l.reason_id LEFT JOIN public.downtime_reasons c ON c.tenant_id=t AND c.id=r.parent_id
        WHERE l.minutes>0 GROUP BY 1,2,3,4,5) p))
  ELSE (SELECT jsonb_build_object('total',count(*),'minutes',coalesce(sum(k.minutes),0),'stops',coalesce(jsonb_agg(jsonb_build_object('id',k.stop_id,'number',x.number,'status',x.status,
        'point_code',s.code,'line_code',s.line_code,'started',qerp_module_internal.dt_local(x.started_at,s.timezone),'ended',qerp_module_internal.dt_local(x.ended_at,s.timezone),'minutes',k.minutes)
        ORDER BY k.minutes DESC,x.number) FILTER (WHERE k.rank<=200),'[]'))
      FROM (SELECT l.stop_id,sum(l.minutes) AS minutes,row_number() OVER (ORDER BY sum(l.minutes) DESC,l.stop_id) AS rank FROM losses l
        WHERE l.minutes>0 AND (_reason IS NULL OR coalesce(l.reason_id::text,'none')=_reason) AND (_element IS NULL OR l.time_element=_element) GROUP BY l.stop_id) k
      JOIN public.downtime_stops x ON x.tenant_id=t AND x.id=k.stop_id JOIN scope s ON s.id=x.point_id) END INTO result;
  RETURN result||jsonb_build_object('tenant_id',t,'from',_from,'to',_to,'as_of',now(),'provisional',true);
END $report$;

REVOKE ALL ON FUNCTION qerp_module_internal.dt_minutes(tstzmultirange),qerp_module_internal.dt_stops_in(uuid,uuid,timestamptz,timestamptz),qerp_module_internal.dt_day_start(uuid,uuid,date,text),
  qerp_module_internal.dt_opening(uuid,date,date,uuid,uuid,uuid,uuid,timestamptz,integer),
  qerp_module_internal.dt_measures(bigint,bigint,bigint,bigint,bigint,bigint,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.downtime_report(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.downtime_report(text,jsonb) TO authenticated;
