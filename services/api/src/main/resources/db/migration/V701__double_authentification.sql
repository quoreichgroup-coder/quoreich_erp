-- V701 — Accès, lot B : double authentification (application d'authentification, codes de secours).
--
-- 1. Un point de contrôle unique : get_user_tenant_id, que lisent toutes les politiques et toutes les fonctions métier,
--    ne rend plus la société d'une session ouverte par le seul mot de passe quand un second facteur est dû. Tout échoue
--    alors fermé (aucune ligne, aucun droit), quel que soit le chemin : écran, API de données, API Java, temps réel.
-- 2. Le second facteur est dû si le compte en a un, ou si la politique de la société l'exige : 'privileged' (défaut :
--    administrateurs et titulaires d'un droit sensible, délégation d'approbation comprise), 'everyone' ou 'off'.
-- 3. Les facteurs vivent dans auth.mfa_factors, comme chez Supabase ; sur site cette table est créée ici et le secret
--    (chiffré par l'API) reste dans le schéma fermé qerp_identity.
-- 4. Codes de secours à usage unique et retrait par un administrateur : mêmes fonctions dans les deux modes.
--
-- Une session sans niveau d'authentification (« aal » absent du jeton) est interne au serveur (tâches planifiées) ou
-- vient d'une installation où la double authentification est désactivée : le contrôle ne s'y applique pas.
-- Références : OWASP ASVS v4 (2.7, 2.8, 2.6), NIST SP 800-63B-4 (AAL2, codes de secours), RFC 6238 §5.2.

-- ─── 1. Droits sensibles et réglage de la société ───────────────────────────────────────────────────────────
ALTER TABLE public.erp_permission_catalog ADD COLUMN requires_mfa boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.erp_permission_catalog.requires_mfa IS
  'Droit sensible : son titulaire doit un second facteur quand la société applique la politique « privileged » (V701).';

INSERT INTO public.erp_permission_catalog (code, module, action, label) VALUES
  ('security.settings', 'security', 'settings', 'Paramétrer la sécurité des accès (double authentification)');
INSERT INTO public.erp_system_role_permissions (role_code, permission_code) VALUES ('admin', 'security.settings');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, 'security.settings' FROM public.erp_roles r WHERE r.is_system AND r.code = 'admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

UPDATE public.erp_permission_catalog SET requires_mfa = true
 WHERE module = 'treasury' OR code ~ 'approve'
    OR code IN ('security.settings', 'ap.pay', 'ap.refund', 'ap.reverse_payment', 'ar.refund', 'expenses.pay',
      'suppliers.verify_bank', 'suppliers.view_bank', 'hr.payroll_payment', 'hr.execute_payroll', 'hr.manage_bank_details',
      'hr.payroll_rules_validate', 'accounting.import_validate', 'accounting.mapping_validate', 'periods.reopen',
      'periods.reopen_year', 'procurement.rfq_award', 'budget.override', 'sales.credit_override', 'capabilities.decide',
      'backups.run', 'backups.load');

CREATE TABLE qerp_identity.tenant_security (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants (id) ON DELETE CASCADE,
  mfa_policy text NOT NULL DEFAULT 'privileged' CHECK (mfa_policy IN ('off', 'privileged', 'everyone')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

-- ─── 2. Facteurs, codes de secours, sessions ────────────────────────────────────────────────────────────────
-- Sur site seulement : dans le nuage la table existe déjà et appartient au serveur d'identité.
DO $$
BEGIN
  IF to_regclass('auth.mfa_factors') IS NULL THEN
    CREATE TABLE auth.mfa_factors (
      id uuid PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
      friendly_name text,
      factor_type text NOT NULL CHECK (factor_type = 'totp'),
      status text NOT NULL CHECK (status IN ('unverified', 'verified')),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX mfa_factors_user_id_idx ON auth.mfa_factors (user_id);
    ALTER TABLE auth.mfa_factors ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON auth.mfa_factors FROM PUBLIC;
  END IF;
END;
$$;

-- Sur site : secret chiffré par l'API, et dernier intervalle de 30 s accepté (un code ne sert qu'une fois).
CREATE TABLE qerp_identity.mfa_secrets (
  factor_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  secret_enc text NOT NULL,
  last_step bigint NOT NULL DEFAULT 0,
  -- Échecs consécutifs, gardés au redémarrage : au-delà du seuil, l'application ne suffit plus (NIST SP 800-63B §5.2.2).
  failures integer NOT NULL DEFAULT 0
);
CREATE INDEX mfa_secrets_user_idx ON qerp_identity.mfa_secrets (user_id);

CREATE TABLE qerp_identity.mfa_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factor_id uuid NOT NULL REFERENCES qerp_identity.mfa_secrets (factor_id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES qerp_identity.sessions (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX mfa_challenges_factor_idx ON qerp_identity.mfa_challenges (factor_id);
CREATE INDEX mfa_challenges_session_idx ON qerp_identity.mfa_challenges (session_id);

ALTER TABLE qerp_identity.sessions ADD COLUMN mfa_at timestamptz;

-- Empreinte seulement : les codes ne sont montrés qu'à leur création (80 bits d'aléa chacun).
CREATE TABLE qerp_identity.mfa_recovery_codes (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  PRIMARY KEY (user_id, code_hash)
);

-- Sessions ouvertes avec un code de secours (identifiant de session du jeton, dans les deux modes).
CREATE TABLE qerp_identity.mfa_recovered_sessions (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mfa_recovered_sessions_user_idx ON qerp_identity.mfa_recovered_sessions (user_id);

ALTER TABLE qerp_identity.tenant_security ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.mfa_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.mfa_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.mfa_recovered_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE qerp_identity.events DROP CONSTRAINT events_event_check;
ALTER TABLE qerp_identity.events ADD CONSTRAINT events_event_check CHECK (event IN ('signup', 'login', 'login_failed',
  'login_locked', 'login_unknown', 'login_disabled', 'refresh_reuse', 'logout', 'password_changed', 'admin_reset',
  'mfa_enrolled', 'mfa_verified', 'mfa_failed', 'mfa_codes_created', 'mfa_code_used', 'mfa_code_failed', 'mfa_removed',
  'mfa_admin_reset', 'mfa_policy'));

-- ─── 3. Contrôle ────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_identity.mfa_has_factor(_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = _user_id AND f.status::text = 'verified')
$$;

-- Lit profiles et les rôles directement : passer par has_permission rappellerait ce contrôle.
CREATE FUNCTION qerp_identity.mfa_required(_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT CASE COALESCE(s.mfa_policy, 'privileged')
      WHEN 'off' THEN false
      WHEN 'everyone' THEN true
      ELSE EXISTS (
          SELECT 1 FROM public.user_role_assignments a
            JOIN public.erp_roles r ON r.id = a.role_id AND r.tenant_id = a.tenant_id
           WHERE a.user_id = _user_id AND a.tenant_id = p.tenant_id
             AND (r.code = 'admin' OR (NOT r.needs_review AND EXISTS (
                   SELECT 1 FROM public.erp_role_permissions rp
                     JOIN public.erp_permission_catalog c ON c.code = rp.permission_code
                    WHERE rp.role_id = r.id AND c.requires_mfa))))
        OR EXISTS (
          SELECT 1 FROM public.approval_delegations d
           WHERE d.tenant_id = p.tenant_id AND d.delegate_id = _user_id AND d.revoked_at IS NULL
             AND CURRENT_DATE BETWEEN d.valid_from AND d.valid_to)
      END
      FROM public.profiles p LEFT JOIN qerp_identity.tenant_security s ON s.tenant_id = p.tenant_id
     WHERE p.id = _user_id AND p.tenant_id IS NOT NULL), false)
$$;

-- Vrai quand la session en cours doit encore un second facteur.
CREATE FUNCTION qerp_identity.mfa_blocked()
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _aal text := auth.jwt() ->> 'aal';
  _user uuid;
BEGIN
  IF _aal IS NULL OR _aal = 'aal2' THEN RETURN false; END IF;
  _user := auth.uid();
  IF _user IS NULL THEN RETURN false; END IF;
  IF NOT qerp_identity.mfa_has_factor(_user) AND NOT qerp_identity.mfa_required(_user) THEN RETURN false; END IF;
  RETURN NOT EXISTS (SELECT 1 FROM qerp_identity.mfa_recovered_sessions r
                      WHERE r.session_id::text = auth.jwt() ->> 'session_id' AND r.user_id = _user
                        AND r.created_at > now() - interval '12 hours');
END;
$$;

-- Second facteur prouvé il y a moins de dix minutes : exigé pour toucher au second facteur lui-même, qu'une session laissée
-- ouverte ne doit pas permettre de remplacer. Nuage : preuve datée dans le jeton ; sur site : dans la session.
CREATE FUNCTION qerp_identity.mfa_fresh()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE jsonb_typeof(auth.jwt() -> 'amr') WHEN 'array' THEN auth.jwt() -> 'amr' ELSE '[]' END) m
                  WHERE m ->> 'method' IN ('totp', 'mfa/totp') AND to_timestamp((m ->> 'timestamp')::bigint) > now() - interval '10 minutes')
      OR EXISTS (SELECT 1 FROM qerp_identity.sessions s
                  WHERE s.id::text = auth.jwt() ->> 'session_id' AND s.user_id = auth.uid() AND s.mfa_at > now() - interval '10 minutes')
      OR EXISTS (SELECT 1 FROM qerp_identity.mfa_recovered_sessions r
                  WHERE r.session_id::text = auth.jwt() ->> 'session_id' AND r.user_id = auth.uid() AND r.created_at > now() - interval '10 minutes')
$$;

-- Le contrôle ne porte que sur l'appelant : la société d'un autre membre (destinataire, délégant) reste lisible par le code.
CREATE OR REPLACE FUNCTION public.get_user_tenant_id(_user_id uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT tenant_id FROM public.profiles
   WHERE id = _user_id
     AND CASE WHEN _user_id = auth.uid() THEN NOT qerp_identity.mfa_blocked() ELSE true END
$$;

-- Fonctions qui lisaient la société de l'appelant sans passer par get_user_tenant_id.
CREATE OR REPLACE FUNCTION public.get_accessible_tenants()
 RETURNS TABLE(id uuid, name text, currency text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT DISTINCT t.id, t.name, t.currency
  FROM public.tenants t
  WHERE NOT (SELECT qerp_identity.mfa_blocked()) AND t.id IN (
    SELECT tenant_id FROM public.user_role_assignments WHERE user_id = auth.uid()
    UNION
    SELECT tenant_id FROM public.profiles WHERE id = auth.uid()
  )
  ORDER BY t.name;
$function$;

DO $$
DECLARE
  _f record;
  _old text;
  _new text;
BEGIN
  FOR _f IN SELECT * FROM (VALUES
      ('public.inventory_catalog(text,jsonb)', 'FROM public.profiles p WHERE p.id=auth.uid() FOR SHARE'),
      ('public.inventory_equipment(text,jsonb)', 'FROM public.profiles p WHERE p.id=actor FOR SHARE'),
      ('public.maintenance(text,jsonb)', 'FROM public.profiles p WHERE p.id=_actor FOR SHARE'),
      ('qerp_module_internal.replenishment_tenant()', 'FROM public.profiles p WHERE p.id=auth.uid() FOR SHARE')) AS v(name, lookup)
  LOOP
    _old := pg_get_functiondef(_f.name::regprocedure);
    _new := replace(_old, _f.lookup, replace(_f.lookup, ' FOR SHARE', ' AND NOT qerp_identity.mfa_blocked() FOR SHARE'));
    IF _new = _old THEN
      RAISE EXCEPTION 'V701 : lecture de la société introuvable dans %', _f.name;
    END IF;
    EXECUTE _new;
  END LOOP;
END;
$$;

-- ─── 4. Fonctions de l'utilisateur ──────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mfa_status()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'enabled', auth.jwt() ->> 'aal' IS NOT NULL,
    'enrolled', qerp_identity.mfa_has_factor(auth.uid()),
    'required', qerp_identity.mfa_required(auth.uid()),
    'blocked', qerp_identity.mfa_blocked(),
    'fresh', qerp_identity.mfa_fresh(),
    'factor_id', (SELECT f.id FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status::text = 'verified'
                   ORDER BY f.created_at DESC LIMIT 1),
    'codes_left', (SELECT count(*) FROM qerp_identity.mfa_recovery_codes c WHERE c.user_id = auth.uid() AND c.used_at IS NULL))
$$;

-- Dix codes neufs ; les précédents ne valent plus rien.
CREATE FUNCTION public.mfa_generate_recovery_codes()
RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _user uuid := auth.uid();
  _alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  _codes text[] := '{}';
  _bytes bytea;
  _code text;
BEGIN
  IF _user IS NULL OR qerp_identity.mfa_blocked() OR NOT qerp_identity.mfa_has_factor(_user) THEN
    RAISE EXCEPTION 'Activez d''abord la double authentification' USING ERRCODE = '42501';
  END IF;
  IF NOT qerp_identity.mfa_fresh() THEN
    RAISE EXCEPTION 'Confirmez d''abord votre identité avec un code' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.mfa:' || _user::text, 0));
  DELETE FROM qerp_identity.mfa_recovery_codes WHERE user_id = _user;
  -- Des codes peut-être volés : les autres sessions qu'ils ont ouvertes redemandent une preuve.
  DELETE FROM qerp_identity.mfa_recovered_sessions WHERE user_id = _user AND session_id::text IS DISTINCT FROM auth.jwt() ->> 'session_id';
  FOR _i IN 1..10 LOOP
    -- gen_random_uuid tire son aléa du générateur cryptographique de PostgreSQL ; 16 caractères parmi 32 = 80 bits.
    _bytes := sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8'));
    SELECT string_agg(substr(_alphabet, 1 + get_byte(_bytes, g) % 32, 1), '' ORDER BY g) INTO _code FROM generate_series(0, 15) g;
    INSERT INTO qerp_identity.mfa_recovery_codes (user_id, code_hash)
    VALUES (_user, encode(sha256(convert_to(_user::text || _code, 'UTF8')), 'hex'));
    _codes := _codes || regexp_replace(_code, '(.{4})(.{4})(.{4})(.{4})', '\1-\2-\3-\4');
  END LOOP;
  INSERT INTO qerp_identity.events (user_id, event) VALUES (_user, 'mfa_codes_created');
  RETURN _codes;
END;
$$;

-- Ouvre la session en cours avec un code de secours. Rend faux (sans exception, pour garder la trace) si le code est refusé.
CREATE FUNCTION public.mfa_use_recovery_code(_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _user uuid := auth.uid();
  _session uuid := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
BEGIN
  IF _user IS NULL OR _session IS NULL THEN
    RAISE EXCEPTION 'Connexion requise' USING ERRCODE = '42501';
  END IF;
  UPDATE qerp_identity.mfa_recovery_codes SET used_at = now()
   WHERE user_id = _user AND used_at IS NULL
     AND code_hash = encode(sha256(convert_to(_user::text || upper(regexp_replace(COALESCE(left(_code, 100), ''), '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex');
  IF NOT FOUND THEN
    INSERT INTO qerp_identity.events (user_id, event) VALUES (_user, 'mfa_code_failed');
    RETURN false;
  END IF;
  INSERT INTO qerp_identity.mfa_recovered_sessions (session_id, user_id) VALUES (_session, _user)
  ON CONFLICT (session_id) DO UPDATE SET created_at = now();
  INSERT INTO qerp_identity.events (user_id, event) VALUES (_user, 'mfa_code_used');
  RETURN true;
END;
$$;

-- Retire les applications et les codes d'un compte ; ferme ses sessions, sauf _keep_session qui revient au premier niveau.
CREATE FUNCTION qerp_identity.mfa_clear(_user_id uuid, _keep_session uuid, _reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM auth.mfa_factors WHERE user_id = _user_id;
  DELETE FROM qerp_identity.mfa_secrets WHERE user_id = _user_id;
  DELETE FROM qerp_identity.mfa_recovery_codes WHERE user_id = _user_id;
  DELETE FROM qerp_identity.mfa_recovered_sessions WHERE user_id = _user_id;
  UPDATE qerp_identity.sessions SET mfa_at = NULL WHERE user_id = _user_id;
  UPDATE qerp_identity.sessions SET revoked_at = now(), revoked_reason = _reason
   WHERE user_id = _user_id AND revoked_at IS NULL AND id IS DISTINCT FROM _keep_session;
  -- Dans le nuage, les sessions sont celles du serveur d'identité ; le niveau d'une session y découle de ses preuves.
  IF to_regclass('auth.mfa_amr_claims') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.sessions WHERE user_id = $1 AND id IS DISTINCT FROM $2' USING _user_id, _keep_session;
    EXECUTE 'DELETE FROM auth.mfa_amr_claims WHERE session_id = $1 AND authentication_method LIKE ''%totp''' USING _keep_session;
    EXECUTE 'UPDATE auth.sessions SET aal = ''aal1'', factor_id = NULL WHERE id = $1' USING _keep_session;
  END IF;
END;
$$;

-- Retrait par l'intéressé (changement de téléphone) : seulement juste après avoir prouvé son second facteur.
CREATE FUNCTION public.mfa_disable()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR qerp_identity.mfa_blocked() OR NOT qerp_identity.mfa_fresh() THEN
    RAISE EXCEPTION 'Confirmez d''abord votre identité avec un code' USING ERRCODE = '42501';
  END IF;
  PERFORM qerp_identity.mfa_clear(auth.uid(), NULLIF(auth.jwt() ->> 'session_id', '')::uuid, 'logout_global');
  INSERT INTO qerp_identity.events (user_id, event) VALUES (auth.uid(), 'mfa_removed');
END;
$$;

-- Téléphone et codes perdus : un administrateur de la société retire le second facteur d'un AUTRE membre et ferme ses sessions.
CREATE FUNCTION public.mfa_admin_reset(_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR public.is_tenant_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Réservé à un administrateur de la société' USING ERRCODE = '42501';
  END IF;
  IF _user_id = auth.uid() THEN
    RAISE EXCEPTION 'Remplacez votre propre application depuis la page Sécurité du compte' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Ce membre n''appartient pas à votre société' USING ERRCODE = '42501';
  END IF;
  PERFORM qerp_identity.mfa_clear(_user_id, NULL, 'admin_reset');
  INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (_user_id, 'mfa_admin_reset', 'par ' || auth.uid()::text);
END;
$$;

-- ─── 5. Réglage de la société ───────────────────────────────────────────────────────────────────────────────
-- Politique, et état de chaque membre (administrateur ou droit security.settings).
CREATE FUNCTION public.security_settings()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT (public.has_permission(auth.uid(), 'security.settings') OR public.is_tenant_admin()) THEN
    RAISE EXCEPTION 'Droit requis : Paramétrer la sécurité des accès' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'enabled', auth.jwt() ->> 'aal' IS NOT NULL,
    'mfa_policy', COALESCE((SELECT s.mfa_policy FROM qerp_identity.tenant_security s WHERE s.tenant_id = _tenant), 'privileged'),
    'members', (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', p.id, 'full_name', p.full_name,
        'enrolled', qerp_identity.mfa_has_factor(p.id), 'required', qerp_identity.mfa_required(p.id)) ORDER BY p.full_name, p.id), '[]')
      FROM public.profiles p WHERE p.tenant_id = _tenant));
END;
$$;

CREATE FUNCTION public.set_mfa_policy(_policy text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR public.has_permission(auth.uid(), 'security.settings') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : Paramétrer la sécurité des accès' USING ERRCODE = '42501';
  END IF;
  IF _policy IS NULL OR _policy NOT IN ('off', 'privileged', 'everyone') THEN
    RAISE EXCEPTION 'Politique inconnue' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy, updated_by) VALUES (_tenant, _policy, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET mfa_policy = EXCLUDED.mfa_policy, updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (auth.uid(), 'mfa_policy', _policy);
END;
$$;

-- ─── 6. Serveur d'identité sur site (API Java) ──────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_identity.mfa_factors(_user_id uuid)
RETURNS TABLE (id uuid, friendly_name text, factor_type text, status text, created_at timestamptz, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT f.id, f.friendly_name, f.factor_type::text, f.status::text, f.created_at, f.updated_at
    FROM auth.mfa_factors f WHERE f.user_id = _user_id ORDER BY f.created_at
$$;

-- Une seule application par compte : en enregistrer une autre passe par mfa_disable. Un essai abandonné est remplacé.
CREATE FUNCTION qerp_identity.mfa_enroll(_user_id uuid, _factor_id uuid, _name text, _secret_enc text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.mfa:' || _user_id::text, 0));
  IF qerp_identity.mfa_has_factor(_user_id) THEN
    RAISE EXCEPTION 'Une application est déjà enregistrée' USING ERRCODE = '23505';
  END IF;
  DELETE FROM auth.mfa_factors WHERE user_id = _user_id;
  DELETE FROM qerp_identity.mfa_secrets WHERE user_id = _user_id;
  INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status) VALUES (_factor_id, _user_id, left(_name, 100), 'totp', 'unverified');
  INSERT INTO qerp_identity.mfa_secrets (factor_id, user_id, secret_enc) VALUES (_factor_id, _user_id, _secret_enc);
END;
$$;

CREATE FUNCTION qerp_identity.mfa_challenge(_user_id uuid, _session_id uuid, _factor_id uuid)
RETURNS TABLE (id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  DELETE FROM qerp_identity.mfa_challenges c WHERE c.factor_id = _factor_id AND c.expires_at < now();
  RETURN QUERY INSERT INTO qerp_identity.mfa_challenges (factor_id, session_id, expires_at)
    SELECT s.factor_id, _session_id, now() + interval '5 minutes' FROM qerp_identity.mfa_secrets s
     WHERE s.factor_id = _factor_id AND s.user_id = _user_id
    RETURNING id, expires_at;
END;
$$;

CREATE FUNCTION qerp_identity.mfa_secret(_user_id uuid, _factor_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.secret_enc FROM qerp_identity.mfa_secrets s WHERE s.factor_id = _factor_id AND s.user_id = _user_id
$$;

CREATE FUNCTION qerp_identity.mfa_failures(_user_id uuid, _factor_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.failures FROM qerp_identity.mfa_secrets s WHERE s.factor_id = _factor_id AND s.user_id = _user_id
$$;

CREATE FUNCTION qerp_identity.mfa_failed(_user_id uuid, _factor_id uuid, _ip text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE qerp_identity.mfa_secrets SET failures = failures + 1 WHERE factor_id = _factor_id AND user_id = _user_id;
  INSERT INTO qerp_identity.events (user_id, event, ip) VALUES (_user_id, 'mfa_failed', left(_ip, 64))
$$;

-- L'API a reconnu le code de l'intervalle _step. Accepté si la demande est ouverte pour cette session et si cet intervalle
-- n'a jamais servi (RFC 6238 §5.2) ; la session passe alors au second niveau et reçoit un nouveau jeton de renouvellement.
CREATE FUNCTION qerp_identity.mfa_accept(_user_id uuid, _session_id uuid, _factor_id uuid, _challenge_id uuid, _step bigint,
  _token_hash text, _expires_at timestamptz, _ip text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _new boolean;
BEGIN
  UPDATE qerp_identity.mfa_challenges c SET used_at = now()
   WHERE c.id = _challenge_id AND c.factor_id = _factor_id AND c.session_id = _session_id AND c.used_at IS NULL AND c.expires_at > now();
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE qerp_identity.mfa_secrets s SET last_step = _step, failures = 0
   WHERE s.factor_id = _factor_id AND s.user_id = _user_id AND s.last_step < _step;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE auth.mfa_factors f SET status = 'verified', updated_at = now()
   WHERE f.id = _factor_id AND f.user_id = _user_id AND f.status::text = 'unverified';
  _new := FOUND;
  UPDATE qerp_identity.sessions s SET mfa_at = now() WHERE s.id = _session_id AND s.user_id = _user_id AND s.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session fermée' USING ERRCODE = '42501'; END IF;
  -- Un jeton de renouvellement émis avant le second facteur ne doit pas en profiter.
  UPDATE qerp_identity.refresh_tokens SET used_at = now() WHERE session_id = _session_id AND used_at IS NULL;
  INSERT INTO qerp_identity.refresh_tokens (token_hash, session_id, expires_at) VALUES (_token_hash, _session_id, _expires_at);
  INSERT INTO qerp_identity.events (user_id, event, ip) VALUES (_user_id, CASE WHEN _new THEN 'mfa_enrolled' ELSE 'mfa_verified' END, left(_ip, 64));
  RETURN true;
END;
$$;

-- Essai d'enregistrement abandonné : seul un facteur jamais confirmé se retire ainsi.
CREATE FUNCTION qerp_identity.mfa_discard(_user_id uuid, _factor_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM auth.mfa_factors f WHERE f.id = _factor_id AND f.user_id = _user_id AND f.status::text = 'unverified';
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM qerp_identity.mfa_secrets s WHERE s.factor_id = _factor_id AND s.user_id = _user_id;
  RETURN true;
END;
$$;

-- Second facteur déjà prouvé par cette session (gardé au renouvellement du jeton).
CREATE FUNCTION qerp_identity.session_mfa(_session_id uuid)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.mfa_at FROM qerp_identity.sessions s WHERE s.id = _session_id
$$;

-- ─── 7. Ses propres lignes ──────────────────────────────────────────────────────────────────────────────────
-- Profil et préférences ne dépendent pas de la société : même règle, sans quoi le mot de passe seul permettrait de les modifier.
CREATE POLICY "Second facteur donné" ON public.profiles AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.mfa_status() ->> 'blocked') = 'false');
CREATE POLICY "Second facteur donné" ON public.notification_preferences AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.mfa_status() ->> 'blocked') = 'false');

-- ─── 8. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON ALL TABLES IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mfa_status(), public.mfa_generate_recovery_codes(), public.mfa_use_recovery_code(text),
  public.mfa_disable(), public.mfa_admin_reset(uuid), public.security_settings(), public.set_mfa_policy(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mfa_status(), public.mfa_generate_recovery_codes(), public.mfa_use_recovery_code(text),
  public.mfa_disable(), public.mfa_admin_reset(uuid), public.security_settings(), public.set_mfa_policy(text) TO authenticated;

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
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA qerp_identity TO qerp_api;
    REVOKE EXECUTE ON FUNCTION qerp_identity.mfa_clear(uuid, uuid, text) FROM qerp_api;
  END IF;
END;
$$;
