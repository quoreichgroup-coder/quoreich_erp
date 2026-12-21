-- V413 : demandes de sauvegarde (Dump) et de rechargement (Load) d'une société, exécutées par le service de sauvegarde.
--
-- L'application DEMANDE, elle n'exécute pas : son rôle ne contourne jamais la RLS, alors qu'un Load doit remplacer une
-- société entière, déclencheurs neutralisés. Le service (scripts/sauvegarde/service.sh, sur site) a son propre accès.
--
-- Le journal est dans qerp_jobs, hors des données de la société : un Load remplace TOUTES les tables de la société dans
-- public et effacerait sa propre demande. D'où l'absence de clé étrangère et le nom des personnes recopié.
--
-- Load : archive produite par ce service pour cette même société, nom exact de la société, motif, et décision d'une
-- AUTRE personne que le demandeur. Le nuage a les mêmes objets mais aucun service : toute demande y est refusée.

CREATE TABLE qerp_jobs.backup_service (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_seen timestamptz NOT NULL DEFAULT now(),
  last_full_backup timestamptz,
  last_full_error text
);

CREATE TABLE qerp_jobs.backup_archives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  file_name text NOT NULL UNIQUE CHECK (file_name ~ '^[A-Za-z0-9._-]+\.tar\.gz$'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  schema_version text NOT NULL,
  row_count bigint NOT NULL,
  file_count integer NOT NULL,
  missing_files integer NOT NULL,
  size_bytes bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX backup_archives_tenant ON qerp_jobs.backup_archives (tenant_id, created_at DESC);

CREATE TABLE qerp_jobs.backup_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  tenant_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('dump', 'load')),
  archive_id uuid REFERENCES qerp_jobs.backup_archives (id),
  status text NOT NULL CHECK (status IN ('pending_approval', 'queued', 'running', 'done', 'failed', 'rejected', 'cancelled')),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  requested_by uuid NOT NULL,
  requested_by_name text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_comment text,
  started_at timestamptz,
  finished_at timestamptz,
  message text,
  CHECK (kind = 'dump' OR archive_id IS NOT NULL),
  CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CHECK (kind = 'dump' OR status NOT IN ('queued', 'running', 'done') OR decided_by IS NOT NULL)
);
CREATE INDEX backup_requests_tenant ON qerp_jobs.backup_requests (tenant_id, requested_at DESC);
-- Une seule demande en cours par société.
CREATE UNIQUE INDEX backup_requests_one_active ON qerp_jobs.backup_requests (tenant_id)
 WHERE status IN ('pending_approval', 'queued', 'running');

INSERT INTO public.erp_permission_catalog (code, module, action, label) VALUES
  ('backups.run', 'backups', 'run', 'Sauvegarder la société (Dump)'),
  ('backups.load', 'backups', 'load', 'Recharger la société depuis une archive (Load)');
INSERT INTO public.erp_system_role_permissions (role_code, permission_code) VALUES ('admin', 'backups.run'), ('admin', 'backups.load');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code = r.code
 WHERE r.is_system AND p.permission_code IN ('backups.run', 'backups.load')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- Société de l'appelant, après contrôle du droit.
CREATE FUNCTION qerp_jobs.backup_tenant(_permission text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), _permission) THEN
    RAISE EXCEPTION 'Droit requis : %', _permission USING ERRCODE = '42501';
  END IF;
  RETURN _tenant;
END $$;

CREATE FUNCTION qerp_jobs.backup_insert(_tenant uuid, _kind text, _archive uuid, _status text, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _id uuid;
BEGIN
  IF btrim(coalesce(_reason, '')) = '' THEN RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM qerp_jobs.backup_service WHERE last_seen > now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'Le service de sauvegarde ne répond pas. Il existe seulement sur site : vérifier qu''il est démarré.' USING ERRCODE = 'QG061';
  END IF;
  INSERT INTO qerp_jobs.backup_requests (tenant_id, tenant_name, kind, archive_id, status, reason, requested_by, requested_by_name)
  SELECT _tenant, t.name, _kind, _archive, _status, btrim(_reason), auth.uid(),
         coalesce((SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()), auth.uid()::text)
    FROM public.tenants t WHERE t.id = _tenant RETURNING id INTO _id;
  RETURN _id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Une demande est déjà en cours pour cette société' USING ERRCODE = 'QG061';
END $$;

CREATE FUNCTION public.request_company_dump(_reason text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT qerp_jobs.backup_insert(qerp_jobs.backup_tenant('backups.run'), 'dump', NULL, 'queued', _reason);
$$;

CREATE FUNCTION public.request_company_load(_archive_id uuid, _company_name text, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_jobs.backup_tenant('backups.load');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM qerp_jobs.backup_archives WHERE id = _archive_id AND tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Archive introuvable pour cette société' USING ERRCODE = 'QG061';
  END IF;
  IF _company_name IS DISTINCT FROM (SELECT name FROM public.tenants WHERE id = _tenant) THEN
    RAISE EXCEPTION 'Saisir le nom exact de la société : ses données actuelles seront remplacées' USING ERRCODE = 'QG061';
  END IF;
  RETURN qerp_jobs.backup_insert(_tenant, 'load', _archive_id, 'pending_approval', _reason);
END $$;

CREATE FUNCTION public.decide_company_load(_request_id uuid, _approve boolean, _comment text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_jobs.backup_tenant('backups.load'); _r qerp_jobs.backup_requests%ROWTYPE;
BEGIN
  SELECT * INTO _r FROM qerp_jobs.backup_requests WHERE id = _request_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR _r.status <> 'pending_approval' THEN RAISE EXCEPTION 'Aucune demande à décider' USING ERRCODE = 'QG061'; END IF;
  IF _r.requested_by = auth.uid() THEN
    RAISE EXCEPTION 'La décision revient à une autre personne que le demandeur' USING ERRCODE = 'QG061';
  END IF;
  IF _approve IS NULL OR (NOT _approve AND btrim(coalesce(_comment, '')) = '') THEN
    RAISE EXCEPTION 'Motif du refus obligatoire' USING ERRCODE = '22023';
  END IF;
  UPDATE qerp_jobs.backup_requests SET status = CASE WHEN _approve THEN 'queued' ELSE 'rejected' END, decided_by = auth.uid(),
         decided_by_name = coalesce((SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()), auth.uid()::text),
         decided_at = now(), decision_comment = nullif(btrim(_comment), ''), finished_at = CASE WHEN _approve THEN NULL ELSE now() END
   WHERE id = _request_id;
  RETURN CASE WHEN _approve THEN 'queued' ELSE 'rejected' END;
END $$;

-- Annulation par le demandeur, tant que le service n'a pas commencé.
CREATE FUNCTION public.cancel_backup_request(_request_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  UPDATE qerp_jobs.backup_requests SET status = 'cancelled', finished_at = now()
   WHERE id = _request_id AND tenant_id = _tenant AND requested_by = auth.uid() AND status IN ('pending_approval', 'queued');
  IF NOT FOUND THEN RAISE EXCEPTION 'Seul le demandeur annule, avant le début de l''exécution' USING ERRCODE = 'QG061'; END IF;
END $$;

-- Ce que l'écran montre : jamais un chemin du serveur, jamais une autre société.
CREATE FUNCTION public.backup_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT (public.has_permission(auth.uid(), 'backups.run') OR public.has_permission(auth.uid(), 'backups.load')) THEN
    RAISE EXCEPTION 'Droit requis : backups.run ou backups.load' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'service_available', EXISTS (SELECT 1 FROM qerp_jobs.backup_service WHERE last_seen > now() - interval '5 minutes'),
    'last_full_backup', (SELECT last_full_backup FROM qerp_jobs.backup_service),
    'full_backup_failing', coalesce((SELECT last_full_error IS NOT NULL FROM qerp_jobs.backup_service), false),
    'archives', coalesce((SELECT jsonb_agg(to_jsonb(a) - 'tenant_id' ORDER BY a.created_at DESC) FROM qerp_jobs.backup_archives a WHERE a.tenant_id = _tenant), '[]'),
    'requests', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'tenant_id' || jsonb_build_object('mine', r.requested_by = auth.uid()) ORDER BY r.requested_at DESC)
       FROM (SELECT * FROM qerp_jobs.backup_requests WHERE tenant_id = _tenant ORDER BY requested_at DESC LIMIT 200) r), '[]'));
END $$;

REVOKE ALL ON qerp_jobs.backup_service, qerp_jobs.backup_archives, qerp_jobs.backup_requests FROM PUBLIC;
REVOKE ALL ON FUNCTION qerp_jobs.backup_tenant(text), qerp_jobs.backup_insert(uuid, text, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.request_company_dump(text), public.request_company_load(uuid, text, text),
  public.decide_company_load(uuid, boolean, text), public.cancel_backup_request(uuid), public.backup_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_company_dump(text), public.request_company_load(uuid, text, text),
  public.decide_company_load(uuid, boolean, text), public.cancel_backup_request(uuid), public.backup_overview() TO authenticated;
DO $droits$
DECLARE _r text;
BEGIN
  FOREACH _r IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'qerp_api'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN
      EXECUTE format('REVOKE ALL ON qerp_jobs.backup_service, qerp_jobs.backup_archives, qerp_jobs.backup_requests FROM %I', _r);
      EXECUTE format('REVOKE ALL ON FUNCTION qerp_jobs.backup_tenant(text), qerp_jobs.backup_insert(uuid, text, uuid, text, text) FROM %I', _r);
    END IF;
  END LOOP;
END $droits$;

SELECT public.install_tenant_isolation_triggers();
