-- V819 : crédits fournisseurs en devise (pendant fournisseur de V818) et date d'imputation des crédits clients.
-- 1. Surplus d'un avoir d'une facture en devise, imputé sur une facture de la même devise à un autre cours : la dette se solde au
--    cours de la facture, l'avoir se consomme au sien, la différence va en gain ou perte de change. Jusqu'ici 1 000 USD d'avoir
--    à 600 laissaient 50 000 XOF dus sur une facture de 1 000 USD à 650.
-- 2. Remboursement d'une avance ou d'un avoir en devise : la trésorerie reçoit la devise au cours du remboursement (saisi, sinon
--    celui du jour), la différence va au change. Jusqu'ici une avance de 1 000 USD à 600 rendue à 620,5 entrait pour 966,96 USD.
-- 3. Un crédit client ne s'impute plus avant la date de l'acompte ou de l'avoir, comme un crédit fournisseur.
-- Comme en V818, payments.cash_amount porte ce que l'imputation consomme sur sa source quand il diffère de la part soldée.
-- Sans devise, à cours égal ou entre devises différentes : écritures et montants inchangés.

CREATE OR REPLACE FUNCTION public.payment_currency()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _number text; _cur text; _irate numeric; _total numeric; _paid numeric; _out numeric; _fx_out numeric;
BEGIN
  IF NEW.reversal_of IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.payment_type IN ('ar_advance', 'ar_credit', 'ap_advance', 'ap_credit') AND NEW.cash_amount IS NOT NULL THEN RETURN NEW; END IF;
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

-- _amount = part de l'avoir consommée, à sa valeur comptable.
CREATE OR REPLACE FUNCTION qerp_module_internal.apply_supplier_credit_note(_invoice_id uuid, _credit_note_id uuid, _amount numeric, _apply_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _inv public.ap_invoices%ROWTYPE;
  _cn public.ap_credit_notes%ROWTYPE;
  _date date := COALESCE(_apply_date, CURRENT_DATE);
  _free numeric;
  _pay uuid := gen_random_uuid();
  _entry uuid; _ap uuid;
  _cur text; _rate numeric; _fx numeric; _reste numeric; _fx_reste numeric; _solde numeric := _amount; _ecart boolean;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ap.pay') THEN
    RAISE EXCEPTION 'Droit insuffisant : payer les fournisseurs' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture introuvable dans la société active' USING ERRCODE = 'QG014'; END IF;
  IF _inv.approval_status IS DISTINCT FROM 'approved' OR _inv.status NOT IN ('open', 'partially_paid', 'overdue') THEN
    RAISE EXCEPTION 'La facture % n''est pas approuvée et ouverte (statut %)', _inv.invoice_number, _inv.status USING ERRCODE = 'QG014';
  END IF;
  SELECT * INTO _cn FROM public.ap_credit_notes WHERE id = _credit_note_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avoir introuvable dans la société active' USING ERRCODE = 'QG014'; END IF;
  IF _cn.supplier_id <> _inv.supplier_id THEN RAISE EXCEPTION 'L''avoir appartient à un autre fournisseur' USING ERRCODE = 'QG014'; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Le montant imputé doit être positif' USING ERRCODE = 'QG014'; END IF;
  _free := _cn.total - _cn.amount_allocated - _cn.amount_refunded;
  IF _amount > _free THEN RAISE EXCEPTION 'Montant supérieur au crédit disponible de l''avoir (%)', _free USING ERRCODE = 'QG014'; END IF;
  _reste := _inv.total - _inv.amount_paid;
  -- Un avoir est au cours de la facture qu'il corrige ; sans facture d'origine, il est dans la devise de la société.
  SELECT currency, exchange_rate INTO _cur, _rate FROM public.ap_invoices WHERE id = _cn.invoice_id;
  IF _cur IS NOT NULL AND _cur = _inv.currency AND _rate <> _inv.exchange_rate THEN
    _fx := round(_amount / _rate, 2);
    _fx_reste := round(_reste / _inv.exchange_rate, 2);
    IF _fx > _fx_reste THEN
      RAISE EXCEPTION 'Montant (% %) supérieur au reste dû de la facture (% %)', _fx, _cur, _fx_reste, _cur USING ERRCODE = 'QG014';
    END IF;
    _solde := CASE WHEN _fx = _fx_reste THEN _reste ELSE least(round(_fx * _inv.exchange_rate, 2), _reste) END;
    IF _solde <= 0 THEN RAISE EXCEPTION 'Le montant imputé doit être positif' USING ERRCODE = 'QG014'; END IF;
  ELSIF _amount > _reste THEN
    RAISE EXCEPTION 'Montant (%) supérieur au reste dû de la facture (%)', _amount, _reste USING ERRCODE = 'QG014';
  END IF;
  _ecart := _solde <> _amount;
  IF _date < _cn.credit_date THEN
    RAISE EXCEPTION 'L''imputation (%) ne peut pas précéder l''avoir % (%)', to_char(_date, 'DD/MM/YYYY'), _cn.credit_note_number,
      to_char(_cn.credit_date, 'DD/MM/YYYY') USING ERRCODE = 'QG014';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AP');
  -- L'avoir a déjà débité le compte fournisseurs : l'imputation ne passe pas d'écriture, sauf l'écart de change qui reste sur ce compte.
  _entry := _cn.journal_entry_id;
  IF _ecart THEN
    _ap := public.require_posting_account(_tenant, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id));
    _entry := qerp_module_internal.post_customer_credit_entry(_tenant, _date, 'ap_advance_application',
      'Écart de change, imputation de l''avoir ' || _cn.credit_note_number || ' sur ' || _inv.invoice_number,
      CASE WHEN _solde > _amount THEN _ap END, greatest(_solde - _amount, 0),
      CASE WHEN _amount > _solde THEN _ap END, greatest(_amount - _solde, 0), _cur);
  END IF;
  UPDATE public.ap_credit_notes SET amount_allocated = amount_allocated + _amount WHERE id = _cn.id;
  INSERT INTO public.payments (id, tenant_id, payment_type, ap_invoice_id, amount, payment_date, payment_method, reference,
                               journal_entry_id, created_by, source_ap_credit_note_id, currency, fx_amount, exchange_rate, cash_amount)
  VALUES (_pay, _tenant, 'ap_credit', _invoice_id, _solde, _date, 'credit_note', _cn.credit_note_number, _entry, auth.uid(), _cn.id,
          CASE WHEN _ecart THEN _cur END, CASE WHEN _ecart THEN _fx END, CASE WHEN _ecart THEN _rate END, CASE WHEN _ecart THEN _amount END);
  RETURN _pay;
END $function$;
-- L'écart de change d'un avoir entièrement imputé se lettre avec lui.
CREATE OR REPLACE FUNCTION public.letter_ap_invoice(_invoice_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _inv public.ap_invoices%ROWTYPE;
  _ap uuid;
  _entries uuid[];
  _lines uuid[];
  _debit numeric; _credit numeric; _date date;
  _n integer; _code text;
  _id uuid;
BEGIN
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice_id;
  IF NOT FOUND OR _inv.status <> 'paid' OR _inv.opening_batch_id IS NOT NULL OR _inv.journal_entry_id IS NULL
     OR EXISTS (SELECT 1 FROM public.gl_letterings WHERE ap_invoice_id = _invoice_id AND ended_on IS NULL) THEN
    RETURN NULL;
  END IF;

  -- Écritures de la facture : elle-même, ses règlements (annulations comprises), ses imputations d'avance, et
  -- l'avoir s'il est entièrement imputé sur cette seule facture.
  SELECT array_agg(DISTINCT e) INTO _entries FROM (
    SELECT _inv.journal_entry_id AS e
    UNION ALL SELECT p.journal_entry_id FROM public.payments p
     WHERE p.ap_invoice_id = _invoice_id AND p.payment_type IN ('ap_payment', 'ap_advance') AND p.journal_entry_id IS NOT NULL
    UNION ALL SELECT v.entry FROM public.payments p JOIN public.ap_credit_notes c ON c.id = p.source_ap_credit_note_id
     CROSS JOIN LATERAL (VALUES (c.journal_entry_id), (p.journal_entry_id)) AS v(entry)
     WHERE p.ap_invoice_id = _invoice_id AND p.payment_type = 'ap_credit' AND c.amount_allocated = c.total
       AND NOT EXISTS (SELECT 1 FROM public.payments q WHERE q.source_ap_credit_note_id = c.id AND q.ap_invoice_id <> _invoice_id)
  ) x WHERE e IS NOT NULL;

  _ap := public.posting_account_for(_inv.tenant_id, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id));
  IF _ap IS NULL OR _entries IS NULL THEN RETURN NULL; END IF;

  SELECT array_agg(l.id), coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0), max(e.entry_date)
    INTO _lines, _debit, _credit, _date
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE l.entry_id = ANY(_entries) AND l.account_id = _ap AND l.lettering_code IS NULL
     AND e.tenant_id = _inv.tenant_id AND e.status IN ('posted', 'reversed');
  -- Exact seulement : un écart (écriture manquante, ligne déjà lettrée à la main) reste au comptable.
  IF _credit = 0 OR _debit <> _credit THEN RETURN NULL; END IF;

  INSERT INTO public.ar_lettering_counters (tenant_id) VALUES (_inv.tenant_id) ON CONFLICT DO NOTHING;
  UPDATE public.ar_lettering_counters SET next_number = next_number + 1 WHERE tenant_id = _inv.tenant_id
  RETURNING next_number - 1 INTO _n;
  _code := public.lettering_code_of(_n);

  INSERT INTO public.gl_letterings (tenant_id, account_id, code, kind, source, lettered_on, debit_total, credit_total, note, created_by, ap_invoice_id)
  VALUES (_inv.tenant_id, _ap, _code, 'full', 'ap_auto', _date, _debit, _credit,
          'Facture fournisseur ' || _inv.invoice_number || ' soldée', auth.uid(), _invoice_id)
  RETURNING id INTO _id;
  INSERT INTO public.gl_lettering_lines (lettering_id, line_id, tenant_id) SELECT _id, x, _inv.tenant_id FROM unnest(_lines) x;
  UPDATE public.journal_lines SET lettering_code = _code WHERE id = ANY(_lines);
  RETURN _code;
END $function$;

-- Remboursement : _amount = part du crédit rendue, à sa valeur comptable ; la trésorerie reçoit la devise au cours du remboursement.
DROP FUNCTION public.refund_supplier_credit(text, uuid, numeric, date, text, text, uuid);
DROP FUNCTION qerp_module_internal.refund_supplier_credit(text, uuid, numeric, date, text, text, uuid);
CREATE OR REPLACE FUNCTION qerp_module_internal.refund_supplier_credit(_source_type text, _source_id uuid, _amount numeric, _refund_date date, _payment_method text, _reference text, _bank_account_id uuid, _exchange_rate numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _date date := COALESCE(_refund_date, CURRENT_DATE);
  _supplier uuid; _number text; _free numeric; _since date; _role text; _label text;
  _entry uuid; _treasury uuid; _id uuid := gen_random_uuid();
  _cur text; _source_rate numeric; _rate numeric; _fx numeric; _cash numeric := _amount;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ap.refund') THEN
    RAISE EXCEPTION 'Droit insuffisant : enregistrer le remboursement d''un crédit fournisseur' USING ERRCODE = '42501';
  END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Le montant remboursé doit être positif' USING ERRCODE = 'QG014'; END IF;
  IF _source_type = 'advance' THEN
    SELECT supplier_id, advance_number, amount - amount_applied - amount_refunded, paid_date, 'SUPPLIER_ADVANCE', 'Remboursement de l''avance ' || advance_number, currency, exchange_rate
      INTO _supplier, _number, _free, _since, _role, _label, _cur, _source_rate
      FROM public.ap_supplier_advances WHERE id = _source_id AND tenant_id = _tenant FOR UPDATE;
  ELSIF _source_type = 'credit_note' THEN
    SELECT supplier_id, credit_note_number, total - amount_allocated - amount_refunded, credit_date, 'AP_PAYABLE', 'Remboursement de l''avoir ' || credit_note_number
      INTO _supplier, _number, _free, _since, _role, _label
      FROM public.ap_credit_notes WHERE id = _source_id AND tenant_id = _tenant FOR UPDATE;
    SELECT i.currency, i.exchange_rate INTO _cur, _source_rate FROM public.ap_credit_notes c JOIN public.ap_invoices i ON i.id = c.invoice_id
     WHERE c.id = _source_id AND c.tenant_id = _tenant;
  ELSE
    RAISE EXCEPTION 'Source de crédit inconnue : %', _source_type USING ERRCODE = 'QG014';
  END IF;
  IF _number IS NULL THEN RAISE EXCEPTION 'Crédit introuvable dans la société active' USING ERRCODE = 'QG014'; END IF;
  IF _amount > _free THEN RAISE EXCEPTION 'Montant supérieur au crédit disponible de % (%)', _number, _free USING ERRCODE = 'QG014'; END IF;
  IF _date < _since THEN
    RAISE EXCEPTION 'Le remboursement (%) ne peut pas précéder % (%)', to_char(_date, 'DD/MM/YYYY'), _number, to_char(_since, 'DD/MM/YYYY') USING ERRCODE = 'QG014';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AP');
  _treasury := public.resolve_treasury_account(_tenant, _bank_account_id, _payment_method);
  IF _cur IS NOT NULL THEN
    _fx := round(_amount / _source_rate, 2);
    _rate := qerp_module_internal.treasury_rate(_tenant, _cur, _date, _exchange_rate);
    _cash := round(_fx * _rate, 2);
  END IF;
  _entry := qerp_module_internal.post_customer_credit_entry(_tenant, _date, 'ap_refund', _label,
    public.treasury_gl_account(_tenant, _treasury, _payment_method), _cash,
    public.require_posting_account(_tenant, _role, public.supplier_account_set(_supplier)), _amount, _cur);
  IF _source_type = 'advance' THEN
    UPDATE public.ap_supplier_advances SET amount_refunded = amount_refunded + _amount WHERE id = _source_id;
  ELSE
    UPDATE public.ap_credit_notes SET amount_refunded = amount_refunded + _amount WHERE id = _source_id;
  END IF;
  PERFORM public.record_treasury_line(_tenant, _treasury, _date, _cash, 'refund', _label, NULLIF(btrim(_reference), ''), _entry, NULL,
    _fx_amount => _fx, _fx_currency => _cur, _rate => _rate);
  INSERT INTO public.ap_supplier_refunds (id, tenant_id, supplier_id, source_type, advance_id, credit_note_id, refund_date, amount, payment_method, reference, journal_entry_id, created_by)
  VALUES (_id, _tenant, _supplier, _source_type, CASE WHEN _source_type = 'advance' THEN _source_id END, CASE WHEN _source_type = 'credit_note' THEN _source_id END,
          _date, _amount, COALESCE(NULLIF(btrim(_payment_method), ''), 'bank_transfer'), NULLIF(btrim(_reference), ''), _entry, auth.uid());
  RETURN _id;
END $function$;
CREATE OR REPLACE FUNCTION public.refund_supplier_credit(_source_type text, _source_id uuid, _amount numeric, _refund_date date DEFAULT CURRENT_DATE, _payment_method text DEFAULT 'bank_transfer'::text, _reference text DEFAULT NULL::text, _bank_account_id uuid DEFAULT NULL::uuid, _exchange_rate numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AP'); RETURN qerp_module_internal.refund_supplier_credit($1,$2,$3,$4,$5,$6,$7,$8); END;$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.refund_supplier_credit(text, uuid, numeric, date, text, text, uuid, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.refund_supplier_credit(text, uuid, numeric, date, text, text, uuid, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refund_supplier_credit(text, uuid, numeric, date, text, text, uuid, numeric) TO authenticated;

-- Lectures : le crédit consommé à une date est celui de l'avoir, pas la part de facture soldée.
CREATE OR REPLACE FUNCTION public.ap_aging_at(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(kind text, document_id uuid, document_number text, supplier_id uuid, supplier_name text, document_date date, due_date date, total numeric, settled numeric, outstanding numeric, days_overdue integer, currency text, fx_total numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  paid AS (
    SELECT p.ap_invoice_id AS invoice_id, sum(p.amount) AS amount
      FROM public.payments p, t
     WHERE p.tenant_id = t.id AND p.ap_invoice_id IS NOT NULL
       AND p.payment_type IN ('ap_payment', 'ap_credit', 'ap_advance') AND p.payment_date <= _as_of
     GROUP BY p.ap_invoice_id
  ),
  allocated AS (
    SELECT p.source_ap_credit_note_id AS credit_note_id, sum(COALESCE(p.cash_amount, p.amount)) AS amount
      FROM public.payments p, t
     WHERE p.tenant_id = t.id AND p.source_ap_credit_note_id IS NOT NULL
       AND p.payment_type = 'ap_credit' AND p.payment_date <= _as_of
     GROUP BY p.source_ap_credit_note_id
  ),
  refunded AS (
    SELECT r.credit_note_id, sum(r.amount) AS amount FROM public.ap_supplier_refunds r, t
     WHERE r.tenant_id = t.id AND r.credit_note_id IS NOT NULL AND r.refund_date <= _as_of GROUP BY r.credit_note_id
  )
  SELECT 'invoice'::text, i.id, i.invoice_number, i.supplier_id, s.name, i.invoice_date, coalesce(n.due_date, i.due_date),
         coalesce(n.amount, i.total), p2.settled, coalesce(n.amount, i.total) - p2.settled,
         greatest(_as_of - coalesce(n.due_date, i.due_date), 0), i.currency,
         CASE WHEN n.invoice_id IS NULL THEN i.fx_total ELSE round(i.fx_total * n.amount / nullif(i.total, 0), 2) END
    FROM public.ap_invoices i
    JOIN t ON i.tenant_id = t.id
    LEFT JOIN public.suppliers s ON s.id = i.supplier_id
    LEFT JOIN paid pd ON pd.invoice_id = i.id
    LEFT JOIN public.ap_invoice_installments n ON n.invoice_id = i.id
    CROSS JOIN LATERAL (SELECT CASE WHEN n.invoice_id IS NULL THEN coalesce(pd.amount, 0)
                                    ELSE least(n.amount, greatest(coalesce(pd.amount, 0) - n.amount_before, 0)) END AS settled) p2
   WHERE i.approval_status = 'approved' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of
     AND coalesce(n.amount, i.total) - p2.settled <> 0
  UNION ALL
  SELECT 'credit_note'::text, c.id, c.credit_note_number, c.supplier_id, s.name, c.credit_date, c.credit_date,
         -c.total, -coalesce(a.amount, 0) - coalesce(rf.amount, 0), -(c.total - coalesce(a.amount, 0) - coalesce(rf.amount, 0)),
         0, NULL::text, NULL::numeric
    FROM public.ap_credit_notes c
    JOIN t ON c.tenant_id = t.id
    LEFT JOIN public.suppliers s ON s.id = c.supplier_id
    LEFT JOIN allocated a ON a.credit_note_id = c.id
    LEFT JOIN refunded rf ON rf.credit_note_id = c.id
   WHERE c.credit_date <= _as_of AND c.total - coalesce(a.amount, 0) - coalesce(rf.amount, 0) <> 0
$function$;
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
             + COALESCE((SELECT SUM(COALESCE(x.cash_amount, x.amount)) FROM public.payments x WHERE x.source_ap_credit_note_id = c.id AND x.payment_date > _as_of), 0)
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

-- Un crédit client ne s'impute pas avant d'exister.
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
    IF _date < _adv.received_date THEN
      RAISE EXCEPTION 'L''imputation (%) ne peut pas précéder l''acompte % (%)', to_char(_date, 'DD/MM/YYYY'), _adv.advance_number,
        to_char(_adv.received_date, 'DD/MM/YYYY') USING ERRCODE = 'QG012';
    END IF;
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
    IF _date < _cn.credit_date THEN
      RAISE EXCEPTION 'L''imputation (%) ne peut pas précéder l''avoir % (%)', to_char(_date, 'DD/MM/YYYY'), _cn.credit_note_number,
        to_char(_cn.credit_date, 'DD/MM/YYYY') USING ERRCODE = 'QG012';
    END IF;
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

-- Ni remboursé avant d'exister.
SELECT qerp_module_internal.patch_function('qerp_module_internal.refund_customer_credit(text, uuid, numeric, date, text, text, uuid, numeric)'::regprocedure,
  $a$IF _amount > _dispo THEN RAISE EXCEPTION 'Montant supérieur au disponible de l''acompte (%)', _dispo USING ERRCODE = 'QG012'; END IF;$a$,
  $b$IF _amount > _dispo THEN RAISE EXCEPTION 'Montant supérieur au disponible de l''acompte (%)', _dispo USING ERRCODE = 'QG012'; END IF;
    IF _date < _adv.received_date THEN
      RAISE EXCEPTION 'Le remboursement (%) ne peut pas précéder l''acompte % (%)', to_char(_date, 'DD/MM/YYYY'), _adv.advance_number,
        to_char(_adv.received_date, 'DD/MM/YYYY') USING ERRCODE = 'QG012';
    END IF;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.refund_customer_credit(text, uuid, numeric, date, text, text, uuid, numeric)'::regprocedure,
  $a$IF _amount > _dispo THEN RAISE EXCEPTION 'Montant supérieur au crédit disponible de l''avoir (%)', _dispo USING ERRCODE = 'QG012'; END IF;$a$,
  $b$IF _amount > _dispo THEN RAISE EXCEPTION 'Montant supérieur au crédit disponible de l''avoir (%)', _dispo USING ERRCODE = 'QG012'; END IF;
    IF _date < _cn.credit_date THEN
      RAISE EXCEPTION 'Le remboursement (%) ne peut pas précéder l''avoir % (%)', to_char(_date, 'DD/MM/YYYY'), _cn.credit_note_number,
        to_char(_cn.credit_date, 'DD/MM/YYYY') USING ERRCODE = 'QG012';
    END IF;$b$);
