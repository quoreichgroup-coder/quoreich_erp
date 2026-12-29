-- V566 : Arrêts, lot C, seconde partie : rapport officiel. Bâti seulement sur les photographies des quarts approuvés, jamais sur un arrêt vivant.
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order)
VALUES ('downtime_report','Downtime','Rapport officiel des arrêts','RAR-','RAR-YYYY-#####','yearly',91);

-- Un rapport : un site, une ligne facultative, une période. Ses versions gardent chacune leur contenu.
CREATE TABLE public.downtime_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  number text NOT NULL,
  site_id uuid NOT NULL, line_id uuid,
  from_day date NOT NULL, to_day date NOT NULL CHECK (to_day>=from_day),
  status text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('PUBLISHED','WITHDRAWN')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  withdrawn_by uuid, withdrawn_at timestamptz, withdraw_reason text CHECK (length(withdraw_reason)<=500),
  UNIQUE (tenant_id,id), CONSTRAINT downtime_reports_number UNIQUE (tenant_id,number),
  CHECK ((status='WITHDRAWN')=(withdrawn_at IS NOT NULL AND withdrawn_by IS NOT NULL AND withdraw_reason IS NOT NULL)),
  FOREIGN KEY (tenant_id,site_id) REFERENCES public.core_sites(tenant_id,id),
  FOREIGN KEY (tenant_id,line_id) REFERENCES public.downtime_lines(tenant_id,id)
);
-- Un seul rapport en vigueur par périmètre et période ; un rapport retiré laisse la place.
CREATE UNIQUE INDEX downtime_reports_scope ON public.downtime_reports(tenant_id,site_id,coalesce(line_id,'00000000-0000-0000-0000-000000000000'),from_day,to_day) WHERE status='PUBLISHED';

CREATE TABLE public.downtime_report_versions (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  report_id uuid NOT NULL,
  version integer NOT NULL CHECK (version>0),
  content jsonb NOT NULL,
  reason text CHECK (length(reason)<=500), -- pourquoi une nouvelle version
  published_by uuid NOT NULL, published_name text, published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,report_id,version), CHECK (version=1 OR reason IS NOT NULL),
  FOREIGN KEY (tenant_id,report_id) REFERENCES public.downtime_reports(tenant_id,id) ON DELETE CASCADE
);

-- Les quarts d'une version, chacun à la révision lue. C'est ce qui dit, plus tard, que le rapport est à réviser.
CREATE TABLE public.downtime_report_shifts (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  report_id uuid NOT NULL, version integer NOT NULL,
  record_id uuid NOT NULL, revision integer NOT NULL,
  PRIMARY KEY (tenant_id,report_id,version,record_id),
  FOREIGN KEY (tenant_id,report_id) REFERENCES public.downtime_reports(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,report_id,version) REFERENCES public.downtime_report_versions(tenant_id,report_id,version) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,record_id) REFERENCES public.downtime_shift_records(tenant_id,id),
  FOREIGN KEY (tenant_id,record_id,revision) REFERENCES public.downtime_shift_revisions(tenant_id,record_id,revision)
);
CREATE INDEX downtime_report_shifts_record ON public.downtime_report_shifts(tenant_id,record_id);

DO $close$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['downtime_reports','downtime_report_versions','downtime_report_shifts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))',t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Downtime'')))',t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Downtime''))) WITH CHECK ((SELECT public.company_module_active(''Downtime'')))',t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))',t);
  END LOOP;
END $close$;
CREATE CONSTRAINT TRIGGER trg_dt_signal AFTER INSERT OR UPDATE ON public.downtime_reports DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.dt_signal();

-- Somme de quarts figés. Chaque quart garde la règle de son approbation : on additionne ses minutes requises et retenues, jamais on ne les recalcule.
-- Avec du temps sans preuve, aucun chiffre unique et aucune fourchette : un rapport officiel n'estime pas.
CREATE FUNCTION qerp_module_internal.dt_official_measures(_required bigint,_retained bigint,_unknown bigint,_scheduled bigint,_flow bigint,_minor bigint) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object('required',coalesce(_required,0),'retained',coalesce(_retained,0),'unknown',coalesce(_unknown,0),'scheduled',coalesce(_scheduled,0),'flow',coalesce(_flow,0),'minor',coalesce(_minor,0),
    'coverage',CASE WHEN _required>0 THEN trunc((_required-_unknown)*100.0/_required,2) END,
    'availability',CASE WHEN _required>0 AND _unknown=0 THEN round((_required-_retained)*100.0/_required,2) END,'availability_low',NULL,'availability_high',NULL,
    'status',CASE WHEN coalesce(_required,0)=0 THEN 'no_required' WHEN _unknown>0 THEN 'unknown' ELSE 'ok' END)
$fn$;

-- Le rapport qu'on publierait maintenant : son contenu, ses quarts, et ce qui l'empêche. L'aperçu et la publication lisent cette seule fonction.
CREATE FUNCTION qerp_module_internal.dt_official(_tenant uuid,_site uuid,_line uuid,_from date,_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
DECLARE tz text; result jsonb;
BEGIN
  SELECT z.timezone INTO tz FROM public.core_sites z WHERE z.tenant_id=_tenant AND z.id=_site;
  WITH lines AS MATERIALIZED (SELECT l.id,l.code,l.name FROM public.downtime_lines l WHERE l.tenant_id=_tenant AND l.site_id=_site AND (_line IS NULL OR l.id=_line)),
  tracked AS MATERIALIZED (SELECT a.line_id,greatest(a.valid_from,p.valid_from,_from) AS first_day,least(a.valid_to,coalesce(p.valid_to,'infinity'),_to) AS last_day
    FROM qerp_module_internal.dt_point_lines(_tenant,NULL) a JOIN public.downtime_points p ON p.tenant_id=_tenant AND p.id=a.point_id
    WHERE a.line_id IN (SELECT id FROM lines) AND greatest(a.valid_from,p.valid_from,_from)<=least(a.valid_to,coalesce(p.valid_to,'infinity'),_to)),
  windows AS MATERIALIZED (SELECT l.id AS line_id,w.shift_id,w.code,w.day,w.span FROM lines l
    CROSS JOIN LATERAL qerp_module_internal.dt_shift_windows(_tenant,l.id,_from::timestamp AT TIME ZONE tz,(_to+1)::timestamp AT TIME ZONE tz) w WHERE w.day BETWEEN _from AND _to),
  -- Attendu : un quart réel d'une ligne qui suit au moins un point ce jour-là.
  expected AS MATERIALIZED (SELECT * FROM windows w WHERE EXISTS (SELECT 1 FROM tracked k WHERE k.line_id=w.line_id AND w.day BETWEEN k.first_day AND k.last_day)),
  kept AS MATERIALIZED (SELECT r.id AS record_id,r.revision,r.line_id,r.day,r.shift_id,f.snapshot AS s,f.approved_by FROM public.downtime_shift_records r
    JOIN public.downtime_shift_revisions f ON f.tenant_id=_tenant AND f.record_id=r.id AND f.revision=r.revision
    WHERE r.tenant_id=_tenant AND r.status='APPROVED' AND r.day BETWEEN _from AND _to AND r.line_id IN (SELECT id FROM lines)),
  cells AS MATERIALIZED (SELECT k.record_id,k.day,k.line_id,(p->>'id')::uuid AS point_id,p->>'code' AS code,p->>'name' AS name,p->>'line_code' AS line_code,
      (p->>'required')::bigint AS required,(p->>'retained')::bigint AS retained,(p->>'unknown')::bigint AS unknown,(p->>'scheduled')::bigint AS scheduled,(p->>'flow')::bigint AS flow,(p->>'minor')::bigint AS minor
    FROM kept k CROSS JOIN LATERAL jsonb_array_elements(k.s->'points') p),
  causes AS MATERIALIZED (SELECT k.day,k.line_id,c->>'reason_id' AS reason_id,c->>'code' AS code,c->>'name' AS name,c->>'category' AS category,c->>'time_element' AS time_element,
      (c->>'minutes')::bigint AS minutes,(c->>'minor_minutes')::bigint AS minor_minutes,c->'stop_ids' AS stop_ids
    FROM kept k CROSS JOIN LATERAL jsonb_array_elements(coalesce(k.s->'causes','[]')) c),
  cited AS MATERIALIZED (SELECT DISTINCT c.line_id,i::uuid AS id FROM causes c CROSS JOIN LATERAL jsonb_array_elements_text(c.stop_ids) i),
  stops AS MATERIALIZED (SELECT DISTINCT x.id,x.number,x.point_id,p.code AS point_code,x.status,x.started_at,x.ended_at FROM cited c JOIN public.downtime_stops x ON x.tenant_id=_tenant AND x.id=c.id
    JOIN public.downtime_points p ON p.tenant_id=_tenant AND p.id=x.point_id),
  missing AS MATERIALIZED (SELECT e.day,e.line_id,e.shift_id,e.code AS shift_code,l.code AS line_code,coalesce(r.status,'OPEN') AS status FROM expected e JOIN lines l ON l.id=e.line_id
    LEFT JOIN public.downtime_shift_records r ON r.tenant_id=_tenant AND r.line_id=e.line_id AND r.day=e.day AND r.shift_id=e.shift_id WHERE r.status IS DISTINCT FROM 'APPROVED'),
  -- Un quart approuvé que les données de base ont remplacé depuis : son temps serait compté avec celui du nouveau.
  replaced AS MATERIALIZED (SELECT k.day,k.line_id,k.shift_id,k.s->>'shift_code' AS shift_code,k.s->>'line_code' AS line_code FROM kept k
    -- NOT IN : une table de hachage, quelle que soit l'estimation ; la jointure en boucle prenait cinq secondes sur un an.
    WHERE (k.line_id,k.day,k.shift_id) NOT IN (SELECT e.line_id,e.day,e.shift_id FROM expected e)
      AND EXISTS (SELECT 1 FROM expected e WHERE e.line_id=k.line_id AND e.span && tstzrange((k.s->>'from_at')::timestamptz,(k.s->>'until_at')::timestamptz)))
  SELECT jsonb_build_object(
    'content',jsonb_build_object('timezone',tz,
      'totals',(SELECT qerp_module_internal.dt_official_measures(sum(required)::bigint,sum(retained)::bigint,sum(unknown)::bigint,sum(scheduled)::bigint,sum(flow)::bigint,sum(minor)::bigint) FROM cells),
      'stops_total',(SELECT count(*) FROM stops),'shifts_total',(SELECT count(*) FROM kept),
      'points',(SELECT coalesce(jsonb_agg(to_jsonb(v)-'m'||v.m ORDER BY v.line_code,v.code),'[]') FROM (
        SELECT c.point_id AS id,c.line_id,(array_agg(c.code ORDER BY c.day DESC))[1] AS code,(array_agg(c.name ORDER BY c.day DESC))[1] AS name,(array_agg(c.line_code ORDER BY c.day DESC))[1] AS line_code,
          (SELECT count(*) FROM cited i JOIN stops x ON x.id=i.id WHERE i.line_id=c.line_id AND x.point_id=c.point_id) AS stops,
          qerp_module_internal.dt_official_measures(sum(required)::bigint,sum(retained)::bigint,sum(unknown)::bigint,sum(scheduled)::bigint,sum(flow)::bigint,sum(minor)::bigint) AS m
        FROM cells c GROUP BY c.point_id,c.line_id) v),
      'days',(SELECT coalesce(jsonb_agg(jsonb_build_object('day',v.day)||v.m ORDER BY v.day),'[]') FROM (
        SELECT day,qerp_module_internal.dt_official_measures(sum(required)::bigint,sum(retained)::bigint,sum(unknown)::bigint,sum(scheduled)::bigint,sum(flow)::bigint,sum(minor)::bigint) AS m FROM cells GROUP BY day) v),
      'causes',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.minutes DESC,v.code NULLS LAST,v.time_element),'[]') FROM (
        SELECT c.reason_id,(array_agg(c.code ORDER BY c.day DESC))[1] AS code,(array_agg(c.name ORDER BY c.day DESC))[1] AS name,(array_agg(c.category ORDER BY c.day DESC))[1] AS category,c.time_element,
          sum(c.minutes) AS minutes,sum(c.minor_minutes) AS minor_minutes,
          (SELECT count(DISTINCT i) FROM causes d CROSS JOIN LATERAL jsonb_array_elements_text(d.stop_ids) i WHERE d.reason_id IS NOT DISTINCT FROM c.reason_id AND d.time_element=c.time_element) AS stops
        FROM causes c GROUP BY c.reason_id,c.time_element) v),
      'rules',(SELECT coalesce(jsonb_agg(v.rules||jsonb_build_object('shifts',v.n) ORDER BY v.n DESC,v.rules::text),'[]') FROM (SELECT k.s->'rules' AS rules,count(*) AS n FROM kept k GROUP BY 1) v),
      -- Durées longues du rapport : acceptées, ou d'un arrêt encore ouvert.
      'long_stops',(SELECT coalesce(jsonb_agg(jsonb_build_object('number',x.number,'point_code',x.point_code,'started',qerp_module_internal.dt_local(x.started_at,tz),'ended',qerp_module_internal.dt_local(x.ended_at,tz),
          'reason',v.reason,'actor',f.full_name) ORDER BY x.started_at,x.number),'[]')
        FROM stops x LEFT JOIN public.downtime_stop_reviews v ON v.tenant_id=_tenant AND v.stop_id=x.id AND v.started_at=x.started_at AND v.ended_at=x.ended_at
        LEFT JOIN public.profiles f ON f.id=v.actor_id WHERE v.id IS NOT NULL OR x.status='OPEN' AND now()-x.started_at>qerp_module_internal.dt_long_stop(_tenant))),
    'shifts',(SELECT coalesce(jsonb_agg(jsonb_build_array(k.record_id,k.revision) ORDER BY k.record_id),'[]') FROM kept k),
    'approvers',(SELECT coalesce(jsonb_agg(DISTINCT k.approved_by),'[]') FROM kept k),
    'blockers',jsonb_strip_nulls(jsonb_build_object(
      'missing',(SELECT jsonb_build_object('total',count(*),'shifts',jsonb_agg(to_jsonb(m)-'rank' ORDER BY m.rank) FILTER (WHERE m.rank<=100)) FROM (SELECT x.*,row_number() OVER (ORDER BY x.day,x.line_code,x.shift_code) AS rank FROM missing x) m HAVING count(*)>0),
      'replaced',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.day,x.line_code) FROM replaced x),
      'no_shift',(SELECT jsonb_agg(jsonb_build_object('id',l.id,'code',l.code,'name',l.name) ORDER BY l.code) FROM lines l
        WHERE EXISTS (SELECT 1 FROM tracked k WHERE k.line_id=l.id) AND NOT EXISTS (SELECT 1 FROM windows w WHERE w.line_id=l.id) AND NOT EXISTS (SELECT 1 FROM kept k WHERE k.line_id=l.id)),
      'no_causes',(SELECT jsonb_agg(jsonb_build_object('day',k.day,'line_id',k.line_id,'shift_id',k.shift_id,'shift_code',k.s->>'shift_code','line_code',k.s->>'line_code') ORDER BY k.day) FROM kept k WHERE NOT k.s ? 'causes'),
      'long_stops',(SELECT jsonb_agg(jsonb_build_object('id',x.id,'number',x.number,'point_code',x.point_code) ORDER BY x.number) FROM stops x WHERE x.id IN (SELECT v.id FROM qerp_module_internal.dt_to_review(_tenant) v)),
      'empty',CASE WHEN NOT EXISTS (SELECT 1 FROM kept) AND NOT EXISTS (SELECT 1 FROM missing) THEN true END))) INTO result;
  -- Empreinte de ce que le responsable a sous les yeux : les quarts lus et tout ce qui sera imprimé.
  RETURN result||jsonb_build_object('seen',md5((result->'content')::text||(result->'shifts')::text));
END $fn$;

CREATE FUNCTION public.downtime_official(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $official$
DECLARE
  actor uuid := auth.uid();
  t uuid := public.get_user_tenant_id(auth.uid());
  report public.downtime_reports; made jsonb; result jsonb; tz text; blocker text;
  _id uuid; _site uuid; _line uuid; _from date; _to date; _version integer; _shown integer; _limit integer; _offset integer; _status text; _text text;
BEGIN
  IF actor IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
     OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Downtime');
  IF _action IS NULL OR _action NOT IN ('list','preview','detail','publish','withdraw') THEN RAISE EXCEPTION 'Action Downtime inconnue' USING ERRCODE='22023'; END IF;
  IF public.has_permission(actor,'downtime.read') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de lecture Downtime requis' USING ERRCODE='42501'; END IF;
  IF _action IN ('publish','withdraw') AND public.has_permission(actor,'downtime.publish') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de publication des rapports d''arrêts requis' USING ERRCODE='42501'; END IF;
  BEGIN
    _id := nullif(_data->>'report_id','')::uuid; _site := nullif(_data->>'site_id','')::uuid; _line := nullif(_data->>'line_id','')::uuid;
    _from := nullif(_data->>'from','')::date; _to := nullif(_data->>'to','')::date;
    _version := coalesce(nullif(_data->>'version','')::integer,0); _shown := nullif(_data->>'shown_version','')::integer;
    _limit := least(greatest(coalesce((_data->>'limit')::integer,500),1),2000); _offset := greatest(coalesce((_data->>'offset')::integer,0),0);
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'Filtre invalide' USING ERRCODE='22023';
  END;
  _status := nullif(_data->>'status',''); _text := nullif(btrim(_data->>'reason'),'');
  IF length(_text)>500 THEN RAISE EXCEPTION 'Motif trop long (500 caractères au plus)' USING ERRCODE='22023'; END IF;

  IF _action='list' THEN
    WITH named AS (SELECT r.id,r.number,r.status,r.version,r.from_day,r.to_day,z.code AS site_code,z.name AS site_name,l.code AS line_code,l.name AS line_name,
        v.content->'totals' AS totals,v.published_name,qerp_module_internal.dt_local(v.published_at,z.timezone) AS published_at,
        r.status='PUBLISHED' AND EXISTS (SELECT 1 FROM public.downtime_report_shifts s JOIN public.downtime_shift_records q ON q.tenant_id=t AND q.id=s.record_id
          WHERE s.tenant_id=t AND s.report_id=r.id AND s.version=r.version AND (q.status<>'APPROVED' OR q.revision<>s.revision)) AS to_revise
      FROM public.downtime_reports r JOIN public.downtime_report_versions v ON v.tenant_id=t AND v.report_id=r.id AND v.version=r.version
      JOIN public.core_sites z ON z.tenant_id=t AND z.id=r.site_id LEFT JOIN public.downtime_lines l ON l.tenant_id=t AND l.id=r.line_id WHERE r.tenant_id=t),
    kept AS (SELECT * FROM named WHERE _status IS NULL OR CASE WHEN _status='TO_REVISE' THEN to_revise ELSE status=_status END)
    SELECT jsonb_build_object('tenant_id',t,'limit',_limit,'offset',_offset,'total',(SELECT count(*) FROM kept),'to_revise',(SELECT count(*) FROM named WHERE to_revise),
      'reports',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.to_day DESC,p.number DESC),'[]') FROM (SELECT * FROM kept ORDER BY to_day DESC,number DESC LIMIT _limit OFFSET _offset) p)) INTO result;
    RETURN result;
  END IF;

  IF _action IN ('preview','publish') THEN
    SELECT z.timezone INTO tz FROM public.core_sites z WHERE z.tenant_id=t AND z.id=_site;
    IF NOT FOUND THEN RAISE EXCEPTION 'Site requis' USING ERRCODE='22023'; END IF;
    IF _line IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.downtime_lines l WHERE l.tenant_id=t AND l.id=_line AND l.site_id=_site) THEN RAISE EXCEPTION 'Cette ligne n''est pas sur ce site' USING ERRCODE='22023'; END IF;
    IF _from IS NULL OR _to IS NULL OR _to<_from OR _to-_from>365 THEN RAISE EXCEPTION 'Période invalide : un an au plus, la fin après le début' USING ERRCODE='22023'; END IF;
    IF _to>=(now() AT TIME ZONE tz)::date THEN RAISE EXCEPTION 'La période doit être terminée : choisissez une fin avant aujourd''hui' USING ERRCODE='22023'; END IF;
    IF _action='publish' THEN
      -- Deux publications se suivent ; une réouverture de quart passe avant ou après, jamais au milieu.
      PERFORM pg_advisory_xact_lock(hashtextextended('downtime_report:'||t::text,0));
      PERFORM 1 FROM public.downtime_shift_records r JOIN public.downtime_lines l ON l.tenant_id=t AND l.id=r.line_id
        WHERE r.tenant_id=t AND r.day BETWEEN _from AND _to AND l.site_id=_site AND (_line IS NULL OR l.id=_line) ORDER BY r.id FOR SHARE OF r;
    END IF;
    made := qerp_module_internal.dt_official(t,_site,_line,_from,_to);
    IF made->'approvers' ? actor::text AND coalesce((SELECT s.publication_second_person FROM public.downtime_settings s WHERE s.tenant_id=t),false) THEN
      made := jsonb_set(made,'{blockers,same_person}','true');
    END IF;
    SELECT * INTO report FROM public.downtime_reports r WHERE r.tenant_id=t AND r.site_id=_site AND r.line_id IS NOT DISTINCT FROM _line AND r.from_day=_from AND r.to_day=_to AND r.status='PUBLISHED';
    IF _action='preview' THEN
      RETURN (made-'shifts'-'approvers')||jsonb_build_object('tenant_id',t,'from',_from,'to',_to,'site_id',_site,'line_id',_line,
        'current',CASE WHEN report.id IS NOT NULL THEN jsonb_build_object('id',report.id,'number',report.number,'version',report.version,
          'unchanged',(SELECT v.content=made->'content' FROM public.downtime_report_versions v WHERE v.tenant_id=t AND v.report_id=report.id AND v.version=report.version)) END);
    END IF;
    IF coalesce(report.version,0)<>_version THEN RAISE EXCEPTION 'Ce rapport a été publié entre-temps : relisez l''aperçu' USING ERRCODE='40001'; END IF;
    blocker := (SELECT k FROM unnest(ARRAY['empty','no_shift','missing','replaced','no_causes','long_stops','same_person']) WITH ORDINALITY a(k,n) WHERE made->'blockers' ? k ORDER BY n LIMIT 1);
    IF blocker IS NOT NULL THEN
      RAISE EXCEPTION '%',CASE blocker WHEN 'empty' THEN 'Aucun quart sur cette période' WHEN 'no_shift' THEN format('La ligne %s n''a aucun quart sur la période',made->'blockers'->'no_shift'->0->>'code')
        WHEN 'missing' THEN format('%s quart(s) de la période ne sont pas approuvés',made->'blockers'->'missing'->>'total')
        WHEN 'replaced' THEN 'Un quart approuvé a été remplacé dans les données de base : faites-le rouvrir'
        WHEN 'no_causes' THEN 'Des quarts ont été approuvés avant la mise à jour : faites-les rouvrir puis approuver de nouveau'
        WHEN 'long_stops' THEN format('La durée de l''arrêt %s est à vérifier : corrigez-la ou acceptez-la',made->'blockers'->'long_stops'->0->>'number')
        ELSE 'Une autre personne que celle qui a approuvé les quarts doit publier (Paramètres des arrêts)' END USING ERRCODE='22023';
    END IF;
    IF made->>'seen' IS DISTINCT FROM _data->>'seen' THEN RAISE EXCEPTION 'Les quarts ont changé depuis l''aperçu : relisez-le avant de publier' USING ERRCODE='40001'; END IF;
    IF report.id IS NULL THEN
      INSERT INTO public.downtime_reports(tenant_id,number,site_id,line_id,from_day,to_day) VALUES (t,public.next_document_number(t,'downtime_report',(now() AT TIME ZONE tz)::date),_site,_line,_from,_to) RETURNING * INTO report;
    ELSE
      IF _text IS NULL THEN RAISE EXCEPTION 'Motif de la nouvelle version requis' USING ERRCODE='22023'; END IF;
      IF EXISTS (SELECT 1 FROM public.downtime_report_versions v WHERE v.tenant_id=t AND v.report_id=report.id AND v.version=report.version AND v.content=made->'content')
         AND NOT EXISTS (SELECT 1 FROM public.downtime_report_shifts s JOIN public.downtime_shift_records q ON q.tenant_id=t AND q.id=s.record_id WHERE s.tenant_id=t AND s.report_id=report.id AND s.version=report.version AND q.revision<>s.revision) THEN
        RAISE EXCEPTION 'Rien n''a changé depuis la version %',report.version USING ERRCODE='22023';
      END IF;
      UPDATE public.downtime_reports SET version=version+1 WHERE tenant_id=t AND id=report.id RETURNING * INTO report;
    END IF;
    INSERT INTO public.downtime_report_versions(tenant_id,report_id,version,content,reason,published_by,published_name)
      VALUES (t,report.id,report.version,made->'content',CASE WHEN report.version>1 THEN _text END,actor,(SELECT full_name FROM public.profiles WHERE id=actor));
    INSERT INTO public.downtime_report_shifts(tenant_id,report_id,version,record_id,revision)
      SELECT t,report.id,report.version,(e->>0)::uuid,(e->>1)::integer FROM jsonb_array_elements(made->'shifts') e;
    _shown := NULL;
  ELSE
    IF _action='withdraw' THEN PERFORM pg_advisory_xact_lock(hashtextextended('downtime_report:'||t::text,0)); END IF;
    SELECT * INTO report FROM public.downtime_reports r WHERE r.tenant_id=t AND r.id=_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Rapport introuvable' USING ERRCODE='22023'; END IF;
    IF _action='withdraw' THEN
      IF report.status='WITHDRAWN' THEN RAISE EXCEPTION 'Le rapport % est déjà retiré',report.number USING ERRCODE='22023'; END IF;
      IF report.version<>_version THEN RAISE EXCEPTION 'Ce rapport a une nouvelle version : rechargez la page' USING ERRCODE='40001'; END IF;
      IF _text IS NULL THEN RAISE EXCEPTION 'Motif du retrait requis' USING ERRCODE='22023'; END IF;
      UPDATE public.downtime_reports SET status='WITHDRAWN',withdrawn_by=actor,withdrawn_at=now(),withdraw_reason=_text WHERE tenant_id=t AND id=report.id RETURNING * INTO report;
      _shown := NULL;
    END IF;
  END IF;

  _shown := coalesce(_shown,report.version);
  SELECT jsonb_build_object('tenant_id',t,'id',report.id,'number',report.number,'status',report.status,'version',report.version,'shown_version',_shown,'from',report.from_day,'to',report.to_day,
    'site_id',report.site_id,'line_id',report.line_id,'site_code',z.code,'site_name',z.name,'line_code',l.code,'line_name',l.name,'content',v.content,'reason',v.reason,
    'published_name',v.published_name,'published_at',qerp_module_internal.dt_local(v.published_at,z.timezone),
    'withdrawn_name',f.full_name,'withdrawn_at',qerp_module_internal.dt_local(report.withdrawn_at,z.timezone),'withdraw_reason',report.withdraw_reason,
    'versions',(SELECT jsonb_agg(jsonb_build_object('version',o.version,'published_name',o.published_name,'published_at',qerp_module_internal.dt_local(o.published_at,z.timezone),'reason',o.reason) ORDER BY o.version DESC)
      FROM public.downtime_report_versions o WHERE o.tenant_id=t AND o.report_id=report.id),
    -- Les chiffres d'un quart viennent de la révision citée, même s'il a été approuvé de nouveau depuis.
    'shifts',(SELECT coalesce(jsonb_agg(jsonb_build_object('line_id',q.line_id,'day',q.day,'shift_id',q.shift_id,'revision',s.revision,'line_code',o.snapshot->>'line_code','shift_code',o.snapshot->>'shift_code',
          'approved_name',o.snapshot->>'approved_name','totals',jsonb_build_object('required',o.snapshot->'totals'->'required','retained',o.snapshot->'totals'->'retained','unknown',o.snapshot->'totals'->'unknown'),
          'changed',q.status<>'APPROVED' OR q.revision<>s.revision,'status',q.status) ORDER BY q.day,o.snapshot->>'line_code',o.snapshot->>'from'),'[]')
      FROM public.downtime_report_shifts s JOIN public.downtime_shift_records q ON q.tenant_id=t AND q.id=s.record_id
      JOIN public.downtime_shift_revisions o ON o.tenant_id=t AND o.record_id=s.record_id AND o.revision=s.revision WHERE s.tenant_id=t AND s.report_id=report.id AND s.version=_shown)) INTO result
  FROM public.downtime_report_versions v JOIN public.core_sites z ON z.tenant_id=t AND z.id=report.site_id LEFT JOIN public.downtime_lines l ON l.tenant_id=t AND l.id=report.line_id
  LEFT JOIN public.profiles f ON f.id=report.withdrawn_by WHERE v.tenant_id=t AND v.report_id=report.id AND v.version=_shown;
  IF result IS NULL THEN RAISE EXCEPTION 'Version inconnue' USING ERRCODE='22023'; END IF;
  RETURN result;
END $official$;

REVOKE ALL ON FUNCTION qerp_module_internal.dt_official_measures(bigint,bigint,bigint,bigint,bigint,bigint),qerp_module_internal.dt_official(uuid,uuid,uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.downtime_official(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.downtime_official(text,jsonb) TO authenticated;

-- Règle commune (V55) : contrôle de société sur les nouvelles clés étrangères.
SELECT public.install_tenant_isolation_triggers();
