-- V652 : envoyer le bon de commande au fournisseur par courriel (audit-erp/82).
--
-- L'acheteur relit le destinataire, l'objet et le message, puis envoie lui-même : rien ne part à l'approbation. La pièce jointe est l'édition
-- archivée (V141, V146), dont l'empreinte est vérifiée avant l'envoi. Une adresse d'expédition commune, configurée sur le serveur ; les
-- réponses arrivent à la société. Coupé par défaut, activé société par société. Chaque envoi reste au journal ; un envoi dont le serveur de
-- courriel n'a pas confirmé l'acceptation reste « incertain » et ne repart jamais seul. Envoyer n'est pas accuser réception.

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('procurement.email', 'procurement', 'email', 'Envoyer les bons de commande par courriel');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code)
SELECT role_code, 'procurement.email' FROM public.erp_system_role_permissions WHERE permission_code = 'procurement.order';
SELECT set_config('qerp.system_roles_seed', 'on', true) IS NOT NULL AS alimentation;
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'procurement.email' FROM public.erp_roles r JOIN public.erp_system_role_permissions s ON s.role_code = r.code AND s.permission_code = 'procurement.email'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true) IS NOT NULL AS fin_alimentation;

CREATE FUNCTION public.is_email_address(_value text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT char_length(_value) <= 254 AND _value ~ '^[^[:space:]<>@,;:"]+@[^[:space:]<>@,;:"]+\.[^[:space:]<>@,;:"]+$'
$$;
REVOKE ALL ON FUNCTION public.is_email_address(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_email_address(text) TO authenticated;

-- Texte vide = texte proposé par QUOREICH. Adresse de réponse vide = courriel de l'identité de la société.
CREATE TABLE public.purchase_email_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  reply_to text CHECK (public.is_email_address(reply_to)),
  copy_to text CHECK (public.is_email_address(copy_to)),
  default_language text NOT NULL DEFAULT 'fr' CHECK (default_language IN ('fr', 'en')),
  subject_fr text, message_fr text, subject_en text, message_en text,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_email_settings_texts CHECK (char_length(coalesce(subject_fr, '')) <= 200 AND char_length(coalesce(subject_en, '')) <= 200
    AND char_length(coalesce(message_fr, '')) <= 5000 AND char_length(coalesce(message_en, '')) <= 5000
    AND coalesce(subject_fr, '') || coalesce(subject_en, '') !~ '[\r\n]')
);

CREATE TABLE public.purchase_order_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  po_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  edition_id uuid NOT NULL REFERENCES public.issued_documents(id),
  recipient text NOT NULL CHECK (public.is_email_address(recipient)),
  copy_to text CHECK (public.is_email_address(copy_to)),
  reply_to text NOT NULL CHECK (public.is_email_address(reply_to)),
  sender_name text NOT NULL,
  subject text NOT NULL, message text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'uncertain', 'failed')),
  error text,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz, finished_at timestamptz
);
CREATE INDEX purchase_order_emails_po ON public.purchase_order_emails(po_id, created_at DESC);
CREATE INDEX purchase_order_emails_edition ON public.purchase_order_emails(edition_id);
-- Un seul envoi à la fois par commande : un double clic ne part pas deux fois.
CREATE UNIQUE INDEX purchase_order_emails_running ON public.purchase_order_emails(po_id) WHERE status IN ('pending', 'sending');

DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['purchase_email_settings', 'purchase_order_emails'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', _t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Procurement''))) WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', _t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', _t);
  END LOOP;
END $$;
CREATE POLICY "Lecture société" ON public.purchase_email_settings FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
CREATE POLICY "Lecture acheteurs" ON public.purchase_order_emails FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
  AND ((SELECT public.has_permission(auth.uid(), 'procurement.order')) OR (SELECT public.has_permission(auth.uid(), 'procurement.email'))));

CREATE FUNCTION qerp_module_internal.purchase_email_setting(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT jsonb_build_object('enabled', coalesce(s.enabled, false), 'reply_to', s.reply_to, 'copy_to', s.copy_to, 'default_language', coalesce(s.default_language, 'fr'),
    'company_email', nullif(btrim(t.email), ''), 'company_name', coalesce(nullif(btrim(t.legal_name), ''), t.name),
    'subject_fr', coalesce(s.subject_fr, 'Bon de commande {commande} - {societe}'),
    'message_fr', coalesce(s.message_fr, E'Bonjour,\n\nVeuillez trouver ci-joint notre bon de commande {commande} du {date}, d''un montant de {total}.\n\nMerci de nous confirmer sa réception et la date de livraison.\n\nCordialement,\n{societe}'),
    'subject_en', coalesce(s.subject_en, 'Purchase order {commande} - {societe}'),
    'message_en', coalesce(s.message_en, E'Hello,\n\nPlease find attached our purchase order {commande} dated {date}, for {total}.\n\nPlease confirm its receipt and the delivery date.\n\nBest regards,\n{societe}'))
    FROM public.tenants t LEFT JOIN public.purchase_email_settings s ON s.tenant_id = t.id WHERE t.id = _tenant
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.purchase_email_setting(uuid) FROM PUBLIC;

CREATE FUNCTION public.purchase_email_settings_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  RETURN qerp_module_internal.purchase_email_setting(public.get_user_tenant_id(auth.uid()));
END $$;

CREATE FUNCTION public.purchase_email_settings_save(_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _d jsonb; _key text;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  IF _tenant IS NULL OR public.has_permission(auth.uid(), 'procurement.settings') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : paramètres des achats' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_object_agg(e.key, nullif(btrim(e.value, E' \t\r\n'), '')) INTO _d FROM jsonb_each_text(_data) e;
  FOREACH _key IN ARRAY ARRAY['reply_to', 'copy_to'] LOOP
    IF _d ->> _key IS NOT NULL AND NOT public.is_email_address(_d ->> _key) THEN
      RAISE EXCEPTION 'Adresse de courriel invalide : %', _d ->> _key USING ERRCODE = 'QG094';
    END IF;
  END LOOP;
  IF coalesce((_d ->> 'enabled')::boolean, false) AND _d ->> 'reply_to' IS NULL
     AND NOT EXISTS (SELECT FROM public.tenants t WHERE t.id = _tenant AND public.is_email_address(btrim(t.email))) THEN
    RAISE EXCEPTION 'Indiquez l''adresse où votre société reçoit les réponses des fournisseurs' USING ERRCODE = 'QG094';
  END IF;
  INSERT INTO public.purchase_email_settings AS s (tenant_id, enabled, reply_to, copy_to, default_language, subject_fr, message_fr, subject_en, message_en, updated_by)
  VALUES (_tenant, coalesce((_d ->> 'enabled')::boolean, false), _d ->> 'reply_to', _d ->> 'copy_to', coalesce(_d ->> 'default_language', 'fr'),
    _d ->> 'subject_fr', _d ->> 'message_fr', _d ->> 'subject_en', _d ->> 'message_en', auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET enabled = excluded.enabled, reply_to = excluded.reply_to, copy_to = excluded.copy_to, default_language = excluded.default_language,
    subject_fr = excluded.subject_fr, message_fr = excluded.message_fr, subject_en = excluded.subject_en, message_en = excluded.message_en,
    updated_by = excluded.updated_by, updated_at = now();
  RETURN qerp_module_internal.purchase_email_setting(_tenant);
END $$;

-- Dernière édition d'une commande : celle qu'aucune autre ne remplace.
CREATE FUNCTION qerp_module_internal.latest_po_edition(_tenant uuid, _po uuid) RETURNS public.issued_documents
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT d FROM public.issued_documents d WHERE d.tenant_id = _tenant AND d.po_id = _po
     AND NOT EXISTS (SELECT FROM public.issued_documents n WHERE n.replaces_id = d.id) ORDER BY d.created_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.latest_po_edition(uuid, uuid) FROM PUBLIC;

-- Ce que l'acheteur relit avant d'envoyer : destinataire, textes remplis dans les deux langues, pièce jointe, envois précédents.
CREATE FUNCTION public.purchase_order_email_draft(_po uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _order public.purchase_orders; _edition public.issued_documents; _set jsonb; _snapshot jsonb; _texts jsonb; _key text; _value text;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  IF public.has_permission(auth.uid(), 'procurement.email') IS NOT TRUE THEN RAISE EXCEPTION 'Droit insuffisant : envoyer les bons de commande par courriel' USING ERRCODE = '42501'; END IF;
  SELECT o.* INTO _order FROM public.purchase_orders o WHERE o.id = _po AND o.tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bon de commande introuvable' USING ERRCODE = 'QG094'; END IF;
  _set := qerp_module_internal.purchase_email_setting(_tenant);
  _edition := qerp_module_internal.latest_po_edition(_tenant, _po);
  _snapshot := public.document_purchase_order_snapshot(_order, coalesce(_edition.reference, ''));
  _texts := _set - ARRAY['enabled', 'reply_to', 'copy_to', 'default_language', 'company_email', 'company_name'];
  FOR _key, _value IN SELECT e.key, e.value FROM jsonb_each_text(_texts) e LOOP
    _value := replace(replace(replace(replace(replace(replace(_value,
      '{commande}', _order.po_number), '{societe}', _set ->> 'company_name'), '{fournisseur}', coalesce(_snapshot #>> '{supplier,name}', '')),
      '{date}', coalesce(_snapshot #>> '{document,order_date}', '')), '{livraison}', coalesce(_snapshot #>> '{document,expected_date}', '-')),
      '{total}', concat_ws(' ', _snapshot #>> '{document,total}', _snapshot #>> '{document,currency}'));
    _texts := jsonb_set(_texts, ARRAY[_key], to_jsonb(_value));
  END LOOP;
  RETURN jsonb_build_object('enabled', _set -> 'enabled', 'language', _set -> 'default_language', 'texts', _texts,
    'recipient', nullif(btrim(_snapshot #>> '{supplier,email}'), ''), 'copy_to', _set -> 'copy_to', 'reply_to', coalesce(_set ->> 'reply_to', _set ->> 'company_email'),
    'edition', CASE WHEN _edition.id IS NOT NULL THEN jsonb_build_object('id', _edition.id, 'reference', _edition.reference, 'status', _edition.status,
      -- La commande ou la fiche du fournisseur a changé depuis l'édition : à relire, ou à remplacer.
      'outdated', _snapshot IS DISTINCT FROM _edition.context) END,
    'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'recipient', e.recipient, 'copy_to', e.copy_to, 'subject', e.subject, 'message', e.message, 'reference', d.reference,
        'edition_id', e.edition_id, 'status', CASE WHEN e.status = 'sending' AND e.started_at < now() - interval '5 minutes' THEN 'uncertain' ELSE e.status END,
        'error', e.error, 'created_at', e.created_at, 'sender', p.full_name) ORDER BY e.created_at DESC), '[]')
      FROM public.purchase_order_emails e JOIN public.issued_documents d ON d.id = e.edition_id LEFT JOIN public.profiles p ON p.id = e.created_by WHERE e.po_id = _po AND e.tenant_id = _tenant));
END $$;

-- Réserve l'envoi. _again : l'acheteur confirme un nouvel envoi de la même édition (déjà partie, ou envoi incertain).
CREATE FUNCTION public.purchase_order_email_prepare(_po uuid, _edition uuid, _recipient text, _copy text, _subject text, _message text, _again boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _order public.purchase_orders; _pdf public.issued_documents; _set jsonb; _row public.purchase_order_emails;
        _to text := btrim(_recipient); _cc text := nullif(btrim(_copy), ''); _reply text;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  IF public.has_permission(auth.uid(), 'procurement.email') IS NOT TRUE THEN RAISE EXCEPTION 'Droit insuffisant : envoyer les bons de commande par courriel' USING ERRCODE = '42501'; END IF;
  -- Verrou de la commande : deux envois simultanés se suivent.
  SELECT o.* INTO _order FROM public.purchase_orders o WHERE o.id = _po AND o.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bon de commande introuvable' USING ERRCODE = 'QG094'; END IF;
  _set := qerp_module_internal.purchase_email_setting(_tenant);
  IF (_set ->> 'enabled')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'L''envoi par courriel n''est pas activé dans les paramètres des achats' USING ERRCODE = 'QG094'; END IF;
  IF _order.status NOT IN ('approved', 'ordered', 'partially_received') THEN RAISE EXCEPTION 'Seule une commande approuvée et en cours s''envoie au fournisseur' USING ERRCODE = 'QG094'; END IF;
  _pdf := qerp_module_internal.latest_po_edition(_tenant, _po);
  IF _pdf.id IS NULL OR _pdf.id IS DISTINCT FROM _edition OR _pdf.status <> 'ready' THEN
    RAISE EXCEPTION 'Le document à joindre n''est pas prêt ou a été remplacé : rouvrez l''envoi' USING ERRCODE = 'QG094';
  END IF;
  IF NOT coalesce(public.is_email_address(_to), false) THEN RAISE EXCEPTION 'Adresse du fournisseur invalide' USING ERRCODE = 'QG094'; END IF;
  IF _cc IS NOT NULL AND NOT public.is_email_address(_cc) THEN RAISE EXCEPTION 'Adresse en copie invalide' USING ERRCODE = 'QG094'; END IF;
  _reply := coalesce(_set ->> 'reply_to', _set ->> 'company_email');
  IF NOT coalesce(public.is_email_address(_reply), false) THEN RAISE EXCEPTION 'Indiquez l''adresse où votre société reçoit les réponses des fournisseurs' USING ERRCODE = 'QG094'; END IF;
  IF nullif(btrim(_subject), '') IS NULL OR char_length(_subject) > 200 OR _subject ~ '[\r\n]' THEN RAISE EXCEPTION 'Objet obligatoire, sur une ligne de 200 caractères au plus' USING ERRCODE = 'QG094'; END IF;
  IF nullif(btrim(_message, E' \t\r\n'), '') IS NULL OR char_length(_message) > 5000 THEN RAISE EXCEPTION 'Message obligatoire, de 5000 caractères au plus' USING ERRCODE = 'QG094'; END IF;

  -- Un envoi interrompu ne bloque pas la commande : jamais parti s'il n'a pas commencé, incertain sinon.
  UPDATE public.purchase_order_emails e SET status = CASE WHEN e.status = 'pending' THEN 'failed' ELSE 'uncertain' END, error = 'Envoi interrompu', finished_at = now()
   WHERE e.po_id = _po AND e.status IN ('pending', 'sending') AND coalesce(e.started_at, e.created_at) < now() - interval '5 minutes';
  IF EXISTS (SELECT FROM public.purchase_order_emails e WHERE e.po_id = _po AND e.status IN ('pending', 'sending')) THEN
    RAISE EXCEPTION 'Un envoi de cette commande est déjà en cours' USING ERRCODE = 'QG094';
  END IF;
  IF _again IS NOT TRUE AND EXISTS (SELECT FROM public.purchase_order_emails e WHERE e.po_id = _po AND e.edition_id = _edition AND e.status IN ('sent', 'uncertain')) THEN
    RAISE EXCEPTION 'Ce document a déjà été envoyé, ou son envoi reste incertain : confirmez pour l''envoyer de nouveau' USING ERRCODE = 'QG094';
  END IF;
  INSERT INTO public.purchase_order_emails(tenant_id, po_id, edition_id, recipient, copy_to, reply_to, sender_name, subject, message, created_by)
  VALUES (_tenant, _po, _edition, _to, _cc, _reply, regexp_replace(_set ->> 'company_name', '[[:cntrl:]"<>]', ' ', 'g'), btrim(_subject), _message, auth.uid()) RETURNING * INTO _row;
  RETURN to_jsonb(_row);
END $$;

-- Réservées au serveur d'envoi : une personne connectée ne peut pas déclarer un envoi parti.
CREATE FUNCTION public.purchase_order_email_claim(_id uuid, _actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _row public.purchase_order_emails; _pdf public.issued_documents;
BEGIN
  UPDATE public.purchase_order_emails e SET status = 'sending', started_at = now() WHERE e.id = _id AND e.created_by = _actor AND e.status = 'pending' RETURNING * INTO _row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cet envoi a déjà été traité' USING ERRCODE = 'QG094'; END IF;
  SELECT d.* INTO _pdf FROM public.issued_documents d WHERE d.id = _row.edition_id AND d.tenant_id = _row.tenant_id;
  RETURN to_jsonb(_row) || jsonb_build_object('storage_path', _pdf.storage_path, 'pdf_sha256', _pdf.pdf_sha256, 'reference', _pdf.reference);
END $$;
CREATE FUNCTION public.purchase_order_email_finish(_id uuid, _outcome text, _error text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _row public.purchase_order_emails;
BEGIN
  IF _outcome IS NULL OR _outcome NOT IN ('sent', 'uncertain', 'failed') THEN RAISE EXCEPTION 'Résultat d''envoi inconnu' USING ERRCODE = '22023'; END IF;
  UPDATE public.purchase_order_emails e SET status = _outcome, error = CASE WHEN _outcome <> 'sent' THEN left(_error, 300) END, finished_at = now()
   WHERE e.id = _id AND e.status = 'sending' RETURNING * INTO _row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cet envoi a déjà été traité' USING ERRCODE = 'QG094'; END IF;
  RETURN to_jsonb(_row);
END $$;

REVOKE ALL ON FUNCTION public.purchase_email_settings_read(), public.purchase_email_settings_save(jsonb), public.purchase_order_email_draft(uuid),
  public.purchase_order_email_prepare(uuid, uuid, text, text, text, text, boolean), public.purchase_order_email_claim(uuid, uuid),
  public.purchase_order_email_finish(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_email_settings_read(), public.purchase_email_settings_save(jsonb), public.purchase_order_email_draft(uuid),
  public.purchase_order_email_prepare(uuid, uuid, text, text, text, text, boolean) TO authenticated;
DO $$
DECLARE _role text;
BEGIN
  FOR _role IN SELECT r.rolname FROM pg_catalog.pg_roles r WHERE r.rolname IN ('service_role', 'qerp_api') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.purchase_order_email_claim(uuid, uuid), public.purchase_order_email_finish(uuid, text, text) TO %I', _role);
  END LOOP;
END $$;

SELECT public.install_tenant_isolation_triggers();
