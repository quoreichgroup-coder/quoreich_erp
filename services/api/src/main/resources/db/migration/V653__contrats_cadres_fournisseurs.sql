-- V653 : contrats-cadres fournisseurs (audit-erp/83, modèle SAP « outline agreement »).
--
-- Un contrat fixe des prix pour une période, avec un plafond facultatif en quantité (par ligne) et en montant (en-tête). Il n'engage ni budget ni
-- écriture : seules les commandes engagent. Une fois actif, il ne change plus que par un avenant motivé, approuvé comme le contrat ; l'ancienne
-- version reste au journal. Tout passe par les fonctions : les tables sont en lecture seule.

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('procurement.contract', 'procurement', 'contract', 'Préparer les contrats fournisseurs'),
  ('procurement.contract_approve', 'procurement', 'contract_approve', 'Approuver les contrats fournisseurs');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code)
SELECT role_code, CASE permission_code WHEN 'procurement.rfq' THEN 'procurement.contract' ELSE 'procurement.contract_approve' END
  FROM public.erp_system_role_permissions WHERE permission_code IN ('procurement.rfq', 'procurement.rfq_award');
SELECT set_config('qerp.system_roles_seed', 'on', true) IS NOT NULL AS alimentation;
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, s.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions s
    ON s.role_code = r.code AND s.permission_code IN ('procurement.contract', 'procurement.contract_approve')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true) IS NOT NULL AS fin_alimentation;

INSERT INTO public.numbering_document_types(code, module, label, default_prefix, default_format, default_reset, sort_order)
VALUES ('purchase_contract', 'Procurement', 'Contrat fournisseur', 'CTF-', 'CTF-YYYY-####', 'yearly', 32);

CREATE TABLE public.purchase_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  contract_number text NOT NULL,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id),
  title text NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 200),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  valid_from date NOT NULL,
  valid_to date NOT NULL,
  amount_limit numeric(18,2) CHECK (amount_limit > 0),
  conditions text CHECK (char_length(conditions) <= 5000),
  rfq_id uuid REFERENCES public.rfqs(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'active', 'closed')),
  version integer NOT NULL DEFAULT 1,
  -- Avenant en attente d'approbation : le contrat en vigueur continue de s'appliquer jusque-là.
  pending_change jsonb, pending_reason text, pending_by uuid,
  created_by uuid NOT NULL, edited_by uuid[] NOT NULL DEFAULT '{}',
  approved_by uuid, approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_contracts_number UNIQUE (tenant_id, contract_number),
  CONSTRAINT purchase_contracts_period CHECK (valid_to >= valid_from),
  CONSTRAINT purchase_contracts_pending CHECK ((pending_change IS NULL) = (pending_by IS NULL) AND (pending_change IS NULL OR status = 'active'))
);
CREATE INDEX purchase_contracts_supplier ON public.purchase_contracts(supplier_id, status);
CREATE INDEX purchase_contracts_rfq ON public.purchase_contracts(rfq_id) WHERE rfq_id IS NOT NULL;

-- Prix et quantité dans l'unité du contrat ; le facteur vers l'unité de l'article est figé, comme sur les pièces d'achat (V651).
CREATE TABLE public.purchase_contract_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES public.purchase_contracts(id) ON DELETE CASCADE,
  line_no integer NOT NULL,
  item_id uuid REFERENCES public.items(id),
  description text NOT NULL CHECK (btrim(description) <> '' AND char_length(description) <= 500),
  unit_id uuid REFERENCES public.inventory_units(id),
  unit_code text, unit_num numeric NOT NULL DEFAULT 1 CHECK (unit_num > 0), unit_den numeric NOT NULL DEFAULT 1 CHECK (unit_den > 0),
  unit_price numeric(18,4) NOT NULL CHECK (unit_price >= 0),
  target_quantity numeric CHECK (target_quantity > 0),
  CONSTRAINT purchase_contract_lines_unit CHECK (unit_id IS NULL OR item_id IS NOT NULL)
);
CREATE UNIQUE INDEX purchase_contract_lines_item ON public.purchase_contract_lines(contract_id, item_id) WHERE item_id IS NOT NULL;
CREATE INDEX purchase_contract_lines_contract ON public.purchase_contract_lines(contract_id, line_no);
CREATE INDEX purchase_contract_lines_by_item ON public.purchase_contract_lines(item_id) WHERE item_id IS NOT NULL;
CREATE INDEX purchase_contract_lines_unit_id ON public.purchase_contract_lines(unit_id) WHERE unit_id IS NOT NULL;

CREATE TABLE public.purchase_contract_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES public.purchase_contracts(id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('created', 'submitted', 'approved', 'rejected', 'amendment_requested', 'amended', 'amendment_rejected', 'closed')),
  version integer NOT NULL,
  reason text,
  -- Avenant appliqué : la version remplacée, en entier.
  previous jsonb,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_contract_events_contract ON public.purchase_contract_events(contract_id, id);

DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['purchase_contracts', 'purchase_contract_lines', 'purchase_contract_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', _t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Procurement''))) WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    -- Prix négociés : réservés à qui a un droit d'approvisionnement.
    EXECUTE format('CREATE POLICY "Lecture acheteurs" ON public.%I FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.can_access_alert_module(''Procurement'')))', _t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', _t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', _t);
  END LOOP;
END $$;

-- ─── Fonctions internes ───
CREATE FUNCTION qerp_module_internal.contract_target(_id uuid, _permission text) RETURNS public.purchase_contracts
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _c public.purchase_contracts;
BEGIN
  IF _tenant IS NULL OR public.has_permission(auth.uid(), _permission) IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT p.label FROM public.erp_permission_catalog p WHERE p.code = _permission) USING ERRCODE = '42501';
  END IF;
  IF _id IS NULL THEN RETURN NULL; END IF;
  SELECT c.* INTO _c FROM public.purchase_contracts c WHERE c.id = _id AND c.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contrat introuvable dans la société active' USING ERRCODE = 'QG095'; END IF;
  RETURN _c;
END $$;

CREATE FUNCTION qerp_module_internal.contract_log(_c public.purchase_contracts, _event text, _reason text, _previous jsonb DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  INSERT INTO public.purchase_contract_events(tenant_id, contract_id, event, version, reason, previous, created_by)
  VALUES (_c.tenant_id, _c.id, _event, _c.version, nullif(btrim(_reason), ''), _previous, auth.uid())
$$;

CREATE FUNCTION qerp_module_internal.contract_snapshot(_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT jsonb_build_object('title', c.title, 'valid_from', c.valid_from, 'valid_to', c.valid_to, 'amount_limit', c.amount_limit, 'conditions', c.conditions, 'version', c.version,
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'description', l.description, 'unit_id', l.unit_id, 'unit_code', l.unit_code,
        'unit_price', l.unit_price, 'target_quantity', l.target_quantity) ORDER BY l.line_no), '[]') FROM public.purchase_contract_lines l WHERE l.contract_id = c.id))
    FROM public.purchase_contracts c WHERE c.id = _id
$$;

-- Deux contrats en vigueur le même jour pour le même article laisseraient le prix au hasard.
CREATE FUNCTION qerp_module_internal.contract_assert_applicable(_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _x record;
BEGIN
  IF NOT EXISTS (SELECT FROM public.purchase_contract_lines l WHERE l.contract_id = _id) THEN
    RAISE EXCEPTION 'Ajoutez au moins une ligne au contrat' USING ERRCODE = 'QG095';
  END IF;
  SELECT o.contract_number, l.description INTO _x
    FROM public.purchase_contracts c JOIN public.purchase_contract_lines l ON l.contract_id = c.id AND l.item_id IS NOT NULL
    JOIN public.purchase_contracts o ON o.tenant_id = c.tenant_id AND o.supplier_id = c.supplier_id AND o.currency = c.currency AND o.id <> c.id AND o.status = 'active'
         AND daterange(o.valid_from, o.valid_to, '[]') && daterange(c.valid_from, c.valid_to, '[]')
    JOIN public.purchase_contract_lines ol ON ol.contract_id = o.id AND ol.item_id = l.item_id
   WHERE c.id = _id LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION '« % » est déjà au contrat % sur la même période : changez les dates ou clôturez l''autre contrat', _x.description, _x.contract_number USING ERRCODE = 'QG095';
  END IF;
END $$;

-- Écrit l'en-tête et les lignes d'un contrat existant. Une ligne garde son identifiant : les commandes qui la citent la suivent.
CREATE FUNCTION qerp_module_internal.contract_apply(_id uuid, _data jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _c public.purchase_contracts; _l jsonb; _n integer := 0; _keep uuid[] := '{}'; _line uuid; _item uuid; _unit uuid; _label text; _r record; _old public.purchase_contract_lines; _cited boolean;
BEGIN
  SELECT c.* INTO STRICT _c FROM public.purchase_contracts c WHERE c.id = _id;
  IF nullif(_data ->> 'valid_from', '') IS NULL OR nullif(_data ->> 'valid_to', '') IS NULL OR (_data ->> 'valid_to')::date < (_data ->> 'valid_from')::date THEN
    RAISE EXCEPTION 'Indiquez une date de début et une date de fin, dans cet ordre' USING ERRCODE = 'QG095';
  END IF;
  IF nullif(btrim(_data ->> 'title'), '') IS NULL THEN RAISE EXCEPTION 'Indiquez l''objet du contrat' USING ERRCODE = 'QG095'; END IF;
  UPDATE public.purchase_contracts SET title = btrim(_data ->> 'title'), valid_from = (_data ->> 'valid_from')::date, valid_to = (_data ->> 'valid_to')::date,
    amount_limit = nullif(_data ->> 'amount_limit', '')::numeric, conditions = nullif(btrim(_data ->> 'conditions'), ''), updated_at = now() WHERE id = _id;

  IF jsonb_typeof(_data -> 'lines') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Lignes du contrat invalides' USING ERRCODE = '22023'; END IF;
  -- Les lignes retirées partent d'abord : un article peut changer de ligne dans le même enregistrement.
  SELECT coalesce(array_agg((x.l ->> 'id')::uuid), '{}') INTO _keep FROM jsonb_array_elements(_data -> 'lines') x(l) WHERE nullif(x.l ->> 'id', '') IS NOT NULL;
  IF EXISTS (SELECT FROM unnest(_keep) k WHERE NOT EXISTS (SELECT FROM public.purchase_contract_lines l WHERE l.id = k AND l.contract_id = _id)) THEN
    RAISE EXCEPTION 'Ligne étrangère au contrat' USING ERRCODE = 'QG017';
  END IF;
  SELECT l.description INTO _label FROM public.purchase_contract_lines l
   WHERE l.contract_id = _id AND NOT (l.id = ANY(_keep)) AND qerp_module_internal.contract_line_cited(l.id) LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION '« % » figure déjà sur une commande : la ligne ne se retire plus', _label USING ERRCODE = 'QG095'; END IF;
  DELETE FROM public.purchase_contract_lines l WHERE l.contract_id = _id AND NOT (l.id = ANY(_keep));

  FOR _l IN SELECT value FROM jsonb_array_elements(_data -> 'lines') LOOP
    _n := _n + 1; _line := nullif(_l ->> 'id', '')::uuid; _item := nullif(_l ->> 'item_id', '')::uuid; _unit := nullif(_l ->> 'unit_id', '')::uuid; _old := NULL; _cited := false;
    IF _line IS NOT NULL THEN
      SELECT l.* INTO _old FROM public.purchase_contract_lines l WHERE l.id = _line;
      _cited := qerp_module_internal.contract_line_cited(_line);
    END IF;
    IF _item IS NOT NULL THEN
      SELECT i.name INTO _label FROM public.items i WHERE i.id = _item AND i.tenant_id = _c.tenant_id AND i.status = 'active';
      IF NOT FOUND THEN RAISE EXCEPTION 'Ligne % : article introuvable ou inactif', _n USING ERRCODE = 'QG095'; END IF;
      SELECT r.num, r.den, r.code INTO _r FROM qerp_module_internal.item_unit_ratio(_item, _unit) r;
      IF NOT FOUND THEN RAISE EXCEPTION 'Ligne % : unité non définie pour cet article', _n USING ERRCODE = 'QG056'; END IF;
      _label := coalesce(nullif(btrim(_l ->> 'description'), ''), _label);
    ELSE
      _label := nullif(btrim(_l ->> 'description'), ''); _unit := NULL;
      SELECT 1::numeric AS num, 1::numeric AS den, NULL::text AS code INTO _r;
      IF _label IS NULL THEN RAISE EXCEPTION 'Ligne % : choisissez un article ou écrivez un libellé', _n USING ERRCODE = 'QG095'; END IF;
    END IF;
    IF coalesce((_l ->> 'unit_price')::numeric, 0) <= 0 THEN RAISE EXCEPTION 'Ligne % (« % ») : indiquez le prix négocié', _n, _label USING ERRCODE = 'QG095'; END IF;
    IF coalesce(nullif(_l ->> 'target_quantity', '')::numeric, 1) <= 0 THEN RAISE EXCEPTION 'Ligne % (« % ») : quantité positive, ou vide si elle n''est pas limitée', _n, _label USING ERRCODE = 'QG095'; END IF;
    IF _cited AND (_old.item_id IS DISTINCT FROM _item OR _old.unit_id IS DISTINCT FROM _unit) THEN
      RAISE EXCEPTION '« % » figure déjà sur une commande : l''article et l''unité ne changent plus', _old.description USING ERRCODE = 'QG095';
    END IF;
    -- Unité inchangée : le facteur reste celui de la signature.
    IF _old.id IS NOT NULL AND _old.item_id IS NOT DISTINCT FROM _item AND _old.unit_id IS NOT DISTINCT FROM _unit AND _c.status = 'active' THEN
      _r.num := _old.unit_num; _r.den := _old.unit_den; _r.code := _old.unit_code;
    END IF;
    BEGIN
      INSERT INTO public.purchase_contract_lines AS t (id, tenant_id, contract_id, line_no, item_id, description, unit_id, unit_code, unit_num, unit_den, unit_price, target_quantity)
      VALUES (coalesce(_line, gen_random_uuid()), _c.tenant_id, _id, _n, _item, _label, _unit, _r.code, _r.num, _r.den, (_l ->> 'unit_price')::numeric, nullif(_l ->> 'target_quantity', '')::numeric)
      ON CONFLICT (id) DO UPDATE SET line_no = excluded.line_no, item_id = excluded.item_id, description = excluded.description, unit_id = excluded.unit_id, unit_code = excluded.unit_code,
        unit_num = excluded.unit_num, unit_den = excluded.unit_den, unit_price = excluded.unit_price, target_quantity = excluded.target_quantity;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION '« % » figure deux fois dans le contrat', _label USING ERRCODE = 'QG095';
    END;
  END LOOP;
END $$;

-- Séparation des tâches : le réglage des approbations d'achat (V610) vaut aussi pour les contrats.
CREATE FUNCTION qerp_module_internal.contract_decider_wrote(_c public.purchase_contracts) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT CASE (public.procurement_setting(_c.tenant_id)).approval_separation
    WHEN 'none' THEN false
    WHEN 'author' THEN auth.uid() = coalesce(_c.pending_by, _c.created_by)
    ELSE auth.uid() = coalesce(_c.pending_by, _c.created_by) OR (_c.pending_by IS NULL AND auth.uid() = ANY(_c.edited_by)) END
$$;

-- ─── Fonctions appelées par l'écran ───
CREATE FUNCTION public.purchase_contract_save(_id uuid, _data jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _c public.purchase_contracts; _tenant uuid := public.get_user_tenant_id(auth.uid()); _supplier uuid := nullif(_data ->> 'supplier_id', '')::uuid; _currency text;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _c := qerp_module_internal.contract_target(_id, 'procurement.contract');
  IF _c.status = 'closed' THEN RAISE EXCEPTION 'Le contrat % est clos', _c.contract_number USING ERRCODE = 'QG095'; END IF;
  IF _c.status = 'submitted' THEN RAISE EXCEPTION 'Le contrat % attend une décision : il ne se modifie pas', _c.contract_number USING ERRCODE = 'QG095'; END IF;
  IF _c.id IS NOT NULL AND (_data ->> 'version')::integer IS DISTINCT FROM _c.version THEN
    RAISE EXCEPTION 'Le contrat % a été modifié entre-temps : rouvrez-le', _c.contract_number USING ERRCODE = '40001';
  END IF;

  IF _c.status = 'active' THEN
    IF _c.pending_change IS NOT NULL THEN RAISE EXCEPTION 'Un avenant attend déjà une décision sur le contrat %', _c.contract_number USING ERRCODE = 'QG095'; END IF;
    IF _supplier IS DISTINCT FROM _c.supplier_id OR _data ->> 'currency' IS DISTINCT FROM _c.currency THEN
      RAISE EXCEPTION 'Le fournisseur et la devise d''un contrat en vigueur ne changent pas : créez un autre contrat' USING ERRCODE = 'QG095';
    END IF;
    IF nullif(btrim(_data ->> 'reason'), '') IS NULL THEN RAISE EXCEPTION 'Indiquez le motif de l''avenant' USING ERRCODE = 'QG095'; END IF;
    -- L'avenant est essayé puis annulé : une erreur se voit à la saisie, pas à l'approbation.
    BEGIN
      PERFORM qerp_module_internal.contract_apply(_id, _data); PERFORM qerp_module_internal.contract_assert_applicable(_id);
      RAISE EXCEPTION USING ERRCODE = 'QGOK1';
    EXCEPTION WHEN SQLSTATE 'QGOK1' THEN NULL;
    END;
    UPDATE public.purchase_contracts SET pending_change = _data - ARRAY['reason', 'version'], pending_reason = btrim(_data ->> 'reason'), pending_by = auth.uid(), updated_at = now() WHERE id = _id;
    PERFORM qerp_module_internal.contract_log(_c, 'amendment_requested', _data ->> 'reason');
    RETURN _id;
  END IF;

  IF NOT EXISTS (SELECT FROM public.suppliers s WHERE s.id = _supplier AND s.tenant_id = _tenant AND s.status = 'active') THEN
    RAISE EXCEPTION 'Choisissez un fournisseur actif' USING ERRCODE = 'QG095';
  END IF;
  SELECT upper(coalesce(nullif(btrim(_data ->> 'currency'), ''), t.currency)) INTO _currency FROM public.tenants t WHERE t.id = _tenant;
  IF public.exchange_rate_at(_tenant, _currency, CURRENT_DATE) IS NULL THEN RAISE EXCEPTION 'Aucun cours pour la devise %', _currency USING ERRCODE = 'QG030'; END IF;
  IF _c.id IS NULL THEN
    INSERT INTO public.purchase_contracts(tenant_id, contract_number, supplier_id, title, currency, valid_from, valid_to, rfq_id, created_by)
    VALUES (_tenant, public.next_document_number(_tenant, 'purchase_contract', CURRENT_DATE), _supplier, '-', _currency, CURRENT_DATE, CURRENT_DATE,
            (SELECT r.id FROM public.rfqs r WHERE r.id = nullif(_data ->> 'rfq_id', '')::uuid AND r.tenant_id = _tenant), auth.uid())
    RETURNING * INTO _c;
    PERFORM qerp_module_internal.contract_log(_c, 'created', NULL);
  ELSE
    UPDATE public.purchase_contracts SET supplier_id = _supplier, currency = _currency, version = version + 1,
      edited_by = CASE WHEN auth.uid() = ANY(edited_by) THEN edited_by ELSE edited_by || auth.uid() END WHERE id = _c.id;
  END IF;
  PERFORM qerp_module_internal.contract_apply(_c.id, _data);
  RETURN _c.id;
END $$;

CREATE FUNCTION public.purchase_contract_submit(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _c public.purchase_contracts;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _c := qerp_module_internal.contract_target(_id, 'procurement.contract');
  IF _c.status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'Seul un contrat en brouillon se soumet' USING ERRCODE = 'QG095'; END IF;
  IF _c.valid_to < CURRENT_DATE THEN RAISE EXCEPTION 'Le contrat est déjà terminé : changez sa date de fin' USING ERRCODE = 'QG095'; END IF;
  PERFORM qerp_module_internal.contract_assert_applicable(_id);
  UPDATE public.purchase_contracts SET status = 'submitted', updated_at = now() WHERE id = _id;
  PERFORM qerp_module_internal.contract_log(_c, 'submitted', NULL);
END $$;

-- Une seule décision pour les deux cas : contrat soumis, ou avenant en attente.
CREATE FUNCTION public.purchase_contract_decide(_id uuid, _approve boolean, _comment text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _c public.purchase_contracts; _before jsonb;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _c := qerp_module_internal.contract_target(_id, 'procurement.contract_approve');
  IF _c.status IS DISTINCT FROM 'submitted' AND _c.pending_change IS NULL THEN RAISE EXCEPTION 'Aucune décision n''est attendue sur le contrat %', _c.contract_number USING ERRCODE = 'QG095'; END IF;
  IF _approve IS NULL THEN RAISE EXCEPTION 'Décision manquante' USING ERRCODE = '22023'; END IF;
  IF qerp_module_internal.contract_decider_wrote(_c) THEN
    RAISE EXCEPTION 'Contrat % : la décision revient à une autre personne que son auteur', _c.contract_number USING ERRCODE = '42501';
  END IF;
  IF NOT _approve THEN
    IF nullif(btrim(_comment), '') IS NULL THEN RAISE EXCEPTION 'Indiquez le motif du rejet' USING ERRCODE = 'QG095'; END IF;
    UPDATE public.purchase_contracts SET status = CASE WHEN status = 'submitted' THEN 'draft' ELSE status END, pending_change = NULL, pending_reason = NULL, pending_by = NULL, updated_at = now() WHERE id = _id;
    PERFORM qerp_module_internal.contract_log(_c, CASE WHEN _c.status = 'submitted' THEN 'rejected' ELSE 'amendment_rejected' END, _comment);
    RETURN;
  END IF;
  IF _c.pending_change IS NOT NULL THEN
    _before := qerp_module_internal.contract_snapshot(_id);
    PERFORM qerp_module_internal.contract_apply(_id, _c.pending_change);
    UPDATE public.purchase_contracts SET version = version + 1, pending_change = NULL, pending_reason = NULL, pending_by = NULL, approved_by = auth.uid(), approved_at = now() WHERE id = _id;
    _c.version := _c.version + 1;
    PERFORM qerp_module_internal.contract_log(_c, 'amended', _c.pending_reason, _before);
  ELSE
    UPDATE public.purchase_contracts SET status = 'active', approved_by = auth.uid(), approved_at = now(), updated_at = now() WHERE id = _id;
    PERFORM qerp_module_internal.contract_log(_c, 'approved', _comment);
  END IF;
  -- Deux approbations simultanées sur le même article : la seconde attend la première, puis voit son contrat.
  PERFORM pg_advisory_xact_lock(hashtextextended('purchase_contract:' || _c.supplier_id, 0));
  PERFORM qerp_module_internal.contract_assert_applicable(_id);
END $$;

CREATE FUNCTION public.purchase_contract_close(_id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _c public.purchase_contracts;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _c := qerp_module_internal.contract_target(_id, 'procurement.contract');
  IF _c.status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Seul un contrat en vigueur se clôture' USING ERRCODE = 'QG095'; END IF;
  IF nullif(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Indiquez le motif de la clôture' USING ERRCODE = 'QG095'; END IF;
  UPDATE public.purchase_contracts SET status = 'closed', pending_change = NULL, pending_reason = NULL, pending_by = NULL, updated_at = now() WHERE id = _id;
  PERFORM qerp_module_internal.contract_log(_c, 'closed', _reason);
END $$;

CREATE FUNCTION public.purchase_contract_delete(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _c public.purchase_contracts;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _c := qerp_module_internal.contract_target(_id, 'procurement.contract');
  IF _c.status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'Seul un contrat en brouillon se supprime' USING ERRCODE = 'QG095'; END IF;
  DELETE FROM public.purchase_contracts WHERE id = _id;
END $$;

-- ─── Lien avec les commandes ───
ALTER TABLE public.po_lines ADD COLUMN contract_line_id uuid REFERENCES public.purchase_contract_lines(id);
CREATE INDEX po_lines_contract_line ON public.po_lines(contract_line_id) WHERE contract_line_id IS NOT NULL;

CREATE FUNCTION qerp_module_internal.contract_line_cited(_line uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT EXISTS (SELECT FROM public.po_lines p WHERE p.contract_line_id = _line)
$$;

DO $$
DECLARE _f text;
BEGIN
  FOR _f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'qerp_module_internal' AND p.proname ~ '^contract_' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', _f);
  END LOOP;
  FOR _f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname ~ '^purchase_contract_' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, service_role', _f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', _f);
  END LOOP;
END $$;

SELECT public.install_tenant_isolation_triggers();
