-- V517 : comptes de trésorerie en devise (audit 69, lot D ; décision D2 du propriétaire, 27/12/2026).
-- Le compte et ses mouvements restent dans sa devise (c'est ce que dit le relevé) ; chaque mouvement porte aussi sa valeur en
-- monnaie de la société, celle du grand livre. Un compte tenu dans la monnaie de la société garde exactement ses écritures.

ALTER TABLE public.bank_transactions ADD COLUMN base_amount numeric, ADD COLUMN exchange_rate numeric CHECK (exchange_rate > 0);
ALTER TABLE public.bank_accounts ADD COLUMN opening_base_amount numeric, ADD COLUMN base_balance numeric;
COMMENT ON COLUMN public.bank_transactions.base_amount IS 'Valeur en monnaie de la société (V517) ; vide pour un compte tenu dans cette monnaie : elle vaut alors amount';
COMMENT ON COLUMN public.bank_accounts.opening_base_amount IS 'Solde d''ouverture en monnaie de la société, pour un compte en devise (V517)';
COMMENT ON COLUMN public.bank_accounts.base_balance IS 'Solde calculé en monnaie de la société, pour un compte en devise (V517)';

ALTER TABLE public.bank_transactions DROP CONSTRAINT bank_transactions_source_check;
ALTER TABLE public.bank_transactions ADD CONSTRAINT bank_transactions_source_check
  CHECK (source IN ('manual', 'payment', 'advance', 'refund', 'transfer', 'statement', 'expense', 'payroll', 'ledger', 'difference', 'revaluation'));

-- Mouvements déjà enregistrés sur un compte en devise : la valeur du grand livre est reprise telle quelle, rien n'est corrigé.
ALTER TABLE public.bank_transactions DISABLE TRIGGER USER;
UPDATE public.bank_transactions t SET base_amount = COALESCE((SELECT sum(l.debit - l.credit) FROM public.journal_lines l WHERE l.entry_id = t.journal_entry_id AND l.account_id = b.gl_account_id), t.amount)
  FROM public.bank_accounts b JOIN public.tenants s ON s.id = b.tenant_id
 WHERE b.id = t.bank_account_id AND b.currency IS DISTINCT FROM s.currency
   AND (SELECT count(*) FROM public.bank_transactions x WHERE x.journal_entry_id = t.journal_entry_id AND x.bank_account_id = t.bank_account_id) <= 1;
ALTER TABLE public.bank_transactions ENABLE TRIGGER USER;

-- NULL : le compte est tenu dans la monnaie de la société.
CREATE FUNCTION qerp_module_internal.treasury_foreign_currency(_account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT NULLIF(b.currency, s.currency) FROM public.bank_accounts b JOIN public.tenants s ON s.id = b.tenant_id WHERE b.id = _account
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.treasury_foreign_currency(uuid) FROM PUBLIC;

CREATE FUNCTION qerp_module_internal.treasury_rate(_tenant uuid, _currency text, _date date, _given numeric) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _rate numeric;
BEGIN
  IF _currency IS NULL THEN RETURN 1; END IF;
  IF _given IS NOT NULL AND _given <= 0 THEN RAISE EXCEPTION 'Cours de change positif requis' USING ERRCODE = 'QG030'; END IF;
  _rate := COALESCE(_given, public.exchange_rate_at(_tenant, _currency, _date));
  IF _rate IS NULL THEN
    RAISE EXCEPTION 'Aucun cours % au % : saisissez le cours ou enregistrez-le dans Paramètres → Devises et cours', _currency, to_char(_date, 'DD/MM/YYYY')
      USING ERRCODE = 'QG030';
  END IF;
  RETURN _rate;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.treasury_rate(uuid, text, date, numeric) FROM PUBLIC;

-- Les pièces de tous les modules passent ici avec leur montant en monnaie de la société, celui de leur écriture. Sur un compte
-- en devise, le mouvement prend le montant en devise de la pièce si c'est la même devise, sinon la conversion au cours du jour.
DROP FUNCTION public.record_treasury_line(uuid, uuid, date, numeric, text, text, text, uuid, uuid, uuid);
CREATE FUNCTION public.record_treasury_line(_tenant uuid, _account uuid, _date date, _amount numeric, _source text, _description text, _reference text,
  _entry uuid, _payment uuid, _counterpart uuid DEFAULT NULL, _fx_amount numeric DEFAULT NULL, _fx_currency text DEFAULT NULL, _rate numeric DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _id uuid; _cur text; _own numeric := _amount; _r numeric;
BEGIN
  IF _account IS NULL OR _amount = 0 THEN RETURN NULL; END IF;
  _cur := qerp_module_internal.treasury_foreign_currency(_account);
  IF _cur IS NOT NULL THEN
    IF _fx_amount IS NOT NULL AND COALESCE(_fx_currency, _cur) = _cur THEN
      _own := round(_fx_amount, 2);
      _r := COALESCE(_rate, CASE WHEN _own <> 0 THEN round(_amount / _own, 6) END);
    ELSE
      _r := qerp_module_internal.treasury_rate(_tenant, _cur, _date, NULL);
      _own := round(_amount / _r, 2);
    END IF;
  END IF;
  PERFORM qerp_module_internal.assert_cash_available(_account, _date, _own);
  INSERT INTO public.bank_transactions (tenant_id, bank_account_id, transaction_date, description, amount, transaction_type, reference,
                                        payment_id, source, journal_entry_id, counterpart_account_id, created_by, base_amount, exchange_rate, is_reconciled)
  VALUES (_tenant, _account, _date, left(_description, 500), _own, CASE WHEN _amount > 0 THEN 'credit' ELSE 'debit' END,
          NULLIF(btrim(_reference), ''), _payment, _source, _entry, _counterpart, auth.uid(), CASE WHEN _cur IS NOT NULL THEN _amount END, _r,
          _own = 0)   -- une réévaluation ne change pas le solde en devise : la banque n'en sait rien
  RETURNING id INTO _id;
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION public.record_treasury_line(uuid, uuid, date, numeric, text, text, text, uuid, uuid, uuid, numeric, text, numeric) FROM PUBLIC, anon, authenticated;

-- Règlements et avances en devise : le montant en devise de la pièce. Annulations : l'exact opposé, en devise et en valeur.
SELECT qerp_module_internal.patch_function('public.payment_treasury_line()', $o$NEW.reference, _entry, NEW.id);$o$,
$n$NEW.reference, _entry, NEW.id,
    _fx_amount => CASE WHEN NEW.currency IS NOT NULL THEN CASE WHEN NEW.payment_type = 'ar_receipt' THEN 1 ELSE -1 END
                    * CASE WHEN COALESCE(NEW.withholding_amount, 0) = 0 THEN NEW.fx_amount ELSE round(NEW.cash_amount / NEW.exchange_rate, 2) END END,
    _fx_currency => NEW.currency, _rate => CASE WHEN NEW.currency IS NOT NULL THEN NEW.exchange_rate END);$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.link_payment_reversal(uuid,uuid,text)'::regprocedure, $o$o.amount = -n.amount$o$, $n$COALESCE(o.base_amount, o.amount) = -COALESCE(n.base_amount, n.amount)$n$);
DO $do$
DECLARE _f regprocedure;
BEGIN
  SELECT p.oid::regprocedure INTO STRICT _f FROM pg_proc p WHERE p.proname = 'record_supplier_advance' AND p.prosrc LIKE '%record_treasury_line(%';
  PERFORM qerp_module_internal.patch_function(_f, $o$COALESCE(NULLIF(btrim(_reference), ''), _number), _entry, NULL);$o$,
    $n$COALESCE(NULLIF(btrim(_reference), ''), _number), _entry, NULL, _fx_amount => -_fx_amount, _fx_currency => _cur, _rate => CASE WHEN _cur IS NOT NULL THEN _rate END);$n$);
  SELECT p.oid::regprocedure INTO STRICT _f FROM pg_proc p WHERE p.proname = 'expense_reverse_entry' AND p.prosrc LIKE '%record_treasury_line(%';
  PERFORM qerp_module_internal.patch_function(_f, $o$-_m.amount, _m.source$o$, $n$-COALESCE(_m.base_amount, _m.amount), _m.source$n$);
  PERFORM qerp_module_internal.patch_function(_f, $o$NULL, _m.counterpart_account_id)$o$, $n$NULL, _m.counterpart_account_id, _fx_amount => -_m.amount, _rate => _m.exchange_rate)$n$);
  SELECT p.oid::regprocedure INTO STRICT _f FROM pg_proc p WHERE p.proname = 'cancel_asset_disposal' AND p.prosrc LIKE '%record_treasury_line(%';
  PERFORM qerp_module_internal.patch_function(_f, $o$-_t.amount, _t.source$o$, $n$-COALESCE(_t.base_amount, _t.amount), _t.source$n$);
  PERFORM qerp_module_internal.patch_function(_f, $o$NULL, _t.counterpart_account_id)$o$, $n$NULL, _t.counterpart_account_id, _fx_amount => -_t.amount, _rate => _t.exchange_rate)$n$);
END $do$;
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_treasury_movement(uuid,date,text)', $o$-_m.amount, _m.source$o$, $n$-COALESCE(_m.base_amount, _m.amount), _m.source$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_treasury_movement(uuid,date,text)', $o$NULL, _m.counterpart_account_id)$o$, $n$NULL, _m.counterpart_account_id, _fx_amount => -_m.amount, _rate => _m.exchange_rate)$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_treasury_movement(uuid,date,text)', $o$('manual', 'transfer', 'statement')$o$, $n$('manual', 'transfer', 'statement', 'revaluation')$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_treasury_movement(uuid,date,text)', $o$    IF _m.is_reconciled OR$o$, $n$    IF (_m.is_reconciled AND _m.amount <> 0) OR$n$);

-- ─── Soldes en devise et en valeur ───
CREATE OR REPLACE FUNCTION public.refresh_bank_account_balance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _ids uuid[];
BEGIN
  _ids := ARRAY[CASE WHEN TG_OP <> 'INSERT' THEN OLD.bank_account_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.bank_account_id END];
  UPDATE public.bank_accounts b SET balance = b.opening_balance + x.own, base_balance = CASE WHEN qerp_module_internal.treasury_foreign_currency(b.id) IS NOT NULL
           THEN COALESCE(b.opening_base_amount, 0) + x.base END
    FROM (SELECT a.id, COALESCE(sum(t.amount), 0) AS own, COALESCE(sum(COALESCE(t.base_amount, t.amount)), 0) AS base
            FROM unnest(_ids) a(id) LEFT JOIN public.bank_transactions t ON t.bank_account_id = a.id GROUP BY a.id) x
   WHERE b.id = x.id;
  RETURN NULL;
END $function$;
SELECT qerp_module_internal.patch_function('public.guard_bank_account()',
$o$  -- Solde calculé, jamais saisi.$o$,
$n$  -- Compte en devise : la valeur d'ouverture se propose au cours du jour d'ouverture et reste modifiable jusqu'au premier mouvement.
  IF NEW.currency IS DISTINCT FROM (SELECT s.currency FROM public.tenants s WHERE s.id = NEW.tenant_id) THEN
    IF _app AND _moves AND NEW.opening_base_amount IS DISTINCT FROM OLD.opening_base_amount THEN
      RAISE EXCEPTION 'Compte de trésorerie mouvementé : sa valeur d''ouverture est figée' USING ERRCODE = 'QG023';
    END IF;
    IF COALESCE(NEW.opening_balance, 0) = 0 THEN NEW.opening_base_amount := 0;
    ELSIF NEW.opening_base_amount IS NULL AND _app THEN
      NEW.opening_base_amount := round(NEW.opening_balance * qerp_module_internal.treasury_rate(NEW.tenant_id, NEW.currency, COALESCE(NEW.opening_date, CURRENT_DATE), NULL), 2);
    END IF;
    NEW.base_balance := COALESCE(NEW.opening_base_amount, 0) + COALESCE((SELECT sum(COALESCE(t.base_amount, t.amount)) FROM public.bank_transactions t WHERE t.bank_account_id = NEW.id), 0);
  ELSE
    NEW.opening_base_amount := NULL; NEW.base_balance := NULL;
  END IF;
  -- Solde calculé, jamais saisi.$n$);

-- Valeur en monnaie de la société à une date : ce que le grand livre doit porter.
CREATE FUNCTION public.treasury_book_value_at(_account uuid, _as_of date) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT CASE WHEN b.opening_date IS NULL OR b.opening_date <= _as_of THEN COALESCE(b.opening_base_amount, b.opening_balance, 0) ELSE 0 END
         + COALESCE((SELECT SUM(COALESCE(t.base_amount, t.amount)) FROM public.bank_transactions t WHERE t.bank_account_id = b.id AND t.transaction_date <= _as_of), 0)
    FROM public.bank_accounts b WHERE b.id = _account
$function$;
REVOKE ALL ON FUNCTION public.treasury_book_value_at(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_book_value_at(uuid, date) TO authenticated;
SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation_ledgers(date)', $o$public.treasury_balance_at(b.id, _as_of)$o$, $n$public.treasury_book_value_at(b.id, _as_of)$n$);
SELECT qerp_module_internal.patch_function('public.treasury_reconciliation_gaps(date)', $o$g.code, x.opening_balance,$o$, $n$g.code, COALESCE(x.opening_base_amount, x.opening_balance) AS opening_balance,$n$);
SELECT qerp_module_internal.patch_function('public.treasury_reconciliation_gaps(date)', $o$SUM(t.amount) AS montant$o$, $n$SUM(COALESCE(t.base_amount, t.amount)) AS montant$n$);

-- ─── Réévaluation des disponibilités en devise ───
-- Le solde en devise est converti au cours de la date ; l'écart va directement en perte ou gain de change (676 / 776), sans
-- contre-passation : l'argent est déjà là, au contraire d'une créance ou d'une dette (V128).
CREATE FUNCTION public.treasury_fx_positions(_date date)
RETURNS TABLE(bank_account_id uuid, account_name text, currency text, balance numeric, book_value numeric, rate numeric, value_at_rate numeric, difference numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard : company_module_active */
  SELECT b.id, b.name, b.currency, x.own, round(x.book, 2), r.rate, round(x.own * r.rate, 2), round(x.own * r.rate, 2) - round(x.book, 2)
    FROM public.bank_accounts b
    CROSS JOIN LATERAL (SELECT public.treasury_balance_at(b.id, _date) AS own, public.treasury_book_value_at(b.id, _date) AS book) x
    CROSS JOIN LATERAL (SELECT public.exchange_rate_at(b.tenant_id, b.currency, _date) AS rate) r
   WHERE b.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('Treasury')
     AND qerp_module_internal.treasury_foreign_currency(b.id) IS NOT NULL AND (x.own <> 0 OR x.book <> 0)
   ORDER BY b.currency, b.name
$function$;
REVOKE ALL ON FUNCTION public.treasury_fx_positions(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_fx_positions(date) TO authenticated;

CREATE FUNCTION public.revalue_treasury_accounts(_date date, _reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _p record; _gl uuid; _fx uuid; _entry uuid; _n integer := 0; _label text;
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'currency.revaluation') THEN
    RAISE EXCEPTION 'Droit insuffisant : réévaluer les comptes en devise' USING ERRCODE = '42501';
  END IF;
  IF _date IS NULL OR _date > CURRENT_DATE THEN RAISE EXCEPTION 'Date de réévaluation obligatoire, au plus tard aujourd''hui' USING ERRCODE = 'QG030'; END IF;
  IF COALESCE(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'Motif obligatoire (ex. : clôture du mois)' USING ERRCODE = 'QG030'; END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'TREASURY');
  PERFORM 1 FROM public.bank_accounts b WHERE b.tenant_id = _tenant ORDER BY b.id FOR UPDATE;
  FOR _p IN SELECT * FROM public.treasury_fx_positions(_date) LOOP
    IF _p.rate IS NULL THEN PERFORM qerp_module_internal.treasury_rate(_tenant, _p.currency, _date, NULL); END IF;
    CONTINUE WHEN _p.difference = 0;
    -- Un mouvement postérieur garde sa valeur propre : seule la position à la date est réévaluée.
    _label := format('Réévaluation %s au %s (cours %s) — %s', _p.account_name, to_char(_date, 'DD/MM/YYYY'), _p.rate, btrim(_reason));
    _gl := public.treasury_gl_account(_tenant, _p.bank_account_id, NULL);
    _fx := public.require_posting_account(_tenant, CASE WHEN _p.difference > 0 THEN 'FX_GAIN' ELSE 'FX_LOSS' END);
    _entry := public.post_two_line_entry(_tenant, _date, 'treasury', _label, CASE WHEN _p.difference > 0 THEN _gl ELSE _fx END, CASE WHEN _p.difference > 0 THEN _fx ELSE _gl END, abs(_p.difference));
    PERFORM public.record_treasury_line(_tenant, _p.bank_account_id, _date, _p.difference, 'revaluation', _label, NULL, _entry, NULL, _fx, _fx_amount => 0, _rate => _p.rate);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $function$;
REVOKE ALL ON FUNCTION public.revalue_treasury_accounts(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revalue_treasury_accounts(date, text) TO authenticated;

-- Comptes en devise existants : valeur d'ouverture au cours du jour d'ouverture, quand ce cours est connu.
UPDATE public.bank_accounts b SET opening_base_amount = CASE WHEN b.opening_balance = 0 THEN 0
         ELSE round(b.opening_balance * public.exchange_rate_at(b.tenant_id, b.currency, COALESCE(b.opening_date, b.created_at::date)), 2) END
 WHERE qerp_module_internal.treasury_foreign_currency(b.id) IS NOT NULL;
