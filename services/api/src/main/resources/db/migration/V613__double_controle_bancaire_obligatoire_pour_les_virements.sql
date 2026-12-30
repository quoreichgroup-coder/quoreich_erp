-- V613 : le double contrôle des coordonnées bancaires reste actif pour les virements.
--
-- Décision du propriétaire (29/12/2026), exception à la règle « tout paramétrable » : une société ne peut ni couper le contrôle
-- ni en retirer le virement. Chèque, espèces et mobile money restent au choix. Seul le propriétaire de la base (jeux d'essai)
-- garde la main : la garde vise les rôles des utilisateurs, comme les autres gardes.

UPDATE public.procurement_settings SET bank_dual_control = true WHERE NOT bank_dual_control;
UPDATE public.procurement_settings SET bank_control_methods = array_prepend('bank_transfer', bank_control_methods)
 WHERE NOT 'bank_transfer' = ANY (bank_control_methods);

CREATE FUNCTION public.guard_bank_dual_control() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN RETURN NEW; END IF;
  IF NOT NEW.bank_dual_control OR NOT 'bank_transfer' = ANY (NEW.bank_control_methods) THEN
    RAISE EXCEPTION 'Le double contrôle des coordonnées bancaires est obligatoire pour les virements' USING ERRCODE = 'QG018',
      HINT = 'Les autres modes de paiement (chèque, espèces, mobile money) restent au choix de la société.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_bank_dual_control BEFORE INSERT OR UPDATE ON public.procurement_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_bank_dual_control();

-- Mode réellement contrôlé. Le mode enregistré est un texte libre : « wire » ou « virement » partait de la banque sans contrôle.
-- Tout ce qui n'est ni chèque, ni espèces, ni mobile money est un virement ; des espèces tirées sur un compte bancaire aussi.
CREATE FUNCTION qerp_module_internal.bank_control_method(_method text, _account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN _method = 'check' THEN 'check'
    WHEN _method IN ('cash', 'mobile_money')
     AND NOT EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.id = _account AND b.account_type = 'bank') THEN _method
    ELSE 'bank_transfer' END
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.bank_control_method(text, uuid) FROM PUBLIC;
SELECT qerp_module_internal.patch_function('public.guard_supplier_bank_payment()'::regprocedure,
  $a$(COALESCE(NEW.payment_method, '') = ANY (_p.bank_control_methods))$a$,
  $b$(qerp_module_internal.bank_control_method(NEW.payment_method, NEW.bank_account_id) = ANY (_p.bank_control_methods))$b$);
SELECT qerp_module_internal.patch_function(
  'qerp_module_internal.record_supplier_advance(uuid,date,text,text,numeric,uuid,uuid,text,numeric,numeric)'::regprocedure,
  $a$AND _method = ANY (_p.bank_control_methods)$a$,
  $b$AND qerp_module_internal.bank_control_method(_method, _bank_account_id) = ANY (_p.bank_control_methods)$b$);
