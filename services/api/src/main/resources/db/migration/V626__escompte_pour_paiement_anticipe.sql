-- V626 : escompte pour paiement anticipé, livré éteint.
--
-- Le taux et le délai se règlent sur la condition de paiement (V625). La société active l'escompte après avoir choisi son compte :
-- aucun compte ni traitement de TVA n'est proposé, c'est une décision du comptable. early_payment_discount_pct et
-- discount_window_days, valeurs d'origine jamais lues, ne sont toujours pas lues : un taux ne s'invente pas.
-- payments.discount_amount n'est écrit que par la base (virements, V628) ; le règlement un par un ne change pas.

ALTER TABLE public.ap_payment_terms
  ADD COLUMN discount_pct numeric(7,4) CHECK (discount_pct > 0 AND discount_pct < 100),
  ADD COLUMN discount_days integer CHECK (discount_days BETWEEN 0 AND 3650),
  ADD CONSTRAINT ap_payment_terms_discount CHECK ((discount_pct IS NULL) = (discount_days IS NULL));
ALTER TABLE public.ap_invoices ADD COLUMN discount_pct numeric(7,4), ADD COLUMN discount_until date;
ALTER TABLE public.payments ADD COLUMN discount_amount numeric NOT NULL DEFAULT 0;
ALTER TABLE public.ap_general_settings
  ADD COLUMN discount_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN discount_vat_adjust boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.ap_general_settings.discount_vat_adjust IS
  'true : l''escompte corrige aussi la TVA récupérable, au prorata de la facture ; false : tout l''escompte va au compte d''escompte.';
COMMENT ON COLUMN public.ap_general_settings.early_payment_discount_pct IS 'Non utilisé : le taux est sur la condition de paiement (V626).';
COMMENT ON COLUMN public.ap_general_settings.discount_window_days IS 'Non utilisé : le délai est sur la condition de paiement (V626).';

INSERT INTO public.posting_roles(code, label, module, description, expected_prefixes, open_items, optional, account_types) VALUES
  ('PURCHASE_DISCOUNT', 'Escomptes obtenus', 'AP', 'Crédité de l''escompte pris sur un paiement anticipé ; compte à choisir avec le comptable', ARRAY['7', '6'], false, true, ARRAY['revenue', 'expense']);

-- L'escompte ne s'active pas sans compte : sinon le premier virement serait refusé après la banque.
CREATE FUNCTION public.guard_ap_discount_setting() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.discount_enabled AND public.posting_account(NEW.tenant_id, 'PURCHASE_DISCOUNT') IS NULL THEN
    RAISE EXCEPTION 'Choisissez d''abord le compte « Escomptes obtenus » dans Paramètres → Comptabilisation' USING ERRCODE = 'QG001';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_ap_discount_setting() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_ap_discount_setting BEFORE INSERT OR UPDATE OF discount_enabled ON public.ap_general_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_ap_discount_setting();

-- ─── Taux et date limite figés sur la facture avec sa date de base ───
SELECT qerp_module_internal.patch_function('public.ap_invoice_terms_date()'::regprocedure,
  $a$NEW.terms_date + COALESCE(_days, 30));$a$,
  $b$NEW.terms_date + COALESCE(_days, 30));
        NEW.discount_until := NEW.discount_until + (NEW.terms_date - OLD.terms_date);$b$);
SELECT qerp_module_internal.patch_function('public.ap_invoice_terms_date()'::regprocedure,
  $a$  -- Un écran qui envoie encore$a$,
  $b$  SELECT t.discount_pct, NEW.terms_date + t.discount_days INTO NEW.discount_pct, NEW.discount_until
    FROM (SELECT 1) one LEFT JOIN public.ap_payment_terms t ON t.id = NEW.payment_term_id;
  -- Un écran qui envoie encore$b$);
SELECT qerp_module_internal.patch_function('public.ap_invoice_terms_date()'::regprocedure,
  $a$  IF NEW.opening_batch_id IS NOT NULL THEN$a$,
  $b$  IF TG_OP = 'UPDATE' AND OLD.approval_status = 'approved' THEN
    NEW.payment_term_id := OLD.payment_term_id; NEW.discount_pct := OLD.discount_pct; NEW.discount_until := OLD.discount_until;
  END IF;
  IF NEW.opening_batch_id IS NOT NULL THEN$b$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.save_ap_payment_term(uuid,jsonb)'::regprocedure,
  $a$    IF EXISTS (SELECT 1 FROM public.ap_invoices WHERE payment_term_id = _x)
       AND _old IS DISTINCT FROM$a$,
  $b$    IF EXISTS (SELECT 1 FROM public.ap_invoices WHERE payment_term_id = _x)
       AND EXISTS (SELECT 1 FROM public.ap_payment_terms t WHERE t.id = _x
                      AND (t.discount_pct, t.discount_days) IS DISTINCT FROM ((_data ->> 'discount_pct')::numeric(7,4), (_data ->> 'discount_days')::integer)) THEN
      RAISE EXCEPTION 'Des factures utilisent cette condition : son escompte ne change plus. Créez une nouvelle condition, puis désactivez celle-ci.' USING ERRCODE = 'QG093';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ap_invoices WHERE payment_term_id = _x)
       AND _old IS DISTINCT FROM$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.save_ap_payment_term(uuid,jsonb)'::regprocedure,
  $a$  RETURN _x;$a$,
  $b$  UPDATE public.ap_payment_terms SET discount_pct = (_data ->> 'discount_pct')::numeric, discount_days = (_data ->> 'discount_days')::integer WHERE id = _x;
  RETURN _x;$b$);

-- Escompte pour un montant réglé à une date, dans la devise de la facture ; 0 si la société ne l'a pas activé ou si la date est passée.
CREATE FUNCTION qerp_module_internal.ap_discount(_invoice uuid, _amount numeric, _date date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN s.discount_enabled AND i.discount_pct IS NOT NULL AND _date <= i.discount_until
              THEN CASE WHEN i.currency IS NULL THEN qerp_module_internal.ap_round(i.tenant_id, _amount * i.discount_pct / 100)
                        ELSE round(_amount * i.discount_pct / 100, 2) END ELSE 0 END
    FROM public.ap_invoices i LEFT JOIN public.ap_general_settings s ON s.tenant_id = i.tenant_id WHERE i.id = _invoice
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_discount(uuid, numeric, date) FROM PUBLIC, anon, authenticated, service_role;

-- ─── Retenue : une seule règle, lue par le règlement et par la proposition de paiement ───
CREATE FUNCTION qerp_module_internal.ap_withholding_due(_invoice uuid, _amount numeric) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _inv public.ap_invoices%ROWTYPE; _rest numeric; _step numeric;
BEGIN
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice;
  IF COALESCE(_inv.withholding_amount, 0) <= 0 THEN RETURN 0; END IF;
  _step := (public.withholding_setting(_inv.tenant_id)).rounding_step;
  _rest := _inv.withholding_amount - (SELECT COALESCE(sum(p.withholding_amount), 0) FROM public.payments p WHERE p.ap_invoice_id = _invoice AND p.payment_type = 'ap_payment');
  RETURN least(greatest(CASE WHEN _amount >= _inv.total - _inv.amount_paid THEN _rest
                             ELSE round(_inv.withholding_amount * _amount / NULLIF(_inv.total, 0) / _step) * _step END, 0), _rest, _amount);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_withholding_due(uuid, numeric) FROM PUBLIC, anon, authenticated, service_role;

-- Un virement confirmé par la banque (qerp.ap_transfer, V628) apporte sa retenue et son escompte, figés à l'approbation.
CREATE OR REPLACE FUNCTION public.payment_withholding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _transfer boolean := COALESCE(current_setting('qerp.ap_transfer', true), '') = 'on';
BEGIN
  IF NEW.reversal_of IS NOT NULL THEN RETURN NEW; END IF;
  IF NOT _transfer THEN NEW.discount_amount := 0; END IF;
  IF NEW.payment_type <> 'ap_payment' OR NEW.ap_invoice_id IS NULL THEN NEW.withholding_amount := 0; NEW.discount_amount := 0; RETURN NEW; END IF;
  IF NOT _transfer THEN NEW.withholding_amount := qerp_module_internal.ap_withholding_due(NEW.ap_invoice_id, NEW.amount); END IF;
  IF NEW.withholding_amount <> 0 OR NEW.discount_amount <> 0 THEN
    NEW.cash_amount := COALESCE(NEW.cash_amount, NEW.amount) - NEW.withholding_amount - NEW.discount_amount;
  END IF;
  RETURN NEW;
END $$;

-- ─── Écriture : DR fournisseur / CR banque, retenue, escompte (et TVA si la société corrige la TVA) ───
CREATE FUNCTION qerp_module_internal.post_purchase_discount(_entry uuid, _tenant uuid, _invoice uuid, _discount numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _account uuid := public.require_posting_account(_tenant, 'PURCHASE_DISCOUNT'); _vat numeric := 0; _r record;
BEGIN
  IF (SELECT discount_vat_adjust FROM public.ap_general_settings WHERE tenant_id = _tenant) THEN
    SELECT round(_discount * tax_amount / NULLIF(total, 0), 2) INTO _vat FROM public.ap_invoices WHERE id = _invoice;
  END IF;
  IF COALESCE(_vat, 0) > 0 THEN
    -- Compte de TVA récupérable de chaque code, même si la TVA n'est devenue exigible qu'avec ce règlement.
    FOR _r IN
      WITH w AS (
        SELECT COALESCE(t.gl_account_id, public.posting_account(_tenant, 'VAT_INPUT')) AS account_id, sum(l.tax_amount) AS weight
          FROM public.ap_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id WHERE l.invoice_id = _invoice AND l.tax_amount > 0 GROUP BY 1
        UNION ALL
        SELECT public.posting_account(_tenant, 'VAT_INPUT'), 1 WHERE NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = _invoice AND l.tax_amount > 0)
      ), a AS (
        SELECT account_id, round(_vat * weight / sum(weight) OVER (), 2) AS amount, row_number() OVER (ORDER BY weight DESC, account_id) AS n FROM w)
      SELECT account_id, amount + CASE WHEN n = 1 THEN _vat - sum(amount) OVER () ELSE 0 END AS amount FROM a
    LOOP
      IF _r.account_id IS NULL THEN PERFORM public.require_posting_account(_tenant, 'VAT_INPUT'); END IF;
      IF _r.amount <> 0 THEN
        INSERT INTO public.journal_lines(entry_id, account_id, debit, credit, description) VALUES (_entry, _r.account_id, 0, _r.amount, 'CR TVA récupérable (escompte)');
      END IF;
    END LOOP;
  END IF;
  IF _discount - COALESCE(_vat, 0) > 0 THEN
    INSERT INTO public.journal_lines(entry_id, account_id, debit, credit, description) VALUES (_entry, _account, 0, _discount - COALESCE(_vat, 0), 'CR Escompte obtenu');
  END IF;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.post_purchase_discount(uuid, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated, service_role;

-- L'écart de change se mesure sur décaissé + retenue + escompte : sans cela, un escompte passerait en gain de change.
DO $post$
DECLARE _def text := pg_get_functiondef('public.on_ap_payment_recorded()'::regprocedure); _new text;
BEGIN
  _new := replace(_def, '_cash + _wh', '_cash + _wh + _disc');
  _new := replace(_new, 'NEW.amount - _cash - _wh', 'NEW.amount - _cash - _wh - _disc');
  _new := replace(_new, '  _wh_account uuid;', E'  _disc numeric := COALESCE(NEW.discount_amount, 0);\n  _wh_account uuid;');
  _new := replace(_new, '    IF _cash + _wh + _disc > NEW.amount THEN', E'    IF _disc > 0 THEN PERFORM qerp_module_internal.post_purchase_discount(_entry_id, NEW.tenant_id, NEW.ap_invoice_id, _disc); END IF;\n    IF _cash + _wh + _disc > NEW.amount THEN');
  IF (length(_new) - length(replace(_new, '_disc', ''))) / 5 <> 11 THEN
    RAISE EXCEPTION 'on_ap_payment_recorded : définition inattendue (%)', (length(_new) - length(replace(_new, '_disc', ''))) / 5;
  END IF;
  EXECUTE _new;
END $post$;
SELECT qerp_module_internal.patch_function('public.payment_treasury_line()'::regprocedure,
  $a$CASE WHEN COALESCE(NEW.withholding_amount, 0) = 0 THEN$a$, $b$CASE WHEN COALESCE(NEW.withholding_amount, 0) = 0 AND NEW.discount_amount = 0 THEN$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_settlement(uuid,text,date)'::regprocedure,
  $a$exchange_rate, cash_amount, withholding_amount)$a$, $b$exchange_rate, cash_amount, withholding_amount, discount_amount)$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_settlement(uuid,text,date)'::regprocedure,
  $a$-_p.withholding_amount);$a$, $b$-_p.withholding_amount, -_p.discount_amount);$b$);
