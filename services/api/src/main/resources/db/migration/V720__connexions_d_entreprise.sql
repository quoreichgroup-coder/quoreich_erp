-- V720 — Accès, lot F, étape 1 : base commune des connexions d'entreprise (LDAP / Active Directory, puis SSO).
--
-- Rien ne change pour les comptes actuels : cette étape prépare les tables et les règles, aucune connexion ne peut encore être
-- activée (la vérification auprès de l'annuaire vient à l'étape suivante).
-- 1. Une connexion d'entreprise appartient à UNE société : la société d'une personne vient de la connexion, jamais d'une
--    information envoyée par l'annuaire.
-- 2. Une personne est reconnue par l'identifiant permanent de l'annuaire (objectGUID, tid et oid, iss et sub, NameID), jamais par
--    son adresse : une adresse peut changer de main, et l'annuaire d'une société pourrait affirmer celle d'une autre.
-- 3. Un compte sur site peut ne pas avoir de mot de passe QERP. Il ne s'ouvre alors par aucun mot de passe local, et personne ne
--    peut lui en donner un : ce serait contourner l'annuaire.
-- Références : OpenID Connect Core §5.7 (stabilité de iss et sub), Microsoft « claims validation » (ne pas autoriser par e-mail),
-- OWASP ASVS v4 (2.1, 2.2, 7.1.3), SAP Cloud Identity (correspondance par identifiant global).

-- ─── 1. Droit ───────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog (code, module, action, label, requires_mfa) VALUES
  ('security.enterprise_login', 'security', 'enterprise_login', 'Gérer la connexion d''entreprise (annuaire, SSO)', true);
INSERT INTO public.erp_system_role_permissions (role_code, permission_code) VALUES ('admin', 'security.enterprise_login');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, 'security.enterprise_login' FROM public.erp_roles r WHERE r.is_system AND r.code = 'admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ─── 2. Connexions et identités ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE qerp_identity.enterprise_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('ldap', 'oidc', 'saml')),
  label text NOT NULL CHECK (label = btrim(label) AND length(label) BETWEEN 1 AND 80),
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE UNIQUE INDEX enterprise_connections_label_key ON qerp_identity.enterprise_connections (tenant_id, lower(label));

CREATE TABLE qerp_identity.enterprise_identities (
  connection_id uuid NOT NULL REFERENCES qerp_identity.enterprise_connections (id) ON DELETE CASCADE,
  external_id text NOT NULL CHECK (external_id = btrim(external_id) AND length(external_id) BETWEEN 1 AND 500),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  linked_at timestamptz NOT NULL DEFAULT now(),
  linked_by uuid,
  PRIMARY KEY (connection_id, external_id),
  CONSTRAINT enterprise_identities_user_key UNIQUE (connection_id, user_id)
);
CREATE INDEX enterprise_identities_user_idx ON qerp_identity.enterprise_identities (user_id);
COMMENT ON COLUMN qerp_identity.enterprise_identities.external_id IS
  'Identifiant permanent donné par l''annuaire ou le fournisseur ; jamais une adresse e-mail.';

ALTER TABLE qerp_identity.enterprise_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.enterprise_identities ENABLE ROW LEVEL SECURITY;

-- ─── 3. Comptes sans mot de passe QERP ──────────────────────────────────────────────────────────────────────
ALTER TABLE qerp_identity.accounts ALTER COLUMN password_hash DROP NOT NULL;
COMMENT ON COLUMN qerp_identity.accounts.password_hash IS 'Empreinte bcrypt ; NULL = compte ouvert seulement par la connexion d''entreprise (V720).';

DO $$
BEGIN
  PERFORM qerp_module_internal.patch_function(f::regprocedure,
    'UPDATE qerp_identity.accounts SET password_hash = _password_hash',
    'IF EXISTS (SELECT 1 FROM qerp_identity.accounts a WHERE a.user_id = ' || t || ' AND a.password_hash IS NULL) THEN
    RAISE EXCEPTION ''Ce compte se connecte par l''''annuaire de l''''entreprise : son mot de passe se change dans l''''annuaire'' USING ERRCODE = ''22023'';
  END IF;
  UPDATE qerp_identity.accounts SET password_hash = _password_hash')
    FROM (VALUES ('qerp_identity.account_set_password(uuid,text,uuid)', '_user_id'),
                 ('qerp_identity.account_admin_reset(uuid,uuid,text)', '_target')) v(f, t);
END;
$$;

-- ─── 4. Journal ─────────────────────────────────────────────────────────────────────────────────────────────
-- La liste est complétée, pas réécrite : V730 l'allonge aussi, et les migrations peuvent s'appliquer dans le désordre.
DO $$
DECLARE
  _def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'qerp_identity.events'::regclass AND c.conname = 'events_event_check';
  IF (length(_def) - length(replace(_def, '''alerts_policy''::text', ''))) / length('''alerts_policy''::text') <> 1 THEN
    RAISE EXCEPTION 'V720 : events_event_check n''a pas la forme attendue (%)', _def;
  END IF;
  ALTER TABLE qerp_identity.events DROP CONSTRAINT events_event_check;
  EXECUTE 'ALTER TABLE qerp_identity.events ADD CONSTRAINT events_event_check '
    || replace(_def, '''alerts_policy''::text', '''alerts_policy''::text, ''connection_created''::text, ''connection_deleted''::text, '
      '''identity_linked''::text, ''identity_unlinked''::text');
END;
$$;
SELECT qerp_module_internal.patch_function('public.security_log(bigint,integer,uuid,text)'::regprocedure,
  '''idle_policy'', ''alerts_policy'']',
  '''idle_policy'', ''alerts_policy'', ''connection_created'', ''connection_deleted'', ''identity_linked'', ''identity_unlinked'']');

-- ─── 5. Rattachement d'une personne (appelé par le serveur d'identité, jamais par l'écran) ──────────────────
-- Compte rattaché à cet identifiant, ou NULL. Une connexion arrêtée ou un membre d'une autre société ne rend rien.
CREATE FUNCTION qerp_identity.enterprise_user(_connection_id uuid, _external_id text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT i.user_id
    FROM qerp_identity.enterprise_identities i
    JOIN qerp_identity.enterprise_connections c ON c.id = i.connection_id AND c.enabled
    JOIN public.profiles p ON p.id = i.user_id AND p.tenant_id = c.tenant_id
   WHERE i.connection_id = _connection_id AND i.external_id = btrim(_external_id)
$$;

CREATE FUNCTION qerp_identity.enterprise_link(_connection_id uuid, _external_id text, _user_id uuid, _actor uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _c qerp_identity.enterprise_connections%ROWTYPE;
BEGIN
  SELECT * INTO _c FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connexion d''entreprise introuvable' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.tenant_id = _c.tenant_id) THEN
    RAISE EXCEPTION 'Ce membre n''appartient pas à la société de cette connexion' USING ERRCODE = '42501';
  END IF;
  -- Jamais de remplacement silencieux : un identifiant ou un membre déjà rattaché se détache d'abord.
  INSERT INTO qerp_identity.enterprise_identities (connection_id, external_id, user_id, linked_by)
  VALUES (_connection_id, btrim(_external_id), _user_id, _actor) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i
                WHERE i.connection_id = _connection_id AND i.external_id = btrim(_external_id) AND i.user_id = _user_id) THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'Cette personne est déjà rattachée à un autre compte' USING ERRCODE = '23505';
  END IF;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail) VALUES (_user_id, 'identity_linked', _actor, _c.label);
END;
$$;

CREATE FUNCTION qerp_identity.enterprise_unlink(_connection_id uuid, _user_id uuid, _actor uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  -- Sans mot de passe QERP, le compte n'aurait plus aucune façon de se connecter.
  IF EXISTS (SELECT 1 FROM qerp_identity.accounts a WHERE a.user_id = _user_id AND a.password_hash IS NULL) THEN
    RAISE EXCEPTION 'Ce compte n''a pas de mot de passe QERP : le détacher lui fermerait tout accès' USING ERRCODE = '22023';
  END IF;
  DELETE FROM qerp_identity.enterprise_identities i WHERE i.connection_id = _connection_id AND i.user_id = _user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ce compte n''est pas rattaché à cette connexion' USING ERRCODE = '22023'; END IF;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail)
  SELECT _user_id, 'identity_unlinked', _actor, c.label FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id;
END;
$$;

-- ─── 6. Connexions de la société ────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_identity.enterprise_tenant()
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR public.has_permission(auth.uid(), 'security.enterprise_login') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : Gérer la connexion d''entreprise (annuaire, SSO)' USING ERRCODE = '42501';
  END IF;
  RETURN _tenant;
END;
$$;

CREATE FUNCTION public.enterprise_connections()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
BEGIN
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'label', c.label, 'enabled', c.enabled,
      'created_at', c.created_at,
      'members', (SELECT count(*) FROM qerp_identity.enterprise_identities i WHERE i.connection_id = c.id)) ORDER BY lower(c.label)), '[]')
    FROM qerp_identity.enterprise_connections c WHERE c.tenant_id = _tenant);
END;
$$;

CREATE FUNCTION public.enterprise_connection_create(_kind text, _label text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
  _id uuid;
BEGIN
  IF _kind IS NULL OR _kind NOT IN ('ldap', 'oidc', 'saml') THEN
    RAISE EXCEPTION 'Type de connexion inconnu' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(COALESCE(_label, ''))) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Nom de la connexion : entre 1 et 80 caractères' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_identity.enterprise_connections (tenant_id, kind, label, created_by)
  VALUES (_tenant, _kind, btrim(_label), auth.uid()) ON CONFLICT DO NOTHING RETURNING id INTO _id;
  IF _id IS NULL THEN RAISE EXCEPTION 'Une connexion porte déjà ce nom' USING ERRCODE = '23505'; END IF;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail) VALUES (auth.uid(), 'connection_created', auth.uid(), btrim(_label));
  RETURN _id;
END;
$$;

CREATE FUNCTION public.enterprise_connection_delete(_connection_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
  _label text;
BEGIN
  SELECT c.label INTO _label FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id AND c.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connexion d''entreprise introuvable' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.connection_id = _connection_id) THEN
    RAISE EXCEPTION 'Des membres se connectent par cette connexion : détachez-les d''abord' USING ERRCODE = '22023';
  END IF;
  DELETE FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail) VALUES (auth.uid(), 'connection_deleted', auth.uid(), _label);
END;
$$;

-- ─── 7. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON ALL TABLES IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enterprise_connections(), public.enterprise_connection_create(text, text),
  public.enterprise_connection_delete(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enterprise_connections(), public.enterprise_connection_create(text, text),
  public.enterprise_connection_delete(uuid) TO authenticated;

DO $$
DECLARE
  _r text;
BEGIN
  FOREACH _r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA qerp_identity FROM %I', _r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM %I', _r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'qerp_api') THEN
    GRANT EXECUTE ON FUNCTION qerp_identity.enterprise_user(uuid, text), qerp_identity.enterprise_link(uuid, text, uuid, uuid),
      qerp_identity.enterprise_unlink(uuid, uuid, uuid) TO qerp_api;
  END IF;
END;
$$;
