-- V614 : le mode de paiement par défaut des fournisseurs prend effet.
--
-- Le choix fait dans Paramètres → Général n'était lu par personne : l'écran de règlement suit ap_payment_methods.is_default, et la
-- base payait en virement. Le choix met maintenant à jour cette marque, seule source pour l'écran comme pour la base.

-- Même correspondance que settlementMethodFor (src/lib/ap-payment-planning.ts).
CREATE FUNCTION public.ap_settlement_method(_code text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE
    WHEN c IN ('CHECK', 'CHEQUE', 'CHQ') THEN 'check'
    WHEN c IN ('CASH', 'ESPECES', 'ESP') THEN 'cash'
    WHEN c IN ('MOMO', 'MOBILE', 'MOBILE_MONEY', 'OM', 'ORANGE_MONEY', 'MOOV_MONEY', 'WAVE') THEN 'mobile_money'
    ELSE 'bank_transfer' END
  FROM (SELECT regexp_replace(upper(btrim(_code)), '[[:space:]-]+', '_', 'g') AS c) x
$$;

-- Société de l'appelant, sans paramètre société (règle V101).
CREATE FUNCTION public.ap_default_settlement_method() RETURNS text LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT public.ap_settlement_method(COALESCE(
    (SELECT m.code FROM public.ap_payment_methods m WHERE m.tenant_id = public.get_user_tenant_id(auth.uid()) AND m.is_default AND m.is_active
      ORDER BY m.code LIMIT 1),
    -- Un mode désactivé depuis n'est plus un défaut : retour au virement, soumis au double contrôle.
    (SELECT g.default_payment_method FROM public.ap_general_settings g WHERE g.tenant_id = public.get_user_tenant_id(auth.uid())
        AND NOT EXISTS (SELECT 1 FROM public.ap_payment_methods m WHERE m.tenant_id = g.tenant_id AND m.code = g.default_payment_method AND NOT m.is_active)), 'WIRE'))
$$;
REVOKE ALL ON FUNCTION public.ap_default_settlement_method(), public.ap_settlement_method(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ap_default_settlement_method(), public.ap_settlement_method(text) TO authenticated;

CREATE FUNCTION public.sync_ap_default_payment_method() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ap_payment_methods m WHERE m.tenant_id = NEW.tenant_id AND m.code = NEW.default_payment_method AND m.is_active) THEN
    UPDATE public.ap_payment_methods m SET is_default = (m.code = NEW.default_payment_method)
     WHERE m.tenant_id = NEW.tenant_id AND m.is_default IS DISTINCT FROM (m.code = NEW.default_payment_method);
  ELSIF EXISTS (SELECT 1 FROM public.ap_payment_methods m WHERE m.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Mode de paiement par défaut inconnu ou inactif : %', NEW.default_payment_method USING ERRCODE = '22023';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.sync_ap_default_payment_method() FROM PUBLIC, anon, authenticated;

-- Choix déjà enregistrés par les sociétés : ils prennent effet.
UPDATE public.ap_payment_methods m SET is_default = (m.code = g.default_payment_method)
  FROM public.ap_general_settings g
 WHERE g.tenant_id = m.tenant_id AND m.is_default IS DISTINCT FROM (m.code = g.default_payment_method)
   AND EXISTS (SELECT 1 FROM public.ap_payment_methods x WHERE x.tenant_id = g.tenant_id AND x.code = g.default_payment_method AND x.is_active);

CREATE TRIGGER trg_sync_ap_default_payment_method AFTER UPDATE OF default_payment_method ON public.ap_general_settings
  FOR EACH ROW WHEN (NEW.default_payment_method IS DISTINCT FROM OLD.default_payment_method)
  EXECUTE FUNCTION public.sync_ap_default_payment_method();

SELECT qerp_module_internal.patch_function(
  'public.record_settlement(text,uuid,date,text,text,jsonb,uuid,numeric)'::regprocedure,
  $a$COALESCE(NULLIF(_payment_method, ''), 'bank_transfer')$a$,
  $b$COALESCE(NULLIF(_payment_method, ''), CASE WHEN _kind = 'ap' THEN public.ap_default_settlement_method() ELSE 'bank_transfer' END)$b$);
SELECT qerp_module_internal.patch_function(
  'qerp_module_internal.record_supplier_advance(uuid,date,text,text,numeric,uuid,uuid,text,numeric,numeric)'::regprocedure,
  $a$COALESCE(NULLIF(btrim(_payment_method), ''), 'bank_transfer')$a$,
  $b$COALESCE(NULLIF(btrim(_payment_method), ''), public.ap_default_settlement_method())$b$);
