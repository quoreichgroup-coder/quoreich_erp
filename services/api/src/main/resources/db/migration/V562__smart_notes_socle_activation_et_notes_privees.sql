-- V562 : Smart Notes, socle (lots WP02 et WP07) — fonctionnalités activables par société et par module, notes privées.
--
-- 1. Fonctionnalités activables (schéma fermé qerp_capabilities, porté par l'Administration, réutilisable par une autre
--    fonctionnalité) : catalogue, demande, décision par une AUTRE personne, mise en service, journal. Tout est ÉTEINT par
--    défaut : aucune ligne n'est créée à l'installation, à la mise à jour ni à l'activation du module parent. L'état
--    effectif exige en plus le module parent actif ; quand le parent est désactivé, la fonctionnalité est éteinte et les
--    demandes ouvertes sont périmées, de sorte que le retour du parent ne la rallume pas.
-- 2. Notes personnelles (schéma fermé qerp_notes) : aucune lecture directe, aucune politique à contourner ; seules les
--    fonctions ci-dessous y accèdent, et uniquement pour l'auteur, dans sa société. Un administrateur ne lit pas les
--    notes d'autrui. Le journal ne contient jamais ni titre ni contenu.
--
-- Hors de ce lot : périmètre par site (aucune habilitation par site n'existe : société seulement), calculatrice,
-- insertion dans les formulaires, interface.

CREATE SCHEMA qerp_capabilities;
CREATE SCHEMA qerp_notes;
REVOKE ALL ON SCHEMA qerp_capabilities, qerp_notes FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------------------------------
-- Fonctionnalités activables
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE qerp_capabilities.catalog (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text NOT NULL CHECK (btrim(label) <> ''),
  use_permission text NOT NULL REFERENCES public.erp_permission_catalog (code)
);

-- Modules dans lesquels une fonctionnalité peut être demandée. Compatible ne veut pas dire activée.
CREATE TABLE qerp_capabilities.catalog_modules (
  capability text NOT NULL REFERENCES qerp_capabilities.catalog (code) ON DELETE CASCADE,
  module text NOT NULL CHECK (public.canonical_company_module(module) IS NOT NULL AND public.canonical_company_module(module) = module),
  PRIMARY KEY (capability, module)
);

CREATE TABLE qerp_capabilities.requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  capability text NOT NULL,
  module text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'applied', 'expired')),
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 500),
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_comment text CHECK (decision_comment IS NULL OR char_length(decision_comment) <= 500),
  applied_by uuid,
  applied_at timestamptz,
  FOREIGN KEY (capability, module) REFERENCES qerp_capabilities.catalog_modules (capability, module),
  CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CHECK (status NOT IN ('approved', 'rejected', 'applied') OR decided_by IS NOT NULL)
);
CREATE INDEX capability_requests_tenant ON qerp_capabilities.requests (tenant_id, requested_at DESC);
-- Une seule demande ouverte par société, fonctionnalité et module.
CREATE UNIQUE INDEX capability_requests_one_open ON qerp_capabilities.requests (tenant_id, capability, module)
 WHERE status IN ('pending', 'approved');

-- Pas de ligne = éteint.
CREATE TABLE qerp_capabilities.activations (
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  capability text NOT NULL,
  module text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  request_id uuid REFERENCES qerp_capabilities.requests (id),
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, capability, module),
  FOREIGN KEY (capability, module) REFERENCES qerp_capabilities.catalog_modules (capability, module)
);

-- Journal administratif : qui, quoi, quand, sur quelle demande. Jamais de contenu utilisateur. Sans clé étrangère : il
-- survit à la société et aux demandes.
CREATE TABLE qerp_capabilities.events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL,
  capability text NOT NULL,
  module text NOT NULL,
  action text NOT NULL CHECK (action IN ('requested', 'approved', 'rejected', 'withdrawn', 'enabled', 'disabled', 'suspended')),
  actor uuid,
  request_id uuid,
  version integer,
  reason text CHECK (reason IS NULL OR char_length(reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX capability_events_tenant ON qerp_capabilities.events (tenant_id, seq DESC);

CREATE FUNCTION qerp_capabilities.guard_events() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Le journal des fonctionnalités ne se modifie pas' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER trg_guard_capability_events BEFORE UPDATE OR DELETE ON qerp_capabilities.events
 FOR EACH ROW EXECUTE FUNCTION qerp_capabilities.guard_events();

INSERT INTO public.erp_permission_catalog (code, module, action, label) VALUES
  ('capabilities.request', 'capabilities', 'request', 'Demander l''activation d''une fonctionnalité'),
  ('capabilities.decide', 'capabilities', 'decide', 'Approuver ou refuser une demande d''activation de fonctionnalité'),
  ('capabilities.configure', 'capabilities', 'configure', 'Mettre en service ou éteindre une fonctionnalité'),
  ('capabilities.audit', 'capabilities', 'audit', 'Consulter le journal des fonctionnalités'),
  ('notes.use', 'notes', 'use', 'Utiliser ses notes personnelles (Smart Notes)');
INSERT INTO public.erp_system_role_permissions (role_code, permission_code) VALUES
  ('admin', 'capabilities.request'), ('admin', 'capabilities.decide'), ('admin', 'capabilities.configure'),
  ('admin', 'capabilities.audit'), ('admin', 'notes.use');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code = r.code
 WHERE r.is_system AND p.permission_code IN ('capabilities.request', 'capabilities.decide', 'capabilities.configure', 'capabilities.audit', 'notes.use')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

INSERT INTO qerp_capabilities.catalog (code, label, use_permission) VALUES ('smart_notes', 'Smart Notes', 'notes.use');
INSERT INTO qerp_capabilities.catalog_modules (capability, module) VALUES
  ('smart_notes', 'Maintenance'), ('smart_notes', 'Procurement'), ('smart_notes', 'Inventory'), ('smart_notes', 'GL');

-- Société de l'appelant, après contrôle du droit.
CREATE FUNCTION qerp_capabilities.actor_tenant(_permission text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), _permission) THEN
    RAISE EXCEPTION 'Droit requis : %', _permission USING ERRCODE = '42501';
  END IF;
  RETURN _tenant;
END $$;

-- Module canonique d'un couple fonctionnalité / module du catalogue.
CREATE FUNCTION qerp_capabilities.target(_capability text, _module text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _canonical text := public.canonical_company_module(_module);
BEGIN
  IF _canonical IS NULL OR NOT EXISTS (SELECT 1 FROM qerp_capabilities.catalog_modules m
                                        WHERE m.capability = _capability AND m.module = _canonical) THEN
    RAISE EXCEPTION 'Fonctionnalité inconnue ou non prévue pour ce module' USING ERRCODE = '22023';
  END IF;
  RETURN _canonical;
END $$;

CREATE FUNCTION qerp_capabilities.log(_tenant uuid, _capability text, _module text, _action text, _request uuid, _version integer, _reason text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO qerp_capabilities.events (tenant_id, capability, module, action, actor, request_id, version, reason)
  VALUES (_tenant, _capability, _module, _action, auth.uid(), _request, _version, nullif(left(btrim(coalesce(_reason, '')), 500), ''));
$$;

-- État effectif pour l'appelant : mise en service ET module parent actif dans sa société.
CREATE FUNCTION qerp_capabilities.effective(_capability text, _module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND public.company_module_active(_module) IS TRUE AND EXISTS (
    SELECT 1 FROM qerp_capabilities.activations a
     WHERE a.tenant_id = public.get_user_tenant_id(auth.uid()) AND a.capability = _capability AND a.module = _module AND a.enabled);
$$;

CREATE FUNCTION public.request_capability_activation(_capability text, _module text, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_capabilities.actor_tenant('capabilities.request'); _target text; _id uuid;
BEGIN
  PERFORM public.require_company_module('Admin');
  _target := qerp_capabilities.target(_capability, _module);
  IF btrim(coalesce(_reason, '')) = '' OR char_length(_reason) > 500 THEN
    RAISE EXCEPTION 'Motif obligatoire (500 caractères au plus)' USING ERRCODE = '22023';
  END IF;
  IF public.company_module_active(_target) IS NOT TRUE THEN
    RAISE EXCEPTION 'Le module % n''est pas actif dans la société', _target USING ERRCODE = 'QG090';
  END IF;
  IF EXISTS (SELECT 1 FROM qerp_capabilities.activations a
              WHERE a.tenant_id = _tenant AND a.capability = _capability AND a.module = _target AND a.enabled) THEN
    RAISE EXCEPTION 'La fonctionnalité est déjà en service pour ce module' USING ERRCODE = 'QG090';
  END IF;
  INSERT INTO qerp_capabilities.requests (tenant_id, capability, module, status, reason, requested_by)
  VALUES (_tenant, _capability, _target, 'pending', btrim(_reason), auth.uid()) RETURNING id INTO _id;
  PERFORM qerp_capabilities.log(_tenant, _capability, _target, 'requested', _id, NULL, _reason);
  RETURN _id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Une demande est déjà ouverte pour cette fonctionnalité et ce module' USING ERRCODE = 'QG090';
END $$;

CREATE FUNCTION public.decide_capability_request(_request_id uuid, _approve boolean, _comment text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_capabilities.actor_tenant('capabilities.decide'); _r qerp_capabilities.requests%ROWTYPE; _status text;
BEGIN
  PERFORM public.require_company_module('Admin');
  SELECT * INTO _r FROM qerp_capabilities.requests WHERE id = _request_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR _r.status <> 'pending' THEN RAISE EXCEPTION 'Aucune demande à décider' USING ERRCODE = 'QG090'; END IF;
  IF _r.requested_by = auth.uid() THEN
    RAISE EXCEPTION 'La décision revient à une autre personne que le demandeur' USING ERRCODE = 'QG090';
  END IF;
  IF _approve IS NULL OR (NOT _approve AND btrim(coalesce(_comment, '')) = '') OR char_length(coalesce(_comment, '')) > 500 THEN
    RAISE EXCEPTION 'Motif du refus obligatoire (500 caractères au plus)' USING ERRCODE = '22023';
  END IF;
  _status := CASE WHEN _approve THEN 'approved' ELSE 'rejected' END;
  UPDATE qerp_capabilities.requests SET status = _status, decided_by = auth.uid(), decided_at = now(),
         decision_comment = nullif(btrim(_comment), '') WHERE id = _request_id;
  PERFORM qerp_capabilities.log(_tenant, _r.capability, _r.module, _status, _request_id, NULL, _comment);
  RETURN _status;
END $$;

-- Retrait par le demandeur, tant que la fonctionnalité n'a pas été mise en service sur cette demande.
CREATE FUNCTION public.withdraw_capability_request(_request_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _r qerp_capabilities.requests%ROWTYPE;
BEGIN
  PERFORM public.require_company_module('Admin');
  UPDATE qerp_capabilities.requests SET status = 'withdrawn'
   WHERE id = _request_id AND tenant_id = _tenant AND requested_by = auth.uid() AND status IN ('pending', 'approved')
  RETURNING * INTO _r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Seul le demandeur retire sa demande, avant la mise en service' USING ERRCODE = 'QG090'; END IF;
  PERFORM qerp_capabilities.log(_tenant, _r.capability, _r.module, 'withdrawn', _request_id, NULL, NULL);
END $$;

-- Mise en service (sur une demande approuvée, consommée une seule fois) ou extinction (à tout moment, avec motif).
-- _expected_version : version lue par l'écran, 0 s'il n'y avait encore aucun état.
CREATE FUNCTION public.set_capability_state(_capability text, _module text, _enabled boolean, _expected_version integer, _reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_capabilities.actor_tenant('capabilities.configure'); _target text;
  _a qerp_capabilities.activations%ROWTYPE; _request uuid; _version integer;
BEGIN
  PERFORM public.require_company_module('Admin');
  _target := qerp_capabilities.target(_capability, _module);
  IF _enabled IS NULL THEN RAISE EXCEPTION 'État demandé manquant' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.tenants t WHERE t.id = _tenant FOR UPDATE;
  SELECT * INTO _a FROM qerp_capabilities.activations a
   WHERE a.tenant_id = _tenant AND a.capability = _capability AND a.module = _target FOR UPDATE;
  IF coalesce(_a.version, 0) <> coalesce(_expected_version, 0) THEN
    RAISE EXCEPTION 'L''état de la fonctionnalité a changé : rechargez avant de recommencer' USING ERRCODE = '40001';
  END IF;
  IF coalesce(_a.enabled, false) = _enabled THEN
    RAISE EXCEPTION 'La fonctionnalité est déjà dans cet état' USING ERRCODE = 'QG090';
  END IF;
  IF _enabled THEN
    IF public.company_module_active(_target) IS NOT TRUE THEN
      RAISE EXCEPTION 'Le module % n''est pas actif dans la société', _target USING ERRCODE = 'QG090';
    END IF;
    SELECT r.id INTO _request FROM qerp_capabilities.requests r
     WHERE r.tenant_id = _tenant AND r.capability = _capability AND r.module = _target AND r.status = 'approved' FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Mise en service refusée : aucune demande approuvée pour cette fonctionnalité et ce module' USING ERRCODE = 'QG090';
    END IF;
    UPDATE qerp_capabilities.requests SET status = 'applied', applied_by = auth.uid(), applied_at = now() WHERE id = _request;
  ELSIF btrim(coalesce(_reason, '')) = '' OR char_length(_reason) > 500 THEN
    RAISE EXCEPTION 'Motif de l''extinction obligatoire (500 caractères au plus)' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_capabilities.activations (tenant_id, capability, module, enabled, version, request_id, changed_by)
  VALUES (_tenant, _capability, _target, _enabled, 1, _request, auth.uid())
  ON CONFLICT (tenant_id, capability, module) DO UPDATE
    SET enabled = EXCLUDED.enabled, version = qerp_capabilities.activations.version + 1,
        request_id = coalesce(EXCLUDED.request_id, qerp_capabilities.activations.request_id),
        changed_by = EXCLUDED.changed_by, changed_at = now()
  RETURNING version INTO _version;
  PERFORM qerp_capabilities.log(_tenant, _capability, _target, CASE WHEN _enabled THEN 'enabled' ELSE 'disabled' END, _request, _version, _reason);
  RETURN jsonb_build_object('capability', _capability, 'module', _target, 'enabled', _enabled, 'version', _version);
END $$;

-- Écran d'administration : états, demandes et, avec le droit dédié, journal. Jamais une autre société.
CREATE FUNCTION public.capability_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _user uuid := auth.uid(); _tenant uuid := public.get_user_tenant_id(auth.uid()); _audit boolean;
BEGIN
  PERFORM public.require_company_module('Admin');
  IF _user IS NULL OR _tenant IS NULL OR NOT (public.has_permission(_user, 'capabilities.request')
       OR public.has_permission(_user, 'capabilities.decide') OR public.has_permission(_user, 'capabilities.configure')
       OR public.has_permission(_user, 'capabilities.audit')) THEN
    RAISE EXCEPTION 'Droit requis : capabilities.request, decide, configure ou audit' USING ERRCODE = '42501';
  END IF;
  _audit := public.has_permission(_user, 'capabilities.audit');
  RETURN jsonb_build_object(
    'can', jsonb_build_object('request', public.has_permission(_user, 'capabilities.request'),
      'decide', public.has_permission(_user, 'capabilities.decide'),
      'configure', public.has_permission(_user, 'capabilities.configure'), 'audit', _audit),
    'states', coalesce((SELECT jsonb_agg(jsonb_build_object('capability', c.code, 'label', c.label, 'module', m.module,
        'module_active', public.company_module_active(m.module) IS TRUE,
        'enabled', coalesce(a.enabled, false), 'version', coalesce(a.version, 0), 'changed_at', a.changed_at)
        ORDER BY c.code, m.module)
      FROM qerp_capabilities.catalog c JOIN qerp_capabilities.catalog_modules m ON m.capability = c.code
      LEFT JOIN qerp_capabilities.activations a ON a.tenant_id = _tenant AND a.capability = c.code AND a.module = m.module), '[]'),
    'requests', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'tenant_id' || jsonb_build_object('mine', r.requested_by = _user,
        'requested_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = r.requested_by AND p.tenant_id = _tenant),
        'decided_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = r.decided_by AND p.tenant_id = _tenant))
        ORDER BY r.requested_at DESC)
      FROM (SELECT * FROM qerp_capabilities.requests WHERE tenant_id = _tenant ORDER BY requested_at DESC LIMIT 200) r), '[]'),
    'events', CASE WHEN _audit THEN coalesce((SELECT jsonb_agg(to_jsonb(e) - 'tenant_id' || jsonb_build_object(
        'actor_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = e.actor AND p.tenant_id = _tenant)) ORDER BY e.seq DESC)
      FROM (SELECT * FROM qerp_capabilities.events WHERE tenant_id = _tenant ORDER BY seq DESC LIMIT 200) e), '[]')
      ELSE '[]'::jsonb END);
END $$;

-- Ce que l'appelant peut effectivement utiliser, ici et maintenant. Sans le droit d'usage : rien, et aucun indice.
CREATE FUNCTION public.my_capabilities() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _user uuid := auth.uid(); _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('Admin');
  IF _user IS NULL OR _tenant IS NULL THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('capability', a.capability, 'module', a.module) ORDER BY a.capability, a.module)
    FROM qerp_capabilities.activations a JOIN qerp_capabilities.catalog c ON c.code = a.capability
   WHERE a.tenant_id = _tenant AND a.enabled AND public.company_module_active(a.module) IS TRUE
     AND public.has_permission(_user, c.use_permission)), '[]');
END $$;

-- Le parent n'est plus actif : la fonctionnalité s'éteint et les demandes ouvertes sont périmées.
CREATE FUNCTION qerp_capabilities.follow_module() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _a record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status = 'active' THEN RETURN NULL; END IF;
  FOR _a IN UPDATE qerp_capabilities.activations SET enabled = false, version = version + 1, changed_by = auth.uid(), changed_at = now()
             WHERE tenant_id = OLD.tenant_id AND module = OLD.module_name AND enabled RETURNING capability, module, version LOOP
    PERFORM qerp_capabilities.log(OLD.tenant_id, _a.capability, _a.module, 'suspended', NULL, _a.version, 'Module parent désactivé');
  END LOOP;
  UPDATE qerp_capabilities.requests SET status = 'expired'
   WHERE tenant_id = OLD.tenant_id AND module = OLD.module_name AND status IN ('pending', 'approved');
  RETURN NULL;
END $$;
CREATE TRIGGER trg_capabilities_follow_module AFTER UPDATE OF status OR DELETE ON public.tenant_modules
 FOR EACH ROW EXECUTE FUNCTION qerp_capabilities.follow_module();

-- ---------------------------------------------------------------------------------------------------------------------
-- Notes personnelles
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE qerp_notes.notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 100000),
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checklist) = 'array'),
  pinned boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notes_owner ON qerp_notes.notes (tenant_id, owner_id, pinned DESC, updated_at DESC);

-- Société de l'appelant si Smart Notes lui est ouvert dans ce module. Un seul message de refus, quel que soit le motif.
CREATE FUNCTION qerp_notes.context(_module text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _user uuid := auth.uid(); _tenant uuid := public.get_user_tenant_id(auth.uid());
  _canonical text := public.canonical_company_module(_module);
BEGIN
  IF _user IS NULL OR _tenant IS NULL OR _canonical IS NULL
     OR NOT qerp_capabilities.effective('smart_notes', _canonical)
     OR NOT public.has_permission(_user, 'notes.use') THEN
    RAISE EXCEPTION 'Smart Notes n''est pas disponible dans ce contexte' USING ERRCODE = '42501';
  END IF;
  RETURN _tenant;
END $$;

CREATE FUNCTION qerp_notes.as_json(_n qerp_notes.notes) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', _n.id, 'title', _n.title, 'body', _n.body, 'checklist', _n.checklist, 'pinned', _n.pinned,
    'version', _n.version, 'created_at', _n.created_at, 'updated_at', _n.updated_at);
$$;

-- Liste de contrôle : au plus 200 lignes {text, done}.
CREATE FUNCTION qerp_notes.checklist(_value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE _item jsonb;
BEGIN
  IF _value IS NULL OR jsonb_typeof(_value) <> 'array' OR jsonb_array_length(_value) > 200 THEN
    RAISE EXCEPTION 'Liste de contrôle invalide (200 lignes au plus)' USING ERRCODE = '22023';
  END IF;
  FOR _item IN SELECT value FROM jsonb_array_elements(_value) LOOP
    IF jsonb_typeof(_item) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(_item)) <> 2
       OR jsonb_typeof(_item -> 'text') IS DISTINCT FROM 'string' OR char_length(_item ->> 'text') > 500
       OR jsonb_typeof(_item -> 'done') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Liste de contrôle invalide (200 lignes au plus)' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  RETURN _value;
END $$;

-- Ses propres notes, épinglées d'abord. La recherche porte sur le titre et le texte.
CREATE FUNCTION public.smart_notes_list(_module text, _search text DEFAULT NULL, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_notes.context(_module); _user uuid := auth.uid(); _pattern text;
BEGIN
  PERFORM public.require_company_module(_module);
  IF _limit IS NULL OR _limit < 1 OR _limit > 200 OR _offset IS NULL OR _offset < 0 THEN
    RAISE EXCEPTION 'Pagination invalide' USING ERRCODE = '22023';
  END IF;
  IF btrim(coalesce(_search, '')) <> '' THEN
    _pattern := '%' || replace(replace(replace(left(btrim(_search), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM qerp_notes.notes n WHERE n.tenant_id = _tenant AND n.owner_id = _user
               AND (_pattern IS NULL OR n.title ILIKE _pattern OR n.body ILIKE _pattern)),
    'rows', coalesce((SELECT jsonb_agg(qerp_notes.as_json(n) ORDER BY n.pinned DESC, n.updated_at DESC, n.id)
      FROM (SELECT * FROM qerp_notes.notes n WHERE n.tenant_id = _tenant AND n.owner_id = _user
             AND (_pattern IS NULL OR n.title ILIKE _pattern OR n.body ILIKE _pattern)
             ORDER BY n.pinned DESC, n.updated_at DESC, n.id LIMIT _limit OFFSET _offset) n), '[]'));
END $$;

-- Création (sans id) ou modification (id + expected_version). Une modification concurrente est refusée, jamais écrasée.
CREATE FUNCTION public.smart_note_save(_module text, _note jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_notes.context(_module); _user uuid := auth.uid(); _n qerp_notes.notes%ROWTYPE; _key text;
BEGIN
  PERFORM public.require_company_module(_module);
  IF _note IS NULL OR jsonb_typeof(_note) <> 'object' THEN RAISE EXCEPTION 'Note invalide' USING ERRCODE = '22023'; END IF;
  FOR _key IN SELECT jsonb_object_keys(_note) LOOP
    IF _key NOT IN ('id', 'expected_version', 'title', 'body', 'checklist', 'pinned') THEN
      RAISE EXCEPTION 'Champ inconnu : %', left(_key, 40) USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (_note ? 'title' AND jsonb_typeof(_note -> 'title') <> 'string') OR (_note ? 'body' AND jsonb_typeof(_note -> 'body') <> 'string')
     OR (_note ? 'pinned' AND jsonb_typeof(_note -> 'pinned') <> 'boolean')
     OR char_length(coalesce(_note ->> 'title', '')) > 200 OR char_length(coalesce(_note ->> 'body', '')) > 100000 THEN
    RAISE EXCEPTION 'Note invalide : titre de 200 caractères et texte de 100 000 caractères au plus' USING ERRCODE = '22023';
  END IF;
  IF _note ? 'checklist' THEN PERFORM qerp_notes.checklist(_note -> 'checklist'); END IF;
  IF _note ? 'id' THEN
    SELECT * INTO _n FROM qerp_notes.notes n
     WHERE n.id = (_note ->> 'id')::uuid AND n.tenant_id = _tenant AND n.owner_id = _user FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Note introuvable' USING ERRCODE = '42501'; END IF;
    IF _n.version IS DISTINCT FROM (_note ->> 'expected_version')::integer THEN
      RAISE EXCEPTION 'La note a été modifiée ailleurs : rechargez-la avant d''enregistrer' USING ERRCODE = '40001';
    END IF;
    UPDATE qerp_notes.notes n SET title = coalesce(_note ->> 'title', n.title), body = coalesce(_note ->> 'body', n.body),
           checklist = coalesce(_note -> 'checklist', n.checklist), pinned = coalesce((_note ->> 'pinned')::boolean, n.pinned),
           version = n.version + 1, updated_at = now()
     WHERE n.id = _n.id RETURNING * INTO _n;
  ELSE
    IF (SELECT count(*) FROM qerp_notes.notes n WHERE n.tenant_id = _tenant AND n.owner_id = _user) >= 1000 THEN
      RAISE EXCEPTION 'Mille notes au plus : supprimez-en avant d''en créer une autre' USING ERRCODE = 'QG090';
    END IF;
    INSERT INTO qerp_notes.notes (tenant_id, owner_id, title, body, checklist, pinned)
    VALUES (_tenant, _user, coalesce(_note ->> 'title', ''), coalesce(_note ->> 'body', ''),
            coalesce(_note -> 'checklist', '[]'::jsonb), coalesce((_note ->> 'pinned')::boolean, false))
    RETURNING * INTO _n;
  END IF;
  RETURN qerp_notes.as_json(_n);
END $$;

CREATE FUNCTION public.smart_note_delete(_module text, _note_id uuid, _expected_version integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_notes.context(_module); _user uuid := auth.uid(); _version integer;
BEGIN
  PERFORM public.require_company_module(_module);
  SELECT n.version INTO _version FROM qerp_notes.notes n
   WHERE n.id = _note_id AND n.tenant_id = _tenant AND n.owner_id = _user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Note introuvable' USING ERRCODE = '42501'; END IF;
  IF _version IS DISTINCT FROM _expected_version THEN
    RAISE EXCEPTION 'La note a été modifiée ailleurs : rechargez-la avant de la supprimer' USING ERRCODE = '40001';
  END IF;
  DELETE FROM qerp_notes.notes n WHERE n.id = _note_id;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Droits : les deux schémas sont fermés ; seules les fonctions publiques ci-dessus sont exécutables par les utilisateurs.
-- ---------------------------------------------------------------------------------------------------------------------

REVOKE ALL ON ALL TABLES IN SCHEMA qerp_capabilities, qerp_notes FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_capabilities, qerp_notes FROM PUBLIC;
REVOKE ALL ON FUNCTION public.request_capability_activation(text, text, text), public.decide_capability_request(uuid, boolean, text),
  public.withdraw_capability_request(uuid), public.set_capability_state(text, text, boolean, integer, text),
  public.capability_overview(), public.my_capabilities(), public.smart_notes_list(text, text, integer, integer),
  public.smart_note_save(text, jsonb), public.smart_note_delete(text, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_capability_activation(text, text, text), public.decide_capability_request(uuid, boolean, text),
  public.withdraw_capability_request(uuid), public.set_capability_state(text, text, boolean, integer, text),
  public.capability_overview(), public.my_capabilities(), public.smart_notes_list(text, text, integer, integer),
  public.smart_note_save(text, jsonb), public.smart_note_delete(text, uuid, integer) TO authenticated;
DO $droits$
DECLARE _r text;
BEGIN
  FOREACH _r IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'qerp_api'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA qerp_capabilities, qerp_notes FROM %I', _r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA qerp_capabilities, qerp_notes FROM %I', _r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_capabilities, qerp_notes FROM %I', _r);
    END IF;
  END LOOP;
END $droits$;
DO $anon$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.request_capability_activation(text, text, text), public.decide_capability_request(uuid, boolean, text),
      public.withdraw_capability_request(uuid), public.set_capability_state(text, text, boolean, integer, text),
      public.capability_overview(), public.my_capabilities(), public.smart_notes_list(text, text, integer, integer),
      public.smart_note_save(text, jsonb), public.smart_note_delete(text, uuid, integer) FROM anon;
  END IF;
END $anon$;
