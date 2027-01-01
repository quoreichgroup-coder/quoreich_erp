-- V730 — Accès, lot E : mot de passe oublié et confirmation d'adresse par courriel, sur site.
--
-- 1. Un lien reçu par courriel sert une fois et pour une durée courte. La base n'en garde que l'empreinte SHA-256.
--    Demander un nouveau lien n'annule pas le précédent (sinon un tiers annulerait à volonté celui du titulaire), mais en utiliser
--    un, ou changer de mot de passe, les annule tous.
-- 2. La session ouverte par un lien « mot de passe oublié » ne sert qu'à choisir un nouveau mot de passe (sessions.recovery_until) ; le
--    second facteur reste exigé. L'API refuse tout le reste.
-- 3. Une inscription peut attendre la confirmation de son adresse : il faut le lien ET le mot de passe choisi, pour qu'un titulaire ne
--    confirme jamais un compte préparé par un autre. Un compte en attente n'a aucun accès ; une nouvelle inscription à la
--    même adresse remplace son mot de passe seulement s'il n'appartient à aucune société.
-- Références : OWASP ASVS v4 (2.5.1 à 2.5.6, 2.7), OWASP Forgot Password Cheat Sheet, NIST SP 800-63B-4.
--
-- Dans le nuage, Supabase envoie ses propres courriels : la migration jumelle garde les bases identiques, et ces objets restent vides.

ALTER TABLE qerp_identity.sessions ADD COLUMN recovery_until timestamptz;
COMMENT ON COLUMN qerp_identity.sessions.recovery_until IS 'Fin d''une session ouverte par un lien « mot de passe oublié », qui ne sert qu''à en choisir un autre. NULL pour une session ordinaire.';

CREATE TABLE qerp_identity.email_links (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES qerp_identity.accounts (user_id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('recovery', 'signup')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX email_links_user_idx ON qerp_identity.email_links (user_id);
ALTER TABLE qerp_identity.email_links ENABLE ROW LEVEL SECURITY;

-- ─── Journal ────────────────────────────────────────────────────────────────────────────────────────────────
-- La liste est complétée, pas réécrite : une autre migration peut l'avoir allongée avant celle-ci.
DO $$
DECLARE
  _def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'qerp_identity.events'::regclass AND c.conname = 'events_event_check';
  IF (length(_def) - length(replace(_def, '''alerts_policy''::text', ''))) / length('''alerts_policy''::text') <> 1 THEN
    RAISE EXCEPTION 'V730 : events_event_check n''a pas la forme attendue (%)', _def;
  END IF;
  ALTER TABLE qerp_identity.events DROP CONSTRAINT events_event_check;
  EXECUTE 'ALTER TABLE qerp_identity.events ADD CONSTRAINT events_event_check '
    || replace(_def, '''alerts_policy''::text', '''alerts_policy''::text, ''recovery_requested''::text, ''recovery_used''::text, ''email_confirmed''::text');
END;
$$;
SELECT qerp_module_internal.patch_function('public.security_log(bigint,integer,uuid,text)'::regprocedure,
  '''member_signed_out'', ''idle_policy''', '''member_signed_out'', ''recovery_requested'', ''recovery_used'', ''email_confirmed'', ''idle_policy''');

-- ─── Langue du courriel ─────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_identity.account_language(_user_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(p.language, t.default_language, 'fr')
    FROM public.profiles p LEFT JOIN public.tenants t ON t.id = p.tenant_id WHERE p.id = _user_id
$$;

-- ─── Liens ──────────────────────────────────────────────────────────────────────────────────────────────────
-- Enregistre l'empreinte d'un lien et rend à qui l'écrire. Aucune ligne : rien à envoyer, et l'appelant ne doit pas le dire.
-- Un compte sans mot de passe QERP (connexion d'entreprise) n'en reçoit pas : son mot de passe se change dans l'annuaire.
CREATE FUNCTION qerp_identity.email_link_create(_email text, _purpose text, _token_hash text, _minutes integer, _ip text)
RETURNS TABLE (user_id uuid, email text, language text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  _a qerp_identity.accounts%ROWTYPE;
BEGIN
  SELECT a.* INTO _a FROM qerp_identity.accounts a WHERE a.email = lower(btrim(_email)) FOR UPDATE;
  IF NOT FOUND OR _a.disabled_at IS NOT NULL OR _a.password_hash IS NULL
     OR (_purpose = 'signup' AND _a.email_confirmed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = _a.user_id) THEN
    RETURN;
  END IF;
  DELETE FROM qerp_identity.email_links l WHERE l.expires_at <= now();
  INSERT INTO qerp_identity.email_links (token_hash, user_id, purpose, expires_at)
  VALUES (_token_hash, _a.user_id, _purpose, now() + make_interval(mins => greatest(_minutes, 1)));
  IF _purpose = 'recovery' THEN
    INSERT INTO qerp_identity.events (user_id, email, event, ip) VALUES (_a.user_id, _a.email, 'recovery_requested', left(_ip, 64));
  END IF;
  RETURN QUERY SELECT _a.user_id, _a.email, qerp_identity.account_language(_a.user_id);
END;
$$;

-- Consomme un lien. NULL : inconnu, expiré, déjà utilisé, ou compte fermé entre-temps (même réponse). Un lien
-- « mot de passe oublié » ne confirme pas l'adresse ici, mais au choix du nouveau mot de passe : celui de l'inscription, peut-être posé par
-- un autre, vaudrait sinon entre les deux.
CREATE FUNCTION qerp_identity.email_link_use(_token_hash text, _purpose text, _ip text, _user_agent text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _user uuid;
  _confirmed timestamptz;
BEGIN
  DELETE FROM qerp_identity.email_links l WHERE l.token_hash = _token_hash AND l.purpose = _purpose AND l.expires_at > now()
  RETURNING l.user_id INTO _user;
  IF _user IS NULL THEN RETURN NULL; END IF;
  SELECT a.email_confirmed_at INTO _confirmed FROM qerp_identity.accounts a
   WHERE a.user_id = _user AND a.disabled_at IS NULL AND a.password_hash IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = _user) THEN RETURN NULL; END IF;
  DELETE FROM qerp_identity.email_links l WHERE l.user_id = _user;
  IF _confirmed IS NULL AND _purpose = 'signup' THEN
    UPDATE qerp_identity.accounts a SET email_confirmed_at = now() WHERE a.user_id = _user;
    INSERT INTO qerp_identity.events (user_id, event, ip, user_agent) VALUES (_user, 'email_confirmed', left(_ip, 64), left(_user_agent, 300));
  END IF;
  IF _purpose = 'recovery' THEN
    INSERT INTO qerp_identity.events (user_id, event, ip, user_agent) VALUES (_user, 'recovery_used', left(_ip, 64), left(_user_agent, 300));
  END IF;
  RETURN _user;
END;
$$;

-- Compte à confirmer par ce lien, avec l'empreinte du mot de passe choisi à l'inscription : le lien seul ne suffit pas.
CREATE FUNCTION qerp_identity.email_link_signup(_token_hash text)
RETURNS TABLE (user_id uuid, email text, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.user_id, a.email, a.password_hash FROM qerp_identity.email_links l JOIN qerp_identity.accounts a ON a.user_id = l.user_id
   WHERE l.token_hash = _token_hash AND l.purpose = 'signup' AND l.expires_at > now() AND a.password_hash IS NOT NULL
$$;

CREATE FUNCTION qerp_identity.session_start_recovery(_session_id uuid, _minutes integer)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE qerp_identity.sessions s SET recovery_until = now() + make_interval(mins => greatest(_minutes, 1)) WHERE s.id = _session_id
$$;

CREATE FUNCTION qerp_identity.session_recovery(_session_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM qerp_identity.sessions s WHERE s.id = _session_id AND s.recovery_until IS NOT NULL)
$$;

-- Cette session s'éteint à l'heure dite, jeton d'accès compris, et ne se renouvelle pas au-delà.
SELECT qerp_module_internal.patch_function('qerp_identity.session_active(uuid,uuid)'::regprocedure,
  's.revoked_at IS NULL', 's.revoked_at IS NULL AND (s.recovery_until IS NULL OR s.recovery_until > now())');
SELECT qerp_module_internal.patch_function('qerp_identity.session_refresh(text,text,timestamptz,integer)'::regprocedure,
  '_t.expires_at <= now() OR', '_t.expires_at <= now() OR _s.recovery_until <= now() OR');

-- Nouveau mot de passe : la session de récupération redevient ordinaire, et les liens encore en circulation ne valent plus rien.
SELECT qerp_module_internal.patch_function('qerp_identity.account_set_password(uuid,text,uuid)'::regprocedure,
  'AND id IS DISTINCT FROM _keep_session;',
  'AND id IS DISTINCT FROM _keep_session;
  UPDATE qerp_identity.accounts SET email_confirmed_at = now() WHERE user_id = _user_id AND email_confirmed_at IS NULL
    AND EXISTS (SELECT 1 FROM qerp_identity.sessions s WHERE s.id = _keep_session AND s.user_id = _user_id AND s.recovery_until IS NOT NULL);
  IF FOUND THEN
    INSERT INTO qerp_identity.events (user_id, event) VALUES (_user_id, ''email_confirmed'');
  END IF;
  UPDATE qerp_identity.sessions SET recovery_until = NULL WHERE id = _keep_session AND user_id = _user_id;
  DELETE FROM qerp_identity.email_links WHERE user_id = _user_id;');
SELECT qerp_module_internal.patch_function('qerp_identity.account_admin_reset(uuid,uuid,text)'::regprocedure,
  'WHERE user_id = _target AND revoked_at IS NULL;',
  'WHERE user_id = _target AND revoked_at IS NULL;
  DELETE FROM qerp_identity.email_links WHERE user_id = _target;');

-- ─── Inscription ────────────────────────────────────────────────────────────────────────────────────────────
-- « created » : compte prêt ; « pending » : compte en attente de confirmation ; « exists » : adresse déjà prise.
CREATE FUNCTION qerp_identity.account_signup(_user_id uuid, _email text, _password_hash text, _full_name text, _language text, _confirm boolean)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _a qerp_identity.accounts%ROWTYPE;
BEGIN
  SELECT a.* INTO _a FROM qerp_identity.accounts a WHERE a.email = lower(btrim(_email)) FOR UPDATE;
  IF FOUND THEN
    -- Un compte rattaché à une société (repris du nuage, par exemple) ne change jamais de mot de passe par une inscription.
    IF NOT _confirm OR _a.email_confirmed_at IS NOT NULL OR _a.disabled_at IS NOT NULL OR _a.password_hash IS NULL
       OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _a.user_id AND p.tenant_id IS NOT NULL) THEN
      RETURN 'exists';
    END IF;
    UPDATE qerp_identity.accounts a SET password_hash = _password_hash, password_changed_at = now() WHERE a.user_id = _a.user_id;
    UPDATE public.profiles p SET full_name = NULLIF(btrim(_full_name), '') WHERE p.id = _a.user_id;
    -- L'ancien lien confirmerait l'adresse pour un mot de passe que son destinataire n'a pas choisi.
    DELETE FROM qerp_identity.email_links l WHERE l.user_id = _a.user_id;
    RETURN 'pending';
  END IF;
  PERFORM qerp_identity.account_create(_user_id, _email, _password_hash, _full_name);
  UPDATE public.profiles p SET language = l.code FROM public.languages l
   WHERE p.id = _user_id AND l.code = _language AND l.is_active AND p.language IS NULL;
  IF NOT _confirm THEN RETURN 'created'; END IF;
  UPDATE qerp_identity.accounts a SET email_confirmed_at = NULL WHERE a.user_id = _user_id;
  RETURN 'pending';
END;
$$;

-- Mise en service : le tout premier compte n'attend pas un courriel, que l'installation ne sait peut-être pas encore envoyer.
CREATE FUNCTION qerp_identity.first_account()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM qerp_identity.accounts)
$$;

-- ─── Droits ─────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON ALL TABLES IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM PUBLIC;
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
    GRANT EXECUTE ON FUNCTION qerp_identity.email_link_create(text, text, text, integer, text), qerp_identity.email_link_use(text, text, text, text),
      qerp_identity.session_start_recovery(uuid, integer), qerp_identity.email_link_signup(text), qerp_identity.session_recovery(uuid), qerp_identity.account_language(uuid),
      qerp_identity.account_signup(uuid, text, text, text, text, boolean), qerp_identity.first_account() TO qerp_api;
  END IF;
END;
$$;
