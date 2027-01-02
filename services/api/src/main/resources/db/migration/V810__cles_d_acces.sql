-- V810 — Accès, lot F, étape 4 : clés d'accès (passkeys, WebAuthn), sur site et dans le nuage.
--
-- 1. La clé privée reste sur l'appareil ; la base ne garde que la clé publique. Le serveur d'identité (API Java, ou fonction « passkeys » dans le
--    nuage) vérifie la signature, et exige que l'appareil ait vérifié la personne (empreinte, visage ou code).
-- 2. Une telle connexion vaut les deux facteurs : elle ne redemande pas le code de l'application. Un compte qui doit la double authentification
--    enregistre quand même une application : c'est son secours s'il perd l'appareil, et rien ne change pour qui n'a que le mot de passe.
-- 3. Ajouter une clé, c'est ajouter une porte : il faut avoir prouvé son identité il y a moins de dix minutes.
-- 4. La société peut fermer cette façon d'entrer. Un membre que le fournisseur de l'entreprise doit laisser entrer (V780) n'en a pas : elle
--    survivrait à son départ.
-- Références : WebAuthn niveau 3 (§6.1, §7.1, §7.2), NIST SP 800-63B-4 (§3.1.7, §3.2.5), FIDO « Passkeys », OWASP ASVS v5 (§6.3, §6.5).

-- ─── 1. Données ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE qerp_identity.tenant_security ADD COLUMN passkeys_enabled boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN qerp_identity.tenant_security.passkeys_enabled IS 'Les membres peuvent ajouter des clés d''accès et s''en servir.';

CREATE TABLE qerp_identity.passkeys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  credential_id text NOT NULL UNIQUE CHECK (credential_id ~ '^[A-Za-z0-9_-]+$' AND length(credential_id) <= 1400),
  public_key text NOT NULL CHECK (public_key ~ '^[A-Za-z0-9_-]+$' AND length(public_key) <= 4000),
  sign_count bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  synced boolean NOT NULL DEFAULT false,
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX passkeys_user_idx ON qerp_identity.passkeys (user_id);
COMMENT ON COLUMN qerp_identity.passkeys.public_key IS 'Clé publique (COSE) en base64url.';
COMMENT ON COLUMN qerp_identity.passkeys.synced IS 'Clé que le gestionnaire de la personne peut recopier sur ses autres appareils.';

CREATE TABLE qerp_identity.passkey_sessions (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  passkey_id uuid REFERENCES qerp_identity.passkeys (id) ON DELETE SET NULL,
  opened_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX passkey_sessions_user_idx ON qerp_identity.passkey_sessions (user_id);
CREATE INDEX passkey_sessions_passkey_idx ON qerp_identity.passkey_sessions (passkey_id);

-- Demandes déjà terminées. Écrites après une signature valable seulement : une demande laissée sans suite n'occupe rien.
CREATE TABLE qerp_identity.passkey_used (
  challenge text PRIMARY KEY CHECK (length(challenge) BETWEEN 20 AND 100),
  until timestamptz NOT NULL
);
CREATE INDEX passkey_used_until_idx ON qerp_identity.passkey_used (until);

ALTER TABLE qerp_identity.passkeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.passkey_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.passkey_used ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  _def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'qerp_identity.events'::regclass AND c.conname = 'events_event_check';
  IF (length(_def) - length(replace(_def, '''alerts_policy''::text', ''))) / length('''alerts_policy''::text') <> 1 THEN
    RAISE EXCEPTION 'V810 : events_event_check n''a pas la forme attendue (%)', _def;
  END IF;
  ALTER TABLE qerp_identity.events DROP CONSTRAINT events_event_check;
  EXECUTE 'ALTER TABLE qerp_identity.events ADD CONSTRAINT events_event_check '
    || replace(_def, '''alerts_policy''::text', '''alerts_policy''::text, ''login_passkey''::text, ''passkey_added''::text, ''passkey_removed''::text, '
      '''passkey_policy''::text');
END;
$$;
SELECT qerp_module_internal.patch_function('public.security_log(bigint,integer,uuid,text)'::regprocedure,
  '''member_signed_out'', ''recovery_requested''', '''member_signed_out'', ''passkey_added'', ''passkey_removed'', ''passkey_policy'', ''recovery_requested''');

-- ─── 2. Contrôle des sessions ───────────────────────────────────────────────────────────────────────────────
-- Sans application enregistrée, un compte qui doit la double authentification reste invité à en enregistrer une.
SELECT qerp_module_internal.patch_function('qerp_identity.mfa_due()'::regprocedure,
  'RETURN NOT EXISTS (SELECT 1 FROM qerp_identity.mfa_recovered_sessions r',
  'IF qerp_identity.mfa_has_factor(_user) AND EXISTS (SELECT 1 FROM qerp_identity.passkey_sessions k
       WHERE k.session_id::text = auth.jwt() ->> ''session_id'' AND k.user_id = _user) THEN RETURN false; END IF;
  RETURN NOT EXISTS (SELECT 1 FROM qerp_identity.mfa_recovered_sessions r');
SELECT qerp_module_internal.patch_function('qerp_identity.mfa_fresh()'::regprocedure,
  'SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(',
  'SELECT EXISTS (SELECT 1 FROM qerp_identity.passkey_sessions k
                  WHERE k.session_id::text = auth.jwt() ->> ''session_id'' AND k.user_id = auth.uid() AND k.opened_at > now() - interval ''10 minutes'')
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(');

-- Identité prouvée à l'instant : code de l'application (ou clé) si le compte en a une, sinon mot de passe donné il y a moins de dix minutes. Une
-- session ouverte par l'ordinateur ou par le fournisseur ne prouve rien : sur un poste laissé ouvert, elle s'ouvre toute seule.
CREATE FUNCTION qerp_identity.identity_fresh()
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _claims jsonb := auth.jwt();
  _session uuid;
  _since timestamptz;
BEGIN
  IF qerp_identity.mfa_fresh() THEN RETURN true; END IF;
  IF _claims ->> 'aal' IS NOT NULL AND qerp_identity.mfa_has_factor(auth.uid()) THEN RETURN false; END IF;
  IF COALESCE(_claims ->> 'session_id', '') !~ '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$' THEN RETURN false; END IF;
  _session := (_claims ->> 'session_id')::uuid;
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    SELECT s.created_at INTO _since FROM auth.sessions s WHERE s.id = _session AND s.user_id = auth.uid();
  ELSE
    SELECT s.created_at INTO _since FROM qerp_identity.sessions s WHERE s.id = _session AND s.user_id = auth.uid() AND NOT s.by_ticket;
  END IF;
  RETURN NOT EXISTS (SELECT 1 FROM qerp_identity.sso_sessions x WHERE x.session_id = _session) AND COALESCE(_since > now() - interval '10 minutes', false);
END;
$$;

-- Pourquoi ce compte n'entre pas avec une clé d'accès ; NULL s'il le peut.
CREATE FUNCTION qerp_identity.passkey_refusal(_user_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.profiles p JOIN qerp_identity.tenant_security s ON s.tenant_id = p.tenant_id
                  WHERE p.id = _user_id AND NOT s.passkeys_enabled) THEN 'disabled'
    WHEN (qerp_identity.sso_of(_user_id) ->> 'required')::boolean THEN 'company' END
$$;

-- ─── 3. Serveur d'identité (API Java ou fonction « passkeys » avec la clé de service ; jamais l'écran) ──────
CREATE FUNCTION public.passkey_read(_credential_id text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('id', k.id, 'user_id', k.user_id, 'public_key', k.public_key, 'sign_count', k.sign_count, 'synced', k.synced,
      'refusal', CASE WHEN EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = k.user_id)
                        OR qerp_identity.directory_blocked(k.user_id) THEN 'account' ELSE qerp_identity.passkey_refusal(k.user_id) END)
    FROM qerp_identity.passkeys k WHERE k.credential_id = _credential_id
$$;

CREATE FUNCTION public.passkey_ids(_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(k.credential_id ORDER BY k.created_at), '[]') FROM qerp_identity.passkeys k WHERE k.user_id = _user_id
$$;

-- _session_id : encore ouverte, sinon une remise à zéro du compte vient de passer.
CREATE FUNCTION public.passkey_add(_user_id uuid, _session_id uuid, _credential_id text, _public_key text, _sign_count bigint, _synced boolean, _name text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _id uuid;
  _label text := COALESCE(NULLIF(left(btrim(regexp_replace(_name, '[[:cntrl:]]', '', 'g')), 80), ''), 'Clé d''accès');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.passkeys:' || _user_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM qerp_identity.open_sessions(_user_id) o WHERE o.id = _session_id) THEN
    RAISE EXCEPTION 'Session fermée : reconnectez-vous' USING ERRCODE = '42501';
  END IF;
  IF qerp_identity.passkey_refusal(_user_id) IS NOT NULL THEN
    RAISE EXCEPTION 'Les clés d''accès ne sont pas autorisées pour ce compte' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM qerp_identity.passkeys k WHERE k.user_id = _user_id) >= 10 THEN
    RAISE EXCEPTION 'Dix clés d''accès au plus : retirez-en une d''abord' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_identity.passkeys (user_id, credential_id, public_key, sign_count, synced, name)
  VALUES (_user_id, _credential_id, _public_key, _sign_count, _synced, btrim(_label)) RETURNING id INTO _id;
  INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (_user_id, 'passkey_added', btrim(_label));
  RETURN _id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Cette clé d''accès est déjà enregistrée' USING ERRCODE = '23505';
END;
$$;

-- Signature vérifiée pour cette demande : faux si la demande a déjà servi, ou si le compteur recule (clé recopiée, WebAuthn §6.1.1).
CREATE FUNCTION public.passkey_use(_passkey_id uuid, _sign_count bigint, _synced boolean, _challenge text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM qerp_identity.passkey_used u WHERE u.until < now();
  INSERT INTO qerp_identity.passkey_used (challenge, until) VALUES (_challenge, now() + interval '15 minutes') ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE qerp_identity.passkeys k SET sign_count = _sign_count, synced = _synced, last_used_at = now()
   WHERE k.id = _passkey_id AND (_sign_count > k.sign_count OR (_sign_count = 0 AND k.sign_count = 0));
  RETURN FOUND;
END;
$$;

-- Nuage : la session est ouverte par la fonction du serveur ; la liste des appareils montre celui de la personne. Sans effet sur site.
CREATE FUNCTION qerp_identity.session_device(_session_id uuid, _ip text, _user_agent text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF to_regclass('auth.mfa_amr_claims') IS NULL THEN RETURN; END IF;
  EXECUTE 'UPDATE auth.sessions SET ip = $1::inet, user_agent = left($2, 300) WHERE id = $3' USING _ip, _user_agent, _session_id;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Appareil non noté : %', SQLERRM;
END;
$$;
SELECT qerp_module_internal.patch_function('public.sso_session(uuid,uuid,uuid,text,text)'::regprocedure,
  'UPDATE qerp_identity.sessions s SET by_ticket = true', 'PERFORM qerp_identity.session_device(_session_id, _ip, _user_agent);
  UPDATE qerp_identity.sessions s SET by_ticket = true');

-- Session ouverte avec une clé. Aucun mot de passe n'a servi : un mot de passe provisoire à remplacer ne la concerne pas (V750).
CREATE FUNCTION public.passkey_session(_passkey_id uuid, _user_id uuid, _session_id uuid, _ip text, _user_agent text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _name text;
BEGIN
  SELECT k.name INTO _name FROM qerp_identity.passkeys k WHERE k.id = _passkey_id AND k.user_id = _user_id FOR SHARE;
  IF NOT FOUND OR qerp_identity.passkey_refusal(_user_id) IS NOT NULL THEN
    RAISE EXCEPTION 'Clé d''accès retirée ou refusée' USING ERRCODE = '42501';
  END IF;
  DELETE FROM qerp_identity.passkey_sessions s WHERE s.user_id = _user_id AND s.opened_at < now() - interval '60 days';
  INSERT INTO qerp_identity.passkey_sessions (session_id, user_id, passkey_id) VALUES (_session_id, _user_id, _passkey_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE qerp_identity.sessions s SET by_ticket = true WHERE s.id = _session_id AND s.user_id = _user_id;
  UPDATE qerp_identity.accounts a SET last_sign_in_at = now() WHERE a.user_id = _user_id;
  PERFORM qerp_identity.session_device(_session_id, _ip, _user_agent);
  INSERT INTO qerp_identity.events (user_id, event, ip, user_agent, detail)
  VALUES (_user_id, 'login_passkey', left(_ip, 64), left(_user_agent, 300), _name);
END;
$$;

-- ─── 4. Écrans ──────────────────────────────────────────────────────────────────────────────────────────────
-- Ses propres clés. 'refusal' : pourquoi il ne peut pas en ajouter ; 'stale' = identité à prouver de nouveau.
CREATE FUNCTION public.passkey_status()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR qerp_identity.mfa_blocked() THEN
    RAISE EXCEPTION 'Connexion requise' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'refusal', COALESCE(qerp_identity.passkey_refusal(auth.uid()), CASE WHEN NOT qerp_identity.identity_fresh() THEN 'stale' END),
    'passkeys', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'synced', k.synced, 'created_at', k.created_at,
        'last_used_at', k.last_used_at) ORDER BY k.created_at), '[]') FROM qerp_identity.passkeys k WHERE k.user_id = auth.uid()));
END;
$$;

CREATE FUNCTION public.passkey_rename(_passkey_id uuid, _name text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR qerp_identity.mfa_blocked() THEN
    RAISE EXCEPTION 'Connexion requise' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(length(btrim(_name)), 0) NOT BETWEEN 1 AND 80 OR _name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Nom de la clé : 1 à 80 caractères' USING ERRCODE = '22023';
  END IF;
  UPDATE qerp_identity.passkeys k SET name = btrim(_name) WHERE k.id = _passkey_id AND k.user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Clé d''accès introuvable' USING ERRCODE = '22023'; END IF;
END;
$$;

-- Retirer une clé ferme aussi les sessions qu'elle a ouvertes ailleurs : l'appareil est peut-être perdu.
CREATE FUNCTION public.passkey_remove(_passkey_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _name text;
  _current uuid := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
BEGIN
  IF auth.uid() IS NULL OR qerp_identity.mfa_blocked() THEN
    RAISE EXCEPTION 'Connexion requise' USING ERRCODE = '42501';
  END IF;
  SELECT k.name INTO _name FROM qerp_identity.passkeys k WHERE k.id = _passkey_id AND k.user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Clé d''accès introuvable' USING ERRCODE = '22023'; END IF;
  PERFORM qerp_identity.close_sessions(auth.uid(), s.session_id, _current, 'logout')
    FROM qerp_identity.passkey_sessions s WHERE s.passkey_id = _passkey_id AND s.session_id IS DISTINCT FROM _current;
  DELETE FROM qerp_identity.passkeys k WHERE k.id = _passkey_id;
  INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (auth.uid(), 'passkey_removed', _name);
END;
$$;

CREATE FUNCTION public.set_passkey_policy(_enabled boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.settings_tenant();
BEGIN
  IF _enabled IS NULL THEN RAISE EXCEPTION 'Choix attendu' USING ERRCODE = '22023'; END IF;
  INSERT INTO qerp_identity.tenant_security (tenant_id, passkeys_enabled, updated_by) VALUES (_tenant, _enabled, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET passkeys_enabled = EXCLUDED.passkeys_enabled, updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (auth.uid(), 'passkey_policy', CASE WHEN _enabled THEN 'on' ELSE 'off' END);
END;
$$;

-- L'écran de verrouillage et la demande du code proposent la clé à qui en a une.
SELECT qerp_module_internal.patch_function('public.mfa_status()'::regprocedure,
  '''refusal'', qerp_identity.access_refusal(),', '''refusal'', qerp_identity.access_refusal(),
    ''passkeys'', CASE WHEN qerp_identity.passkey_refusal(auth.uid()) IS NULL THEN (SELECT count(*) FROM qerp_identity.passkeys k WHERE k.user_id = auth.uid()) ELSE 0 END,');
SELECT qerp_module_internal.patch_function('public.security_settings()'::regprocedure,
  '''mfa_policy'',', '''passkeys_enabled'', COALESCE((SELECT s.passkeys_enabled FROM qerp_identity.tenant_security s WHERE s.tenant_id = _tenant), true),
    ''mfa_policy'',');
SELECT qerp_module_internal.patch_function('public.security_settings()'::regprocedure,
  '''enrolled'', qerp_identity.mfa_has_factor(p.id),', '''enrolled'', qerp_identity.mfa_has_factor(p.id),
        ''passkeys'', (SELECT count(*) FROM qerp_identity.passkeys k WHERE k.user_id = p.id),');

-- Appareil perdu ou compte douteux : l'administrateur repart de zéro, clés comprises. Les clés d'abord, les sessions ensuite : une connexion ou un
-- ajout en cours se termine avant, et ce qu'il a ouvert est fermé avec le reste.
CREATE FUNCTION qerp_identity.passkey_clear(_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.passkeys:' || _user_id::text, 0));
  DELETE FROM qerp_identity.passkeys k WHERE k.user_id = _user_id;
END;
$$;
SELECT qerp_module_internal.patch_function('public.mfa_admin_reset(uuid)'::regprocedure,
  'PERFORM qerp_identity.mfa_clear(_user_id, NULL, ''admin_reset'');', 'PERFORM qerp_identity.passkey_clear(_user_id);
  PERFORM qerp_identity.mfa_clear(_user_id, NULL, ''admin_reset'');');
SELECT qerp_module_internal.patch_function('qerp_identity.account_admin_reset(uuid,uuid,text)'::regprocedure,
  'UPDATE qerp_identity.sessions SET revoked_at = now()', 'PERFORM qerp_identity.passkey_clear(_target);
  UPDATE qerp_identity.sessions SET revoked_at = now()');

-- ─── 5. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON ALL TABLES IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON FUNCTION public.passkey_read(text), public.passkey_ids(uuid), public.passkey_add(uuid, uuid, text, text, bigint, boolean, text),
  public.passkey_use(uuid, bigint, boolean, text), public.passkey_session(uuid, uuid, uuid, text, text), public.passkey_status(),
  public.passkey_rename(uuid, text), public.passkey_remove(uuid), public.set_passkey_policy(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.passkey_status(), public.passkey_rename(uuid, text), public.passkey_remove(uuid), public.set_passkey_policy(boolean) TO authenticated;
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
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.passkey_read(text), public.passkey_ids(uuid), public.passkey_add(uuid, uuid, text, text, bigint, boolean, text),
        public.passkey_use(uuid, bigint, boolean, text), public.passkey_session(uuid, uuid, uuid, text, text) TO %I', _r);
    END IF;
  END LOOP;
END;
$$;
