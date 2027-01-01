-- V714 : CRM, lot 6 « Cartes de visite » : la carte de chaque membre, à partager par QR code.
--
-- Nom, société et adresse viennent du profil et de l'identité de la société ; fonction, téléphone et e-mail sont proposés depuis la
-- fiche employé et le compte tant que le membre n'a rien enregistré. La société choisit ce que montrent ses cartes, ou les désactive.
-- Chacun ne lit et n'écrit que sa carte, par crm_card_read et crm_card_save.

ALTER TABLE public.crm_settings
  ADD COLUMN cards_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN card_fields text[] NOT NULL DEFAULT '{position,phone,email,address,website}'
    CHECK (card_fields <@ '{position,phone,email,address,website}'::text[] AND array_position(card_fields, NULL) IS NULL),
  ADD COLUMN card_website text CHECK (card_website ~ '^https?://[^\s]+$' AND length(card_website) <= 200),
  ADD COLUMN card_template text NOT NULL DEFAULT 'classic' CHECK (card_template IN ('classic','modern','elegant')),
  ADD COLUMN card_color text NOT NULL DEFAULT '#0062db' CHECK (card_color ~ '^#[0-9a-f]{6}$');
COMMENT ON COLUMN public.crm_settings.cards_enabled IS 'Cartes de visite et QR codes proposés dans le CRM (V714)';
COMMENT ON COLUMN public.crm_settings.card_fields IS 'Informations montrées par les cartes, en plus du nom et de la société (V714)';
COMMENT ON COLUMN public.crm_settings.card_website IS 'Site de la société imprimé sur les cartes (V714)';
COMMENT ON COLUMN public.crm_settings.card_template IS 'Modèle des cartes à imprimer, le même pour toute la société (V714)';
COMMENT ON COLUMN public.crm_settings.card_color IS 'Couleur de la société sur les cartes, #rrggbb (V714)';

CREATE OR REPLACE FUNCTION public.crm_settings_get() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object(
    'win_on_order', coalesce(s.win_on_order, true), 'won_requires_quote', coalesce(s.won_requires_quote, true),
    'lost_reason_required', coalesce(s.lost_reason_required, true), 'colleagues_visible', coalesce(s.colleagues_visible, true),
    'unique_contact_email', coalesce(s.unique_contact_email, true), 'quote_validity_days', coalesce(s.quote_validity_days, 30),
    'cards_enabled', coalesce(s.cards_enabled, true), 'card_fields', coalesce(s.card_fields, '{position,phone,email,address,website}'::text[]),
    'card_website', s.card_website, 'card_template', coalesce(s.card_template, 'classic'), 'card_color', coalesce(s.card_color, '#0062db'))
  FROM (SELECT public.get_user_tenant_id(auth.uid()) AS tenant) t LEFT JOIN public.crm_settings s ON s.tenant_id = t.tenant
$fn$;

CREATE OR REPLACE FUNCTION public.crm_settings_save(_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _now jsonb := public.crm_settings_get() || coalesce(_data, '{}'::jsonb); _site text := nullif(btrim(_now->>'card_website'), ''); _fields text[]; _color text := lower(btrim(_now->>'card_color'));
BEGIN
  IF public.has_permission(auth.uid(), 'crm.settings') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit « Paramétrer le CRM » requis' USING ERRCODE = '42501';
  END IF;
  IF (_now->>'quote_validity_days')::integer NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'La validité d''un devis est comprise entre 1 et 365 jours' USING ERRCODE = 'QG100';
  END IF;
  IF jsonb_typeof(_now->'card_fields') IS DISTINCT FROM 'array' OR NOT _now->'card_fields' <@ '["position","phone","email","address","website"]'::jsonb THEN
    RAISE EXCEPTION 'Information inconnue pour la carte de visite' USING ERRCODE = 'QG100';
  END IF;
  IF coalesce(_now->>'card_template' NOT IN ('classic','modern','elegant'), true) THEN RAISE EXCEPTION 'Modèle de carte inconnu' USING ERRCODE = 'QG100'; END IF;
  IF coalesce(_color !~ '^#[0-9a-f]{6}$', true) THEN RAISE EXCEPTION 'Couleur invalide : attendue sous la forme #0062db' USING ERRCODE = 'QG100'; END IF;
  SELECT coalesce(array_agg(DISTINCT f), '{}') INTO _fields FROM jsonb_array_elements_text(_now->'card_fields') f;
  IF _site !~* '^https?://' THEN _site := 'https://' || _site; END IF;
  IF _site ~ '\s' OR length(_site) > 200 THEN RAISE EXCEPTION 'Adresse du site invalide' USING ERRCODE = 'QG100'; END IF;
  _site := regexp_replace(_site, '^https?://', lower(substring(_site FROM '^[^:]+://')), 'i');
  INSERT INTO public.crm_settings AS s (tenant_id, win_on_order, won_requires_quote, lost_reason_required, colleagues_visible, unique_contact_email, quote_validity_days,
    cards_enabled, card_fields, card_website, card_template, card_color, updated_by)
  VALUES (public.get_user_tenant_id(auth.uid()), (_now->>'win_on_order')::boolean, (_now->>'won_requires_quote')::boolean,
    (_now->>'lost_reason_required')::boolean, (_now->>'colleagues_visible')::boolean, (_now->>'unique_contact_email')::boolean,
    (_now->>'quote_validity_days')::integer, (_now->>'cards_enabled')::boolean, _fields, _site, _now->>'card_template', _color, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET win_on_order = excluded.win_on_order, won_requires_quote = excluded.won_requires_quote,
    lost_reason_required = excluded.lost_reason_required, colleagues_visible = excluded.colleagues_visible,
    unique_contact_email = excluded.unique_contact_email, quote_validity_days = excluded.quote_validity_days,
    cards_enabled = excluded.cards_enabled, card_fields = excluded.card_fields, card_website = excluded.card_website,
    card_template = excluded.card_template, card_color = excluded.card_color,
    updated_by = excluded.updated_by, updated_at = now();
  RETURN public.crm_settings_get();
END $fn$;

CREATE TABLE public.crm_cards (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  "position" text CHECK (length("position") <= 120),
  phone text CHECK (length(phone) <= 40),
  email text CHECK (length(email) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX crm_cards_user_idx ON public.crm_cards (user_id);
COMMENT ON TABLE public.crm_cards IS 'Carte de visite de chaque membre, écrite par crm_card_save seulement (V714)';
ALTER TABLE public.crm_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_cards FROM anon, authenticated;
GRANT SELECT ON public.crm_cards TO authenticated;
CREATE POLICY crm_cards_select ON public.crm_cards FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND user_id = (SELECT auth.uid()));
CREATE POLICY company_module_read ON public.crm_cards AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_insert ON public.crm_cards AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_update ON public.crm_cards AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('CRM'))) WITH CHECK ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_delete ON public.crm_cards AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('CRM')));

-- Ma carte. `saved` à faux : valeurs proposées, à vérifier. Une information retirée par la société n'est pas rendue.
CREATE FUNCTION public.crm_card_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _set jsonb; _card jsonb;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'crm.view') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de voir le CRM requis' USING ERRCODE = '42501'; END IF;
  _set := public.crm_settings_get();
  IF NOT (_set->>'cards_enabled')::boolean THEN RAISE EXCEPTION 'Les cartes de visite sont désactivées dans cette société' USING ERRCODE = 'QG100'; END IF;
  SELECT jsonb_build_object('position', CASE WHEN c.user_id IS NULL THEN coalesce(r.label, e.job_title) ELSE c."position" END,
      'phone', CASE WHEN c.user_id IS NULL THEN e.phone ELSE c.phone END,
      'email', CASE WHEN c.user_id IS NULL THEN auth.jwt()->>'email' ELSE c.email END,
      'address', t.address, 'website', _set->>'card_website')
    INTO _card
    FROM public.tenants t
    LEFT JOIN public.crm_cards c ON c.tenant_id = t.id AND c.user_id = auth.uid()
    LEFT JOIN public.employees e ON e.tenant_id = t.id AND e.user_id = auth.uid()
    LEFT JOIN public.hr_movement_references r ON r.tenant_id = t.id AND r.kind = 'job_title' AND r.code = e.job_title
   WHERE t.id = _tenant;
  SELECT coalesce(jsonb_object_agg(f.key, f.value), '{}') INTO _card FROM jsonb_each(_card) f WHERE _set->'card_fields' ? f.key;
  RETURN _card || jsonb_build_object('fields', _set->'card_fields', 'template', _set->'card_template', 'color', _set->'card_color',
    'logo', (SELECT t.logo FROM public.tenants t WHERE t.id = _tenant),
    'full_name', (SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = auth.uid()),
    'company', (SELECT coalesce(nullif(btrim(t.legal_name), ''), t.name) FROM public.tenants t WHERE t.id = _tenant),
    'saved', EXISTS (SELECT 1 FROM public.crm_cards c WHERE c.tenant_id = _tenant AND c.user_id = auth.uid()));
END $fn$;

CREATE FUNCTION public.crm_card_save(_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE _now jsonb := public.crm_card_read() || coalesce(_data, '{}'::jsonb); -- vérifie le module, le droit et le réglage
  _position text := nullif(btrim(regexp_replace(_now->>'position', '\s+', ' ', 'g')), '');
  _phone text := nullif(btrim(_now->>'phone'), ''); _email text := nullif(lower(btrim(_now->>'email')), '');
BEGIN
  IF length(_position) > 120 THEN RAISE EXCEPTION 'La fonction ne dépasse pas 120 caractères' USING ERRCODE = 'QG100'; END IF;
  IF _phone !~ '^[+0-9 ().\/-]{4,40}$' THEN RAISE EXCEPTION 'Téléphone invalide : %', _phone USING ERRCODE = 'QG100'; END IF;
  IF _email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' OR length(_email) > 200 THEN RAISE EXCEPTION 'E-mail invalide : %', _email USING ERRCODE = 'QG100'; END IF;
  -- Une information que la société ne montre pas garde sa valeur enregistrée.
  INSERT INTO public.crm_cards AS c (tenant_id, user_id, "position", phone, email)
  VALUES (public.get_user_tenant_id(auth.uid()), auth.uid(), _position, _phone, _email)
  ON CONFLICT (tenant_id, user_id) DO UPDATE SET
    "position" = CASE WHEN _now->'fields' ? 'position' THEN excluded."position" ELSE c."position" END,
    phone = CASE WHEN _now->'fields' ? 'phone' THEN excluded.phone ELSE c.phone END,
    email = CASE WHEN _now->'fields' ? 'email' THEN excluded.email ELSE c.email END, updated_at = now();
  RETURN public.crm_card_read();
END $fn$;

REVOKE ALL ON FUNCTION public.crm_card_read(), public.crm_card_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_card_read(), public.crm_card_save(jsonb) TO authenticated;
SELECT public.install_tenant_isolation_triggers();
