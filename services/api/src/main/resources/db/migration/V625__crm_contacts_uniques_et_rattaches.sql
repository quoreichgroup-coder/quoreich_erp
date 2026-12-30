-- V625 : CRM, lot 3 « Contacts et clients » (1/2) : un e-mail par personne, contact rattaché à son client.
--
-- 1. Un même e-mail ne sert qu'à un contact (réglable). Les doublons déjà présents restent : ils se fusionnent (V626).
-- 2. crm_contacts.customer_id : une affaire créée avec ce contact reçoit son client, et la conversion en devis rattache le contact.

ALTER TABLE public.crm_settings ADD COLUMN unique_contact_email boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.crm_settings.unique_contact_email IS 'Refuser un deuxième contact avec le même e-mail (V625)';

CREATE OR REPLACE FUNCTION public.crm_settings_get() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object(
    'win_on_order', coalesce(s.win_on_order, true), 'won_requires_quote', coalesce(s.won_requires_quote, true),
    'lost_reason_required', coalesce(s.lost_reason_required, true), 'colleagues_visible', coalesce(s.colleagues_visible, true),
    'unique_contact_email', coalesce(s.unique_contact_email, true), 'quote_validity_days', coalesce(s.quote_validity_days, 30))
  FROM (SELECT public.get_user_tenant_id(auth.uid()) AS tenant) t LEFT JOIN public.crm_settings s ON s.tenant_id = t.tenant
$fn$;

CREATE OR REPLACE FUNCTION public.crm_settings_save(_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _now jsonb := public.crm_settings_get() || coalesce(_data, '{}'::jsonb);
BEGIN
  IF public.has_permission(auth.uid(), 'crm.settings') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit « Paramétrer le CRM » requis' USING ERRCODE = '42501';
  END IF;
  IF (_now->>'quote_validity_days')::integer NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'La validité d''un devis est comprise entre 1 et 365 jours' USING ERRCODE = 'QG100';
  END IF;
  INSERT INTO public.crm_settings AS s (tenant_id, win_on_order, won_requires_quote, lost_reason_required, colleagues_visible, unique_contact_email, quote_validity_days, updated_by)
  VALUES (public.get_user_tenant_id(auth.uid()), (_now->>'win_on_order')::boolean, (_now->>'won_requires_quote')::boolean,
    (_now->>'lost_reason_required')::boolean, (_now->>'colleagues_visible')::boolean, (_now->>'unique_contact_email')::boolean,
    (_now->>'quote_validity_days')::integer, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET win_on_order = excluded.win_on_order, won_requires_quote = excluded.won_requires_quote,
    lost_reason_required = excluded.lost_reason_required, colleagues_visible = excluded.colleagues_visible,
    unique_contact_email = excluded.unique_contact_email, quote_validity_days = excluded.quote_validity_days,
    updated_by = excluded.updated_by, updated_at = now();
  RETURN public.crm_settings_get();
END $fn$;

ALTER TABLE public.crm_contacts
  ADD COLUMN customer_id uuid,
  ADD COLUMN anonymized_at timestamptz,
  ADD COLUMN anonymized_by uuid,
  ADD COLUMN anonymized_reason text,
  ADD CONSTRAINT crm_contacts_customer_fkey FOREIGN KEY (customer_id, tenant_id) REFERENCES public.customers(id, tenant_id) ON DELETE SET NULL (customer_id);
CREATE INDEX crm_contacts_customer_idx ON public.crm_contacts (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX crm_contacts_email_idx ON public.crm_contacts (tenant_id, lower(btrim(email))) WHERE email IS NOT NULL;
CREATE INDEX crm_opportunities_contact_idx ON public.crm_opportunities (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX crm_activities_contact_idx ON public.crm_activities (contact_id) WHERE contact_id IS NOT NULL;
COMMENT ON COLUMN public.crm_contacts.customer_id IS 'Client de ce contact ; vide = prospect (V625)';
COMMENT ON COLUMN public.crm_contacts.anonymized_at IS 'Personne effacée à sa demande ou par la société ; la fiche ne se modifie plus (V625)';

CREATE FUNCTION qerp_module_internal.guard_crm_contact() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _user boolean := row_security_active(TG_RELID); _insert boolean := TG_OP = 'INSERT'; _twin record;
BEGIN
  NEW.full_name := btrim(NEW.full_name);
  NEW.email := nullif(lower(btrim(NEW.email)), '');
  NEW.phone := nullif(btrim(NEW.phone), '');
  NEW.company := nullif(btrim(NEW.company), '');
  IF nullif(NEW.full_name, '') IS NULL THEN RAISE EXCEPTION 'Le contact doit avoir un nom' USING ERRCODE = 'QG100'; END IF;
  IF (_insert OR NEW.status IS DISTINCT FROM OLD.status) AND (NEW.status IS NULL OR NEW.status NOT IN ('active','inactive','archived')) THEN
    RAISE EXCEPTION 'Statut inconnu : %', coalesce(NEW.status, '(vide)') USING ERRCODE = 'QG100';
  END IF;
  IF NOT _user THEN RETURN NEW; END IF;

  IF _insert THEN
    NEW.created_by := auth.uid();
    NEW.owner_id := coalesce(NEW.owner_id, auth.uid());
    NEW.anonymized_at := NULL; NEW.anonymized_by := NULL; NEW.anonymized_reason := NULL;
  ELSE
    IF OLD.anonymized_at IS NOT NULL THEN RAISE EXCEPTION 'Contact anonymisé : sa fiche ne se modifie plus' USING ERRCODE = 'QG100'; END IF;
    NEW.created_by := OLD.created_by;
    NEW.anonymized_at := NULL; NEW.anonymized_by := NULL; NEW.anonymized_reason := NULL;
  END IF;
  IF NEW.owner_id IS NOT NULL AND (_insert OR NEW.owner_id IS DISTINCT FROM OLD.owner_id)
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.owner_id AND p.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Le commercial doit être un membre de la société' USING ERRCODE = 'QG100';
  END IF;
  -- Une fiche ancienne reste modifiable tant que son e-mail ne change pas.
  IF NEW.email IS NOT NULL AND (_insert OR NEW.email IS DISTINCT FROM lower(btrim(OLD.email))) THEN
    IF NEW.email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN RAISE EXCEPTION 'E-mail invalide : %', NEW.email USING ERRCODE = 'QG100'; END IF;
    IF coalesce((SELECT s.unique_contact_email FROM public.crm_settings s WHERE s.tenant_id = NEW.tenant_id), true) THEN
      -- Deux saisies simultanées du même e-mail passent l'une après l'autre.
      PERFORM pg_advisory_xact_lock(hashtextextended('crm_contact:' || NEW.tenant_id || ':' || NEW.email, 0));
      SELECT c.full_name, c.status INTO _twin FROM public.crm_contacts c
       WHERE c.tenant_id = NEW.tenant_id AND lower(btrim(c.email)) = NEW.email AND c.id <> NEW.id ORDER BY c.created_at, c.id LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'L''e-mail % est déjà celui du contact « % »%', NEW.email, _twin.full_name,
          CASE _twin.status WHEN 'archived' THEN ' (archivé)' WHEN 'inactive' THEN ' (inactif)' ELSE '' END USING ERRCODE = 'QG100';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER guard_crm_contact BEFORE INSERT OR UPDATE ON public.crm_contacts
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_crm_contact();

-- L'affaire reçoit le client de son contact. Avant guard_crm_opportunity (ordre alphabétique) : la devise du client en découle.
CREATE FUNCTION qerp_module_internal.crm_customer_of_contact() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
  IF NEW.customer_id IS NULL AND NEW.contact_id IS NOT NULL AND coalesce(NEW.stage, '') NOT IN ('won','lost') THEN
    SELECT c.customer_id INTO NEW.customer_id FROM public.crm_contacts c WHERE c.id = NEW.contact_id AND c.tenant_id = NEW.tenant_id;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER a_crm_customer_of_contact BEFORE INSERT OR UPDATE OF contact_id ON public.crm_opportunities
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.crm_customer_of_contact();

-- Le devis dit qui est le client : son contact, s'il n'en avait pas, lui est rattaché.
CREATE FUNCTION qerp_module_internal.crm_link_contact_to_customer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  UPDATE public.crm_contacts c SET customer_id = NEW.customer_id
   WHERE c.id = NEW.contact_id AND c.tenant_id = NEW.tenant_id AND c.customer_id IS NULL AND c.anonymized_at IS NULL;
  RETURN NULL;
END $fn$;
CREATE TRIGGER trg_crm_link_contact AFTER UPDATE OF converted_quotation_id ON public.crm_opportunities
  FOR EACH ROW WHEN (OLD.converted_quotation_id IS NULL AND NEW.converted_quotation_id IS NOT NULL AND NEW.contact_id IS NOT NULL AND NEW.customer_id IS NOT NULL)
  EXECUTE FUNCTION qerp_module_internal.crm_link_contact_to_customer();

REVOKE ALL ON FUNCTION qerp_module_internal.guard_crm_contact(), qerp_module_internal.crm_customer_of_contact(),
  qerp_module_internal.crm_link_contact_to_customer() FROM PUBLIC, anon, authenticated;
SELECT public.install_tenant_isolation_triggers();
