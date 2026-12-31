-- V661 : recette du module Achats. Trois règles étaient figées dans le code et deviennent des réglages de la société :
-- les textes des invitations au portail, les seuils de ponctualité des paiements, et les conditions de paiement imprimées sur la commande.

-- ─── Seuils de ponctualité (rapport Performance de paiement) : mêmes valeurs qu'avant par défaut ───
ALTER TABLE public.ap_general_settings
  ADD COLUMN on_time_good_pct integer NOT NULL DEFAULT 90,
  ADD COLUMN on_time_alert_pct integer NOT NULL DEFAULT 70,
  ADD CONSTRAINT ap_general_settings_on_time_ok CHECK (on_time_alert_pct BETWEEN 0 AND 100 AND on_time_good_pct BETWEEN on_time_alert_pct AND 100);
COMMENT ON COLUMN public.ap_general_settings.on_time_good_pct IS 'Part de factures payées à temps à partir de laquelle le résultat est bon';
COMMENT ON COLUMN public.ap_general_settings.on_time_alert_pct IS 'Part de factures payées à temps sous laquelle le résultat est en alerte';

-- ─── Conditions de paiement du bon de commande : la condition à échéances du fournisseur avant le délai simple ───
DO $do$
DECLARE _def text := pg_get_functiondef('public.document_purchase_order_snapshot(public.purchase_orders, text)'::regprocedure);
        _old text := $a$'payment_terms',CASE WHEN s.payment_terms IS NOT NULL THEN s.payment_terms::text||' jours' END$a$;
BEGIN
  IF strpos(_def, _old) = 0 THEN RAISE EXCEPTION 'V661 : conditions de paiement introuvables dans document_purchase_order_snapshot'; END IF;
  EXECUTE replace(_def, _old, $b$'payment_terms',coalesce((SELECT pt.label FROM public.ap_payment_terms pt WHERE pt.id = s.payment_term_id AND pt.tenant_id = s.tenant_id), CASE WHEN s.payment_terms IS NOT NULL THEN s.payment_terms::text||' jours' END)$b$);
END $do$;

-- ─── Textes des invitations au portail ───
ALTER TABLE public.purchase_portal_settings
  ADD COLUMN invite_subject_fr text, ADD COLUMN invite_message_fr text, ADD COLUMN invite_subject_en text, ADD COLUMN invite_message_en text,
  ADD COLUMN rfq_subject_fr text, ADD COLUMN rfq_message_fr text, ADD COLUMN rfq_subject_en text, ADD COLUMN rfq_message_en text;

CREATE FUNCTION qerp_module_internal.portal_mail_texts(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT jsonb_build_object(
    'invite_subject_fr', coalesce(s.invite_subject_fr, 'Votre accès fournisseur - {societe}'),
    'invite_message_fr', coalesce(s.invite_message_fr, E'Bonjour,\n\n{societe} vous ouvre son portail fournisseur : commandes, dates de livraison, demandes de prix et factures.\n\nVotre lien personnel :\n{lien}\n\nUn code à usage unique vous sera envoyé à cette adresse à chaque connexion. Vos coordonnées bancaires ne vous y seront jamais demandées.\n\nCordialement,\n{societe}'),
    'invite_subject_en', coalesce(s.invite_subject_en, 'Your supplier access - {societe}'),
    'invite_message_en', coalesce(s.invite_message_en, E'Hello,\n\n{societe} opens its supplier portal to you: orders, delivery dates, quotations and invoices.\n\nYour personal link:\n{lien}\n\nA one-time code will be sent to this address each time you sign in. We never ask for your bank details there.\n\nBest regards,\n{societe}'),
    'rfq_subject_fr', coalesce(s.rfq_subject_fr, 'Demande de prix {demande} - {societe}'),
    'rfq_message_fr', coalesce(s.rfq_message_fr, E'Bonjour,\n\n{societe} vous invite à remettre un prix pour la demande {demande}.\nRéponse attendue : {date_limite}.\n\nVotre lien personnel :\n{lien}\n\nUn code à usage unique vous sera envoyé à cette adresse à chaque connexion. Vos coordonnées bancaires ne vous y seront jamais demandées.\n\nCordialement,\n{societe}'),
    'rfq_subject_en', coalesce(s.rfq_subject_en, 'Request for quotation {demande} - {societe}'),
    'rfq_message_en', coalesce(s.rfq_message_en, E'Hello,\n\n{societe} invites you to quote for request {demande}.\nReply expected: {date_limite}.\n\nYour personal link:\n{lien}\n\nA one-time code will be sent to this address each time you sign in. We never ask for your bank details there.\n\nBest regards,\n{societe}'))
    FROM (SELECT 1) one LEFT JOIN public.purchase_portal_settings s ON s.tenant_id = _tenant
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.portal_mail_texts(uuid) FROM PUBLIC;

DO $do$
DECLARE _def text; _old text;
BEGIN
  -- Lecture et enregistrement : les textes accompagnent les autres réglages.
  _def := pg_get_functiondef('public.purchase_portal_settings_read()'::regprocedure);
  _old := 'RETURN qerp_module_internal.portal_setting(public.get_user_tenant_id(auth.uid()));';
  IF strpos(_def, _old) = 0 THEN RAISE EXCEPTION 'V661 : purchase_portal_settings_read inattendue'; END IF;
  EXECUTE replace(_def, _old, 'RETURN qerp_module_internal.portal_setting(public.get_user_tenant_id(auth.uid())) || qerp_module_internal.portal_mail_texts(public.get_user_tenant_id(auth.uid()));');

  _def := pg_get_functiondef('public.purchase_portal_settings_save(jsonb)'::regprocedure);
  _old := 'RETURN qerp_module_internal.portal_setting(_tenant);';
  IF strpos(_def, _old) = 0 THEN RAISE EXCEPTION 'V661 : purchase_portal_settings_save inattendue'; END IF;
  EXECUTE replace(_def, _old, $n$PERFORM qerp_module_internal.portal_mail_texts_save(_tenant, coalesce(_data, '{}'));
  RETURN qerp_module_internal.portal_setting(_tenant) || qerp_module_internal.portal_mail_texts(_tenant);$n$);

  -- Invitation : le texte vient des réglages, dans la langue de l'accès.
  _def := pg_get_functiondef('public.purchase_portal_invite(uuid, text, uuid)'::regprocedure);
  IF strpos(_def, '''subject'', CASE WHEN _q.id IS NOT NULL') = 0 THEN RAISE EXCEPTION 'V661 : purchase_portal_invite inattendue'; END IF;
  _def := left(_def, strpos(_def, '''subject'', CASE WHEN _q.id IS NOT NULL') - 1)
    || $n$'subject', qerp_module_internal.portal_mail_fill(_texts ->> (_kind || '_subject_' || _a.language), _company, _s.name, _q.rfq_number, _due, NULL),
    'text', qerp_module_internal.portal_mail_fill(_texts ->> (_kind || '_message_' || _a.language), _company, _s.name, _q.rfq_number, _due, qerp_module_internal.portal_link(_a))));
END $n$ || substring(_def from '\$[a-z_]*\$\s*$');
  _def := replace(_def, '_due text;', '_due text; _texts jsonb; _kind text;');
  _old := '_due := to_char(_q.response_due, CASE WHEN _en THEN ''DD Mon YYYY'' ELSE ''DD/MM/YYYY'' END);';
  IF strpos(_def, _old) = 0 THEN RAISE EXCEPTION 'V661 : date limite introuvable dans purchase_portal_invite'; END IF;
  _def := replace(_def, _old, $n$_due := coalesce(to_char(_q.response_due, CASE WHEN _en THEN 'DD Mon YYYY' ELSE 'DD/MM/YYYY' END), CASE WHEN _en THEN 'no deadline' ELSE 'sans date limite' END);
  _texts := qerp_module_internal.portal_mail_texts(_s.tenant_id);
  _kind := CASE WHEN _q.id IS NOT NULL THEN 'rfq' ELSE 'invite' END;$n$);
  EXECUTE _def;
END $do$;

-- Un seul passage : une valeur (nom d'un fournisseur, par exemple) qui contient « {lien} » n'est jamais remplacée à son tour.
CREATE FUNCTION qerp_module_internal.portal_mail_fill(_text text, _company text, _supplier text, _rfq text, _due text, _link text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT string_agg(CASE p.part WHEN '{societe}' THEN coalesce(_company, '') WHEN '{fournisseur}' THEN regexp_replace(coalesce(_supplier, ''), '[[:cntrl:]]', ' ', 'g')
      WHEN '{demande}' THEN coalesce(_rfq, '') WHEN '{date_limite}' THEN coalesce(_due, '') WHEN '{lien}' THEN coalesce(_link, '') ELSE p.part END, '' ORDER BY p.ord)
    FROM regexp_split_to_table(regexp_replace(_text, '(\{(societe|fournisseur|demande|date_limite|lien)\})', E'\x01\\1\x01', 'g'), E'\x01') WITH ORDINALITY AS p(part, ord)
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.portal_mail_fill(text, text, text, text, text, text) FROM PUBLIC;

-- Un texte vide revient au texte d'origine. Le lien personnel ne peut pas disparaître du message.
CREATE FUNCTION qerp_module_internal.portal_mail_texts_save(_tenant uuid, _data jsonb) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE _d jsonb; _default jsonb := qerp_module_internal.portal_mail_texts(NULL); _k text; _v text;
BEGIN
  _d := qerp_module_internal.portal_mail_texts(_tenant);
  FOR _k IN SELECT jsonb_object_keys(_default) LOOP
    IF _data ? _k THEN _v := btrim(coalesce(_data ->> _k, '')); ELSE _v := _d ->> _k; END IF;
    IF _k LIKE '%subject%' THEN
      _v := regexp_replace(_v, '[[:cntrl:]]', ' ', 'g');
      IF length(_v) > 200 THEN RAISE EXCEPTION 'L''objet du courriel est limité à 200 caractères' USING ERRCODE = 'QG096'; END IF;
    ELSIF _v <> '' THEN
      IF length(_v) > 4000 THEN RAISE EXCEPTION 'Le message est limité à 4 000 caractères' USING ERRCODE = 'QG096'; END IF;
      IF strpos(_v, '{lien}') = 0 THEN RAISE EXCEPTION 'Gardez {lien} dans le message : sans lui, le fournisseur ne peut pas entrer' USING ERRCODE = 'QG096'; END IF;
    END IF;
    _d := _d || jsonb_build_object(_k, CASE WHEN _v = '' OR _v = _default ->> _k THEN NULL ELSE _v END);
  END LOOP;
  UPDATE public.purchase_portal_settings s SET invite_subject_fr = _d ->> 'invite_subject_fr', invite_message_fr = _d ->> 'invite_message_fr', invite_subject_en = _d ->> 'invite_subject_en',
    invite_message_en = _d ->> 'invite_message_en', rfq_subject_fr = _d ->> 'rfq_subject_fr', rfq_message_fr = _d ->> 'rfq_message_fr', rfq_subject_en = _d ->> 'rfq_subject_en', rfq_message_en = _d ->> 'rfq_message_en'
   WHERE s.tenant_id = _tenant;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.portal_mail_texts_save(uuid, jsonb) FROM PUBLIC;
