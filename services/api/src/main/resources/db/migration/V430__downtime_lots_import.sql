-- V430 : Downtime, module et lots d'import synthétiques en attente de revue (F024).
-- Aucun événement opérationnel ni indicateur n'est créé ici.
-- Keep the latest catalog snapshot and add Downtime without rewriting older module entries.
DO $catalog_extension$
DECLARE existing jsonb := public.company_module_catalog();
BEGIN
  IF existing ? 'Downtime' THEN
    RAISE EXCEPTION 'Downtime already exists in company module catalog';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.company_module_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $body$ SELECT %L::jsonb || %L::jsonb $body$',
    existing::text,
    '{"Downtime":{"code":"Downtime","label":"Downtime","description":"Événements et imports historiques Downtime.","icon":"Clock3","dependencies":[],"aliases":["DT"],"settingsPath":"/downtime/settings"}}'
  );
END $catalog_extension$;

-- Les tables downtime_* appartiennent au module Downtime : mêmes politiques restrictives que les autres modules.
DO $module$
DECLARE
  _def text := pg_get_functiondef('public.company_resource_module(text)'::regprocedure);
  _maint constant text := $q$WHEN _name ~ '^eam_' OR _name='maintenance' THEN 'Maintenance'$q$;
BEGIN
  IF position(_maint IN _def) = 0 THEN
    RAISE EXCEPTION 'V430 : company_resource_module ne correspond pas à la définition attendue';
  END IF;
  EXECUTE replace(_def, _maint, _maint || E'\n WHEN _name ~ ''^downtime_'' THEN ''Downtime''');
END $module$;

INSERT INTO public.erp_permission_catalog(code,module,action,label)
VALUES ('downtime.import','downtime','import','Préparer les imports historiques Downtime');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
VALUES ('admin','downtime.import');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'downtime.import' FROM public.erp_roles r WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE TABLE public.downtime_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  source_system text NOT NULL CHECK (source_system = 'SYNTHETIC_SOURCE'),
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  received_count integer NOT NULL CHECK (received_count BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status = 'PENDING_REVIEW'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id)
);

CREATE TABLE public.downtime_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  source_line integer NOT NULL CHECK (source_line > 1),
  source_event_id text NOT NULL CHECK (source_event_id ~ '^SYN-[A-Za-z0-9_-]+$'),
  source_revision integer NOT NULL CHECK (source_revision > 0),
  source_payload jsonb NOT NULL CHECK (jsonb_typeof(source_payload) = 'object'),
  status text NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status = 'PENDING_REVIEW'),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,batch_id) REFERENCES public.downtime_import_batches(tenant_id,id),
  UNIQUE (tenant_id,batch_id,source_line)
);

ALTER TABLE public.downtime_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.downtime_import_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.downtime_import_batches,public.downtime_import_rows FROM PUBLIC,anon,authenticated,service_role;

-- Le nom du fuseau est contrôlé une seule fois par lot dans downtime_import : pg_timezone_names relit tout le
-- répertoire des fuseaux à chaque appel (environ 27 ms), soit près d'une minute pour 1 000 lignes.
CREATE FUNCTION qerp_module_internal.dt_import_instant(_local text,_zone text,_offset text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $instant$
DECLARE local_time timestamp; offset_minutes integer; utc_time timestamptz;
BEGIN
  IF _local IS NULL OR _local !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}$'
     OR _offset IS NULL OR _offset !~ '^[+-](0[0-9]|1[0-4]):[0-5][0-9]$'
     OR _zone IS NULL THEN
    RAISE EXCEPTION 'Date, fuseau ou décalage invalide' USING ERRCODE='22023';
  END IF;
  BEGIN
    local_time := _local::timestamp;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'Date locale invalide' USING ERRCODE='22023';
  END;
  IF to_char(local_time,'YYYY-MM-DD"T"HH24:MI:SS') <> _local THEN
    RAISE EXCEPTION 'Date locale invalide' USING ERRCODE='22023';
  END IF;
  offset_minutes := (substring(_offset from 2 for 2)::integer*60 + substring(_offset from 5 for 2)::integer)
    * CASE WHEN left(_offset,1)='-' THEN -1 ELSE 1 END;
  IF abs(offset_minutes) > 840 THEN
    RAISE EXCEPTION 'Décalage UTC invalide' USING ERRCODE='22023';
  END IF;
  utc_time := (local_time - make_interval(mins => offset_minutes)) AT TIME ZONE 'UTC';
  IF utc_time AT TIME ZONE _zone <> local_time THEN
    RAISE EXCEPTION 'Décalage incohérent avec le fuseau' USING ERRCODE='22023';
  END IF;
  RETURN utc_time;
END $instant$;

CREATE FUNCTION qerp_module_internal.dt_import_validate_row(_entry jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $validate$
DECLARE field text; start_time timestamptz; end_time timestamptz; recorded_time timestamptz;
BEGIN
  FOREACH field IN ARRAY ARRAY['company_ref','site_ref','point_ref','recorded_at_utc','source_quality','event_state'] LOOP
    IF nullif(btrim(_entry->>field),'') IS NULL THEN
      RAISE EXCEPTION 'Champ source obligatoire : %',field USING ERRCODE='22023';
    END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['company_ref','site_ref','point_ref','line_ref','equipment_ref','shift_ref','eam_reference','reason_code'] LOOP
    IF nullif(btrim(_entry->>field),'') IS NOT NULL AND _entry->>field !~ '^SYN-' THEN
      RAISE EXCEPTION 'Référence synthétique attendue : %',field USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF _entry->>'event_state' NOT IN ('RUNNING','STOPPED','UNKNOWN','DEGRADED','IDLE','STANDBY') THEN
    RAISE EXCEPTION 'État opérationnel invalide' USING ERRCODE='22023';
  END IF;
  IF nullif(btrim(_entry->>'reason_code'),'') IS NOT NULL AND nullif(btrim(_entry->>'reason_version'),'') IS NULL THEN
    RAISE EXCEPTION 'Version du motif requise' USING ERRCODE='22023';
  END IF;
  IF _entry->>'recorded_at_utc' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|\+00:00)$' THEN
    RAISE EXCEPTION 'Horodatage de consignation UTC invalide' USING ERRCODE='22023';
  END IF;
  BEGIN
    recorded_time := (_entry->>'recorded_at_utc')::timestamptz;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'Horodatage de consignation UTC invalide' USING ERRCODE='22023';
  END;
  IF to_char(recorded_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS') <> left(_entry->>'recorded_at_utc',19) THEN
    RAISE EXCEPTION 'Horodatage de consignation UTC invalide' USING ERRCODE='22023';
  END IF;
  start_time := qerp_module_internal.dt_import_instant(_entry->>'event_start_local',_entry->>'timezone_iana',_entry->>'utc_offset_start');
  IF nullif(_entry->>'event_end_local','') IS NULL THEN
    IF nullif(_entry->>'utc_offset_end','') IS NOT NULL THEN
      RAISE EXCEPTION 'Décalage de fin sans heure de fin' USING ERRCODE='22023';
    END IF;
  ELSE
    end_time := qerp_module_internal.dt_import_instant(_entry->>'event_end_local',_entry->>'timezone_iana',_entry->>'utc_offset_end');
    IF end_time < start_time THEN
      RAISE EXCEPTION 'Fin antérieure au début' USING ERRCODE='22023';
    END IF;
  END IF;
END $validate$;

REVOKE ALL ON FUNCTION qerp_module_internal.dt_import_instant(text,text,text),
  qerp_module_internal.dt_import_validate_row(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.downtime_import(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE
  t uuid := public.get_user_tenant_id(auth.uid());
  actor uuid := auth.uid();
  batch_id uuid;
  entry jsonb;
  n integer;
  unknown_zones text;
BEGIN
  IF actor IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
     OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Downtime');
  IF public.has_permission(actor,'downtime.import') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit d’import Downtime requis' USING ERRCODE='42501';
  END IF;
  IF _action <> 'stage_synthetic_batch' THEN
    RAISE EXCEPTION 'Action Downtime inconnue' USING ERRCODE='22023';
  END IF;
  IF _data-ARRAY['expected_tenant','file_sha256','rows'] <> '{}'::jsonb
     OR _data->>'file_sha256' !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(_data->'rows') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Lot d’import invalide' USING ERRCODE='22023';
  END IF;
  -- Le JSON répète le nom des colonnes à chaque ligne : il est plus lourd que le CSV de 1 Mio qu'il transporte.
  IF octet_length(_data::text) > 8388608 THEN
    RAISE EXCEPTION 'Lot trop volumineux (8 Mio au maximum après lecture) : retirez des colonnes ou des lignes' USING ERRCODE='22023';
  END IF;
  n := jsonb_array_length(_data->'rows');
  IF n < 1 OR n > 1000 THEN RAISE EXCEPTION 'Un lot compte de 1 à 1 000 lignes' USING ERRCODE='22023'; END IF;
  SELECT string_agg(DISTINCT x.value->>'timezone_iana', ', ') INTO unknown_zones
  FROM jsonb_array_elements(_data->'rows') AS x(value)
  WHERE x.value->>'timezone_iana' NOT IN (SELECT z.name FROM pg_catalog.pg_timezone_names z);
  IF unknown_zones IS NOT NULL THEN
    RAISE EXCEPTION 'Fuseau inconnu : %', left(unknown_zones,200) USING ERRCODE='22023';
  END IF;
  -- Chaque ligne reste une pièce en attente : son acceptation métier demandera une décision explicite.
  FOR entry IN SELECT value FROM jsonb_array_elements(_data->'rows') LOOP
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
      OR coalesce(entry->>'source_line','') !~ '^[1-9][0-9]{0,6}$' OR (entry->>'source_line')::integer < 2 THEN
      RAISE EXCEPTION 'Numéro de ligne source invalide' USING ERRCODE='22023';
    END IF;
    IF coalesce(entry->>'source_event_id','') !~ '^SYN-[A-Za-z0-9_-]+$' THEN
      RAISE EXCEPTION 'Ligne % : identifiant source attendu au format SYN-…', entry->>'source_line' USING ERRCODE='22023';
    END IF;
    IF coalesce(entry->>'source_revision','') !~ '^[1-9][0-9]{0,8}$' THEN
      RAISE EXCEPTION 'Ligne % : révision source entière, à partir de 1', entry->>'source_line' USING ERRCODE='22023';
    END IF;
    IF entry->>'source_system' IS DISTINCT FROM 'SYNTHETIC_SOURCE' THEN
      RAISE EXCEPTION 'Ligne % : source SYNTHETIC_SOURCE attendue', entry->>'source_line' USING ERRCODE='22023';
    END IF;
    BEGIN
      PERFORM qerp_module_internal.dt_import_validate_row(entry);
    EXCEPTION WHEN invalid_parameter_value THEN
      RAISE EXCEPTION 'Ligne % : %', entry->>'source_line', SQLERRM USING ERRCODE='22023';
    END;
  END LOOP;
  INSERT INTO public.downtime_import_batches(tenant_id,source_system,file_sha256,received_count,created_by)
  VALUES (t,'SYNTHETIC_SOURCE',_data->>'file_sha256',n,actor) RETURNING id INTO batch_id;
  INSERT INTO public.downtime_import_rows(tenant_id,batch_id,source_line,source_event_id,source_revision,source_payload)
  SELECT t,batch_id,(x.value->>'source_line')::integer,x.value->>'source_event_id',
    (x.value->>'source_revision')::integer,x.value
  FROM jsonb_array_elements(_data->'rows') AS x(value);
  RETURN jsonb_build_object('tenant_id',t,'batch_id',batch_id,'received_count',n,'status','PENDING_REVIEW');
END $fn$;

REVOKE ALL ON FUNCTION public.downtime_import(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.downtime_import(text,jsonb) TO authenticated;
