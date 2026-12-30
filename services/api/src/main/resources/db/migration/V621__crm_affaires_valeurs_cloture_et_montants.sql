-- V621 : CRM, lot 1 « Chaîne fiable » (2/3) : valeurs contrôlées, affaire close ou chiffrée verrouillée, montants protégés par la base.
--
-- Écriture directe d'un utilisateur : toutes les règles ci-dessous. Fonctions de la base (conversion, commande) : valeurs seulement.
-- Montant d'une affaire : lisible par son responsable et par les titulaires de crm.view_sensitive, et par eux seuls. La colonne n'est
-- plus lisible en direct ; crm_opportunities_read() la masque ligne par ligne. Une nouvelle colonne doit recevoir son GRANT SELECT.

ALTER TABLE public.crm_opportunities
  ADD COLUMN lost_reason text,
  ADD COLUMN closed_at timestamptz,
  ALTER COLUMN currency DROP DEFAULT,
  ALTER COLUMN probability DROP DEFAULT;
COMMENT ON COLUMN public.crm_opportunities.lost_reason IS 'Motif de perte, vidé à la réouverture (il reste au journal) (V621)';
COMMENT ON COLUMN public.crm_opportunities.closed_at IS 'Moment du passage à « Gagné » ou « Perdu » (V621)';
-- La date de clôture des affaires déjà closes vient du journal quand il existe ; sinon elle reste inconnue.
UPDATE public.crm_opportunities o SET closed_at = (SELECT max(a.created_at) FROM public.crm_activities a
    WHERE a.opportunity_id = o.id AND a.type = 'stage_change' AND a.subject LIKE '%→ ' || o.stage)
 WHERE o.stage IN ('won', 'lost');

CREATE FUNCTION qerp_module_internal.guard_crm_opportunity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE
  _user boolean := row_security_active(TG_RELID);
  _insert boolean := TG_OP = 'INSERT';
  _was_closed boolean := false;
  _set public.crm_settings%ROWTYPE;
  _base text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF _user AND OLD.converted_quotation_id IS NOT NULL THEN
      RAISE EXCEPTION 'Cette affaire a un devis : archivez-la, elle ne se supprime pas' USING ERRCODE = 'QG100';
    END IF;
    RETURN OLD;
  END IF;

  -- ─ Valeurs (quel que soit l'auteur) ─
  IF nullif(btrim(NEW.name), '') IS NULL THEN RAISE EXCEPTION 'L''affaire doit avoir un nom' USING ERRCODE = 'QG100'; END IF;
  IF _insert OR NEW.stage IS DISTINCT FROM OLD.stage THEN
    IF NEW.stage IS NULL OR NEW.stage NOT IN ('lead','qualified','proposal','negotiation','won','lost') THEN
      RAISE EXCEPTION 'Étape inconnue : %', coalesce(NEW.stage, '(vide)') USING ERRCODE = 'QG100';
    END IF;
    IF NEW.stage IN ('won', 'lost') OR NEW.probability IS NULL OR (NOT _insert AND NEW.probability IS NOT DISTINCT FROM OLD.probability) THEN
      NEW.probability := CASE NEW.stage WHEN 'lead' THEN 10 WHEN 'qualified' THEN 30 WHEN 'proposal' THEN 60 WHEN 'negotiation' THEN 80 WHEN 'won' THEN 100 ELSE 0 END;
    END IF;
  END IF;
  IF NEW.probability IS NULL AND NOT _insert THEN NEW.probability := OLD.probability; END IF;
  IF (_insert OR NEW.probability IS DISTINCT FROM OLD.probability) AND NEW.probability NOT BETWEEN 0 AND 100 THEN
    RAISE EXCEPTION 'La probabilité est comprise entre 0 et 100 %%' USING ERRCODE = 'QG100';
  END IF;
  NEW.amount := coalesce(NEW.amount, 0);
  IF (_insert OR NEW.amount IS DISTINCT FROM OLD.amount) AND NEW.amount < 0 THEN
    RAISE EXCEPTION 'Le montant d''une affaire ne peut pas être négatif' USING ERRCODE = 'QG100';
  END IF;
  IF _insert OR NEW.currency IS DISTINCT FROM OLD.currency THEN
    SELECT t.currency INTO _base FROM public.tenants t WHERE t.id = NEW.tenant_id;
    NEW.currency := upper(btrim(NEW.currency));
    IF nullif(NEW.currency, '') IS NULL THEN
      SELECT c.currency INTO NEW.currency FROM public.customers c WHERE c.id = NEW.customer_id AND c.tenant_id = NEW.tenant_id;
      NEW.currency := coalesce(nullif(NEW.currency, ''), _base);
    END IF;
    IF NEW.currency !~ '^[A-Z]{3}$' OR (NEW.currency IS DISTINCT FROM _base
        AND public.exchange_rate_at(NEW.tenant_id, NEW.currency, CURRENT_DATE) IS NULL) THEN
      RAISE EXCEPTION 'Aucun cours % / % : enregistrez-le dans Paramètres → Devises et cours', NEW.currency, _base USING ERRCODE = 'QG030';
    END IF;
  END IF;
  IF _insert AND _user AND NEW.owner_id IS NULL THEN NEW.owner_id := auth.uid(); END IF;
  IF NEW.owner_id IS NOT NULL AND (_insert OR NEW.owner_id IS DISTINCT FROM OLD.owner_id)
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.owner_id AND p.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Le responsable doit être un membre de la société' USING ERRCODE = 'QG100';
  END IF;
  IF NEW.status IS NULL OR NEW.status NOT IN ('open','paused','closed','archived') THEN
    RAISE EXCEPTION 'Statut inconnu : %', coalesce(NEW.status, '(vide)') USING ERRCODE = 'QG100';
  END IF;
  -- « Clos » se déduit de l'étape ; seuls la pause et l'archivage se choisissent.
  IF NEW.status <> 'archived' THEN
    NEW.status := CASE WHEN NEW.stage IN ('won','lost') THEN 'closed' WHEN NEW.status = 'closed' THEN 'open' ELSE NEW.status END;
  END IF;
  NEW.lost_reason := CASE WHEN NEW.stage = 'lost' THEN nullif(btrim(NEW.lost_reason), '') END;
  IF NEW.stage NOT IN ('won','lost') THEN NEW.closed_at := NULL;
  ELSIF _insert OR NEW.stage IS DISTINCT FROM OLD.stage THEN NEW.closed_at := now();
  ELSE NEW.closed_at := OLD.closed_at; END IF;

  IF NOT _user THEN RETURN NEW; END IF;

  -- ─ Règles de l'utilisateur ─
  IF _insert THEN
    NEW.created_by := auth.uid();
  ELSE
    NEW.created_by := OLD.created_by;
    _was_closed := OLD.stage IN ('won','lost');
    IF _was_closed AND (NEW.stage, NEW.amount, NEW.currency, NEW.customer_id, NEW.contact_id, NEW.name, NEW.probability, NEW.expected_close_date, NEW.lost_reason)
        IS DISTINCT FROM (OLD.stage, OLD.amount, OLD.currency, OLD.customer_id, OLD.contact_id, OLD.name, OLD.probability, OLD.expected_close_date, nullif(btrim(OLD.lost_reason), '')) THEN
      RAISE EXCEPTION 'Affaire close : rouvrez-la avec un motif avant de la modifier' USING ERRCODE = 'QG100';
    END IF;
    IF OLD.converted_quotation_id IS NOT NULL AND (NEW.amount, NEW.currency, NEW.customer_id) IS DISTINCT FROM (OLD.amount, OLD.currency, OLD.customer_id) THEN
      RAISE EXCEPTION 'Montant, devise et client suivent le devis de l''affaire : modifiez le devis' USING ERRCODE = 'QG100';
    END IF;
    IF coalesce(OLD.owner_id, OLD.created_by) IS DISTINCT FROM auth.uid() AND public.has_permission(auth.uid(), 'crm.view_sensitive') IS NOT TRUE THEN
      IF (NEW.amount, NEW.currency) IS DISTINCT FROM (OLD.amount, OLD.currency) THEN
        RAISE EXCEPTION 'Seuls le responsable de l''affaire et les titulaires du droit « données sensibles » changent son montant' USING ERRCODE = '42501';
      END IF;
      -- Sans cette règle, se nommer responsable suffirait pour lire le montant d'un collègue.
      IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
        RAISE EXCEPTION 'Seuls le responsable de l''affaire et les titulaires du droit « données sensibles » la réaffectent' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  IF NEW.stage IN ('won','lost') AND NOT _was_closed THEN
    SELECT * INTO _set FROM public.crm_settings s WHERE s.tenant_id = NEW.tenant_id;
    IF NEW.stage = 'lost' AND NEW.lost_reason IS NULL AND coalesce(_set.lost_reason_required, true) THEN
      RAISE EXCEPTION 'Indiquez le motif de la perte' USING ERRCODE = 'QG100';
    END IF;
    IF NEW.stage = 'won' AND NEW.converted_quotation_id IS NULL AND coalesce(_set.won_requires_quote, true) AND public.company_module_active('Sales') THEN
      RAISE EXCEPTION 'Établissez d''abord le devis : une affaire se gagne sur un devis' USING ERRCODE = 'QG100';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER guard_crm_opportunity BEFORE INSERT OR UPDATE OR DELETE ON public.crm_opportunities
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_crm_opportunity();

-- Journal : étape et responsable, avec le motif (perte, réouverture, commande confirmée).
CREATE OR REPLACE FUNCTION public.crm_audit_stage_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $fn$
BEGIN
  IF NEW.stage IS DISTINCT FROM OLD.stage THEN
    INSERT INTO public.crm_activities(tenant_id, opportunity_id, contact_id, type, subject, notes, completed_at, created_by)
    VALUES (NEW.tenant_id, NEW.id, NEW.contact_id, 'stage_change', 'Étape : ' || OLD.stage || ' → ' || NEW.stage,
            coalesce(nullif(current_setting('qerp.crm_reason', true), ''), NEW.lost_reason), now(), auth.uid());
  END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    INSERT INTO public.crm_activities(tenant_id, opportunity_id, contact_id, type, subject, completed_at, created_by)
    VALUES (NEW.tenant_id, NEW.id, NEW.contact_id, 'assignment',
            'Responsable : ' || coalesce((SELECT p.full_name FROM public.profiles p WHERE p.id = OLD.owner_id), '—')
              || ' → ' || coalesce((SELECT p.full_name FROM public.profiles p WHERE p.id = NEW.owner_id), '—'), now(), auth.uid());
  END IF;
  RETURN NEW;
END $fn$;

-- ─── Lecture : affaires des collègues selon le réglage, montants jamais en direct ───
DROP POLICY crm_opportunities_select ON public.crm_opportunities;
CREATE POLICY crm_opportunities_select ON public.crm_opportunities FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_crm_perm(auth.uid(), 'view'))
    AND (coalesce(owner_id, created_by) = (SELECT auth.uid()) OR (SELECT public.has_crm_perm(auth.uid(), 'view_sensitive'))
      OR (SELECT coalesce((SELECT s.colleagues_visible FROM public.crm_settings s WHERE s.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))), true))));
DROP POLICY crm_activities_select ON public.crm_activities;
CREATE POLICY crm_activities_select ON public.crm_activities FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_crm_perm(auth.uid(), 'view'))
    AND (opportunity_id IS NULL OR EXISTS (SELECT 1 FROM public.crm_opportunities o WHERE o.id = crm_activities.opportunity_id)));
CREATE INDEX crm_opportunities_quotation ON public.crm_opportunities(converted_quotation_id) WHERE converted_quotation_id IS NOT NULL;

REVOKE SELECT ON public.crm_opportunities FROM anon, authenticated;
GRANT SELECT (id, tenant_id, contact_id, name, stage, currency, probability, expected_close_date, owner_id, status, notes, created_by, created_at,
  updated_at, customer_id, converted_quotation_id, conversion_link_verified, lost_reason, closed_at) ON public.crm_opportunities TO authenticated;

CREATE FUNCTION public.crm_opportunities_read(_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _me uuid := auth.uid(); _all boolean; _others boolean; _base text;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_crm_perm(_me, 'view') IS NOT TRUE THEN RAISE EXCEPTION 'Droit « Consulter le CRM » requis' USING ERRCODE = '42501'; END IF;
  _all := public.has_crm_perm(_me, 'view_sensitive');
  _others := _all OR coalesce((SELECT s.colleagues_visible FROM public.crm_settings s WHERE s.tenant_id = _tenant), true);
  SELECT t.currency INTO _base FROM public.tenants t WHERE t.id = _tenant;
  RETURN (
    WITH seen AS (
      SELECT o AS r, coalesce(o.owner_id, o.created_by) IS NOT DISTINCT FROM _me OR _all AS shown FROM public.crm_opportunities o
       WHERE o.tenant_id = _tenant AND (_id IS NULL OR o.id = _id) AND (_others OR coalesce(o.owner_id, o.created_by) = _me)
    ), rates AS (
      SELECT c.currency, public.exchange_rate_at(_tenant, c.currency, CURRENT_DATE) AS rate FROM (SELECT DISTINCT (s.r).currency FROM seen s) c
    )
    SELECT coalesce(jsonb_agg(to_jsonb(s.r) || jsonb_build_object(
        'amount', CASE WHEN s.shown THEN (s.r).amount END, 'amount_visible', s.shown, 'company_currency', _base,
        'base_amount', CASE WHEN s.shown THEN round((s.r).amount * x.rate, 2) END, 'rate_missing', x.rate IS NULL,
        'owner_name', p.full_name, 'contact_name', c.full_name, 'customer_name', k.name)
        ORDER BY (s.r).expected_close_date NULLS LAST, (s.r).id), '[]'::jsonb)
      FROM seen s JOIN rates x ON x.currency = (s.r).currency
      LEFT JOIN public.profiles p ON p.id = (s.r).owner_id AND p.tenant_id = _tenant
      LEFT JOIN public.crm_contacts c ON c.id = (s.r).contact_id
      LEFT JOIN public.customers k ON k.id = (s.r).customer_id);
END $fn$;

-- ─── Écriture sous les règles d'accès de l'appelant : seules les clés envoyées changent ───
CREATE FUNCTION public.crm_opportunity_save(_data jsonb) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE
  _allowed constant text[] := ARRAY['contact_id','name','stage','amount','currency','probability','expected_close_date','owner_id','status','notes','customer_id','lost_reason'];
  _cols text[]; _id uuid := nullif(_data->>'id', '')::uuid; _n integer;
BEGIN
  SELECT array_agg(k ORDER BY k) INTO _cols FROM jsonb_object_keys(_data) k WHERE k = ANY (_allowed);
  IF _cols IS NULL THEN RAISE EXCEPTION 'Aucune donnée modifiable fournie' USING ERRCODE = '22023'; END IF;
  IF _id IS NULL THEN
    _id := gen_random_uuid();
    EXECUTE format('INSERT INTO public.crm_opportunities(id, tenant_id, %s) SELECT $1, public.get_user_tenant_id(auth.uid()), %s FROM jsonb_populate_record(NULL::public.crm_opportunities, $2) r',
      (SELECT string_agg(quote_ident(c), ',') FROM unnest(_cols) c),
      (SELECT string_agg(CASE c WHEN 'stage' THEN 'coalesce(r.stage,''lead'')' WHEN 'status' THEN 'coalesce(r.status,''open'')' ELSE 'r.' || quote_ident(c) END, ',') FROM unnest(_cols) c))
      USING _id, _data;
  ELSE
    EXECUTE format('UPDATE public.crm_opportunities o SET %s FROM jsonb_populate_record(NULL::public.crm_opportunities, $2) r WHERE o.id = $1',
      (SELECT string_agg(format('%1$I = r.%1$I', c), ',') FROM unnest(_cols) c)) USING _id, _data;
    GET DIAGNOSTICS _n = ROW_COUNT;
    IF _n = 0 THEN RAISE EXCEPTION 'Affaire introuvable ou droit de modification insuffisant' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN _id;
END $fn$;

-- Action groupée : tout ou rien.
CREATE FUNCTION public.crm_opportunities_bulk(_ids uuid[], _patch jsonb) RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _one uuid; _n integer := 0; _clean jsonb;
BEGIN
  SELECT jsonb_object_agg(e.key, e.value) INTO _clean FROM jsonb_each(_patch) e WHERE e.key IN ('stage','owner_id','status','probability','lost_reason');
  IF _clean IS NULL OR coalesce(cardinality(_ids), 0) = 0 THEN RAISE EXCEPTION 'Aucun élément sélectionné' USING ERRCODE = '22023'; END IF;
  FOR _one IN SELECT DISTINCT u FROM unnest(_ids) u ORDER BY u LOOP
    PERFORM public.crm_opportunity_save(_clean || jsonb_build_object('id', _one));
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $fn$;

CREATE FUNCTION public.crm_opportunity_reopen(_id uuid, _stage text, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _o public.crm_opportunities%ROWTYPE; _order text;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'crm.convert') IS NOT TRUE THEN
    RAISE EXCEPTION 'Rouvrir une affaire demande le droit « Convertir une opportunité »' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Indiquez le motif de la réouverture' USING ERRCODE = 'QG100'; END IF;
  IF _stage IS NULL OR _stage NOT IN ('lead','qualified','proposal','negotiation') THEN
    RAISE EXCEPTION 'Choisissez une étape ouverte' USING ERRCODE = 'QG100';
  END IF;
  SELECT * INTO _o FROM public.crm_opportunities o WHERE o.id = _id AND o.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'opportunity_not_found' USING ERRCODE = 'QG100'; END IF;
  IF _o.stage NOT IN ('won','lost') THEN RAISE EXCEPTION 'Cette affaire est déjà ouverte' USING ERRCODE = 'QG100'; END IF;
  SELECT s.so_number INTO _order FROM public.sales_orders s
   WHERE s.tenant_id = _tenant AND s.quotation_id = _o.converted_quotation_id AND s.status NOT IN ('draft','cancelled') ORDER BY s.created_at LIMIT 1;
  IF _order IS NOT NULL THEN RAISE EXCEPTION 'La commande % est confirmée : l''affaire reste gagnée', _order USING ERRCODE = 'QG100'; END IF;
  PERFORM set_config('qerp.crm_reason', 'Réouverture : ' || btrim(_reason), true);
  UPDATE public.crm_opportunities SET stage = _stage, status = CASE status WHEN 'archived' THEN 'archived' ELSE 'open' END WHERE id = _id;
  PERFORM set_config('qerp.crm_reason', '', true);
END $fn$;

REVOKE ALL ON FUNCTION public.crm_opportunities_read(uuid), public.crm_opportunity_save(jsonb), public.crm_opportunities_bulk(uuid[], jsonb),
  public.crm_opportunity_reopen(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_opportunities_read(uuid), public.crm_opportunity_save(jsonb), public.crm_opportunities_bulk(uuid[], jsonb),
  public.crm_opportunity_reopen(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.guard_crm_opportunity() FROM PUBLIC, anon, authenticated;
