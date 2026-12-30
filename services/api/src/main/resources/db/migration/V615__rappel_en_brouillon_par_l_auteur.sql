-- V615 : l'auteur reprend une pièce soumise par erreur.
--
-- Une demande, une commande ou une facture soumise était figée jusqu'à la décision d'un approbateur. Avec V610, une petite équipe
-- pouvait même se bloquer : les deux seuls approbateurs ont saisi et corrigé la pièce. Le rappel la remet en brouillon ; il
-- n'approuve rien, et les accords déjà donnés tombent puisque la soumission suivante repart d'une file vierge.
-- Les étapes sont verrouillées avant la pièce, comme dans les fonctions de décision : un rappel et un accord simultanés se suivent.

CREATE FUNCTION qerp_module_internal.procurement_recall(_doc_type text, _doc_id uuid, _reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _d record;
BEGIN
  SELECT * INTO _d FROM public.procurement_doc(_doc_type, _doc_id);
  IF auth.uid() IS DISTINCT FROM _d.creator THEN
    RAISE EXCEPTION 'Seul l''auteur rappelle la pièce %', _d.number USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.procurement_approvals WHERE doc_type = _doc_type AND doc_id = _doc_id ORDER BY id FOR UPDATE;
  SELECT * INTO _d FROM public.procurement_doc(_doc_type, _doc_id);
  IF _d.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'La pièce % est « % » : seule une pièce en attente d''approbation se rappelle', _d.number, _d.status USING ERRCODE = 'QG007';
  END IF;
  UPDATE public.procurement_approvals SET status = 'skipped', decided_at = now(),
         comment = 'Rappelée par l''auteur' || COALESCE(' : ' || NULLIF(btrim(_reason), ''), '')
   WHERE doc_type = _doc_type AND doc_id = _doc_id AND status = 'pending';
  PERFORM public.procurement_set_status(_doc_type, _doc_id, 'draft');
  PERFORM public.notify_procurement(_d.tenant_id, 'info', _doc_type || ' rappelée',
    'Pièce ' || COALESCE(_d.number, '') || ' remise en brouillon par son auteur.', _doc_id::text);
END $$;

CREATE FUNCTION qerp_module_internal.ap_invoice_recall(_id uuid, _reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _inv public.ap_invoices%ROWTYPE := public.ap_invoice_for_caller(_id);
BEGIN
  IF auth.uid() IS DISTINCT FROM _inv.created_by THEN
    RAISE EXCEPTION 'Seul l''auteur rappelle la facture %', _inv.invoice_number USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.ap_invoice_approvals WHERE invoice_id = _id ORDER BY id FOR UPDATE;
  _inv := public.ap_invoice_for_caller(_id);
  IF _inv.approval_status <> 'submitted' THEN
    RAISE EXCEPTION 'La facture % est « % » : seule une facture soumise se rappelle', _inv.invoice_number, _inv.approval_status USING ERRCODE = 'QG008';
  END IF;
  UPDATE public.ap_invoice_approvals SET status = 'skipped', decided_at = now(),
         comment = 'Rappelée par l''auteur' || COALESCE(' : ' || NULLIF(btrim(_reason), ''), '')
   WHERE invoice_id = _id AND status = 'pending';
  UPDATE public.ap_invoices SET approval_status = 'draft' WHERE id = _id;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.procurement_recall(text, uuid, text), qerp_module_internal.ap_invoice_recall(uuid, text) FROM PUBLIC;

CREATE FUNCTION public.procurement_recall(_doc_type text, _doc_id uuid, _reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement'); PERFORM qerp_module_internal.procurement_recall($1,$2,$3); RETURN; END;$$;
CREATE FUNCTION public.ap_invoice_recall(_id uuid, _reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AP'); PERFORM qerp_module_internal.ap_invoice_recall($1,$2); RETURN; END;$$;
REVOKE ALL ON FUNCTION public.procurement_recall(text, uuid, text), public.ap_invoice_recall(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.procurement_recall(text, uuid, text), public.ap_invoice_recall(uuid, text) TO authenticated;
