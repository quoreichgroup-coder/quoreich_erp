-- V601 : Arrêts, alertes dans la cloche : arrêt resté ouvert, relevé de quart non reçu, relevé de quart à approuver.
-- Calculées toutes les dix minutes (API sur site, pg_cron dans le nuage). Une alerte se ferme seule quand la cause disparaît.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Une alerte sait d'où elle vient, quoi ouvrir, et de quoi composer son texte dans la langue du lecteur.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.erp_alerts
  ADD COLUMN source_key text CHECK (length(source_key) BETWEEN 1 AND 200),
  ADD COLUMN link text CHECK (link ~ '^/[a-z]' AND length(link)<=300),
  ADD COLUMN params jsonb CHECK (jsonb_typeof(params)='object');
-- Une cause ne donne qu'une alerte, même résolue à la main : elle ne revient pas dix minutes plus tard.
CREATE UNIQUE INDEX erp_alerts_source_key ON public.erp_alerts (tenant_id,source_key) WHERE source_key IS NOT NULL;

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Délais de la société. Vide : pas d'alerte. Un écran qui ne les envoie pas les laisse inchangés.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.downtime_settings
  ADD COLUMN alert_open_stop_hours integer DEFAULT 8 CHECK (alert_open_stop_hours BETWEEN 1 AND 8760),
  ADD COLUMN alert_shift_hours integer DEFAULT 4 CHECK (alert_shift_hours BETWEEN 1 AND 8760);

SELECT qerp_module_internal.patch_function('public.downtime_master(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('coalesce(s.publication_second_person,false) AS publication_second_person,',
   'coalesce(s.publication_second_person,false) AS publication_second_person,CASE WHEN s.tenant_id IS NULL THEN 8 ELSE s.alert_open_stop_hours END AS alert_open_stop_hours,CASE WHEN s.tenant_id IS NULL THEN 4 ELSE s.alert_shift_hours END AS alert_shift_hours,'),
  ('publication_second_person,oee_enabled,updated_by)','publication_second_person,alert_open_stop_hours,alert_shift_hours,oee_enabled,updated_by)'),
  ('setting.publication_second_person,false),',
   'setting.publication_second_person,false),CASE WHEN _data ? ''alert_open_stop_hours'' THEN nullif(_data->>''alert_open_stop_hours'','''')::integer WHEN setting.tenant_id IS NULL THEN 8 ELSE setting.alert_open_stop_hours END,CASE WHEN _data ? ''alert_shift_hours'' THEN nullif(_data->>''alert_shift_hours'','''')::integer WHEN setting.tenant_id IS NULL THEN 4 ELSE setting.alert_shift_hours END,'),
  ('publication_second_person=excluded.publication_second_person,',
   'publication_second_person=excluded.publication_second_person,alert_open_stop_hours=excluded.alert_open_stop_hours,alert_shift_hours=excluded.alert_shift_hours,')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Ce qui mérite une alerte maintenant, pour une société.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.dt_alerts(_tenant uuid)
RETURNS TABLE(source_key text,alert_type text,severity text,title text,message text,link text,params jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  WITH rule AS (SELECT CASE WHEN s.tenant_id IS NULL THEN 8 ELSE s.alert_open_stop_hours END AS stop_hours,CASE WHEN s.tenant_id IS NULL THEN 4 ELSE s.alert_shift_hours END AS shift_hours
    FROM (SELECT 1) k LEFT JOIN public.downtime_settings s ON s.tenant_id=_tenant),
  stops AS (
    SELECT x.id,x.number,p.code AS point,l.code AS line,x.started_at AT TIME ZONE z.timezone AS since
    FROM rule JOIN public.downtime_stops x ON x.tenant_id=_tenant AND x.status='OPEN' AND x.started_at<now()-make_interval(hours=>rule.stop_hours)
    JOIN public.downtime_points p ON p.tenant_id=_tenant AND p.id=x.point_id
    JOIN public.downtime_lines l ON l.tenant_id=_tenant AND l.id=p.line_id JOIN public.core_sites z ON z.tenant_id=_tenant AND z.id=l.site_id
    -- Un arrêt prévu dure ce qu'il doit durer : seul un arrêt non prévu inquiète.
    WHERE x.shutdown_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.downtime_stop_segments g JOIN public.downtime_reasons r ON r.tenant_id=_tenant AND r.id=g.reason_id
      WHERE g.tenant_id=_tenant AND g.stop_id=x.id AND r.time_element='scheduled')),
  shifts AS (
    -- Un relevé approuvé n'attend plus personne.
    SELECT r.id,r.acknowledged_at,extract(epoch FROM r.submitted_at)::bigint AS sent,l.code AS line,q.code AS shift,r.day,'/downtime/shifts?record='||to_char(r.day,'YYYY-MM-DD')||'_'||r.line_id||'_'||r.shift_id AS link
    FROM rule JOIN public.downtime_shift_records r ON r.tenant_id=_tenant AND r.status='SUBMITTED' AND r.submitted_at<now()-make_interval(hours=>rule.shift_hours)
    JOIN public.downtime_lines l ON l.tenant_id=_tenant AND l.id=r.line_id JOIN public.downtime_shifts q ON q.tenant_id=_tenant AND q.id=r.shift_id)
  SELECT 'downtime-stop:'||id,'downtime_stop_open','warning','Arrêt toujours ouvert : '||number,
    point||' ('||line||') est à l''arrêt depuis le '||to_char(since,'DD/MM/YYYY HH24:MI')||'. Saisissez la reprise ou complétez l''arrêt.',
    '/downtime/transactions?stop='||id,jsonb_build_object('number',number,'point',point,'line',line,'since',to_char(since,'YYYY-MM-DD"T"HH24:MI')) FROM stops
  UNION ALL
  -- La date de soumission fait partie de la clé : un relevé renvoyé puis soumis de nouveau alerte de nouveau.
  SELECT 'downtime-approve:'||id||':'||sent,'downtime_shift_to_approve','warning','Relevé de quart à approuver : '||line||' '||shift,
    'Le relevé du '||to_char(day,'DD/MM/YYYY')||' attend une approbation.',link,jsonb_build_object('line',line,'shift',shift,'day',day) FROM shifts
  UNION ALL
  SELECT 'downtime-receive:'||id||':'||sent,'downtime_shift_not_received','info','Passation non reçue : '||line||' '||shift,
    'Le relevé du '||to_char(day,'DD/MM/YYYY')||' n''a pas été reçu par l''équipe suivante.',link,jsonb_build_object('line',line,'shift',shift,'day',day) FROM shifts WHERE acknowledged_at IS NULL
$fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.dt_alerts(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. Passage régulier : ouvre les alertes nouvelles, ferme celles dont la cause a disparu.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_jobs.downtime_alert_tick() RETURNS TABLE(tenant_id uuid,opened integer,closed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
#variable_conflict use_column
DECLARE company uuid; added integer; ended integer;
BEGIN
  FOR company IN SELECT m.tenant_id FROM public.tenant_modules m WHERE m.module_name='Downtime' AND m.status='active' ORDER BY 1 LOOP
    INSERT INTO public.erp_alerts(tenant_id,module,alert_type,severity,title,message,action_required,source_key,link,params)
    SELECT company,'Downtime',w.alert_type,w.severity,w.title,w.message,true,w.source_key,w.link,w.params FROM qerp_module_internal.dt_alerts(company) w
    -- Fermée par une personne, elle le reste ; fermée par le système, elle revient si la cause revient.
    ON CONFLICT (tenant_id,source_key) WHERE source_key IS NOT NULL DO UPDATE SET is_resolved=false,resolved_at=NULL,resolved_by=NULL,read_at=NULL,created_at=now()
      WHERE erp_alerts.is_resolved AND erp_alerts.resolved_by='system';
    GET DIAGNOSTICS added=ROW_COUNT;
    UPDATE public.erp_alerts a SET is_resolved=true,resolved_at=now(),resolved_by='system'
     WHERE a.tenant_id=company AND a.module='Downtime' AND a.source_key LIKE 'downtime-%' AND NOT a.is_resolved
       AND NOT EXISTS (SELECT 1 FROM qerp_module_internal.dt_alerts(company) w WHERE w.source_key=a.source_key);
    GET DIAGNOSTICS ended=ROW_COUNT;
    RETURN QUERY SELECT company,added,ended;
  END LOOP;
END $fn$;
REVOKE ALL ON FUNCTION qerp_jobs.downtime_alert_tick() FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qerp_api') THEN GRANT EXECUTE ON FUNCTION qerp_jobs.downtime_alert_tick() TO qerp_api; END IF;
END $$;
