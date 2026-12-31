-- V660 : portail fournisseur (audit-erp/84, lot 10).
--
-- Le fournisseur n'a pas de compte QUOREICH. Son lien personnel désigne sa fiche ; un code à usage unique, envoyé à l'adresse de cette fiche,
-- ouvre une session courte. Il ne lit aucune table : un seul point d'entrée, réservé au serveur, lui rend ses propres pièces.
-- Il n'écrit que dans une file. L'acheteur ou le comptable décide avec ses droits habituels, par les fonctions existantes. Deux exceptions :
-- l'offre de prix d'une consultation ouverte, et la confirmation d'une commande à la date déjà demandée (réglable).
-- Coordonnées bancaires : ni visibles, ni modifiables. Éteint par défaut, ouvert par société puis par fournisseur.

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('procurement.portal', 'procurement', 'portal', 'Ouvrir et fermer l''accès d''un fournisseur au portail');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code)
SELECT role_code, 'procurement.portal' FROM public.erp_system_role_permissions WHERE permission_code = 'suppliers.manage';
SELECT set_config('qerp.system_roles_seed', 'on', true) IS NOT NULL AS alimentation;
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'procurement.portal' FROM public.erp_roles r JOIN public.erp_system_role_permissions s ON s.role_code = r.code AND s.permission_code = 'procurement.portal'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true) IS NOT NULL AS fin_alimentation;

-- ─── Tables ───

CREATE TABLE public.purchase_portal_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  -- Adresse publique de l'application. HTTPS obligatoire, sauf sur le poste lui-même (essais).
  portal_url text CHECK (portal_url ~ '^(https://[A-Za-z0-9.-]+(:[0-9]+)?|http://(localhost|127\.0\.0\.1)(:[0-9]+)?)(/[A-Za-z0-9._~/-]*)?$'),
  link_days integer NOT NULL DEFAULT 180 CHECK (link_days BETWEEN 1 AND 730),
  session_minutes integer NOT NULL DEFAULT 60 CHECK (session_minutes BETWEEN 10 AND 480),
  allow_confirmations boolean NOT NULL DEFAULT true,
  allow_quotes boolean NOT NULL DEFAULT true,
  allow_shipments boolean NOT NULL DEFAULT true,
  allow_invoices boolean NOT NULL DEFAULT true,
  show_payments boolean NOT NULL DEFAULT true,
  auto_confirm boolean NOT NULL DEFAULT true,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_portal_settings_url CHECK (NOT enabled OR portal_url IS NOT NULL)
);

-- File des réponses. `data` ne contient que des champs relus et bornés par la fonction du portail.
CREATE TABLE public.purchase_portal_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('confirmation', 'quote', 'shipment', 'invoice')),
  po_id uuid REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  rfq_id uuid REFERENCES public.rfqs(id) ON DELETE CASCADE,
  data jsonb NOT NULL DEFAULT '{}',
  file_name text, mime_type text, size_bytes bigint, sha256 text, storage_path text UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded')),
  automatic boolean NOT NULL DEFAULT false,
  comment text,
  decided_by uuid, decided_at timestamptz,
  ap_invoice_id uuid REFERENCES public.ap_invoices(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'quote') = (rfq_id IS NOT NULL)),
  CHECK (kind NOT IN ('confirmation', 'shipment') OR po_id IS NOT NULL),
  CHECK (kind <> 'invoice' OR (storage_path IS NOT NULL AND sha256 ~ '^[0-9a-f]{64}$' AND size_bytes > 0))
);
CREATE INDEX purchase_portal_submissions_supplier ON public.purchase_portal_submissions(supplier_id, created_at DESC);
CREATE INDEX purchase_portal_submissions_pending ON public.purchase_portal_submissions(tenant_id, created_at) WHERE status = 'pending';
CREATE INDEX purchase_portal_submissions_po ON public.purchase_portal_submissions(po_id) WHERE po_id IS NOT NULL;
CREATE INDEX purchase_portal_submissions_rfq ON public.purchase_portal_submissions(rfq_id) WHERE rfq_id IS NOT NULL;
CREATE INDEX purchase_portal_submissions_invoice ON public.purchase_portal_submissions(ap_invoice_id) WHERE ap_invoice_id IS NOT NULL;

DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['purchase_portal_settings', 'purchase_portal_submissions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', _t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Procurement''))) WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', _t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', _t);
  END LOOP;
END $$;
CREATE POLICY "Lecture société" ON public.purchase_portal_settings FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
-- Chacun lit ce qu'il peut traiter : une offre de prix n'est pas montrée à qui ne gère pas les consultations.
CREATE POLICY "Lecture habilitée" ON public.purchase_portal_submissions FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
  AND CASE kind WHEN 'invoice' THEN (SELECT public.has_permission(auth.uid(), 'ap.invoice'))
                WHEN 'quote' THEN (SELECT public.has_permission(auth.uid(), 'procurement.rfq'))
                WHEN 'shipment' THEN (SELECT public.has_permission(auth.uid(), 'procurement.import')) OR (SELECT public.has_permission(auth.uid(), 'procurement.followup'))
                ELSE (SELECT public.has_permission(auth.uid(), 'procurement.followup')) END);

-- Schéma fermé : lien, codes et sessions ne sont lisibles par aucun utilisateur. Code et session ne sont gardés que hachés.
CREATE TABLE qerp_module_internal.purchase_portal_accesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  email text NOT NULL,
  language text NOT NULL DEFAULT 'fr' CHECK (language IN ('fr', 'en')),
  token text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz, revoked_by uuid,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  invited_at timestamptz, last_visit_at timestamptz,
  -- Codes faux depuis la dernière entrée : au vingtième, le lien ne sert plus et une nouvelle invitation en crée un autre.
  failures integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX purchase_portal_accesses_live ON qerp_module_internal.purchase_portal_accesses(supplier_id) WHERE revoked_at IS NULL;
CREATE INDEX purchase_portal_accesses_tenant ON qerp_module_internal.purchase_portal_accesses(tenant_id);
CREATE TABLE qerp_module_internal.purchase_portal_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  access_id uuid NOT NULL REFERENCES qerp_module_internal.purchase_portal_accesses(id) ON DELETE CASCADE,
  code_hash text NOT NULL, attempts integer NOT NULL DEFAULT 0, used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE INDEX purchase_portal_codes_access ON qerp_module_internal.purchase_portal_codes(access_id, created_at DESC);
CREATE TABLE qerp_module_internal.purchase_portal_sessions (
  token_hash text PRIMARY KEY,
  access_id uuid NOT NULL REFERENCES qerp_module_internal.purchase_portal_accesses(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL
);
CREATE INDEX purchase_portal_sessions_access ON qerp_module_internal.purchase_portal_sessions(access_id);
REVOKE ALL ON qerp_module_internal.purchase_portal_accesses, qerp_module_internal.purchase_portal_codes, qerp_module_internal.purchase_portal_sessions FROM PUBLIC;

-- ─── Offre de prix : même enregistrement, saisie par l'acheteur ou remise par le fournisseur ───

ALTER TABLE public.rfq_suppliers ADD COLUMN from_portal boolean NOT NULL DEFAULT false;

CREATE FUNCTION qerp_module_internal.rfq_store_quote(_t uuid, _rfq uuid, _supplier uuid, _quotes jsonb, _currency text, _valid_until date,
                                                     _payment_terms integer, _incoterm text, _reference text, _by uuid) RETURNS integer
LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _r public.rfqs%ROWTYPE; _cur text; _n integer;
BEGIN
  SELECT * INTO _r FROM public.rfqs WHERE id = _rfq AND tenant_id = _t FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Demande de prix introuvable dans la société' USING ERRCODE = 'QG036'; END IF;
  IF _r.status <> 'sent' THEN RAISE EXCEPTION 'Demande de prix % : les offres se saisissent une fois la demande envoyée et avant attribution', _r.rfq_number USING ERRCODE = 'QG036'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rfq_suppliers WHERE rfq_id = _rfq AND supplier_id = _supplier) THEN
    RAISE EXCEPTION 'Ce fournisseur n''est pas consulté sur la demande %', _r.rfq_number USING ERRCODE = 'QG036';
  END IF;
  _cur := NULLIF(upper(btrim(COALESCE(_currency, ''))), '');
  IF _cur IS NOT NULL AND public.exchange_rate_at(_t, _cur, CURRENT_DATE) IS NULL THEN
    RAISE EXCEPTION 'Aucun cours connu pour la devise % (Paramètres → Devises et cours)', _cur USING ERRCODE = 'QG036';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(_quotes, '[]')) q
              WHERE NOT EXISTS (SELECT 1 FROM public.rfq_lines l WHERE l.id = NULLIF(q ->> 'line_id', '')::uuid AND l.rfq_id = _rfq)
                 OR COALESCE((q ->> 'unit_price')::numeric, -1) < 0) THEN
    RAISE EXCEPTION 'Offre invalide : ligne inconnue ou prix manquant' USING ERRCODE = 'QG036';
  END IF;
  DELETE FROM public.rfq_quotes WHERE rfq_id = _rfq AND supplier_id = _supplier;
  INSERT INTO public.rfq_quotes (tenant_id, rfq_id, rfq_line_id, supplier_id, unit_price, currency, lead_time_days, min_quantity, notes)
  SELECT _t, _rfq, (q ->> 'line_id')::uuid, _supplier, (q ->> 'unit_price')::numeric, _cur, NULLIF(q ->> 'lead_time_days', '')::integer,
         NULLIF(q ->> 'min_quantity', '')::numeric, NULLIF(btrim(COALESCE(q ->> 'notes', '')), '')
    FROM jsonb_array_elements(_quotes) q;
  GET DIAGNOSTICS _n = ROW_COUNT;
  UPDATE public.rfq_suppliers SET status = CASE WHEN _n > 0 THEN 'responded' ELSE 'declined' END, currency = _cur, payment_terms = _payment_terms,
         incoterm = NULLIF(btrim(COALESCE(_incoterm, '')), ''), supplier_reference = NULLIF(btrim(COALESCE(_reference, '')), ''),
         valid_until = COALESCE(_valid_until, CURRENT_DATE + (public.rfq_setting(_t)).default_validity_days), responded_at = now(), recorded_by = _by, from_portal = _by IS NULL
   WHERE rfq_id = _rfq AND supplier_id = _supplier;
  RETURN _n;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.record_rfq_quote(_rfq uuid, _supplier uuid, _quotes jsonb, _currency text DEFAULT NULL, _valid_until date DEFAULT NULL,
                                                                 _payment_terms integer DEFAULT NULL, _incoterm text DEFAULT NULL, _reference text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  RETURN qerp_module_internal.rfq_store_quote(public.rfq_require('procurement.rfq'), _rfq, _supplier, _quotes, _currency, _valid_until, _payment_terms, _incoterm, _reference, auth.uid());
END $$;

-- ─── Réglages et accès, côté société ───

CREATE FUNCTION qerp_module_internal.portal_setting(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT jsonb_build_object('enabled', coalesce(s.enabled, false), 'portal_url', s.portal_url, 'link_days', coalesce(s.link_days, 180), 'session_minutes', coalesce(s.session_minutes, 60),
    'allow_confirmations', coalesce(s.allow_confirmations, true), 'allow_quotes', coalesce(s.allow_quotes, true), 'allow_shipments', coalesce(s.allow_shipments, true),
    'allow_invoices', coalesce(s.allow_invoices, true), 'show_payments', coalesce(s.show_payments, true), 'auto_confirm', coalesce(s.auto_confirm, true))
    FROM (SELECT 1) one LEFT JOIN public.purchase_portal_settings s ON s.tenant_id = _tenant
$$;

-- Portail ouvert, module actif, fournisseur actif, lien en cours, adresse inchangée sur la fiche : relu à chaque appel.
CREATE FUNCTION qerp_module_internal.portal_access_state(_a qerp_module_internal.purchase_portal_accesses) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN _a.id IS NULL THEN 'none' WHEN _a.revoked_at IS NOT NULL THEN 'revoked'
    WHEN NOT coalesce((SELECT s.enabled FROM public.purchase_portal_settings s WHERE s.tenant_id = _a.tenant_id), false)
      OR NOT EXISTS (SELECT FROM public.tenant_modules m WHERE m.tenant_id = _a.tenant_id AND m.module_name = 'Procurement' AND m.status = 'active') THEN 'closed'
    WHEN NOT EXISTS (SELECT FROM public.suppliers s WHERE s.id = _a.supplier_id AND s.tenant_id = _a.tenant_id AND s.status = 'active') THEN 'supplier_inactive'
    WHEN NOT EXISTS (SELECT FROM public.suppliers s WHERE s.id = _a.supplier_id AND lower(btrim(s.email)) = lower(_a.email)) THEN 'email_changed'
    WHEN _a.expires_at <= now() THEN 'expired' WHEN _a.failures >= 20 THEN 'blocked' ELSE 'active' END
$$;

CREATE FUNCTION qerp_module_internal.portal_link(_a qerp_module_internal.purchase_portal_accesses) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  -- Le jeton suit le « # » : le navigateur ne l'envoie ni au serveur web, ni aux sites visités ensuite.
  SELECT rtrim(s.portal_url, '/') || '/portail#' || _a.token FROM public.purchase_portal_settings s WHERE s.tenant_id = _a.tenant_id
$$;

CREATE FUNCTION qerp_module_internal.portal_secret() RETURNS text
LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog' AS $$ SELECT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') $$;
CREATE FUNCTION qerp_module_internal.portal_hash(_value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$ SELECT encode(sha256(convert_to(_value, 'UTF8')), 'hex') $$;

CREATE FUNCTION public.purchase_portal_settings_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  RETURN qerp_module_internal.portal_setting(public.get_user_tenant_id(auth.uid()));
END $$;

CREATE FUNCTION public.purchase_portal_settings_save(_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _d jsonb; _url text;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  IF _tenant IS NULL OR public.has_permission(auth.uid(), 'procurement.settings') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : paramètres des achats' USING ERRCODE = '42501';
  END IF;
  _d := qerp_module_internal.portal_setting(_tenant) || coalesce(_data, '{}');
  _url := nullif(rtrim(btrim(_d ->> 'portal_url'), '/'), '');
  IF (_d ->> 'enabled')::boolean AND _url IS NULL THEN RAISE EXCEPTION 'Indiquez l''adresse Internet du portail avant de l''ouvrir' USING ERRCODE = 'QG096'; END IF;
  IF _url IS NOT NULL AND _url !~ '^(https://[A-Za-z0-9.-]+(:[0-9]+)?|http://(localhost|127\.0\.0\.1)(:[0-9]+)?)(/[A-Za-z0-9._~/-]*)?$' THEN
    RAISE EXCEPTION 'L''adresse du portail commence par https://, sans espace ni « ? »' USING ERRCODE = 'QG096';
  END IF;
  INSERT INTO public.purchase_portal_settings AS s (tenant_id, enabled, portal_url, link_days, session_minutes, allow_confirmations, allow_quotes, allow_shipments, allow_invoices, show_payments, auto_confirm, updated_by)
  VALUES (_tenant, (_d ->> 'enabled')::boolean, _url, (_d ->> 'link_days')::integer, (_d ->> 'session_minutes')::integer, (_d ->> 'allow_confirmations')::boolean, (_d ->> 'allow_quotes')::boolean,
    (_d ->> 'allow_shipments')::boolean, (_d ->> 'allow_invoices')::boolean, (_d ->> 'show_payments')::boolean, (_d ->> 'auto_confirm')::boolean, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET enabled = excluded.enabled, portal_url = excluded.portal_url, link_days = excluded.link_days, session_minutes = excluded.session_minutes,
    allow_confirmations = excluded.allow_confirmations, allow_quotes = excluded.allow_quotes, allow_shipments = excluded.allow_shipments, allow_invoices = excluded.allow_invoices,
    show_payments = excluded.show_payments, auto_confirm = excluded.auto_confirm, updated_by = excluded.updated_by, updated_at = now();
  RETURN qerp_module_internal.portal_setting(_tenant);
END $$;

CREATE FUNCTION qerp_module_internal.portal_supplier(_supplier uuid) RETURNS public.suppliers
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE _s public.suppliers;
BEGIN
  IF public.has_permission(auth.uid(), 'procurement.portal') IS NOT TRUE THEN RAISE EXCEPTION 'Droit insuffisant : accès des fournisseurs au portail' USING ERRCODE = '42501'; END IF;
  SELECT s.* INTO _s FROM public.suppliers s WHERE s.id = _supplier AND s.tenant_id = public.get_user_tenant_id(auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'Fournisseur introuvable dans la société' USING ERRCODE = 'QG096'; END IF;
  RETURN _s;
END $$;

CREATE FUNCTION qerp_module_internal.portal_access_json(_supplier public.suppliers) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE _a qerp_module_internal.purchase_portal_accesses;
BEGIN
  SELECT a.* INTO _a FROM qerp_module_internal.purchase_portal_accesses a WHERE a.supplier_id = _supplier.id ORDER BY (a.revoked_at IS NULL) DESC, a.created_at DESC LIMIT 1;
  RETURN jsonb_build_object('enabled', qerp_module_internal.portal_setting(_supplier.tenant_id) -> 'enabled', 'supplier_email', nullif(btrim(_supplier.email), ''),
    'state', qerp_module_internal.portal_access_state(_a), 'email', _a.email, 'language', _a.language, 'expires_at', _a.expires_at, 'invited_at', _a.invited_at, 'last_visit_at', _a.last_visit_at,
    'link', CASE WHEN qerp_module_internal.portal_access_state(_a) = 'active' THEN qerp_module_internal.portal_link(_a) END);
END $$;

CREATE FUNCTION public.purchase_portal_access_read(_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  RETURN qerp_module_internal.portal_access_json(qerp_module_internal.portal_supplier(_supplier));
END $$;

-- Ouvre ou prolonge l'accès. Le message d'invitation est rédigé ici : le serveur l'envoie tel quel, l'acheteur peut aussi copier le lien.
CREATE FUNCTION public.purchase_portal_invite(_supplier uuid, _language text DEFAULT 'fr', _rfq uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _s public.suppliers; _set jsonb; _mail jsonb; _a qerp_module_internal.purchase_portal_accesses; _q public.rfqs; _company text; _en boolean := _language = 'en'; _due text;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _s := qerp_module_internal.portal_supplier(_supplier);
  PERFORM FROM public.suppliers s WHERE s.id = _s.id FOR UPDATE;
  _set := qerp_module_internal.portal_setting(_s.tenant_id);
  IF (_set ->> 'enabled')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Le portail fournisseur n''est pas ouvert : Paramètres des achats, onglet Portail fournisseur' USING ERRCODE = 'QG096'; END IF;
  IF _s.status <> 'active' THEN RAISE EXCEPTION 'Ce fournisseur est inactif' USING ERRCODE = 'QG096'; END IF;
  IF NOT coalesce(public.is_email_address(btrim(_s.email)), false) THEN RAISE EXCEPTION 'La fiche de ce fournisseur n''a pas d''adresse de courriel valide' USING ERRCODE = 'QG096'; END IF;
  IF _rfq IS NOT NULL THEN
    SELECT r.* INTO _q FROM public.rfqs r JOIN public.rfq_suppliers rs ON rs.rfq_id = r.id AND rs.supplier_id = _s.id WHERE r.id = _rfq AND r.tenant_id = _s.tenant_id AND r.status = 'sent';
    IF NOT FOUND THEN RAISE EXCEPTION 'Ce fournisseur n''est pas consulté sur une demande de prix en cours' USING ERRCODE = 'QG096'; END IF;
  END IF;
  -- Adresse changée, lien expiré ou bloqué : l'ancien lien et ses sessions tombent, un nouveau lien est créé.
  UPDATE qerp_module_internal.purchase_portal_accesses a SET revoked_at = now(), revoked_by = auth.uid()
   WHERE a.supplier_id = _s.id AND a.revoked_at IS NULL AND (a.expires_at <= now() OR a.failures >= 20 OR lower(a.email) <> lower(btrim(_s.email)));
  UPDATE qerp_module_internal.purchase_portal_accesses a SET expires_at = greatest(a.expires_at, now() + make_interval(days => (_set ->> 'link_days')::integer)), language = CASE WHEN _en THEN 'en' ELSE 'fr' END
   WHERE a.supplier_id = _s.id AND a.revoked_at IS NULL RETURNING * INTO _a;
  IF NOT FOUND THEN
    INSERT INTO qerp_module_internal.purchase_portal_accesses(tenant_id, supplier_id, email, language, token, expires_at, created_by)
    VALUES (_s.tenant_id, _s.id, btrim(_s.email), CASE WHEN _en THEN 'en' ELSE 'fr' END, qerp_module_internal.portal_secret(), now() + make_interval(days => (_set ->> 'link_days')::integer), auth.uid())
    RETURNING * INTO _a;
  END IF;
  _mail := qerp_module_internal.purchase_email_setting(_s.tenant_id);
  _company := regexp_replace(_mail ->> 'company_name', '[[:cntrl:]"<>]', ' ', 'g');
  _due := to_char(_q.response_due, CASE WHEN _en THEN 'DD Mon YYYY' ELSE 'DD/MM/YYYY' END);
  RETURN qerp_module_internal.portal_access_json(_s) || jsonb_build_object('access_id', _a.id, 'mail', jsonb_build_object('to', _a.email, 'from_name', _company, 'reply_to', coalesce(_mail ->> 'reply_to', _mail ->> 'company_email'),
    'subject', CASE WHEN _q.id IS NOT NULL THEN CASE WHEN _en THEN 'Request for quotation ' ELSE 'Demande de prix ' END || _q.rfq_number || ' - ' || _company
                    WHEN _en THEN 'Your supplier access - ' || _company ELSE 'Votre accès fournisseur - ' || _company END,
    'text', CASE WHEN _en THEN E'Hello,\n\n' || CASE WHEN _q.id IS NOT NULL THEN _company || ' invites you to quote for request ' || _q.rfq_number || coalesce(', before ' || _due, '') || E'.\n\n'
                           ELSE _company || E' opens its supplier portal to you: orders, delivery dates, quotations and invoices.\n\n' END
                      || E'Your personal link:\n' || qerp_module_internal.portal_link(_a) || E'\n\nA one-time code will be sent to this address each time you sign in. We never ask for your bank details there.\n\nBest regards,\n' || _company
                 ELSE E'Bonjour,\n\n' || CASE WHEN _q.id IS NOT NULL THEN _company || ' vous invite à remettre un prix pour la demande ' || _q.rfq_number || coalesce(', avant le ' || _due, '') || E'.\n\n'
                           ELSE _company || E' vous ouvre son portail fournisseur : commandes, dates de livraison, demandes de prix et factures.\n\n' END
                      || E'Votre lien personnel :\n' || qerp_module_internal.portal_link(_a) || E'\n\nUn code à usage unique vous sera envoyé à cette adresse à chaque connexion. Vos coordonnées bancaires ne vous y seront jamais demandées.\n\nCordialement,\n' || _company END));
END $$;

CREATE FUNCTION public.purchase_portal_revoke(_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _s public.suppliers;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _s := qerp_module_internal.portal_supplier(_supplier);
  DELETE FROM qerp_module_internal.purchase_portal_sessions x USING qerp_module_internal.purchase_portal_accesses a WHERE a.id = x.access_id AND a.supplier_id = _s.id;
  UPDATE qerp_module_internal.purchase_portal_accesses a SET revoked_at = now(), revoked_by = auth.uid() WHERE a.supplier_id = _s.id AND a.revoked_at IS NULL;
  RETURN qerp_module_internal.portal_access_json(_s);
END $$;

-- ─── Entrée du fournisseur : réservée au serveur (service_role, qerp_api) ───
-- Les refus portent une clé stable, traduite par l'écran du portail (français, anglais).

CREATE FUNCTION public.purchase_portal_invited(_access uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$ UPDATE qerp_module_internal.purchase_portal_accesses SET invited_at = now() WHERE id = _access $$;

CREATE FUNCTION public.purchase_portal_code(_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _a qerp_module_internal.purchase_portal_accesses; _code text; _company text; _en boolean;
BEGIN
  SELECT a.* INTO _a FROM qerp_module_internal.purchase_portal_accesses a WHERE a.token = _token FOR UPDATE;
  IF qerp_module_internal.portal_access_state(_a) <> 'active' THEN RETURN jsonb_build_object('state', 'invalid_link'); END IF;
  DELETE FROM qerp_module_internal.purchase_portal_codes c WHERE c.access_id = _a.id AND c.created_at < now() - interval '1 day';
  IF EXISTS (SELECT FROM qerp_module_internal.purchase_portal_codes c WHERE c.access_id = _a.id AND c.created_at > now() - interval '1 minute') THEN RETURN jsonb_build_object('state', 'wait'); END IF;
  IF (SELECT count(*) FROM qerp_module_internal.purchase_portal_codes c WHERE c.access_id = _a.id AND c.created_at > now() - interval '1 hour') >= 6
     OR (SELECT count(*) FROM qerp_module_internal.purchase_portal_codes c WHERE c.access_id = _a.id) >= 20 THEN RETURN jsonb_build_object('state', 'too_many'); END IF;
  _code := lpad((('x' || left(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint % 1000000)::text, 6, '0');
  -- Le dernier code remplace les précédents.
  UPDATE qerp_module_internal.purchase_portal_codes c SET expires_at = now() WHERE c.access_id = _a.id AND c.expires_at > now();
  INSERT INTO qerp_module_internal.purchase_portal_codes(access_id, code_hash) VALUES (_a.id, qerp_module_internal.portal_hash(_a.id || ':' || _code));
  SELECT regexp_replace(coalesce(nullif(btrim(t.legal_name), ''), t.name), '[[:cntrl:]"<>]', ' ', 'g') INTO _company FROM public.tenants t WHERE t.id = _a.tenant_id;
  _en := _a.language = 'en';
  RETURN jsonb_build_object('state', 'sent', 'hint', left(_a.email, 1) || '***' || substr(_a.email, strpos(_a.email, '@')), 'mail', jsonb_build_object('to', _a.email, 'from_name', _company,
    'subject', CASE WHEN _en THEN 'Your sign-in code: ' ELSE 'Votre code de connexion : ' END || _code,
    'text', CASE WHEN _en THEN E'Hello,\n\nYour code for the supplier portal of ' || _company || ' is ' || _code || E'.\nIt is valid for 10 minutes. Never share it: nobody will ask you for it.\n'
                 ELSE E'Bonjour,\n\nVotre code pour le portail fournisseur de ' || _company || ' est ' || _code || E'.\nIl est valable 10 minutes. Ne le communiquez à personne : on ne vous le demandera jamais.\n' END));
END $$;

-- Rend un état et n'échoue pas : un refus par exception annulerait le décompte des essais.
CREATE FUNCTION public.purchase_portal_open(_token text, _code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _a qerp_module_internal.purchase_portal_accesses; _c qerp_module_internal.purchase_portal_codes; _session text; _until timestamptz;
BEGIN
  SELECT a.* INTO _a FROM qerp_module_internal.purchase_portal_accesses a WHERE a.token = _token FOR UPDATE;
  IF qerp_module_internal.portal_access_state(_a) <> 'active' THEN RETURN jsonb_build_object('state', 'invalid_link'); END IF;
  SELECT c.* INTO _c FROM qerp_module_internal.purchase_portal_codes c WHERE c.access_id = _a.id AND c.used_at IS NULL AND c.expires_at > now() ORDER BY c.created_at DESC LIMIT 1;
  IF NOT FOUND OR _c.attempts >= 5 THEN RETURN jsonb_build_object('state', 'code_expired'); END IF;
  IF _c.code_hash IS DISTINCT FROM qerp_module_internal.portal_hash(_a.id || ':' || regexp_replace(coalesce(_code, ''), '\s', '', 'g')) THEN
    UPDATE qerp_module_internal.purchase_portal_codes c SET attempts = c.attempts + 1 WHERE c.id = _c.id;
    UPDATE qerp_module_internal.purchase_portal_accesses a SET failures = a.failures + 1 WHERE a.id = _a.id;
    RETURN jsonb_build_object('state', 'wrong_code');
  END IF;
  UPDATE qerp_module_internal.purchase_portal_codes c SET used_at = now() WHERE c.id = _c.id;
  DELETE FROM qerp_module_internal.purchase_portal_sessions s WHERE s.access_id = _a.id AND s.expires_at <= now();
  _session := qerp_module_internal.portal_secret();
  _until := now() + make_interval(mins => (qerp_module_internal.portal_setting(_a.tenant_id) ->> 'session_minutes')::integer);
  INSERT INTO qerp_module_internal.purchase_portal_sessions(token_hash, access_id, expires_at) VALUES (qerp_module_internal.portal_hash(_session), _a.id, _until);
  UPDATE qerp_module_internal.purchase_portal_accesses a SET last_visit_at = now(), failures = 0 WHERE a.id = _a.id;
  RETURN jsonb_build_object('state', 'open', 'session', _session, 'expires_at', _until, 'language', _a.language);
END $$;

CREATE FUNCTION qerp_module_internal.portal_session(_session text) RETURNS qerp_module_internal.purchase_portal_accesses
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE _a qerp_module_internal.purchase_portal_accesses;
BEGIN
  SELECT a.* INTO _a FROM qerp_module_internal.purchase_portal_sessions s JOIN qerp_module_internal.purchase_portal_accesses a ON a.id = s.access_id
   WHERE s.token_hash = qerp_module_internal.portal_hash(_session) AND s.expires_at > now();
  IF qerp_module_internal.portal_access_state(_a) <> 'active' THEN RAISE EXCEPTION 'session_expired' USING ERRCODE = 'QG096'; END IF;
  RETURN _a;
END $$;

-- Commande de ce fournisseur, à partir de son approbation. Une commande annulée ne reste visible que si elle lui a été transmise.
CREATE FUNCTION qerp_module_internal.portal_orders(_a qerp_module_internal.purchase_portal_accesses) RETURNS SETOF public.purchase_orders
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT o.* FROM public.purchase_orders o WHERE o.tenant_id = _a.tenant_id AND o.supplier_id = _a.supplier_id
     AND (o.status IN ('approved', 'ordered', 'partially_received', 'received', 'closed')
          OR (o.status = 'cancelled' AND (o.acknowledged_at IS NOT NULL OR EXISTS (SELECT FROM public.purchase_order_emails e WHERE e.po_id = o.id AND e.status IN ('sent', 'uncertain')))))
$$;

CREATE FUNCTION qerp_module_internal.portal_order_json(_o public.purchase_orders) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT jsonb_build_object('id', _o.id, 'number', _o.po_number, 'date', _o.order_date, 'expected_date', _o.expected_date, 'confirmed_date', _o.supplier_confirmed_date,
    'confirmed', _o.acknowledged_at IS NOT NULL, 'supplier_reference', _o.supplier_reference, 'incoterm', _o.incoterm, 'currency', coalesce(_o.currency, t.currency),
    'total', CASE WHEN _o.currency IS NULL THEN _o.total ELSE _o.fx_total END, 'import', _o.supply_type = 'import',
    'status', CASE _o.status WHEN 'partially_received' THEN 'partial' WHEN 'received' THEN 'delivered' WHEN 'closed' THEN 'delivered' WHEN 'cancelled' THEN 'cancelled' ELSE 'open' END)
    FROM public.tenants t WHERE t.id = _o.tenant_id
$$;

CREATE FUNCTION qerp_module_internal.portal_home(_a qerp_module_internal.purchase_portal_accesses) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT jsonb_build_object(
    'company', jsonb_build_object('name', coalesce(nullif(btrim(t.legal_name), ''), t.name), 'address', t.address, 'phone', t.phone, 'currency', t.currency),
    'supplier', jsonb_build_object('name', s.name, 'currency', s.currency),
    'features', qerp_module_internal.portal_setting(_a.tenant_id) - ARRAY['enabled', 'portal_url', 'link_days', 'session_minutes', 'auto_confirm'],
    'orders', (SELECT coalesce(jsonb_agg(qerp_module_internal.portal_order_json(o) ORDER BY o.order_date DESC, o.created_at DESC), '[]') FROM
      (SELECT * FROM qerp_module_internal.portal_orders(_a) ORDER BY order_date DESC, created_at DESC LIMIT 300) o),
    'rfqs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'number', r.rfq_number, 'title', r.title, 'due', r.response_due, 'answer', r.answer, 'responded_at', r.responded_at,
        'open', r.status = 'sent' AND (r.response_due IS NULL OR r.response_due >= CURRENT_DATE)) ORDER BY r.sent_at DESC), '[]') FROM
      (SELECT q.*, rs.status AS answer, rs.responded_at FROM public.rfqs q JOIN public.rfq_suppliers rs ON rs.rfq_id = q.id AND rs.supplier_id = _a.supplier_id
        WHERE q.tenant_id = _a.tenant_id AND q.status IN ('sent', 'awarded') ORDER BY q.sent_at DESC LIMIT 100) r),
    'invoices', CASE WHEN (qerp_module_internal.portal_setting(_a.tenant_id) ->> 'show_payments')::boolean THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('number', i.invoice_number, 'date', i.invoice_date,
        'due', CASE WHEN i.approval_status = 'approved' THEN i.due_date END, 'currency', coalesce(i.currency, t.currency), 'total', CASE WHEN i.currency IS NULL THEN i.total ELSE i.fx_total END,
        'status', CASE WHEN i.approval_status <> 'approved' THEN 'received' WHEN i.status = 'paid' THEN 'paid' WHEN i.amount_paid > 0 THEN 'partial' ELSE 'approved' END, 'paid_on', i.paid_on) ORDER BY i.invoice_date DESC), '[]') FROM
      (SELECT f.* FROM public.ap_invoices f WHERE f.tenant_id = _a.tenant_id AND f.supplier_id = _a.supplier_id
        -- Un brouillon saisi par la société reste interne.
        AND (f.approval_status IN ('submitted', 'approved') OR EXISTS (SELECT FROM public.purchase_portal_submissions d WHERE d.ap_invoice_id = f.id)) ORDER BY invoice_date DESC LIMIT 200) i) END,
    -- « Remplacée » ne dit rien au fournisseur : il voit sa dernière réponse.
    'submissions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'status', x.status, 'comment', CASE WHEN x.status = 'rejected' THEN x.comment END, 'created_at', x.created_at,
        'po_id', x.po_id, 'rfq_id', x.rfq_id, 'number', coalesce(x.data ->> 'invoice_number', x.po_number, x.rfq_number), 'date', coalesce(x.data ->> 'expected_date', x.data ->> 'eta')) ORDER BY x.created_at DESC), '[]') FROM
      (SELECT p.*, o.po_number, r.rfq_number FROM public.purchase_portal_submissions p LEFT JOIN public.purchase_orders o ON o.id = p.po_id LEFT JOIN public.rfqs r ON r.id = p.rfq_id
        WHERE p.tenant_id = _a.tenant_id AND p.supplier_id = _a.supplier_id AND p.status <> 'superseded' ORDER BY p.created_at DESC LIMIT 100) x))
    FROM public.tenants t JOIN public.suppliers s ON s.id = _a.supplier_id AND s.tenant_id = t.id WHERE t.id = _a.tenant_id
$$;

CREATE FUNCTION qerp_module_internal.portal_order_detail(_a qerp_module_internal.purchase_portal_accesses, _po uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE _o public.purchase_orders;
BEGIN
  SELECT o.* INTO _o FROM qerp_module_internal.portal_orders(_a) o WHERE o.id = _po;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'QG096'; END IF;
  RETURN qerp_module_internal.portal_order_json(_o) || jsonb_build_object('has_pdf', coalesce((qerp_module_internal.latest_po_edition(_a.tenant_id, _po)).status = 'ready', false),
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', i.code, 'description', l.description, 'unit', coalesce(l.entry_unit_code, u.code, i.unit),
        'quantity', coalesce(l.entry_quantity, l.quantity), 'unit_price', coalesce(l.entry_unit_price, CASE WHEN _o.currency IS NULL THEN l.unit_cost ELSE l.fx_unit_cost END),
        'total', CASE WHEN _o.currency IS NULL THEN l.total ELSE l.fx_total END,
        -- Reste à livrer dans l'unité de la commande.
        'remaining', CASE WHEN l.quantity > 0 THEN trim_scale(round(public.po_line_open(l.id) * coalesce(l.entry_quantity, l.quantity) / l.quantity, 4)) ELSE 0 END) ORDER BY l.line_seq), '[]')
      FROM public.po_lines l LEFT JOIN public.items i ON i.id = l.item_id LEFT JOIN public.inventory_units u ON u.id = i.unit_id WHERE l.po_id = _po));
END $$;

CREATE FUNCTION qerp_module_internal.portal_rfq_detail(_a qerp_module_internal.purchase_portal_accesses, _rfq uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE _out jsonb;
BEGIN
  SELECT jsonb_build_object('id', r.id, 'number', r.rfq_number, 'title', r.title, 'due', r.response_due, 'open', r.status = 'sent' AND (r.response_due IS NULL OR r.response_due >= CURRENT_DATE),
      'answer', rs.status, 'currency', rs.currency, 'valid_until', rs.valid_until, 'payment_terms', rs.payment_terms, 'incoterm', rs.incoterm, 'reference', rs.supplier_reference,
      'currencies', (SELECT jsonb_agg(c.code ORDER BY c.code) FROM (SELECT t.currency AS code FROM public.tenants t WHERE t.id = _a.tenant_id
                       UNION SELECT e.currency FROM public.exchange_rates e WHERE (e.tenant_id = _a.tenant_id OR e.tenant_id IS NULL) AND public.exchange_rate_at(_a.tenant_id, e.currency, CURRENT_DATE) IS NOT NULL) c),
      'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'item', i.code, 'description', l.description, 'quantity', trim_scale(coalesce(l.entry_quantity, l.quantity)), 'unit', coalesce(l.entry_unit_code, l.base_unit_code, i.unit), 'needed_by', l.needed_by,
          'unit_price', trim_scale(q.unit_price), 'lead_time_days', q.lead_time_days, 'min_quantity', trim_scale(q.min_quantity), 
          -- Une note saisie par l'acheteur est interne.
          'notes', CASE WHEN rs.from_portal THEN q.notes END) ORDER BY l.line_no), '[]')
        FROM public.rfq_lines l LEFT JOIN public.items i ON i.id = l.item_id LEFT JOIN public.rfq_quotes q ON q.rfq_line_id = l.id AND q.supplier_id = _a.supplier_id WHERE l.rfq_id = r.id))
    INTO _out FROM public.rfqs r JOIN public.rfq_suppliers rs ON rs.rfq_id = r.id AND rs.supplier_id = _a.supplier_id
   WHERE r.id = _rfq AND r.tenant_id = _a.tenant_id AND r.status IN ('sent', 'awarded');
  IF _out IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'QG096'; END IF;
  RETURN _out;
END $$;

-- Texte libre du fournisseur : borné, sans caractère de contrôle.
CREATE FUNCTION qerp_module_internal.portal_text(_data jsonb, _key text, _max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$ SELECT nullif(btrim(left(regexp_replace(_data ->> _key, '[\x01-\x09\x0b-\x1f\x7f]', ' ', 'g'), _max)), '') $$;
CREATE FUNCTION qerp_module_internal.portal_day(_data jsonb, _key text, _from date, _to date) RETURNS date
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE _day date;
BEGIN
  IF nullif(btrim(_data ->> _key), '') IS NULL THEN RETURN NULL; END IF;
  IF _data ->> _key !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'invalid_date' USING ERRCODE = 'QG096'; END IF;
  _day := (_data ->> _key)::date;
  IF _day < _from OR _day > _to THEN RAISE EXCEPTION 'invalid_date' USING ERRCODE = 'QG096'; END IF;
  RETURN _day;
END $$;

CREATE FUNCTION public.purchase_portal_call(_session text, _action text, _data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _a qerp_module_internal.purchase_portal_accesses := qerp_module_internal.portal_session(_session); _set jsonb := qerp_module_internal.portal_setting(_a.tenant_id);
        _o public.purchase_orders; _day date; _ref text; _note text; _clean jsonb; _id uuid; _auto boolean; _r public.rfqs; _n integer; _cur text; _net numeric; _tax numeric; _path text;
BEGIN
  IF _action = 'home' THEN RETURN qerp_module_internal.portal_home(_a); END IF;
  IF _action = 'order' THEN RETURN qerp_module_internal.portal_order_detail(_a, (_data ->> 'po_id')::uuid); END IF;
  IF _action = 'rfq' THEN RETURN qerp_module_internal.portal_rfq_detail(_a, (_data ->> 'rfq_id')::uuid); END IF;
  IF _action = 'logout' THEN DELETE FROM qerp_module_internal.purchase_portal_sessions s WHERE s.token_hash = qerp_module_internal.portal_hash(_session); RETURN '{}'; END IF;
  -- Le chemin du fichier et l'empreinte viennent du serveur ; il demande d'abord la société.
  IF _action = 'whoami' THEN RETURN jsonb_build_object('tenant_id', _a.tenant_id, 'max_size_mb', least((public.attachment_setting(_a.tenant_id)).max_size_mb, 10)); END IF;

  IF _action NOT IN ('confirm', 'ship', 'quote', 'invoice') OR _action IS NULL THEN RAISE EXCEPTION 'unknown_action' USING ERRCODE = 'QG096'; END IF;
  IF NOT (_set ->> CASE _action WHEN 'confirm' THEN 'allow_confirmations' WHEN 'ship' THEN 'allow_shipments' WHEN 'quote' THEN 'allow_quotes' ELSE 'allow_invoices' END)::boolean THEN
    RAISE EXCEPTION 'feature_closed' USING ERRCODE = 'QG096';
  END IF;
  -- Une réponse à la fois par fournisseur : un double clic ne dépose pas deux fois.
  PERFORM FROM qerp_module_internal.purchase_portal_accesses a WHERE a.id = _a.id FOR UPDATE;
  IF (SELECT count(*) FROM public.purchase_portal_submissions p WHERE p.supplier_id = _a.supplier_id AND p.created_at > now() - interval '1 day') >= 200 THEN RAISE EXCEPTION 'too_many' USING ERRCODE = 'QG096'; END IF;
  _note := qerp_module_internal.portal_text(_data, 'comment', 1000);
  _ref := qerp_module_internal.portal_text(_data, 'reference', 80);

  IF _action IN ('confirm', 'ship') THEN
    SELECT o.* INTO _o FROM public.purchase_orders o WHERE o.id = (_data ->> 'po_id')::uuid AND o.tenant_id = _a.tenant_id AND o.supplier_id = _a.supplier_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'QG096'; END IF;
    IF _o.status NOT IN ('approved', 'ordered', 'partially_received') THEN RAISE EXCEPTION 'order_closed' USING ERRCODE = 'QG096'; END IF;
  END IF;

  IF _action = 'confirm' THEN
    _day := qerp_module_internal.portal_day(_data, 'expected_date', _o.order_date, CURRENT_DATE + 1095);
    IF _day IS NULL THEN RAISE EXCEPTION 'date_required' USING ERRCODE = 'QG096'; END IF;
    -- Commande sans date demandée : l'acheteur regarde la date proposée.
    _auto := coalesce((_set ->> 'auto_confirm')::boolean AND _note IS NULL AND _day = coalesce(_o.supplier_confirmed_date, _o.expected_date), false);
    -- Une date déjà passée ne se promet pas ; celle de la commande, dépassée, se reconfirme avec une nouvelle date.
    -- Un jour de marge : le fournisseur saisit sa date locale, le serveur compte en UTC.
    IF _day < CURRENT_DATE - 1 THEN RAISE EXCEPTION 'invalid_date' USING ERRCODE = 'QG096'; END IF;
    UPDATE public.purchase_portal_submissions p SET status = 'superseded', decided_at = now() WHERE p.po_id = _o.id AND p.kind = 'confirmation' AND p.status = 'pending';
    INSERT INTO public.purchase_portal_submissions(tenant_id, supplier_id, kind, po_id, data, status, automatic, decided_at)
    VALUES (_a.tenant_id, _a.supplier_id, 'confirmation', _o.id, jsonb_strip_nulls(jsonb_build_object('expected_date', _day, 'previous_date', coalesce(_o.supplier_confirmed_date, _o.expected_date), 'reference', _ref, 'comment', _note)),
      CASE WHEN _auto THEN 'accepted' ELSE 'pending' END, _auto, CASE WHEN _auto THEN now() END) RETURNING id INTO _id;
    IF _auto THEN
      UPDATE public.purchase_orders o SET supplier_reference = coalesce(_ref, o.supplier_reference), supplier_confirmed_date = _day, acknowledged_at = now(), acknowledged_by = NULL,
             status = CASE WHEN o.status = 'approved' THEN 'ordered' ELSE o.status END WHERE o.id = _o.id;
      INSERT INTO public.purchase_order_followup_log(tenant_id, po_id, event, old_date, new_date, supplier_reference, details)
      VALUES (_a.tenant_id, _o.id, 'acknowledged', coalesce(_o.supplier_confirmed_date, _o.expected_date), _day, _ref, jsonb_build_object('portal', true));
    END IF;
    RETURN jsonb_build_object('id', _id, 'status', CASE WHEN _auto THEN 'accepted' ELSE 'pending' END);
  END IF;

  IF _action = 'ship' THEN
    _clean := jsonb_strip_nulls(jsonb_build_object('carrier', qerp_module_internal.portal_text(_data, 'carrier', 120), 'bill_of_lading', upper(qerp_module_internal.portal_text(_data, 'bill_of_lading', 60)),
      'containers', upper(qerp_module_internal.portal_text(_data, 'containers', 300)), 'vessel', qerp_module_internal.portal_text(_data, 'vessel', 120), 'comment', _note,
      'transport_mode', CASE WHEN _data ->> 'transport_mode' IN ('sea', 'air', 'road', 'rail', 'multimodal') THEN _data ->> 'transport_mode' END,
      'departure_date', qerp_module_internal.portal_day(_data, 'departure_date', _o.order_date, CURRENT_DATE + 365), 'eta', qerp_module_internal.portal_day(_data, 'eta', CURRENT_DATE - 30, CURRENT_DATE + 730)));
    IF NOT _clean ?| ARRAY['carrier', 'bill_of_lading', 'containers', 'departure_date', 'eta'] THEN RAISE EXCEPTION 'shipment_empty' USING ERRCODE = 'QG096'; END IF;
    IF (_clean ->> 'eta')::date < (_clean ->> 'departure_date')::date THEN RAISE EXCEPTION 'invalid_date' USING ERRCODE = 'QG096'; END IF;
    UPDATE public.purchase_portal_submissions p SET status = 'superseded', decided_at = now() WHERE p.po_id = _o.id AND p.kind = 'shipment' AND p.status = 'pending';
    INSERT INTO public.purchase_portal_submissions(tenant_id, supplier_id, kind, po_id, data) VALUES (_a.tenant_id, _a.supplier_id, 'shipment', _o.id, _clean) RETURNING id INTO _id;
    RETURN jsonb_build_object('id', _id, 'status', 'pending');
  END IF;

  IF _action = 'quote' THEN
    SELECT r.* INTO _r FROM public.rfqs r JOIN public.rfq_suppliers rs ON rs.rfq_id = r.id AND rs.supplier_id = _a.supplier_id WHERE r.id = (_data ->> 'rfq_id')::uuid AND r.tenant_id = _a.tenant_id FOR UPDATE OF r;
    IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'QG096'; END IF;
    IF _r.status <> 'sent' OR _r.response_due < CURRENT_DATE THEN RAISE EXCEPTION 'rfq_closed' USING ERRCODE = 'QG096'; END IF;
    _cur := nullif(upper(btrim(_data ->> 'currency')), '');
    IF _cur !~ '^[A-Z]{3}$' OR (_cur IS NOT NULL AND public.exchange_rate_at(_a.tenant_id, _cur, CURRENT_DATE) IS NULL) THEN RAISE EXCEPTION 'currency_unknown' USING ERRCODE = 'QG096'; END IF;
    IF _cur = (SELECT t.currency FROM public.tenants t WHERE t.id = _a.tenant_id) THEN _cur := NULL; END IF;
    _clean := CASE WHEN jsonb_typeof(_data -> 'quotes') = 'array' THEN _data -> 'quotes' ELSE '[]' END;
    IF jsonb_array_length(_clean) > 1000 OR (SELECT count(*) <> count(DISTINCT q ->> 'line_id') FROM jsonb_array_elements(_clean) q)
       OR EXISTS (SELECT FROM jsonb_array_elements(_clean) q WHERE NOT coalesce(q ->> 'unit_price' ~ '^[0-9]{1,12}([.][0-9]{1,4})?$', false) OR (q ->> 'unit_price')::numeric = 0
                    OR coalesce(q ->> 'lead_time_days', '') !~ '^[0-9]{0,4}$' OR coalesce(q ->> 'min_quantity', '') !~ '^([0-9]{1,12}([.][0-9]{1,4})?)?$') THEN
      RAISE EXCEPTION 'invalid_quote' USING ERRCODE = 'QG096';
    END IF;
    -- Décliner est un geste à part : une offre vide n'est pas un refus de coter.
    IF jsonb_array_length(_clean) = 0 AND (_data ->> 'decline')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'invalid_quote' USING ERRCODE = 'QG096'; END IF;
    IF coalesce(_data ->> 'payment_terms', '') !~ '^[0-9]{0,3}$' THEN RAISE EXCEPTION 'invalid_quote' USING ERRCODE = 'QG096'; END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('line_id', q ->> 'line_id', 'unit_price', q ->> 'unit_price', 'lead_time_days', q ->> 'lead_time_days', 'min_quantity', q ->> 'min_quantity',
      'notes', qerp_module_internal.portal_text(q, 'notes', 300))), '[]') INTO _clean FROM jsonb_array_elements(_clean) q;
    _n := qerp_module_internal.rfq_store_quote(_a.tenant_id, _r.id, _a.supplier_id, _clean, _cur, qerp_module_internal.portal_day(_data, 'valid_until', CURRENT_DATE, CURRENT_DATE + 1095),
      nullif(_data ->> 'payment_terms', '')::integer, CASE WHEN _data ->> 'incoterm' IN ('EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP') THEN _data ->> 'incoterm' END, _ref, NULL);
    INSERT INTO public.purchase_portal_submissions(tenant_id, supplier_id, kind, rfq_id, data, status, automatic, decided_at)
    VALUES (_a.tenant_id, _a.supplier_id, 'quote', _r.id, jsonb_strip_nulls(jsonb_build_object('lines', _n, 'quotes', _clean, 'currency', _cur, 'reference', _ref)), 'accepted', true, now()) RETURNING id INTO _id;
    RETURN jsonb_build_object('id', _id, 'status', 'accepted', 'lines', _n);
  END IF;

  -- Facture : fichier déjà posé par le serveur, montants annoncés par le fournisseur.
  _ref := qerp_module_internal.portal_text(_data, 'invoice_number', 60);
  IF _ref IS NULL THEN RAISE EXCEPTION 'invoice_number_required' USING ERRCODE = 'QG096'; END IF;
  IF EXISTS (SELECT FROM public.ap_invoices i WHERE i.tenant_id = _a.tenant_id AND i.supplier_id = _a.supplier_id AND lower(btrim(i.invoice_number)) = lower(_ref))
     OR EXISTS (SELECT FROM public.purchase_portal_submissions p WHERE p.supplier_id = _a.supplier_id AND p.kind = 'invoice' AND p.status = 'pending' AND lower(p.data ->> 'invoice_number') = lower(_ref)) THEN
    RAISE EXCEPTION 'invoice_duplicate' USING ERRCODE = 'QG096';
  END IF;
  -- Un jour de marge : il est déjà demain chez un fournisseur en avance sur l'UTC.
  _day := qerp_module_internal.portal_day(_data, 'invoice_date', CURRENT_DATE - 1095, CURRENT_DATE + 1);
  IF _day IS NULL THEN RAISE EXCEPTION 'date_required' USING ERRCODE = 'QG096'; END IF;
  IF NOT coalesce(_data ->> 'subtotal' ~ '^[0-9]{1,13}([.][0-9]{1,2})?$', false) OR coalesce(_data ->> 'tax_amount', '') !~ '^([0-9]{1,13}([.][0-9]{1,2})?)?$' THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'QG096'; END IF;
  _net := (_data ->> 'subtotal')::numeric; _tax := coalesce(nullif(_data ->> 'tax_amount', '')::numeric, 0);
  IF _net <= 0 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'QG096'; END IF;
  IF nullif(_data ->> 'po_id', '') IS NOT NULL THEN
    SELECT o.* INTO _o FROM qerp_module_internal.portal_orders(_a) o WHERE o.id = (_data ->> 'po_id')::uuid AND o.status <> 'cancelled';
    IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'QG096'; END IF;
  END IF;
  _path := _data ->> 'storage_path';
  IF _path IS NULL OR _path !~ ('^' || _a.tenant_id || '/purchase_portal/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$') OR _path ~ '\.\.' OR _data ->> 'mime_type' NOT IN ('application/pdf', 'image/png', 'image/jpeg') THEN
    RAISE EXCEPTION 'invalid_file' USING ERRCODE = 'QG096';
  END IF;
  -- Devise de la commande citée ; sans commande, celle de la fiche.
  _cur := CASE WHEN _o.id IS NOT NULL THEN _o.currency ELSE (SELECT s.currency FROM public.suppliers s WHERE s.id = _a.supplier_id) END;
  INSERT INTO public.purchase_portal_submissions(tenant_id, supplier_id, kind, po_id, data, file_name, mime_type, size_bytes, sha256, storage_path)
  VALUES (_a.tenant_id, _a.supplier_id, 'invoice', _o.id, jsonb_strip_nulls(jsonb_build_object('invoice_number', _ref, 'invoice_date', _day, 'subtotal', _net, 'tax_amount', _tax, 'total', _net + _tax,
      'currency', coalesce(_cur, (SELECT t.currency FROM public.tenants t WHERE t.id = _a.tenant_id)), 'comment', _note)),
    left(regexp_replace(_data ->> 'file_name', '[[:cntrl:]"<>/\\]', '_', 'g'), 200), _data ->> 'mime_type', (_data ->> 'size_bytes')::bigint, lower(_data ->> 'sha256'), _path) RETURNING id INTO _id;
  RETURN jsonb_build_object('id', _id, 'status', 'pending');
END $$;

-- Bon de commande archivé à remettre au fournisseur : le serveur lit le fichier et vérifie son empreinte.
CREATE FUNCTION public.purchase_portal_document(_session text, _po uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _a qerp_module_internal.purchase_portal_accesses := qerp_module_internal.portal_session(_session); _d public.issued_documents;
BEGIN
  IF NOT EXISTS (SELECT FROM qerp_module_internal.portal_orders(_a) o WHERE o.id = _po) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'QG096'; END IF;
  _d := qerp_module_internal.latest_po_edition(_a.tenant_id, _po);
  IF _d.status IS DISTINCT FROM 'ready' THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'QG096'; END IF;
  RETURN jsonb_build_object('id', _d.id, 'tenant_id', _d.tenant_id, 'storage_path', _d.storage_path, 'pdf_sha256', _d.pdf_sha256, 'reference', _d.reference);
END $$;

-- ─── Décision, avec les droits de la personne connectée ───

CREATE FUNCTION public.purchase_portal_decide(_id uuid, _accept boolean, _comment text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _p public.purchase_portal_submissions; _o public.purchase_orders; _f public.import_files; _note text := nullif(btrim(left(_comment, 500)), '');
        _d jsonb; _invoice uuid; _base text; _day date; _right text;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  SELECT p.* INTO _p FROM public.purchase_portal_submissions p WHERE p.id = _id AND p.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Réponse introuvable dans la société' USING ERRCODE = 'QG096'; END IF;
  _d := _p.data;
  IF _p.po_id IS NOT NULL THEN SELECT o.* INTO _o FROM public.purchase_orders o WHERE o.id = _p.po_id AND o.tenant_id = _tenant FOR UPDATE; END IF;
  IF _p.kind = 'shipment' THEN
    SELECT f.* INTO _f FROM public.import_files f JOIN public.import_file_orders l ON l.import_file_id = f.id AND l.role = 'goods' WHERE l.po_id = _p.po_id AND f.tenant_id = _tenant ORDER BY f.created_at DESC LIMIT 1 FOR UPDATE OF f;
  END IF;
  _right := CASE WHEN _p.kind = 'invoice' THEN 'ap.invoice' WHEN _p.kind = 'shipment' AND _o.supply_type = 'import' THEN 'procurement.import' ELSE 'procurement.followup' END;
  IF public.has_permission(auth.uid(), _right) IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT c.label FROM public.erp_permission_catalog c WHERE c.code = _right) USING ERRCODE = '42501';
  END IF;
  IF _p.status <> 'pending' THEN RAISE EXCEPTION 'Cette réponse a déjà été traitée ou remplacée' USING ERRCODE = 'QG096'; END IF;

  IF _accept IS NOT TRUE THEN
    IF _note IS NULL THEN RAISE EXCEPTION 'Indiquez le motif du refus : le fournisseur le lira' USING ERRCODE = 'QG096'; END IF;
    UPDATE public.purchase_portal_submissions SET status = 'rejected', comment = _note, decided_by = auth.uid(), decided_at = now() WHERE id = _id;
    RETURN jsonb_build_object('status', 'rejected');
  END IF;

  IF _p.kind = 'confirmation' THEN
    _day := (_d ->> 'expected_date')::date;
    IF _o.acknowledged_at IS NULL THEN PERFORM qerp_module_internal.acknowledge_purchase_order(_o.id, coalesce(_d ->> 'reference', _o.supplier_reference), _day);
    ELSE
      PERFORM qerp_module_internal.reschedule_purchase_order(_o.id, _day, 'Portail fournisseur' || coalesce(' : ' || (_d ->> 'comment'), ''));
      IF _d ->> 'reference' IS NOT NULL THEN UPDATE public.purchase_orders SET supplier_reference = _d ->> 'reference' WHERE id = _o.id; END IF;
    END IF;
  ELSIF _p.kind = 'shipment' THEN
    IF _o.status NOT IN ('approved', 'ordered', 'partially_received') THEN RAISE EXCEPTION 'La commande % n''attend plus de livraison', _o.po_number USING ERRCODE = 'QG096'; END IF;
    IF _o.supply_type = 'import' THEN
      IF _f.id IS NULL THEN RAISE EXCEPTION 'Ouvrez d''abord le dossier d''import de la commande %', _o.po_number USING ERRCODE = 'QG096'; END IF;
      IF EXISTS (SELECT FROM public.shipment_trackings t WHERE t.import_file_id = _f.id AND t.status NOT IN ('stopped', 'finished'))
         AND (coalesce(_d ->> 'bill_of_lading', _f.bill_of_lading) IS DISTINCT FROM _f.bill_of_lading OR coalesce(_d ->> 'containers', _f.containers) IS DISTINCT FROM _f.containers) THEN
        RAISE EXCEPTION 'Dossier % : arrêtez le suivi automatique avant de changer le connaissement ou le conteneur', _f.file_number USING ERRCODE = 'QG096';
      END IF;
      UPDATE public.import_files f SET carrier = coalesce(_d ->> 'carrier', f.carrier), bill_of_lading = coalesce(_d ->> 'bill_of_lading', f.bill_of_lading), containers = coalesce(_d ->> 'containers', f.containers),
             vessel = coalesce(_d ->> 'vessel', f.vessel), transport_mode = coalesce(_d ->> 'transport_mode', f.transport_mode), etd = coalesce((_d ->> 'departure_date')::date, f.etd), eta = coalesce((_d ->> 'eta')::date, f.eta)
       WHERE f.id = _f.id;
    ELSIF (_d ->> 'eta')::date >= _o.order_date AND (_d ->> 'eta')::date IS DISTINCT FROM coalesce(_o.supplier_confirmed_date, _o.expected_date) THEN
      PERFORM qerp_module_internal.reschedule_purchase_order(_o.id, (_d ->> 'eta')::date, 'Portail fournisseur : expédition annoncée');
    END IF;
  ELSIF _p.kind = 'invoice' THEN
    PERFORM public.require_company_module('AP');
    SELECT t.currency INTO _base FROM public.tenants t WHERE t.id = _tenant;
    IF EXISTS (SELECT FROM public.ap_invoices i WHERE i.tenant_id = _tenant AND i.supplier_id = _p.supplier_id AND lower(btrim(i.invoice_number)) = lower(_d ->> 'invoice_number')) THEN
      RAISE EXCEPTION 'La facture % de ce fournisseur est déjà enregistrée : refusez ce dépôt', _d ->> 'invoice_number' USING ERRCODE = 'QG096';
    END IF;
    -- Brouillon seulement : lignes, TVA par ligne, rapprochement et approbation restent ceux d'une facture saisie.
    INSERT INTO public.ap_invoices(tenant_id, invoice_number, supplier_id, invoice_date, subtotal, tax_amount, total, control_total, po_id, currency, fx_subtotal, fx_tax_amount, invoice_received_date, created_by)
    VALUES (_tenant, _d ->> 'invoice_number', _p.supplier_id, (_d ->> 'invoice_date')::date, (_d ->> 'subtotal')::numeric, (_d ->> 'tax_amount')::numeric, (_d ->> 'total')::numeric, (_d ->> 'total')::numeric, _p.po_id,
      nullif(_d ->> 'currency', _base), CASE WHEN _d ->> 'currency' <> _base THEN (_d ->> 'subtotal')::numeric END, CASE WHEN _d ->> 'currency' <> _base THEN (_d ->> 'tax_amount')::numeric END,
      _p.created_at::date, auth.uid()) RETURNING id INTO _invoice;
    INSERT INTO public.document_attachments(tenant_id, doc_type, doc_id, category_id, file_name, mime_type, size_bytes, sha256, storage_path, note, uploaded_by)
    VALUES (_tenant, 'ap_invoice', _invoice, (SELECT c.id FROM public.attachment_categories c WHERE c.tenant_id = _tenant AND c.is_active AND 'ap_invoice' = ANY (c.required_for) ORDER BY c.sort_order LIMIT 1),
      _p.file_name, _p.mime_type, _p.size_bytes, _p.sha256, _p.storage_path, 'Déposée par le fournisseur sur le portail', auth.uid());
  ELSE RAISE EXCEPTION 'Cette réponse ne se décide pas' USING ERRCODE = 'QG096';
  END IF;
  UPDATE public.purchase_portal_submissions SET status = 'accepted', comment = _note, decided_by = auth.uid(), decided_at = now(), ap_invoice_id = _invoice WHERE id = _id;
  RETURN jsonb_build_object('status', 'accepted', 'ap_invoice_id', _invoice);
END $$;

-- ─── Lien dans le courriel de commande (V652) ───

-- Le brouillon porte un repère : le lien personnel n'est ni gardé dans l'historique, ni envoyé à une autre adresse que celle de la fiche.
CREATE FUNCTION qerp_module_internal.portal_mail_texts(_tenant uuid, _supplier uuid, _texts jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN EXISTS (SELECT FROM qerp_module_internal.purchase_portal_accesses a WHERE a.supplier_id = _supplier AND a.tenant_id = _tenant AND qerp_module_internal.portal_access_state(a) = 'active')
    THEN _texts || jsonb_build_object('message_fr', (_texts ->> 'message_fr') || E'\n\nConsulter et confirmer cette commande en ligne :\n[lien personnel du fournisseur]',
      'message_en', (_texts ->> 'message_en') || E'\n\nView and confirm this order online:\n[supplier personal link]') ELSE _texts END
$$;
CREATE FUNCTION qerp_module_internal.portal_mail_message(_mail public.purchase_order_emails) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT coalesce((SELECT replace(replace(_mail.message, '[lien personnel du fournisseur]', x.link), '[supplier personal link]', x.link)
      FROM (SELECT qerp_module_internal.portal_link(a) AS link FROM public.purchase_orders o JOIN qerp_module_internal.purchase_portal_accesses a ON a.supplier_id = o.supplier_id AND a.tenant_id = o.tenant_id
             WHERE o.id = _mail.po_id AND o.tenant_id = _mail.tenant_id AND lower(a.email) = lower(_mail.recipient) AND qerp_module_internal.portal_access_state(a) = 'active' LIMIT 1) x),
    regexp_replace(_mail.message, '(\n*[^\n]*\n)?\[(lien personnel du fournisseur|supplier personal link)\]', '', 'g'))
$$;
DO $$
DECLARE _def text := pg_get_functiondef('public.purchase_order_email_draft(uuid)'::regprocedure); _from text := 'RETURN jsonb_build_object(''enabled'', _set -> ''enabled'''; _new text;
BEGIN
  _new := replace(_def, _from, '_texts := qerp_module_internal.portal_mail_texts(_tenant, _order.supplier_id, _texts);' || E'\n  ' || _from);
  IF _new = _def THEN RAISE EXCEPTION 'purchase_order_email_draft : point de modification introuvable'; END IF;
  EXECUTE _new;
  _def := pg_get_functiondef('public.purchase_order_email_claim(uuid, uuid)'::regprocedure);
  _new := replace(_def, 'RETURN to_jsonb(_row) || ', 'RETURN to_jsonb(_row) || jsonb_build_object(''message'', qerp_module_internal.portal_mail_message(_row)) || ');
  IF _new = _def THEN RAISE EXCEPTION 'purchase_order_email_claim : point de modification introuvable'; END IF;
  EXECUTE _new;
END $$;

-- ─── Alertes : réponse à traiter ───

ALTER FUNCTION qerp_module_internal.purchasing_alerts(uuid) RENAME TO purchasing_document_alerts;
CREATE FUNCTION qerp_module_internal.purchasing_alerts(_tenant uuid)
RETURNS TABLE(module text, source_key text, alert_type text, severity text, title text, message text, link text, params jsonb)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT * FROM qerp_module_internal.purchasing_document_alerts(_tenant)
  UNION ALL
  SELECT CASE p.kind WHEN 'invoice' THEN 'ap' ELSE 'procurement' END, 'purchase-portal:' || p.id, 'purchase_portal_' || p.kind, 'info',
         CASE p.kind WHEN 'invoice' THEN 'Facture déposée : ' WHEN 'shipment' THEN 'Expédition annoncée : ' ELSE 'Réponse du fournisseur : ' END || coalesce(p.data ->> 'invoice_number', o.po_number, ''),
         s.name || ' attend votre réponse sur le portail.',
         CASE p.kind WHEN 'invoice' THEN '/payables/transactions?tab=portal' ELSE '/procurement/transactions?tab=portal' END,
         jsonb_build_object('number', coalesce(p.data ->> 'invoice_number', o.po_number, ''), 'supplier', s.name)
    FROM public.purchase_portal_submissions p JOIN public.suppliers s ON s.id = p.supplier_id LEFT JOIN public.purchase_orders o ON o.id = p.po_id
   WHERE p.tenant_id = _tenant AND p.status = 'pending' AND EXISTS (SELECT FROM public.tenant_modules m WHERE m.tenant_id = _tenant AND m.module_name = 'Procurement' AND m.status = 'active')
$$;

-- ─── Droits d'exécution ───

DO $$
DECLARE _f regprocedure; _role text;
BEGIN
  FOR _f IN SELECT p.oid::regprocedure FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'qerp_module_internal' AND (p.proname LIKE 'portal\_%' OR p.proname IN ('rfq_store_quote', 'record_rfq_quote', 'purchasing_alerts', 'purchasing_document_alerts')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', _f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.purchase_portal_settings_read(), public.purchase_portal_settings_save(jsonb), public.purchase_portal_access_read(uuid), public.purchase_portal_invite(uuid, text, uuid),
  public.purchase_portal_revoke(uuid), public.purchase_portal_decide(uuid, boolean, text), public.purchase_portal_invited(uuid), public.purchase_portal_code(text), public.purchase_portal_open(text, text),
  public.purchase_portal_call(text, text, jsonb), public.purchase_portal_document(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_portal_settings_read(), public.purchase_portal_settings_save(jsonb), public.purchase_portal_access_read(uuid), public.purchase_portal_invite(uuid, text, uuid),
  public.purchase_portal_revoke(uuid), public.purchase_portal_decide(uuid, boolean, text) TO authenticated;
DO $$
DECLARE _role text;
BEGIN
  FOR _role IN SELECT r.rolname FROM pg_catalog.pg_roles r WHERE r.rolname IN ('service_role', 'qerp_api') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.purchase_portal_invited(uuid), public.purchase_portal_code(text), public.purchase_portal_open(text, text), public.purchase_portal_call(text, text, jsonb), public.purchase_portal_document(text, uuid) TO %I', _role);
  END LOOP;
END $$;

SELECT public.install_tenant_isolation_triggers();
