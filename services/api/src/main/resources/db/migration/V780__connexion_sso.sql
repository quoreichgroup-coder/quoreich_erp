-- V780 — Accès, lot F, étape 3 : connexion avec le compte Microsoft, Google ou un autre fournisseur OpenID Connect (sur site et nuage).
--
-- 1. Les réglages d'une connexion OIDC (V720). Le secret arrive déjà chiffré par le serveur d'identité (API Java, ou fonction « sso » dans le
--    nuage), qui vérifie aussi la réponse du fournisseur ; aucune fonction ouverte aux écrans ne rend le secret.
-- 2. La société vient de la connexion, désignée par un code remis par l'administrateur : jamais d'un domaine d'adresse, que n'importe quelle
--    société pourrait déclarer. La personne est reconnue par son identifiant permanent, jamais par son adresse.
-- 3. Un fournisseur ne prévient pas QERP d'un départ. La session se limite donc dans le temps : la connexion suivante redemande au fournisseur
--    si la personne a toujours son compte. Et un membre rattaché n'entre plus avec son mot de passe QERP, sauf un administrateur, pour les pannes.
-- 4. Ces deux refus sont au même endroit que les autres (access_refusal, V702) : ils valent partout, tout de suite, dans les deux modes.
-- Références : OpenID Connect Core 1.0 (§3.1.3.7, §5.7), RFC 7636 (PKCE), RFC 9207 (iss), RFC 9700, Microsoft « ID token claims reference ».

-- ─── 1. Réglages ────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE qerp_identity.enterprise_sso (
  connection_id uuid PRIMARY KEY REFERENCES qerp_identity.enterprise_connections (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('microsoft', 'google', 'other')),
  issuer text NOT NULL CHECK (issuer ~ '^https://[^[:space:]?#@]+$' AND length(issuer) <= 400),
  client_id text NOT NULL CHECK (client_id ~ '^[^[:space:]]+$' AND length(client_id) <= 300),
  client_secret text NOT NULL,
  hosted_domain text CHECK (hosted_domain ~ '^[a-z0-9]([a-z0-9.-]{0,250}[a-z0-9])?$'),
  login_code text NOT NULL UNIQUE DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  session_hours integer DEFAULT 12 CHECK (session_hours BETWEEN 1 AND 720),
  required_for_members boolean NOT NULL DEFAULT true,
  auto_create boolean NOT NULL DEFAULT false,
  default_role_id uuid REFERENCES public.erp_roles (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  tested_at timestamptz,
  -- Google est commun à tout le monde : sans domaine, une adresse personnelle entrerait.
  CONSTRAINT enterprise_sso_google CHECK (provider <> 'google' OR hosted_domain IS NOT NULL)
);
COMMENT ON COLUMN qerp_identity.enterprise_sso.client_secret IS 'Secret de l''application, chiffré par le serveur d''identité.';
COMMENT ON COLUMN qerp_identity.enterprise_sso.login_code IS 'Code de connexion de la société, tiré au hasard : il désigne la connexion, sans ouvrir aucun droit.';
COMMENT ON COLUMN qerp_identity.enterprise_sso.session_hours IS 'Durée d''une session avant de repasser par le fournisseur ; NULL = pas de limite.';
COMMENT ON COLUMN qerp_identity.enterprise_sso.required_for_members IS 'Un membre rattaché n''entre plus avec son mot de passe QERP (administrateurs exceptés).';

CREATE TABLE qerp_identity.sso_sessions (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES qerp_identity.enterprise_connections (id) ON DELETE CASCADE,
  opened_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sso_sessions_user_idx ON qerp_identity.sso_sessions (user_id);
CREATE INDEX sso_sessions_connection_idx ON qerp_identity.sso_sessions (connection_id);
ALTER TABLE qerp_identity.enterprise_sso ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.sso_sessions ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  _def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'qerp_identity.events'::regclass AND c.conname = 'events_event_check';
  IF (length(_def) - length(replace(_def, '''alerts_policy''::text', ''))) / length('''alerts_policy''::text') <> 1 THEN
    RAISE EXCEPTION 'V780 : events_event_check n''a pas la forme attendue (%)', _def;
  END IF;
  ALTER TABLE qerp_identity.events DROP CONSTRAINT events_event_check;
  EXECUTE 'ALTER TABLE qerp_identity.events ADD CONSTRAINT events_event_check '
    || replace(_def, '''alerts_policy''::text', '''alerts_policy''::text, ''login_sso''::text');
END;
$$;

-- ─── 2. Contrôle des sessions ───────────────────────────────────────────────────────────────────────────────
-- 'sso_expired' : session ouverte par le fournisseur, trop ancienne. 'sso_required' : membre rattaché entré par un autre moyen.
-- Une connexion arrêtée ne refuse plus rien : ses membres reprennent leur mot de passe QERP.
CREATE FUNCTION qerp_identity.sso_refusal(_user_id uuid, _session_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _opened timestamptz;
  _hours integer;
BEGIN
  SELECT s.opened_at, CASE WHEN c.enabled THEN x.session_hours END INTO _opened, _hours
    FROM qerp_identity.sso_sessions s JOIN qerp_identity.enterprise_connections c ON c.id = s.connection_id
    JOIN qerp_identity.enterprise_sso x ON x.connection_id = c.id
   WHERE s.session_id = _session_id AND s.user_id = _user_id;
  IF FOUND THEN RETURN CASE WHEN _opened < now() - make_interval(hours => _hours) THEN 'sso_expired' END; END IF;
  IF EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i JOIN qerp_identity.enterprise_connections c ON c.id = i.connection_id AND c.enabled
               JOIN qerp_identity.enterprise_sso x ON x.connection_id = c.id AND x.required_for_members
               JOIN public.profiles p ON p.id = i.user_id AND p.tenant_id = c.tenant_id
              WHERE i.user_id = _user_id)
     AND NOT EXISTS (SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id
                      WHERE a.user_id = _user_id AND r.code = 'admin') THEN
    RETURN 'sso_required';
  END IF;
  RETURN NULL;
END;
$$;
SELECT qerp_module_internal.patch_function('qerp_identity.access_refusal()'::regprocedure,
  'IF _claims ->> ''aal'' IS NULL THEN RETURN NULL; END IF;',
  'IF qerp_identity.sso_refusal(_user, _session) IS NOT NULL THEN RETURN qerp_identity.sso_refusal(_user, _session); END IF;
  IF _claims ->> ''aal'' IS NULL THEN RETURN NULL; END IF;');

-- Connexion par laquelle un membre rattaché peut reprendre sa session.
CREATE FUNCTION qerp_identity.sso_of(_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('code', x.login_code, 'label', c.label, 'provider', x.provider,
      -- Son mot de passe QERP n'ouvre plus rien : l'écran ne le demande pas.
      'required', x.required_for_members AND NOT EXISTS (SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id
                                                           WHERE a.user_id = _user_id AND r.code = 'admin'))
    FROM qerp_identity.enterprise_identities i JOIN qerp_identity.enterprise_connections c ON c.id = i.connection_id AND c.enabled
    JOIN qerp_identity.enterprise_sso x ON x.connection_id = c.id
    JOIN public.profiles p ON p.id = i.user_id AND p.tenant_id = c.tenant_id
   WHERE i.user_id = _user_id ORDER BY i.linked_at LIMIT 1
$$;
SELECT qerp_module_internal.patch_function('public.mfa_status()'::regprocedure,
  '''refusal'', qerp_identity.access_refusal(),', '''refusal'', qerp_identity.access_refusal(), ''sso'', qerp_identity.sso_of(auth.uid()),');

-- ─── 3. Serveur d'identité (API Java ou fonction « sso » avec la clé de service ; jamais l'écran) ───────────
-- Connexion désignée par son code (active seulement), ou par son identifiant, même arrêtée (essai, rattachement).
CREATE FUNCTION public.sso_read(_code text, _connection_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('connection_id', c.id, 'tenant_id', c.tenant_id, 'label', c.label, 'enabled', c.enabled, 'provider', x.provider, 'issuer', x.issuer,
      'client_id', x.client_id, 'client_secret', x.client_secret, 'hosted_domain', x.hosted_domain, 'login_code', x.login_code,
      'auto_create', x.auto_create AND x.default_role_id IS NOT NULL AND (x.provider <> 'other' OR qerp_identity.enterprise_single_company()), 'version', x.updated_at)
    FROM qerp_identity.enterprise_connections c JOIN qerp_identity.enterprise_sso x ON x.connection_id = c.id
   WHERE c.kind = 'oidc' AND CASE WHEN _connection_id IS NOT NULL THEN c.id = _connection_id
           ELSE c.enabled AND x.login_code = upper(regexp_replace(_code, '[^0-9A-Za-z]', '', 'g')) END
$$;

-- Ce qu'annonce l'écran de connexion : les connexions quand une seule société utilise l'installation ; sinon, seulement qu'un code peut servir.
CREATE FUNCTION public.sso_choices()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH active AS (
    SELECT x.login_code, c.label, x.provider FROM qerp_identity.enterprise_connections c JOIN qerp_identity.enterprise_sso x ON x.connection_id = c.id
     WHERE c.enabled AND c.kind = 'oidc')
  SELECT CASE WHEN qerp_identity.enterprise_single_company()
    THEN jsonb_build_object('by_code', false, 'choices', (SELECT COALESCE(jsonb_agg(jsonb_build_object('code', a.login_code, 'label', a.label, 'provider', a.provider) ORDER BY lower(a.label)), '[]') FROM active a))
    ELSE jsonb_build_object('by_code', EXISTS (SELECT 1 FROM active), 'choices', '[]'::jsonb) END
$$;

CREATE FUNCTION public.sso_user(_connection_id uuid, _external_id text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT qerp_identity.enterprise_user(_connection_id, _external_id)
$$;

-- _secret NULL : inchangé. Une connexion active ne change pas de fournisseur ; son secret, qui expire, se remplace sans l'arrêter.
CREATE FUNCTION public.sso_save(_actor uuid, _connection_id uuid, _c jsonb, _secret text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(_actor);
  _admin boolean;
  _label text;
  _enabled boolean;
  _old qerp_identity.enterprise_sso%ROWTYPE;
  _known boolean;
  _provider text := _c ->> 'provider';
  _issuer text := btrim(_c ->> 'issuer');
  _client text := btrim(_c ->> 'client_id');
  _domain text := CASE WHEN _c ->> 'provider' = 'google' THEN NULLIF(lower(btrim(_c ->> 'hosted_domain')), '') END;
  _auto boolean := COALESCE((_c ->> 'auto_create')::boolean, false);
  _required boolean := COALESCE((_c ->> 'required_for_members')::boolean, true);
  _role uuid := NULLIF(_c ->> 'default_role_id', '')::uuid;
  _same boolean;
  _domain_same boolean;
BEGIN
  IF _tenant IS NULL OR public.has_permission(_actor, 'security.enterprise_login') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : Gérer la connexion d''entreprise (annuaire, SSO)' USING ERRCODE = '42501';
  END IF;
  SELECT c.label, c.enabled INTO _label, _enabled FROM qerp_identity.enterprise_connections c
   WHERE c.id = _connection_id AND c.tenant_id = _tenant AND c.kind = 'oidc' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connexion d''entreprise introuvable' USING ERRCODE = '22023'; END IF;
  SELECT * INTO _old FROM qerp_identity.enterprise_sso x WHERE x.connection_id = _connection_id;
  _known := FOUND;
  _admin := EXISTS (SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id
                     WHERE a.user_id = _actor AND a.tenant_id = _tenant AND r.code = 'admin');
  IF NOT _admin AND (_auto IS DISTINCT FROM COALESCE(_old.auto_create, false) OR _role IS DISTINCT FROM _old.default_role_id
                     OR _required IS DISTINCT FROM COALESCE(_old.required_for_members, true)) THEN
    RAISE EXCEPTION 'Seul un administrateur règle la création automatique des comptes et l''usage du mot de passe QERP' USING ERRCODE = '42501';
  END IF;
  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.erp_roles r WHERE r.id = _role AND r.tenant_id = _tenant AND r.code IS DISTINCT FROM 'admin' AND NOT r.needs_review) THEN
    RAISE EXCEPTION 'Rôle des nouveaux comptes : choisissez un rôle de la société autre qu''Administrateur' USING ERRCODE = '22023';
  END IF;
  IF _auto AND _role IS NULL THEN
    RAISE EXCEPTION 'Choisissez le rôle des comptes créés automatiquement' USING ERRCODE = '22023';
  END IF;
  -- L'adresse n'est garantie que par Microsoft et Google ; un fournisseur propre à une société pourrait affirmer celle d'une autre.
  IF _auto AND _provider = 'other' AND NOT qerp_identity.enterprise_single_company() THEN
    RAISE EXCEPTION 'Plusieurs sociétés partagent cette installation : avec ce fournisseur, les comptes se créent par invitation' USING ERRCODE = '22023';
  END IF;
  _same := _known AND (_old.provider, _old.issuer, _old.client_id) IS NOT DISTINCT FROM (_provider, _issuer, _client);
  _domain_same := _old.hosted_domain IS NOT DISTINCT FROM _domain;
  -- Choisir le fournisseur, c'est alors choisir qui reçoit un compte ; allonger la durée, c'est retarder l'effet d'un départ.
  IF _known AND NOT _admin AND (_auto AND NOT (_same AND _domain_same)
       OR COALESCE(NULLIF(_c ->> 'session_hours', '')::integer, 1000000) > COALESCE(_old.session_hours, 1000000)) THEN
    RAISE EXCEPTION 'Seul un administrateur change le fournisseur quand les comptes se créent automatiquement, ou allonge la durée des sessions' USING ERRCODE = '42501';
  END IF;
  IF _enabled AND NOT (_same AND _domain_same) THEN
    RAISE EXCEPTION 'Arrêtez cette connexion avant de changer de fournisseur, de domaine ou d''application' USING ERRCODE = '22023';
  END IF;
  -- Le même identifiant désignerait quelqu'un d'autre chez un autre fournisseur.
  IF _known AND (_old.provider, _old.issuer) IS DISTINCT FROM (_provider, _issuer)
     AND EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.connection_id = _connection_id) THEN
    RAISE EXCEPTION 'Des membres sont rattachés à ce fournisseur : détachez-les avant d''en changer' USING ERRCODE = '22023';
  END IF;
  -- Un nouveau fournisseur ne reçoit jamais l'ancien secret.
  IF _secret IS NULL AND NOT _same THEN
    RAISE EXCEPTION 'Saisissez le secret de l''application' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_identity.enterprise_sso (connection_id, provider, issuer, client_id, client_secret, hosted_domain, session_hours, required_for_members,
    auto_create, default_role_id, updated_by)
  VALUES (_connection_id, _provider, _issuer, _client, COALESCE(_secret, _old.client_secret), _domain, NULLIF(_c ->> 'session_hours', '')::integer, _required,
    _auto, _role, _actor)
  ON CONFLICT (connection_id) DO UPDATE SET provider = EXCLUDED.provider, issuer = EXCLUDED.issuer, client_id = EXCLUDED.client_id,
    client_secret = EXCLUDED.client_secret, hosted_domain = EXCLUDED.hosted_domain, session_hours = EXCLUDED.session_hours,
    required_for_members = EXCLUDED.required_for_members, auto_create = EXCLUDED.auto_create, default_role_id = EXCLUDED.default_role_id,
    updated_at = now(), updated_by = EXCLUDED.updated_by,
    -- Un réglage qui ne touche pas à la connexion elle-même ne redemande pas d'essai.
    tested_at = CASE WHEN _same AND _domain_same AND _secret IS NULL
                          AND enterprise_sso.tested_at >= enterprise_sso.updated_at THEN now() END;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail) VALUES (_actor, 'connection_changed', _actor, _label);
END;
$$;

CREATE FUNCTION public.sso_tested(_connection_id uuid, _version timestamptz)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE qerp_identity.enterprise_sso x SET tested_at = now() WHERE x.connection_id = _connection_id AND x.updated_at = _version
$$;

-- Rattachement par son titulaire : le serveur a vérifié son mot de passe QERP, puis la réponse du fournisseur.
CREATE FUNCTION public.sso_link(_connection_id uuid, _external_id text, _user_id uuid, _version timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id AND c.enabled FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM qerp_identity.enterprise_sso x WHERE x.connection_id = _connection_id AND x.updated_at = _version) THEN
    RAISE EXCEPTION 'Connexion d''entreprise arrêtée, ou réglée à l''instant : réessayez' USING ERRCODE = '22023';
  END IF;
  PERFORM qerp_identity.enterprise_link(_connection_id, _external_id, _user_id, _user_id);
END;
$$;

-- Première connexion d'une personne inconnue, quand la société l'a choisi. Dans le nuage, le compte vient d'être créé par la fonction « sso ».
CREATE FUNCTION public.sso_provision(_connection_id uuid, _external_id text, _user_id uuid, _email text, _full_name text, _version timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid;
  _role uuid;
  _by uuid;
BEGIN
  PERFORM 1 FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id FOR SHARE;
  SELECT c.tenant_id, r.id, x.updated_by INTO _tenant, _role, _by
    FROM qerp_identity.enterprise_connections c JOIN qerp_identity.enterprise_sso x ON x.connection_id = c.id
    JOIN public.erp_roles r ON r.id = x.default_role_id AND r.tenant_id = c.tenant_id AND r.code IS DISTINCT FROM 'admin' AND NOT r.needs_review
   WHERE c.id = _connection_id AND c.enabled AND x.auto_create AND x.updated_at = _version
     AND (x.provider <> 'other' OR qerp_identity.enterprise_single_company());
  IF NOT FOUND THEN RAISE EXCEPTION 'Création automatique des comptes non autorisée' USING ERRCODE = '42501'; END IF;
  IF to_regclass('auth.sessions') IS NULL THEN
    PERFORM qerp_identity.account_create(_user_id, _email, NULL, _full_name);
  ELSE
    INSERT INTO public.profiles (id, full_name) VALUES (_user_id, NULLIF(btrim(_full_name), '')) ON CONFLICT (id) DO NOTHING;
  END IF;
  -- Un compte qui a déjà une société n'en change pas.
  UPDATE public.profiles p SET tenant_id = _tenant WHERE p.id = _user_id AND p.tenant_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ce compte appartient déjà à une société' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.user_role_assignments (user_id, role_id, tenant_id, assigned_by) VALUES (_user_id, _role, _tenant, _by);
  PERFORM qerp_identity.enterprise_link(_connection_id, _external_id, _user_id, NULL);
END;
$$;

-- Session ouverte par le fournisseur. Aucun mot de passe n'a servi : un mot de passe provisoire à remplacer ne la concerne pas (V750).
CREATE FUNCTION public.sso_session(_connection_id uuid, _user_id uuid, _session_id uuid, _ip text, _user_agent text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i JOIN qerp_identity.enterprise_connections c ON c.id = i.connection_id AND c.enabled
                  WHERE i.connection_id = _connection_id AND i.user_id = _user_id) THEN
    RAISE EXCEPTION 'Ce compte n''est pas rattaché à cette connexion' USING ERRCODE = '42501';
  END IF;
  DELETE FROM qerp_identity.sso_sessions s WHERE s.user_id = _user_id AND s.opened_at < now() - interval '60 days';
  -- Jamais prolongée : il faut une nouvelle session pour repartir de zéro.
  INSERT INTO qerp_identity.sso_sessions (session_id, user_id, connection_id) VALUES (_session_id, _user_id, _connection_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE qerp_identity.sessions s SET by_ticket = true WHERE s.id = _session_id AND s.user_id = _user_id;
  UPDATE qerp_identity.accounts a SET last_sign_in_at = now() WHERE a.user_id = _user_id;
  INSERT INTO qerp_identity.events (user_id, event, ip, user_agent, detail)
  SELECT _user_id, 'login_sso', left(_ip, 64), left(_user_agent, 300), c.label FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id;
END;
$$;

-- ─── 4. Écrans ──────────────────────────────────────────────────────────────────────────────────────────────
-- Ce que voit le titulaire : les connexions de sa société, et s'il y est rattaché.
CREATE FUNCTION public.sso_own()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'label', c.label, 'provider', x.provider, 'required', x.required_for_members,
      'linked', EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.connection_id = c.id AND i.user_id = auth.uid())) ORDER BY lower(c.label)), '[]')
    FROM qerp_identity.enterprise_connections c JOIN qerp_identity.enterprise_sso x ON x.connection_id = c.id
   WHERE c.enabled AND c.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
$$;

-- Nuage : compte créé par le fournisseur, dont le titulaire n'a jamais choisi de mot de passe (Supabase en pose un au hasard). Sur site, la
-- colonne password_hash le dit déjà (V740).
CREATE FUNCTION qerp_identity.sso_only(_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT to_regclass('auth.sessions') IS NOT NULL
     AND EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.user_id = _user_id AND i.linked_by IS NULL)
     AND NOT EXISTS (SELECT 1 FROM qerp_identity.events e WHERE e.user_id = _user_id AND e.event = 'password_changed')
$$;
-- Une société garde un administrateur qui peut entrer sans le fournisseur : une panne, ou un secret expiré, la fermerait.
SELECT qerp_module_internal.patch_function('public.guard_role_assignments()'::regprocedure,
  'AND NOT qerp_identity.directory_blocked(a.user_id)', 'AND NOT qerp_identity.directory_blocked(a.user_id) AND NOT qerp_identity.sso_only(a.user_id)');
-- Sur site, un administrateur détache aussi son propre compte d'un fournisseur, s'il garde son mot de passe : sinon, seul administrateur, il ne
-- pourrait ni changer ni supprimer la connexion.
SELECT qerp_module_internal.patch_function('qerp_identity.enterprise_release(uuid,uuid,text)'::regprocedure,
  'IF _user_id = auth.uid() THEN', 'IF _user_id = auth.uid() AND NOT EXISTS (
       SELECT 1 FROM qerp_identity.enterprise_connections c JOIN qerp_identity.accounts a ON a.user_id = _user_id AND a.password_hash IS NOT NULL
        WHERE c.id = _connection_id AND c.kind = ''oidc'') THEN');
-- Arrêter la connexion rend leur mot de passe QERP aux membres, personnes parties comprises.
SELECT qerp_module_internal.patch_function('public.enterprise_connection_enable(uuid,boolean)'::regprocedure,
  'IF _enabled = _c.enabled THEN RETURN; END IF;', 'IF _enabled = _c.enabled THEN RETURN; END IF;
  IF NOT _enabled AND public.is_tenant_admin() IS NOT TRUE
     AND EXISTS (SELECT 1 FROM qerp_identity.enterprise_sso x WHERE x.connection_id = _connection_id AND x.required_for_members) THEN
    RAISE EXCEPTION ''Seul un administrateur arrête cette connexion : elle remplace le mot de passe QERP des membres'' USING ERRCODE = ''42501'';
  END IF;');

-- Nuage : détacher un membre. Il choisit ensuite un mot de passe avec « Mot de passe oublié ». Sur site, enterprise_release (V740).
CREATE FUNCTION public.enterprise_member_release(_connection_id uuid, _user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
BEGIN
  IF public.is_tenant_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Seul un administrateur peut détacher un membre' USING ERRCODE = '42501';
  END IF;
  IF _user_id = auth.uid() AND qerp_identity.sso_only(_user_id) THEN
    RAISE EXCEPTION 'Choisissez d''abord un mot de passe QERP avec « Mot de passe oublié » : sans lui, vous perdriez l''accès' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id AND c.tenant_id = _tenant AND c.kind = 'oidc') THEN
    RAISE EXCEPTION 'Connexion d''entreprise introuvable' USING ERRCODE = '22023';
  END IF;
  PERFORM qerp_identity.enterprise_unlink(_connection_id, _user_id, auth.uid());
  PERFORM qerp_identity.close_sessions(_user_id, NULL, NULL, 'admin_reset');
END;
$$;

SELECT qerp_module_internal.patch_function('public.enterprise_connection_enable(uuid,boolean)'::regprocedure,
  'AND l.tested_at >= l.updated_at)',
  'AND l.tested_at >= l.updated_at
                     UNION ALL SELECT 1 FROM qerp_identity.enterprise_sso x WHERE x.connection_id = _connection_id AND x.tested_at >= x.updated_at)');
SELECT qerp_module_internal.patch_function('public.enterprise_connections()'::regprocedure,
  'COALESCE(l.tested_at >= l.updated_at, false)',
  'COALESCE(l.tested_at >= l.updated_at, (SELECT x.tested_at >= x.updated_at FROM qerp_identity.enterprise_sso x WHERE x.connection_id = c.id), false),
      ''sso'', (SELECT to_jsonb(x) - ARRAY[''connection_id'', ''client_secret'', ''updated_by'', ''tested_at'', ''updated_at''] FROM qerp_identity.enterprise_sso x WHERE x.connection_id = c.id)');

-- ─── 5. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON ALL TABLES IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sso_read(text, uuid), public.sso_choices(), public.sso_user(uuid, text), public.sso_save(uuid, uuid, jsonb, text),
  public.sso_tested(uuid, timestamptz), public.sso_link(uuid, text, uuid, timestamptz), public.sso_provision(uuid, text, uuid, text, text, timestamptz),
  public.sso_session(uuid, uuid, uuid, text, text), public.sso_own(), public.enterprise_member_release(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sso_own(), public.enterprise_member_release(uuid, uuid) TO authenticated;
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
  FOREACH _r IN ARRAY ARRAY['service_role', 'qerp_api'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.sso_read(text, uuid), public.sso_choices(), public.sso_user(uuid, text),
        public.sso_save(uuid, uuid, jsonb, text), public.sso_tested(uuid, timestamptz), public.sso_link(uuid, text, uuid, timestamptz),
        public.sso_provision(uuid, text, uuid, text, text, timestamptz), public.sso_session(uuid, uuid, uuid, text, text) TO %I', _r);
    END IF;
  END LOOP;
END;
$$;
