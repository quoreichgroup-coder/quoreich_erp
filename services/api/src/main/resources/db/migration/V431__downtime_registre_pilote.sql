-- V431 : registre synthétique des événements Downtime. Aucun indicateur publié, aucune écriture dans un autre module.
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('downtime.read','downtime','read','Consulter le pilote Downtime'),
  ('downtime.observe','downtime','observe','Observer les états Downtime'),
  ('downtime.declare','downtime','declare','Déclarer et clôturer les événements Downtime');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
  ('admin','downtime.read'),('admin','downtime.observe'),('admin','downtime.declare');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM public.erp_roles r
CROSS JOIN (VALUES ('downtime.read'),('downtime.observe'),('downtime.declare')) AS p(code)
WHERE r.is_system AND r.code='admin' ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE SEQUENCE public.downtime_pilot_event_number_seq;
REVOKE ALL ON SEQUENCE public.downtime_pilot_event_number_seq FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE public.downtime_pilot_points (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  point_ref text NOT NULL CHECK (point_ref ~ '^SYN-[A-Za-z0-9_-]+$'),
  company_ref text NOT NULL DEFAULT 'SYN-01' CHECK (company_ref = 'SYN-01'),
  site_ref text NOT NULL DEFAULT 'SYN-A' CHECK (site_ref = 'SYN-A'),
  line_ref text NOT NULL DEFAULT 'SYN-L1' CHECK (line_ref = 'SYN-L1'),
  label text NOT NULL,
  state text NOT NULL DEFAULT 'UNKNOWN' CHECK (state IN ('RUNNING','STOPPED','DEGRADED','IDLE','STANDBY','UNKNOWN')),
  observed_at timestamptz,
  observation text,
  observed_by uuid,
  PRIMARY KEY (tenant_id,point_ref)
);

CREATE TABLE public.downtime_pilot_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  event_no text NOT NULL UNIQUE,
  point_ref text NOT NULL,
  event_state text NOT NULL CHECK (event_state IN ('STOPPED','DEGRADED','IDLE','STANDBY','UNKNOWN')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  planned boolean NOT NULL DEFAULT false,
  reason_code text CHECK (reason_code IS NULL OR reason_code ~ '^SYN-[A-Za-z0-9_-]+$'),
  observation text,
  evidence_ref text CHECK (evidence_ref IS NULL OR evidence_ref ~ '^SYN-[A-Za-z0-9_-]+$'),
  source_system text NOT NULL DEFAULT 'MANUAL_SYNTHETIC' CHECK (source_system = 'MANUAL_SYNTHETIC'),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  closed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,point_ref) REFERENCES public.downtime_pilot_points(tenant_id,point_ref),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK ((status='OPEN' AND ended_at IS NULL) OR (status='CLOSED' AND ended_at IS NOT NULL))
);
CREATE UNIQUE INDEX downtime_pilot_one_open_per_point
  ON public.downtime_pilot_events(tenant_id,point_ref) WHERE status='OPEN';
CREATE INDEX downtime_pilot_events_tenant_started
  ON public.downtime_pilot_events(tenant_id,started_at DESC);

CREATE TABLE public.downtime_pilot_event_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL,
  event_id uuid NOT NULL,
  version integer NOT NULL,
  action text NOT NULL CHECK (action IN ('DECLARE','CONFIRM_RESUMPTION')),
  actor_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb NOT NULL,
  FOREIGN KEY (tenant_id,event_id) REFERENCES public.downtime_pilot_events(tenant_id,id),
  UNIQUE (tenant_id,event_id,version)
);

ALTER TABLE public.downtime_pilot_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.downtime_pilot_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.downtime_pilot_event_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.downtime_pilot_points,public.downtime_pilot_events,public.downtime_pilot_event_history
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.downtime_pilot(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $pilot$
DECLARE
  actor uuid := auth.uid();
  t uuid := public.get_user_tenant_id(auth.uid());
  points jsonb; events jsonb; summary jsonb;
  page_limit integer; page_offset integer;
  point_code text; new_state text; note text; evidence text;
  started timestamptz; ended timestamptz;
  event_id uuid; event_row public.downtime_pilot_events;
  expected_version integer;
  window_from timestamptz; window_to timestamptz; matching bigint;
  point_row public.downtime_pilot_points; other_no text;
  clock_tolerance constant interval := interval '5 minutes'; -- écart admis entre l'horloge du poste et celle du serveur
BEGIN
  IF actor IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
     OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Downtime');

  IF _action='snapshot' THEN
    IF public.has_permission(actor,'downtime.read') IS NOT TRUE THEN
      RAISE EXCEPTION 'Droit de lecture Downtime requis' USING ERRCODE='42501';
    END IF;
    IF coalesce(_data->>'limit','25') !~ '^[0-9]{1,3}$'
       OR coalesce(_data->>'offset','0') !~ '^[0-9]{1,6}$' THEN
      RAISE EXCEPTION 'Pagination invalide' USING ERRCODE='22023';
    END IF;
    page_limit := least(greatest(coalesce((_data->>'limit')::integer,25),1),100);
    page_offset := coalesce((_data->>'offset')::integer,0);
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'point_ref',p.point_ref,'company_ref',p.company_ref,'site_ref',p.site_ref,'line_ref',p.line_ref,
      'label',p.label,'state',p.state,'observed_at',p.observed_at,'observation',p.observation)
      ORDER BY p.point_ref),'[]'::jsonb) INTO points
    FROM public.downtime_pilot_points p WHERE p.tenant_id=t;
    -- Fenêtre facultative [from, to[ : les événements qui la chevauchent, et leur nombre total (matching_events),
    -- pour qu'un écran de relève lise toutes les pages au lieu de totaliser la première.
    BEGIN
      window_from := nullif(_data->>'from','')::timestamptz; window_to := nullif(_data->>'to','')::timestamptz;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
      RAISE EXCEPTION 'Période invalide' USING ERRCODE='22023';
    END;
    SELECT count(*) INTO matching FROM public.downtime_pilot_events
      WHERE tenant_id=t AND (window_to IS NULL OR started_at<window_to)
        AND (window_from IS NULL OR ended_at IS NULL OR ended_at>window_from);
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',e.id,'event_no',e.event_no,'point_ref',e.point_ref,'event_state',e.event_state,
      'started_at',e.started_at,'ended_at',e.ended_at,'planned',e.planned,'reason_code',e.reason_code,
      'observation',e.observation,'evidence_ref',e.evidence_ref,'status',e.status,'version',e.version,
      'source_system',e.source_system) ORDER BY e.started_at DESC,e.id),'[]'::jsonb)
      INTO events FROM (SELECT * FROM public.downtime_pilot_events
        WHERE tenant_id=t AND (window_to IS NULL OR started_at<window_to)
          AND (window_from IS NULL OR ended_at IS NULL OR ended_at>window_from)
        ORDER BY started_at DESC,id LIMIT page_limit OFFSET page_offset) e;
    SELECT jsonb_build_object(
      'total_events',(SELECT count(*) FROM public.downtime_pilot_events WHERE tenant_id=t),
      'open_events',(SELECT count(*) FROM public.downtime_pilot_events WHERE tenant_id=t AND status='OPEN'),
      'closed_stop_seconds',(SELECT coalesce(sum(extract(epoch FROM ended_at-started_at))::bigint,0)
        FROM public.downtime_pilot_events WHERE tenant_id=t AND status='CLOSED' AND event_state='STOPPED'),
      'planned_events',(SELECT count(*) FROM public.downtime_pilot_events WHERE tenant_id=t AND planned),
      'unplanned_events',(SELECT count(*) FROM public.downtime_pilot_events WHERE tenant_id=t AND NOT planned),
      'unknown_points',(SELECT count(*) FROM public.downtime_pilot_points WHERE tenant_id=t AND state='UNKNOWN'))
      INTO summary;
    RETURN jsonb_build_object('tenant_id',t,'points',points,'events',events,'summary',summary,
      'matching_events',matching,'limit',page_limit,'offset',page_offset,'provisional',true);
  END IF;

  IF _action='initialize_synthetic_points' THEN
    IF public.has_permission(actor,'downtime.declare') IS NOT TRUE THEN
      RAISE EXCEPTION 'Droit de déclaration Downtime requis' USING ERRCODE='42501';
    END IF;
    INSERT INTO public.downtime_pilot_points(tenant_id,point_ref,label) VALUES
      (t,'SYN-P1','Point de concassage'),
      (t,'SYN-P2A','Convoyeur principal'),
      (t,'SYN-P2B','Convoyeur de secours'),
      (t,'SYN-P3','Alimentation traitement')
    ON CONFLICT (tenant_id,point_ref) DO NOTHING;
    RETURN jsonb_build_object('tenant_id',t,'status','READY');
  END IF;

  IF _action='observe_point' THEN
    IF public.has_permission(actor,'downtime.observe') IS NOT TRUE THEN
      RAISE EXCEPTION 'Droit d’observation Downtime requis' USING ERRCODE='42501';
    END IF;
    point_code := _data->>'point_ref'; new_state := _data->>'state'; note := nullif(btrim(_data->>'observation'),'');
    IF new_state IS NULL OR new_state NOT IN ('RUNNING','STOPPED','DEGRADED','IDLE','STANDBY','UNKNOWN')
       OR point_code IS NULL OR length(coalesce(note,''))>500 THEN
      RAISE EXCEPTION 'Observation invalide' USING ERRCODE='22023';
    END IF;
    PERFORM 1 FROM public.downtime_pilot_points WHERE tenant_id=t AND point_ref=point_code FOR UPDATE;
    IF new_state='RUNNING' AND EXISTS (SELECT 1 FROM public.downtime_pilot_events
      WHERE tenant_id=t AND point_ref=point_code AND status='OPEN') THEN
      RAISE EXCEPTION 'Confirmer d’abord la reprise de l’événement ouvert' USING ERRCODE='22023';
    END IF;
    UPDATE public.downtime_pilot_points SET state=new_state,observation=note,observed_at=now(),observed_by=actor
      WHERE tenant_id=t AND point_ref=point_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'Point opérationnel inconnu' USING ERRCODE='22023'; END IF;
    RETURN jsonb_build_object('tenant_id',t,'point_ref',point_code,'state',new_state,'observed_at',now());
  END IF;

  IF _action='declare_event' THEN
    IF public.has_permission(actor,'downtime.declare') IS NOT TRUE THEN
      RAISE EXCEPTION 'Droit de déclaration Downtime requis' USING ERRCODE='42501';
    END IF;
    point_code := _data->>'point_ref'; new_state := _data->>'event_state';
    note := nullif(btrim(_data->>'observation'),''); evidence := nullif(btrim(_data->>'evidence_ref'),'');
    IF new_state IS NULL OR new_state NOT IN ('STOPPED','DEGRADED','IDLE','STANDBY','UNKNOWN')
       OR point_code IS NULL OR length(coalesce(note,''))>500
       OR (evidence IS NOT NULL AND evidence !~ '^SYN-[A-Za-z0-9_-]+$')
       OR jsonb_typeof(_data->'planned') IS DISTINCT FROM 'boolean'
       OR coalesce(_data->>'started_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|\+00:00)$' THEN
      RAISE EXCEPTION 'Événement invalide' USING ERRCODE='22023';
    END IF;
    BEGIN started := (_data->>'started_at')::timestamptz;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
      RAISE EXCEPTION 'Début invalide' USING ERRCODE='22023'; END;
    IF started > now()+clock_tolerance THEN
      RAISE EXCEPTION 'Le début de l’événement ne peut pas être dans le futur' USING ERRCODE='22023';
    END IF;
    -- Le verrou du point met en file les déclarations concurrentes : les contrôles suivants restent vrais.
    SELECT * INTO point_row FROM public.downtime_pilot_points WHERE tenant_id=t AND point_ref=point_code FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Point opérationnel inconnu' USING ERRCODE='22023'; END IF;
    SELECT event_no INTO other_no FROM public.downtime_pilot_events WHERE tenant_id=t AND point_ref=point_code AND status='OPEN';
    IF FOUND THEN
      RAISE EXCEPTION 'L’événement % est encore ouvert sur ce point : confirmez d’abord sa reprise', other_no USING ERRCODE='22023';
    END IF;
    SELECT event_no INTO other_no FROM public.downtime_pilot_events
      WHERE tenant_id=t AND point_ref=point_code AND ended_at>started ORDER BY ended_at DESC LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Le début précède la fin de l’événement % déjà clos sur ce point', other_no USING ERRCODE='22023';
    END IF;
    -- L'écran saisit à la minute : une marche observée dans la même minute ne contredit pas l'arrêt.
    IF point_row.state='RUNNING' AND date_trunc('minute',point_row.observed_at)>started THEN
      RAISE EXCEPTION 'Le point a été observé en marche après ce début : corrigez l’heure de début' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.downtime_pilot_events(tenant_id,event_no,point_ref,event_state,started_at,planned,
      observation,evidence_ref,created_by)
    VALUES (t,'DT-'||lpad(nextval('public.downtime_pilot_event_number_seq')::text,8,'0'),
      point_code,new_state,started,(_data->>'planned')::boolean,note,evidence,actor)
    RETURNING * INTO event_row;
    -- Une observation plus récente que le début reste l'état courant du point ; une marche est toujours remplacée.
    UPDATE public.downtime_pilot_points SET state=new_state,observed_at=greatest(observed_at,started),observation=note,observed_by=actor
      WHERE tenant_id=t AND point_ref=point_code AND (observed_at IS NULL OR observed_at<=started OR state='RUNNING');
    INSERT INTO public.downtime_pilot_event_history(tenant_id,event_id,version,action,actor_id,snapshot)
      VALUES (t,event_row.id,event_row.version,'DECLARE',actor,to_jsonb(event_row));
    RETURN jsonb_build_object('tenant_id',t,'id',event_row.id,'event_no',event_row.event_no,'status','OPEN');
  END IF;

  IF _action='confirm_resumption' THEN
    IF public.has_permission(actor,'downtime.declare') IS NOT TRUE THEN
      RAISE EXCEPTION 'Droit de clôture Downtime requis' USING ERRCODE='42501';
    END IF;
    IF (_data->>'event_id') IS NULL OR coalesce(_data->>'version','') !~ '^[1-9][0-9]*$'
       OR coalesce(_data->>'ended_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|\+00:00)$' THEN
      RAISE EXCEPTION 'Confirmation invalide' USING ERRCODE='22023';
    END IF;
    BEGIN event_id := (_data->>'event_id')::uuid; ended := (_data->>'ended_at')::timestamptz;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format OR invalid_text_representation THEN
      RAISE EXCEPTION 'Identifiant ou date invalide' USING ERRCODE='22023'; END;
    expected_version := (_data->>'version')::integer;
    IF ended > now()+clock_tolerance THEN
      RAISE EXCEPTION 'L’heure de reprise ne peut pas être dans le futur' USING ERRCODE='22023';
    END IF;
    -- Même ordre de verrouillage que declare_event : le point, puis l'événement.
    SELECT p.* INTO point_row FROM public.downtime_pilot_points p
      JOIN public.downtime_pilot_events ev ON ev.tenant_id=p.tenant_id AND ev.point_ref=p.point_ref
      WHERE ev.id=event_id AND ev.tenant_id=t FOR UPDATE OF p;
    SELECT * INTO event_row FROM public.downtime_pilot_events WHERE id=event_id AND tenant_id=t FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Événement introuvable' USING ERRCODE='22023'; END IF;
    IF event_row.status<>'OPEN' THEN
      RAISE EXCEPTION 'L’événement % est déjà clos', event_row.event_no USING ERRCODE='22023';
    END IF;
    IF event_row.version<>expected_version THEN
      RAISE EXCEPTION 'L’événement % a été modifié : rechargez la page', event_row.event_no USING ERRCODE='40001';
    END IF;
    IF ended<event_row.started_at THEN
      RAISE EXCEPTION 'L’heure de reprise précède le début de l’arrêt' USING ERRCODE='22023';
    END IF;
    IF point_row.state='STOPPED' AND point_row.observed_at>event_row.started_at AND date_trunc('minute',point_row.observed_at)>ended THEN
      RAISE EXCEPTION 'Le point a encore été observé à l’arrêt après cette heure de reprise' USING ERRCODE='22023';
    END IF;
    UPDATE public.downtime_pilot_events SET ended_at=ended,status='CLOSED',version=version+1,closed_by=actor,updated_at=now()
      WHERE id=event_id AND tenant_id=t RETURNING * INTO event_row;
    UPDATE public.downtime_pilot_points SET state='RUNNING',observed_at=ended,observation='Reprise confirmée',observed_by=actor
      WHERE tenant_id=t AND point_ref=event_row.point_ref AND (observed_at IS NULL OR date_trunc('minute',observed_at)<=ended);
    INSERT INTO public.downtime_pilot_event_history(tenant_id,event_id,version,action,actor_id,snapshot)
      VALUES (t,event_row.id,event_row.version,'CONFIRM_RESUMPTION',actor,to_jsonb(event_row));
    RETURN jsonb_build_object('tenant_id',t,'id',event_row.id,'event_no',event_row.event_no,'status','CLOSED',
      'version',event_row.version);
  END IF;

  RAISE EXCEPTION 'Action Downtime inconnue' USING ERRCODE='22023';
END $pilot$;
REVOKE ALL ON FUNCTION public.downtime_pilot(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.downtime_pilot(text,jsonb) TO authenticated;

-- Politiques restrictives du module, comme pour la Production (V328).
DO $policies$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity
      AND public.company_resource_module(c.relname)='Downtime' ORDER BY c.relname
  LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Downtime''))) WITH CHECK ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))', t);
  END LOOP;
END $policies$;

-- Règle commune (V55) : contrôle de société sur les nouvelles clés étrangères.
SELECT public.install_tenant_isolation_triggers();
