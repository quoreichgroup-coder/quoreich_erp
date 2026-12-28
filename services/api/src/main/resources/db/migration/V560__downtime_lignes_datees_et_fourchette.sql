-- V560 : Arrêts, lot A « fiabilité », première partie : le calcul.
-- 1. La ligne d'un point est lue à la date du fait : déplacer ou désactiver un point ne réécrit plus le passé.
-- 2. Deux quarts ouverts le même jour par une exception de calendrier ne comptent plus deux fois le même temps.
-- 3. Une preuve manquante donne une fourchette de disponibilité. Le chiffre officiel reste absent.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Affectations datées. Une ligne par changement ; line_id NULL : le point n'est plus suivi à partir de ce jour.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.downtime_point_periods (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  point_id uuid NOT NULL,
  valid_from date NOT NULL, -- 0001-01-01 : depuis l'origine ; les dates du point bornent son suivi
  line_id uuid,
  PRIMARY KEY (tenant_id,point_id,valid_from),
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.downtime_points(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,line_id) REFERENCES public.downtime_lines(tenant_id,id)
);
CREATE INDEX downtime_point_periods_line ON public.downtime_point_periods(tenant_id,line_id);

-- Constat de marche : l'heure observée (confirmed_at) se distingue de l'heure de saisie ; un constat retiré reste écrit.
ALTER TABLE public.downtime_point_checks
  ADD COLUMN recorded_at timestamptz,
  ADD COLUMN reason text CHECK (length(reason)<=500),
  ADD COLUMN withdrawn_at timestamptz,
  ADD COLUMN withdrawn_by uuid,
  ADD COLUMN withdraw_reason text CHECK (length(withdraw_reason)<=500),
  ADD CONSTRAINT downtime_point_checks_withdrawn CHECK ((withdrawn_at IS NULL)=(withdrawn_by IS NULL) AND (withdrawn_at IS NULL)=(withdraw_reason IS NULL));
UPDATE public.downtime_point_checks SET recorded_at=confirmed_at;
ALTER TABLE public.downtime_point_checks ALTER COLUMN recorded_at SET NOT NULL, ALTER COLUMN recorded_at SET DEFAULT now();

DO $close$
BEGIN
  EXECUTE 'ALTER TABLE public.downtime_point_periods ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE ALL ON public.downtime_point_periods FROM PUBLIC,anon,authenticated,service_role';
  EXECUTE 'CREATE POLICY company_module_read ON public.downtime_point_periods AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))';
  EXECUTE 'CREATE POLICY company_module_insert ON public.downtime_point_periods AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Downtime'')))';
  EXECUTE 'CREATE POLICY company_module_update ON public.downtime_point_periods AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Downtime''))) WITH CHECK ((SELECT public.company_module_active(''Downtime'')))';
  EXECUTE 'CREATE POLICY company_module_delete ON public.downtime_point_periods AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))';
END $close$;

-- À partir de _from, le point suit _line (NULL : il n'est plus suivi). Ce qui était écrit à partir de ce jour est remplacé.
CREATE FUNCTION qerp_module_internal.dt_follow_point(_tenant uuid,_point uuid,_line uuid,_from date) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _last uuid;
BEGIN
  DELETE FROM public.downtime_point_periods WHERE tenant_id=_tenant AND point_id=_point AND valid_from>=_from;
  SELECT a.line_id INTO _last FROM public.downtime_point_periods a WHERE a.tenant_id=_tenant AND a.point_id=_point ORDER BY a.valid_from DESC LIMIT 1;
  IF _last IS DISTINCT FROM _line THEN
    INSERT INTO public.downtime_point_periods(tenant_id,point_id,valid_from,line_id) VALUES (_tenant,_point,_from,_line);
  END IF;
END $fn$;

-- Reprise : chaque version enregistrée d'un point dit sa ligne et s'il était actif ce jour-là.
CREATE FUNCTION qerp_module_internal.dt_rebuild_point_periods() RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE h record;
BEGIN
  FOR h IN
    SELECT p.tenant_id,p.id,m.version,l.id AS line_id,coalesce((m.snapshot->>'active')::boolean,true) AS active,
      (m.occurred_at AT TIME ZONE z.timezone)::date AS day,row_number() OVER (PARTITION BY p.tenant_id,p.id ORDER BY m.version)=1 AS is_first
    FROM public.downtime_points p JOIN public.downtime_master_history m ON m.tenant_id=p.tenant_id AND m.object_id=p.id AND m.object_type='point'
      JOIN public.downtime_lines l ON l.tenant_id=p.tenant_id AND l.id=(m.snapshot->>'line_id')::uuid
      JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
    ORDER BY p.tenant_id,p.id,m.version
  LOOP
    PERFORM qerp_module_internal.dt_follow_point(h.tenant_id,h.id,CASE WHEN h.active THEN h.line_id END,
      CASE WHEN h.is_first THEN date '0001-01-01' WHEN h.active THEN h.day ELSE h.day+1 END);
  END LOOP;
  -- Sans historique lisible : la ligne actuelle, et l'ancienne règle pour un point déjà désactivé.
  INSERT INTO public.downtime_point_periods(tenant_id,point_id,valid_from,line_id)
    SELECT p.tenant_id,p.id,v.day,v.line_id FROM public.downtime_points p
    CROSS JOIN LATERAL (VALUES (date '0001-01-01',p.line_id),(p.updated_at::date+1,NULL::uuid)) v(day,line_id)
    WHERE (v.line_id IS NOT NULL OR NOT p.active)
      AND NOT EXISTS (SELECT 1 FROM public.downtime_master_history m WHERE m.tenant_id=p.tenant_id AND m.object_id=p.id AND m.object_type='point')
      AND NOT EXISTS (SELECT 1 FROM public.downtime_point_periods a WHERE a.tenant_id=p.tenant_id AND a.point_id=p.id);
END $fn$;
SELECT qerp_module_internal.dt_rebuild_point_periods();

-- Ligne d'un point un jour donné ; NULL : le point n'était pas suivi.
CREATE FUNCTION qerp_module_internal.dt_point_line(_tenant uuid,_point uuid,_day date) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT a.line_id FROM public.downtime_point_periods a WHERE a.tenant_id=_tenant AND a.point_id=_point AND a.valid_from<=_day ORDER BY a.valid_from DESC LIMIT 1
$fn$;

-- Affectations d'un ou de tous les points. Pas de SET : PostgreSQL doit pouvoir intégrer la fonction à la requête.
CREATE FUNCTION qerp_module_internal.dt_point_lines(_tenant uuid,_point uuid) RETURNS TABLE(point_id uuid,line_id uuid,valid_from date,valid_to date)
LANGUAGE sql STABLE AS $fn$
  SELECT v.point_id,v.line_id,v.valid_from,v.valid_to FROM (
    SELECT a.point_id,a.line_id,a.valid_from,coalesce(lead(a.valid_from) OVER (PARTITION BY a.point_id ORDER BY a.valid_from)-1,'infinity') AS valid_to
    FROM public.downtime_point_periods a WHERE a.tenant_id=_tenant AND (_point IS NULL OR a.point_id=_point)) v WHERE v.line_id IS NOT NULL
$fn$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Données de base : date d'effet d'un changement de ligne, quarts comparés aussi sur les jours d'exception.
-- ───────────────────────────────────────────────────────────────────────────────
-- Même règle que dt_shift_windows : une exception datée l'emporte sur la semaine type.
CREATE FUNCTION qerp_module_internal.dt_shift_on(_tenant uuid,_calendar uuid,_day date) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT _calendar IS NULL OR coalesce((SELECT e.hours>0 FROM public.eam_calendar_days e WHERE e.tenant_id=_tenant AND e.calendar_id=_calendar AND e.day=_day),
    (SELECT extract(isodow FROM _day)::smallint=ANY(c.working_days) FROM public.eam_calendars c WHERE c.tenant_id=_tenant AND c.id=_calendar),false)
$fn$;

DO $master$
DECLARE
  _def text := pg_get_functiondef('public.downtime_master(text,jsonb)'::regprocedure);
  _pair text[];
BEGIN
  FOREACH _pair SLICE 1 IN ARRAY ARRAY[
    ['other text; blocked text; hit_constraint text;',
     'other text; blocked text; hit_constraint text; before_line uuid; before_active boolean; _today date; _since date;'],
    ['        IF is_new THEN INSERT INTO public.downtime_points(',
$new$        SELECT (now() AT TIME ZONE z.timezone)::date INTO _today FROM public.core_sites z WHERE z.tenant_id=t AND z.id=line.site_id;
        _since := coalesce(nullif(_data->>'line_from','')::date,_today); before_line := point.line_id; before_active := point.active;
        IF NOT is_new AND _active AND before_line<>_line THEN
          IF _since>_today THEN RAISE EXCEPTION 'Le changement de ligne ne peut pas être daté dans le futur' USING ERRCODE='22023'; END IF;
          IF _since<(SELECT least(max(a.valid_from),_today) FROM public.downtime_point_periods a WHERE a.tenant_id=t AND a.point_id=_id) THEN
            RAISE EXCEPTION 'Ce point a déjà changé de ligne ou de suivi après cette date' USING ERRCODE='22023';
          END IF;
          -- Un arrêt déjà enregistré garde la ligne de son jour : la date d'effet ne passe pas par-dessus.
          SELECT x.number INTO blocked FROM public.downtime_stops x JOIN public.core_sites z ON z.tenant_id=t AND z.id=line.site_id
            WHERE x.tenant_id=t AND x.point_id=_id AND x.status<>'CANCELLED' AND (x.started_at AT TIME ZONE z.timezone)::date>=_since
              AND (x.started_at AT TIME ZONE z.timezone)::date<_today ORDER BY x.started_at DESC LIMIT 1;
          IF FOUND THEN RAISE EXCEPTION 'L''arrêt % a déjà eu lieu sur l''ancienne ligne après cette date : choisissez une date plus récente',blocked USING ERRCODE='22023'; END IF;
        END IF;
        IF is_new THEN INSERT INTO public.downtime_points($new$],
    ['        _id := point.id; result := to_jsonb(point);',
$new$        _id := point.id; result := to_jsonb(point);
        IF is_new THEN PERFORM qerp_module_internal.dt_follow_point(t,_id,CASE WHEN _active THEN _line END,date '0001-01-01');
        ELSIF _active THEN PERFORM qerp_module_internal.dt_follow_point(t,_id,_line,CASE WHEN before_line<>_line THEN _since ELSE _today END);
        -- Le jour de la désactivation reste suivi ; corriger ensuite un point inactif ne prolonge rien.
        ELSIF before_active THEN PERFORM qerp_module_internal.dt_follow_point(t,_id,NULL,_today+1); END IF;$new$],
    ['          IF FOUND THEN RAISE EXCEPTION ''Ce quart chevauche le quart % : le même temps serait compté deux fois'',other USING ERRCODE=''22023''; END IF;',
$new$          IF FOUND THEN RAISE EXCEPTION 'Ce quart chevauche le quart % : le même temps serait compté deux fois',other USING ERRCODE='22023'; END IF;
          -- Deux semaines types disjointes peuvent se rejoindre un jour ouvert par exception.
          SELECT s.code||' le '||to_char(g.day,'DD/MM/YYYY') INTO other FROM public.downtime_shifts s
          CROSS JOIN LATERAL (SELECT DISTINCT e.day+d AS day FROM public.eam_calendar_days e CROSS JOIN generate_series(-1,1) d
            WHERE e.tenant_id=t AND e.calendar_id IN (s.calendar_id,_calendar) AND e.hours>0) g
          CROSS JOIN generate_series(-1,1) k
          WHERE s.tenant_id=t AND s.active AND s.id IS DISTINCT FROM _id AND s.site_id=_site AND s.line_id IS NOT DISTINCT FROM _line
            AND g.day BETWEEN _from AND coalesce(_to,'infinity') AND g.day+k BETWEEN s.valid_from AND coalesce(s.valid_to,'infinity')
            AND tsrange(g.day+_start,g.day+_start+make_interval(mins=>_length))
              && tsrange(g.day+k+s.start_time,g.day+k+s.end_time+CASE WHEN s.end_time<=s.start_time THEN interval '1 day' ELSE interval '0' END)
            AND qerp_module_internal.dt_shift_on(t,_calendar,g.day) AND qerp_module_internal.dt_shift_on(t,s.calendar_id,g.day+k)
          ORDER BY g.day LIMIT 1;
          IF FOUND THEN RAISE EXCEPTION 'Ce quart chevauche le quart %, jour ouvert par exception au calendrier : le même temps serait compté deux fois',other USING ERRCODE='22023'; END IF;$new$]
  ] LOOP
    IF (length(_def)-length(replace(_def,_pair[1],'')))/length(_pair[1])<>1 THEN
      RAISE EXCEPTION 'V560 : downtime_master ne correspond pas à la définition attendue (%)',_pair[1];
    END IF;
    _def := replace(_def,_pair[1],_pair[2]);
  END LOOP;
  EXECUTE _def;
END $master$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Calcul. Trois fonctions reprises de V434, avec la ligne du jour, les constats retirés ignorés et la fourchette.
-- ───────────────────────────────────────────────────────────────────────────────
DROP FUNCTION qerp_module_internal.dt_opening(uuid,date,date,uuid,uuid,uuid,uuid,timestamptz,integer);
-- Temps d'ouverture : une ligne par point et par quart réel de la période (jour du quart), pauses retirées, borné à maintenant.
-- unknown : ouverture sans arrêt et sans preuve de marche. Une absence de saisie n'est jamais lue comme une marche.
CREATE FUNCTION qerp_module_internal.dt_opening(_tenant uuid,_from date,_to date,_site uuid,_line uuid,_point uuid,_shift uuid,_until timestamptz,_grace integer)
RETURNS TABLE(point_id uuid,line_id uuid,day date,shift_id uuid,opening tstzmultirange,unknown integer)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  WITH windows AS MATERIALIZED (
    SELECT l.id AS line_id,z.timezone,w.day,w.shift_id,w.span,tstzmultirange(w.span*tstzrange(NULL,_until))
        -tstzmultirange(tstzrange(NULL,coalesce(w.counted_until,'-infinity')))-coalesce(b.breaks,'{}'::tstzmultirange) AS opening
    FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
    -- Une exception de calendrier saisie après coup peut ouvrir deux quarts à la fois : ce temps reste au premier.
    CROSS JOIN LATERAL (SELECT v.*,max(upper(v.span)) OVER (ORDER BY lower(v.span),upper(v.span),v.shift_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS counted_until
      FROM qerp_module_internal.dt_shift_windows(_tenant,l.id,_from::timestamp AT TIME ZONE z.timezone,(_to+1)::timestamp AT TIME ZONE z.timezone) v) w
    JOIN public.downtime_shifts s ON s.tenant_id=l.tenant_id AND s.id=w.shift_id
    -- Une pause de nuit tombe le lendemain du jour du quart.
    LEFT JOIN LATERAL (SELECT range_agg(tstzrange(
        (w.day+(e->>'start')::time+CASE WHEN (e->>'start')::time<s.start_time THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE z.timezone,
        (w.day+(e->>'end')::time+CASE WHEN (e->>'end')::time<=s.start_time THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE z.timezone)) AS breaks
      FROM jsonb_array_elements(s.breaks) e) b ON true
    WHERE l.tenant_id=_tenant AND w.day BETWEEN _from AND _to AND lower(w.span)<_until
      AND (_site IS NULL OR l.site_id=_site) AND (_line IS NULL OR l.id=_line) AND (_shift IS NULL OR w.shift_id=_shift))
  SELECT p.id,w.line_id,w.day,w.shift_id,w.opening,
    qerp_module_internal.dt_minutes(w.opening-coalesce(stops.held,'{}'::tstzmultirange)
      -tstzmultirange(tstzrange(CASE WHEN proof.at<=lower(w.span)+make_interval(mins=>_grace) THEN lower(w.span) ELSE coalesce(proof.at,'infinity') END,'infinity','[]')))
  -- La ligne du point ce jour-là, pas celle d'aujourd'hui ; un point désactivé n'a plus d'affectation.
  FROM windows w JOIN qerp_module_internal.dt_point_lines(_tenant,_point) a ON a.line_id=w.line_id AND w.day BETWEEN a.valid_from AND a.valid_to
  JOIN public.downtime_points p ON p.tenant_id=_tenant AND p.id=a.point_id AND w.day>=p.valid_from AND w.day<=coalesce(p.valid_to,'infinity')
  CROSS JOIN LATERAL (SELECT range_agg(tstzrange(x.started_at,coalesce(x.ended_at,_until))) FILTER (WHERE x.started_at<_until) AS held,
      least(min(x.started_at) FILTER (WHERE x.started_at>=lower(w.span)),min(x.ended_at) FILTER (WHERE x.ended_at<upper(w.span))) AS seen
    FROM qerp_module_internal.dt_stops_in(_tenant,p.id,lower(w.span),upper(w.span)) x) stops
  CROSS JOIN LATERAL (SELECT least(stops.seen,min(date_trunc('minute',c.confirmed_at))) AS at FROM public.downtime_point_checks c
    WHERE c.tenant_id=_tenant AND c.point_id=p.id AND c.withdrawn_at IS NULL AND c.confirmed_at>=lower(w.span) AND c.confirmed_at<upper(w.span)) proof
$fn$;

-- Une seule définition des mesures, pour un point, un jour ou un total : on additionne des minutes, jamais des pourcentages.
-- availability reste vide tant qu'une minute manque de preuve. La fourchette compte ce temps arrêté (basse), puis en marche (haute).
-- Aucune preuve du tout : pas de fourchette, « entre 0 et 100 % » n'apprendrait rien.
CREATE OR REPLACE FUNCTION qerp_module_internal.dt_measures(_opening bigint,_unknown bigint,_scheduled bigint,_flow bigint,_minor bigint,_unscheduled bigint,_exclude boolean) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object('opening',v.opening,'scheduled',v.scheduled,'flow',v.flow,'minor',v.minor,'unscheduled',v.unscheduled,'unknown',v.unknown,
    'required',m.required,'retained',m.retained,
    'coverage',CASE WHEN m.required>0 THEN trunc((m.required-v.unknown)*100.0/m.required,2) END,
    'availability',CASE WHEN m.required>0 AND v.unknown=0 THEN round((m.required-m.retained)*100.0/m.required,2) END,
    'availability_low',CASE WHEN m.required>v.unknown THEN round(greatest(m.required-m.retained-v.unknown,0)*100.0/m.required,2) END,
    'availability_high',CASE WHEN m.required>v.unknown THEN round((m.required-m.retained)*100.0/m.required,2) END,
    'status',CASE WHEN m.required=0 THEN 'no_required' WHEN v.unknown>0 THEN 'unknown' ELSE 'ok' END)
  FROM (SELECT coalesce(_opening,0) AS opening,coalesce(_unknown,0) AS unknown,coalesce(_scheduled,0) AS scheduled,coalesce(_flow,0) AS flow,
    coalesce(_minor,0) AS minor,coalesce(_unscheduled,0) AS unscheduled) v
  CROSS JOIN LATERAL (SELECT v.opening-CASE WHEN _exclude THEN v.scheduled+v.flow ELSE 0 END AS required,
    v.unscheduled+CASE WHEN _exclude THEN 0 ELSE v.scheduled+v.flow END AS retained) m
$fn$;

CREATE OR REPLACE FUNCTION public.downtime_report(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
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
    SELECT o.point_id,o.line_id,o.day,x.id AS stop_id,g.reason_id,g.time_element,
      NOT _include AND g.time_element='unscheduled' AND coalesce(x.ended_at,_now)-x.started_at<=make_interval(mins=>_threshold) AS minor,
      qerp_module_internal.dt_minutes(o.opening*tstzmultirange(tstzrange(g.from_at,coalesce(g.until_at,_now)))) AS minutes
    FROM opened o CROSS JOIN LATERAL qerp_module_internal.dt_stops_in(t,o.point_id,lower(o.opening),upper(o.opening)) x
    -- OFFSET 0 : lire les parts arrêt par arrêt, même quand PostgreSQL n'a pas encore de statistiques.
    CROSS JOIN LATERAL (SELECT n.reason_id,n.time_element,n.from_at,n.until_at FROM public.downtime_stop_segments n WHERE n.tenant_id=t AND n.stop_id=x.id AND n.from_at<_now OFFSET 0) g
    WHERE o.opening && tstzrange(g.from_at,coalesce(g.until_at,_now))),
  cells AS MATERIALIZED (
    SELECT o.point_id,o.line_id,o.day,o.opening,o.unknown,l.scheduled,l.flow,l.minor,l.unscheduled
    FROM (SELECT point_id,line_id,day,sum(qerp_module_internal.dt_minutes(opened.opening)) AS opening,sum(opened.unknown) AS unknown FROM opened GROUP BY 1,2,3) o
    LEFT JOIN (SELECT point_id,line_id,day,sum(minutes) FILTER (WHERE time_element='scheduled') AS scheduled,sum(minutes) FILTER (WHERE time_element='flow') AS flow,
        sum(minutes) FILTER (WHERE losses.minor) AS minor,sum(minutes) FILTER (WHERE time_element='unscheduled' AND NOT losses.minor) AS unscheduled
      FROM losses GROUP BY 1,2,3) l USING (point_id,line_id,day)),
  -- Une ligne par point et par ligne tenue pendant la période, avec les seules heures de cette affectation.
  scope AS MATERIALIZED (
    SELECT p.id,l.id AS line_id,p.code,p.name,p.active,l.code AS line_code,z.code AS site_code,z.timezone,range_agg(h.span) AS span
    FROM qerp_module_internal.dt_point_lines(t,_point) a JOIN public.downtime_points p ON p.tenant_id=t AND p.id=a.point_id
    JOIN public.downtime_lines l ON l.tenant_id=t AND l.id=a.line_id JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
    -- Sans filtre de quart, les jours de production entiers ; sinon les seules heures de ce quart.
    CROSS JOIN LATERAL (SELECT greatest(_from,a.valid_from) AS first_day,least(_to,a.valid_to) AS last_day) d
    CROSS JOIN LATERAL (SELECT CASE WHEN _shift IS NULL THEN tstzmultirange(tstzrange(qerp_module_internal.dt_day_start(t,l.id,d.first_day,z.timezone),qerp_module_internal.dt_day_start(t,l.id,d.last_day+1,z.timezone)))
        ELSE coalesce((SELECT range_agg(w.span) FROM qerp_module_internal.dt_shift_windows(t,l.id,d.first_day::timestamp AT TIME ZONE z.timezone,(d.last_day+1)::timestamp AT TIME ZONE z.timezone) w
          WHERE w.shift_id=_shift AND w.day BETWEEN d.first_day AND d.last_day),'{}') END AS span) h
    WHERE a.valid_from<=_to AND a.valid_to>=_from AND (_site IS NULL OR z.id=_site) AND (_line IS NULL OR l.id=_line)
    GROUP BY 1,2,3,4,5,6,7,8),
  -- Les arrêts eux-mêmes, chacun compté une fois, quel que soit le nombre de quarts ou de parts.
  stops AS MATERIALIZED (
    SELECT x.id,x.point_id,s.line_id,x.started_at,x.ended_at,s.span @> x.started_at AS is_new,x.status='CLOSED' AND s.span @> x.ended_at AS is_ended,
      s.span && tstzrange(x.started_at,coalesce(x.ended_at,greatest(_now,x.started_at)),'[)') OR s.span @> x.started_at AS is_active,
      EXISTS (SELECT 1 FROM public.downtime_stop_segments g WHERE g.tenant_id=t AND g.stop_id=x.id AND g.reason_id IS NULL) AS to_qualify
    FROM scope s JOIN public.downtime_stops x ON x.tenant_id=t AND x.point_id=s.id AND x.status<>'CANCELLED'
      AND x.started_at<=upper(s.span) AND coalesce(x.ended_at,'infinity')>=lower(s.span)),
  -- Un point déplacé pendant un arrêt porte cet arrêt sur ses deux lignes : il reste un seul arrêt au compteur.
  counted AS (SELECT id,started_at,ended_at,bool_or(is_new) AS is_new,bool_or(is_ended) AS is_ended,bool_or(is_active) AS is_active,to_qualify FROM stops GROUP BY 1,2,3,to_qualify)
  SELECT CASE WHEN _action='summary' THEN jsonb_build_object(
    'rules',jsonb_build_object('minor_stop_minutes',_threshold,'include_minor_stops',_include,'check_grace_minutes',_grace,'exclude_scheduled',_exclude),
    'totals',(SELECT qerp_module_internal.dt_measures(sum(c.opening)::bigint,sum(c.unknown)::bigint,sum(c.scheduled)::bigint,sum(c.flow)::bigint,sum(c.minor)::bigint,sum(c.unscheduled)::bigint,_exclude) FROM cells c),
    'counts',(SELECT jsonb_build_object('started',count(*) FILTER (WHERE is_new),'active',count(*) FILTER (WHERE is_active),'ended',count(*) FILTER (WHERE is_ended),
        
        -- En ce moment, sur la ligne actuelle, quelle que soit la période.
        'open',(SELECT count(*) FROM public.downtime_stops x JOIN public.downtime_points p ON p.tenant_id=t AND p.id=x.point_id JOIN public.downtime_lines l ON l.tenant_id=t AND l.id=p.line_id
          WHERE x.tenant_id=t AND x.status='OPEN' AND (_site IS NULL OR l.site_id=_site) AND (_line IS NULL OR l.id=_line) AND (_point IS NULL OR p.id=_point)),
        'to_qualify',count(*) FILTER (WHERE is_active AND to_qualify),
        'mean_minutes',round(avg(extract(epoch FROM ended_at-started_at)/60) FILTER (WHERE is_ended),1)) FROM counted),
    'points',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'line_id',s.line_id,'code',s.code,'name',s.name,'line_code',s.line_code,'site_code',s.site_code,
          'stops',(SELECT count(*) FROM stops x WHERE x.point_id=s.id AND x.line_id=s.line_id AND x.is_active))||m.v ORDER BY s.site_code,s.line_code,s.code),'[]')
        FROM scope s CROSS JOIN LATERAL (SELECT qerp_module_internal.dt_measures(sum(c.opening)::bigint,sum(c.unknown)::bigint,sum(c.scheduled)::bigint,sum(c.flow)::bigint,sum(c.minor)::bigint,sum(c.unscheduled)::bigint,_exclude) AS v
          FROM cells c WHERE c.point_id=s.id AND c.line_id=s.line_id) m
        WHERE s.active OR (m.v->>'opening')::integer>0 OR EXISTS (SELECT 1 FROM stops x WHERE x.point_id=s.id AND x.line_id=s.line_id AND x.is_active)),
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
      FROM (SELECT l.stop_id,(array_agg(l.line_id ORDER BY l.day DESC))[1] AS line_id,sum(l.minutes) AS minutes,row_number() OVER (ORDER BY sum(l.minutes) DESC,l.stop_id) AS rank FROM losses l
        WHERE l.minutes>0 AND (_reason IS NULL OR coalesce(l.reason_id::text,'none')=_reason) AND (_element IS NULL OR l.time_element=_element) GROUP BY l.stop_id) k
      JOIN public.downtime_stops x ON x.tenant_id=t AND x.id=k.stop_id JOIN scope s ON s.id=x.point_id AND s.line_id=k.line_id) END INTO result;
  RETURN result||jsonb_build_object('tenant_id',t,'from',_from,'to',_to,'as_of',now(),'provisional',true);
END $report$;

REVOKE ALL ON FUNCTION qerp_module_internal.dt_follow_point(uuid,uuid,uuid,date),qerp_module_internal.dt_rebuild_point_periods(),
  qerp_module_internal.dt_point_line(uuid,uuid,date),qerp_module_internal.dt_point_lines(uuid,uuid),qerp_module_internal.dt_shift_on(uuid,uuid,date),
  qerp_module_internal.dt_opening(uuid,date,date,uuid,uuid,uuid,uuid,timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Règle commune (V55) : contrôle de société sur les nouvelles clés étrangères.
SELECT public.install_tenant_isolation_triggers();
