-- V392 — Achats / fournisseurs : date de règlement des factures fournisseurs (audit 51, GAP-019).
--
-- La performance de paiement des fournisseurs comptait le délai jusqu'à AUJOURD'HUI pour une facture payée depuis
-- longtemps, et jugeait « à temps » sur le délai du fournisseur au lieu de l'échéance enregistrée (V390). Il lui
-- manquait la date à laquelle la facture a été soldée.
--
-- Modèle SAP : la date de compensation (AUGDT) est portée par la pièce soldée ; l'historique de paiement du
-- fournisseur (FK10N, « days in arrears ») la compare à l'échéance. Oracle Payables fait de même (Supplier Payment
-- Performance : date de paiement contre date d'échéance).
--
-- ap_invoices.paid_on = date du dernier règlement effectif (paiement, imputation d'avance ou d'avoir ; ni annulé, ni
-- ligne d'annulation) quand la facture est soldée ; NULL sinon. Tenue par la base à chaque écriture de la facture :
-- une valeur saisie est ignorée.

ALTER TABLE public.ap_invoices ADD COLUMN paid_on date;
COMMENT ON COLUMN public.ap_invoices.paid_on IS
  'V392 : date du règlement qui a soldé la facture (date de compensation) ; NULL tant qu''elle est due. Tenue par la base.';

CREATE FUNCTION public.ap_invoice_paid_on(_invoice_id uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT max(p.payment_date)
    FROM public.payments p
   WHERE p.ap_invoice_id = _invoice_id
     AND p.reversal_of IS NULL AND p.amount > 0
     AND NOT EXISTS (SELECT 1 FROM public.payments r WHERE r.reversal_of = p.id)
$$;
REVOKE EXECUTE ON FUNCTION public.ap_invoice_paid_on(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.set_ap_invoice_paid_on() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.paid_on := CASE WHEN NEW.status = 'paid' THEN public.ap_invoice_paid_on(NEW.id) END;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_ap_invoice_paid_on() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ap_invoice_paid_on BEFORE INSERT OR UPDATE ON public.ap_invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_ap_invoice_paid_on();

-- Historique : une seule mise à jour de la colonne, déclencheurs utilisateur coupés le temps de cette instruction
-- (comme V38) pour qu'une période close ou un contrôle de cycle de vie ne bloque pas une donnée purement dérivée.
ALTER TABLE public.ap_invoices DISABLE TRIGGER USER;
UPDATE public.ap_invoices SET paid_on = public.ap_invoice_paid_on(id) WHERE status = 'paid';
ALTER TABLE public.ap_invoices ENABLE TRIGGER USER;
