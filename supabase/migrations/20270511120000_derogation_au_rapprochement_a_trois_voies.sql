-- V612 : « Accepter » un écart de rapprochement devient une vraie dérogation.
--
-- La décision restait sans effet : la facture était toujours refusée à la soumission. Une dérogation porte maintenant sur une
-- facture précise, avec un motif, par une personne habilitée (procurement.3wm) qui ne l'a ni saisie ni modifiée. Elle lève le
-- seul contrôle de quantité et de prix ; la commande et la réception exigées le restent. Toute modification l'annule.

ALTER TABLE public.ap_invoices
  ADD COLUMN match_waived_by uuid, ADD COLUMN match_waived_at timestamptz,
  ADD COLUMN match_waiver_reason text, ADD COLUMN match_waived_subtotal numeric,
  ADD CONSTRAINT ap_invoices_match_waiver_ok CHECK (match_waived_by IS NULL
    OR (match_waived_at IS NOT NULL AND btrim(match_waiver_reason) <> '' AND match_waived_subtotal IS NOT NULL));
COMMENT ON COLUMN public.ap_invoices.match_waived_by IS 'Auteur de la dérogation au rapprochement à trois voies (NULL : aucune).';
COMMENT ON COLUMN public.ap_invoices.match_waived_subtotal IS 'Montant HT sur lequel la dérogation a été donnée : un autre montant la rend sans effet.';

ALTER TABLE public.procurement_match_decisions ADD COLUMN invoice_id uuid REFERENCES public.ap_invoices(id) ON DELETE SET NULL;
CREATE INDEX procurement_match_decisions_invoice ON public.procurement_match_decisions(invoice_id);

-- L'utilisateur ne touche jamais aux colonnes de dérogation ; modifier la pièce les vide.
SELECT qerp_module_internal.patch_function('public.guard_document_author()'::regprocedure,
  $a$    RETURN jsonb_populate_record(NEW, jsonb_build_object(_author, _uid, 'edited_by', '[]'::jsonb));$a$,
  $b$    RETURN jsonb_populate_record(NEW, jsonb_build_object(_author, _uid, 'edited_by', '[]'::jsonb,
      'match_waived_by', NULL, 'match_waived_at', NULL, 'match_waiver_reason', NULL, 'match_waived_subtotal', NULL));$b$);
SELECT qerp_module_internal.patch_function('public.guard_document_author()'::regprocedure,
  $a$  _editors := OLD.edited_by;$a$,
  $b$  IF TG_TABLE_NAME = 'ap_invoices' THEN
    NEW.match_waived_by := OLD.match_waived_by; NEW.match_waived_at := OLD.match_waived_at;
    NEW.match_waiver_reason := OLD.match_waiver_reason; NEW.match_waived_subtotal := OLD.match_waived_subtotal;
    IF to_jsonb(NEW) - _ignored IS DISTINCT FROM to_jsonb(OLD) - _ignored THEN
      NEW.match_waived_by := NULL; NEW.match_waived_at := NULL; NEW.match_waiver_reason := NULL; NEW.match_waived_subtotal := NULL;
    END IF;
  END IF;
  _editors := OLD.edited_by;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.record_document_editor()'::regprocedure,
  $a$      TG_ARGV[0], TG_ARGV[1]) USING _uid, _doc;$a$,
  $b$      TG_ARGV[0], TG_ARGV[1]) USING _uid, _doc;
    IF TG_ARGV[0] = 'ap_invoices' THEN
      UPDATE public.ap_invoices SET match_waived_by = NULL, match_waived_at = NULL, match_waiver_reason = NULL, match_waived_subtotal = NULL
       WHERE id = _doc AND match_waived_by IS NOT NULL;
    END IF;$b$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_invoice_submit(uuid)'::regprocedure,
  $a$_three_way := COALESCE(_three_way, true);$a$,
  $b$_three_way := COALESCE(_three_way, true)
    AND NOT (_inv.match_waived_by IS NOT NULL AND _inv.match_waived_subtotal IS NOT DISTINCT FROM _inv.subtotal);$b$);

CREATE FUNCTION qerp_module_internal.ap_invoice_waive_match(_id uuid, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _inv public.ap_invoices%ROWTYPE; _decision uuid;
BEGIN
  IF public.has_permission(auth.uid(), 'procurement.3wm') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'procurement.3wm')
      USING ERRCODE = '42501';
  END IF;
  IF _reason IS NULL OR btrim(_reason) = '' THEN
    RAISE EXCEPTION 'Motif de la dérogation obligatoire' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.ap_invoices WHERE id = _id AND tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  _inv := public.ap_invoice_for_caller(_id);
  IF _inv.po_id IS NULL THEN
    RAISE EXCEPTION 'La facture % ne cite aucune commande : il n''y a pas d''écart à accepter', _inv.invoice_number USING ERRCODE = 'QG008';
  END IF;
  IF _inv.approval_status NOT IN ('draft', 'rejected', 'pending') THEN
    RAISE EXCEPTION 'La facture % est déjà soumise ou approuvée : la dérogation se donne avant la soumission', _inv.invoice_number
      USING ERRCODE = 'QG008';
  END IF;
  -- Règle fixe, indépendante du réglage d'approbation : personne n'accepte l'écart de sa propre saisie.
  IF _inv.created_by IS NOT DISTINCT FROM auth.uid() OR auth.uid() = ANY (_inv.edited_by) THEN
    RAISE EXCEPTION 'Séparation des tâches : l''écart de la facture % est accepté par une personne qui ne l''a ni saisie ni modifiée',
      _inv.invoice_number USING ERRCODE = 'QG008';
  END IF;
  UPDATE public.ap_invoices SET match_waived_by = auth.uid(), match_waived_at = now(), match_waiver_reason = btrim(_reason),
         match_waived_subtotal = subtotal WHERE id = _id;
  INSERT INTO public.procurement_match_decisions (tenant_id, po_id, invoice_id, decision, reason, decided_by)
  VALUES (_inv.tenant_id, _inv.po_id, _id, 'accepted', btrim(_reason), auth.uid()) RETURNING id INTO _decision;
  RETURN _decision;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_invoice_waive_match(uuid, text) FROM PUBLIC;

CREATE FUNCTION public.ap_invoice_waive_match(_id uuid, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AP'); RETURN qerp_module_internal.ap_invoice_waive_match($1,$2); END;$$;
REVOKE ALL ON FUNCTION public.ap_invoice_waive_match(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ap_invoice_waive_match(uuid, text) TO authenticated;

-- Décision prise depuis la commande : « Accepter » dispense son unique facture en préparation, « Réviser » retire les dérogations.
-- Avec plusieurs factures, la personne choisit : un seul geste ne doit pas laisser passer deux factures de la même livraison.
CREATE OR REPLACE FUNCTION qerp_module_internal.record_match_decision(_po_id uuid, _decision text, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _id uuid;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _po_number text;
  _open integer;
  _invoice uuid;
BEGIN
  IF public.has_permission(auth.uid(), 'procurement.3wm') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'procurement.3wm')
      USING ERRCODE = '42501';
  END IF;
  IF _decision IS NULL OR _decision NOT IN ('accepted', 'revision_requested') THEN
    RAISE EXCEPTION 'Décision inconnue : %', _decision USING ERRCODE = '22023';
  END IF;
  IF _reason IS NULL OR btrim(_reason) = '' THEN RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = '22023'; END IF;
  SELECT po_number INTO _po_number FROM public.purchase_orders WHERE id = _po_id AND tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Commande introuvable dans la société' USING ERRCODE = '22023'; END IF;

  IF _decision = 'accepted' THEN
    SELECT count(*) INTO _open FROM public.ap_invoices WHERE po_id = _po_id AND tenant_id = _tenant AND approval_status IN ('draft', 'rejected', 'pending');
    IF _open > 1 THEN
      RAISE EXCEPTION 'Commande % : % factures en préparation. Acceptez l''écart sur chaque facture concernée', _po_number, _open
        USING ERRCODE = 'QG008';
    END IF;
    IF _open = 0 THEN
      RAISE EXCEPTION 'Commande % : aucune facture en préparation. Un écart s''accepte sur une facture avant sa soumission', _po_number
        USING ERRCODE = 'QG008';
    END IF;
    SELECT id INTO _invoice FROM public.ap_invoices WHERE po_id = _po_id AND tenant_id = _tenant AND approval_status IN ('draft', 'rejected', 'pending');
    _id := qerp_module_internal.ap_invoice_waive_match(_invoice, _reason);
  ELSE
    UPDATE public.ap_invoices SET match_waived_by = NULL, match_waived_at = NULL, match_waiver_reason = NULL, match_waived_subtotal = NULL
     WHERE po_id = _po_id AND tenant_id = _tenant AND match_waived_by IS NOT NULL AND approval_status IN ('draft', 'rejected', 'pending');
    INSERT INTO public.procurement_match_decisions (tenant_id, po_id, decision, reason, decided_by)
    VALUES (_tenant, _po_id, _decision, btrim(_reason), auth.uid()) RETURNING id INTO _id;
  END IF;

  PERFORM public.notify_procurement(_tenant, CASE WHEN _decision = 'accepted' THEN 'success' ELSE 'warning' END,
    CASE WHEN _decision = 'accepted' THEN 'Écart accepté, commande ' ELSE 'Révision demandée, commande ' END || _po_number,
    btrim(_reason), _po_id::text);
  RETURN _id;
END $$;
SELECT public.install_tenant_isolation_triggers();
