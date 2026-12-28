-- V545 — Grand livre : clôturer un exercice sans avoir les modules Stocks ou Trésorerie (audit docs/audit-erp/72).
--
-- close_fiscal_year exige que chaque période soit close pour tous les modules du calendrier, mais la clôture des stocks
-- et de la trésorerie passe par la fonction de leur module, refusée (« module_inactive ») quand la société ne l'a pas :
-- une société de services ne pouvait donc jamais clôturer son exercice. Sans le module, il n'y a rien à photographier :
-- la période se clôt par la règle commune (droit periods.close, ordre des clôtures, journal du calendrier).

CREATE OR REPLACE FUNCTION qerp_module_internal.set_period_status(_period text, _module text, _status text, _reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _details jsonb;
BEGIN
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Aucune société rattachée à votre profil' USING ERRCODE = '42501'; END IF;
  IF _status NOT IN ('open', 'closed') THEN
    RAISE EXCEPTION 'Statut invalide : % (open ou closed)', _status USING ERRCODE = '22023';
  END IF;

  IF _status = 'closed' THEN
    -- Les clôtures qui ont leurs propres contrôles passent par leur fonction, quand la société utilise le module.
    IF _module = 'GL' THEN PERFORM public.close_gl_period(_period); RETURN; END IF;
    IF _module = 'TREASURY' AND public.company_module_active('Treasury') THEN PERFORM public.close_treasury_period(_period); RETURN; END IF;
    IF _module = 'INVENTORY' AND public.company_module_active('Inventory') THEN PERFORM public.close_inventory_period(_period); RETURN; END IF;
    IF NOT public.has_permission(auth.uid(), 'periods.close') THEN
      RAISE EXCEPTION 'Droit requis : clôturer une période (periods.close)' USING ERRCODE = '42501';
    END IF;
    PERFORM public.fiscal_period_set(_tenant, _period, _module, true, _reason);
    RETURN;
  END IF;

  IF NOT public.has_permission(auth.uid(), 'periods.reopen') THEN
    RAISE EXCEPTION 'Droit requis : rouvrir une période (periods.reopen)' USING ERRCODE = '42501';
  END IF;
  -- Rouvrir la trésorerie ou les stocks retire la photographie de clôture (gardée au journal) :
  -- la prochaine clôture en reprendra une à jour.
  IF _module = 'TREASURY' THEN
    SELECT to_jsonb(c) - 'snapshot' INTO _details FROM public.treasury_period_closes c WHERE tenant_id = _tenant AND period = _period;
  ELSIF _module = 'INVENTORY' THEN
    SELECT to_jsonb(c) - 'snapshot' INTO _details FROM public.inventory_period_closes c WHERE tenant_id = _tenant AND period = _period;
  END IF;
  PERFORM public.fiscal_period_set(_tenant, _period, _module, false, _reason, _details);
  IF _module = 'TREASURY' THEN
    DELETE FROM public.treasury_period_closes WHERE tenant_id = _tenant AND period = _period;
  ELSIF _module = 'INVENTORY' THEN
    DELETE FROM public.inventory_period_closes WHERE tenant_id = _tenant AND period = _period;
  END IF;
END $function$;
