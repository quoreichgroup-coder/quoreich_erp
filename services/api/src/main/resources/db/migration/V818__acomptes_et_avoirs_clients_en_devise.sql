-- V818 : acomptes et avoirs clients en devise (pendant client de A7, V814).
-- 1. Un acompte client porte sa devise, son cours et son montant en devise, comme une avance fournisseur (V127). Jusqu'ici
--    record_customer_advance ne connaissait que la devise de la société : 1 000 USD reçus à 600 devenaient 600 000 sans trace.
-- 2. Imputation d'un acompte, ou du surplus d'un avoir d'une facture en devise, sur une facture de la même devise : la créance se
--    solde au cours de la facture, le crédit se consomme à son propre cours, la différence va en gain ou perte de change.
-- 3. Remboursement d'un crédit en devise : la trésorerie sort la devise au cours du remboursement, la différence va au change.
-- 4. Lectures : ce qu'une imputation consomme sur sa source est payments.cash_amount quand il diffère de payments.amount (la part
--    de la facture soldée). Lettrage, balance âgée et rapprochement du grand livre le lisent.
--    Il en va de même d'une avance fournisseur imputée à un autre cours que la facture (V814).
-- Sans devise, à cours égal ou entre devises différentes : écritures et montants inchangés.

ALTER TABLE public.ar_customer_advances
  ADD COLUMN currency text CONSTRAINT ar_customer_advances_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN fx_amount numeric(18,2),
  ADD COLUMN exchange_rate numeric(20,8) CONSTRAINT ar_customer_advances_exchange_rate_check CHECK (exchange_rate > 0);

-- Deux comptes, deux montants : la différence va au compte de change. Montants égaux = l'écriture à deux lignes habituelle.
-- Sans compte au débit ou au crédit (avoir déjà porté au compte client), il ne reste que l'autre compte et le change.
CREATE FUNCTION qerp_module_internal.post_customer_credit_entry(_tenant uuid, _date date, _source text, _label text,
  _debit_account uuid, _debit numeric, _credit_account uuid, _credit numeric, _currency text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _ecart numeric := _debit - _credit;   -- plus de crédit que de débit : perte ; l'inverse : gain
  _fx_account uuid; _entry uuid;
BEGIN
  IF _ecart = 0 THEN
    RETURN public.post_two_line_entry(_tenant, _date, _source, _label, _debit_account, _credit_account, _debit);
  END IF;
  _fx_account := public.require_posting_account(_tenant, CASE WHEN _ecart < 0 THEN 'FX_LOSS' ELSE 'FX_GAIN' END);
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-' || upper(left(_source, 6)) || '-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6),
          _date, _label, _source, 'draft', auth.uid())
  RETURNING id INTO _entry;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  SELECT _entry, v.account, v.debit, v.credit, v.label
    FROM (VALUES (1, _debit_account, _debit, 0::numeric, _label), (2, _credit_account, 0::numeric, _credit, _label),
                 (3, _fx_account, greatest(-_ecart, 0), greatest(_ecart, 0),
                  CASE WHEN _ecart < 0 THEN 'DR Perte de change ' ELSE 'CR Gain de change ' END || _currency)) AS v(n, account, debit, credit, label)
   WHERE v.account IS NOT NULL ORDER BY v.n;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  RETURN _entry;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.post_customer_credit_entry(uuid, date, text, text, uuid, numeric, uuid, numeric, text) FROM PUBLIC;

-- Acompte en devise --------------------------------------------------------------------------------------------
DROP FUNCTION public.record_customer_advance(uuid, date, text, text, numeric, uuid, uuid);
DROP FUNCTION qerp_module_internal.record_customer_advance(uuid, date, text, text, numeric, uuid, uuid);
CREATE OR REPLACE FUNCTION qerp_module_internal.record_customer_advance(_customer_id uuid, _received_date date, _payment_method text, _reference text, _amount numeric, _sales_order_id uuid DEFAULT NULL::uuid, _bank_account_id uuid DEFAULT NULL::uuid, _currency text DEFAULT NULL::text, _fx_amount numeric DEFAULT NULL::numeric, _exchange_rate numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _id uuid := gen_random_uuid();
  _date date := COALESCE(_received_date, CURRENT_DATE);
  _number text;
  _entry uuid;
  _client text;
  _treso uuid;
  _base text;
  _cur text := NULLIF(upper(btrim(_currency)), '');
  _rate numeric := _exchange_rate;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ar.receipt') THEN
    RAISE EXCEPTION 'Droit insuffisant : enregistrer un encaissement client' USING ERRCODE = '42501';
  END IF;
  SELECT name INTO _client FROM public.customers WHERE id = _customer_id AND tenant_id = _tenant;
  IF _client IS NULL THEN RAISE EXCEPTION 'Client introuvable dans la société active' USING ERRCODE = 'QG012'; END IF;
  SELECT currency INTO _base FROM public.tenants WHERE id = _tenant;
  IF _cur IS NOT NULL AND _cur <> _base THEN
    IF _fx_amount IS NULL OR _fx_amount <= 0 THEN
      RAISE EXCEPTION 'Acompte en % : indiquez le montant reçu en devise', _cur USING ERRCODE = 'QG030';
    END IF;
    _fx_amount := round(_fx_amount, 2);
    _rate := qerp_module_internal.treasury_rate(_tenant, _cur, _date, _rate);
    _amount := round(_fx_amount * _rate, 2);
  ELSE
    _cur := NULL; _rate := NULL; _fx_amount := NULL;
  END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Le montant de l''acompte doit être positif' USING ERRCODE = 'QG012'; END IF;
  IF _sales_order_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.sales_orders WHERE id = _sales_order_id AND tenant_id = _tenant AND customer_id = _customer_id) THEN
    RAISE EXCEPTION 'La commande citée n''est pas une commande de ce client' USING ERRCODE = 'QG012';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AR');

  INSERT INTO public.ar_numbering_series (tenant_id, doc_type, prefix, format, next_number, reset_frequency)
  SELECT _tenant, 'advance', 'ACP-', 'ACP-YYYY-####', 1, 'yearly'
   WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series WHERE tenant_id = _tenant AND doc_type = 'advance');
  _number := public.next_document_number(_tenant, 'advance', _date);

  _treso := public.resolve_treasury_account(_tenant, _bank_account_id, _payment_method);
  _entry := public.post_two_line_entry(_tenant, _date, 'ar_advance', 'Acompte ' || _number || ' — ' || _client,
    public.treasury_gl_account(_tenant, _treso, _payment_method), public.require_posting_account(_tenant, 'CUSTOMER_ADVANCE', public.customer_account_set(_customer_id)), _amount);
  PERFORM public.record_treasury_line(_tenant, _treso, _date, _amount, 'advance', 'Acompte ' || _number || ' — ' || _client,
    COALESCE(NULLIF(btrim(_reference), ''), _number), _entry, NULL, _fx_amount => _fx_amount, _fx_currency => _cur, _rate => _rate);

  INSERT INTO public.ar_customer_advances (id, tenant_id, advance_number, customer_id, sales_order_id, received_date, amount,
                                          payment_method, reference, journal_entry_id, created_by, currency, fx_amount, exchange_rate)
  VALUES (_id, _tenant, _number, _customer_id, _sales_order_id, _date, _amount, COALESCE(NULLIF(btrim(_payment_method), ''), 'bank_transfer'),
          NULLIF(btrim(_reference), ''), _entry, auth.uid(), _cur, _fx_amount, _rate);
  RETURN _id;
END; $function$;
CREATE OR REPLACE FUNCTION public.record_customer_advance(_customer_id uuid, _received_date date, _payment_method text, _reference text, _amount numeric, _sales_order_id uuid DEFAULT NULL::uuid, _bank_account_id uuid DEFAULT NULL::uuid, _currency text DEFAULT NULL::text, _fx_amount numeric DEFAULT NULL::numeric, _exchange_rate numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AR'); RETURN qerp_module_internal.record_customer_advance($1,$2,$3,$4,$5,$6,$7,$8,$9,$10); END;$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.record_customer_advance(uuid, date, text, text, numeric, uuid, uuid, text, numeric, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_customer_advance(uuid, date, text, text, numeric, uuid, uuid, text, numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_customer_advance(uuid, date, text, text, numeric, uuid, uuid, text, numeric, numeric) TO authenticated;

-- Imputation ---------------------------------------------------------------------------------------------------
-- Les champs en devise d'une imputation sont posés par apply_customer_credit et apply_supplier_advance (V814) : le déclencheur ne les efface pas.
CREATE OR REPLACE FUNCTION public.payment_currency()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _number text; _cur text; _irate numeric; _total numeric; _paid numeric; _out numeric; _fx_out numeric;
BEGIN
  IF NEW.reversal_of IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.payment_type IN ('ar_advance', 'ar_credit', 'ap_advance') AND NEW.cash_amount IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.payment_type = 'ap_payment' AND NEW.ap_invoice_id IS NOT NULL THEN
    SELECT invoice_number, currency, exchange_rate, total, amount_paid INTO _number, _cur, _irate, _total, _paid
      FROM public.ap_invoices WHERE id = NEW.ap_invoice_id;
  ELSIF NEW.payment_type = 'ar_receipt' AND NEW.ar_invoice_id IS NOT NULL THEN
    SELECT invoice_number, currency, exchange_rate, total, amount_paid INTO _number, _cur, _irate, _total, _paid
      FROM public.ar_invoices WHERE id = NEW.ar_invoice_id;
  END IF;
  IF _cur IS NULL THEN
    NEW.currency := NULL; NEW.fx_amount := NULL; NEW.exchange_rate := NULL; NEW.cash_amount := NULL;
    RETURN NEW;
  END IF;
  IF NEW.fx_amount IS NULL OR NEW.fx_amount <= 0 THEN
    RAISE EXCEPTION 'Facture % en % : indiquez le montant réglé en devise', _number, _cur USING ERRCODE = 'QG030';
  END IF;
  NEW.fx_amount := round(NEW.fx_amount, 2);
  _out := _total - _paid;
  _fx_out := round(_out / _irate, 2);
  IF NEW.fx_amount > _fx_out THEN
    RAISE EXCEPTION 'Facture % : % % réglés pour un restant dû de % %', _number, NEW.fx_amount, _cur, _fx_out, _cur USING ERRCODE = 'QG005';
  END IF;
  NEW.currency := _cur;
  NEW.exchange_rate := COALESCE(NEW.exchange_rate, public.exchange_rate_at(NEW.tenant_id, _cur, COALESCE(NEW.payment_date, CURRENT_DATE)));
  IF NEW.exchange_rate IS NULL THEN
    RAISE EXCEPTION 'Aucun cours % au % : saisissez le cours du règlement ou enregistrez-le dans Paramètres → Devises et cours',
      _cur, to_char(COALESCE(NEW.payment_date, CURRENT_DATE), 'DD/MM/YYYY') USING ERRCODE = 'QG030';
  END IF;
  NEW.amount := CASE WHEN NEW.fx_amount = _fx_out THEN _out ELSE least(round(NEW.fx_amount * _irate, 2), _out) END;
  NEW.cash_amount := round(NEW.fx_amount * NEW.exchange_rate, 2);
  RETURN NEW;
END $function$;
-- _amount = part du crédit consommée, à sa valeur comptable (au cours de l'acompte, ou de la facture que l'avoir corrige).
CREATE OR REPLACE FUNCTION qerp_module_internal.apply_customer_credit(_invoice_id uuid, _source_type text, _source_id uuid, _amount numeric, _apply_date date DEFAULT CURRENT_DATE)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _inv public.ar_invoices%ROWTYPE;
  _adv public.ar_customer_advances%ROWTYPE;
  _cn public.ar_credit_notes%ROWTYPE;
  _date date := COALESCE(_apply_date, CURRENT_DATE);
  _dispo numeric;
  _entry uuid;
  _pay uuid := gen_random_uuid();
  _cur text; _rate numeric; _fx numeric; _reste numeric; _fx_reste numeric; _solde numeric := _amount; _ecart boolean;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ar.receipt') THEN
    RAISE EXCEPTION 'Droit insuffisant : enregistrer un encaissement client' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _inv FROM public.ar_invoices WHERE id = _invoice_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture introuvable dans la société active' USING ERRCODE = 'QG012'; END IF;
  IF _inv.status NOT IN ('sent', 'open', 'posted', 'partially_paid', 'overdue') THEN
    RAISE EXCEPTION 'La facture n''est pas ouverte (statut %)', _inv.status USING ERRCODE = 'QG012';
  END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Le montant imputé doit être positif' USING ERRCODE = 'QG012'; END IF;
  _reste := _inv.total - _inv.amount_paid;
  IF _source_type = 'advance' THEN
    SELECT currency, exchange_rate INTO _cur, _rate FROM public.ar_customer_advances WHERE id = _source_id AND tenant_id = _tenant;
  ELSIF _source_type = 'credit_note' THEN
    SELECT i.currency, i.exchange_rate INTO _cur, _rate FROM public.ar_credit_notes c JOIN public.ar_invoices i ON i.id = c.invoice_id
     WHERE c.id = _source_id AND c.tenant_id = _tenant;
  END IF;
  IF _cur IS NOT NULL AND _cur = _inv.currency AND _rate <> _inv.exchange_rate THEN
    _fx := round(_amount / _rate, 2);
    _fx_reste := round(_reste / _inv.exchange_rate, 2);
    IF _fx > _fx_reste THEN
      RAISE EXCEPTION 'Montant (% %) supérieur au reste dû de la facture (% %)', _fx, _cur, _fx_reste, _cur USING ERRCODE = 'QG012';
    END IF;
    _solde := CASE WHEN _fx = _fx_reste THEN _reste ELSE least(round(_fx * _inv.exchange_rate, 2), _reste) END;
    IF _solde <= 0 THEN RAISE EXCEPTION 'Le montant imputé doit être positif' USING ERRCODE = 'QG012'; END IF;
  ELSIF _amount > _reste THEN
    RAISE EXCEPTION 'Montant (%) supérieur au reste dû de la facture (%)', _amount, _reste USING ERRCODE = 'QG012';
  END IF;
  _ecart := _solde <> _amount;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AR');

  IF _source_type = 'advance' THEN
    SELECT * INTO _adv FROM public.ar_customer_advances WHERE id = _source_id AND tenant_id = _tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Acompte introuvable dans la société active' USING ERRCODE = 'QG012'; END IF;
    IF _adv.customer_id <> _inv.customer_id THEN RAISE EXCEPTION 'L''acompte appartient à un autre client' USING ERRCODE = 'QG012'; END IF;
    _dispo := _adv.amount - _adv.amount_applied - _adv.amount_refunded;
    IF _amount > _dispo THEN RAISE EXCEPTION 'Montant supérieur au disponible de l''acompte (%)', _dispo USING ERRCODE = 'QG012'; END IF;
    _entry := qerp_module_internal.post_customer_credit_entry(_tenant, _date, 'ar_advance_application',
      'Imputation de l''acompte ' || _adv.advance_number || ' sur ' || _inv.invoice_number,
      public.require_posting_account(_tenant, 'CUSTOMER_ADVANCE', public.customer_account_set(_inv.customer_id)), _amount,
      public.require_posting_account(_tenant, 'AR_RECEIVABLE', public.customer_account_set(_inv.customer_id)), _solde, _cur);
    UPDATE public.ar_customer_advances SET amount_applied = amount_applied + _amount WHERE id = _adv.id;
    INSERT INTO public.payments (id, tenant_id, payment_type, ar_invoice_id, amount, payment_date, payment_method, reference,
                                 journal_entry_id, created_by, source_advance_id, currency, fx_amount, exchange_rate, cash_amount)
    VALUES (_pay, _tenant, 'ar_advance', _invoice_id, _solde, _date, 'advance', _adv.advance_number, _entry, auth.uid(), _adv.id,
            CASE WHEN _ecart THEN _cur END, CASE WHEN _ecart THEN _fx END, CASE WHEN _ecart THEN _rate END, CASE WHEN _ecart THEN _amount END);
  ELSIF _source_type = 'credit_note' THEN
    SELECT * INTO _cn FROM public.ar_credit_notes WHERE id = _source_id AND tenant_id = _tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Avoir introuvable dans la société active' USING ERRCODE = 'QG012'; END IF;
    IF _cn.customer_id <> _inv.customer_id THEN RAISE EXCEPTION 'L''avoir appartient à un autre client' USING ERRCODE = 'QG012'; END IF;
    _dispo := _cn.total - _cn.amount_allocated - _cn.amount_refunded;
    IF _amount > _dispo THEN RAISE EXCEPTION 'Montant supérieur au crédit disponible de l''avoir (%)', _dispo USING ERRCODE = 'QG012'; END IF;
    -- L'avoir a déjà crédité le compte clients : l'imputation ne passe pas d'écriture, sauf l'écart de change qui reste sur ce compte.
    _entry := _cn.journal_entry_id;
    IF _ecart THEN
      _entry := qerp_module_internal.post_customer_credit_entry(_tenant, _date, 'ar_advance_application',
        'Écart de change, imputation de l''avoir ' || _cn.credit_note_number || ' sur ' || _inv.invoice_number,
        CASE WHEN _amount > _solde THEN public.require_posting_account(_tenant, 'AR_RECEIVABLE', public.customer_account_set(_inv.customer_id)) END,
        greatest(_amount - _solde, 0),
        CASE WHEN _solde > _amount THEN public.require_posting_account(_tenant, 'AR_RECEIVABLE', public.customer_account_set(_inv.customer_id)) END,
        greatest(_solde - _amount, 0), _cur);
    END IF;
    UPDATE public.ar_credit_notes SET amount_allocated = amount_allocated + _amount WHERE id = _cn.id;
    INSERT INTO public.payments (id, tenant_id, payment_type, ar_invoice_id, amount, payment_date, payment_method, reference,
                                 journal_entry_id, created_by, source_credit_note_id, currency, fx_amount, exchange_rate, cash_amount)
    VALUES (_pay, _tenant, 'ar_credit', _invoice_id, _solde, _date, 'credit_note', _cn.credit_note_number, _entry, auth.uid(), _cn.id,
            CASE WHEN _ecart THEN _cur END, CASE WHEN _ecart THEN _fx END, CASE WHEN _ecart THEN _rate END, CASE WHEN _ecart THEN _amount END);
  ELSE
    RAISE EXCEPTION 'Source de crédit inconnue : %', _source_type USING ERRCODE = 'QG012';
  END IF;
  RETURN _pay;
END; $function$;
-- L'écart de change d'un avoir entièrement imputé se lettre avec lui.
CREATE OR REPLACE FUNCTION public.letter_ar_invoice(_invoice_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _inv public.ar_invoices%ROWTYPE;
  _ar uuid;
  _n integer;
  _code text;
  _entries uuid[];
  _debit numeric; _credit numeric;
  _gl boolean := false;
BEGIN
  SELECT * INTO _inv FROM public.ar_invoices WHERE id = _invoice_id;
  IF NOT FOUND OR _inv.status <> 'paid' OR EXISTS (SELECT 1 FROM public.ar_letterings WHERE invoice_id = _invoice_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.ar_lettering_counters (tenant_id) VALUES (_inv.tenant_id) ON CONFLICT DO NOTHING;
  UPDATE public.ar_lettering_counters SET next_number = next_number + 1 WHERE tenant_id = _inv.tenant_id
  RETURNING next_number - 1 INTO _n;
  _code := public.lettering_code_of(_n);

  -- Écritures concernées : la facture, ses encaissements (annulations comprises), ses imputations
  -- d'acompte, et l'avoir s'il est entièrement imputé sur cette facture.
  SELECT array_agg(DISTINCT e) INTO _entries FROM (
    SELECT _inv.journal_entry_id AS e
    UNION ALL SELECT p.journal_entry_id FROM public.payments p
     WHERE p.ar_invoice_id = _invoice_id AND p.payment_type IN ('ar_receipt', 'ar_advance') AND p.journal_entry_id IS NOT NULL
    UNION ALL SELECT x.entry FROM public.payments p JOIN public.ar_credit_notes c ON c.id = p.source_credit_note_id
     CROSS JOIN LATERAL (VALUES (c.journal_entry_id), (p.journal_entry_id)) AS x(entry)
     WHERE p.ar_invoice_id = _invoice_id AND p.payment_type = 'ar_credit'
       AND c.amount_allocated = c.total AND c.amount_refunded = 0
       AND NOT EXISTS (SELECT 1 FROM public.payments q WHERE q.source_credit_note_id = c.id AND q.ar_invoice_id <> _invoice_id)
  ) x WHERE e IS NOT NULL;

  _ar := public.posting_account_for(_inv.tenant_id, 'AR_RECEIVABLE', public.customer_account_set(_inv.customer_id));
  IF _ar IS NOT NULL AND _entries IS NOT NULL THEN
    SELECT COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0) INTO _debit, _credit
      FROM public.journal_lines WHERE entry_id = ANY(_entries) AND account_id = _ar AND lettering_code IS NULL;
    -- Lettrage du grand livre seulement s'il est exact (sinon : livre auxiliaire seul, à revoir).
    IF _debit > 0 AND _debit = _credit THEN
      UPDATE public.journal_lines SET lettering_code = _code
       WHERE entry_id = ANY(_entries) AND account_id = _ar AND lettering_code IS NULL;
      _gl := true;
    END IF;
  END IF;
  INSERT INTO public.ar_letterings (tenant_id, customer_id, invoice_id, code, gl_lettered)
  VALUES (_inv.tenant_id, _inv.customer_id, _invoice_id, _code, _gl);
  RETURN _code;
END; $function$;

-- Remboursement ------------------------------------------------------------------------------------------------
-- _amount = part du crédit remboursée, à sa valeur comptable ; la trésorerie sort le montant en devise au cours du remboursement.
DROP FUNCTION public.refund_customer_credit(text, uuid, numeric, date, text, text, uuid);
DROP FUNCTION qerp_module_internal.refund_customer_credit(text, uuid, numeric, date, text, text, uuid);
CREATE OR REPLACE FUNCTION qerp_module_internal.refund_customer_credit(_source_type text, _source_id uuid, _amount numeric, _refund_date date DEFAULT CURRENT_DATE, _payment_method text DEFAULT 'bank_transfer'::text, _reference text DEFAULT NULL::text, _bank_account_id uuid DEFAULT NULL::uuid, _exchange_rate numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _adv public.ar_customer_advances%ROWTYPE;
  _cn public.ar_credit_notes%ROWTYPE;
  _date date := COALESCE(_refund_date, CURRENT_DATE);
  _dispo numeric;
  _entry uuid;
  _id uuid := gen_random_uuid();
  _treso uuid;
  _cur text; _source_rate numeric; _rate numeric; _fx numeric; _cash numeric := _amount;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ar.refund') THEN
    RAISE EXCEPTION 'Droit insuffisant : rembourser un crédit client' USING ERRCODE = '42501';
  END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Le montant remboursé doit être positif' USING ERRCODE = 'QG012'; END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AR');
  _treso := public.resolve_treasury_account(_tenant, _bank_account_id, _payment_method);
  IF _source_type = 'advance' THEN
    SELECT * INTO _adv FROM public.ar_customer_advances WHERE id = _source_id AND tenant_id = _tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Acompte introuvable dans la société active' USING ERRCODE = 'QG012'; END IF;
    _dispo := _adv.amount - _adv.amount_applied - _adv.amount_refunded;
    IF _amount > _dispo THEN RAISE EXCEPTION 'Montant supérieur au disponible de l''acompte (%)', _dispo USING ERRCODE = 'QG012'; END IF;
    _cur := _adv.currency; _source_rate := _adv.exchange_rate;
    IF _cur IS NOT NULL THEN
      _fx := round(_amount / _source_rate, 2);
      _rate := qerp_module_internal.treasury_rate(_tenant, _cur, _date, _exchange_rate);
      _cash := round(_fx * _rate, 2);
    END IF;
    _entry := qerp_module_internal.post_customer_credit_entry(_tenant, _date, 'ar_refund', 'Remboursement de l''acompte ' || _adv.advance_number,
      public.require_posting_account(_tenant, 'CUSTOMER_ADVANCE', public.customer_account_set(_adv.customer_id)), _amount,
      public.treasury_gl_account(_tenant, _treso, _payment_method), _cash, _cur);
    UPDATE public.ar_customer_advances SET amount_refunded = amount_refunded + _amount WHERE id = _adv.id;
    PERFORM public.record_treasury_line(_tenant, _treso, _date, -_cash, 'refund', 'Remboursement de l''acompte ' || _adv.advance_number,
      NULLIF(btrim(_reference), ''), _entry, NULL, _fx_amount => -_fx, _fx_currency => _cur, _rate => _rate);
    INSERT INTO public.ar_customer_refunds (id, tenant_id, customer_id, source_type, advance_id, refund_date, amount,
                                           payment_method, reference, journal_entry_id, created_by)
    VALUES (_id, _tenant, _adv.customer_id, 'advance', _adv.id, _date, _amount, COALESCE(NULLIF(btrim(_payment_method), ''), 'bank_transfer'),
            NULLIF(btrim(_reference), ''), _entry, auth.uid());
  ELSIF _source_type = 'credit_note' THEN
    SELECT * INTO _cn FROM public.ar_credit_notes WHERE id = _source_id AND tenant_id = _tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Avoir introuvable dans la société active' USING ERRCODE = 'QG012'; END IF;
    _dispo := _cn.total - _cn.amount_allocated - _cn.amount_refunded;
    IF _amount > _dispo THEN RAISE EXCEPTION 'Montant supérieur au crédit disponible de l''avoir (%)', _dispo USING ERRCODE = 'QG012'; END IF;
    SELECT currency, exchange_rate INTO _cur, _source_rate FROM public.ar_invoices WHERE id = _cn.invoice_id;
    IF _cur IS NOT NULL THEN
      _fx := round(_amount / _source_rate, 2);
      _rate := qerp_module_internal.treasury_rate(_tenant, _cur, _date, _exchange_rate);
      _cash := round(_fx * _rate, 2);
    END IF;
    _entry := qerp_module_internal.post_customer_credit_entry(_tenant, _date, 'ar_refund', 'Remboursement de l''avoir ' || _cn.credit_note_number,
      public.require_posting_account(_tenant, 'AR_RECEIVABLE', public.customer_account_set(_cn.customer_id)), _amount,
      public.treasury_gl_account(_tenant, _treso, _payment_method), _cash, _cur);
    UPDATE public.ar_credit_notes SET amount_refunded = amount_refunded + _amount WHERE id = _cn.id;
    PERFORM public.record_treasury_line(_tenant, _treso, _date, -_cash, 'refund', 'Remboursement de l''avoir ' || _cn.credit_note_number,
      NULLIF(btrim(_reference), ''), _entry, NULL, _fx_amount => -_fx, _fx_currency => _cur, _rate => _rate);
    INSERT INTO public.ar_customer_refunds (id, tenant_id, customer_id, source_type, credit_note_id, refund_date, amount,
                                           payment_method, reference, journal_entry_id, created_by)
    VALUES (_id, _tenant, _cn.customer_id, 'credit_note', _cn.id, _date, _amount, COALESCE(NULLIF(btrim(_payment_method), ''), 'bank_transfer'),
            NULLIF(btrim(_reference), ''), _entry, auth.uid());
  ELSE
    RAISE EXCEPTION 'Source de crédit inconnue : %', _source_type USING ERRCODE = 'QG012';
  END IF;
  RETURN _id;
END; $function$;
CREATE OR REPLACE FUNCTION public.refund_customer_credit(_source_type text, _source_id uuid, _amount numeric, _refund_date date DEFAULT CURRENT_DATE, _payment_method text DEFAULT 'bank_transfer'::text, _reference text DEFAULT NULL::text, _bank_account_id uuid DEFAULT NULL::uuid, _exchange_rate numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AR'); RETURN qerp_module_internal.refund_customer_credit($1,$2,$3,$4,$5,$6,$7,$8); END;$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.refund_customer_credit(text, uuid, numeric, date, text, text, uuid, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.refund_customer_credit(text, uuid, numeric, date, text, text, uuid, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refund_customer_credit(text, uuid, numeric, date, text, text, uuid, numeric) TO authenticated;

-- Lectures -----------------------------------------------------------------------------------------------------
-- Le crédit consommé à une date est celui de la source, pas la part de facture soldée.
CREATE OR REPLACE FUNCTION public.ar_aging_at(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(kind text, document_id uuid, document_number text, customer_id uuid, customer_name text, document_date date, due_date date, total numeric, settled numeric, outstanding numeric, days_overdue integer, currency text, fx_total numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS MATERIALIZED (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  p AS MATERIALIZED (
    SELECT x.ar_invoice_id, x.source_credit_note_id, x.source_advance_id, x.amount, COALESCE(x.cash_amount, x.amount) AS consumed FROM public.payments x, t
     WHERE x.tenant_id = t.id AND x.payment_date <= _as_of AND x.payment_type IN ('ar_receipt', 'ar_credit', 'ar_advance')
  ),
  paid AS (SELECT p.ar_invoice_id AS id, sum(p.amount) AS amount FROM p WHERE p.ar_invoice_id IS NOT NULL GROUP BY 1),
  used AS (SELECT COALESCE(p.source_credit_note_id, p.source_advance_id) AS id, sum(p.consumed) AS amount FROM p
            WHERE COALESCE(p.source_credit_note_id, p.source_advance_id) IS NOT NULL GROUP BY 1),
  refunded AS (SELECT COALESCE(r.credit_note_id, r.advance_id) AS id, sum(r.amount) AS amount FROM public.ar_customer_refunds r, t
                WHERE r.tenant_id = t.id AND r.refund_date <= _as_of GROUP BY 1),
  d AS (
    SELECT 'invoice'::text AS kind, i.id, i.invoice_number AS number, i.customer_id, i.invoice_date AS ddate, i.due_date AS due,
           i.total, COALESCE(paid.amount, 0) AS settled, i.currency, i.fx_total
      FROM public.ar_invoices i JOIN t ON i.tenant_id = t.id LEFT JOIN paid ON paid.id = i.id
     WHERE i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= _as_of
    UNION ALL
    SELECT 'credit_note', c.id, c.credit_note_number, c.customer_id, c.credit_date, c.credit_date,
           -c.total, -(COALESCE(u.amount, 0) + COALESCE(r.amount, 0)), NULL, NULL
      FROM public.ar_credit_notes c JOIN t ON c.tenant_id = t.id LEFT JOIN used u ON u.id = c.id LEFT JOIN refunded r ON r.id = c.id
     WHERE c.credit_date <= _as_of
    UNION ALL
    SELECT 'advance', a.id, a.advance_number, a.customer_id, a.received_date, a.received_date,
           -a.amount, -(COALESCE(u.amount, 0) + COALESCE(r.amount, 0)), NULL, NULL
      FROM public.ar_customer_advances a JOIN t ON a.tenant_id = t.id LEFT JOIN used u ON u.id = a.id LEFT JOIN refunded r ON r.id = a.id
     WHERE a.received_date <= _as_of
  )
  SELECT d.kind, d.id, d.number, d.customer_id, c.name, d.ddate, d.due, d.total, d.settled, d.total - d.settled,
         CASE WHEN d.kind = 'invoice' THEN greatest(_as_of - d.due, 0) ELSE 0 END, d.currency, d.fx_total
    FROM d LEFT JOIN public.customers c ON c.id = d.customer_id
   WHERE d.total <> d.settled
$function$;
-- Corps de V812, pour les seules lignes des avoirs clients, des acomptes clients et des avances fournisseurs.
CREATE OR REPLACE FUNCTION public.gl_subledger_reconciliation_ledgers(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  s AS (SELECT * FROM public.gl_control_setting()),
  gl AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  pend AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status = 'pending' AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  r AS (
    SELECT 'AR'::text AS area, 'Clients : factures ouvertes − crédits non imputés / comptes clients'::text AS label,
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0) + COALESCE(ap.encaisse, 0)), 0) FROM public.ar_invoices i
        LEFT JOIN LATERAL (SELECT SUM(x.amount) AS encaisse FROM public.payments x WHERE x.ar_invoice_id = i.id AND x.payment_date > _as_of) ap ON true, t
        WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated - c.amount_refunded
             + COALESCE((SELECT SUM(COALESCE(x.cash_amount, x.amount)) FROM public.payments x WHERE x.source_credit_note_id = c.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ar_customer_refunds x WHERE x.credit_note_id = c.id AND x.refund_date > _as_of), 0)), 0) FROM public.ar_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of) AS subledger,
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS ledger,
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS pending,
      'Comptes du rôle « Compte clients » (défaut et jeux de comptes).'::text AS detail
    UNION ALL
    SELECT 'ADVANCES', 'Acomptes clients non imputés / comptes d''avances',
      (SELECT COALESCE(SUM(a.amount - a.amount_applied - a.amount_refunded
             + COALESCE((SELECT SUM(COALESCE(x.cash_amount, x.amount)) FROM public.payments x WHERE x.source_advance_id = a.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ar_customer_refunds x WHERE x.advance_id = a.id AND x.refund_date > _as_of), 0)), 0) FROM public.ar_customer_advances a, t
        WHERE a.tenant_id = t.id AND a.received_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      'Solde créditeur des comptes du rôle « Avances clients ».'
    UNION ALL
    SELECT 'AP', 'Fournisseurs : factures approuvées non payées − avoirs non imputés / comptes fournisseurs',
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0) + COALESCE(ap.paye, 0)), 0) FROM public.ap_invoices i
        LEFT JOIN LATERAL (SELECT SUM(x.amount) AS paye FROM public.payments x WHERE x.ap_invoice_id = i.id AND x.payment_date > _as_of) ap ON true, t
        WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated - c.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_ap_credit_note_id = c.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ap_supplier_refunds x WHERE x.credit_note_id = c.id AND x.refund_date > _as_of), 0)), 0) FROM public.ap_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      'Solde créditeur des comptes du rôle « Compte fournisseurs ».'
    UNION ALL
    SELECT 'AP_ADVANCES', 'Avances fournisseurs non imputées / comptes d''avances versées',
      (SELECT COALESCE(SUM(a.amount - a.amount_applied - a.amount_refunded
             + COALESCE((SELECT SUM(COALESCE(x.cash_amount, x.amount)) FROM public.payments x WHERE x.source_supplier_advance_id = a.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ap_supplier_refunds x WHERE x.advance_id = a.id AND x.refund_date > _as_of), 0)), 0)
         FROM public.ap_supplier_advances a, t WHERE a.tenant_id = t.id AND a.paid_date <= _as_of),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('SUPPLIER_ADVANCE'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('SUPPLIER_ADVANCE'))),
      'Solde débiteur des comptes du rôle « Avances fournisseurs ».'
    UNION ALL
    SELECT 'TRE', 'Trésorerie : ' || b.name || ' / compte ' || g.code,
      bs.solde, COALESCE((SELECT SUM(gl.solde) FROM gl WHERE gl.account_id = ANY (public.gl_accounts_with_predecessors(ARRAY[b.gl_account_id]))), 0),
      COALESCE((SELECT SUM(p.solde) FROM pend p WHERE p.account_id = ANY (public.gl_accounts_with_predecessors(ARRAY[b.gl_account_id]))), 0),
      CASE WHEN COALESCE(b.opening_balance, 0) <> 0
           THEN format('Solde du compte de trésorerie (dont solde d''ouverture %s, à comptabiliser par écriture d''à-nouveau si ce n''est pas fait).', b.opening_balance)
           ELSE 'Solde du compte de trésorerie et de son compte du plan, à la même date.' END
      FROM public.bank_accounts b JOIN public.gl_accounts g ON g.id = b.gl_account_id
      CROSS JOIN LATERAL (SELECT public.treasury_book_value_at(b.id, _as_of) AS solde) bs, t
     WHERE b.tenant_id = t.id AND (b.is_active OR bs.solde <> 0)
    UNION ALL
    SELECT 'STK', 'Stock : valeur comptable / comptes de stock et de stock en route',
      (SELECT COALESCE(SUM(v.stock_value), 0) FROM public.stock_account_values(_as_of) v),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))
          OR gl.account_id IN (SELECT public.posting_role_accounts('GOODS_IN_TRANSIT'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))
          OR p.account_id IN (SELECT public.posting_role_accounts('GOODS_IN_TRANSIT'))),
      CASE WHEN NOT perm.permanent
             THEN 'Inventaire intermittent : le compte de stock ne bouge qu''à l''inventaire, la comparaison n''a pas de sens.'
           ELSE 'Valeur des articles stockés à cette date ; grand livre : rôles « Stock » et « Stock en route ».'
             || COALESCE((SELECT ' Écart par compte : ' || string_agg(x.code || ' ' || round(x.difference, 2), ' ; ' ORDER BY x.code) || '.'
                            FROM public.stock_account_reconciliation(_as_of) x, s WHERE abs(x.difference) > s.subledger_tolerance), '') END
      FROM (SELECT public.stock_permanent_at(_as_of) AS permanent) perm
  )
  SELECT r.area, r.label, round(r.subledger, 2), round(r.ledger, 2), round(r.subledger - r.ledger, 2),
         CASE WHEN r.area = 'STK' AND NOT public.stock_permanent_at(_as_of) THEN 'info'
              -- Deux comptes de stock dont les écarts se compensent ne concordent pas.
              WHEN r.area = 'STK' AND EXISTS (SELECT 1 FROM public.stock_account_reconciliation(_as_of) x WHERE abs(x.difference) > s.subledger_tolerance)
                THEN 'warning'
              WHEN abs(round(r.subledger - r.ledger, 2)) <= s.subledger_tolerance THEN 'pass'
              WHEN r.pending <> 0 AND abs(round(r.subledger - r.ledger - r.pending, 2)) <= s.subledger_tolerance THEN 'pending'
              ELSE 'warning' END,
         r.detail || CASE WHEN r.pending <> 0 THEN format(' Dont %s en attente de transfert au grand livre.', round(r.pending, 2)) ELSE '' END
    FROM r, s, t
   WHERE NOT (('RECON_' || r.area) = ANY (s.disabled_checks))
$function$;
