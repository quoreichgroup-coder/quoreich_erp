-- V518 : mouvements à plusieurs lignes, TVA et section, virements entre devises et frais (audit 69, lot E ; décisions D2 et
-- D8 du propriétaire, 27/12/2026). Un mouvement a une ou plusieurs contreparties ; chacune se saisit TTC, dans la devise du
-- compte et avec le signe de la caisse (entrée positive, sortie négative). Leur somme est le montant passé en banque.

CREATE TABLE public.bank_transaction_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES public.bank_transactions(id) ON DELETE CASCADE,
  line_no integer NOT NULL,
  gl_account_id uuid NOT NULL REFERENCES public.gl_accounts(id),
  description text,
  amount numeric NOT NULL,
  tax_code_id uuid REFERENCES public.tax_codes(id),
  net_amount numeric NOT NULL,
  tax_amount numeric NOT NULL DEFAULT 0,
  vat_side text CHECK (vat_side IN ('input', 'output')),
  analytic_values uuid[] NOT NULL DEFAULT '{}',
  UNIQUE (transaction_id, line_no)
);
COMMENT ON TABLE public.bank_transaction_lines IS 'Contreparties d''un mouvement de trésorerie (V518) : amount TTC en devise du compte ; net_amount et tax_amount en monnaie de la société';
CREATE INDEX bank_transaction_lines_tenant_tax_idx ON public.bank_transaction_lines (tenant_id, tax_code_id) WHERE tax_code_id IS NOT NULL;
ALTER TABLE public.bank_transaction_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.bank_transaction_lines FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.bank_transaction_lines AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_insert ON public.bank_transaction_lines AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_update ON public.bank_transaction_lines AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Treasury'))) WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_delete ON public.bank_transaction_lines AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Treasury')));
REVOKE ALL ON public.bank_transaction_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bank_transaction_lines TO authenticated;

-- ─── Cœur : une écriture et un mouvement ───
CREATE FUNCTION qerp_module_internal.post_treasury_entry(_tenant uuid, _account uuid, _date date, _description text, _reference text, _rate numeric, _lines jsonb, _source text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _b public.bank_accounts%ROWTYPE; _cur text; _r numeric; _bank_gl uuid; _label text; _entry uuid; _t uuid; _l record; _g public.gl_accounts%ROWTYPE;
  _x public.tax_codes%ROWTYPE; _total numeric := 0; _base numeric := 0; _ttc numeric; _tax numeric; _net numeric; _rows jsonb := '[]'; _vat uuid; _values uuid[]; _why text; _jl uuid;
BEGIN
  SELECT * INTO _b FROM public.bank_accounts WHERE id = _account AND tenant_id = _tenant AND is_active FOR UPDATE;
  IF _b.id IS NULL THEN RAISE EXCEPTION 'Compte de trésorerie introuvable ou inactif' USING ERRCODE = 'QG023'; END IF;
  IF COALESCE(btrim(_description), '') = '' THEN RAISE EXCEPTION 'Libellé obligatoire' USING ERRCODE = 'QG023'; END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Saisir au moins une ligne (200 au plus)' USING ERRCODE = 'QG023';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'TREASURY');
  _cur := qerp_module_internal.treasury_foreign_currency(_account);
  _r := qerp_module_internal.treasury_rate(_tenant, _cur, _date, _rate);
  _bank_gl := public.treasury_gl_account(_tenant, _account, NULL);

  FOR _l IN SELECT v, n FROM jsonb_array_elements(_lines) WITH ORDINALITY AS e(v, n) ORDER BY n LOOP
    _ttc := round((_l.v ->> 'amount')::numeric, 2);
    IF _ttc IS NULL OR _ttc = 0 THEN RAISE EXCEPTION 'Montant non nul requis (positif = entrée, négatif = sortie)' USING ERRCODE = 'QG023'; END IF;
    SELECT * INTO _g FROM public.gl_accounts WHERE id = NULLIF(_l.v ->> 'account_id', '')::uuid AND tenant_id = _tenant AND is_active AND NOT is_header;
    IF _g.id IS NULL THEN RAISE EXCEPTION 'Contrepartie : compte général actif et imputable de la société requis' USING ERRCODE = 'QG023'; END IF;
    _why := qerp_module_internal.treasury_counterpart_refusal(_tenant, _g.id);
    IF _why IS NOT NULL THEN RAISE EXCEPTION '%', _why USING ERRCODE = 'QG023'; END IF;
    _tax := 0; _vat := NULL; _x := NULL;
    IF NULLIF(_l.v ->> 'tax_code_id', '') IS NOT NULL THEN
      SELECT * INTO _x FROM public.tax_codes WHERE id = (_l.v ->> 'tax_code_id')::uuid AND tenant_id = _tenant AND is_active;
      IF _x.id IS NULL THEN RAISE EXCEPTION 'Code TVA introuvable ou inactif dans la société' USING ERRCODE = 'QG023'; END IF;
      _tax := round(_ttc * _x.rate / (100 + _x.rate), 2);
    END IF;
    -- Chaque montant se convertit et s'arrondit une fois ; la banque prend leur somme : l'écriture tombe juste.
    _net := round((_ttc - _tax) * _r, 2); _tax := round(_tax * _r, 2);
    IF _tax <> 0 THEN
      _vat := COALESCE((SELECT g.id FROM public.gl_accounts g WHERE g.id = _x.gl_account_id AND g.is_active),
                       public.require_posting_account(_tenant, CASE WHEN _ttc < 0 THEN 'VAT_INPUT' ELSE 'VAT_OUTPUT' END));
    END IF;
    SELECT COALESCE(array_agg(a.id), '{}') INTO _values FROM public.analytic_values a
     WHERE a.tenant_id = _tenant AND a.id::text IN (SELECT jsonb_array_elements_text(COALESCE(NULLIF(_l.v -> 'analytic_values', 'null'::jsonb), '[]'::jsonb)));
    IF cardinality(_values) <> jsonb_array_length(COALESCE(NULLIF(_l.v -> 'analytic_values', 'null'::jsonb), '[]'::jsonb)) THEN
      RAISE EXCEPTION 'Section analytique introuvable dans la société' USING ERRCODE = 'QG023';
    END IF;
    _total := _total + _ttc; _base := _base + _net + _tax;
    _rows := _rows || jsonb_build_object('n', _l.n, 'account', _g.id, 'label', COALESCE(NULLIF(btrim(_l.v ->> 'description'), ''), btrim(_description)),
      'ttc', _ttc, 'tax_code', _x.id, 'net', _net, 'tax', _tax, 'vat', _vat, 'side', CASE WHEN _x.id IS NULL THEN NULL WHEN _ttc < 0 THEN 'input' ELSE 'output' END, 'values', to_jsonb(_values));
  END LOOP;
  IF _total = 0 OR _base = 0 THEN RAISE EXCEPTION 'Le total du mouvement est nul : rien ne passe en banque' USING ERRCODE = 'QG023'; END IF;

  _label := btrim(_description) || ' — ' || _b.name;
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-TREASU-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6), _date, _label, 'treasury', 'draft', auth.uid())
  RETURNING id INTO _entry;
  IF _base > 0 THEN INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _bank_gl, _base, 0, _label); END IF;
  FOR _l IN SELECT (e.v ->> 'account')::uuid AS account, e.v ->> 'label' AS label, (e.v ->> 'net')::numeric AS net, (e.v ->> 'tax')::numeric AS tax, (e.v ->> 'vat')::uuid AS vat,
                   ARRAY(SELECT jsonb_array_elements_text(e.v -> 'values')::uuid) AS vals
              FROM jsonb_array_elements(_rows) WITH ORDINALITY AS e(v, n) ORDER BY e.n LOOP
    IF _l.net <> 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry, _l.account, GREATEST(-_l.net, 0), GREATEST(_l.net, 0), CASE WHEN jsonb_array_length(_rows) = 1 THEN _label ELSE _l.label END) RETURNING id INTO _jl;
      PERFORM public.impute_line_analytics(_jl, _l.vals);
    END IF;
    IF _l.tax <> 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _l.vat, GREATEST(-_l.tax, 0), GREATEST(_l.tax, 0), 'TVA — ' || _l.label);
    END IF;
  END LOOP;
  IF _base < 0 THEN INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _bank_gl, 0, -_base, _label); END IF;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;

  _t := public.record_treasury_line(_tenant, _account, _date, _base, _source, btrim(_description), _reference, _entry, NULL,
    CASE WHEN jsonb_array_length(_rows) = 1 THEN (_rows -> 0 ->> 'account')::uuid END, _fx_amount => CASE WHEN _cur IS NOT NULL THEN _total END, _rate => CASE WHEN _cur IS NOT NULL THEN _r END);
  INSERT INTO public.bank_transaction_lines (tenant_id, transaction_id, line_no, gl_account_id, description, amount, tax_code_id, net_amount, tax_amount, vat_side, analytic_values)
  SELECT _tenant, _t, (v ->> 'n')::int, (v ->> 'account')::uuid, v ->> 'label', (v ->> 'ttc')::numeric, (v ->> 'tax_code')::uuid, (v ->> 'net')::numeric, (v ->> 'tax')::numeric,
         v ->> 'side', ARRAY(SELECT jsonb_array_elements_text(v -> 'values')::uuid) FROM jsonb_array_elements(_rows) v;
  RETURN _t;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.post_treasury_entry(uuid, uuid, date, text, text, numeric, jsonb, text) FROM PUBLIC;

-- ─── Saisie ───
CREATE FUNCTION public.record_treasury_entry(_account uuid, _date date, _description text, _reference text, _lines jsonb, _rate numeric DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF NOT public.has_permission(auth.uid(), 'treasury.create_txn') THEN RAISE EXCEPTION 'Droit insuffisant : saisir un mouvement de trésorerie' USING ERRCODE = '42501'; END IF;
  RETURN qerp_module_internal.post_treasury_entry(public.get_user_tenant_id(auth.uid()), _account, COALESCE(_date, CURRENT_DATE), _description, _reference, _rate, _lines, 'manual');
END $function$;
REVOKE ALL ON FUNCTION public.record_treasury_entry(uuid, date, text, text, jsonb, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_treasury_entry(uuid, date, text, text, jsonb, numeric) TO authenticated;

-- Une seule contrepartie : même route, même écriture qu'avant.
CREATE OR REPLACE FUNCTION qerp_module_internal.record_treasury_movement(_account uuid, _date date, _amount numeric, _counter_account uuid, _description text, _reference text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NOT public.has_permission(auth.uid(), 'treasury.create_txn') THEN RAISE EXCEPTION 'Droit insuffisant : saisir un mouvement de trésorerie' USING ERRCODE = '42501'; END IF;
  RETURN qerp_module_internal.post_treasury_entry(public.get_user_tenant_id(auth.uid()), _account, COALESCE(_date, CURRENT_DATE), _description, _reference, NULL,
    jsonb_build_array(jsonb_build_object('account_id', _counter_account, 'amount', _amount)), 'manual');
END $function$;

-- Ligne de relevé inconnue de l'ERP : ses contreparties doivent faire exactement le montant de la banque.
CREATE FUNCTION public.post_statement_line_entry(_line uuid, _lines jsonb, _description text DEFAULT NULL, _rate numeric DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _l public.bank_statement_lines%ROWTYPE; _t uuid; _sum numeric; _tenant uuid := public.get_user_tenant_id(auth.uid()); _account uuid;
BEGIN
  PERFORM public.require_company_module('GL');
  IF NOT public.has_permission(auth.uid(), 'treasury.match') THEN RAISE EXCEPTION 'Droit insuffisant : rapprocher les relevés' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_permission(auth.uid(), 'treasury.create_txn') THEN RAISE EXCEPTION 'Droit insuffisant : saisir un mouvement de trésorerie' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _l FROM public.bank_statement_lines WHERE id = _line AND tenant_id = _tenant FOR UPDATE;
  IF _l.id IS NULL THEN RAISE EXCEPTION 'Ligne de relevé introuvable' USING ERRCODE = 'QG023'; END IF;
  IF _l.match_id IS NOT NULL THEN RAISE EXCEPTION 'Ligne déjà rapprochée' USING ERRCODE = 'QG023'; END IF;
  SELECT s.bank_account_id INTO _account FROM public.bank_statements s WHERE s.id = _l.statement_id;
  SELECT sum(round((v ->> 'amount')::numeric, 2)) INTO _sum FROM jsonb_array_elements(_lines) v;
  IF _sum IS DISTINCT FROM _l.amount THEN
    RAISE EXCEPTION 'Les contreparties font %, la ligne du relevé %', COALESCE(_sum, 0), _l.amount USING ERRCODE = 'QG023';
  END IF;
  _t := qerp_module_internal.post_treasury_entry(_tenant, _account, _l.line_date, COALESCE(NULLIF(btrim(_description), ''), _l.description, 'Ligne de relevé'), _l.reference, _rate, _lines, 'statement');
  PERFORM qerp_module_internal.bank_match_create(ARRAY[_line], ARRAY[_t], 'posted', false);
  RETURN _t;
END $function$;
REVOKE ALL ON FUNCTION public.post_statement_line_entry(uuid, jsonb, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_statement_line_entry(uuid, jsonb, text, numeric) TO authenticated;
CREATE OR REPLACE FUNCTION qerp_module_internal.post_statement_line(_line uuid, _counter_account uuid, _description text DEFAULT NULL) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT public.post_statement_line_entry(_line, jsonb_build_array(jsonb_build_object('account_id', _counter_account,
           'amount', (SELECT l.amount FROM public.bank_statement_lines l WHERE l.id = _line AND l.tenant_id = public.get_user_tenant_id(auth.uid())))), _description)
$function$;

-- Règle d'affectation avec TVA : les frais bancaires taxés se comptabilisent sans saisie.
ALTER TABLE public.bank_statement_rules ADD COLUMN tax_code_id uuid REFERENCES public.tax_codes(id);
SELECT qerp_module_internal.patch_function('public.apply_bank_statement_rules(uuid)', $o$      PERFORM public.post_statement_line(_m.line_id, _m.gl_account_id, _m.label);$o$,
$n$      PERFORM public.post_statement_line_entry(_m.line_id, jsonb_build_array(jsonb_build_object('account_id', _m.gl_account_id,
        'amount', (SELECT l.amount FROM public.bank_statement_lines l WHERE l.id = _m.line_id),
        'tax_code_id', (SELECT r.tax_code_id FROM public.bank_statement_rules r WHERE r.id = _m.rule_id))), _m.label);$n$);

-- L'écart de rapprochement suit la même voie (valeur au cours du jour sur un compte en devise).
SELECT qerp_module_internal.patch_function('qerp_module_internal.bank_match_create(uuid[],uuid[],text,boolean)',
$o$    _bank_gl := public.treasury_gl_account(_tenant, _account, NULL);
    _entry := public.post_two_line_entry(_tenant, _d, 'treasury', 'Écart de rapprochement — ' || _b.name,
      CASE WHEN _diff > 0 THEN _bank_gl ELSE _s.match_difference_account_id END, CASE WHEN _diff > 0 THEN _s.match_difference_account_id ELSE _bank_gl END, abs(_diff));
    _mvt := public.record_treasury_line(_tenant, _account, _d, _diff, 'difference', 'Écart de rapprochement', NULL, _entry, NULL, _s.match_difference_account_id);$o$,
$n$    _mvt := qerp_module_internal.post_treasury_entry(_tenant, _account, _d, 'Écart de rapprochement', NULL, NULL,
      jsonb_build_array(jsonb_build_object('account_id', _s.match_difference_account_id, 'amount', _diff)), 'difference');$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.bank_match_create(uuid[],uuid[],text,boolean)', $o$ _bank_gl uuid; _entry uuid; _mvt$o$, $n$ _mvt$n$);
SELECT qerp_module_internal.patch_function('public.unmatch_bank_line(uuid)',
$o$_t.bank_account_id, _d, -_t.amount, 'difference', 'Annulation : ' || _t.description, NULL, _rev, NULL, _t.counterpart_account_id);$o$,
$n$_t.bank_account_id, _d, -COALESCE(_t.base_amount, _t.amount), 'difference', 'Annulation : ' || _t.description, NULL, _rev, NULL, _t.counterpart_account_id,
      _fx_amount => -_t.amount, _rate => _t.exchange_rate);$n$);

-- L'annulation porte les lignes opposées : la TVA déclarée s'annule avec elles.
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_treasury_movement(uuid,date,text)',
$o$    UPDATE public.bank_transactions SET reversal_of = _m.id, reversal_reason = _motif WHERE id = _new;$o$,
$n$    UPDATE public.bank_transactions SET reversal_of = _m.id, reversal_reason = _motif WHERE id = _new;
    INSERT INTO public.bank_transaction_lines (tenant_id, transaction_id, line_no, gl_account_id, description, amount, tax_code_id, net_amount, tax_amount, vat_side, analytic_values)
    SELECT tenant_id, _new, line_no, gl_account_id, description, -amount, tax_code_id, -net_amount, -tax_amount, vat_side, analytic_values
      FROM public.bank_transaction_lines WHERE transaction_id = _m.id;$n$);

-- ─── Virement : deux montants entre devises, et frais ───
-- Les frais sont un second mouvement du compte débité, avec ses propres lignes : la banque les passe le plus souvent à part.
DROP FUNCTION public.transfer_between_treasury_accounts(uuid, uuid, date, numeric, text, text);
DROP FUNCTION qerp_module_internal.transfer_between_treasury_accounts(uuid, uuid, date, numeric, text, text);
CREATE FUNCTION public.transfer_between_treasury_accounts(_from uuid, _to uuid, _date date, _amount numeric, _description text DEFAULT NULL, _reference text DEFAULT NULL,
  _received numeric DEFAULT NULL, _rate numeric DEFAULT NULL, _fees jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _a public.bank_accounts%ROWTYPE; _b public.bank_accounts%ROWTYPE; _entry uuid; _d date := COALESCE(_date, CURRENT_DATE); _label text;
  _fa text; _fb text; _in numeric; _ra numeric; _rb numeric; _out_base numeric; _in_base numeric; _diff numeric;
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF NOT public.has_permission(auth.uid(), 'treasury.create_txn') THEN RAISE EXCEPTION 'Droit insuffisant : saisir un mouvement de trésorerie' USING ERRCODE = '42501'; END IF;
  -- Verrous dans un ordre fixe : deux virements croisés ne se bloquent pas.
  PERFORM 1 FROM public.bank_accounts WHERE id IN (_from, _to) AND tenant_id = _tenant ORDER BY id FOR UPDATE;
  SELECT * INTO _a FROM public.bank_accounts WHERE id = _from AND tenant_id = _tenant AND is_active;
  SELECT * INTO _b FROM public.bank_accounts WHERE id = _to AND tenant_id = _tenant AND is_active;
  IF _a.id IS NULL OR _b.id IS NULL THEN RAISE EXCEPTION 'Comptes de trésorerie introuvables ou inactifs dans la société' USING ERRCODE = 'QG023'; END IF;
  IF _a.id = _b.id THEN RAISE EXCEPTION 'Virement : choisir deux comptes différents' USING ERRCODE = 'QG023'; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Montant du virement positif requis' USING ERRCODE = 'QG023'; END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY');
  _amount := round(_amount, 2);
  _fa := qerp_module_internal.treasury_foreign_currency(_a.id); _fb := qerp_module_internal.treasury_foreign_currency(_b.id);
  IF _a.currency = _b.currency THEN
    IF _received IS NOT NULL AND round(_received, 2) <> _amount THEN
      RAISE EXCEPTION 'Virement dans une même devise : le montant reçu est le montant envoyé (saisir les frais à part)' USING ERRCODE = 'QG023';
    END IF;
    _in := _amount;
    _ra := qerp_module_internal.treasury_rate(_tenant, _fa, _d, _rate); _rb := _ra;
  ELSE
    IF _received IS NULL OR _received <= 0 THEN RAISE EXCEPTION 'Virement de % vers % : indiquez le montant reçu', _a.currency, _b.currency USING ERRCODE = 'QG023'; END IF;
    _in := round(_received, 2);
    -- Le cours saisi est celui du compte débité s'il est en devise, sinon celui du compte crédité.
    _ra := qerp_module_internal.treasury_rate(_tenant, _fa, _d, CASE WHEN _fa IS NOT NULL THEN _rate END);
    _rb := qerp_module_internal.treasury_rate(_tenant, _fb, _d, CASE WHEN _fa IS NULL THEN _rate END);
  END IF;
  _out_base := round(_amount * _ra, 2); _in_base := round(_in * _rb, 2); _diff := _in_base - _out_base;
  _label := COALESCE(NULLIF(btrim(_description), ''), 'Virement ' || _a.name || ' → ' || _b.name);
  IF _diff = 0 THEN
    _entry := public.post_two_line_entry(_tenant, _d, 'treasury', _label, public.treasury_gl_account(_tenant, _b.id, NULL), public.treasury_gl_account(_tenant, _a.id, NULL), _out_base);
  ELSE
    INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
    VALUES (_tenant, 'JE-TREASU-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6), _d, _label, 'treasury', 'draft', auth.uid()) RETURNING id INTO _entry;
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES
      (_entry, public.treasury_gl_account(_tenant, _b.id, NULL), _in_base, 0, _label), (_entry, public.treasury_gl_account(_tenant, _a.id, NULL), 0, _out_base, _label),
      (_entry, public.require_posting_account(_tenant, CASE WHEN _diff > 0 THEN 'FX_GAIN' ELSE 'FX_LOSS' END), GREATEST(-_diff, 0), GREATEST(_diff, 0),
       CASE WHEN _diff > 0 THEN 'Gain de change' ELSE 'Perte de change' END || ' — ' || _label);
    UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  END IF;
  PERFORM public.record_treasury_line(_tenant, _a.id, _d, -_out_base, 'transfer', _label || ' (sortie)', _reference, _entry, NULL, _fx_amount => -_amount, _rate => CASE WHEN _fa IS NOT NULL THEN _ra END);
  PERFORM public.record_treasury_line(_tenant, _b.id, _d, _in_base, 'transfer', _label || ' (entrée)', _reference, _entry, NULL, _fx_amount => _in, _rate => CASE WHEN _fb IS NOT NULL THEN _rb END);
  IF _fees IS NOT NULL AND jsonb_typeof(_fees) = 'array' AND jsonb_array_length(_fees) > 0 THEN
    PERFORM qerp_module_internal.post_treasury_entry(_tenant, _a.id, _d, 'Frais — ' || _label, _reference, CASE WHEN _fa IS NOT NULL THEN _ra END, _fees, 'manual');
  END IF;
  RETURN _entry;
END $function$;
REVOKE ALL ON FUNCTION public.transfer_between_treasury_accounts(uuid, uuid, date, numeric, text, text, numeric, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_between_treasury_accounts(uuid, uuid, date, numeric, text, text, numeric, numeric, jsonb) TO authenticated;

-- ─── Déclaration de TVA : les lignes taxées de trésorerie sont des pièces ───
SELECT qerp_module_internal.patch_function('public.vat_return_documents(uuid,date,date)', $o$     AND coalesce(l.tax_amount, 0) <> 0$o$,
$n$     AND coalesce(l.tax_amount, 0) <> 0
  -- Mouvements de trésorerie (V518) : frais bancaires, produits encaissés ; une annulation porte les montants opposés.
  UNION ALL
  SELECT l.vat_side, 'treasury', l.tax_code_id, CASE l.vat_side WHEN 'input' THEN -l.net_amount ELSE l.net_amount END,
         CASE l.vat_side WHEN 'input' THEN -l.tax_amount ELSE l.tax_amount END, e.status
    FROM public.bank_transaction_lines l JOIN public.bank_transactions t ON t.id = l.transaction_id JOIN public.journal_entries e ON e.id = t.journal_entry_id
   WHERE l.tenant_id = _tenant AND l.tax_code_id IS NOT NULL AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')$n$);
SELECT qerp_module_internal.patch_function('public.vat_ledger_movements(uuid,date,date)', $o$           OR EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = e.id)$o$,
$n$           OR EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = e.id)
           OR EXISTS (SELECT 1 FROM public.bank_transactions t JOIN public.bank_transaction_lines b ON b.transaction_id = t.id WHERE t.journal_entry_id = e.id AND b.tax_code_id IS NOT NULL)$n$);
SELECT qerp_module_internal.patch_function('public.vat_account_sides(uuid)', $o$    UNION SELECT gl_account_id, 'input' FROM public.tenant_posting_accounts$o$,
$n$    UNION SELECT t.gl_account_id, l.vat_side FROM public.bank_transaction_lines l JOIN public.tax_codes t ON t.id = l.tax_code_id
           WHERE l.tenant_id = _tenant AND t.gl_account_id IS NOT NULL
    UNION SELECT gl_account_id, 'input' FROM public.tenant_posting_accounts$n$);
DO $do$ DECLARE _f regprocedure; BEGIN
  SELECT p.oid::regprocedure INTO STRICT _f FROM pg_proc p WHERE p.proname = 'vat_return_compute' AND p.prosrc LIKE '%''expense_report''))%';
  PERFORM qerp_module_internal.patch_function(_f, $o$'ap_credit_note', 'expense_report'))$o$,
    $n$'ap_credit_note', 'expense_report')) + (SELECT count(*) FROM public.journal_entries e JOIN public.bank_transactions t ON t.journal_entry_id = e.id
             WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status = 'pending'
               AND EXISTS (SELECT 1 FROM public.bank_transaction_lines b WHERE b.transaction_id = t.id AND b.tax_code_id IS NOT NULL))$n$);
END $do$;

SELECT public.install_tenant_isolation_triggers();
