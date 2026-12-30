-- V611 : les contrôles des factures fournisseurs s'appliquent dès la création de la société.
--
-- La ligne ap_general_settings n'était créée qu'à l'ouverture d'un écran Fournisseurs. Sans elle, la soumission lisait
-- « commande facultative, rapprochement inactif » : une facture de 9 000 passait pour 4 000 reçus.

CREATE FUNCTION public.seed_ap_general_settings() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO public.ap_general_settings (tenant_id, default_currency) VALUES (NEW.id, COALESCE(NEW.currency, 'XOF')) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.seed_ap_general_settings() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_seed_ap_general_settings AFTER INSERT ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.seed_ap_general_settings();

INSERT INTO public.ap_general_settings (tenant_id, default_currency)
SELECT t.id, COALESCE(t.currency, 'XOF') FROM public.tenants t ON CONFLICT DO NOTHING;

-- Ligne absente malgré tout : mêmes valeurs que les défauts des tables, jamais « contrôle inactif ».
SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_invoice_submit(uuid)'::regprocedure,
  $a$FROM public.ap_general_settings g WHERE g.tenant_id = _inv.tenant_id;$a$,
  $b$FROM public.ap_general_settings g WHERE g.tenant_id = _inv.tenant_id;
  _po_required := COALESCE(_po_required, 'mandatory'); _three_way := COALESCE(_three_way, true);$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_invoice_submit(uuid)'::regprocedure,
  $a$FROM public.procurement_settings s WHERE s.tenant_id = _inv.tenant_id;$a$,
  $b$FROM public.procurement_settings s WHERE s.tenant_id = _inv.tenant_id;
  _gr_required := COALESCE(_gr_required, true);$b$);
