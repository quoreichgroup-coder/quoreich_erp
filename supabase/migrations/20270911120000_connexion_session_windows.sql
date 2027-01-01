-- V750 — Accès, lot F, étape 2 bis : connexion avec la session Windows ou Linux (Kerberos), et association par l'administrateur (sur site).
--
-- 1. Un annuaire peut accepter la session déjà ouverte sur l'ordinateur. L'API vérifie le ticket Kerberos ; la personne est retrouvée dans
--    l'annuaire, puis par son identifiant permanent (V720, V740) : mêmes départs, mêmes blocages, même double authentification.
-- 2. L'administrateur associe une personne de l'annuaire à un membre, ou l'ajoute comme nouveau membre. Le membre associé garde son mot de
--    passe QERP : il choisit sa façon de se connecter.
-- Références : RFC 4120 (Kerberos), RFC 4178 (SPNEGO), RFC 4559 (Negotiate sur HTTP), MS-KILE.
--
-- Dans le nuage, ces fonctions restent sans effet : la migration jumelle garde les bases identiques.

ALTER TABLE qerp_identity.enterprise_connections ADD COLUMN kerberos_realm text CHECK (kerberos_realm ~ '^[A-Z0-9][A-Z0-9._-]{0,254}$');
COMMENT ON COLUMN qerp_identity.enterprise_connections.kerberos_realm IS 'Domaine Kerberos dont la session d''ordinateur ouvre QERP ; NULL = non proposé. L''exploitant autorise le domaine.';

DO $$
DECLARE
  _def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'qerp_identity.events'::regclass AND c.conname = 'events_event_check';
  IF (length(_def) - length(replace(_def, '''alerts_policy''::text', ''))) / length('''alerts_policy''::text') <> 1 THEN
    RAISE EXCEPTION 'V750 : events_event_check n''a pas la forme attendue (%)', _def;
  END IF;
  ALTER TABLE qerp_identity.events DROP CONSTRAINT events_event_check;
  EXECUTE 'ALTER TABLE qerp_identity.events ADD CONSTRAINT events_event_check '
    || replace(_def, '''alerts_policy''::text', '''alerts_policy''::text, ''login_session''::text');
END;
$$;
SELECT qerp_module_internal.patch_function('public.enterprise_connections()'::regprocedure,
  '''enabled'', c.enabled,', '''enabled'', c.enabled, ''kerberos_realm'', c.kerberos_realm,');

-- ─── Départs ────────────────────────────────────────────────────────────────────────────────────────────────
-- Un membre associé garde son mot de passe QERP : son départ doit donc tenir aussi quand l'annuaire est arrêté, puis remis en marche. Pour
-- rendre l'accès sans l'annuaire, un administrateur détache le membre (V740).
CREATE OR REPLACE FUNCTION qerp_identity.directory_blocked(_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.user_id = _user_id AND i.blocked_at IS NOT NULL)
$$;
SELECT qerp_module_internal.patch_function('public.enterprise_connection_enable(uuid,boolean)'::regprocedure, 'SET blocked_at = NULL, checked_at = NULL', 'SET checked_at = NULL');

-- ─── Session ouverte par un ticket ──────────────────────────────────────────────────────────────────────────
-- Un mot de passe provisoire à remplacer ne la concerne pas : aucun mot de passe n'a servi.
ALTER TABLE qerp_identity.sessions ADD COLUMN by_ticket boolean NOT NULL DEFAULT false;
CREATE FUNCTION qerp_identity.session_by_ticket(_session_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM qerp_identity.sessions s WHERE s.id = _session_id AND s.by_ticket)
$$;

-- ─── Serveur d'identité ─────────────────────────────────────────────────────────────────────────────────────
-- Annuaires actifs qui acceptent la session de l'ordinateur.
CREATE FUNCTION qerp_identity.enterprise_realms()
RETURNS TABLE (connection_id uuid, realm text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.id, c.kerberos_realm FROM qerp_identity.enterprise_connections c WHERE c.enabled AND c.kind = 'ldap' AND c.kerberos_realm IS NOT NULL
$$;

-- Connexion prouvée par le ticket. Un verrou posé par des mots de passe faux ne la concerne pas.
CREATE FUNCTION qerp_identity.session_login(_user_id uuid, _session_id uuid, _ip text, _user_agent text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE qerp_identity.sessions s SET by_ticket = true WHERE s.id = _session_id AND s.user_id = _user_id;
  UPDATE qerp_identity.accounts a SET last_sign_in_at = now() WHERE a.user_id = _user_id;
  INSERT INTO qerp_identity.events (user_id, event, ip, user_agent) VALUES (_user_id, 'login_session', left(_ip, 64), left(_user_agent, 300));
END;
$$;

-- ─── Réglage et association par la société ──────────────────────────────────────────────────────────────────
-- Par l'API, qui vérifie que l'exploitant a autorisé ce domaine pour cette société.
CREATE FUNCTION qerp_identity.enterprise_realm_save(_connection_id uuid, _realm text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
  _label text;
BEGIN
  -- Choisir le domaine, c'est choisir qui entre sans mot de passe.
  IF public.is_tenant_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Seul un administrateur règle la connexion avec la session de l''ordinateur' USING ERRCODE = '42501';
  END IF;
  UPDATE qerp_identity.enterprise_connections c SET kerberos_realm = upper(NULLIF(btrim(_realm), ''))
   WHERE c.id = _connection_id AND c.tenant_id = _tenant AND c.kind = 'ldap' RETURNING c.label INTO _label;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connexion d''entreprise introuvable' USING ERRCODE = '22023'; END IF;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail) VALUES (auth.uid(), 'connection_changed', auth.uid(), _label);
END;
$$;

-- Administrateur, sur une connexion active de sa société dont les réglages n'ont pas changé depuis la recherche.
CREATE FUNCTION qerp_identity.enterprise_admin_connection(_connection_id uuid, _version timestamptz)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
BEGIN
  IF public.is_tenant_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Seul un administrateur associe un membre à l''annuaire' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id AND c.tenant_id = _tenant AND c.enabled FOR SHARE;
  IF NOT FOUND OR _version IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM qerp_identity.enterprise_ldap l WHERE l.connection_id = _connection_id AND l.updated_at = _version) THEN
    RAISE EXCEPTION 'Annuaire arrêté, ou réglé à l''instant : réessayez' USING ERRCODE = '22023';
  END IF;
  RETURN _tenant;
END;
$$;

-- Membres de la société qui ne sont pas encore associés à cet annuaire.
CREATE FUNCTION qerp_identity.enterprise_unlinked(_connection_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_admin_connection(_connection_id, NULL);
BEGIN
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', a.user_id, 'full_name', p.full_name, 'email', a.email) ORDER BY lower(p.full_name), a.email), '[]')
    FROM public.profiles p JOIN qerp_identity.accounts a ON a.user_id = p.id
   WHERE p.tenant_id = _tenant AND p.id <> auth.uid()
     AND NOT EXISTS (SELECT 1 FROM public.user_role_assignments x JOIN public.erp_roles r ON r.id = x.role_id WHERE x.user_id = p.id AND r.code = 'admin')
     AND NOT EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.connection_id = _connection_id AND i.user_id = p.id));
END;
$$;

-- Le membre garde son mot de passe QERP. Jamais pour soi-même : son propre compte se rattache avec ses deux mots de passe (V740).
CREATE FUNCTION qerp_identity.enterprise_assign(_connection_id uuid, _external_id text, _user_id uuid, _version timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_admin_connection(_connection_id, _version);
  _name text;
BEGIN
  IF _user_id = auth.uid() THEN
    RAISE EXCEPTION 'Rattachez votre propre compte depuis « Sécurité du compte »' USING ERRCODE = '22023';
  END IF;
  -- Un administrateur prouve lui-même les deux comptes : personne n'entre sous son nom à son insu.
  IF EXISTS (SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id WHERE a.user_id = _user_id AND r.code = 'admin') THEN
    RAISE EXCEPTION 'Un administrateur rattache lui-même son compte, depuis « Sécurité du compte »' USING ERRCODE = '22023';
  END IF;
  PERFORM qerp_identity.enterprise_link(_connection_id, _external_id, _user_id, auth.uid());
  -- Son mot de passe marche toujours : sans avis, il ne remarquerait pas qu'une autre personne peut entrer sous son nom.
  IF COALESCE((SELECT s.alerts_enabled FROM qerp_identity.tenant_security s WHERE s.tenant_id = _tenant), true) THEN
    SELECT COALESCE(NULLIF(btrim(p.full_name), ''), 'Membre sans nom') INTO _name FROM public.profiles p WHERE p.id = _user_id;
    INSERT INTO public.erp_alerts (tenant_id, module, alert_type, severity, title, message, action_required, source_key, link, params)
    VALUES (_tenant, 'Admin', 'security_member_associated', 'warning', 'Membre associé à l''annuaire', _name || ' : voir le journal de sécurité.', false,
      'security-associated-' || _user_id || '-' || md5(_external_id) || '-' || CURRENT_DATE, '/settings?tab=security', jsonb_build_object('name', _name))
    ON CONFLICT (tenant_id, source_key) WHERE source_key IS NOT NULL DO NOTHING;
  END IF;
END;
$$;

-- Nouveau membre, sans mot de passe QERP. Jamais administrateur : il lui faudrait un mot de passe pour les pannes de l'annuaire.
CREATE FUNCTION qerp_identity.enterprise_add_member(_connection_id uuid, _external_id text, _user_id uuid, _email text, _full_name text, _role_id uuid,
  _version timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_admin_connection(_connection_id, _version);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.erp_roles r WHERE r.id = _role_id AND r.tenant_id = _tenant AND r.code IS DISTINCT FROM 'admin' AND NOT r.needs_review) THEN
    RAISE EXCEPTION 'Choisissez un rôle de la société autre qu''Administrateur' USING ERRCODE = '22023';
  END IF;
  PERFORM qerp_identity.account_create(_user_id, _email, NULL, _full_name);
  UPDATE public.profiles p SET tenant_id = _tenant WHERE p.id = _user_id;
  INSERT INTO public.user_role_assignments (user_id, role_id, tenant_id, assigned_by) VALUES (_user_id, _role_id, _tenant, auth.uid());
  PERFORM qerp_identity.enterprise_link(_connection_id, _external_id, _user_id, auth.uid());
END;
$$;

-- ─── Droits ─────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM PUBLIC;
DO $$
DECLARE
  _r text;
BEGIN
  FOREACH _r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM %I', _r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'qerp_api') THEN
    GRANT EXECUTE ON FUNCTION qerp_identity.enterprise_realms(), qerp_identity.session_login(uuid, uuid, text, text),
      qerp_identity.session_by_ticket(uuid), qerp_identity.enterprise_realm_save(uuid, text),
      qerp_identity.enterprise_unlinked(uuid), qerp_identity.enterprise_assign(uuid, text, uuid, timestamptz),
      qerp_identity.enterprise_add_member(uuid, text, uuid, text, text, uuid, timestamptz) TO qerp_api;
  END IF;
END;
$$;
