-- V567 : Arrêts, lot D, première partie : disponibilité de la ligne par ses goulots.
-- 1. Le goulot est daté comme la ligne : cocher ou décocher la case ne réécrit plus le passé.
-- 2. Le rapport vivant réunit ou croise les arrêts des goulots, selon la règle de la société (line_rule, en base depuis V432).
-- 3. Le relevé approuvé garde la mesure de la ligne ; le rapport officiel additionne ces mesures figées.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Goulot daté.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.downtime_point_periods ADD COLUMN bottleneck boolean NOT NULL DEFAULT false;

-- Reprise : l'historique dit depuis quel jour la case est cochée. Les dates de ligne déjà choisies restent ; un changement au milieu coupe la période.
DO $resume$
BEGIN
  CREATE TEMP TABLE dt_goulots ON COMMIT DROP AS
    SELECT DISTINCT ON (v.tenant_id,v.point_id,v.day) v.tenant_id,v.point_id,v.day,v.bottleneck FROM (
      SELECT p.tenant_id,p.id AS point_id,m.version,coalesce((m.snapshot->>'bottleneck')::boolean,false) AS bottleneck,
        CASE WHEN row_number() OVER (PARTITION BY p.tenant_id,p.id ORDER BY m.version)=1 THEN date '0001-01-01' ELSE (m.occurred_at AT TIME ZONE z.timezone)::date END AS day
      FROM public.downtime_points p JOIN public.downtime_master_history m ON m.tenant_id=p.tenant_id AND m.object_id=p.id AND m.object_type='point'
        JOIN public.downtime_lines l ON l.tenant_id=p.tenant_id AND l.id=p.line_id JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
      UNION ALL SELECT p.tenant_id,p.id,0,p.bottleneck,date '0001-01-01' FROM public.downtime_points p
        WHERE NOT EXISTS (SELECT 1 FROM public.downtime_master_history m WHERE m.tenant_id=p.tenant_id AND m.object_id=p.id AND m.object_type='point')) v
    ORDER BY v.tenant_id,v.point_id,v.day,v.version DESC;
  INSERT INTO public.downtime_point_periods(tenant_id,point_id,valid_from,line_id)
    SELECT g.tenant_id,g.point_id,g.day,a.line_id FROM dt_goulots g
    CROSS JOIN LATERAL (SELECT b.line_id FROM public.downtime_point_periods b WHERE b.tenant_id=g.tenant_id AND b.point_id=g.point_id AND b.valid_from<=g.day ORDER BY b.valid_from DESC LIMIT 1) a
    WHERE a.line_id IS NOT NULL AND g.bottleneck IS DISTINCT FROM (SELECT h.bottleneck FROM dt_goulots h WHERE h.tenant_id=g.tenant_id AND h.point_id=g.point_id AND h.day<g.day ORDER BY h.day DESC LIMIT 1)
    ON CONFLICT DO NOTHING;
  UPDATE public.downtime_point_periods a SET bottleneck=true WHERE a.line_id IS NOT NULL
    AND (SELECT g.bottleneck FROM dt_goulots g WHERE g.tenant_id=a.tenant_id AND g.point_id=a.point_id AND g.day<=a.valid_from ORDER BY g.day DESC LIMIT 1);
END $resume$;

-- À partir de _from, le point suit _line, goulot ou non (_line NULL : il n'est plus suivi). Ce qui était écrit à partir de ce jour est remplacé.
DROP FUNCTION qerp_module_internal.dt_follow_point(uuid,uuid,uuid,date);
CREATE FUNCTION qerp_module_internal.dt_follow_point(_tenant uuid,_point uuid,_line uuid,_bottleneck boolean,_from date) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _last record; _goulot boolean := _line IS NOT NULL AND coalesce(_bottleneck,false);
BEGIN
  DELETE FROM public.downtime_point_periods WHERE tenant_id=_tenant AND point_id=_point AND valid_from>=_from;
  SELECT a.line_id,a.bottleneck INTO _last FROM public.downtime_point_periods a WHERE a.tenant_id=_tenant AND a.point_id=_point ORDER BY a.valid_from DESC LIMIT 1;
  IF NOT FOUND AND _line IS NOT NULL OR FOUND AND (_last.line_id IS DISTINCT FROM _line OR _last.bottleneck<>_goulot) THEN
    INSERT INTO public.downtime_point_periods(tenant_id,point_id,valid_from,line_id,bottleneck) VALUES (_tenant,_point,_from,_line,_goulot);
  END IF;
END $fn$;

SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_rebuild_point_periods()'::regprocedure,v.old,v.new) FROM (VALUES
  ('coalesce((m.snapshot->>''active'')::boolean,true) AS active,','coalesce((m.snapshot->>''active'')::boolean,true) AS active,(m.snapshot->>''bottleneck'')::boolean AS bottleneck,'),
  ('CASE WHEN h.active THEN h.line_id END,','CASE WHEN h.active THEN h.line_id END,h.bottleneck,'),
  ('INSERT INTO public.downtime_point_periods(tenant_id,point_id,valid_from,line_id)','INSERT INTO public.downtime_point_periods(tenant_id,point_id,valid_from,line_id,bottleneck)'),
  ('SELECT p.tenant_id,p.id,v.day,v.line_id FROM','SELECT p.tenant_id,p.id,v.day,v.line_id,v.line_id IS NOT NULL AND p.bottleneck FROM')) v(old,new);

DROP FUNCTION qerp_module_internal.dt_point_lines(uuid,uuid);
-- Affectations d'un ou de tous les points. Pas de SET : PostgreSQL doit pouvoir intégrer la fonction à la requête.
CREATE FUNCTION qerp_module_internal.dt_point_lines(_tenant uuid,_point uuid) RETURNS TABLE(point_id uuid,line_id uuid,bottleneck boolean,valid_from date,valid_to date)
LANGUAGE sql STABLE AS $fn$
  SELECT v.point_id,v.line_id,v.bottleneck,v.valid_from,v.valid_to FROM (
    SELECT a.point_id,a.line_id,a.bottleneck,a.valid_from,coalesce(lead(a.valid_from) OVER (PARTITION BY a.point_id ORDER BY a.valid_from)-1,'infinity') AS valid_to
    FROM public.downtime_point_periods a WHERE a.tenant_id=_tenant AND (_point IS NULL OR a.point_id=_point)) v WHERE v.line_id IS NOT NULL
$fn$;

-- Données de base : une seule date d'effet (line_from) pour la ligne et pour le goulot.
SELECT qerp_module_internal.patch_function('public.downtime_master(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('before_line uuid; before_active boolean;','before_line uuid; before_active boolean; before_bottleneck boolean; _bottleneck boolean;'),
  ('before_line := point.line_id; before_active := point.active;',
   'before_line := point.line_id; before_active := point.active; before_bottleneck := point.bottleneck; _bottleneck := coalesce((_data->>''bottleneck'')::boolean,false);'),
  ('IF NOT is_new AND _active AND before_line<>_line THEN','IF NOT is_new AND _active AND (before_line<>_line OR before_bottleneck<>_bottleneck) THEN'),
  ('Le changement de ligne ne peut pas être daté dans le futur','Le changement de ligne ou de goulot ne peut pas être daté dans le futur'),
  ('Ce point a déjà changé de ligne ou de suivi après cette date','Ce point a déjà changé de ligne, de goulot ou de suivi après cette date'),
  ('WHERE x.tenant_id=t AND x.point_id=_id AND x.status<>''CANCELLED'' AND (x.started_at AT TIME ZONE z.timezone)::date>=_since',
   'WHERE before_line<>_line AND x.tenant_id=t AND x.point_id=_id AND x.status<>''CANCELLED'' AND (x.started_at AT TIME ZONE z.timezone)::date>=_since'),
  ('dt_follow_point(t,_id,CASE WHEN _active THEN _line END,date ''0001-01-01'')','dt_follow_point(t,_id,CASE WHEN _active THEN _line END,_bottleneck,date ''0001-01-01'')'),
  ('dt_follow_point(t,_id,_line,CASE WHEN before_line<>_line THEN _since ELSE _today END)','dt_follow_point(t,_id,_line,_bottleneck,CASE WHEN before_line<>_line OR before_bottleneck<>_bottleneck THEN _since ELSE _today END)'),
  ('dt_follow_point(t,_id,NULL,_today+1)','dt_follow_point(t,_id,NULL,false,_today+1)')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Calcul. dt_opening rend aussi la plage sans preuve et dit si le point est goulot ce jour-là.
-- ───────────────────────────────────────────────────────────────────────────────
DO $opening$
DECLARE _def text := pg_get_functiondef('qerp_module_internal.dt_opening(uuid,date,date,uuid,uuid,uuid,uuid,timestamptz,integer)'::regprocedure); _pair text[];
BEGIN
  FOREACH _pair SLICE 1 IN ARRAY ARRAY[
    ['opening tstzmultirange, unknown integer)','opening tstzmultirange, unknown integer, bottleneck boolean, unproven tstzmultirange)'],
    ['SELECT p.id,w.line_id,w.day,w.shift_id,w.opening,
    qerp_module_internal.dt_minutes(w.opening-coalesce(stops.held,''{}''::tstzmultirange)
      -tstzmultirange(tstzrange(CASE WHEN proof.at<=lower(w.span)+make_interval(mins=>_grace) THEN lower(w.span) ELSE coalesce(proof.at,''infinity'') END,''infinity'',''[]'')))',
     'SELECT p.id,w.line_id,w.day,w.shift_id,w.opening,qerp_module_internal.dt_minutes(gap.unproven),a.bottleneck,gap.unproven'],
    ['c.confirmed_at<upper(w.span)) proof','c.confirmed_at<upper(w.span)) proof
  CROSS JOIN LATERAL (SELECT w.opening-coalesce(stops.held,''{}''::tstzmultirange)
      -tstzmultirange(tstzrange(CASE WHEN proof.at<=lower(w.span)+make_interval(mins=>_grace) THEN lower(w.span) ELSE coalesce(proof.at,''infinity'') END,''infinity'',''[]'')) AS unproven) gap']
  ] LOOP
    IF (length(_def)-length(replace(_def,_pair[1],'')))/length(_pair[1])<>1 THEN RAISE EXCEPTION 'V567 : dt_opening ne correspond pas à la définition attendue (%)',left(_pair[1],60); END IF;
    _def := replace(_def,_pair[1],_pair[2]);
  END LOOP;
  DROP FUNCTION qerp_module_internal.dt_opening(uuid,date,date,uuid,uuid,uuid,uuid,timestamptz,integer);
  EXECUTE _def;
END $opening$;

SELECT qerp_module_internal.patch_function('public.downtime_report(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('_grace integer; _exclude boolean;','_grace integer; _exclude boolean; _all boolean;'),
  ('coalesce(s.exclude_scheduled,true)
    INTO _threshold,_include,_grace,_exclude','coalesce(s.exclude_scheduled,true),coalesce(s.line_rule=''all_bottlenecks'',false)
    INTO _threshold,_include,_grace,_exclude,_all'),
  ('SELECT o.point_id,o.line_id,o.day,x.id AS stop_id,','SELECT o.point_id,o.line_id,o.day,o.shift_id,o.bottleneck,x.id AS stop_id,'),
  ('qerp_module_internal.dt_minutes(o.opening*tstzmultirange(tstzrange(g.from_at,coalesce(g.until_at,_now)))) AS minutes',
   'k.part,qerp_module_internal.dt_minutes(k.part) AS minutes'),
  ('n.stop_id=x.id AND n.from_at<_now OFFSET 0) g',
   'n.stop_id=x.id AND n.from_at<_now OFFSET 0) g
    CROSS JOIN LATERAL (SELECT o.opening*tstzmultirange(tstzrange(g.from_at,coalesce(g.until_at,_now))) AS part) k'),
  ('  -- Une ligne par point et par ligne tenue pendant la période',
   '  -- La ligne : on réunit ou on croise les périodes de ses goulots, quart par quart. Deux goulots arrêtés ensemble font une seule heure de ligne.
  line_points AS MATERIALIZED (
    SELECT v.line_id,v.day,v.shift_id,v.point_id,v.bottleneck,range_agg(v.opening) AS opening,range_agg(v.unproven) AS unproven,coalesce(range_agg(v.part),''{}'') AS held,
      range_agg(v.part) FILTER (WHERE v.kind=''unscheduled'') AS u,range_agg(v.part) FILTER (WHERE v.kind=''minor'') AS m,range_agg(v.part) FILTER (WHERE v.kind=''flow'') AS f
    FROM (SELECT o.line_id,o.day,o.shift_id,o.point_id,o.bottleneck,o.opening,o.unproven,NULL::tstzmultirange AS part,NULL::text AS kind FROM opened o
      UNION ALL SELECT l.line_id,l.day,l.shift_id,l.point_id,l.bottleneck,NULL,NULL,l.part,CASE WHEN l.minor THEN ''minor'' ELSE l.time_element END FROM losses l WHERE l.bottleneck) v
    GROUP BY 1,2,3,4,5),
  -- Une minute n''entre que dans une case : non planifié, puis micro-arrêt, puis flux, puis planifié.
  line_cells AS MATERIALIZED (
    SELECT w.line_id,qerp_module_internal.dt_minutes(w.opening) AS opening,CASE WHEN w.designated THEN 0 ELSE qerp_module_internal.dt_minutes(w.opening) END AS undesignated,
      -- Un quart sans aucun goulot désigné n''a pas de preuve : jamais 100 %.
      qerp_module_internal.dt_minutes(CASE WHEN NOT w.designated THEN w.opening WHEN _all THEN w.opening-w.stopped-w.running ELSE w.unproven-w.stopped END) AS unknown,
      qerp_module_internal.dt_minutes(w.stopped*w.u) AS unscheduled,qerp_module_internal.dt_minutes(w.stopped*w.m-w.u) AS minor,
      qerp_module_internal.dt_minutes(w.stopped*w.f-w.u-w.m) AS flow,qerp_module_internal.dt_minutes(w.stopped-w.u-w.m-w.f) AS scheduled
    FROM (SELECT p.line_id,p.day,p.shift_id,range_agg(p.opening) AS opening,bool_or(p.bottleneck) AS designated,
        coalesce(CASE WHEN _all THEN range_intersect_agg(p.held) FILTER (WHERE p.bottleneck) ELSE range_agg(p.held) FILTER (WHERE p.bottleneck) END,''{}'') AS stopped,
        coalesce(range_agg(p.opening-p.held-p.unproven) FILTER (WHERE p.bottleneck),''{}'') AS running,coalesce(range_agg(p.unproven) FILTER (WHERE p.bottleneck),''{}'') AS unproven,
        coalesce(range_agg(p.u),''{}'') AS u,coalesce(range_agg(p.m),''{}'') AS m,coalesce(range_agg(p.f),''{}'') AS f FROM line_points p GROUP BY 1,2,3) w),
  -- Une ligne par point et par ligne tenue pendant la période'),
  ('''exclude_scheduled'',_exclude),','''exclude_scheduled'',_exclude,''line_rule'',CASE WHEN _all THEN ''all_bottlenecks'' ELSE ''any_bottleneck'' END),
    -- Un seul point choisi ne dit rien de sa ligne.
    ''line_totals'',CASE WHEN _point IS NULL THEN (SELECT qerp_module_internal.dt_measures(sum(c.opening)::bigint,sum(c.unknown)::bigint,sum(c.scheduled)::bigint,sum(c.flow)::bigint,sum(c.minor)::bigint,sum(c.unscheduled)::bigint,_exclude) FROM line_cells c) END,
    ''lines'',CASE WHEN _point IS NOT NULL THEN ''[]''::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object(''id'',s.line_id,''code'',s.line_code,''name'',l.name,''site_code'',s.site_code,''undesignated'',m.undesignated,
          ''bottlenecks'',(SELECT coalesce(jsonb_agg(DISTINCT p.code ORDER BY p.code),''[]'') FROM qerp_module_internal.dt_point_lines(t,NULL) a JOIN public.downtime_points p ON p.tenant_id=t AND p.id=a.point_id
            WHERE a.bottleneck AND a.line_id=s.line_id AND greatest(a.valid_from,p.valid_from,_from)<=least(a.valid_to,coalesce(p.valid_to,''infinity''),_to)))||m.v ORDER BY s.site_code,s.line_code),''[]'')
        FROM (SELECT line_id,line_code,site_code,bool_or(active) AS active FROM scope GROUP BY 1,2,3) s JOIN public.downtime_lines l ON l.tenant_id=t AND l.id=s.line_id
        CROSS JOIN LATERAL (SELECT coalesce(sum(c.undesignated),0) AS undesignated,qerp_module_internal.dt_measures(sum(c.opening)::bigint,sum(c.unknown)::bigint,sum(c.scheduled)::bigint,sum(c.flow)::bigint,sum(c.minor)::bigint,sum(c.unscheduled)::bigint,_exclude) AS v
          FROM line_cells c WHERE c.line_id=s.line_id) m WHERE s.active OR (m.v->>''opening'')::integer>0) END,')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Relevé de quart et rapport officiel.
-- ───────────────────────────────────────────────────────────────────────────────
-- L'empreinte couvre les goulots : le chef n'approuve pas une ligne mesurée autrement que celle qu'il a lue.
SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_shift_sheet(uuid,uuid,date,uuid)'::regprocedure,v.old,v.new) FROM (VALUES
  ('''points'',report->''points'',','''points'',report->''points'',''line'',report->''lines''->0,'),
  ('place.breaks,report->''rules'',facts)','place.breaks,report->''rules'',facts,report->''lines''->0->''bottlenecks'')')) v(old,new);

-- Un quart approuvé avant V567 n'a pas de mesure de ligne : la ligne devient « non calculable », sans bloquer ni faire rouvrir.
SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_official(uuid,uuid,uuid,date,date)'::regprocedure,v.old,v.new) FROM (VALUES
  ('  causes AS MATERIALIZED (',
   '  line_cells AS MATERIALIZED (SELECT k.day,k.line_id,k.s->>''line_code'' AS code,k.s->>''line_name'' AS name,CASE WHEN jsonb_typeof(k.s->''line'')=''object'' THEN k.s->''line'' END AS m FROM kept k),
  line_sums AS MATERIALIZED (SELECT c.line_id,(array_agg(c.code ORDER BY c.day DESC))[1] AS code,(array_agg(c.name ORDER BY c.day DESC))[1] AS name,count(*) FILTER (WHERE c.m IS NULL) AS unmeasured,
      sum((c.m->>''undesignated'')::bigint) AS undesignated,
      qerp_module_internal.dt_official_measures(sum((c.m->>''required'')::bigint)::bigint,sum((c.m->>''retained'')::bigint)::bigint,sum((c.m->>''unknown'')::bigint)::bigint,sum((c.m->>''scheduled'')::bigint)::bigint,
        sum((c.m->>''flow'')::bigint)::bigint,sum((c.m->>''minor'')::bigint)::bigint)||CASE WHEN bool_or(c.m IS NULL) THEN ''{"coverage":null,"availability":null,"status":"unknown"}''::jsonb ELSE ''{}'' END AS m
    FROM line_cells c GROUP BY GROUPING SETS ((c.line_id),())),
  causes AS MATERIALIZED ('),
  ('      ''stops_total'',(SELECT count(*) FROM stops)',
   '      ''line_totals'',(SELECT v.m FROM line_sums v WHERE v.line_id IS NULL),
      ''lines'',(SELECT coalesce(jsonb_agg(jsonb_build_object(''id'',v.line_id,''code'',v.code,''name'',v.name,''unmeasured'',v.unmeasured,''undesignated'',coalesce(v.undesignated,0),
          ''bottlenecks'',(SELECT coalesce(jsonb_agg(DISTINCT b ORDER BY b),''[]'') FROM line_cells c CROSS JOIN LATERAL jsonb_array_elements_text(c.m->''bottlenecks'') b WHERE c.line_id=v.line_id))||v.m ORDER BY v.code),''[]'')
        FROM line_sums v WHERE v.line_id IS NOT NULL),
      ''stops_total'',(SELECT count(*) FROM stops)')) v(old,new);
SELECT qerp_module_internal.patch_function('public.downtime_official(text,jsonb)'::regprocedure,'v.content->''totals'' AS totals,','v.content->''totals'' AS totals,v.content->''line_totals'' AS line_totals,');

REVOKE ALL ON FUNCTION qerp_module_internal.dt_follow_point(uuid,uuid,uuid,boolean,date),qerp_module_internal.dt_point_lines(uuid,uuid),
  qerp_module_internal.dt_opening(uuid,date,date,uuid,uuid,uuid,uuid,timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Contrôle : une ligne suivie dont aucun point actif n'est goulot ne peut pas être mesurée.
SELECT qerp_module_internal.patch_function('public.downtime_stop(text,jsonb)'::regprocedure,'''lines_without_shift'',(SELECT',
  '''lines_without_bottleneck'',(SELECT coalesce(jsonb_agg(jsonb_build_object(''id'',l.id,''code'',l.code,''name'',l.name) ORDER BY l.code),''[]'') FROM public.downtime_lines l
        WHERE l.tenant_id=t AND EXISTS (SELECT 1 FROM public.downtime_points p WHERE p.tenant_id=t AND p.line_id=l.id AND p.active)
          AND NOT EXISTS (SELECT 1 FROM public.downtime_points p WHERE p.tenant_id=t AND p.line_id=l.id AND p.active AND p.bottleneck)),
      ''lines_without_shift'',(SELECT');
