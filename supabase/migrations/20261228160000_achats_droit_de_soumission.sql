-- V416 : soumettre une pièce d'achat exige le droit de la saisir.
-- procurement_submit et ap_invoice_submit (SECURITY DEFINER, donc hors RLS) vérifiaient la société mais aucun droit :
-- un « Lecteur » pouvait soumettre une demande, une commande ou une facture en brouillon.
-- Le contrôle va dans le corps interne ; l'enveloppe publique garde la garde de module.
DO $patch$
DECLARE
  _def text;
  _new text;
  _anchor text;
BEGIN
  _def := pg_get_functiondef('qerp_module_internal.procurement_submit(text,uuid)'::regprocedure);
  _anchor := 'SELECT * INTO _d FROM public.procurement_doc(_doc_type, _doc_id);';
  _new := replace(_def, _anchor, _anchor || $body$
  IF public.has_permission(auth.uid(), CASE _doc_type WHEN 'PR' THEN 'procurement.requisition' ELSE 'procurement.order' END) IS NOT TRUE THEN
    RAISE EXCEPTION '%', CASE _doc_type WHEN 'PR' THEN 'Droit de saisie des demandes d''achat requis pour soumettre cette pièce'
      ELSE 'Droit de saisie des commandes fournisseurs requis pour soumettre cette pièce' END USING ERRCODE = '42501';
  END IF;$body$);
  IF _new = _def THEN RAISE EXCEPTION 'V416 : procurement_submit a changé, point d''insertion introuvable'; END IF;
  EXECUTE _new;

  _def := pg_get_functiondef('qerp_module_internal.ap_invoice_submit(uuid)'::regprocedure);
  _anchor := 'IF _inv.approval_status NOT IN (''draft'', ''rejected'', ''pending'') THEN';
  _new := replace(_def, _anchor, $body$IF public.has_permission(auth.uid(), 'ap.invoice') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit de saisie des factures fournisseurs requis pour soumettre cette facture' USING ERRCODE = '42501';
  END IF;
  $body$ || _anchor);
  IF _new = _def THEN RAISE EXCEPTION 'V416 : ap_invoice_submit a changé, point d''insertion introuvable'; END IF;
  EXECUTE _new;
END
$patch$;
