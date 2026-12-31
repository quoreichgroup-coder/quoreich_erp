-- V702 — Accès, lot C : comptes désactivés, appareils connectés, inactivité, journal de sécurité.
--
-- 1. Un membre désactivé garde ses rôles et son historique, mais n'accède plus à rien, tout de suite, dans les deux modes : le
--    contrôle est au même endroit que le second facteur (get_user_tenant_id, par mfa_blocked).
-- 2. Chacun voit ses appareils connectés et les déconnecte à distance. Dans le nuage, un jeton encore valable d'une session
--    fermée est refusé aussi (jusqu'ici, il servait jusqu'à son expiration).
-- 3. Une session sans activité au-delà du délai de la société (30 minutes par défaut, désactivable) est refusée par la base :
--    fermer l'écran ne suffit pas à garder l'accès. L'écran se verrouille au même délai et garde la saisie en cours.
-- 4. Journal de sécurité de la société (connexions, échecs, second facteur, comptes) et alertes aux administrateurs.
--
-- Comme pour V701, l'inactivité ne s'applique pas à un jeton sans « aal » (tâches du serveur, installation où la double
-- authentification est éteinte : postes de développement). La désactivation d'un membre s'applique toujours.
-- Références : OWASP ASVS v4 (3.3.2, 3.3.3, 3.3.4, 7.1.3, 7.2.1), NIST SP 800-63B-4 (§5.2, réauthentification après inactivité),
-- Dynamics 365 Finance (délai d'inactivité réglable), SAP SU01 (verrou d'un utilisateur sans perte de ses rôles).

-- ─── 1. Droits et réglages ──────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog (code, module, action, label, requires_mfa) VALUES
  ('security.manage_members', 'security', 'manage_members', 'Désactiver un membre et déconnecter ses appareils', true),
  ('security.audit', 'security', 'audit', 'Lire le journal de sécurité des accès', false);
INSERT INTO public.erp_system_role_permissions (role_code, permission_code)
VALUES ('admin', 'security.manage_members'), ('admin', 'security.audit');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, c.code FROM public.erp_roles r CROSS JOIN (VALUES ('security.manage_members'), ('security.audit')) c(code)
 WHERE r.is_system AND r.code = 'admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

ALTER TABLE qerp_identity.tenant_security
  ADD COLUMN idle_minutes integer DEFAULT 30 CHECK (idle_minutes BETWEEN 5 AND 480),
  ADD COLUMN alerts_enabled boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN qerp_identity.tenant_security.idle_minutes IS 'Délai d''inactivité avant verrouillage ; NULL = jamais. Société sans ligne : 30.';

-- ─── 2. Membres désactivés, activité, appareils ─────────────────────────────────────────────────────────────
CREATE TABLE qerp_identity.suspended_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 300),
  -- Vrai si c'est cette désactivation qui a fermé la connexion : la réactivation ne lève pas un verrou posé par l'exploitant.
  login_closed boolean NOT NULL,
  suspended_at timestamptz NOT NULL DEFAULT now(),
  suspended_by uuid
);
CREATE INDEX suspended_members_tenant_idx ON qerp_identity.suspended_members (tenant_id);

CREATE TABLE qerp_identity.session_activity (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  last_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_activity_user_idx ON qerp_identity.session_activity (user_id);

ALTER TABLE qerp_identity.suspended_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_identity.session_activity ENABLE ROW LEVEL SECURITY;

ALTER TABLE qerp_identity.sessions ADD COLUMN ip text, ADD COLUMN user_agent text;
ALTER TABLE qerp_identity.sessions DROP CONSTRAINT sessions_revoked_reason_check;
ALTER TABLE qerp_identity.sessions ADD CONSTRAINT sessions_revoked_reason_check
  CHECK (revoked_reason IN ('logout', 'logout_global', 'password_changed', 'refresh_reuse', 'admin_reset', 'suspended'));

-- ─── 3. Journal ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE qerp_identity.events
  ADD COLUMN tenant_id uuid REFERENCES public.tenants (id) ON DELETE SET NULL,
  ADD COLUMN actor_id uuid,
  ADD COLUMN user_agent text;
CREATE INDEX events_tenant_idx ON qerp_identity.events (tenant_id, seq);
UPDATE qerp_identity.events e SET tenant_id = p.tenant_id FROM public.profiles p WHERE p.id = e.user_id AND p.tenant_id IS NOT NULL;

ALTER TABLE qerp_identity.events DROP CONSTRAINT events_event_check;
ALTER TABLE qerp_identity.events ADD CONSTRAINT events_event_check CHECK (event IN ('signup', 'login', 'login_failed',
  'login_locked', 'login_unknown', 'login_disabled', 'refresh_reuse', 'logout', 'password_changed', 'admin_reset',
  'mfa_enrolled', 'mfa_verified', 'mfa_failed', 'mfa_codes_created', 'mfa_code_used', 'mfa_code_failed', 'mfa_removed',
  'mfa_admin_reset', 'mfa_policy', 'member_suspended', 'member_reactivated', 'member_signed_out', 'idle_policy', 'alerts_policy'));

-- Société du moment, et auteur écrit « par <uuid> » par les fonctions antérieures.
CREATE FUNCTION qerp_identity.event_context()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  NEW.tenant_id := COALESCE(NEW.tenant_id, (SELECT p.tenant_id FROM public.profiles p WHERE p.id = NEW.user_id));
  IF NEW.actor_id IS NULL AND NEW.detail ~ '^par [0-9a-f]{8}-[0-9a-f-]{27}$' THEN
    NEW.actor_id := substr(NEW.detail, 5)::uuid;
    NEW.detail := NULL;
  END IF;
  RETURN NEW;
END;
$$;
UPDATE qerp_identity.events SET actor_id = substr(detail, 5)::uuid, detail = NULL WHERE detail ~ '^par [0-9a-f]{8}-[0-9a-f-]{27}$';
CREATE TRIGGER trg_event_context BEFORE INSERT ON qerp_identity.events
  FOR EACH ROW EXECUTE FUNCTION qerp_identity.event_context();

-- Un journal ne se réécrit pas, même par le code de la base ; seule la suppression d'une société détache ses lignes.
CREATE FUNCTION qerp_identity.event_frozen()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.tenant_id IS NULL AND to_jsonb(NEW) - 'tenant_id' = to_jsonb(OLD) - 'tenant_id' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Le journal de sécurité ne se modifie pas' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER trg_event_frozen BEFORE UPDATE OR DELETE ON qerp_identity.events
  FOR EACH ROW EXECUTE FUNCTION qerp_identity.event_frozen();

-- Alerte des administrateurs (cloche, module « Admin »), une par membre, par cause et par jour.
CREATE FUNCTION qerp_identity.event_alert()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _name text;
  _title text := CASE NEW.event
    WHEN 'login_locked' THEN 'Connexions bloquées après plusieurs échecs'
    WHEN 'refresh_reuse' THEN 'Session fermée par sécurité'
    WHEN 'mfa_admin_reset' THEN 'Double authentification réinitialisée'
    WHEN 'member_suspended' THEN 'Accès d''un membre désactivé'
    ELSE 'Règle de sécurité assouplie' END;
BEGIN
  -- L'arrêt des alertes en est toujours une : sinon il suffirait de commencer par là.
  IF NEW.tenant_id IS NULL
     OR NEW.event <> 'alerts_policy' AND COALESCE((SELECT NOT s.alerts_enabled FROM qerp_identity.tenant_security s WHERE s.tenant_id = NEW.tenant_id), false) THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), 'Membre sans nom') INTO _name FROM public.profiles p WHERE p.id = NEW.user_id;
  INSERT INTO public.erp_alerts (tenant_id, module, alert_type, severity, title, message, action_required, source_key, link, params)
  VALUES (NEW.tenant_id, 'Admin',
          CASE WHEN NEW.event IN ('mfa_policy', 'idle_policy', 'alerts_policy') THEN 'security_policy_relaxed' ELSE 'security_' || NEW.event END,
          CASE WHEN NEW.event IN ('login_locked', 'refresh_reuse') THEN 'critical' ELSE 'warning' END,
          _title, _name || ' : voir le journal de sécurité.', NEW.event IN ('login_locked', 'refresh_reuse'),
          'security-' || NEW.event || '-' || NEW.user_id || '-' || CURRENT_DATE, '/settings?tab=security', jsonb_build_object('name', _name))
  ON CONFLICT (tenant_id, source_key) WHERE source_key IS NOT NULL DO NOTHING;
  RETURN NULL;
END;
$$;
CREATE TRIGGER trg_event_alert AFTER INSERT ON qerp_identity.events
  FOR EACH ROW WHEN (NEW.user_id IS NOT NULL AND (NEW.event IN ('login_locked', 'refresh_reuse', 'mfa_admin_reset', 'member_suspended')
    OR (NEW.event IN ('mfa_policy', 'idle_policy', 'alerts_policy') AND NEW.detail = 'off')))
  EXECUTE FUNCTION qerp_identity.event_alert();

-- Nuage : le serveur d'identité ne passe pas par nos fonctions ; ses tables alimentent le journal. Les déclencheurs sont posés
-- par scripts/schema/supabase-platform.sql. Une erreur ici ne doit jamais empêcher une connexion.
CREATE FUNCTION qerp_identity.cloud_auth_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'sessions' THEN
    INSERT INTO qerp_identity.events (user_id, event, ip, user_agent)
    VALUES (NEW.user_id, CASE WHEN TG_OP = 'INSERT' THEN 'login' ELSE 'mfa_verified' END, host(NEW.ip), left(NEW.user_agent, 300));
  ELSIF TG_TABLE_NAME = 'users' THEN
    INSERT INTO qerp_identity.events (user_id, event) VALUES (NEW.id, 'password_changed');
  ELSE
    INSERT INTO qerp_identity.events (user_id, event) VALUES (NEW.user_id, 'mfa_enrolled');
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Journal de sécurité non écrit : %', SQLERRM;
  RETURN NULL;
END;
$$;

-- ─── 4. Contrôle ────────────────────────────────────────────────────────────────────────────────────────────
-- Pourquoi la session en cours est refusée, avant même la question du second facteur ; NULL si elle ne l'est pas.
CREATE FUNCTION qerp_identity.access_refusal()
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _user uuid := auth.uid();
  _claims jsonb;
  _session uuid;
  _since timestamptz;
  _revoked timestamptz;
  _limit integer;
BEGIN
  IF _user IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = _user) THEN RETURN 'suspended'; END IF;
  _claims := auth.jwt();
  IF COALESCE(_claims ->> 'session_id', '') !~ '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$' THEN RETURN NULL; END IF;
  _session := (_claims ->> 'session_id')::uuid;
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    SELECT s.created_at INTO _since FROM auth.sessions s WHERE s.id = _session AND s.user_id = _user;
    IF NOT FOUND THEN RETURN 'closed'; END IF;
  ELSE
    -- Sur site avec un émetteur externe, la session n'est pas connue ici : rien à contrôler.
    SELECT s.created_at, s.revoked_at INTO _since, _revoked FROM qerp_identity.sessions s WHERE s.id = _session AND s.user_id = _user;
    IF _revoked IS NOT NULL THEN RETURN 'closed'; END IF;
  END IF;
  IF _claims ->> 'aal' IS NULL THEN RETURN NULL; END IF;
  _limit := qerp_identity.idle_limit(_user);
  -- Deux minutes de plus que l'écran, qui ne signale l'activité qu'une fois par minute.
  IF _limit IS NOT NULL AND COALESCE((SELECT a.last_at FROM qerp_identity.session_activity a WHERE a.session_id = _session), _since)
       < now() - make_interval(mins => _limit + 2) THEN
    RETURN 'idle';
  END IF;
  RETURN NULL;
END;
$$;

-- Délai de la société du membre ; NULL = jamais, ou pas encore de société.
CREATE FUNCTION qerp_identity.idle_limit(_user_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE WHEN s.tenant_id IS NULL THEN 30 ELSE s.idle_minutes END
    FROM public.profiles p LEFT JOIN qerp_identity.tenant_security s ON s.tenant_id = p.tenant_id
   WHERE p.id = _user_id AND p.tenant_id IS NOT NULL
$$;

-- mfa_blocked est le point que lisent déjà get_user_tenant_id et les fonctions corrigées par V701 : il porte désormais tous
-- les refus d'accès. La seule question du second facteur devient mfa_due.
ALTER FUNCTION qerp_identity.mfa_blocked() RENAME TO mfa_due;
CREATE FUNCTION qerp_identity.mfa_blocked()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT qerp_identity.access_refusal() IS NOT NULL OR qerp_identity.mfa_due()
$$;
COMMENT ON FUNCTION qerp_identity.mfa_blocked() IS 'Session refusée : membre désactivé, session fermée, inactivité ou second facteur dû (V702).';

CREATE OR REPLACE FUNCTION public.mfa_status()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'enabled', auth.jwt() ->> 'aal' IS NOT NULL,
    'enrolled', qerp_identity.mfa_has_factor(auth.uid()),
    'required', qerp_identity.mfa_required(auth.uid()),
    'blocked', qerp_identity.mfa_blocked(),
    'refusal', qerp_identity.access_refusal(),
    'idle_minutes', CASE WHEN auth.jwt() ->> 'aal' IS NOT NULL THEN qerp_identity.idle_limit(auth.uid()) END,
    'fresh', qerp_identity.mfa_fresh(),
    'factor_id', (SELECT f.id FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status::text = 'verified'
                   ORDER BY f.created_at DESC LIMIT 1),
    'codes_left', (SELECT count(*) FROM qerp_identity.mfa_recovery_codes c WHERE c.user_id = auth.uid() AND c.used_at IS NULL))
$$;

-- Une société garde un administrateur ACTIF : un administrateur désactivé ne compte pas.
DO $$
BEGIN
  PERFORM qerp_module_internal.patch_function('public.guard_role_assignments()'::regprocedure,
    'IF _role.code = ''admin'' AND NOT EXISTS (',
    'IF _role.code = ''admin'' THEN PERFORM pg_advisory_xact_lock(hashtextextended(''qerp.membres:'' || OLD.tenant_id::text, 0)); END IF;
  IF _role.code = ''admin'' AND NOT EXISTS (');
  PERFORM qerp_module_internal.patch_function('public.guard_role_assignments()'::regprocedure,
    'a.user_id <> OLD.user_id)',
    'a.user_id <> OLD.user_id
         AND NOT EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = a.user_id))');
  -- Une analyse planifiée par un membre désactivé continue sous le nom d'un administrateur actif.
  PERFORM qerp_module_internal.patch_function('qerp_jobs.ai_claim_due_schedules(integer)'::regprocedure,
    'WHERE p.id = c.created_by AND p.tenant_id = c.tenant_id',
    'WHERE p.id = c.created_by AND p.tenant_id = c.tenant_id AND NOT EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = p.id)');
  PERFORM qerp_module_internal.patch_function('qerp_jobs.ai_claim_due_schedules(integer)'::regprocedure,
    'WHERE ura.tenant_id = c.tenant_id',
    'WHERE ura.tenant_id = c.tenant_id AND NOT EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = ura.user_id)');
  -- Même règle pour le calcul préventif de la maintenance et le suivi des conteneurs, qui agissent au nom d'un membre.
  PERFORM qerp_module_internal.patch_function('qerp_jobs.eam_scheduling_tick()'::regprocedure,
    'WHERE p.tenant_id = _t.id AND public.has_permission(p.id, ''maintenance.preventive'')',
    'WHERE p.tenant_id = _t.id AND public.has_permission(p.id, ''maintenance.preventive'')
         AND NOT EXISTS (SELECT 1 FROM qerp_identity.suspended_members x WHERE x.user_id = p.id)');
  PERFORM qerp_module_internal.patch_function('public.shipment_tracking_store(uuid,jsonb)'::regprocedure,
    'IF _t.requested_by IS NOT NULL THEN',
    'IF EXISTS (SELECT 1 FROM qerp_identity.suspended_members x WHERE x.user_id = _t.requested_by) THEN
    _t.requested_by := (SELECT p.id FROM public.profiles p WHERE p.tenant_id = _t.tenant_id AND public.has_permission(p.id, ''procurement.import'')
      AND NOT EXISTS (SELECT 1 FROM qerp_identity.suspended_members x WHERE x.user_id = p.id) ORDER BY p.id LIMIT 1);
  END IF;
  IF _t.requested_by IS NOT NULL THEN');
END;
$$;

-- V26 contrôlait l'ajout et le retrait d'une affectation, pas sa modification, qui contournait les deux règles.
CREATE FUNCTION public.guard_role_assignment_update() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  RAISE EXCEPTION 'Une affectation ne se modifie pas : retirez le rôle, puis affectez-en un autre' USING ERRCODE = '23514';
END; $$;
REVOKE ALL ON FUNCTION public.guard_role_assignment_update() FROM PUBLIC, anon;
CREATE TRIGGER trg_guard_role_assignment_update BEFORE UPDATE OF user_id, role_id, tenant_id ON public.user_role_assignments
  FOR EACH ROW WHEN ((OLD.user_id, OLD.role_id, OLD.tenant_id) IS DISTINCT FROM (NEW.user_id, NEW.role_id, NEW.tenant_id))
  EXECUTE FUNCTION public.guard_role_assignment_update();

-- Un code de secours ne ranime pas une session refusée, et ne remplit pas le journal d'une société quittée.
SELECT qerp_module_internal.patch_function('public.mfa_use_recovery_code(text)'::regprocedure,
  'IF _user IS NULL OR _session IS NULL THEN', 'IF _user IS NULL OR _session IS NULL OR qerp_identity.access_refusal() IS NOT NULL THEN');

-- Journal des rôles de notes de frais : seule politique qui cherchait la société sans passer par le contrôle commun.
ALTER POLICY expense_role_audit_select_tenant ON public.expense_role_audit
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));

-- ─── 5. Ses propres appareils ───────────────────────────────────────────────────────────────────────────────
-- Signale une activité de la personne. Une session déjà refusée ne se ranime pas : rend la raison du refus.
CREATE FUNCTION public.session_touch()
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _user uuid := auth.uid();
  _session uuid;
  _refusal text := qerp_identity.access_refusal();
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Connexion requise' USING ERRCODE = '42501'; END IF;
  _session := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  IF _refusal IS NOT NULL OR _session IS NULL THEN RETURN _refusal; END IF;
  INSERT INTO qerp_identity.session_activity (session_id, user_id) VALUES (_session, _user)
  ON CONFLICT (session_id) DO UPDATE SET last_at = now() WHERE session_activity.user_id = EXCLUDED.user_id;
  DELETE FROM qerp_identity.session_activity WHERE user_id = _user AND last_at < now() - interval '60 days';
  RETURN NULL;
END;
$$;

-- Sessions ouvertes d'un compte, dans les deux modes.
CREATE FUNCTION qerp_identity.open_sessions(_user_id uuid)
RETURNS TABLE (id uuid, created_at timestamptz, last_at timestamptz, ip text, user_agent text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    RETURN QUERY SELECT s.id, s.created_at, COALESCE(a.last_at, s.refreshed_at AT TIME ZONE 'UTC', s.created_at), host(s.ip), left(s.user_agent, 300)
      FROM auth.sessions s LEFT JOIN qerp_identity.session_activity a ON a.session_id = s.id
     WHERE s.user_id = _user_id AND (s.not_after IS NULL OR s.not_after > now());
  ELSE
    RETURN QUERY SELECT s.id, s.created_at, COALESCE(a.last_at, s.created_at), s.ip, s.user_agent
      FROM qerp_identity.sessions s LEFT JOIN qerp_identity.session_activity a ON a.session_id = s.id
     WHERE s.user_id = _user_id AND s.revoked_at IS NULL
       AND EXISTS (SELECT 1 FROM qerp_identity.refresh_tokens t WHERE t.session_id = s.id AND t.expires_at > now());
  END IF;
END;
$$;

-- Ferme les sessions d'un compte : une seule (_only), ou toutes sauf _keep. Rend leur nombre.
CREATE FUNCTION qerp_identity.close_sessions(_user_id uuid, _only uuid, _keep uuid, _reason text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _n integer;
BEGIN
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    DELETE FROM auth.sessions s WHERE s.user_id = _user_id AND (_only IS NULL OR s.id = _only) AND s.id IS DISTINCT FROM _keep;
  ELSE
    UPDATE qerp_identity.sessions s SET revoked_at = now(), revoked_reason = _reason
     WHERE s.user_id = _user_id AND s.revoked_at IS NULL AND (_only IS NULL OR s.id = _only) AND s.id IS DISTINCT FROM _keep;
  END IF;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END;
$$;

CREATE FUNCTION public.account_sessions()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR qerp_identity.mfa_blocked() THEN
    RAISE EXCEPTION 'Connexion requise' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.current DESC, s.last_at DESC), '[]')
    FROM (SELECT o.*, COALESCE(o.id::text = auth.jwt() ->> 'session_id', false) AS current
            FROM qerp_identity.open_sessions(auth.uid()) o ORDER BY 6 DESC, o.last_at DESC LIMIT 50) s);
END;
$$;

-- Déconnecte un autre appareil, ou tous les autres (_session_id absent). La session en cours se ferme par « Se déconnecter ».
CREATE FUNCTION public.account_close_sessions(_session_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _n integer;
BEGIN
  IF auth.uid() IS NULL OR qerp_identity.mfa_blocked() THEN
    RAISE EXCEPTION 'Connexion requise' USING ERRCODE = '42501';
  END IF;
  _n := qerp_identity.close_sessions(auth.uid(), _session_id, NULLIF(auth.jwt() ->> 'session_id', '')::uuid, 'logout');
  IF _n > 0 THEN
    INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (auth.uid(), 'logout', CASE WHEN _session_id IS NULL THEN 'others' ELSE 'device' END);
  END IF;
  RETURN _n;
END;
$$;

-- ─── 6. Membres de la société ───────────────────────────────────────────────────────────────────────────────
-- Société de l'appelant s'il peut agir sur ce membre. Seul un administrateur agit sur un administrateur.
CREATE FUNCTION qerp_identity.member_tenant(_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NOT NULL THEN
    -- Deux administrateurs qui se désactivent en même temps laisseraient la société sans administrateur : l'un après l'autre.
    PERFORM pg_advisory_xact_lock(hashtextextended('qerp.membres:' || _tenant::text, 0));
    _tenant := public.get_user_tenant_id(auth.uid());
  END IF;
  IF _tenant IS NULL OR public.has_permission(auth.uid(), 'security.manage_members') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : Désactiver un membre et déconnecter ses appareils' USING ERRCODE = '42501';
  END IF;
  IF _user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cette action ne s''applique pas à votre propre compte' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Ce membre n''appartient pas à votre société' USING ERRCODE = '42501';
  END IF;
  IF public.is_tenant_admin() IS NOT TRUE AND EXISTS (
       SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id
        WHERE a.user_id = _user_id AND a.tenant_id = _tenant AND r.code = 'admin') THEN
    RAISE EXCEPTION 'Seul un administrateur peut agir sur un administrateur' USING ERRCODE = '42501';
  END IF;
  RETURN _tenant;
END;
$$;

CREATE FUNCTION public.member_suspend(_user_id uuid, _reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.member_tenant(_user_id);
  _closed boolean;
BEGIN
  IF COALESCE(btrim(_reason), '') = '' THEN
    RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = _user_id) THEN
    RAISE EXCEPTION 'Ce membre est déjà désactivé' USING ERRCODE = '22023';
  END IF;
  -- La connexion elle-même est refusée, avec un message clair ; un verrou déjà posé par l'exploitant est laissé tel quel.
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    UPDATE auth.users u SET banned_until = now() + interval '100 years'
     WHERE u.id = _user_id AND (u.banned_until IS NULL OR u.banned_until <= now());
  ELSE
    UPDATE qerp_identity.accounts a SET disabled_at = now() WHERE a.user_id = _user_id AND a.disabled_at IS NULL;
  END IF;
  _closed := FOUND;
  INSERT INTO qerp_identity.suspended_members (user_id, tenant_id, reason, login_closed, suspended_by)
  VALUES (_user_id, _tenant, left(btrim(_reason), 300), _closed, auth.uid());
  PERFORM qerp_identity.close_sessions(_user_id, NULL, NULL, 'suspended');
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail) VALUES (_user_id, 'member_suspended', auth.uid(), left(btrim(_reason), 300));
END;
$$;

CREATE FUNCTION public.member_reactivate(_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _closed boolean;
  _tenant uuid := qerp_identity.member_tenant(_user_id);
BEGIN
  -- La décision d'un administrateur (ou de l'exploitant) ne se défait que par un administrateur.
  IF public.is_tenant_admin() IS NOT TRUE AND EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = _user_id
       AND (s.suspended_by IS NULL OR EXISTS (SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id
             WHERE a.user_id = s.suspended_by AND a.tenant_id = _tenant AND r.code = 'admin'))) THEN
    RAISE EXCEPTION 'Désactivé par un administrateur : seul un administrateur peut le réactiver' USING ERRCODE = '42501';
  END IF;
  DELETE FROM qerp_identity.suspended_members s WHERE s.user_id = _user_id RETURNING s.login_closed INTO _closed;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ce membre n''est pas désactivé' USING ERRCODE = '22023';
  END IF;
  IF _closed AND to_regclass('auth.sessions') IS NOT NULL THEN
    UPDATE auth.users u SET banned_until = NULL WHERE u.id = _user_id;
  ELSIF _closed THEN
    UPDATE qerp_identity.accounts a SET disabled_at = NULL WHERE a.user_id = _user_id;
  END IF;
  INSERT INTO qerp_identity.events (user_id, event, actor_id) VALUES (_user_id, 'member_reactivated', auth.uid());
END;
$$;

CREATE FUNCTION public.member_close_sessions(_user_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _n integer;
BEGIN
  PERFORM qerp_identity.member_tenant(_user_id);
  _n := qerp_identity.close_sessions(_user_id, NULL, NULL, 'admin_reset');
  INSERT INTO qerp_identity.events (user_id, event, actor_id) VALUES (_user_id, 'member_signed_out', auth.uid());
  RETURN _n;
END;
$$;

-- ─── 7. Réglages et journal de la société ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.security_settings()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT (public.has_permission(auth.uid(), 'security.settings')
       OR public.has_permission(auth.uid(), 'security.manage_members') OR public.is_tenant_admin()) THEN
    RAISE EXCEPTION 'Droit requis : Paramétrer la sécurité des accès' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'enabled', auth.jwt() ->> 'aal' IS NOT NULL,
    'mfa_policy', COALESCE((SELECT s.mfa_policy FROM qerp_identity.tenant_security s WHERE s.tenant_id = _tenant), 'privileged'),
    'idle_minutes', qerp_identity.idle_limit(auth.uid()),
    'alerts_enabled', COALESCE((SELECT s.alerts_enabled FROM qerp_identity.tenant_security s WHERE s.tenant_id = _tenant), true),
    'members', (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', p.id, 'full_name', p.full_name,
        'enrolled', qerp_identity.mfa_has_factor(p.id), 'required', qerp_identity.mfa_required(p.id),
        'suspended_at', x.suspended_at, 'suspended_reason', x.reason,
        'devices', (SELECT count(*) FROM qerp_identity.open_sessions(p.id)),
        'last_at', (SELECT max(o.last_at) FROM qerp_identity.open_sessions(p.id) o)) ORDER BY p.full_name, p.id), '[]')
      FROM public.profiles p LEFT JOIN qerp_identity.suspended_members x ON x.user_id = p.id WHERE p.tenant_id = _tenant));
END;
$$;

CREATE FUNCTION qerp_identity.settings_tenant()
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR public.has_permission(auth.uid(), 'security.settings') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : Paramétrer la sécurité des accès' USING ERRCODE = '42501';
  END IF;
  RETURN _tenant;
END;
$$;

CREATE FUNCTION public.set_idle_timeout(_minutes integer)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.settings_tenant();
BEGIN
  IF _minutes NOT BETWEEN 5 AND 480 THEN
    RAISE EXCEPTION 'Délai d''inactivité : entre 5 et 480 minutes' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_identity.tenant_security (tenant_id, idle_minutes, updated_by) VALUES (_tenant, _minutes, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET idle_minutes = EXCLUDED.idle_minutes, updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (auth.uid(), 'idle_policy', COALESCE(_minutes::text, 'off'));
END;
$$;

CREATE FUNCTION public.set_security_alerts(_enabled boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.settings_tenant();
BEGIN
  IF _enabled IS NULL THEN RAISE EXCEPTION 'Valeur requise' USING ERRCODE = '22023'; END IF;
  INSERT INTO qerp_identity.tenant_security (tenant_id, alerts_enabled, updated_by) VALUES (_tenant, _enabled, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET alerts_enabled = EXCLUDED.alerts_enabled, updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO qerp_identity.events (user_id, event, detail) VALUES (auth.uid(), 'alerts_policy', CASE WHEN _enabled THEN 'on' ELSE 'off' END);
END;
$$;

-- Du plus récent au plus ancien ; _before : numéro de la dernière ligne déjà lue. _kind : 'alerts' (à surveiller),
-- 'changes' (comptes et réglages) ou absent. Une adresse inconnue n'appartient à aucune société : elle n'y figure pas.
CREATE FUNCTION public.security_log(_before bigint DEFAULT NULL, _limit integer DEFAULT 50, _user_id uuid DEFAULT NULL, _kind text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _n integer := least(greatest(COALESCE(_limit, 50), 1), 500);
  _events text[] := CASE _kind
    WHEN 'alerts' THEN ARRAY['login_failed', 'login_locked', 'login_disabled', 'refresh_reuse', 'mfa_failed', 'mfa_code_failed', 'mfa_code_used', 'mfa_admin_reset']
    WHEN 'changes' THEN ARRAY['password_changed', 'admin_reset', 'mfa_enrolled', 'mfa_codes_created', 'mfa_removed', 'mfa_admin_reset', 'mfa_policy',
      'member_suspended', 'member_reactivated', 'member_signed_out', 'idle_policy', 'alerts_policy'] END;
  _rows jsonb;
BEGIN
  IF _tenant IS NULL OR public.has_permission(auth.uid(), 'security.audit') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : Lire le journal de sécurité des accès' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.seq DESC), '[]') INTO _rows FROM (
    SELECT e.seq, e.created_at, e.event, e.user_id, p.full_name AS user_name, e.actor_id, a.full_name AS actor_name, e.ip, e.user_agent, e.detail
      FROM qerp_identity.events e
      LEFT JOIN public.profiles p ON p.id = e.user_id AND p.tenant_id = _tenant
      LEFT JOIN public.profiles a ON a.id = e.actor_id AND a.tenant_id = _tenant
     WHERE e.tenant_id = _tenant AND (_before IS NULL OR e.seq < _before) AND (_user_id IS NULL OR e.user_id = _user_id)
       AND (_events IS NULL OR e.event = ANY (_events))
     ORDER BY e.seq DESC LIMIT _n + 1) r;
  RETURN jsonb_build_object('rows', CASE WHEN jsonb_array_length(_rows) > _n THEN _rows - _n ELSE _rows END,
    'more', jsonb_array_length(_rows) > _n);
END;
$$;

-- ─── 8. Serveur d'identité sur site : adresse et appareil ───────────────────────────────────────────────────
DROP FUNCTION qerp_identity.session_open(uuid, text, timestamptz);
CREATE FUNCTION qerp_identity.session_open(_user_id uuid, _token_hash text, _expires_at timestamptz, _ip text, _user_agent text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _session uuid;
BEGIN
  INSERT INTO qerp_identity.sessions (user_id, ip, user_agent) VALUES (_user_id, left(_ip, 64), left(_user_agent, 300)) RETURNING id INTO _session;
  INSERT INTO qerp_identity.refresh_tokens (token_hash, session_id, expires_at) VALUES (_token_hash, _session, _expires_at);
  RETURN _session;
END;
$$;

DO $$
DECLARE
  _def text := pg_get_functiondef('qerp_identity.login_result(text,uuid,text,integer,integer,text)'::regprocedure);
  _new text;
BEGIN
  _new := replace(replace(replace(_def, '_ip text)', '_ip text, _user_agent text)'),
    '(user_id, email, event, ip) VALUES', '(user_id, email, event, ip, user_agent) VALUES'),
    'left(_ip, 64));', 'left(_ip, 64), left(_user_agent, 300));');
  IF length(_new) <> length(_def) + length(', _user_agent text') + length(', user_agent') + length(', left(_user_agent, 300)') THEN
    RAISE EXCEPTION 'V702 : login_result n''a pas la forme attendue';
  END IF;
  DROP FUNCTION qerp_identity.login_result(text, uuid, text, integer, integer, text);
  EXECUTE _new;
END;
$$;

-- ─── 9. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON ALL TABLES IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON FUNCTION public.session_touch(), public.account_sessions(), public.account_close_sessions(uuid), public.member_suspend(uuid, text),
  public.member_reactivate(uuid), public.member_close_sessions(uuid), public.set_idle_timeout(integer), public.set_security_alerts(boolean),
  public.security_log(bigint, integer, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.session_touch(), public.account_sessions(), public.account_close_sessions(uuid), public.member_suspend(uuid, text),
  public.member_reactivate(uuid), public.member_close_sessions(uuid), public.set_idle_timeout(integer), public.set_security_alerts(boolean),
  public.security_log(bigint, integer, uuid, text) TO authenticated;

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
    GRANT EXECUTE ON FUNCTION qerp_identity.session_open(uuid, text, timestamptz, text, text),
      qerp_identity.login_result(text, uuid, text, integer, integer, text, text), qerp_identity.mfa_blocked(), qerp_identity.access_refusal() TO qerp_api;
  END IF;
END;
$$;
