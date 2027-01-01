-- V800 — Accès, lot F, étape 3 (suite) : connexion SAML 2.0 (AD FS, Okta, Google Workspace, Microsoft Entra, Shibboleth…), sur site et nuage.
--
-- 1. Mêmes règles que les autres fournisseurs (V780) : code de la société, identifiant permanent, durée de session, mot de passe QERP refusé.
-- 2. En SAML, c'est le certificat qui prouve l'identité : qui le remplace peut entrer au nom de n'importe quel membre. Seul un administrateur
--    règle le fournisseur, son certificat et l'attribut qui porte l'identifiant.
-- 3. Le serveur d'identité vérifie la réponse ; ici, une réponse déjà utilisée est refusée (profil Web SSO, §4.1.4.5).
-- Références : OASIS SAML 2.0 Core, Bindings, Profiles ; SAML 2.0 Metadata ; OWASP « SAML Security ».

-- ─── 1. Réglages ────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE qerp_identity.enterprise_sso DROP CONSTRAINT enterprise_sso_provider_check, DROP CONSTRAINT enterprise_sso_issuer_check,
  ALTER COLUMN client_id DROP NOT NULL, ALTER COLUMN client_secret DROP NOT NULL,
  ADD COLUMN sso_url text CHECK (sso_url ~ '^https://[^[:space:]#@]+$' AND length(sso_url) <= 1000),
  ADD COLUMN certificates text[],
  ADD COLUMN certificates_until timestamptz,
  ADD COLUMN id_attribute text CHECK (id_attribute ~ '^[^[:space:]]+$' AND length(id_attribute) <= 300),
  ADD CONSTRAINT enterprise_sso_provider_check CHECK (provider IN ('microsoft', 'google', 'other', 'saml')),
  -- L'identifiant d'un fournisseur SAML est un nom, pas une adresse à joindre.
  ADD CONSTRAINT enterprise_sso_issuer_check CHECK (length(issuer) <= 1024 AND issuer ~ CASE WHEN provider = 'saml' THEN '^[^[:space:]]+$' ELSE '^https://[^[:space:]?#@]+$' END),
  ADD CONSTRAINT enterprise_sso_saml CHECK (CASE WHEN provider = 'saml' THEN sso_url IS NOT NULL AND cardinality(certificates) BETWEEN 1 AND 10 AND client_id IS NULL AND client_secret IS NULL
    ELSE client_id IS NOT NULL AND client_secret IS NOT NULL AND sso_url IS NULL AND certificates IS NULL AND id_attribute IS NULL END);
COMMENT ON COLUMN qerp_identity.enterprise_sso.certificates IS 'SAML : certificats de signature du fournisseur (DER en base64). Seules leurs clés sont crues, jamais celle jointe à une réponse.';
COMMENT ON COLUMN qerp_identity.enterprise_sso.id_attribute IS 'SAML : attribut qui porte l''identifiant permanent ; NULL = NameID permanent.';

-- Réponses SAML déjà utilisées, gardées tant qu'elles seraient encore valables.
CREATE TABLE qerp_identity.sso_used (
  connection_id uuid NOT NULL REFERENCES qerp_identity.enterprise_connections (id) ON DELETE CASCADE,
  assertion_id text NOT NULL,
  until timestamptz NOT NULL,
  PRIMARY KEY (connection_id, assertion_id)
);
ALTER TABLE qerp_identity.sso_used ENABLE ROW LEVEL SECURITY;

-- ─── 2. Serveur d'identité ──────────────────────────────────────────────────────────────────────────────────
-- false : cette réponse a déjà servi.
CREATE FUNCTION public.sso_use(_connection_id uuid, _assertion_id text, _until timestamptz)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM qerp_identity.sso_used u WHERE u.until < now();
  INSERT INTO qerp_identity.sso_used (connection_id, assertion_id, until) VALUES (_connection_id, encode(sha256(convert_to(_assertion_id, 'UTF8')), 'hex'), _until)
  ON CONFLICT DO NOTHING;
  RETURN FOUND;
END;
$$;

SELECT qerp_module_internal.patch_function('public.sso_read(text,uuid)'::regprocedure, 'c.kind = ''oidc''', 'c.kind IN (''oidc'', ''saml'')');
SELECT qerp_module_internal.patch_function('public.sso_read(text,uuid)'::regprocedure, '''client_secret'', x.client_secret,',
  '''client_secret'', x.client_secret, ''sso_url'', x.sso_url, ''certificates'', to_jsonb(x.certificates), ''id_attribute'', x.id_attribute,');
SELECT qerp_module_internal.patch_function('public.sso_read(text,uuid)'::regprocedure, 'x.provider <> ''other''', 'x.provider NOT IN (''other'', ''saml'')');
SELECT qerp_module_internal.patch_function('public.sso_choices()'::regprocedure, 'c.kind = ''oidc''', 'c.kind IN (''oidc'', ''saml'')');
SELECT qerp_module_internal.patch_function('public.sso_provision(uuid,text,uuid,text,text,timestamptz)'::regprocedure, 'x.provider <> ''other''', 'x.provider NOT IN (''other'', ''saml'')');
SELECT qerp_module_internal.patch_function('qerp_identity.enterprise_release(uuid,uuid,text)'::regprocedure, 'c.kind = ''oidc''', 'c.kind IN (''oidc'', ''saml'')');
SELECT qerp_module_internal.patch_function('public.enterprise_member_release(uuid,uuid)'::regprocedure, 'c.kind = ''oidc''', 'c.kind IN (''oidc'', ''saml'')');
SELECT qerp_module_internal.patch_function('public.enterprise_connections()'::regprocedure, '''client_secret'', ''updated_by''', '''client_secret'', ''certificates'', ''updated_by''');

-- _secret NULL : inchangé. Une connexion active ne change pas de fournisseur ; son secret ou son certificat, qui
-- expire, se remplace sans l'arrêter. SAML : sans « certificates », le fournisseur enregistré est gardé.
CREATE OR REPLACE FUNCTION public.sso_save(_actor uuid, _connection_id uuid, _c jsonb, _secret text)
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
  _saml boolean := COALESCE(_c ->> 'provider' = 'saml', false);
  _url text := btrim(_c ->> 'sso_url');
  _certificates text[] := CASE WHEN jsonb_typeof(_c -> 'certificates') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(_c -> 'certificates')) END;
  _until timestamptz := (_c ->> 'certificates_until')::timestamptz;
  _attribute text := CASE WHEN _c ->> 'provider' = 'saml' THEN NULLIF(btrim(_c ->> 'id_attribute'), '') END;
  _trust_same boolean;
BEGIN
  IF _tenant IS NULL OR public.has_permission(_actor, 'security.enterprise_login') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : Gérer la connexion d''entreprise (annuaire, SSO)' USING ERRCODE = '42501';
  END IF;
  SELECT c.label, c.enabled INTO _label, _enabled FROM qerp_identity.enterprise_connections c
   WHERE c.id = _connection_id AND c.tenant_id = _tenant AND c.kind = CASE WHEN _saml THEN 'saml' ELSE 'oidc' END FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connexion d''entreprise introuvable' USING ERRCODE = '22023'; END IF;
  SELECT * INTO _old FROM qerp_identity.enterprise_sso x WHERE x.connection_id = _connection_id;
  _known := FOUND;
  IF _saml THEN
    _client := NULL;
    _secret := NULL;
    IF _certificates IS NULL THEN
      IF NOT _known THEN RAISE EXCEPTION 'Collez d''abord les métadonnées du fournisseur' USING ERRCODE = '22023'; END IF;
      _issuer := _old.issuer;
      _url := _old.sso_url;
      _certificates := _old.certificates;
      _until := _old.certificates_until;
    END IF;
  ELSE
    _url := NULL;
    _certificates := NULL;
    _until := NULL;
  END IF;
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
  IF _auto AND _provider IN ('other', 'saml') AND NOT qerp_identity.enterprise_single_company() THEN
    RAISE EXCEPTION 'Plusieurs sociétés partagent cette installation : avec ce fournisseur, les comptes se créent par invitation' USING ERRCODE = '22023';
  END IF;
  _same := _known AND (_old.provider, _old.issuer, _old.client_id, _old.id_attribute) IS NOT DISTINCT FROM (_provider, _issuer, _client, _attribute);
  _trust_same := _same AND (_old.sso_url, _old.certificates) IS NOT DISTINCT FROM (_url, _certificates);
  _domain_same := _old.hosted_domain IS NOT DISTINCT FROM _domain;
  -- Un certificat permet d'affirmer l'identité de n'importe quel membre, administrateurs compris.
  IF _saml AND NOT _admin AND NOT _trust_same THEN
    RAISE EXCEPTION 'Seul un administrateur règle un fournisseur SAML, son certificat et l''identifiant des personnes' USING ERRCODE = '42501';
  END IF;
  -- Choisir le fournisseur, c'est alors choisir qui reçoit un compte ; allonger la durée, c'est retarder l'effet d'un départ.
  IF _known AND NOT _admin AND (_auto AND NOT (_same AND _domain_same)
       OR COALESCE(NULLIF(_c ->> 'session_hours', '')::integer, 1000000) > COALESCE(_old.session_hours, 1000000)) THEN
    RAISE EXCEPTION 'Seul un administrateur change le fournisseur quand les comptes se créent automatiquement, ou allonge la durée des sessions' USING ERRCODE = '42501';
  END IF;
  IF _enabled AND NOT (_same AND _domain_same) THEN
    RAISE EXCEPTION 'Arrêtez cette connexion avant de changer de fournisseur, de domaine ou d''application' USING ERRCODE = '22023';
  END IF;
  -- Le même identifiant désignerait quelqu'un d'autre chez un autre fournisseur.
  IF _known AND (_old.provider, _old.issuer, _old.id_attribute) IS DISTINCT FROM (_provider, _issuer, _attribute)
     AND EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.connection_id = _connection_id) THEN
    RAISE EXCEPTION 'Des membres sont rattachés à ce fournisseur : détachez-les avant d''en changer' USING ERRCODE = '22023';
  END IF;
  -- Un nouveau fournisseur ne reçoit jamais l'ancien secret.
  IF NOT _saml AND _secret IS NULL AND NOT _same THEN
    RAISE EXCEPTION 'Saisissez le secret de l''application' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_identity.enterprise_sso (connection_id, provider, issuer, client_id, client_secret, hosted_domain, session_hours, required_for_members,
    auto_create, default_role_id, updated_by, sso_url, certificates, certificates_until, id_attribute)
  VALUES (_connection_id, _provider, _issuer, _client, CASE WHEN NOT _saml THEN COALESCE(_secret, _old.client_secret) END, _domain, NULLIF(_c ->> 'session_hours', '')::integer, _required,
    _auto, _role, _actor, _url, _certificates, _until, _attribute)
  ON CONFLICT (connection_id) DO UPDATE SET provider = EXCLUDED.provider, issuer = EXCLUDED.issuer, client_id = EXCLUDED.client_id,
    client_secret = EXCLUDED.client_secret, hosted_domain = EXCLUDED.hosted_domain, session_hours = EXCLUDED.session_hours,
    required_for_members = EXCLUDED.required_for_members, auto_create = EXCLUDED.auto_create, default_role_id = EXCLUDED.default_role_id,
    updated_at = now(), updated_by = EXCLUDED.updated_by, sso_url = EXCLUDED.sso_url,
    certificates = EXCLUDED.certificates, certificates_until = EXCLUDED.certificates_until, id_attribute = EXCLUDED.id_attribute,
    -- Un réglage qui ne touche pas à la connexion elle-même ne redemande pas d'essai.
    tested_at = CASE WHEN _trust_same AND _domain_same AND _secret IS NULL
                          AND enterprise_sso.tested_at >= enterprise_sso.updated_at THEN now() END;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail) VALUES (_actor, 'connection_changed', _actor, _label);
END;
$$;

-- ─── 3. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON qerp_identity.sso_used FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sso_use(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
DO $$
DECLARE
  _r text;
BEGIN
  FOREACH _r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN EXECUTE format('REVOKE ALL ON qerp_identity.sso_used FROM %I', _r); END IF;
  END LOOP;
  FOREACH _r IN ARRAY ARRAY['service_role', 'qerp_api'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.sso_use(uuid, text, timestamptz) TO %I', _r); END IF;
  END LOOP;
END;
$$;
