-- V700 — Accès, lot A : mot de passe provisoire à remplacer, inscription sur invitation.
--
-- 1. Un mot de passe fixé par un administrateur est provisoire : le compte porte must_change_password jusqu'à ce que
--    son titulaire en choisisse un autre. L'API refuse toute donnée à une session ouverte dans cet état.
-- 2. Quand l'inscription libre est fermée (réglage de l'installation), un compte se crée seulement avec un code
--    d'invitation valable (V31), ou s'il est le premier de l'installation (mise en service). Le code n'est pas
--    consommé ici : il l'est par join_tenant, qui fixe la société et le rôle.
-- Références : OWASP ASVS v4 (2.1.12, 2.3.1), NIST SP 800-63B-4.
--
-- Dans le nuage (Supabase), qerp_identity reste vide et inutilisé : la migration jumelle garde les bases identiques.

ALTER TABLE qerp_identity.accounts ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

DROP FUNCTION qerp_identity.account_get(uuid);
CREATE FUNCTION qerp_identity.account_get(_user_id uuid)
RETURNS TABLE (user_id uuid, email text, email_confirmed_at timestamptz, created_at timestamptz, last_sign_in_at timestamptz,
  full_name text, must_change_password boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.user_id, a.email, a.email_confirmed_at, a.created_at, a.last_sign_in_at, p.full_name, a.must_change_password
    FROM qerp_identity.accounts a LEFT JOIN public.profiles p ON p.id = a.user_id WHERE a.user_id = _user_id
$$;

CREATE OR REPLACE FUNCTION qerp_identity.account_set_password(_user_id uuid, _password_hash text, _keep_session uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE qerp_identity.accounts SET password_hash = _password_hash, password_changed_at = now(), failed_attempts = 0, locked_until = NULL,
         must_change_password = false
   WHERE user_id = _user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compte introuvable' USING ERRCODE = '42501';
  END IF;
  UPDATE qerp_identity.sessions SET revoked_at = now(), revoked_reason = 'password_changed'
   WHERE user_id = _user_id AND revoked_at IS NULL AND id IS DISTINCT FROM _keep_session;
  INSERT INTO qerp_identity.events (user_id, event) VALUES (_user_id, 'password_changed');
END;
$$;

CREATE OR REPLACE FUNCTION qerp_identity.account_admin_reset(_actor uuid, _target uuid, _password_hash text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(_actor);
BEGIN
  IF _tenant IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.user_role_assignments ura JOIN public.erp_roles r ON r.id = ura.role_id
        WHERE ura.user_id = _actor AND ura.tenant_id = _tenant AND r.tenant_id = _tenant AND r.code = 'admin') THEN
    RAISE EXCEPTION 'Réservé à un administrateur de la société' USING ERRCODE = '42501';
  END IF;
  IF _actor = _target THEN
    RAISE EXCEPTION 'Changez votre propre mot de passe depuis votre menu utilisateur' USING ERRCODE = '22023';
  END IF;
  IF public.get_user_tenant_id(_target) IS DISTINCT FROM _tenant THEN
    RAISE EXCEPTION 'Ce membre n''appartient pas à votre société' USING ERRCODE = '42501';
  END IF;
  UPDATE qerp_identity.accounts SET password_hash = _password_hash, password_changed_at = now(), failed_attempts = 0, locked_until = NULL,
         must_change_password = true
   WHERE user_id = _target;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ce membre n''a pas de compte sur site' USING ERRCODE = '22023';
  END IF;
  UPDATE qerp_identity.sessions SET revoked_at = now(), revoked_reason = 'admin_reset' WHERE user_id = _target AND revoked_at IS NULL;
  INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (_target, 'admin_reset', 'par ' || _actor::text);
END;
$$;

-- Inscription fermée : premier compte de l'installation, ou code d'invitation valable.
CREATE FUNCTION qerp_identity.signup_allowed(_code text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM qerp_identity.accounts)
      OR EXISTS (SELECT 1 FROM public.tenant_invitations i
                  WHERE i.code = upper(btrim(_code)) AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now())
$$;

REVOKE ALL ON FUNCTION qerp_identity.account_get(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION qerp_identity.signup_allowed(text) FROM PUBLIC;

DO $$
DECLARE
  _r text;
BEGIN
  FOREACH _r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION qerp_identity.account_get(uuid), qerp_identity.signup_allowed(text) FROM %I', _r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'qerp_api') THEN
    GRANT EXECUTE ON FUNCTION qerp_identity.account_get(uuid), qerp_identity.signup_allowed(text) TO qerp_api;
  END IF;
END;
$$;
