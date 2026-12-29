-- V569 : Arrêts, lot E : Performance, Qualité et TRS, à partir des confirmations de Production (V557).
-- 1. Réglage de la société, arrêté au départ.
-- 2. dt_oee : les taux par point, ligne et jour, et ce qui empêche de les donner. On additionne des minutes prévues, jamais des pourcentages.
-- 3. downtime_report rend le bloc `oee` seulement si l'écran le demande (with_oee) : le relevé approuvé et le rapport officiel ne le lisent pas.
-- Lecture seule de Production, aucune de ses fonctions n'est modifiée.

ALTER TABLE public.downtime_settings ADD COLUMN oee_enabled boolean NOT NULL DEFAULT false;

SELECT qerp_module_internal.patch_function('public.downtime_master(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('coalesce(s.publication_second_person,false) AS publication_second_person,','coalesce(s.publication_second_person,false) AS publication_second_person,coalesce(s.oee_enabled,false) AS oee_enabled,'),
  -- Sans heures obligatoires en Production, le TRS restera souvent incomplet : l'écran des règles le rappelle.
  ('      ''sites'',(SELECT coalesce(','      ''oee_source'',jsonb_build_object(''production'',public.company_module_active(''Production''),''times_required'',(qerp_module_internal.pp_exec_settings(t)).confirmation_times_required),
      ''sites'',(SELECT coalesce('),
  ('long_stop_hours,publication_second_person,updated_by)','long_stop_hours,publication_second_person,oee_enabled,updated_by)'),
  ('setting.publication_second_person,false),actor)','setting.publication_second_person,false),coalesce((_data->>''oee_enabled'')::boolean,setting.oee_enabled,false),actor)'),
  ('publication_second_person=excluded.publication_second_person,','publication_second_person=excluded.publication_second_person,oee_enabled=excluded.oee_enabled,')) v(old,new);

-- Les trois taux d'un point, d'une ligne, d'un jour ou d'un total. _blocked : ce qui empêche déjà le calcul (goulots, poste partagé).
CREATE FUNCTION qerp_module_internal.dt_oee_rates(_required bigint,_retained bigint,_unknown bigint,_planned numeric,_good numeric,_without_times bigint,_no_rate bigint,_blocked text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object('status',s.status,'required',v.required,'net',v.net,'planned',round(v.planned,2),'good',round(v.good,2),'without_times',coalesce(_without_times,0),'no_rate',coalesce(_no_rate,0),
    'performance',CASE WHEN s.status='ok' THEN round(v.planned*100/v.net,2) END,
    'quality',CASE WHEN s.status='ok' THEN round(v.good*100/v.planned,2) END,
    'oee',CASE WHEN s.status='ok' THEN round(v.good*100/v.required,2) END)
  FROM (SELECT coalesce(_required,0) AS required,coalesce(_required-_retained-_unknown,0) AS net,coalesce(_planned,0) AS planned,coalesce(_good,0) AS good) v
  CROSS JOIN LATERAL (SELECT CASE WHEN v.required=0 THEN 'no_required' WHEN _blocked IS NOT NULL THEN _blocked WHEN coalesce(_unknown,0)>0 THEN 'unproven' WHEN coalesce(_without_times,0)>0 THEN 'without_times'
    WHEN coalesce(_no_rate,0)>0 THEN 'no_rate' WHEN v.planned=0 THEN 'no_confirmation' WHEN v.net<=0 THEN 'no_net_time' ELSE 'ok' END AS status) s
$fn$;

-- Un total n'est donné que si chacune de ses parts l'est ; sinon il rend un des empêchements et le nombre de parts calculables.
CREATE FUNCTION qerp_module_internal.dt_oee_sum(_parts jsonb[]) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  SELECT qerp_module_internal.dt_oee_rates(sum((p->>'required')::bigint)::bigint,sum((p->>'required')::bigint-(p->>'net')::bigint)::bigint,0,sum((p->>'planned')::numeric),sum((p->>'good')::numeric),
      sum((p->>'without_times')::bigint)::bigint,sum((p->>'no_rate')::bigint)::bigint,min(p->>'status') FILTER (WHERE p->>'status'<>'ok'))
    ||jsonb_build_object('computable',count(*) FILTER (WHERE p->>'status'='ok'),'parts',count(*))
  FROM unnest(_parts) p WHERE p->>'status'<>'no_required'
$fn$;

-- _report : le rapport déjà calculé, avec ses minutes par point, ligne et jour (oee_cells). Le temps requis est donc le même que celui de la disponibilité affichée.
CREATE FUNCTION qerp_module_internal.dt_oee(_tenant uuid,_from date,_to date,_point uuid,_shift uuid,_now timestamptz,_report jsonb,_sees_orders boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  WITH cells AS MATERIALIZED (
    SELECT c.point_id,c.line_id,c.day,c.opening-x.out AS required,coalesce(c.unscheduled,0)+coalesce(c.scheduled,0)+coalesce(c.flow,0)-x.out AS retained,c.unknown
    FROM jsonb_to_recordset(_report->'oee_cells') AS c(point_id uuid,line_id uuid,day date,opening bigint,unknown bigint,scheduled bigint,flow bigint,unscheduled bigint)
    CROSS JOIN LATERAL (SELECT CASE WHEN (_report->'rules'->>'exclude_scheduled')::boolean THEN coalesce(c.scheduled,0)+coalesce(c.flow,0) ELSE 0 END AS out) x),
  points AS MATERIALIZED (
    SELECT p.id,x.line_id,p.code,x.line_code,p.work_center_id,z.timezone FROM jsonb_to_recordset(_report->'points') AS x(id uuid,line_id uuid,line_code text)
    JOIN public.downtime_points p ON p.tenant_id=_tenant AND p.id=x.id JOIN public.downtime_lines l ON l.tenant_id=_tenant AND l.id=x.line_id JOIN public.core_sites z ON z.tenant_id=_tenant AND z.id=l.site_id),
  -- Jours où le point suit la ligne pendant la période.
  followed AS MATERIALIZED (
    SELECT p.*,d.first_day,d.last_day,tstzrange(d.first_day::timestamp AT TIME ZONE p.timezone,least((d.last_day+1)::timestamp AT TIME ZONE p.timezone,_now)) AS span FROM points p JOIN qerp_module_internal.dt_point_lines(_tenant,_point) a ON a.point_id=p.id AND a.line_id=p.line_id
    JOIN public.downtime_points o ON o.tenant_id=_tenant AND o.id=p.id
    CROSS JOIN LATERAL (SELECT greatest(_from,a.valid_from,o.valid_from) AS first_day,least(_to,a.valid_to,coalesce(o.valid_to,'infinity')) AS last_day) d WHERE d.first_day<=d.last_day AND d.first_day::timestamp AT TIME ZONE p.timezone<_now),
  -- Tous les quarts, même hors du filtre et un jour autour : une confirmation à cheval doit retrouver chacune de ses parts. Une heure couverte par deux quarts reste au premier.
  windows AS MATERIALIZED (
    SELECT l.line_id,w.day,w.shift_id,tstzrange(greatest(lower(w.span),w.counted_until),least(upper(w.span),_now)) AS span FROM (SELECT DISTINCT line_id,timezone FROM points) l
    CROSS JOIN LATERAL (SELECT v.*,max(upper(v.span)) OVER (ORDER BY lower(v.span),upper(v.span),v.shift_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS counted_until
      FROM qerp_module_internal.dt_shift_windows(_tenant,l.line_id,(_from-1)::timestamp AT TIME ZONE l.timezone,(_to+2)::timestamp AT TIME ZONE l.timezone) v) w
    WHERE greatest(lower(w.span),w.counted_until)<least(upper(w.span),_now)),
  -- Une confirmation cite un poste, pas une machine : deux points suivis en même temps sur ce poste ne se partagent pas ses pièces.
  shared AS MATERIALIZED (
    SELECT DISTINCT f.id FROM followed f JOIN public.downtime_points o ON o.tenant_id=_tenant AND o.work_center_id=f.work_center_id AND o.id<>f.id
    JOIN qerp_module_internal.dt_point_lines(_tenant,NULL) a ON a.point_id=o.id
    WHERE greatest(a.valid_from,o.valid_from,f.first_day)<=least(a.valid_to,coalesce(o.valid_to,'infinity'),f.last_day)),
  facts AS MATERIALIZED (
    SELECT w.work_center_id,c.*,tstzrange(c.started_at,c.ended_at) AS span,extract(epoch FROM c.ended_at-c.started_at) AS seconds,c.yield_quantity+c.scrap_quantity AS pieces,coalesce(c.run_minutes,0)<=0 AS no_rate,
      coalesce(c.run_minutes,0)*(c.yield_quantity+c.scrap_quantity)/c.order_quantity AS planned,coalesce(c.run_minutes,0)*c.yield_quantity/c.order_quantity AS good
    FROM (SELECT DISTINCT work_center_id,timezone FROM points) w
    CROSS JOIN LATERAL qerp_module_internal.pp_confirmation_facts(_tenant,w.work_center_id,_from::timestamp AT TIME ZONE w.timezone,(_to+2)::timestamp AT TIME ZONE w.timezone) c
    WHERE c.yield_quantity+c.scrap_quantity>0),
  -- Jours de quart que la confirmation peut toucher : la recherche se fait alors par égalité, et reste rapide sur un an.
  spread AS MATERIALIZED (
    SELECT f.id AS point_id,f.line_id,f.first_day,f.last_day,f.span AS followed_span,c.confirmation_id,c.span,c.seconds,g::date AS day
    FROM followed f JOIN facts c ON c.work_center_id=f.work_center_id
    CROSS JOIN LATERAL generate_series((c.started_at AT TIME ZONE f.timezone)::date-1,(c.ended_at AT TIME ZONE f.timezone)::date,interval '1 day') g),
  -- Part de chaque confirmation dans chaque quart, au prorata de sa durée. covered : secondes en quart pendant que le point est suivi.
  shares AS MATERIALIZED (
    SELECT s.point_id,s.line_id,w.day,w.shift_id,s.confirmation_id,extract(epoch FROM upper(w.span*s.span)-lower(w.span*s.span))/s.seconds AS part,
      coalesce(extract(epoch FROM upper(w.span*s.span*s.followed_span)-lower(w.span*s.span*s.followed_span)),0) AS covered,
      w.day BETWEEN s.first_day AND s.last_day AND (_shift IS NULL OR w.shift_id=_shift) AS counted
    FROM spread s JOIN windows w ON w.line_id=s.line_id AND w.day=s.day AND w.span && s.span),
  made AS MATERIALIZED (
    SELECT s.point_id,s.line_id,s.day,sum(c.planned*s.part) AS planned,sum(c.good*s.part) AS good,count(DISTINCT c.confirmation_id) FILTER (WHERE c.no_rate) AS no_rate
    FROM shares s JOIN facts c USING (confirmation_id) WHERE s.counted GROUP BY 1,2,3),
  -- Confirmations sans heures, par jour. Même définition que pp_confirmations_without_times (V557), lue en une fois : l'appeler par point et par jour coûtait dix secondes sur un mois.
  untimed AS MATERIALIZED (
    SELECT f.id AS point_id,f.line_id,c.confirmation_date AS day,count(*) AS total FROM followed f JOIN public.production_order_operations o ON o.tenant_id=_tenant AND o.work_center_id=f.work_center_id
    JOIN public.production_order_confirmations c ON c.tenant_id=_tenant AND c.operation_id=o.id AND c.confirmation_date BETWEEN f.first_day AND f.last_day
    WHERE c.started_at IS NULL AND NOT c.reversed AND c.reversal_of IS NULL AND c.yield_quantity+c.scrap_quantity+c.minutes>0 GROUP BY 1,2,3),
  rated AS MATERIALIZED (
    SELECT p.id,p.line_id,p.code,p.line_code,u.total AS without_times,shared.id IS NOT NULL AS is_shared,
      qerp_module_internal.dt_oee_rates(c.required,c.retained,c.unknown,m.planned,m.good,u.total,m.no_rate,CASE WHEN shared.id IS NOT NULL THEN 'shared' END) AS v
    FROM points p LEFT JOIN (SELECT point_id,line_id,sum(total)::bigint AS total FROM untimed GROUP BY 1,2) u ON u.point_id=p.id AND u.line_id=p.line_id LEFT JOIN shared ON shared.id=p.id
    LEFT JOIN (SELECT point_id,line_id,sum(required)::bigint AS required,sum(retained)::bigint AS retained,sum(unknown)::bigint AS unknown FROM cells GROUP BY 1,2) c ON c.point_id=p.id AND c.line_id=p.line_id
    LEFT JOIN (SELECT point_id,line_id,sum(planned) AS planned,sum(good) AS good,sum(no_rate)::bigint AS no_rate FROM made GROUP BY 1,2) m ON m.point_id=p.id AND m.line_id=p.line_id),
  -- La ligne est lue par son seul goulot : additionner deux machines qui font les mêmes pièces les compterait deux fois.
  lines AS MATERIALIZED (
    SELECT l.id,r.id AS point_id,b.blocked,CASE WHEN b.blocked IS NULL THEN r.v ELSE qerp_module_internal.dt_oee_rates(l.required,l.retained,l.unknown,0,0,0,0,b.blocked) END AS v
    FROM jsonb_to_recordset(_report->'lines') AS l(id uuid,bottlenecks jsonb,undesignated bigint,required bigint,retained bigint,unknown bigint)
    LEFT JOIN rated r ON r.line_id=l.id AND jsonb_array_length(l.bottlenecks)=1 AND r.code=l.bottlenecks->>0
    CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_array_length(l.bottlenecks)>1 THEN 'several_bottlenecks' WHEN r.id IS NULL OR l.undesignated>0 THEN 'no_bottleneck' END AS blocked) b),
  -- Ce que l'on totalise : les lignes, ou le seul point choisi.
  units AS MATERIALIZED (SELECT l.point_id,l.id AS line_id,l.blocked,l.v FROM lines l UNION ALL SELECT r.id,r.line_id,CASE WHEN r.is_shared THEN 'shared' END,r.v FROM rated r WHERE _point IS NOT NULL),
  days AS MATERIALIZED (
    SELECT c.day,qerp_module_internal.dt_oee_sum(array_agg(qerp_module_internal.dt_oee_rates(c.required,c.retained,c.unknown,m.planned,m.good,n.total,m.no_rate,coalesce(u.blocked,CASE WHEN shared.id IS NOT NULL THEN 'shared' END)))) AS v
    FROM units u JOIN rated r ON r.line_id=u.line_id AND (r.id=u.point_id OR u.point_id IS NULL) JOIN cells c ON c.point_id=r.id AND c.line_id=r.line_id
    LEFT JOIN shared ON shared.id=r.id LEFT JOIN made m ON m.point_id=c.point_id AND m.line_id=c.line_id AND m.day=c.day
    LEFT JOIN untimed n ON n.point_id=c.point_id AND n.line_id=c.line_id AND n.day=c.day
    GROUP BY c.day),
  -- À corriger : le poste, et l'ordre pour qui peut lire la Production.
  issues AS MATERIALIZED (
    SELECT 1 AS rank,'without_times' AS kind,r.id AS point_id,r.code,r.line_code,r.without_times AS count,NULL::numeric AS minutes,NULL::uuid AS confirmation_id,NULL::text AS timezone FROM rated r WHERE r.without_times>0
    UNION ALL SELECT 2,'shared',r.id,r.code,r.line_code,NULL,NULL,NULL,NULL FROM rated r WHERE r.is_shared
    UNION ALL SELECT 3,'no_rate',p.id,p.code,p.line_code,NULL,NULL,c.confirmation_id,p.timezone FROM (SELECT DISTINCT point_id,line_id,confirmation_id FROM shares WHERE counted) s
      JOIN facts c USING (confirmation_id) JOIN points p ON p.id=s.point_id AND p.line_id=s.line_id WHERE c.no_rate
    UNION ALL SELECT 4,'off_shift',p.id,p.code,p.line_code,NULL,round(o.seconds/60),o.confirmation_id,p.timezone FROM (
        SELECT x.point_id,x.line_id,x.confirmation_id,sum(x.seconds) AS seconds FROM (
          SELECT f.id AS point_id,f.line_id,c.confirmation_id,extract(epoch FROM upper(c.span*f.span)-lower(c.span*f.span)) AS seconds FROM followed f JOIN facts c ON c.work_center_id=f.work_center_id AND c.span && f.span
          UNION ALL SELECT s.point_id,s.line_id,s.confirmation_id,-s.covered FROM shares s) x GROUP BY 1,2,3) o
      JOIN points p ON p.id=o.point_id AND p.line_id=o.line_id WHERE o.seconds>=60
    UNION ALL SELECT 5,'over_100',r.id,r.code,r.line_code,NULL,NULL,NULL,NULL FROM rated r WHERE (r.v->>'performance')::numeric>100)
  SELECT jsonb_build_object('basis',CASE WHEN _point IS NULL THEN 'lines' ELSE 'point' END,
    'totals',(SELECT qerp_module_internal.dt_oee_sum(array_agg(u.v)) FROM units u),
    'points',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'line_id',r.line_id)||r.v ORDER BY r.line_code,r.code),'[]') FROM rated r),
    'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id)||l.v),'[]') FROM lines l),
    'days',(SELECT coalesce(jsonb_agg(jsonb_build_object('day',d.day)||d.v ORDER BY d.day),'[]') FROM days d),
    'issues_total',(SELECT count(*) FROM issues),
    'issues',(SELECT coalesce(jsonb_agg(jsonb_build_object('kind',i.kind,'point_id',i.point_id,'point_code',i.code,'line_code',i.line_code,'count',i.count,'minutes',i.minutes,'confirmation_id',i.confirmation_id,
          'started',qerp_module_internal.dt_local(c.started_at,i.timezone),'ended',qerp_module_internal.dt_local(c.ended_at,i.timezone))
          ||CASE WHEN _sees_orders AND c.order_id IS NOT NULL THEN jsonb_build_object('order_id',c.order_id,'order_number',c.order_number) ELSE '{}' END ORDER BY i.rank,c.started_at DESC,i.line_code,i.code),'[]')
      FROM (SELECT x.*,row_number() OVER (ORDER BY x.rank) AS position FROM issues x) i LEFT JOIN facts c ON c.confirmation_id=i.confirmation_id WHERE i.position<=200))
$fn$;

SELECT qerp_module_internal.patch_function('public.downtime_report(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('_exclude boolean; _all boolean;','_exclude boolean; _all boolean; _oee boolean;'),
  ('coalesce(s.line_rule=''all_bottlenecks'',false)
    INTO _threshold,_include,_grace,_exclude,_all','coalesce(s.line_rule=''all_bottlenecks'',false),_action=''summary'' AND _data->>''with_oee''=''true'' AND coalesce(s.oee_enabled,false)
    INTO _threshold,_include,_grace,_exclude,_all,_oee'),
  ('  WITH opened AS MATERIALIZED (','  _oee := _oee AND public.company_module_active(''Production'');

  WITH opened AS MATERIALIZED ('),
  ('    -- Un seul point choisi ne dit rien de sa ligne.','    ''oee_cells'',CASE WHEN _oee THEN (SELECT coalesce(jsonb_agg(to_jsonb(c)-''minor''),''[]'') FROM cells c) END,
    -- Un seul point choisi ne dit rien de sa ligne.'),
  ('  RETURN result||jsonb_build_object(','  IF _oee THEN result := result||jsonb_build_object(''oee'',qerp_module_internal.dt_oee(t,_from,_to,_point,_shift,_now,result,public.has_permission(actor,''production.read''))); END IF;
  RETURN (result-''oee_cells'')||jsonb_build_object(')) v(old,new);

REVOKE ALL ON FUNCTION qerp_module_internal.dt_oee_rates(bigint,bigint,bigint,numeric,numeric,bigint,bigint,text),qerp_module_internal.dt_oee_sum(jsonb[]),
  qerp_module_internal.dt_oee(uuid,date,date,uuid,uuid,timestamptz,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
