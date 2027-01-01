-- V742 : Arrêts, l'avis de maintenance suit la classe de la machine et la vie de l'arrêt (lot F : F1 à F3, F5, F7 à F11 ; audit 86 : A1 à A18).
-- Un avis prévient la Maintenance. Il ne crée jamais d'ordre : qualifier, rejeter ou lancer un ordre reste sa décision.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Un motif dit s'il est une panne (A1). Un réglage, une attente ou un arrêt planifié n'en est pas une.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.downtime_reasons ADD COLUMN breakdown boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT downtime_reasons_breakdown CHECK (NOT breakdown OR level=3 AND time_element='unscheduled');
-- Les motifs proposés par l'application, et ceux que la société a rangés sous le même groupe « PANNE ».
UPDATE public.downtime_reasons r SET breakdown=true WHERE r.level=3 AND r.time_element='unscheduled' AND (r.code IN ('PANNE-MECA','PANNE-ELEC','PANNE-INSTR')
  OR EXISTS (SELECT 1 FROM public.downtime_reasons g WHERE g.tenant_id=r.tenant_id AND g.id=r.parent_id AND g.code='PANNE'));

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Réglages de la société : règle par classe, durée minimale, annulation.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.downtime_settings
  ADD COLUMN notice_rules jsonb NOT NULL DEFAULT '{"high":"auto","medium":"propose","low":"none","none":"propose"}',
  ADD COLUMN notice_delay_minutes integer NOT NULL DEFAULT 10 CHECK (notice_delay_minutes BETWEEN 0 AND 1440),
  ADD COLUMN notice_link_hours integer NOT NULL DEFAULT 24 CHECK (notice_link_hours BETWEEN 0 AND 720),
  ADD COLUMN notice_gap_minutes integer NOT NULL DEFAULT 15 CHECK (notice_gap_minutes BETWEEN 0 AND 1440),
  ADD COLUMN cancel_own_only boolean NOT NULL DEFAULT true;
CREATE FUNCTION qerp_module_internal.dt_notice_settings(_tenant uuid) RETURNS TABLE(rules jsonb, delay_minutes integer, link_hours integer, gap_minutes integer, cancel_own_only boolean)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce(s.notice_rules,'{"high":"auto","medium":"propose","low":"none","none":"propose"}'),coalesce(s.notice_delay_minutes,10),coalesce(s.notice_link_hours,24),
    coalesce(s.notice_gap_minutes,15),coalesce(s.cancel_own_only,true)
  FROM (SELECT 1) k LEFT JOIN public.downtime_settings s ON s.tenant_id=_tenant
$$;

ALTER TABLE public.downtime_stops
  ADD COLUMN notice_origin text CHECK (notice_origin IN ('created','linked')),
  ADD COLUMN notice_error text CHECK (length(notice_error)<=500),
  -- Quelqu'un a retiré l'avis : la règle automatique ne le recrée pas.
  ADD COLUMN notice_waived boolean NOT NULL DEFAULT false;
-- Le passé n'est pas rattrapé : aucun avis ne naît d'un arrêt déjà clos avant cette version.
UPDATE public.downtime_stops SET notice_waived=true WHERE notification_id IS NULL AND status<>'OPEN';
UPDATE public.downtime_stops SET notice_origin='linked' WHERE notification_id IS NOT NULL;
-- Le signal temps réel attend la validation : le faire partir ici laisse modifier la table ensuite.
SET CONSTRAINTS ALL IMMEDIATE;
CREATE INDEX downtime_stops_notice ON public.downtime_stops(tenant_id,notification_id) WHERE notification_id IS NOT NULL;
CREATE INDEX downtime_stops_equipment ON public.downtime_stops(tenant_id,equipment_id,started_at);

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. La machine d'un point est datée comme sa ligne (A8).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.downtime_point_equipment (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  point_id uuid NOT NULL, valid_from date NOT NULL, equipment_id uuid,
  PRIMARY KEY (tenant_id,point_id,valid_from),
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.downtime_points(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id)
);
CREATE INDEX downtime_point_equipment_machine ON public.downtime_point_equipment(tenant_id,equipment_id);
ALTER TABLE public.downtime_point_equipment ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.downtime_point_equipment FROM PUBLIC, anon, authenticated;
CREATE POLICY company_module_read ON public.downtime_point_equipment AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_insert ON public.downtime_point_equipment AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_update ON public.downtime_point_equipment AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Downtime'))) WITH CHECK ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_delete ON public.downtime_point_equipment AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Downtime')));
-- Chaque changement de machine déjà enregistré, au jour où il l'a été.
INSERT INTO public.downtime_point_equipment(tenant_id,point_id,valid_from,equipment_id)
SELECT DISTINCT ON (h.tenant_id,h.id,h.day) h.tenant_id,h.id,h.day,h.equipment_id FROM (
  SELECT p.tenant_id,p.id,m.version,q.id AS equipment_id,lag(q.id) OVER w AS before_id,
    CASE WHEN row_number() OVER w=1 THEN date '0001-01-01' ELSE (m.occurred_at AT TIME ZONE z.timezone)::date END AS day,row_number() OVER w AS rank
  FROM public.downtime_points p JOIN public.downtime_master_history m ON m.tenant_id=p.tenant_id AND m.object_id=p.id AND m.object_type='point'
  JOIN public.downtime_lines l ON l.tenant_id=p.tenant_id AND l.id=p.line_id JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
  LEFT JOIN public.inventory_equipment q ON q.tenant_id=p.tenant_id AND q.id::text=m.snapshot->>'equipment_id'
  WINDOW w AS (PARTITION BY p.tenant_id,p.id ORDER BY m.version)) h
WHERE h.rank=1 OR h.equipment_id IS DISTINCT FROM h.before_id ORDER BY h.tenant_id,h.id,h.day,h.version DESC;

CREATE FUNCTION qerp_module_internal.dt_point_equipment(_tenant uuid, _point uuid, _day date) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE _equipment uuid;
BEGIN
  SELECT e.equipment_id INTO _equipment FROM public.downtime_point_equipment e WHERE e.tenant_id=_tenant AND e.point_id=_point AND e.valid_from<=_day ORDER BY e.valid_from DESC LIMIT 1;
  IF FOUND THEN RETURN _equipment; END IF;
  RETURN (SELECT p.equipment_id FROM public.downtime_points p WHERE p.tenant_id=_tenant AND p.id=_point);
END $$;
CREATE FUNCTION qerp_module_internal.dt_follow_equipment(_tenant uuid, _point uuid, _before uuid, _equipment uuid, _from date, _past boolean) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE _base boolean := EXISTS (SELECT 1 FROM public.downtime_point_equipment e WHERE e.tenant_id=_tenant AND e.point_id=_point);
BEGIN
  IF NOT _base THEN INSERT INTO public.downtime_point_equipment VALUES (_tenant,_point,date '0001-01-01',_before); END IF;
  IF _before IS NOT DISTINCT FROM _equipment THEN RETURN; END IF;
  DELETE FROM public.downtime_point_equipment e WHERE e.tenant_id=_tenant AND e.point_id=_point AND e.valid_from>=_from;
  INSERT INTO public.downtime_point_equipment VALUES (_tenant,_point,_from,_equipment);
  -- Date passée demandée : on corrige une erreur, les arrêts de ces jours-là suivent. Un arrêt qui porte un avis garde sa machine.
  IF _past THEN
    UPDATE public.downtime_stops x SET equipment_id=_equipment FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
     WHERE x.tenant_id=_tenant AND x.point_id=_point AND x.notification_id IS NULL AND x.status<>'CANCELLED' AND l.tenant_id=x.tenant_id AND l.id=x.line_id
       AND (x.started_at AT TIME ZONE z.timezone)::date>=_from;
  END IF;
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. Données de base et réglages.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('public.downtime_master(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('blocked text;','blocked text; before_equipment uuid; _breakdown boolean;'),
  ('coalesce(s.oee_enabled,false) AS oee_enabled,','coalesce(s.oee_enabled,false) AS oee_enabled,n.rules AS notice_rules,n.delay_minutes AS notice_delay_minutes,n.link_hours AS notice_link_hours,
          n.gap_minutes AS notice_gap_minutes,n.cancel_own_only,'),
  ('LEFT JOIN public.downtime_settings s ON s.tenant_id=k.id) x)','LEFT JOIN public.downtime_settings s ON s.tenant_id=k.id CROSS JOIN qerp_module_internal.dt_notice_settings(t) n) x)'),
  ('RETURNING * INTO setting;','RETURNING * INTO setting;
      IF EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(_data->''notice_rules'')=''object'' THEN _data->''notice_rules'' ELSE ''{}'' END) e
          WHERE e.key NOT IN (''high'',''medium'',''low'',''none'') OR e.value NOT IN (''"auto"'',''"propose"'',''"none"'')) THEN
        RAISE EXCEPTION ''Règle d''''avis invalide : automatique, proposé ou rien, pour chaque classe'' USING ERRCODE=''22023'';
      END IF;
      UPDATE public.downtime_settings s SET notice_rules=s.notice_rules||CASE WHEN jsonb_typeof(_data->''notice_rules'')=''object'' THEN _data->''notice_rules'' ELSE ''{}'' END,
        notice_delay_minutes=coalesce((_data->>''notice_delay_minutes'')::integer,s.notice_delay_minutes),notice_link_hours=coalesce((_data->>''notice_link_hours'')::integer,s.notice_link_hours),
        notice_gap_minutes=coalesce((_data->>''notice_gap_minutes'')::integer,s.notice_gap_minutes),cancel_own_only=coalesce((_data->>''cancel_own_only'')::boolean,s.cancel_own_only)
        WHERE s.tenant_id=t RETURNING * INTO setting;'),
  ('before_bottleneck := point.bottleneck;','before_bottleneck := point.bottleneck; before_equipment := point.equipment_id;'),
  ('AND _active AND (before_line<>_line OR before_bottleneck<>_bottleneck) THEN','AND _active AND (before_line<>_line OR before_bottleneck<>_bottleneck OR before_equipment IS DISTINCT FROM _equipment) THEN'),
  ('Le changement de ligne ou de goulot ne peut pas être daté dans le futur','Le changement de ligne, de goulot ou de machine ne peut pas être daté dans le futur'),
  ('        _id := point.id; result := to_jsonb(point);','        _id := point.id; result := to_jsonb(point);
        PERFORM qerp_module_internal.dt_follow_equipment(t,_id,CASE WHEN is_new THEN _equipment ELSE before_equipment END,_equipment,_since,nullif(_data->>''line_from'','''') IS NOT NULL AND _since<_today);'),
  ('        IF NOT _active THEN
          SELECT c.code INTO blocked','        _breakdown := coalesce((_data->>''breakdown'')::boolean,CASE WHEN is_new THEN false ELSE reason.breakdown END);
        IF _breakdown AND (coalesce(parent.level,0)<>2 OR _data->>''time_element''<>''unscheduled'') THEN
          RAISE EXCEPTION ''Une panne est un motif de dernier niveau, non planifié : retirez la case « panne » ou changez l''''effet sur le temps'' USING ERRCODE=''22023'';
        END IF;
        IF NOT _active THEN
          SELECT c.code INTO blocked'),
  ('INSERT INTO public.downtime_reasons(tenant_id,parent_id,level,code,name,time_element,active,updated_by)
          VALUES (t,parent.id,coalesce(parent.level,0)+1,_code,_name,CASE WHEN parent.level=2 THEN _data->>''time_element'' END,_active,actor)',
   'INSERT INTO public.downtime_reasons(tenant_id,parent_id,level,code,name,time_element,active,updated_by,breakdown)
          VALUES (t,parent.id,coalesce(parent.level,0)+1,_code,_name,CASE WHEN parent.level=2 THEN _data->>''time_element'' END,_active,actor,_breakdown)'),
  ('time_element=CASE WHEN level=3 THEN _data->>''time_element'' END,','time_element=CASE WHEN level=3 THEN _data->>''time_element'' END,breakdown=_breakdown,'),
  ('    INSERT INTO public.downtime_master_history(tenant_id,object_type,object_id,version,actor_id,snapshot)
      SELECT t,''reason''','    UPDATE public.downtime_reasons SET breakdown=true WHERE tenant_id=t AND code IN (''PANNE-MECA'',''PANNE-ELEC'',''PANNE-INSTR'');
    INSERT INTO public.downtime_master_history(tenant_id,object_type,object_id,version,actor_id,snapshot)
      SELECT t,''reason''')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 5. La panne d'un arrêt : bornes de ses parts « panne », pas tout l'arrêt (A3).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.dt_breakdown(_tenant uuid, _stop uuid) RETURNS TABLE(from_at timestamptz, until_at timestamptz)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT min(g.from_at),CASE WHEN bool_or(g.until_at IS NULL) THEN NULL ELSE max(g.until_at) END
  FROM public.downtime_stop_segments g JOIN public.downtime_reasons r ON r.tenant_id=g.tenant_id AND r.id=g.reason_id AND r.breakdown
  WHERE g.tenant_id=_tenant AND g.stop_id=_stop HAVING count(*)>0
$$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 6. Ce qui ne va pas entre un arrêt et son avis : une seule règle pour la fiche de l'arrêt et pour la liste des écarts (F8).
-- ───────────────────────────────────────────────────────────────────────────────
-- Sans utilisateur connecté (passage régulier), le module se lit sur la société.
CREATE FUNCTION qerp_module_internal.dt_maintenance_on(_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenant_modules m WHERE m.tenant_id=_tenant AND m.module_name='Maintenance' AND m.status='active')
$$;
CREATE FUNCTION qerp_module_internal.dt_notice_gap(_tenant uuid, _stop uuid) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE
    WHEN x.status='CANCELLED' THEN CASE WHEN n.status IN ('new','qualified') OR n.status='converted' AND n.breakdown AND n.breakdown_end IS NULL THEN 'cancelled_stop' END
    WHEN n.id IS NULL THEN CASE
      WHEN x.equipment_id IS NULL OR x.shutdown_id IS NOT NULL OR x.notice_waived OR b.from_at IS NULL OR NOT qerp_module_internal.dt_maintenance_on(_tenant) THEN NULL
      WHEN x.notice_error IS NOT NULL THEN 'failed'
      WHEN k.rule='none' THEN NULL
      WHEN coalesce(b.until_at,now())-b.from_at<make_interval(mins=>s.delay_minutes) THEN CASE WHEN k.rule='auto' AND b.until_at IS NULL THEN 'waiting' END
      ELSE 'missing' END
    WHEN n.status='rejected' THEN 'rejected'
    WHEN n.equipment_id IS DISTINCT FROM x.equipment_id THEN 'other_machine'
    WHEN b.from_at IS NULL AND n.breakdown AND x.notice_origin='created' THEN 'not_breakdown'
    WHEN b.from_at IS NULL THEN NULL
    WHEN NOT n.breakdown THEN 'running'
    WHEN NOT tstzrange(n.breakdown_start,coalesce(n.breakdown_end,'infinity'),'[]') && tstzrange(b.from_at,coalesce(b.until_at,'infinity'),'[]') THEN 'other_period'
    WHEN b.until_at IS NOT NULL AND n.breakdown_end IS NULL THEN 'end_missing'
    -- Une panne partagée par plusieurs arrêts dure plus longtemps que chacun d'eux.
    WHEN (abs(extract(epoch FROM n.breakdown_start-b.from_at))>s.gap_minutes*60 OR abs(extract(epoch FROM n.breakdown_end-coalesce(b.until_at,now())))>s.gap_minutes*60)
      AND NOT EXISTS (SELECT 1 FROM public.downtime_stops o WHERE o.tenant_id=_tenant AND o.notification_id=n.id AND o.id<>x.id AND o.status<>'CANCELLED') THEN 'hours'
  END
  FROM public.downtime_stops x CROSS JOIN qerp_module_internal.dt_notice_settings(_tenant) s
  LEFT JOIN public.eam_notifications n ON n.tenant_id=x.tenant_id AND n.id=x.notification_id
  LEFT JOIN public.eam_technical_objects o ON o.tenant_id=x.tenant_id AND o.equipment_id=x.equipment_id
  LEFT JOIN LATERAL (SELECT * FROM qerp_module_internal.dt_breakdown(_tenant,x.id)) b ON true
  CROSS JOIN LATERAL (SELECT s.rules->>coalesce(o.criticality,'none') AS rule) k
  WHERE x.tenant_id=_tenant AND x.id=_stop
$$;

SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_stop_json(uuid,uuid)'::regprocedure,v.old,v.new) FROM (VALUES
  ('''notice_status'',n.status,','''notice_status'',n.status,''notice_id'',n.id,''notice_type'',(SELECT y.code FROM public.eam_notification_types y WHERE y.tenant_id=n.tenant_id AND y.id=n.type_id),
    ''notice_breakdown'',n.breakdown,''notice_end'',qerp_module_internal.dt_local(n.breakdown_end,z.timezone),''notice_created'',x.notice_origin=''created'',
    ''notice_gap'',qerp_module_internal.dt_notice_gap(x.tenant_id,x.id),''notice_error'',x.notice_error,''equipment_name'',q.name,
    ''criticality'',(SELECT o.criticality FROM public.eam_technical_objects o WHERE o.tenant_id=x.tenant_id AND o.equipment_id=x.equipment_id),
    ''breakdown'',EXISTS (SELECT 1 FROM qerp_module_internal.dt_breakdown(x.tenant_id,x.id)),''own'',x.created_by=auth.uid(),'),
  ('''reason_name'',r.name,','''reason_name'',r.name,''breakdown'',coalesce(r.breakdown,false),')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 7. Prévenir la Maintenance. Passage interne limité à l'avis de l'arrêt : il n'ouvre ni la lecture ni les droits de la Maintenance (A4).
-- ───────────────────────────────────────────────────────────────────────────────
-- Bornes données à la Maintenance : les parts « panne » ; sinon, si la personne le dit, ce qui n'a pas encore de motif ou tout l'arrêt.
CREATE FUNCTION qerp_module_internal.dt_send_notice(_tenant uuid, _id uuid, _declared boolean) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE x public.downtime_stops; n public.eam_notifications; b record; _type uuid; _point text; _hours integer; _reply jsonb; _breakdown boolean;
BEGIN
  SELECT * INTO x FROM public.downtime_stops WHERE tenant_id=_tenant AND id=_id;
  IF NOT qerp_module_internal.dt_maintenance_on(_tenant) THEN RAISE EXCEPTION 'Le module Maintenance n''est pas actif' USING ERRCODE='22023'; END IF;
  IF x.equipment_id IS NULL THEN RAISE EXCEPTION 'Aucun équipement sur ce point : l''arrêt ne peut pas porter d''avis de maintenance' USING ERRCODE='22023'; END IF;
  SELECT * INTO b FROM qerp_module_internal.dt_breakdown(_tenant,_id); _breakdown := FOUND;
  IF NOT _breakdown AND _declared THEN
    SELECT coalesce(min(g.from_at),x.started_at) AS from_at,CASE WHEN count(*)>0 AND NOT bool_or(g.until_at IS NULL) THEN max(g.until_at) ELSE x.ended_at END AS until_at INTO b
      FROM public.downtime_stop_segments g WHERE g.tenant_id=_tenant AND g.stop_id=_id AND g.reason_id IS NULL;
    _breakdown := true;
  END IF;
  SELECT code||' · '||name INTO _point FROM public.downtime_points WHERE tenant_id=_tenant AND id=x.point_id;
  PERFORM qerp_module_internal.eam_ensure_notification_types(_tenant);
  IF _breakdown THEN
    SELECT s.link_hours INTO _hours FROM qerp_module_internal.dt_notice_settings(_tenant) s;
    PERFORM qerp_module_internal.eam_breakdown_lock(_tenant,x.equipment_id);
    -- Une panne déjà signalée est reprise, jamais doublée.
    SELECT * INTO n FROM public.eam_notifications o WHERE o.tenant_id=_tenant AND o.equipment_id=x.equipment_id AND o.breakdown AND o.status<>'rejected'
      AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity')) && tstzrange(b.from_at,coalesce(b.until_at,'infinity')) ORDER BY o.breakdown_start LIMIT 1;
    IF FOUND THEN
      IF n.breakdown_start<b.from_at-make_interval(hours=>_hours) AND NOT EXISTS (SELECT 1 FROM public.downtime_stops o WHERE o.tenant_id=_tenant AND o.notification_id=n.id AND o.status<>'CANCELLED') THEN
        RAISE EXCEPTION 'L''avis % déclare une panne plus ancienne, toujours ouverte sur cette machine : la Maintenance doit en donner la fin, ou liez cet avis',n.number USING ERRCODE='22023';
      END IF;
      UPDATE public.downtime_stops SET notification_id=n.id,notice_origin='linked',notice_error=NULL,notice_waived=false WHERE tenant_id=_tenant AND id=_id;
      RETURN;
    END IF;
    SELECT y.id INTO _type FROM public.eam_notification_types y WHERE y.tenant_id=_tenant AND y.active AND y.category='malfunction' ORDER BY y.breakdown_default DESC,y.is_default DESC,y.sort_order,y.code LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Aucun type d''avis « panne » n''est actif : activez-en un dans Paramètres Maintenance' USING ERRCODE='22023'; END IF;
  END IF;
  -- L'écran saisit la reprise quelques minutes en avance ; la Maintenance n'accepte pas le futur (A13).
  _reply := qerp_module_internal.eam_notify_core(_tenant,jsonb_strip_nulls(jsonb_build_object('equipment_id',x.equipment_id,'title',left('Arrêt '||x.number||' : '||_point,200),
    'description',x.observation,'observed_at',least(CASE WHEN _breakdown THEN b.from_at ELSE x.started_at END,now()),'type_id',_type,'breakdown',CASE WHEN _breakdown THEN true END,
    'breakdown_start',CASE WHEN _breakdown THEN least(b.from_at,now()) END,'breakdown_end',CASE WHEN _breakdown AND b.until_at IS NOT NULL THEN least(b.until_at,now()) END)));
  UPDATE public.downtime_stops SET notification_id=(_reply->'notification'->>'id')::uuid,notice_origin='created',notice_error=NULL,notice_waived=false WHERE tenant_id=_tenant AND id=_id;
END $$;

-- Aligner l'avis sur l'arrêt : seules les heures que l'arrêt avait données changent ; une heure saisie par la Maintenance reste.
CREATE FUNCTION qerp_module_internal.dt_align_notice(_tenant uuid, _id uuid, _from timestamptz, _until timestamptz, _set_end boolean) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE x public.downtime_stops; n public.eam_notifications; b record; _start timestamptz; _end timestamptz;
BEGIN
  SELECT * INTO x FROM public.downtime_stops WHERE tenant_id=_tenant AND id=_id;
  SELECT * INTO b FROM qerp_module_internal.dt_breakdown(_tenant,_id);
  IF NOT FOUND THEN SELECT x.started_at AS from_at,x.ended_at AS until_at INTO b; END IF;
  SELECT * INTO n FROM public.eam_notifications WHERE tenant_id=_tenant AND id=x.notification_id FOR UPDATE;
  IF NOT FOUND OR NOT n.breakdown OR n.status IN ('rejected','closed') THEN RETURN; END IF;
  _start := CASE WHEN n.breakdown_start=_from THEN least(b.from_at,now()) ELSE n.breakdown_start END;
  -- L'heure envoyée a pu être ramenée à celle du serveur : elle se reconnaît à quelques minutes près.
  _end := CASE WHEN n.breakdown_end IS NULL AND NOT _set_end OR n.breakdown_end IS NOT NULL AND (_until IS NULL OR abs(extract(epoch FROM n.breakdown_end-_until))>300) THEN n.breakdown_end
    WHEN b.until_at IS NOT NULL THEN least(b.until_at,now()) END;
  IF _start IS NOT DISTINCT FROM n.breakdown_start AND _end IS NOT DISTINCT FROM n.breakdown_end THEN RETURN; END IF;
  PERFORM qerp_module_internal.eam_qualify_failure_core(_tenant,jsonb_build_object('id',n.id,'expected_version',n.version,'breakdown_start',_start,'breakdown_end',_end));
END $$;

-- Après chaque geste : aligner l'avis, ou l'envoyer si la classe le veut. L'arrêt est toujours enregistré ; un refus de la Maintenance est gardé et montré (A5).
CREATE FUNCTION qerp_module_internal.dt_follow_notice(_tenant uuid, _id uuid, _from timestamptz, _until timestamptz, _set_end boolean) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE x public.downtime_stops; _rule text; b record; s record; _why text;
BEGIN
  SELECT * INTO x FROM public.downtime_stops WHERE tenant_id=_tenant AND id=_id;
  IF x.status='CANCELLED' OR x.equipment_id IS NULL OR NOT qerp_module_internal.dt_maintenance_on(_tenant) THEN RETURN; END IF;
  BEGIN
    IF x.notification_id IS NOT NULL THEN
      PERFORM qerp_module_internal.dt_align_notice(_tenant,_id,_from,_until,_set_end);
    ELSIF NOT x.notice_waived AND x.shutdown_id IS NULL THEN
      SELECT * INTO b FROM qerp_module_internal.dt_breakdown(_tenant,_id);
      IF NOT FOUND THEN UPDATE public.downtime_stops SET notice_error=NULL WHERE tenant_id=_tenant AND id=_id AND notice_error IS NOT NULL; RETURN; END IF;
      SELECT * INTO s FROM qerp_module_internal.dt_notice_settings(_tenant);
      _rule := s.rules->>coalesce((SELECT o.criticality FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=x.equipment_id),'none');
      IF _rule='auto' AND coalesce(b.until_at,now())-b.from_at>=make_interval(mins=>s.delay_minutes) THEN PERFORM qerp_module_internal.dt_send_notice(_tenant,_id,false); END IF;
    END IF;
    UPDATE public.downtime_stops SET notice_error=NULL WHERE tenant_id=_tenant AND id=_id AND notice_error IS NOT NULL;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS _why=MESSAGE_TEXT;
    UPDATE public.downtime_stops SET notice_error=left(_why,500) WHERE tenant_id=_tenant AND id=_id;
  END;
END $$;

-- L'avis né de cet arrêt, et que personne n'a encore traité, tombe avec lui. Sinon la Maintenance décide : l'écart le montre.
CREATE FUNCTION qerp_module_internal.dt_drop_notice(_tenant uuid, _id uuid, _reason text) RETURNS boolean
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE x public.downtime_stops;
BEGIN
  SELECT * INTO x FROM public.downtime_stops WHERE tenant_id=_tenant AND id=_id;
  IF x.notice_origin IS DISTINCT FROM 'created' OR EXISTS (SELECT 1 FROM public.downtime_stops o WHERE o.tenant_id=_tenant AND o.notification_id=x.notification_id AND o.id<>_id AND o.status<>'CANCELLED') THEN RETURN false; END IF;
  UPDATE public.eam_notifications SET status='rejected',rejection_reason=left(_reason,1000),qualified_by=auth.uid(),qualified_at=now(),version=version+1,updated_at=now()
    WHERE tenant_id=_tenant AND id=x.notification_id AND status='new';
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',x.notification_id,'reject',jsonb_build_object('reason',_reason,'origin','downtime'));
  RETURN true;
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 8. Les écarts d'une période (F8), et les machines suivies que la Maintenance ne connaît pas encore (A7, A16).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.dt_gaps(_tenant uuid, _from timestamptz, _until timestamptz)
RETURNS TABLE(kind text, stop_id uuid, stop_number text, notice_id uuid, notice_number text, notice_type text, equipment_code text, equipment_name text, criticality text, point_code text, started timestamp, detail text)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  WITH base AS (
    SELECT g.kind,x.id AS stop_id,x.number AS stop_number,x.notification_id,x.equipment_id,x.point_id,x.started_at,x.notice_error AS detail
    FROM public.downtime_stops x CROSS JOIN LATERAL (SELECT qerp_module_internal.dt_notice_gap(_tenant,x.id) AS kind) g
    WHERE x.tenant_id=_tenant AND x.started_at<_until AND coalesce(x.ended_at,'infinity')>=_from AND g.kind IS NOT NULL AND g.kind<>'waiting'
    UNION ALL
    -- Panne déclarée en Maintenance sur une machine suivie, sans arrêt dans la même période.
    SELECT 'notice_without_stop',NULL,NULL,n.id,n.equipment_id,p.id,n.breakdown_start,NULL FROM public.eam_notifications n
    JOIN LATERAL (SELECT q.id FROM public.downtime_points q WHERE q.tenant_id=_tenant AND q.equipment_id=n.equipment_id AND q.active
      AND n.breakdown_start::date BETWEEN q.valid_from AND coalesce(q.valid_to,'infinity') ORDER BY q.code LIMIT 1) p ON true
    WHERE n.tenant_id=_tenant AND n.breakdown AND n.status<>'rejected' AND n.breakdown_start>=_from AND n.breakdown_start<_until
      AND NOT EXISTS (SELECT 1 FROM public.downtime_stops x WHERE x.tenant_id=_tenant AND x.status<>'CANCELLED' AND (x.notification_id=n.id
        OR x.equipment_id=n.equipment_id AND tstzrange(x.started_at,x.ended_at) && tstzrange(n.breakdown_start,coalesce(n.breakdown_end,'infinity'))))
    UNION ALL
    SELECT CASE WHEN o.equipment_id IS NULL THEN 'no_object' ELSE 'not_classified' END,NULL,NULL,NULL,p.equipment_id,p.id,NULL,NULL FROM public.downtime_points p
    LEFT JOIN public.eam_technical_objects o ON o.tenant_id=p.tenant_id AND o.equipment_id=p.equipment_id
    WHERE p.tenant_id=_tenant AND p.active AND p.equipment_id IS NOT NULL AND o.criticality IS NULL
    UNION ALL
    SELECT 'two_points',NULL,NULL,NULL,p.equipment_id,min(p.id::text)::uuid,NULL,string_agg(p.code,', ' ORDER BY p.code) FROM public.downtime_points p
    WHERE p.tenant_id=_tenant AND p.active AND p.equipment_id IS NOT NULL GROUP BY p.equipment_id HAVING count(*)>1)
  SELECT b.kind,b.stop_id,b.stop_number,n.id,n.number,y.code,q.code,q.name,o.criticality,p.code,b.started_at AT TIME ZONE z.timezone,b.detail
  FROM base b JOIN public.downtime_points p ON p.tenant_id=_tenant AND p.id=b.point_id JOIN public.downtime_lines l ON l.tenant_id=_tenant AND l.id=p.line_id
  JOIN public.core_sites z ON z.tenant_id=_tenant AND z.id=l.site_id
  LEFT JOIN public.eam_notifications n ON n.tenant_id=_tenant AND n.id=b.notification_id LEFT JOIN public.eam_notification_types y ON y.tenant_id=_tenant AND y.id=n.type_id
  LEFT JOIN public.inventory_equipment q ON q.tenant_id=_tenant AND q.id=b.equipment_id LEFT JOIN public.eam_technical_objects o ON o.tenant_id=_tenant AND o.equipment_id=b.equipment_id
$$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 9. Les gestes sur un arrêt.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('public.downtime_stop(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('_check public.downtime_point_checks; _shutdown uuid;','_check public.downtime_point_checks; _shutdown uuid; _hidden text[] := ''{}''; _broken_from timestamptz; _broken_until timestamptz;'),
  ('''search_notices'',''link_notice'',''create_notice'') THEN
    RAISE','''search_notices'',''link_notice'',''create_notice'',''notify_maintenance'',''end_breakdown'',''withdraw_notice'',''undo_resume'',''gaps'') THEN
    RAISE'),
  ('RAISE EXCEPTION ''Droit de lecture Downtime requis'' USING ERRCODE=''42501''; END IF;','RAISE EXCEPTION ''Droit de lecture Downtime requis'' USING ERRCODE=''42501''; END IF;
  -- Sans accès à la Maintenance, l''auteur suit l''état de son avis ; l''ordre et les liens restent chez elle (A15).
  IF NOT (public.company_module_active(''Maintenance'') AND public.can_access_alert_module(''Maintenance'')) THEN _hidden := ARRAY[''order_id'',''order_number'',''notice_id'']; END IF;

  IF _action=''gaps'' THEN
    BEGIN _from := (_data->>''from'')::date::timestamptz; _until := ((_data->>''to'')::date+1)::timestamptz;
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION ''Filtre invalide'' USING ERRCODE=''22023''; END;
    IF _from IS NULL OR _until IS NULL OR _until<=_from OR _until-_from>interval ''366 days'' THEN RAISE EXCEPTION ''Période invalide : un an au plus, la fin après le début'' USING ERRCODE=''22023''; END IF;
    RETURN (WITH k AS MATERIALIZED (SELECT * FROM qerp_module_internal.dt_gaps(t,_from,_until))
      SELECT jsonb_build_object(''tenant_id'',t,''total'',(SELECT count(*) FROM k),''gaps'',(SELECT coalesce(jsonb_agg(to_jsonb(g)||jsonb_build_object(''started'',to_char(g.started,''YYYY-MM-DD"T"HH24:MI''))-_hidden
          ORDER BY g.started DESC NULLS LAST,g.equipment_code,g.kind),''[]'') FROM (SELECT * FROM k ORDER BY started DESC NULLS LAST,equipment_code,kind LIMIT 2000) g)));
  END IF;'),
  ('AND (nullif(_data->>''point_id'','''') IS NULL OR x.point_id=(_data->>''point_id'')::uuid)','AND (nullif(_data->>''point_id'','''') IS NULL OR x.point_id=(_data->>''point_id'')::uuid)
          AND (nullif(_data->>''equipment_id'','''') IS NULL OR x.equipment_id=(_data->>''equipment_id'')::uuid)'),
  ('jsonb_agg(qerp_module_internal.dt_stop_json(t,k.id) ORDER','jsonb_agg(qerp_module_internal.dt_stop_json(t,k.id)-_hidden ORDER'),
  ('''equipment_code'',q.code,
          ''now''','''equipment_code'',q.code,''criticality'',(SELECT o.criticality FROM public.eam_technical_objects o WHERE o.tenant_id=t AND o.equipment_id=p.equipment_id),
          ''now'''),
  ('      RETURN jsonb_build_object(''tenant_id'',t,''stop'',qerp_module_internal.dt_stop_json(t,stop.id));
    END IF;
    IF _start IS NULL','      RETURN jsonb_build_object(''tenant_id'',t,''stop'',qerp_module_internal.dt_stop_json(t,stop.id)-_hidden);
    END IF;
    IF _start IS NULL'),
  ('point.id,_line,point.work_center_id,point.equipment_id,','point.id,_line,point.work_center_id,qerp_module_internal.dt_point_equipment(t,point.id,(_start AT TIME ZONE tz)::date),'),
  ('RETURN jsonb_build_object(''tenant_id'',t,''stop'',qerp_module_internal.dt_stop_json(t,stop.id),','RETURN jsonb_build_object(''tenant_id'',t,''stop'',qerp_module_internal.dt_stop_json(t,stop.id)-_hidden,'),
  ('ELSIF _action=''correct'' THEN
      IF public.has_permission','ELSIF _action IN (''correct'',''undo_resume'') THEN
      IF public.has_permission'),
  ('    _required := coalesce((SELECT s.reason_required','    SELECT b.from_at,b.until_at INTO _broken_from,_broken_until FROM qerp_module_internal.dt_breakdown(t,stop.id) b;
    IF NOT FOUND THEN _broken_from := stop.started_at; _broken_until := stop.ended_at; END IF;
    IF public.has_permission(actor,''downtime.correct'') IS NOT TRUE AND _action IN (''resume'',''cancel'') THEN
      -- L''opérateur revient sur ses propres arrêts, dans le délai de saisie ; ensuite, c''est une correction (A10).
      SELECT s.late_entry_hours INTO _late FROM public.downtime_settings s WHERE s.tenant_id=t;
      IF _action=''cancel'' AND stop.created_by<>actor AND (SELECT k.cancel_own_only FROM qerp_module_internal.dt_notice_settings(t) k) THEN
        RAISE EXCEPTION ''L''''arrêt % a été déclaré par une autre personne : son annulation demande le droit de correction'',stop.number USING ERRCODE=''42501'';
      END IF;
      IF (CASE WHEN _action=''cancel'' THEN coalesce(stop.ended_at,stop.started_at) ELSE qerp_module_internal.dt_instant(_data->>''ended'',tz,''Reprise'') END)<now()-make_interval(hours=>_late) THEN
        RAISE EXCEPTION ''Saisie tardive refusée : au-delà de % heures, il faut le droit de correction (Paramètres des arrêts)'',_late USING ERRCODE=''42501'';
      END IF;
    END IF;
    _required := coalesce((SELECT s.reason_required'),
  ('SET started_at=_start,ended_at=_end,line_id=_line WHERE','SET started_at=_start,ended_at=_end,line_id=_line,
        equipment_id=CASE WHEN notification_id IS NULL THEN qerp_module_internal.dt_point_equipment(t,stop.point_id,(_start AT TIME ZONE tz)::date) ELSE equipment_id END WHERE'),
  ('    ELSIF _action=''accept_duration'' THEN
      _note','    ELSIF _action=''undo_resume'' THEN
      _note := nullif(btrim(_data->>''reason''),'''');
      IF _note IS NULL OR length(_note)>500 THEN RAISE EXCEPTION ''Motif requis pour annuler la reprise (500 caractères au plus)'' USING ERRCODE=''22023''; END IF;
      IF stop.status<>''CLOSED'' THEN RAISE EXCEPTION ''L''''arrêt % est encore ouvert'',stop.number USING ERRCODE=''22023''; END IF;
      SELECT s.late_entry_hours INTO _late FROM public.downtime_settings s WHERE s.tenant_id=t;
      IF stop.ended_at<now()-make_interval(hours=>_late) THEN RAISE EXCEPTION ''Correction tardive refusée : le délai est de % heures (Paramètres des arrêts)'',_late USING ERRCODE=''22023''; END IF;
      -- Rouvrir veut dire « toujours à l''arrêt » : rien ne doit prouver le contraire depuis.
      SELECT o.number INTO other FROM public.downtime_stops o WHERE o.tenant_id=t AND o.point_id=stop.point_id AND o.id<>stop.id AND o.status<>''CANCELLED'' AND o.started_at>=stop.ended_at ORDER BY o.started_at LIMIT 1;
      IF FOUND THEN RAISE EXCEPTION ''L''''arrêt % a commencé après cette reprise : le point avait donc redémarré'',other USING ERRCODE=''22023''; END IF;
      SELECT to_char(min(c.confirmed_at) AT TIME ZONE tz,''DD/MM/YYYY HH24:MI'') INTO other FROM public.downtime_point_checks c WHERE c.tenant_id=t AND c.point_id=stop.point_id AND c.withdrawn_at IS NULL AND date_trunc(''minute'',c.confirmed_at)>stop.started_at;
      IF other IS NOT NULL THEN RAISE EXCEPTION ''Le point a été constaté en marche le % : faites retirer ce constat s''''il est faux'',other USING ERRCODE=''22023''; END IF;
      UPDATE public.downtime_stop_segments SET until_at=NULL WHERE tenant_id=t AND stop_id=stop.id AND seq=(SELECT max(g.seq) FROM public.downtime_stop_segments g WHERE g.tenant_id=t AND g.stop_id=stop.id);
      UPDATE public.downtime_stops SET ended_at=NULL,status=''OPEN'' WHERE tenant_id=t AND id=stop.id;

    ELSIF _action=''notify_maintenance'' THEN
      IF stop.notification_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.eam_notifications n WHERE n.tenant_id=t AND n.id=stop.notification_id AND n.status=''rejected'') THEN
        RAISE EXCEPTION ''L''''arrêt % porte déjà un avis'',stop.number USING ERRCODE=''22023'';
      END IF;
      PERFORM qerp_module_internal.dt_send_notice(t,stop.id,coalesce((_data->>''breakdown'')::boolean,false));

    ELSIF _action=''end_breakdown'' THEN
      IF stop.status<>''CLOSED'' OR qerp_module_internal.dt_notice_gap(t,stop.id) IS DISTINCT FROM ''end_missing'' THEN RAISE EXCEPTION ''L''''avis de l''''arrêt % n''''attend pas de fin de panne'',stop.number USING ERRCODE=''22023''; END IF;
      PERFORM qerp_module_internal.dt_align_notice(t,stop.id,_broken_from,_broken_until,true);

    ELSIF _action=''withdraw_notice'' THEN
      _note := nullif(btrim(_data->>''reason''),'''');
      IF _note IS NULL OR length(_note)>500 THEN RAISE EXCEPTION ''Motif du retrait requis (500 caractères au plus)'' USING ERRCODE=''22023''; END IF;
      IF stop.notification_id IS NULL AND stop.notice_error IS NULL AND coalesce(qerp_module_internal.dt_notice_gap(t,stop.id),'''') NOT IN (''missing'',''waiting'') THEN RAISE EXCEPTION ''L''''arrêt % ne porte pas d''''avis'',stop.number USING ERRCODE=''22023''; END IF;
      PERFORM qerp_module_internal.dt_drop_notice(t,stop.id,_note);
      UPDATE public.downtime_stops SET notification_id=NULL,notice_origin=NULL,notice_error=NULL,notice_waived=true WHERE tenant_id=t AND id=stop.id;

    ELSIF _action=''accept_duration'' THEN
      _note'),
  ('      _note := _text;

    ELSIF _action=''link_notice'' THEN','      _note := _text;
      PERFORM qerp_module_internal.dt_drop_notice(t,stop.id,''Arrêt ''||stop.number||'' annulé : ''||_text);

    ELSIF _action=''link_notice'' THEN'),
  ('SET notification_id=notice.id WHERE','SET notification_id=notice.id,notice_origin=CASE WHEN notice.id IS NOT NULL THEN ''linked'' END,notice_error=NULL,notice_waived=notice.id IS NULL WHERE'),
  ('SET notification_id=(result->''notification''->>''id'')::uuid WHERE','SET notification_id=(result->''notification''->>''id'')::uuid,notice_origin=''created'',notice_error=NULL,notice_waived=false WHERE'),
  ('  result := qerp_module_internal.dt_stop_json(t,stop.id);','  IF _action IN (''declare'',''resume'',''qualify'',''correct'',''undo_resume'') THEN
    PERFORM qerp_module_internal.dt_follow_notice(t,stop.id,_broken_from,_broken_until,_action=''resume'' AND coalesce((_data->>''end_breakdown'')::boolean,true));
  END IF;
  result := qerp_module_internal.dt_stop_json(t,stop.id);'),
  ('  RETURN jsonb_build_object(''tenant_id'',t,''stop'',result);','  RETURN jsonb_build_object(''tenant_id'',t,''stop'',result-_hidden);')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 10. Relevé de quart : les pannes encore en réparation y figurent (F9).
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('public.downtime_shift(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('(SELECT o.number,o.title,o.status,q.code AS equipment_code FROM public.eam_notifications o','(SELECT o.number,o.title,o.status,q.code AS equipment_code,y.code AS type_code,o.breakdown,
          (SELECT w.number FROM public.eam_work_orders w WHERE w.tenant_id=t AND w.notification_id=o.id AND w.status<>''cancelled'' ORDER BY w.number DESC LIMIT 1) AS order_number FROM public.eam_notifications o
        LEFT JOIN public.eam_notification_types y ON y.tenant_id=t AND y.id=o.type_id'),
  ('AND o.status IN (''new'',''qualified'') ORDER BY','AND (o.status IN (''new'',''qualified'') OR o.status=''converted'' AND o.breakdown AND o.breakdown_end IS NULL) ORDER BY')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 11. Alertes : on regarde la part en cours et la fin du plan (A9), la classe fait la gravité (F5) ; un module désactivé n'alerte plus (A18).
--     Le même passage régulier envoie l'avis d'un arrêt encore ouvert quand la durée minimale est atteinte (A11).
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_alerts(uuid)'::regprocedure,v.old,v.new) FROM (VALUES
  ('x.started_at AT TIME ZONE z.timezone AS since','x.started_at AT TIME ZONE z.timezone AS since,(SELECT o.criticality FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=x.equipment_id) AS class'),
  ('WHERE x.shutdown_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.downtime_stop_segments g JOIN public.downtime_reasons r ON r.tenant_id=_tenant AND r.id=g.reason_id
      WHERE g.tenant_id=_tenant AND g.stop_id=x.id AND r.time_element=''scheduled'')',
   'LEFT JOIN public.eam_shutdowns d ON d.tenant_id=_tenant AND d.id=x.shutdown_id
    -- Une part planifiée en cours, ou un plan qui n''est pas fini, fait taire l''alerte ; une part planifiée passée, non.
    WHERE greatest((SELECT max(g.until_at) FROM public.downtime_stop_segments g WHERE g.tenant_id=_tenant AND g.stop_id=x.id AND g.time_element=''scheduled''),x.started_at,
        (d.end_date+1)::timestamp AT TIME ZONE z.timezone)<now()-make_interval(hours=>rule.stop_hours)
      AND (d.id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.downtime_stop_segments g WHERE g.tenant_id=_tenant AND g.stop_id=x.id AND g.until_at IS NULL AND g.time_element=''scheduled''))'),
  ('SELECT ''downtime-stop:''||id,''downtime_stop_open'',''warning'',','SELECT ''downtime-stop:''||id,''downtime_stop_open'',CASE WHEN class=''high'' THEN ''critical'' ELSE ''warning'' END,'),
  ('''since'',to_char(since,''YYYY-MM-DD"T"HH24:MI''))','''since'',to_char(since,''YYYY-MM-DD"T"HH24:MI''),''criticality'',class)')) v(old,new);

CREATE FUNCTION qerp_jobs.downtime_notice_tick() RETURNS TABLE(tenant_id uuid, sent integer, failed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
#variable_conflict use_column
DECLARE w record; x public.downtime_stops; _claims text := current_setting('request.jwt.claims',true); _sent integer; _failed integer; company uuid;
BEGIN
  FOR company IN SELECT m.tenant_id FROM public.tenant_modules m WHERE m.module_name='Downtime' AND m.status='active' AND qerp_module_internal.dt_maintenance_on(m.tenant_id) ORDER BY 1 LOOP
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
  END LOOP;
END $$;
SELECT qerp_module_internal.patch_function('qerp_jobs.downtime_alert_tick()'::regprocedure,'BEGIN
  FOR company IN','BEGIN
  PERFORM qerp_jobs.downtime_notice_tick();
  UPDATE public.erp_alerts a SET is_resolved=true,resolved_at=now(),resolved_by=''system'' WHERE a.module=''Downtime'' AND a.source_key LIKE ''downtime-%'' AND NOT a.is_resolved
    AND NOT EXISTS (SELECT 1 FROM public.tenant_modules m WHERE m.tenant_id=a.tenant_id AND m.module_name=''Downtime'' AND m.status=''active'');
  FOR company IN');

REVOKE ALL ON FUNCTION qerp_module_internal.dt_notice_settings(uuid), qerp_module_internal.dt_point_equipment(uuid,uuid,date), qerp_module_internal.dt_follow_equipment(uuid,uuid,uuid,uuid,date,boolean),
  qerp_module_internal.dt_breakdown(uuid,uuid), qerp_module_internal.dt_maintenance_on(uuid), qerp_module_internal.dt_notice_gap(uuid,uuid), qerp_module_internal.dt_send_notice(uuid,uuid,boolean),
  qerp_module_internal.dt_align_notice(uuid,uuid,timestamptz,timestamptz,boolean), qerp_module_internal.dt_follow_notice(uuid,uuid,timestamptz,timestamptz,boolean),
  qerp_module_internal.dt_drop_notice(uuid,uuid,text), qerp_module_internal.dt_gaps(uuid,timestamptz,timestamptz), qerp_jobs.downtime_notice_tick() FROM PUBLIC, anon, authenticated;
SELECT public.install_tenant_isolation_triggers();
