-- V813 : audit Ventes et clients. Corrections sans nouvelle table ni nouveau droit.
-- V-01 relances : le libellé d'origine du niveau (« Rappel amiable ») partait comme message entier. Il devient vide, donc le
--      message standard s'applique. Un texte saisi par une société n'est pas touché.
-- V-02 relances : le solde d'une facture en devise s'annonce dans cette devise.
-- V-03 avoirs partiels : prorata des montants de la ligne facturée, et le dernier avoir prend le reste exact.
-- V-04 cours d'une facture : un cours recalculé par la base (date changée) reconvertit les lignes et l'en-tête, émission comprise.
-- V-13 facture de total nul : soldée dès l'émission (rien à encaisser).
-- V-16 journaux des rôles : écrits par les fonctions de la base seulement.

-- V-01
CREATE OR REPLACE FUNCTION public.seed_ar_defaults()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.ar_payment_terms (tenant_id, code, label, days, discount_percent) VALUES
    (NEW.id, 'NET30', 'Net à 30 jours', 30, 0),
    (NEW.id, 'NET60', 'Net à 60 jours', 60, 0),
    (NEW.id, 'COMPTANT', 'Comptant à la livraison', 0, 0)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.ar_numbering_series (tenant_id, doc_type, prefix, format) VALUES
    (NEW.id, 'invoice', 'INV-', 'INV-YYYY-####'),
    (NEW.id, 'credit_note', 'CN-', 'CN-YYYY-####'),
    (NEW.id, 'receipt', 'REC-', 'REC-YYYY-####'),
    (NEW.id, 'adjustment', 'ADJ-', 'ADJ-YYYY-####')
  ON CONFLICT DO NOTHING;

  -- Niveaux de relance proposés, sans frais : les frais éventuels relèvent des conditions de la société.
  -- Modèle vide = message standard de la base (V813) : le modèle est le texte entier du message, pas un titre.
  INSERT INTO public.ar_dunning_rules (tenant_id, level, days_overdue, action, fee_amount, template) VALUES
    (NEW.id, 1, 7, 'Rappel par e-mail', 0, NULL),
    (NEW.id, 2, 30, 'Lettre de relance', 0, NULL),
    (NEW.id, 3, 60, 'Appel et lettre', 0, NULL),
    (NEW.id, 4, 90, 'Mise en demeure', 0, NULL)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.ar_general_settings (tenant_id) VALUES (NEW.id)
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END; $function$;
UPDATE public.ar_dunning_rules SET template = NULL
 WHERE template IN ('Rappel amiable', 'Première relance', 'Dernière relance', 'Mise en demeure',
                    'Friendly reminder', 'First notice', 'Final notice', 'Legal warning');

-- V-02
CREATE OR REPLACE FUNCTION public.ar_dunning_candidates()
 RETURNS TABLE(invoice_id uuid, invoice_number text, customer_id uuid, customer_name text, recipient text, due_date date, balance numeric, currency text, days_overdue integer, rule_id uuid, rule_level integer, action text, subject text, message text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'ar.invoice') THEN
    RAISE EXCEPTION 'Droit de consulter les relances requis' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH eligible AS (
    SELECT i.id AS invoice_id, i.invoice_number, c.id AS customer_id, c.name AS customer_name,
      c.email AS recipient, i.due_date, (CASE WHEN i.currency IS NULL THEN i.total-i.amount_paid ELSE public.ar_invoice_fx_outstanding(i.id) END)::numeric AS balance,
      COALESCE(i.currency,t.currency) AS currency, (CURRENT_DATE-i.due_date)::integer AS days_overdue,
      r.id AS rule_id, r.level AS rule_level, r.action, COALESCE(NULLIF(btrim(r.template),''),
        'Bonjour {{customer_name}}, la facture {{invoice_number}} arrivée à échéance le {{due_date}} présente un solde de {{balance}} {{currency}} depuis {{days_overdue}} jour(s). Merci de procéder à son règlement.') AS body,
      row_number() OVER (PARTITION BY i.id ORDER BY r.level) AS rn
    FROM public.ar_invoices i
    JOIN public.customers c ON c.id=i.customer_id AND c.tenant_id=i.tenant_id
    JOIN public.tenants t ON t.id=i.tenant_id
    JOIN public.ar_dunning_rules r ON r.tenant_id=i.tenant_id AND r.is_active AND r.days_overdue <= CURRENT_DATE-i.due_date
      AND (r.action ILIKE '%email%' OR r.action ILIKE '%e-mail%' OR r.action ILIKE '%courriel%')
    WHERE i.tenant_id=_tenant AND i.status IN ('sent','open','posted','partial','partially_paid','overdue')
      AND i.due_date <= CURRENT_DATE AND i.total-i.amount_paid > 0
      AND c.email IS NOT NULL AND btrim(c.email) <> ''
      AND NOT EXISTS (SELECT 1 FROM public.ar_dunning_events e WHERE e.tenant_id=i.tenant_id AND e.invoice_id=i.id AND e.rule_id=r.id)
  )
  SELECT e.invoice_id,e.invoice_number,e.customer_id,e.customer_name,e.recipient,e.due_date,e.balance,e.currency,
    e.days_overdue,e.rule_id,e.rule_level,e.action,
    ('Relance client - niveau '||e.rule_level)::text,
    replace(replace(replace(replace(replace(replace(replace(e.body,
      '{{customer_name}}',e.customer_name), '{{invoice_number}}',e.invoice_number), '{{due_date}}',to_char(e.due_date,'DD/MM/YYYY')),
      '{{balance}}',to_char(e.balance,'FM999999999999990D00')), '{{currency}}',e.currency),
      '{{days_overdue}}',e.days_overdue::text), '{{company_name}}', (SELECT name FROM public.tenants WHERE id=_tenant))
  FROM eligible e WHERE e.rn=1 ORDER BY e.due_date, e.invoice_number;
END $function$;

-- V-03
CREATE OR REPLACE FUNCTION qerp_module_internal.create_ar_credit_note(_invoice_id uuid, _reason text, _credit_date date DEFAULT CURRENT_DATE, _lines jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _inv public.ar_invoices%ROWTYPE;
  _id uuid := gen_random_uuid();
  _date date := COALESCE(_credit_date, CURRENT_DATE);
  _has_lines boolean;
  _line jsonb;
  _il public.ar_invoice_lines%ROWTYPE;
  _qty numeric; _credited numeric; _credited_net numeric; _credited_tax numeric; _net numeric; _tax numeric;
  _n integer := 0;
  _sub numeric; _vat_total numeric; _total numeric;
  _already numeric;
  _number text;
  _ar uuid; _rev uuid; _vat uuid;
  _entry uuid; _jl uuid;
  _g record;
  _alloc numeric;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ar.credit_note') THEN
    RAISE EXCEPTION 'Droit insuffisant : émettre un avoir client' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(btrim(_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Motif de l''avoir obligatoire' USING ERRCODE = 'QG011';
  END IF;
  SELECT * INTO _inv FROM public.ar_invoices WHERE id = _invoice_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture introuvable dans la société active' USING ERRCODE = 'QG011'; END IF;
  IF _inv.status IN ('draft', 'cancelled') THEN
    RAISE EXCEPTION 'Seule une facture émise se corrige par un avoir (un brouillon se modifie ou se supprime)'
      USING ERRCODE = 'QG011';
  END IF;
  IF _date < _inv.invoice_date THEN
    RAISE EXCEPTION 'L''avoir ne peut pas précéder la facture (%)', _inv.invoice_date USING ERRCODE = 'QG011';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AR');

  SELECT COALESCE(SUM(total), 0) INTO _already FROM public.ar_credit_notes WHERE invoice_id = _invoice_id;
  _has_lines := EXISTS (SELECT 1 FROM public.ar_invoice_lines WHERE invoice_id = _invoice_id);

  INSERT INTO public.ar_credit_notes (id, tenant_id, credit_note_number, invoice_id, customer_id, credit_date, reason, created_by)
  VALUES (_id, _tenant, 'AV-PROVISOIRE-' || _id::text, _invoice_id, _inv.customer_id, _date, btrim(_reason), auth.uid());

  IF _has_lines THEN
    -- Sans liste : tout ce qui reste à créditer, ligne par ligne.
    IF _lines IS NULL THEN
      SELECT jsonb_agg(jsonb_build_object('invoice_line_id', l.id, 'quantity', l.quantity - COALESCE(c.q, 0)) ORDER BY l.line_no)
        INTO _lines
        FROM public.ar_invoice_lines l
        LEFT JOIN (SELECT invoice_line_id, SUM(quantity) q FROM public.ar_credit_note_lines GROUP BY 1) c ON c.invoice_line_id = l.id
       WHERE l.invoice_id = _invoice_id AND l.quantity - COALESCE(c.q, 0) > 0;
    END IF;
    IF _lines IS NULL OR jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) = 0 THEN
      RAISE EXCEPTION 'Rien à créditer sur cette facture' USING ERRCODE = 'QG011';
    END IF;
    FOR _line IN SELECT value FROM jsonb_array_elements(_lines) WITH ORDINALITY AS t(value, k) ORDER BY k LOOP
      SELECT * INTO _il FROM public.ar_invoice_lines
       WHERE id = NULLIF(_line->>'invoice_line_id', '')::uuid AND invoice_id = _invoice_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'La ligne ne fait pas partie de cette facture' USING ERRCODE = 'QG011'; END IF;
      _qty := NULLIF(_line->>'quantity', '')::numeric;
      IF _qty IS NULL OR _qty <= 0 THEN
        RAISE EXCEPTION 'La quantité créditée doit être positive (%)', _il.description USING ERRCODE = 'QG011';
      END IF;
      SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(net_amount), 0), COALESCE(SUM(tax_amount), 0) INTO _credited, _credited_net, _credited_tax
        FROM public.ar_credit_note_lines WHERE invoice_line_id = _il.id;
      IF _credited + _qty > _il.quantity THEN
        RAISE EXCEPTION 'Quantité supérieure au facturé non encore crédité pour « % » (reste %)', _il.description,
          _il.quantity - _credited USING ERRCODE = 'QG011';
      END IF;
      -- Prorata des montants facturés ; l'avoir qui termine la ligne prend le reste exact (V813) : le prix unitaire
      -- d'une facture en devise est arrondi, le multiplier par la quantité ne redonne pas le montant facturé.
      IF _credited + _qty = _il.quantity THEN
        _net := _il.net_amount - _credited_net; _tax := _il.tax_amount - _credited_tax;
      ELSE
        _net := ROUND(_il.net_amount * _qty / _il.quantity, 2);
        _tax := ROUND(_il.tax_amount * _qty / _il.quantity, 2);
      END IF;
      _n := _n + 1;
      INSERT INTO public.ar_credit_note_lines (tenant_id, credit_note_id, line_no, invoice_line_id, description, quantity,
                                              unit_price, discount_pct, tax_code_id, revenue_account_id, net_amount, tax_amount)
      VALUES (_tenant, _id, _n, _il.id, _il.description, _qty, _il.unit_price, _il.discount_pct, _il.tax_code_id,
              _il.revenue_account_id, _net, _tax);
    END LOOP;
  ELSE
    -- Facture d'en-tête : avoir total uniquement.
    IF _lines IS NOT NULL THEN
      RAISE EXCEPTION 'Facture sans lignes : seul un avoir total est possible' USING ERRCODE = 'QG011';
    END IF;
    IF _already > 0 THEN
      RAISE EXCEPTION 'Cette facture a déjà été créditée' USING ERRCODE = 'QG011';
    END IF;
    INSERT INTO public.ar_credit_note_lines (tenant_id, credit_note_id, line_no, description, quantity, unit_price,
                                            net_amount, tax_amount)
    VALUES (_tenant, _id, 1, 'Annulation de la facture ' || _inv.invoice_number, 1, _inv.subtotal, _inv.subtotal, _inv.tax_amount);
  END IF;

  SELECT COALESCE(SUM(net_amount), 0), COALESCE(SUM(tax_amount), 0) INTO _sub, _vat_total
    FROM public.ar_credit_note_lines WHERE credit_note_id = _id;
  _total := _sub + _vat_total;
  IF _total <= 0 THEN RAISE EXCEPTION 'Avoir de montant nul' USING ERRCODE = 'QG011'; END IF;
  IF _already + _total > _inv.total THEN
    RAISE EXCEPTION 'Le total des avoirs (%) dépasserait la facture (%)', _already + _total, _inv.total USING ERRCODE = 'QG011';
  END IF;

  -- Numéro légal (série « credit_note », créée par défaut si la société n'en a pas).
  INSERT INTO public.ar_numbering_series (tenant_id, doc_type, prefix, format, next_number, reset_frequency)
  SELECT _tenant, 'credit_note', 'AV-', 'AV-YYYY-####', 1, 'yearly'
   WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series WHERE tenant_id = _tenant AND doc_type = 'credit_note');
  _number := public.next_document_number(_tenant, 'credit_note', _date);

  -- Écriture miroir de la facture.
  _ar := public.posting_account_for(_tenant, 'AR_RECEIVABLE', public.customer_account_set(_inv.customer_id));
  _rev := public.posting_account_for(_tenant, 'SALES_REVENUE', public.customer_account_set(_inv.customer_id));
  _vat := public.posting_account(_tenant, 'VAT_OUTPUT');
  IF _ar IS NULL
     OR (_rev IS NULL AND EXISTS (SELECT 1 FROM public.ar_credit_note_lines WHERE credit_note_id = _id AND revenue_account_id IS NULL))
     OR (_vat IS NULL AND EXISTS (SELECT 1 FROM public.ar_credit_note_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
                                  WHERE l.credit_note_id = _id AND l.tax_amount > 0 AND t.gl_account_id IS NULL)) THEN
    RAISE EXCEPTION 'Paramétrage comptable incomplet : l''avoir ne peut pas être comptabilisé' USING ERRCODE = 'QG001',
      HINT = 'Associer un compte aux rôles Clients, Ventes et TVA collectée dans le paramétrage comptable.';
  END IF;
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-AV-' || to_char(now(), 'YYYYMMDD') || '-' || substr(_id::text, 1, 8), _date,
          'Avoir ' || _number || ' sur facture ' || _inv.invoice_number || ' — ' || btrim(_reason),
          'ar_credit_note', 'draft', auth.uid())
  RETURNING id INTO _entry;
  FOR _g IN
    SELECT COALESCE(revenue_account_id, _rev) AS account, SUM(net_amount) AS amount
      FROM public.ar_credit_note_lines WHERE credit_note_id = _id
     GROUP BY 1 HAVING SUM(net_amount) <> 0 ORDER BY 1
  LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry, _g.account, _g.amount, 0, 'DR Ventes (avoir)') RETURNING id INTO _jl;
    PERFORM public.impute_ar_revenue_line(_jl, _inv);
  END LOOP;
  FOR _g IN
    SELECT CASE WHEN t.exigibility = 'receipt' THEN t.deferred_account_id ELSE COALESCE(t.gl_account_id, _vat) END AS account, SUM(l.tax_amount) AS amount
      FROM public.ar_credit_note_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
     WHERE l.credit_note_id = _id AND l.tax_amount > 0
     GROUP BY 1 ORDER BY 1
  LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry, _g.account, _g.amount, 0, 'DR TVA collectée (avoir)');
  END LOOP;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry, _ar, 0, _total, 'CR Clients (avoir)');
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;

  -- Imputation sur le reste dû de la facture. L'avoir est complété AVANT la ligne de règlement :
  -- le lettrage automatique (V49) le lit quand la facture devient soldée.
  _alloc := LEAST(_total, GREATEST(_inv.total - _inv.amount_paid, 0));
  UPDATE public.ar_credit_notes
     SET credit_note_number = _number, subtotal = _sub, tax_amount = _vat_total, total = _total,
         amount_allocated = _alloc, journal_entry_id = _entry
   WHERE id = _id;
  IF _alloc > 0 THEN
    INSERT INTO public.payments (tenant_id, payment_type, ar_invoice_id, amount, payment_date, payment_method,
                                 reference, journal_entry_id, created_by, source_credit_note_id)
    VALUES (_tenant, 'ar_credit', _invoice_id, _alloc, _date, 'credit_note', _number, _entry, auth.uid(), _id);
  END IF;
  RETURN _id;
END; $function$;

-- V-04
CREATE OR REPLACE FUNCTION public.ar_invoice_currency()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _base text; _lines boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'draft' THEN
    NEW.currency := OLD.currency; NEW.exchange_rate := OLD.exchange_rate;
    NEW.fx_subtotal := OLD.fx_subtotal; NEW.fx_tax_amount := OLD.fx_tax_amount; NEW.fx_total := OLD.fx_total;
    RETURN NEW;
  END IF;
  SELECT t.currency INTO _base FROM public.tenants t WHERE t.id = NEW.tenant_id;
  NEW.currency := NULLIF(upper(btrim(NEW.currency)), '');
  IF NEW.currency IS NULL OR NEW.currency = _base THEN
    NEW.currency := NULL; NEW.exchange_rate := NULL; NEW.fx_subtotal := NULL; NEW.fx_tax_amount := NULL; NEW.fx_total := NULL;
  ELSIF NEW.exchange_rate IS NULL
     OR (TG_OP = 'UPDATE' AND (NEW.currency IS DISTINCT FROM OLD.currency OR NEW.invoice_date IS DISTINCT FROM OLD.invoice_date)
         AND NEW.exchange_rate IS NOT DISTINCT FROM OLD.exchange_rate) THEN
    NEW.exchange_rate := public.exchange_rate_at(NEW.tenant_id, NEW.currency, NEW.invoice_date);
    IF NEW.exchange_rate IS NULL THEN
      RAISE EXCEPTION 'Aucun cours % / % au % : saisissez le cours de la facture ou enregistrez-le dans Paramètres → Devises et cours',
        NEW.currency, _base, to_char(NEW.invoice_date, 'DD/MM/YYYY') USING ERRCODE = 'QG030';
    END IF;
  END IF;
  _lines := EXISTS (SELECT 1 FROM public.ar_invoice_lines l WHERE l.invoice_id = NEW.id);
  -- Cours ou devise changés au moment même de l'émission (facture d'une livraison redatée, V813) : après ce passage les lignes sont
  -- figées et l'écriture est faite. Les lignes sont donc reconverties ici, puis l'en-tête repris de leur somme.
  IF _lines AND TG_OP = 'UPDATE' AND NEW.status <> 'draft'
     AND (NEW.currency IS DISTINCT FROM OLD.currency OR NEW.exchange_rate IS DISTINCT FROM OLD.exchange_rate) THEN
    PERFORM set_config('qerp.ar_invoice_rate',
      jsonb_build_object('invoice', NEW.id, 'currency', NEW.currency, 'rate', NEW.exchange_rate)::text, true);
    UPDATE public.ar_invoice_lines SET fx_unit_price = fx_unit_price WHERE invoice_id = NEW.id;
    PERFORM set_config('qerp.ar_invoice_rate', '', true);
    SELECT SUM(l.net_amount), SUM(l.tax_amount), SUM(l.fx_net_amount), SUM(l.fx_tax_amount)
      INTO NEW.subtotal, NEW.tax_amount, NEW.fx_subtotal, NEW.fx_tax_amount
      FROM public.ar_invoice_lines l WHERE l.invoice_id = NEW.id;
    NEW.total := ROUND(NEW.subtotal + NEW.tax_amount, 2);
  END IF;
  IF NEW.currency IS NULL THEN RETURN NEW; END IF;
  IF _lines THEN
    NEW.fx_total := COALESCE(NEW.fx_subtotal, 0) + COALESCE(NEW.fx_tax_amount, 0);
  ELSE
    NEW.fx_subtotal := round(COALESCE(NEW.fx_subtotal, 0), 2);
    NEW.fx_tax_amount := round(COALESCE(NEW.fx_tax_amount, 0), 2);
    NEW.fx_total := NEW.fx_subtotal + NEW.fx_tax_amount;
    NEW.subtotal := round(NEW.fx_subtotal * NEW.exchange_rate, 2);
    NEW.tax_amount := round(NEW.fx_tax_amount * NEW.exchange_rate, 2);
  END IF;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.compute_ar_invoice_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _status text;
  _cur text;
  _xrate numeric;
  _rate numeric;
  _active boolean;
  _forced jsonb := NULLIF(current_setting('qerp.ar_invoice_rate', true), '')::jsonb;
BEGIN
  SELECT status, currency, exchange_rate INTO _status, _cur, _xrate FROM public.ar_invoices
   WHERE id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  -- Suppression en cascade de la facture elle-même : elle n'est déjà plus visible.
  IF TG_OP = 'DELETE' AND NOT FOUND THEN RETURN OLD; END IF;
  IF _status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Les lignes d''une facture émise sont figées (créer un avoir pour corriger)'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  -- Émission avec un nouveau cours (V813) : la facture porte encore l'ancien, le nouveau est donné par ar_invoice_currency.
  IF (_forced->>'invoice')::uuid = NEW.invoice_id THEN
    _cur := _forced->>'currency'; _xrate := (_forced->>'rate')::numeric;
  END IF;

  IF NEW.tax_code_id IS NOT NULL THEN
    SELECT rate, is_active INTO _rate, _active FROM public.tax_codes WHERE id = NEW.tax_code_id;
    IF NOT _active THEN
      RAISE EXCEPTION 'Code TVA inactif : il ne peut plus être utilisé sur une facture' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF _cur IS NOT NULL THEN
    -- Facture en devise (V125) : prix saisi en devise, chaque ligne convertie au cours de la facture.
    NEW.fx_unit_price := COALESCE(NEW.fx_unit_price, NEW.unit_price);
    NEW.fx_net_amount := ROUND(NEW.quantity * NEW.fx_unit_price * (1 - NEW.discount_pct / 100), 2);
    NEW.fx_tax_amount := ROUND(NEW.fx_net_amount * COALESCE(_rate, 0) / 100, 2);
    NEW.unit_price := ROUND(NEW.fx_unit_price * _xrate, 2);
    NEW.net_amount := ROUND(NEW.fx_net_amount * _xrate, 2);
    NEW.tax_amount := ROUND(NEW.fx_tax_amount * _xrate, 2);
  ELSE
    NEW.fx_unit_price := NULL; NEW.fx_net_amount := NULL; NEW.fx_tax_amount := NULL;
    NEW.net_amount := ROUND(NEW.quantity * NEW.unit_price * (1 - NEW.discount_pct / 100), 2);
    NEW.tax_amount := ROUND(NEW.net_amount * COALESCE(_rate, 0) / 100, 2);
  END IF;
  RETURN NEW;
END; $function$;
CREATE OR REPLACE FUNCTION public.sum_ar_invoice_lines()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _invoice uuid := COALESCE(NEW.invoice_id, OLD.invoice_id);
BEGIN
  -- Émission avec un nouveau cours (V813) : l'en-tête est en cours de modification, ar_invoice_currency en reprend lui-même la somme.
  IF (NULLIF(current_setting('qerp.ar_invoice_rate', true), '')::jsonb->>'invoice')::uuid = _invoice THEN RETURN NULL; END IF;
  UPDATE public.ar_invoices i
     SET subtotal = s.net, tax_amount = s.tax, fx_subtotal = s.fx_net, fx_tax_amount = s.fx_tax
    FROM (SELECT COALESCE(SUM(net_amount), 0) AS net, COALESCE(SUM(tax_amount), 0) AS tax,
                 SUM(fx_net_amount) AS fx_net, SUM(fx_tax_amount) AS fx_tax
            FROM public.ar_invoice_lines WHERE invoice_id = _invoice) s
   WHERE i.id = _invoice;
  RETURN NULL;
END; $function$;
CREATE OR REPLACE FUNCTION public.ar_invoice_currency_lines()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status = 'draft' AND (NEW.currency IS DISTINCT FROM OLD.currency OR NEW.exchange_rate IS DISTINCT FROM OLD.exchange_rate) THEN
    UPDATE public.ar_invoice_lines SET fx_unit_price = fx_unit_price WHERE invoice_id = NEW.id;
  END IF;
  RETURN NULL;
END $function$;
-- Sans liste de colonnes : « UPDATE OF » ne voit pas un cours changé par un déclencheur BEFORE (date de facture modifiée).
DROP TRIGGER trg_ar_invoice_currency_lines ON public.ar_invoices;
CREATE TRIGGER trg_ar_invoice_currency_lines AFTER UPDATE ON public.ar_invoices FOR EACH ROW EXECUTE FUNCTION public.ar_invoice_currency_lines();
DROP TRIGGER trg_ap_invoice_currency_lines ON public.ap_invoices;
CREATE TRIGGER trg_ap_invoice_currency_lines AFTER UPDATE ON public.ap_invoices FOR EACH ROW EXECUTE FUNCTION public.ap_invoice_currency_lines();

-- V-13
CREATE OR REPLACE FUNCTION public.validate_ar_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.total := ROUND((COALESCE(NEW.subtotal,0) + COALESCE(NEW.tax_amount,0))::numeric, 2);
  IF NEW.amount_paid > NEW.total THEN
    RAISE EXCEPTION 'AR Invoice %: amount_paid (%) > total (%)', NEW.invoice_number, NEW.amount_paid, NEW.total;
  END IF;
  -- Total nul (remise de 100 %) : rien à encaisser, la facture est soldée dès son émission (V813).
  IF NEW.total = 0 AND NEW.status IN ('sent', 'open', 'posted') THEN NEW.status := 'paid'; END IF;
  RETURN NEW;
END; $function$;

-- V-16
DROP POLICY budget_audit_admin_insert ON public.budget_role_audit;
DROP POLICY "tenant insert fa audit" ON public.fixed_asset_role_audit;
DROP POLICY sales_role_audit_insert ON public.sales_role_audit;
DROP POLICY tenant_treasury_audit_insert ON public.treasury_role_audit;
REVOKE INSERT, UPDATE, DELETE ON public.budget_role_audit, public.fixed_asset_role_audit, public.sales_role_audit,
  public.treasury_role_audit, public.expense_role_audit, public.project_role_audit FROM authenticated, anon;
-- Journal des stocks : l'écran y trace ses exports et ses tentatives de clôture, et rien d'autre (jamais une attribution de rôle).
ALTER POLICY inv_role_audit_insert ON public.inventory_role_audit
  WITH CHECK (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND performed_by = auth.uid() AND target_user_id = auth.uid()
    AND action IN ('export_csv', 'export_pdf', 'export_aborted', 'export_failed', 'period_close_attempt', 'period_close_failed'));
REVOKE UPDATE, DELETE ON public.inventory_role_audit FROM authenticated, anon;
