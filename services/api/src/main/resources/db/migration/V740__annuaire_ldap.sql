-- V740 — Accès, lot F, étape 2 : annuaire LDAP / Active Directory (sur site).
--
-- 1. Les réglages d'une connexion LDAP (adresse chiffrée, compte de lecture, filtre, groupe exigé). Le mot de passe du compte de lecture
--    est chiffré par l'API avant d'arriver ici, et aucune fonction ouverte aux écrans ne le rend.
-- 2. Une connexion ne s'active qu'après un essai réussi de ses réglages actuels.
-- 3. Première connexion : compte rattaché par son titulaire, ou créé si la société l'a choisi, avec un rôle qui n'est jamais
--    administrateur. Une adresse déjà prise n'est jamais rattachée d'office (V720).
-- 4. Départ : une personne désactivée ou absente de l'annuaire perd l'accès à QERP sans attendre, quel que soit son mot de passe.
-- 5. Les administrateurs gardent leur mot de passe QERP : une panne de l'annuaire ne ferme pas la société.
-- Références : RFC 4513 §5.1.2 (une connexion sans mot de passe réussit sans rien prouver) et §3 (TLS), RFC 4515 (filtres), OWASP LDAP
-- Injection Prevention, Microsoft MS-ADTS (objectGUID, userAccountControl, règle 1.2.840.113556.1.4.1941).
--
-- Dans le nuage, l'annuaire interne d'une société n'est pas joignable : ces tables restent vides, la migration jumelle garde les bases
-- identiques.

-- ─── 1. Réglages ────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE qerp_identity.enterprise_ldap (
  connection_id uuid PRIMARY KEY REFERENCES qerp_identity.enterprise_connections (id) ON DELETE CASCADE,
  servers text[] NOT NULL CHECK (cardinality(servers) BETWEEN 1 AND 3),
  base_dn text NOT NULL CHECK (length(base_dn) BETWEEN 3 AND 500),
  bind_dn text NOT NULL CHECK (length(bind_dn) BETWEEN 1 AND 500),
  bind_secret text NOT NULL,
  user_filter text NOT NULL CHECK (position('{0}' IN user_filter) > 0 AND length(user_filter) <= 1000),
  -- Attributs que l'annuaire attribue lui-même, uniques et jamais modifiables par la personne : une adresse ou un nom se copie.
  id_attribute text NOT NULL CHECK (id_attribute IN ('objectGUID', 'entryUUID', 'nsUniqueId', 'ipaUniqueID')),
  required_group text CHECK (length(required_group) BETWEEN 3 AND 500),
  ca_certificate text CHECK (length(ca_certificate) <= 20000),
  auto_create boolean NOT NULL DEFAULT false,
  default_role_id uuid REFERENCES public.erp_roles (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  tested_at timestamptz
);
ALTER TABLE qerp_identity.enterprise_ldap ENABLE ROW LEVEL SECURITY;
COMMENT ON COLUMN qerp_identity.enterprise_ldap.bind_secret IS 'Mot de passe du compte de lecture, chiffré par l''API (QERP_IDENTITY_MFA_KEY_FILE).';
ALTER TABLE qerp_identity.enterprise_identities ADD COLUMN checked_at timestamptz, ADD COLUMN blocked_at timestamptz;
COMMENT ON COLUMN qerp_identity.enterprise_identities.blocked_at IS 'Personne désactivée ou absente de l''annuaire au dernier contrôle : aucun accès à QERP.';

-- ─── 2. Journal ─────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  _def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'qerp_identity.events'::regclass AND c.conname = 'events_event_check';
  IF (length(_def) - length(replace(_def, '''alerts_policy''::text', ''))) / length('''alerts_policy''::text') <> 1 THEN
    RAISE EXCEPTION 'V740 : events_event_check n''a pas la forme attendue (%)', _def;
  END IF;
  ALTER TABLE qerp_identity.events DROP CONSTRAINT events_event_check;
  EXECUTE 'ALTER TABLE qerp_identity.events ADD CONSTRAINT events_event_check '
    || replace(_def, '''alerts_policy''::text', '''alerts_policy''::text, ''connection_changed''::text, ''connection_enabled''::text, '
      '''connection_disabled''::text, ''identity_blocked''::text, ''identity_restored''::text, ''directory_alert''::text');
END;
$$;
SELECT qerp_module_internal.patch_function('public.security_log(bigint,integer,uuid,text)'::regprocedure,
  '''identity_linked'', ''identity_unlinked''',
  '''connection_changed'', ''connection_enabled'', ''connection_disabled'', ''identity_linked'', ''identity_unlinked'', ''identity_blocked'', ''identity_restored'', ''directory_alert''');

-- ─── 3. Personne bloquée par son annuaire ───────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_identity.directory_blocked(_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i JOIN qerp_identity.enterprise_connections c ON c.id = i.connection_id AND c.enabled
                  WHERE i.user_id = _user_id AND i.blocked_at IS NOT NULL)
$$;
-- Même refus qu'un compte désactivé pour un mot de passe QERP, et aucun lien « mot de passe oublié ». L'ouverture de session est le
-- dernier rempart, quel que soit le chemin.
SELECT qerp_module_internal.patch_function('qerp_identity.login_lookup(text)'::regprocedure,
  'a.disabled_at IS NOT NULL', 'a.disabled_at IS NOT NULL OR qerp_identity.directory_blocked(a.user_id)');
SELECT qerp_module_internal.patch_function('qerp_identity.email_link_create(text,text,text,integer,text)'::regprocedure,
  '_a.disabled_at IS NOT NULL OR', '_a.disabled_at IS NOT NULL OR qerp_identity.directory_blocked(_a.user_id) OR');
SELECT qerp_module_internal.patch_function('qerp_identity.session_open(uuid,text,timestamptz,text,text)'::regprocedure,
  'INSERT INTO qerp_identity.sessions',
  'IF qerp_identity.directory_blocked(_user_id) THEN
    RAISE EXCEPTION ''Compte désactivé dans l''''annuaire de l''''entreprise'' USING ERRCODE = ''42501'';
  END IF;
  INSERT INTO qerp_identity.sessions');
-- Une session ouverte avant le blocage ne se renouvelle pas et ne sert plus.
SELECT qerp_module_internal.patch_function('qerp_identity.session_refresh(text,text,timestamptz,integer)'::regprocedure,
  '_a.disabled_at IS NOT NULL THEN', '_a.disabled_at IS NOT NULL OR qerp_identity.directory_blocked(_a.user_id) THEN');
SELECT qerp_module_internal.patch_function('qerp_identity.session_active(uuid,uuid)'::regprocedure,
  'a.disabled_at IS NULL)', 'a.disabled_at IS NULL AND NOT qerp_identity.directory_blocked(a.user_id))');
-- Une société garde un administrateur ACTIF : celui que son annuaire a coupé ne compte pas, ni celui qui n'a pas de mot de passe QERP (une
-- panne de l'annuaire fermerait la société).
SELECT qerp_module_internal.patch_function('public.guard_role_assignments()'::regprocedure,
  'AND NOT EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = a.user_id))',
  'AND NOT EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = a.user_id)
         AND NOT qerp_identity.directory_blocked(a.user_id)
         AND NOT EXISTS (SELECT 1 FROM qerp_identity.accounts h WHERE h.user_id = a.user_id AND h.password_hash IS NULL))');

-- Société reprise d'une sauvegarde : ses connexions d'entreprise ne suivent pas (leur secret est chiffré pour l'ancienne installation). Un
-- compte sans mot de passe ni annuaire peut alors recevoir un mot de passe provisoire de son administrateur. De même pour un membre
-- rattaché puis nommé administrateur : il lui faut un mot de passe QERP pour les pannes de l'annuaire.
SELECT qerp_module_internal.patch_function('qerp_identity.account_admin_reset(uuid,uuid,text)'::regprocedure,
  'a.user_id = _target AND a.password_hash IS NULL',
  'a.user_id = _target AND a.password_hash IS NULL
      AND EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.user_id = a.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.user_role_assignments x JOIN public.erp_roles y ON y.id = x.role_id WHERE x.user_id = a.user_id AND y.code = ''admin'')');

-- ─── 4. Serveur d'identité (jamais l'écran) ─────────────────────────────────────────────────────────────────
-- Connexions LDAP utilisables ; _connection_id : une seule, même arrêtée (essai).
CREATE FUNCTION qerp_identity.enterprise_ldap_read(_connection_id uuid DEFAULT NULL)
RETURNS TABLE (connection_id uuid, tenant_id uuid, label text, servers text[], base_dn text, bind_dn text, bind_secret text, user_filter text, id_attribute text,
  required_group text, ca_certificate text, auto_create boolean, default_role_id uuid, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.id, c.tenant_id, c.label, l.servers, l.base_dn, l.bind_dn, l.bind_secret, l.user_filter, l.id_attribute, l.required_group, l.ca_certificate,
         l.auto_create AND l.default_role_id IS NOT NULL, l.default_role_id, l.updated_at
    FROM qerp_identity.enterprise_connections c JOIN qerp_identity.enterprise_ldap l ON l.connection_id = c.id
   WHERE c.kind = 'ldap' AND CASE WHEN _connection_id IS NULL THEN c.enabled ELSE c.id = _connection_id END
   ORDER BY c.created_at, c.id
$$;

-- Connexions LDAP actives d'un compte.
CREATE FUNCTION qerp_identity.enterprise_ldap_identities(_user_id uuid)
RETURNS TABLE (connection_id uuid, external_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT i.connection_id, i.external_id FROM qerp_identity.enterprise_identities i
    JOIN qerp_identity.enterprise_connections c ON c.id = i.connection_id AND c.enabled AND c.kind = 'ldap'
   WHERE i.user_id = _user_id ORDER BY i.linked_at
$$;

-- Société d'un compte : son mot de passe ne part que vers l'annuaire de celle-ci.
CREATE FUNCTION qerp_identity.enterprise_company(_user_id uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.tenant_id FROM public.profiles p WHERE p.id = _user_id
$$;

-- Une seule société a des membres. Sinon, un identifiant inconnu de QERP n'est présenté à aucun annuaire : on ne saurait pas à qui
-- confier le mot de passe.
CREATE FUNCTION qerp_identity.enterprise_single_company()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*) <= 1 FROM (SELECT DISTINCT p.tenant_id FROM public.profiles p WHERE p.tenant_id IS NOT NULL LIMIT 2) s
$$;

-- Alerte aux administrateurs et ligne au journal, une fois par jour. _kind : 'missing' (trop de membres introuvables d'un coup) ou
-- 'last_admin' (le dernier administrateur actif n'est pas coupé).
CREATE FUNCTION qerp_identity.enterprise_alert(_connection_id uuid, _kind text, _user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid;
  _label text;
BEGIN
  SELECT c.tenant_id, c.label INTO _tenant, _label FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM qerp_identity.events e WHERE e.tenant_id = _tenant AND e.event = 'directory_alert' AND e.detail = _kind
                            AND e.created_at >= CURRENT_DATE) THEN RETURN; END IF;
  INSERT INTO qerp_identity.events (tenant_id, user_id, event, detail) VALUES (_tenant, _user_id, 'directory_alert', _kind);
  IF COALESCE((SELECT NOT s.alerts_enabled FROM qerp_identity.tenant_security s WHERE s.tenant_id = _tenant), false) THEN RETURN; END IF;
  INSERT INTO public.erp_alerts (tenant_id, module, alert_type, severity, title, message, action_required, source_key, link, params)
  VALUES (_tenant, 'Admin', 'security_directory_' || _kind, 'critical', 'Annuaire de l''entreprise à vérifier', _label || ' : voir la sécurité des accès.', true,
    'security-directory-' || _kind || '-' || _connection_id || '-' || CURRENT_DATE, '/settings?tab=security', jsonb_build_object('name', _label))
  ON CONFLICT (tenant_id, source_key) WHERE source_key IS NOT NULL DO NOTHING;
END;
$$;

-- Résultat d'un contrôle auprès de l'annuaire : actif, ou perdu (sessions fermées aussitôt).
CREATE FUNCTION qerp_identity.enterprise_checked(_connection_id uuid, _external_id text, _active boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _user uuid;
  _was timestamptz;
  _label text;
  _tenant uuid;
BEGIN
  SELECT c.label, c.tenant_id INTO _label, _tenant FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT _active THEN PERFORM pg_advisory_xact_lock(hashtextextended('qerp.membres:' || _tenant::text, 0)); END IF;
  SELECT i.user_id, i.blocked_at INTO _user, _was FROM qerp_identity.enterprise_identities i
   WHERE i.connection_id = _connection_id AND i.external_id = _external_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  -- Le dernier administrateur actif n'est jamais coupé : plus personne ne pourrait réparer la société.
  IF NOT _active AND _was IS NULL
     AND EXISTS (SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id
                  WHERE a.tenant_id = _tenant AND a.user_id = _user AND r.code = 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id
                      WHERE a.tenant_id = _tenant AND a.user_id <> _user AND r.code = 'admin'
                        AND NOT EXISTS (SELECT 1 FROM qerp_identity.suspended_members s WHERE s.user_id = a.user_id)
                        AND NOT qerp_identity.directory_blocked(a.user_id)
                        AND NOT EXISTS (SELECT 1 FROM qerp_identity.accounts h WHERE h.user_id = a.user_id AND h.password_hash IS NULL)) THEN
    PERFORM qerp_identity.enterprise_alert(_connection_id, 'last_admin', _user);
    RETURN;
  END IF;
  UPDATE qerp_identity.enterprise_identities i SET checked_at = now(), blocked_at = CASE WHEN _active THEN NULL ELSE COALESCE(i.blocked_at, now()) END
   WHERE i.connection_id = _connection_id AND i.external_id = _external_id;
  -- À chaque contrôle : une session a pu s'ouvrir au même instant, ou pendant un arrêt de la connexion.
  IF NOT _active THEN PERFORM qerp_identity.close_sessions(_user, NULL, NULL, 'suspended'); END IF;
  IF _active = (_was IS NULL) THEN RETURN; END IF;
  INSERT INTO qerp_identity.events (user_id, event, detail)
  VALUES (_user, CASE WHEN _active THEN 'identity_restored' ELSE 'identity_blocked' END, _label);
END;
$$;

-- Personnes à contrôler, les plus anciennement vues d'abord.
CREATE FUNCTION qerp_identity.enterprise_to_check(_connection_id uuid, _limit integer)
RETURNS TABLE (external_id text, blocked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT i.external_id, i.blocked_at IS NOT NULL FROM qerp_identity.enterprise_identities i WHERE i.connection_id = _connection_id
   ORDER BY i.checked_at NULLS FIRST, i.external_id LIMIT greatest(least(_limit, 5000), 1)
$$;

-- Première connexion d'une personne inconnue de QERP, quand la société l'a choisi.
CREATE FUNCTION qerp_identity.enterprise_provision(_connection_id uuid, _external_id text, _user_id uuid, _email text, _full_name text, _version timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid;
  _role uuid;
  _by uuid;
BEGIN
  PERFORM 1 FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id FOR SHARE;
  SELECT c.tenant_id, r.id, l.updated_by INTO _tenant, _role, _by
    FROM qerp_identity.enterprise_connections c JOIN qerp_identity.enterprise_ldap l ON l.connection_id = c.id
    JOIN public.erp_roles r ON r.id = l.default_role_id AND r.tenant_id = c.tenant_id AND r.code IS DISTINCT FROM 'admin' AND NOT r.needs_review
   WHERE c.id = _connection_id AND c.enabled AND l.auto_create AND l.updated_at = _version;
  IF NOT FOUND OR NOT qerp_identity.enterprise_single_company() THEN RAISE EXCEPTION 'Création automatique des comptes non autorisée' USING ERRCODE = '42501'; END IF;
  PERFORM qerp_identity.account_create(_user_id, _email, NULL, _full_name);
  UPDATE public.profiles p SET tenant_id = _tenant WHERE p.id = _user_id;
  INSERT INTO public.user_role_assignments (user_id, role_id, tenant_id, assigned_by) VALUES (_user_id, _role, _tenant, _by);
  PERFORM qerp_identity.enterprise_link(_connection_id, _external_id, _user_id, NULL);
END;
$$;

-- Rattachement par son titulaire (l'API a vérifié les deux mots de passe). Son mot de passe QERP disparaît, sauf pour un administrateur.
CREATE FUNCTION qerp_identity.enterprise_adopt(_connection_id uuid, _external_id text, _user_id uuid, _keep_session uuid, _version timestamptz)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _admin boolean;
BEGIN
  PERFORM 1 FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id FOR SHARE;
  -- _version : réglages lus par l'API ; changés entre-temps, l'identifiant trouvé pourrait ne plus avoir le même sens.
  IF NOT EXISTS (SELECT 1 FROM qerp_identity.enterprise_connections c JOIN qerp_identity.enterprise_ldap l ON l.connection_id = c.id AND l.updated_at = _version
                  WHERE c.id = _connection_id AND c.enabled) THEN
    RAISE EXCEPTION 'Connexion d''entreprise introuvable, ou réglée à l''instant : réessayez' USING ERRCODE = '22023';
  END IF;
  PERFORM qerp_identity.enterprise_link(_connection_id, _external_id, _user_id, _user_id);
  _admin := EXISTS (SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id WHERE a.user_id = _user_id AND r.code = 'admin');
  IF NOT _admin THEN
    UPDATE qerp_identity.accounts a SET password_hash = NULL, must_change_password = false WHERE a.user_id = _user_id;
    DELETE FROM qerp_identity.email_links l WHERE l.user_id = _user_id;
    PERFORM qerp_identity.close_sessions(_user_id, NULL, _keep_session, 'password_changed');
  END IF;
  UPDATE qerp_identity.enterprise_identities i SET checked_at = now(), blocked_at = NULL WHERE i.connection_id = _connection_id AND i.user_id = _user_id;
  RETURN NOT _admin;
END;
$$;

-- Ce que voit le titulaire : les annuaires de sa société, et s'il a encore un mot de passe QERP.
CREATE FUNCTION qerp_identity.enterprise_own(_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('has_password', (SELECT a.password_hash IS NOT NULL FROM qerp_identity.accounts a WHERE a.user_id = _user_id),
    'connections', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'label', c.label,
        'linked', EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.connection_id = c.id AND i.user_id = _user_id)) ORDER BY lower(c.label)), '[]')
      FROM qerp_identity.enterprise_connections c WHERE c.enabled AND c.kind = 'ldap' AND c.tenant_id = public.get_user_tenant_id(_user_id)))
$$;

-- ─── 5. Réglage par la société ──────────────────────────────────────────────────────────────────────────────
-- Par l'API seulement : elle chiffre le mot de passe et refuse un serveur que l'exploitant n'a pas autorisé. _secret NULL : inchangé.
-- _tested : l'API vient d'essayer ces réglages avec succès ; exigé pour une connexion active, qui ne doit pas tomber sur une faute de frappe.
CREATE FUNCTION qerp_identity.enterprise_ldap_save(_connection_id uuid, _c jsonb, _secret text, _tested boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
  _label text;
  _enabled boolean;
  _auto boolean := COALESCE((_c ->> 'auto_create')::boolean, false);
  _role uuid := NULLIF(_c ->> 'default_role_id', '')::uuid;
  _old qerp_identity.enterprise_ldap%ROWTYPE;
  _servers text[] := ARRAY(SELECT jsonb_array_elements_text(_c -> 'servers'));
BEGIN
  SELECT c.label, c.enabled INTO _label, _enabled FROM qerp_identity.enterprise_connections c
   WHERE c.id = _connection_id AND c.tenant_id = _tenant AND c.kind = 'ldap' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connexion d''entreprise introuvable' USING ERRCODE = '22023'; END IF;
  IF _role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.erp_roles r WHERE r.id = _role AND r.tenant_id = _tenant AND r.code IS DISTINCT FROM 'admin' AND NOT r.needs_review) THEN
    RAISE EXCEPTION 'Rôle des nouveaux comptes : choisissez un rôle de la société autre qu''Administrateur' USING ERRCODE = '22023';
  END IF;
  IF _enabled AND _tested IS NOT TRUE THEN
    RAISE EXCEPTION 'Cet annuaire est actif : ses réglages doivent être essayés avec succès avant d''être enregistrés' USING ERRCODE = '22023';
  END IF;
  IF _auto AND NOT qerp_identity.enterprise_single_company() THEN
    RAISE EXCEPTION 'Plusieurs sociétés partagent cette installation : les comptes se créent par invitation' USING ERRCODE = '22023';
  END IF;
  IF _auto AND _role IS NULL THEN
    RAISE EXCEPTION 'Choisissez le rôle des comptes créés automatiquement' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _old FROM qerp_identity.enterprise_ldap l WHERE l.connection_id = _connection_id;
  -- Donner un rôle, même à l'avance, est réservé à un administrateur.
  IF public.is_tenant_admin() IS NOT TRUE
     AND (_auto IS DISTINCT FROM COALESCE(_old.auto_create, false) OR _role IS DISTINCT FROM _old.default_role_id) THEN
    RAISE EXCEPTION 'Seul un administrateur règle la création automatique des comptes' USING ERRCODE = '42501';
  END IF;
  -- Un nouveau serveur ne reçoit jamais l'ancien mot de passe : il faut le ressaisir.
  IF _secret IS NULL AND (_old.bind_secret IS NULL OR _old.servers IS DISTINCT FROM _servers OR _old.bind_dn IS DISTINCT FROM btrim(_c ->> 'bind_dn')) THEN
    RAISE EXCEPTION 'Saisissez le mot de passe du compte de lecture' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_identity.enterprise_ldap (connection_id, servers, base_dn, bind_dn, bind_secret, user_filter, id_attribute, required_group,
    ca_certificate, auto_create, default_role_id, updated_by, tested_at)
  VALUES (_connection_id, _servers, btrim(_c ->> 'base_dn'), btrim(_c ->> 'bind_dn'), COALESCE(_secret, _old.bind_secret), btrim(_c ->> 'user_filter'),
    btrim(_c ->> 'id_attribute'), NULLIF(btrim(_c ->> 'required_group'), ''), NULLIF(btrim(_c ->> 'ca_certificate'), ''),
    _auto, _role, auth.uid(), CASE WHEN _tested THEN now() END)
  ON CONFLICT (connection_id) DO UPDATE SET servers = EXCLUDED.servers, base_dn = EXCLUDED.base_dn, bind_dn = EXCLUDED.bind_dn,
    bind_secret = EXCLUDED.bind_secret, user_filter = EXCLUDED.user_filter, id_attribute = EXCLUDED.id_attribute, required_group = EXCLUDED.required_group,
    ca_certificate = EXCLUDED.ca_certificate, auto_create = EXCLUDED.auto_create, default_role_id = EXCLUDED.default_role_id,
    updated_at = now(), updated_by = EXCLUDED.updated_by, tested_at = EXCLUDED.tested_at;
  IF _old.id_attribute IS DISTINCT FROM btrim(_c ->> 'id_attribute')
     AND EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i WHERE i.connection_id = _connection_id) THEN
    RAISE EXCEPTION 'Des membres sont reconnus par l''identifiant actuel : détachez-les avant de le changer' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail) VALUES (auth.uid(), 'connection_changed', auth.uid(), _label);
END;
$$;

-- _version : réglages qui viennent d'être essayés ; un changement pendant l'essai ne profite pas de son résultat.
CREATE FUNCTION qerp_identity.enterprise_ldap_tested(_connection_id uuid, _version timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE qerp_identity.enterprise_ldap l SET tested_at = now() FROM qerp_identity.enterprise_connections c
   WHERE l.connection_id = _connection_id AND l.updated_at = _version AND c.id = l.connection_id AND c.tenant_id = qerp_identity.enterprise_tenant();
END;
$$;

-- L'appelant peut-il régler cette connexion ? Le droit est contrôlé d'abord, même si elle n'existe pas.
CREATE FUNCTION qerp_identity.enterprise_own_connection(_connection_id uuid)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
BEGIN
  RETURN EXISTS (SELECT 1 FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id AND c.tenant_id = _tenant);
END;
$$;

CREATE FUNCTION public.enterprise_connection_enable(_connection_id uuid, _enabled boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
  _c qerp_identity.enterprise_connections%ROWTYPE;
BEGIN
  SELECT * INTO _c FROM qerp_identity.enterprise_connections c WHERE c.id = _connection_id AND c.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connexion d''entreprise introuvable' USING ERRCODE = '22023'; END IF;
  IF _enabled IS NULL THEN RAISE EXCEPTION 'Valeur requise' USING ERRCODE = '22023'; END IF;
  IF _enabled = _c.enabled THEN RETURN; END IF;
  IF _enabled AND NOT EXISTS (SELECT 1 FROM qerp_identity.enterprise_ldap l WHERE l.connection_id = _connection_id AND l.tested_at >= l.updated_at) THEN
    RAISE EXCEPTION 'Essayez la connexion avec succès avant de l''activer' USING ERRCODE = '22023';
  END IF;
  UPDATE qerp_identity.enterprise_connections c SET enabled = _enabled WHERE c.id = _connection_id;
  -- Les constats d'avant l'arrêt sont périmés : le prochain contrôle décide, sans jamais couper le dernier administrateur.
  IF _enabled THEN UPDATE qerp_identity.enterprise_identities i SET blocked_at = NULL, checked_at = NULL WHERE i.connection_id = _connection_id; END IF;
  INSERT INTO qerp_identity.events (user_id, event, actor_id, detail)
  VALUES (auth.uid(), CASE WHEN _enabled THEN 'connection_enabled' ELSE 'connection_disabled' END, auth.uid(), _c.label);
END;
$$;

-- Réglages sans le mot de passe, et membres rattachés.
CREATE OR REPLACE FUNCTION public.enterprise_connections()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
BEGIN
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'label', c.label, 'enabled', c.enabled,
      'created_at', c.created_at,
      'members', (SELECT count(*) FROM qerp_identity.enterprise_identities i WHERE i.connection_id = c.id),
      'tested', COALESCE(l.tested_at >= l.updated_at, false),
      'ldap', CASE WHEN l.connection_id IS NOT NULL THEN to_jsonb(l) - ARRAY['connection_id', 'bind_secret', 'updated_by', 'tested_at', 'updated_at'] END) ORDER BY lower(c.label)), '[]')
    FROM qerp_identity.enterprise_connections c LEFT JOIN qerp_identity.enterprise_ldap l ON l.connection_id = c.id WHERE c.tenant_id = _tenant);
END;
$$;

CREATE FUNCTION public.enterprise_members(_connection_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
BEGIN
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', i.user_id, 'full_name', p.full_name, 'linked_at', i.linked_at,
      'checked_at', i.checked_at, 'blocked_at', i.blocked_at) ORDER BY p.full_name, i.user_id), '[]')
    FROM qerp_identity.enterprise_identities i JOIN qerp_identity.enterprise_connections c ON c.id = i.connection_id
    LEFT JOIN public.profiles p ON p.id = i.user_id WHERE i.connection_id = _connection_id AND c.tenant_id = _tenant);
END;
$$;

-- Détacher un membre. Sans mot de passe QERP, il reçoit un mot de passe provisoire (préparé par l'API) ; vrai s'il a servi.
CREATE FUNCTION qerp_identity.enterprise_release(_connection_id uuid, _user_id uuid, _password_hash text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _tenant uuid := qerp_identity.enterprise_tenant();
  _given boolean;
BEGIN
  -- Rend un mot de passe : même règle que le mot de passe provisoire (V700).
  IF public.is_tenant_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Seul un administrateur peut détacher un membre' USING ERRCODE = '42501';
  END IF;
  IF _user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cette action ne s''applique pas à votre propre compte' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM qerp_identity.enterprise_identities i JOIN qerp_identity.enterprise_connections c ON c.id = i.connection_id
                  WHERE i.connection_id = _connection_id AND i.user_id = _user_id AND c.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Ce compte n''est pas rattaché à cette connexion' USING ERRCODE = '22023';
  END IF;
  UPDATE qerp_identity.accounts a SET password_hash = _password_hash, must_change_password = true, password_changed_at = now()
   WHERE a.user_id = _user_id AND a.password_hash IS NULL;
  _given := FOUND;
  PERFORM qerp_identity.enterprise_unlink(_connection_id, _user_id, auth.uid());
  PERFORM qerp_identity.close_sessions(_user_id, NULL, NULL, 'admin_reset');
  RETURN _given;
END;
$$;

-- ─── 6. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON ALL TABLES IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_identity FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enterprise_connection_enable(uuid, boolean), public.enterprise_members(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enterprise_connection_enable(uuid, boolean), public.enterprise_members(uuid) TO authenticated;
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
    GRANT EXECUTE ON FUNCTION qerp_identity.enterprise_ldap_read(uuid), qerp_identity.enterprise_ldap_identities(uuid),
      qerp_identity.enterprise_company(uuid), qerp_identity.enterprise_single_company(), qerp_identity.enterprise_alert(uuid, text, uuid),
      qerp_identity.enterprise_checked(uuid, text, boolean), qerp_identity.enterprise_to_check(uuid, integer),
      qerp_identity.enterprise_provision(uuid, text, uuid, text, text, timestamptz), qerp_identity.enterprise_adopt(uuid, text, uuid, uuid, timestamptz),
      qerp_identity.enterprise_own(uuid), qerp_identity.enterprise_ldap_save(uuid, jsonb, text, boolean), qerp_identity.enterprise_ldap_tested(uuid, timestamptz),
      qerp_identity.enterprise_own_connection(uuid), qerp_identity.enterprise_release(uuid, uuid, text) TO qerp_api;
  END IF;
END;
$$;
