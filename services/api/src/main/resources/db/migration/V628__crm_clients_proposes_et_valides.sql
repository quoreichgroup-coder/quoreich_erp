-- V628 : CRM, lot 3 « Contacts et clients » (2/2) : le CRM propose le client, un titulaire de customers.manage le valide.
--
-- La proposition est préremplie depuis le contact. À la validation : fiche client créée (avec les valeurs de départ de la société)
-- ou client existant choisi, puis contact et affaires ouvertes sans client rattachés. Une alerte prévient les valideurs.
-- crm_contacts_merge réunit des doublons sans perdre une affaire ni une activité. crm_contact_anonymize efface la personne et garde
-- les affaires, sans retour possible.

CREATE TABLE public.crm_customer_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.crm_contacts(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
  email text, phone text, address text, tax_id text, note text,
  customer_id uuid,
  reason text,
  proposed_by uuid, proposed_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid, decided_at timestamptz,
  FOREIGN KEY (customer_id, tenant_id) REFERENCES public.customers(id, tenant_id) ON DELETE SET NULL (customer_id),
  CHECK (status <> 'rejected' OR nullif(btrim(reason), '') IS NOT NULL)
);
CREATE UNIQUE INDEX crm_customer_proposals_one_pending ON public.crm_customer_proposals (contact_id) WHERE status = 'pending';
CREATE INDEX crm_customer_proposals_contact_idx ON public.crm_customer_proposals (contact_id);
CREATE INDEX crm_customer_proposals_customer_idx ON public.crm_customer_proposals (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX crm_customer_proposals_tenant_idx ON public.crm_customer_proposals (tenant_id, status);
COMMENT ON TABLE public.crm_customer_proposals IS 'Clients proposés par le CRM, écrits par les fonctions crm_customer_propose et crm_customer_decide seulement (V628)';
ALTER TABLE public.crm_customer_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_customer_proposals FROM anon, authenticated;
GRANT SELECT ON public.crm_customer_proposals TO authenticated;
CREATE POLICY crm_customer_proposals_select ON public.crm_customer_proposals FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'crm.view')));
CREATE POLICY company_module_read ON public.crm_customer_proposals AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_insert ON public.crm_customer_proposals AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_update ON public.crm_customer_proposals AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('CRM'))) WITH CHECK ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_delete ON public.crm_customer_proposals AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('CRM')));

-- L'alerte suit la proposition ; un contact rattaché autrement (devis, fiche) n'a plus rien à faire valider.
CREATE FUNCTION qerp_module_internal.crm_proposal_alert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  UPDATE public.erp_alerts SET is_resolved = true, resolved_at = now(), resolved_by = 'system'
   WHERE tenant_id = OLD.tenant_id AND source_key = 'crm-customer:' || OLD.id AND NOT is_resolved;
  RETURN NULL;
END $fn$;
CREATE TRIGGER trg_crm_proposal_decided AFTER UPDATE OF status ON public.crm_customer_proposals
  FOR EACH ROW WHEN (OLD.status = 'pending' AND NEW.status <> 'pending') EXECUTE FUNCTION qerp_module_internal.crm_proposal_alert();
CREATE TRIGGER trg_crm_proposal_removed AFTER DELETE ON public.crm_customer_proposals
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.crm_proposal_alert();
CREATE FUNCTION qerp_module_internal.crm_close_proposal_of_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  UPDATE public.crm_customer_proposals SET status = 'accepted', customer_id = NEW.customer_id, decided_by = auth.uid(), decided_at = now()
   WHERE contact_id = NEW.id AND status = 'pending';
  RETURN NULL;
END $fn$;
CREATE TRIGGER trg_crm_close_proposal AFTER UPDATE OF customer_id ON public.crm_contacts
  FOR EACH ROW WHEN (NEW.customer_id IS NOT NULL AND OLD.customer_id IS DISTINCT FROM NEW.customer_id) EXECUTE FUNCTION qerp_module_internal.crm_close_proposal_of_contact();

-- Valeurs de départ d'une fiche client : celles de Paramètres → Comptes clients.
CREATE FUNCTION qerp_module_internal.crm_customer_defaults(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object('credit_limit', coalesce(s.default_credit_limit, 0), 'payment_terms',
      coalesce((SELECT p.days FROM public.ar_payment_terms p WHERE p.tenant_id = _tenant AND p.code = s.default_payment_term_code LIMIT 1), 30),
      'currency', CASE WHEN s.default_currency IS DISTINCT FROM t.currency AND public.exchange_rate_at(_tenant, s.default_currency, CURRENT_DATE) IS NOT NULL THEN s.default_currency END)
    FROM public.tenants t LEFT JOIN public.ar_general_settings s ON s.tenant_id = t.id WHERE t.id = _tenant
$fn$;

-- Une proposition par contact à la fois ; proposer de nouveau remplace celle qui attend.
CREATE FUNCTION public.crm_customer_propose(_contact_id uuid, _data jsonb DEFAULT '{}'::jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _c public.crm_contacts%ROWTYPE; _name text; _id uuid;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'crm.edit') IS NOT TRUE THEN RAISE EXCEPTION 'Droit « Modifier le CRM » requis' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _c FROM public.crm_contacts c WHERE c.id = _contact_id AND c.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR _c.anonymized_at IS NOT NULL THEN RAISE EXCEPTION 'Contact introuvable ou anonymisé' USING ERRCODE = 'QG100'; END IF;
  IF _c.customer_id IS NOT NULL THEN RAISE EXCEPTION 'Ce contact est déjà rattaché à un client' USING ERRCODE = 'QG100'; END IF;
  _data := coalesce(_data, '{}'::jsonb);
  _name := coalesce(nullif(btrim(_data->>'name'), ''), nullif(btrim(_c.company), ''), _c.full_name);
  IF length(_name) > 200 THEN RAISE EXCEPTION 'Le nom du client dépasse 200 caractères' USING ERRCODE = 'QG100'; END IF;
  INSERT INTO public.crm_customer_proposals AS p (tenant_id, contact_id, name, email, phone, address, tax_id, note, proposed_by)
  VALUES (_tenant, _contact_id, _name,
    nullif(btrim(CASE WHEN _data ? 'email' THEN _data->>'email' ELSE _c.email END), ''), nullif(btrim(CASE WHEN _data ? 'phone' THEN _data->>'phone' ELSE _c.phone END), ''),
    nullif(btrim(_data->>'address'), ''), nullif(btrim(_data->>'tax_id'), ''), nullif(btrim(_data->>'note'), ''), auth.uid())
  ON CONFLICT (contact_id) WHERE status = 'pending' DO UPDATE SET name = excluded.name, email = excluded.email, phone = excluded.phone, address = excluded.address,
    tax_id = excluded.tax_id, note = excluded.note, proposed_by = excluded.proposed_by, proposed_at = now()
  RETURNING id INTO _id;
  -- Le nom du client seulement : une alerte ne porte pas les coordonnées de la personne.
  INSERT INTO public.erp_alerts (tenant_id, module, alert_type, severity, title, message, action_required, source_key, link, params)
  VALUES (_tenant, 'CRM', 'crm_customer_to_validate', 'info', 'Client à valider : ' || _name, 'Le CRM propose un nouveau client. Validez-le, rattachez-le à un client existant ou refusez-le.',
    true, 'crm-customer:' || _id, '/crm/contacts?tab=proposals', jsonb_build_object('customer', _name))
  ON CONFLICT (tenant_id, source_key) WHERE source_key IS NOT NULL DO UPDATE SET title = excluded.title, params = excluded.params, is_resolved = false,
    resolved_at = NULL, resolved_by = NULL, read_at = NULL, created_at = now();
  RETURN _id;
END $fn$;

-- Propositions en attente, clients qui leur ressemblent et valeurs de départ d'une fiche client.
CREATE FUNCTION public.crm_customer_proposals_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'crm.view') IS NOT TRUE THEN RAISE EXCEPTION 'Droit « Consulter le CRM » requis' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'defaults', qerp_module_internal.crm_customer_defaults(_tenant),
    'proposals', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'contact_id', p.contact_id, 'contact_name', c.full_name, 'name', p.name, 'email', p.email,
        'phone', p.phone, 'address', p.address, 'tax_id', p.tax_id, 'note', p.note, 'proposed_by_name', u.full_name, 'proposed_at', p.proposed_at,
        'matches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name) ORDER BY k.name, k.id) FROM public.customers k
            WHERE k.tenant_id = _tenant AND (lower(btrim(k.name)) = lower(btrim(p.name)) OR lower(btrim(k.email)) = lower(p.email)
              OR regexp_replace(lower(k.tax_id), '[^a-z0-9]', '', 'g') = nullif(regexp_replace(lower(p.tax_id), '[^a-z0-9]', '', 'g'), ''))), '[]'::jsonb))
        ORDER BY p.proposed_at, p.id)
      FROM public.crm_customer_proposals p JOIN public.crm_contacts c ON c.id = p.contact_id
      LEFT JOIN public.profiles u ON u.id = p.proposed_by AND u.tenant_id = _tenant
     WHERE p.tenant_id = _tenant AND p.status = 'pending'), '[]'::jsonb));
END $fn$;

-- _decision : create (fiche créée avec _data), link (client existant _customer_id) ou reject (motif). Rend le client retenu.
CREATE FUNCTION public.crm_customer_decide(_id uuid, _decision text, _data jsonb DEFAULT '{}'::jsonb, _customer_id uuid DEFAULT NULL, _reason text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid()); _p public.crm_customer_proposals%ROWTYPE; _d jsonb; _defaults jsonb; _name text; _currency text;
  _customer uuid; _base text; _limit numeric; _terms integer;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'customers.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'Valider un client demande le droit « Créer et modifier les fiches clients »' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _p FROM public.crm_customer_proposals p WHERE p.id = _id AND p.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposition introuvable' USING ERRCODE = 'QG100'; END IF;
  IF _p.status <> 'pending' THEN RAISE EXCEPTION 'Cette proposition a déjà été traitée' USING ERRCODE = 'QG100'; END IF;
  _d := coalesce(_data, '{}'::jsonb);

  IF _decision = 'reject' THEN
    IF nullif(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Indiquez le motif du refus' USING ERRCODE = 'QG100'; END IF;
  ELSIF _decision = 'link' THEN
    SELECT k.id INTO _customer FROM public.customers k WHERE k.id = _customer_id AND k.tenant_id = _tenant;
    IF _customer IS NULL THEN RAISE EXCEPTION 'Choisissez un client de la société' USING ERRCODE = 'QG100'; END IF;
  ELSIF _decision = 'create' THEN
    PERFORM public.require_company_module('AR');
    _name := btrim(CASE WHEN _d ? 'name' THEN _d->>'name' ELSE _p.name END);
    IF nullif(_name, '') IS NULL OR length(_name) > 200 THEN RAISE EXCEPTION 'Le client doit avoir un nom de 200 caractères au plus' USING ERRCODE = 'QG100'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('crm_customer:' || _tenant || ':' || lower(_name), 0));
    IF EXISTS (SELECT 1 FROM public.customers k WHERE k.tenant_id = _tenant AND lower(btrim(k.name)) = lower(_name)) THEN
      RAISE EXCEPTION 'Un client porte déjà le nom « % » : rattachez le contact à ce client', _name USING ERRCODE = 'QG100';
    END IF;
    _defaults := qerp_module_internal.crm_customer_defaults(_tenant);
    _limit := CASE WHEN _d ? 'credit_limit' THEN (_d->>'credit_limit')::numeric ELSE (_defaults->>'credit_limit')::numeric END;
    _terms := CASE WHEN _d ? 'payment_terms' THEN (_d->>'payment_terms')::integer ELSE (_defaults->>'payment_terms')::integer END;
    _currency := nullif(upper(btrim(CASE WHEN _d ? 'currency' THEN _d->>'currency' ELSE _defaults->>'currency' END)), '');
    IF _limit IS NULL OR _limit < 0 OR _terms IS NULL OR _terms NOT BETWEEN 0 AND 365 THEN
      RAISE EXCEPTION 'Limite de crédit positive et délai de paiement de 0 à 365 jours attendus' USING ERRCODE = 'QG100';
    END IF;
    SELECT t.currency INTO _base FROM public.tenants t WHERE t.id = _tenant;
    IF _currency = _base THEN _currency := NULL; END IF;
    IF _currency IS NOT NULL AND public.exchange_rate_at(_tenant, _currency, CURRENT_DATE) IS NULL THEN
      RAISE EXCEPTION 'Aucun cours % / % : enregistrez-le dans Paramètres → Devises et cours', _currency, _base USING ERRCODE = 'QG030';
    END IF;
    INSERT INTO public.customers (tenant_id, name, email, phone, address, tax_id, credit_limit, payment_terms, currency)
    VALUES (_tenant, _name, nullif(btrim(CASE WHEN _d ? 'email' THEN _d->>'email' ELSE _p.email END), ''), nullif(btrim(CASE WHEN _d ? 'phone' THEN _d->>'phone' ELSE _p.phone END), ''),
      nullif(btrim(CASE WHEN _d ? 'address' THEN _d->>'address' ELSE _p.address END), ''), nullif(btrim(CASE WHEN _d ? 'tax_id' THEN _d->>'tax_id' ELSE _p.tax_id END), ''),
      _limit, _terms, _currency) RETURNING id INTO _customer;
  ELSE
    RAISE EXCEPTION 'Décision inconnue' USING ERRCODE = '22023';
  END IF;

  UPDATE public.crm_customer_proposals SET status = CASE WHEN _customer IS NULL THEN 'rejected' ELSE 'accepted' END, customer_id = _customer,
    reason = nullif(btrim(_reason), ''), decided_by = auth.uid(), decided_at = now() WHERE id = _id;
  IF _customer IS NOT NULL THEN
    UPDATE public.crm_contacts SET customer_id = _customer WHERE id = _p.contact_id;
    UPDATE public.crm_opportunities SET customer_id = _customer
     WHERE tenant_id = _tenant AND contact_id = _p.contact_id AND customer_id IS NULL AND converted_quotation_id IS NULL AND stage NOT IN ('won','lost');
  END IF;
  RETURN _customer;
END $fn$;

-- Fusion : les champs vides de la fiche gardée se complètent, affaires et activités la suivent, les autres fiches disparaissent.
CREATE FUNCTION public.crm_contacts_merge(_keep uuid, _others uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _ids uuid[] := ARRAY(SELECT DISTINCT u FROM unnest(_others) u WHERE u IS NOT NULL AND u <> _keep);
  _one public.crm_contacts%ROWTYPE; _n integer; _customers integer;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'crm.edit') IS NOT TRUE OR public.has_permission(auth.uid(), 'crm.delete') IS NOT TRUE THEN
    RAISE EXCEPTION 'Fusionner des contacts demande les droits de modification et de suppression du CRM' USING ERRCODE = '42501';
  END IF;
  IF _keep IS NULL OR cardinality(_ids) = 0 THEN RAISE EXCEPTION 'Choisissez au moins deux contacts' USING ERRCODE = 'QG100'; END IF;
  PERFORM 1 FROM public.crm_contacts c WHERE c.tenant_id = _tenant AND c.id = ANY (_ids || _keep) ORDER BY c.id FOR UPDATE;
  SELECT count(*), count(DISTINCT c.customer_id) INTO _n, _customers FROM public.crm_contacts c
   WHERE c.tenant_id = _tenant AND c.id = ANY (_ids || _keep) AND c.anonymized_at IS NULL;
  IF _n <> cardinality(_ids) + 1 THEN RAISE EXCEPTION 'Contact introuvable ou anonymisé' USING ERRCODE = 'QG100'; END IF;
  IF _customers > 1 THEN RAISE EXCEPTION 'Ces contacts sont rattachés à des clients différents : ils ne se fusionnent pas' USING ERRCODE = 'QG100'; END IF;
  FOR _one IN SELECT * FROM public.crm_contacts c WHERE c.tenant_id = _tenant AND c.id = ANY (_ids) ORDER BY c.created_at, c.id LOOP
    UPDATE public.crm_contacts k SET
        email = coalesce(nullif(btrim(k.email), ''), _one.email), phone = coalesce(nullif(btrim(k.phone), ''), _one.phone),
        company = coalesce(nullif(btrim(k.company), ''), _one.company), "position" = coalesce(nullif(btrim(k."position"), ''), _one."position"),
        source = coalesce(nullif(btrim(k.source), ''), _one.source), owner_id = coalesce(k.owner_id, _one.owner_id),
        customer_id = coalesce(k.customer_id, _one.customer_id),
        tags = ARRAY(SELECT DISTINCT t FROM unnest(k.tags || _one.tags) t ORDER BY t),
        notes = CASE WHEN nullif(btrim(_one.notes), '') IS NULL OR btrim(_one.notes) = btrim(k.notes) THEN k.notes
                     ELSE concat_ws(E'\n', nullif(btrim(k.notes), ''), btrim(_one.notes)) END
     WHERE k.id = _keep;
  END LOOP;
  UPDATE public.crm_opportunities o SET contact_id = _keep WHERE o.tenant_id = _tenant AND o.contact_id = ANY (_ids);
  UPDATE public.crm_activities a SET contact_id = _keep WHERE a.tenant_id = _tenant AND a.contact_id = ANY (_ids);
  -- Une seule proposition en attente suit, si la fiche gardée n'en a pas et n'a pas de client ; les autres partent avec leur fiche.
  UPDATE public.crm_customer_proposals p SET contact_id = _keep WHERE p.tenant_id = _tenant AND p.contact_id = ANY (_ids) AND (p.status <> 'pending' OR p.id = (
    SELECT q.id FROM public.crm_customer_proposals q JOIN public.crm_contacts k ON k.id = _keep AND k.customer_id IS NULL
     WHERE q.contact_id = ANY (_ids) AND q.status = 'pending'
       AND NOT EXISTS (SELECT 1 FROM public.crm_customer_proposals x WHERE x.contact_id = _keep AND x.status = 'pending')
     ORDER BY q.proposed_at, q.id LIMIT 1));
  DELETE FROM public.crm_contacts c WHERE c.tenant_id = _tenant AND c.id = ANY (_ids);
END $fn$;

-- Efface la personne : identité, coordonnées, notes, et le texte des activités à son nom. Le journal et les affaires restent.
CREATE FUNCTION public.crm_contact_anonymize(_id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _done timestamptz;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'crm.delete') IS NOT TRUE THEN
    RAISE EXCEPTION 'Anonymiser un contact demande le droit de suppression du CRM' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(_reason), '') IS NULL OR length(_reason) > 500 THEN RAISE EXCEPTION 'Indiquez le motif de l''anonymisation (500 caractères au plus)' USING ERRCODE = 'QG100'; END IF;
  SELECT c.anonymized_at INTO _done FROM public.crm_contacts c WHERE c.id = _id AND c.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contact introuvable' USING ERRCODE = 'QG100'; END IF;
  IF _done IS NOT NULL THEN RAISE EXCEPTION 'Ce contact est déjà anonymisé' USING ERRCODE = 'QG100'; END IF;
  UPDATE public.crm_contacts SET full_name = 'Contact anonymisé', email = NULL, phone = NULL, company = NULL, "position" = NULL, notes = NULL, tags = '{}',
      status = 'archived', anonymized_at = now(), anonymized_by = auth.uid(), anonymized_reason = btrim(_reason) WHERE id = _id;
  UPDATE public.crm_activities SET subject = 'Texte effacé (contact anonymisé)', notes = NULL, completed_at = coalesce(completed_at, now())
   WHERE contact_id = _id AND tenant_id = _tenant AND type NOT IN ('stage_change','assignment','conversion','so_conversion','export');
  DELETE FROM public.erp_alerts a USING public.crm_customer_proposals p
   WHERE p.contact_id = _id AND a.tenant_id = _tenant AND a.source_key = 'crm-customer:' || p.id;
  DELETE FROM public.crm_customer_proposals p WHERE p.contact_id = _id AND p.tenant_id = _tenant;
END $fn$;

REVOKE ALL ON FUNCTION public.crm_customer_propose(uuid, jsonb), public.crm_customer_proposals_read(), public.crm_customer_decide(uuid, text, jsonb, uuid, text),
  public.crm_contacts_merge(uuid, uuid[]), public.crm_contact_anonymize(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_customer_propose(uuid, jsonb), public.crm_customer_proposals_read(), public.crm_customer_decide(uuid, text, jsonb, uuid, text),
  public.crm_contacts_merge(uuid, uuid[]), public.crm_contact_anonymize(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.crm_proposal_alert(), qerp_module_internal.crm_close_proposal_of_contact(),
  qerp_module_internal.crm_customer_defaults(uuid) FROM PUBLIC, anon, authenticated;
SELECT public.install_tenant_isolation_triggers();
