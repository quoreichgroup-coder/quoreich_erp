-- V617 : un approbateur absent délègue ses approbations, pour une durée et des pièces précises.
--
-- Portée : niveaux d'approbation des demandes d'achat, des commandes et des factures fournisseurs. Le paiement et la validation des
-- comptes bancaires ne se délèguent pas. has_permission et my_access restent inchangés : une délégation ne donne aucun autre droit.
-- Le droit du délégant est relu au moment de décider. La décision garde le vrai décideur (decided_by) et nomme le délégant (on_behalf_of).

CREATE TABLE public.approval_delegation_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  max_days integer NOT NULL DEFAULT 90 CHECK (max_days BETWEEN 1 AND 366),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.approval_delegation_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.approval_delegation_settings FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
CREATE POLICY "Création administrateur" ON public.approval_delegation_settings FOR INSERT TO authenticated
  WITH CHECK (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.is_tenant_admin()));
CREATE POLICY "Modification administrateur" ON public.approval_delegation_settings FOR UPDATE TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.is_tenant_admin()))
  WITH CHECK (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
REVOKE ALL ON public.approval_delegation_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.approval_delegation_settings TO authenticated;

CREATE TABLE public.approval_delegations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  delegator_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  delegate_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  doc_types text[] NOT NULL CHECK (cardinality(doc_types) > 0 AND doc_types <@ ARRAY['PR', 'PO', 'AP']),
  valid_from date NOT NULL,
  valid_to date NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid,
  revoked_at timestamptz,
  CHECK (valid_to >= valid_from),
  CHECK (delegator_id <> delegate_id)
);
CREATE INDEX approval_delegations_delegate ON public.approval_delegations(tenant_id, delegate_id) WHERE revoked_at IS NULL;
CREATE INDEX approval_delegations_delegator ON public.approval_delegations(delegator_id);
CREATE INDEX approval_delegations_delegate_user ON public.approval_delegations(delegate_id);
ALTER TABLE public.approval_delegations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture des intéressés" ON public.approval_delegations FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
    AND ((SELECT auth.uid()) IN (delegator_id, delegate_id) OR (SELECT public.is_tenant_admin())));
-- Écriture par les fonctions seulement.
REVOKE ALL ON public.approval_delegations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.approval_delegations TO authenticated;

-- Transverse aux achats et aux factures : rattachées à l'administration, jamais coupées avec un module.
SELECT qerp_module_internal.patch_function('public.company_resource_module(text)'::regprocedure,
  'WHEN _name IN (''attachment_categories'',', 'WHEN _name IN (''approval_delegations'',''approval_delegation_settings'',''attachment_categories'',');

ALTER TABLE public.procurement_approvals ADD COLUMN on_behalf_of uuid;
ALTER TABLE public.ap_invoice_approvals ADD COLUMN on_behalf_of uuid;

-- ───────────────────────────────────────────────────────────────────────────────
-- Séparation des tâches : la même règle sert au décideur et à celui qu'il représente.
-- ───────────────────────────────────────────────────────────────────────────────
DO $migration$
DECLARE _def text := pg_get_functiondef('qerp_module_internal.decider_wrote_document(text,uuid)'::regprocedure);
BEGIN
  _def := replace(_def, 'qerp_module_internal.decider_wrote_document(_kind text, _id uuid)', 'qerp_module_internal.user_wrote_document(_kind text, _id uuid, _user uuid)');
  _def := replace(_def, 'auth.uid()', '_user');
  IF _def NOT LIKE '%user_wrote_document%' OR _def NOT LIKE '%_user = ANY%' THEN RAISE EXCEPTION 'decider_wrote_document : définition inattendue'; END IF;
  EXECUTE _def;
END $migration$;
REVOKE ALL ON FUNCTION qerp_module_internal.user_wrote_document(text, uuid, uuid) FROM PUBLIC;
CREATE OR REPLACE FUNCTION qerp_module_internal.decider_wrote_document(_kind text, _id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT qerp_module_internal.user_wrote_document(_kind, _id, auth.uid())
$$;

-- Délégations dont l'appelant peut se servir aujourd'hui.
CREATE FUNCTION qerp_module_internal.active_delegations() RETURNS SETOF public.approval_delegations
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT d.* FROM public.approval_delegations d
   WHERE d.tenant_id = public.get_user_tenant_id(auth.uid()) AND d.delegate_id = auth.uid() AND d.revoked_at IS NULL
     AND CURRENT_DATE BETWEEN d.valid_from AND d.valid_to
     AND public.get_user_tenant_id(d.delegator_id) = d.tenant_id
     AND COALESCE((SELECT s.enabled FROM public.approval_delegation_settings s WHERE s.tenant_id = d.tenant_id), true)
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.active_delegations() FROM PUBLIC;

-- Au nom de qui l'appelant peut décider : lui-même s'il a le droit, sinon un délégant qui l'a encore, qui n'a pas saisi la pièce
-- et qui n'a pas déjà approuvé un de ses niveaux. NULL : personne.
CREATE FUNCTION qerp_module_internal.approval_authority(_permission text, _kind text, _doc uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN public.has_permission(auth.uid(), _permission) THEN auth.uid() ELSE (
    SELECT d.delegator_id FROM qerp_module_internal.active_delegations() d
     WHERE _kind = ANY (d.doc_types) AND public.has_permission(d.delegator_id, _permission)
       AND NOT qerp_module_internal.user_wrote_document(_kind, _doc, d.delegator_id)
       AND NOT EXISTS (SELECT 1 FROM public.procurement_approvals x WHERE _kind <> 'AP' AND x.doc_type = _kind AND x.doc_id = _doc
                          AND x.status = 'approved' AND d.delegator_id IN (x.decided_by, x.on_behalf_of))
       AND NOT EXISTS (SELECT 1 FROM public.ap_invoice_approvals x WHERE _kind = 'AP' AND x.invoice_id = _doc
                          AND x.status = 'approved' AND d.delegator_id IN (x.decided_by, x.on_behalf_of))
     ORDER BY d.created_at, d.id LIMIT 1) END
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.approval_authority(text, text, uuid) FROM PUBLIC;

SELECT qerp_module_internal.patch_function(f::regprocedure, o, n) FROM (VALUES
  (1, 'qerp_module_internal.approve_procurement_step(uuid,text)', 'IF NOT public.has_permission(auth.uid(), _perm) THEN',
   'IF qerp_module_internal.approval_authority(_perm, _a.doc_type, _a.doc_id) IS NULL THEN'),
  (2, 'qerp_module_internal.approve_procurement_step(uuid,text)', 'decided_by = auth.uid(), decided_at = now(),',
   'decided_by = auth.uid(), decided_at = now(), on_behalf_of = NULLIF(qerp_module_internal.approval_authority(_perm, _a.doc_type, _a.doc_id), auth.uid()),'),
  (3, 'qerp_module_internal.approve_procurement_step(uuid,text)', 'AND x.decided_by = auth.uid()', 'AND auth.uid() IN (x.decided_by, x.on_behalf_of)'),
  (4, 'qerp_module_internal.reject_procurement_step(uuid,text)', 'IF NOT public.has_permission(auth.uid(), ''procurement.approve_l'' || least(_a.level_order, 3)::text) THEN',
   'IF qerp_module_internal.approval_authority(''procurement.approve_l'' || least(_a.level_order, 3)::text, _a.doc_type, _a.doc_id) IS NULL THEN'),
  (5, 'qerp_module_internal.reject_procurement_step(uuid,text)', 'decided_by = auth.uid(), decided_at = now(),',
   'decided_by = auth.uid(), decided_at = now(), on_behalf_of = NULLIF(qerp_module_internal.approval_authority(''procurement.approve_l'' || least(_a.level_order, 3)::text, _a.doc_type, _a.doc_id), auth.uid()),'),
  (6, 'qerp_module_internal.ap_invoice_decide(uuid,boolean,text)', 'IF NOT public.has_permission(auth.uid(), _perm) THEN',
   'IF qerp_module_internal.approval_authority(_perm, ''AP'', _a.invoice_id) IS NULL THEN'),
  (7, 'qerp_module_internal.ap_invoice_decide(uuid,boolean,text)', 'decided_by = auth.uid(), decided_at = now(),',
   'decided_by = auth.uid(), decided_at = now(), on_behalf_of = NULLIF(qerp_module_internal.approval_authority(_perm, ''AP'', _a.invoice_id), auth.uid()),'),
  (8, 'qerp_module_internal.ap_invoice_decide(uuid,boolean,text)', 'AND x.decided_by = auth.uid()', 'AND auth.uid() IN (x.decided_by, x.on_behalf_of)')
) v(i, f, o, n);

-- ───────────────────────────────────────────────────────────────────────────────
-- Créer, retirer, lire
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.create_approval_delegation(_delegate_id uuid, _doc_types text[], _valid_from date, _valid_to date, _reason text, _delegator_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _from_user uuid := COALESCE(_delegator_id, auth.uid());
  _set public.approval_delegation_settings%ROWTYPE;
  _types text[] := ARRAY(SELECT DISTINCT unnest(_doc_types) ORDER BY 1);
  _type text;
  _id uuid;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('Admin');
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Aucune société active' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _set FROM public.approval_delegation_settings WHERE tenant_id = _tenant;
  IF NOT COALESCE(_set.enabled, true) THEN
    RAISE EXCEPTION 'La société n''autorise pas la délégation des approbations' USING ERRCODE = 'QG092';
  END IF;
  IF _from_user <> auth.uid() THEN
    IF NOT public.is_tenant_admin() THEN
      RAISE EXCEPTION 'Seul un administrateur peut déléguer les approbations d''une autre personne' USING ERRCODE = '42501';
    END IF;
    IF _delegate_id = auth.uid() THEN
      RAISE EXCEPTION 'Vous ne pouvez pas vous attribuer les approbations d''une autre personne' USING ERRCODE = 'QG092';
    END IF;
  END IF;
  IF _delegate_id IS NULL OR _delegate_id = _from_user THEN
    RAISE EXCEPTION 'Choisissez un remplaçant différent de l''approbateur' USING ERRCODE = 'QG092';
  END IF;
  IF (SELECT count(*) FROM public.profiles WHERE tenant_id = _tenant AND id IN (_from_user, _delegate_id)) <> 2 THEN
    RAISE EXCEPTION 'L''approbateur et son remplaçant doivent être membres de la société' USING ERRCODE = 'QG092';
  END IF;
  IF cardinality(_types) = 0 OR NOT _types <@ ARRAY['PR', 'PO', 'AP'] THEN
    RAISE EXCEPTION 'Choisissez au moins un type de pièce : demandes d''achat, commandes, factures fournisseurs' USING ERRCODE = 'QG092';
  END IF;
  IF _valid_from IS NULL OR _valid_to IS NULL OR _valid_from < CURRENT_DATE OR _valid_to < _valid_from THEN
    RAISE EXCEPTION 'Période invalide : elle commence aujourd''hui ou plus tard, et finit après son début' USING ERRCODE = 'QG092';
  END IF;
  IF _valid_to - _valid_from + 1 > COALESCE(_set.max_days, 90) THEN
    RAISE EXCEPTION 'Une délégation dure au plus % jours', COALESCE(_set.max_days, 90) USING ERRCODE = 'QG092';
  END IF;
  IF NULLIF(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = 'QG092'; END IF;
  -- Pas de délégation d'un droit que l'on n'a pas, ni d'un droit que l'on tient soi-même d'une délégation.
  FOREACH _type IN ARRAY _types LOOP
    IF NOT EXISTS (SELECT 1 FROM public.erp_permission_catalog c
                    WHERE c.code LIKE CASE WHEN _type = 'AP' THEN 'ap.approve\_l%' ELSE 'procurement.approve\_l%' END
                      AND public.has_permission(_from_user, c.code)) THEN
      RAISE EXCEPTION 'Cette personne n''approuve pas les %', CASE _type WHEN 'PR' THEN 'demandes d''achat' WHEN 'PO' THEN 'commandes' ELSE 'factures fournisseurs' END
        USING ERRCODE = 'QG092';
    END IF;
  END LOOP;
  INSERT INTO public.approval_delegations(tenant_id, delegator_id, delegate_id, doc_types, valid_from, valid_to, reason, created_by)
  VALUES (_tenant, _from_user, _delegate_id, _types, _valid_from, _valid_to, btrim(_reason), auth.uid()) RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE FUNCTION public.revoke_approval_delegation(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('Admin');
  UPDATE public.approval_delegations SET revoked_by = auth.uid(), revoked_at = now()
   WHERE id = _id AND tenant_id = public.get_user_tenant_id(auth.uid()) AND revoked_at IS NULL
     AND (auth.uid() IN (delegator_id, delegate_id) OR public.is_tenant_admin());
  IF NOT FOUND THEN RAISE EXCEPTION 'Délégation introuvable ou déjà retirée' USING ERRCODE = 'QG092'; END IF;
END $$;

-- Pour les écrans : ce que chaque délégant permet à l'appelant d'approuver aujourd'hui.
CREATE FUNCTION public.my_delegated_approvals() RETURNS TABLE(delegator_id uuid, doc_types text[], permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('Admin');
  RETURN QUERY SELECT d.delegator_id, d.doc_types, ARRAY(SELECT c.code FROM public.erp_permission_catalog c
      WHERE (c.code LIKE 'procurement.approve\_l%' OR c.code LIKE 'ap.approve\_l%') AND public.has_permission(d.delegator_id, c.code) ORDER BY 1)
    FROM qerp_module_internal.active_delegations() d ORDER BY d.created_at, d.id;
END $$;

REVOKE ALL ON FUNCTION public.create_approval_delegation(uuid, text[], date, date, text, uuid), public.revoke_approval_delegation(uuid),
  public.my_delegated_approvals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_approval_delegation(uuid, text[], date, date, text, uuid), public.revoke_approval_delegation(uuid),
  public.my_delegated_approvals() TO authenticated;
