-- V511 : crédits fournisseurs utilisables (audit 68, lot C ; décision D5 du propriétaire, 27/12/2026).
-- Le surplus d'un avoir s'impute sur une autre facture du même fournisseur ou se rembourse ; une avance se rembourse ;
-- un avoir se saisit sans facture d'origine (ristourne de fin d'année), compte et motif obligatoires. Même modèle que
-- les crédits clients (V49).

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('ap.refund', 'ap', 'refund', 'Enregistrer le remboursement d''un crédit fournisseur (avance ou avoir non imputé)');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES ('admin', 'ap.refund'), ('accountant', 'ap.refund');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'ap.refund' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'accountant') ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);
INSERT INTO public.gl_transfer_sources (source, module_code) VALUES ('ap_refund', 'AP');

ALTER TABLE public.ap_credit_notes ALTER COLUMN invoice_id DROP NOT NULL;
ALTER TABLE public.ap_credit_notes ADD COLUMN amount_refunded numeric(18,2) NOT NULL DEFAULT 0 CHECK (amount_refunded >= 0);
ALTER TABLE public.ap_credit_notes DROP CONSTRAINT ap_credit_notes_allocated_check;
ALTER TABLE public.ap_credit_notes ADD CONSTRAINT ap_credit_notes_allocated_check CHECK (amount_allocated + amount_refunded <= total);
ALTER TABLE public.ap_supplier_advances ADD COLUMN amount_refunded numeric(18,2) NOT NULL DEFAULT 0 CHECK (amount_refunded >= 0);
ALTER TABLE public.ap_supplier_advances ADD CONSTRAINT ap_supplier_advances_used_check CHECK (amount_applied + amount_refunded <= amount);

CREATE TABLE public.ap_credit_note_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  credit_note_id uuid NOT NULL REFERENCES public.ap_credit_notes(id) ON DELETE CASCADE,
  line_no integer NOT NULL,
  description text NOT NULL CHECK (btrim(description) <> ''),
  account_id uuid NOT NULL REFERENCES public.gl_accounts(id),
  tax_code_id uuid REFERENCES public.tax_codes(id),
  net_amount numeric(18,2) NOT NULL CHECK (net_amount > 0),
  tax_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  UNIQUE (credit_note_id, line_no)
);
COMMENT ON TABLE public.ap_credit_note_lines IS 'Lignes d''un avoir fournisseur saisi sans facture d''origine (V511), écrites par la seule fonction dédiée';

CREATE TABLE public.ap_supplier_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id),
  source_type text NOT NULL CHECK (source_type IN ('advance', 'credit_note')),
  advance_id uuid REFERENCES public.ap_supplier_advances(id),
  credit_note_id uuid REFERENCES public.ap_credit_notes(id),
  refund_date date NOT NULL,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL DEFAULT 'bank_transfer',
  reference text,
  journal_entry_id uuid REFERENCES public.journal_entries(id),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source_type = 'advance' AND advance_id IS NOT NULL AND credit_note_id IS NULL)
      OR (source_type = 'credit_note' AND credit_note_id IS NOT NULL AND advance_id IS NULL))
);
COMMENT ON TABLE public.ap_supplier_refunds IS 'Remboursements reçus des fournisseurs (V511) : avance ou avoir non imputé, écrits par la seule fonction dédiée';
CREATE INDEX ap_supplier_refunds_tenant_idx ON public.ap_supplier_refunds (tenant_id, refund_date);
CREATE INDEX ap_supplier_refunds_advance_idx ON public.ap_supplier_refunds (advance_id) WHERE advance_id IS NOT NULL;
CREATE INDEX ap_supplier_refunds_credit_idx ON public.ap_supplier_refunds (credit_note_id) WHERE credit_note_id IS NOT NULL;

ALTER TABLE public.ap_credit_note_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.ap_credit_note_lines FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.ap_credit_note_lines AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_insert ON public.ap_credit_note_lines AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_update ON public.ap_credit_note_lines AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('AP'))) WITH CHECK ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_delete ON public.ap_credit_note_lines AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('AP')));
REVOKE ALL ON public.ap_credit_note_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ap_credit_note_lines TO authenticated;

ALTER TABLE public.ap_supplier_refunds ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.ap_supplier_refunds FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.ap_supplier_refunds AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_insert ON public.ap_supplier_refunds AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_update ON public.ap_supplier_refunds AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('AP'))) WITH CHECK ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_delete ON public.ap_supplier_refunds AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('AP')));
REVOKE ALL ON public.ap_supplier_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ap_supplier_refunds TO authenticated;

-- ─── Imputer le surplus d'un avoir sur une facture du même fournisseur ───
CREATE FUNCTION qerp_module_internal.apply_supplier_credit_note(_invoice_id uuid, _credit_note_id uuid, _amount numeric, _apply_date date) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _inv public.ap_invoices%ROWTYPE;
  _cn public.ap_credit_notes%ROWTYPE;
  _date date := COALESCE(_apply_date, CURRENT_DATE);
  _free numeric;
  _pay uuid := gen_random_uuid();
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
  IF _amount > _inv.total - _inv.amount_paid THEN
    RAISE EXCEPTION 'Montant (%) supérieur au reste dû de la facture (%)', _amount, _inv.total - _inv.amount_paid USING ERRCODE = 'QG014';
  END IF;
  IF _date < _cn.credit_date THEN
    RAISE EXCEPTION 'L''imputation (%) ne peut pas précéder l''avoir % (%)', to_char(_date, 'DD/MM/YYYY'), _cn.credit_note_number,
      to_char(_cn.credit_date, 'DD/MM/YYYY') USING ERRCODE = 'QG014';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AP');
  -- L'avoir a déjà débité le compte fournisseurs : l'imputation ne passe pas de nouvelle écriture.
  UPDATE public.ap_credit_notes SET amount_allocated = amount_allocated + _amount WHERE id = _cn.id;
  INSERT INTO public.payments (id, tenant_id, payment_type, ap_invoice_id, amount, payment_date, payment_method, reference,
                               journal_entry_id, created_by, source_ap_credit_note_id)
  VALUES (_pay, _tenant, 'ap_credit', _invoice_id, _amount, _date, 'credit_note', _cn.credit_note_number, _cn.journal_entry_id, auth.uid(), _cn.id);
  RETURN _pay;
END $function$;

-- ─── Remboursement reçu du fournisseur : trésorerie débitée, avance ou compte fournisseur crédité ───
CREATE FUNCTION qerp_module_internal.refund_supplier_credit(_source_type text, _source_id uuid, _amount numeric, _refund_date date,
  _payment_method text, _reference text, _bank_account_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _date date := COALESCE(_refund_date, CURRENT_DATE);
  _supplier uuid; _number text; _free numeric; _since date; _role text; _label text;
  _entry uuid; _treasury uuid; _id uuid := gen_random_uuid();
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ap.refund') THEN
    RAISE EXCEPTION 'Droit insuffisant : enregistrer le remboursement d''un crédit fournisseur' USING ERRCODE = '42501';
  END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Le montant remboursé doit être positif' USING ERRCODE = 'QG014'; END IF;
  IF _source_type = 'advance' THEN
    SELECT supplier_id, advance_number, amount - amount_applied - amount_refunded, paid_date, 'SUPPLIER_ADVANCE', 'Remboursement de l''avance ' || advance_number
      INTO _supplier, _number, _free, _since, _role, _label
      FROM public.ap_supplier_advances WHERE id = _source_id AND tenant_id = _tenant FOR UPDATE;
  ELSIF _source_type = 'credit_note' THEN
    SELECT supplier_id, credit_note_number, total - amount_allocated - amount_refunded, credit_date, 'AP_PAYABLE', 'Remboursement de l''avoir ' || credit_note_number
      INTO _supplier, _number, _free, _since, _role, _label
      FROM public.ap_credit_notes WHERE id = _source_id AND tenant_id = _tenant FOR UPDATE;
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
  _entry := public.post_two_line_entry(_tenant, _date, 'ap_refund', _label, public.treasury_gl_account(_tenant, _treasury, _payment_method),
    public.require_posting_account(_tenant, _role, public.supplier_account_set(_supplier)), _amount);
  IF _source_type = 'advance' THEN
    UPDATE public.ap_supplier_advances SET amount_refunded = amount_refunded + _amount WHERE id = _source_id;
  ELSE
    UPDATE public.ap_credit_notes SET amount_refunded = amount_refunded + _amount WHERE id = _source_id;
  END IF;
  PERFORM public.record_treasury_line(_tenant, _treasury, _date, _amount, 'refund', _label, NULLIF(btrim(_reference), ''), _entry, NULL);
  INSERT INTO public.ap_supplier_refunds (id, tenant_id, supplier_id, source_type, advance_id, credit_note_id, refund_date, amount, payment_method, reference, journal_entry_id, created_by)
  VALUES (_id, _tenant, _supplier, _source_type, CASE WHEN _source_type = 'advance' THEN _source_id END, CASE WHEN _source_type = 'credit_note' THEN _source_id END,
          _date, _amount, COALESCE(NULLIF(btrim(_payment_method), ''), 'bank_transfer'), NULLIF(btrim(_reference), ''), _entry, auth.uid());
  RETURN _id;
END $function$;

-- ─── Avoir sans facture d'origine : lignes {account_id, description, amount, tax_code_id, sections} ───
CREATE FUNCTION qerp_module_internal.create_supplier_credit_note(_supplier_id uuid, _reason text, _credit_date date, _lines jsonb, _supplier_reference text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _date date := COALESCE(_credit_date, CURRENT_DATE);
  _supplier public.suppliers%ROWTYPE;
  _x record; _tax public.tax_codes%ROWTYPE; _line_tax numeric; _line uuid;
  _sub numeric := 0; _vat numeric := 0; _number text; _entry uuid := gen_random_uuid(); _id uuid := gen_random_uuid();
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ap.credit_note') THEN
    RAISE EXCEPTION 'Droit insuffisant : établir un avoir fournisseur' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Motif de l''avoir obligatoire' USING ERRCODE = 'QG014'; END IF;
  SELECT * INTO _supplier FROM public.suppliers WHERE id = _supplier_id AND tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fournisseur introuvable dans la société active' USING ERRCODE = 'QG014'; END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'Un avoir sans facture porte au moins une ligne avec son compte' USING ERRCODE = 'QG014';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AP');
  _number := public.next_document_number(_tenant, 'ap_credit_note', _date);
  INSERT INTO public.journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_entry, _tenant, 'JE-ACN-' || _number, _date, 'Avoir fournisseur ' || _number || ' — ' || _supplier.name || ' : ' || btrim(_reason), 'ap_credit_note', 'draft', auth.uid());
  INSERT INTO public.ap_credit_notes (id, tenant_id, credit_note_number, invoice_id, supplier_id, supplier_reference, credit_date, reason, subtotal, tax_amount, total,
                                      amount_allocated, journal_entry_id, created_by)
  VALUES (_id, _tenant, _number, NULL, _supplier_id, NULLIF(btrim(_supplier_reference), ''), _date, btrim(_reason), 0, 0, 0, 0, _entry, auth.uid());
  FOR _x IN SELECT (e.v ->> 'account_id')::uuid AS account_id, round((e.v ->> 'amount')::numeric, 2) AS amount, NULLIF(e.v ->> 'tax_code_id', '')::uuid AS tax_code_id,
                   COALESCE(NULLIF(btrim(e.v ->> 'description'), ''), btrim(_reason)) AS description, COALESCE(e.v ->> 'sections', '') AS sections, e.n::integer AS n
              FROM jsonb_array_elements(_lines) WITH ORDINALITY AS e(v, n) ORDER BY e.n
  LOOP
    IF COALESCE(_x.amount, 0) <= 0 THEN RAISE EXCEPTION 'Ligne % : le montant HT doit être positif', _x.n USING ERRCODE = 'QG014'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = _x.account_id AND g.tenant_id = _tenant AND g.is_active AND NOT g.is_header) THEN
      RAISE EXCEPTION 'Ligne % : choisissez un compte actif de la société', _x.n USING ERRCODE = 'QG014';
    END IF;
    _line_tax := 0;
    IF _x.tax_code_id IS NOT NULL THEN
      SELECT * INTO _tax FROM public.tax_codes WHERE id = _x.tax_code_id AND tenant_id = _tenant AND is_active;
      IF NOT FOUND THEN RAISE EXCEPTION 'Ligne % : code TVA absent ou inactif', _x.n USING ERRCODE = 'QG014'; END IF;
      _line_tax := round(_x.amount * _tax.rate / 100, 2);
    END IF;
    INSERT INTO public.ap_credit_note_lines (tenant_id, credit_note_id, line_no, description, account_id, tax_code_id, net_amount, tax_amount)
    VALUES (_tenant, _id, _x.n, _x.description, _x.account_id, _x.tax_code_id, _x.amount, _line_tax);
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _x.account_id, 0, _x.amount, _x.description) RETURNING id INTO _line;
    IF _x.sections <> '' THEN PERFORM public.impute_line_analytics(_line, string_to_array(_x.sections, ',')::uuid[]); END IF;
    IF _line_tax > 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry, COALESCE(_tax.gl_account_id, public.require_posting_account(_tenant, 'VAT_INPUT')), 0, _line_tax, 'CR TVA récupérable (avoir)');
    END IF;
    _sub := _sub + _x.amount; _vat := _vat + _line_tax;
  END LOOP;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry, public.require_posting_account(_tenant, 'AP_PAYABLE', public.supplier_account_set(_supplier_id)), _sub + _vat, 0, 'DR Fournisseurs (avoir)');
  UPDATE public.ap_credit_notes SET subtotal = _sub, tax_amount = _vat, total = _sub + _vat WHERE id = _id;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  RETURN _id;
END $function$;

CREATE FUNCTION public.apply_supplier_credit_note(_invoice_id uuid, _credit_note_id uuid, _amount numeric, _apply_date date DEFAULT CURRENT_DATE) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AP'); RETURN qerp_module_internal.apply_supplier_credit_note($1,$2,$3,$4); END;$function$;
CREATE FUNCTION public.refund_supplier_credit(_source_type text, _source_id uuid, _amount numeric, _refund_date date DEFAULT CURRENT_DATE,
  _payment_method text DEFAULT 'bank_transfer', _reference text DEFAULT NULL, _bank_account_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AP'); RETURN qerp_module_internal.refund_supplier_credit($1,$2,$3,$4,$5,$6,$7); END;$function$;
CREATE FUNCTION public.create_supplier_credit_note(_supplier_id uuid, _reason text, _credit_date date, _lines jsonb, _supplier_reference text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AP'); RETURN qerp_module_internal.create_supplier_credit_note($1,$2,$3,$4,$5); END;$function$;
REVOKE ALL ON FUNCTION public.apply_supplier_credit_note(uuid, uuid, numeric, date), public.refund_supplier_credit(text, uuid, numeric, date, text, text, uuid),
  public.create_supplier_credit_note(uuid, text, date, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_supplier_credit_note(uuid, uuid, numeric, date), public.refund_supplier_credit(text, uuid, numeric, date, text, text, uuid),
  public.create_supplier_credit_note(uuid, text, date, jsonb, text) TO authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC, anon, authenticated, service_role;

-- ─── Lecteurs : un crédit remboursé n'est plus disponible ───
SELECT qerp_module_internal.patch_function('public.journal_for_source(text)', $o$WHEN 'ap_advance' THEN 'BQ'$o$, $n$WHEN 'ap_advance' THEN 'BQ' WHEN 'ap_refund' THEN 'BQ'$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.adopt_ledger_entries(uuid)', $o$WHEN _e.source = 'ar_refund' THEN 'refund'$o$, $n$WHEN _e.source IN ('ar_refund', 'ap_refund') THEN 'refund'$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)', $o$      ('ap_supplier_advances', 'journal_entry_id', 'une avance fournisseur (Comptes fournisseurs)'),$o$,
$n$      ('ap_supplier_advances', 'journal_entry_id', 'une avance fournisseur (Comptes fournisseurs)'),
      ('ap_supplier_refunds', 'journal_entry_id', 'un remboursement fournisseur (Comptes fournisseurs)'),$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.apply_supplier_advance(uuid,uuid,numeric,date)',
$o$  IF _amount > _adv.amount - _adv.amount_applied THEN
    RAISE EXCEPTION 'Montant supérieur au disponible de l''avance (%)', _adv.amount - _adv.amount_applied USING$o$,
$n$  IF _amount > _adv.amount - _adv.amount_applied - _adv.amount_refunded THEN
    RAISE EXCEPTION 'Montant supérieur au disponible de l''avance (%)', _adv.amount - _adv.amount_applied - _adv.amount_refunded USING$n$);
-- Une avance ouverte retient aussi le jeu de comptes du fournisseur, comme un acompte retient celui du client.
SELECT qerp_module_internal.patch_function('public.posting_member_has_open_items(text,uuid)',
$o$WHERE c.supplier_id = _id AND c.total - c.amount_allocated > 0.005)$o$,
$n$WHERE c.supplier_id = _id AND c.total - c.amount_allocated - c.amount_refunded > 0.005)
      OR EXISTS (SELECT 1 FROM public.ap_supplier_advances a WHERE a.supplier_id = _id AND a.amount - a.amount_applied - a.amount_refunded > 0.005)$n$);
SELECT qerp_module_internal.patch_function('public.ap_aging_at(date)',
$o$       AND p.payment_type = 'ap_credit' AND p.payment_date <= _as_of
     GROUP BY p.source_ap_credit_note_id$o$,
$n$       AND p.payment_type = 'ap_credit' AND p.payment_date <= _as_of
     GROUP BY p.source_ap_credit_note_id
  ),
  refunded AS (
    SELECT r.credit_note_id, sum(r.amount) AS amount FROM public.ap_supplier_refunds r, t
     WHERE r.tenant_id = t.id AND r.credit_note_id IS NOT NULL AND r.refund_date <= _as_of GROUP BY r.credit_note_id$n$);
SELECT qerp_module_internal.patch_function('public.ap_aging_at(date)',
$o$    LEFT JOIN allocated a ON a.credit_note_id = c.id
   WHERE c.credit_date <= _as_of AND c.total - coalesce(a.amount, 0) <> 0$o$,
$n$    LEFT JOIN allocated a ON a.credit_note_id = c.id
    LEFT JOIN refunded rf ON rf.credit_note_id = c.id
   WHERE c.credit_date <= _as_of AND c.total - coalesce(a.amount, 0) - coalesce(rf.amount, 0) <> 0$n$);
SELECT qerp_module_internal.patch_function('public.ap_aging_at(date)',
$o$         -c.total, -coalesce(a.amount, 0), -(c.total - coalesce(a.amount, 0)),$o$,
$n$         -c.total, -coalesce(a.amount, 0) - coalesce(rf.amount, 0), -(c.total - coalesce(a.amount, 0) - coalesce(rf.amount, 0)),$n$);
SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation_ledgers(date)',
$o$(SELECT COALESCE(SUM(c.total - c.amount_allocated
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_ap_credit_note_id = c.id AND x.payment_date > _as_of), 0)), 0)$o$,
$n$(SELECT COALESCE(SUM(c.total - c.amount_allocated - c.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_ap_credit_note_id = c.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ap_supplier_refunds x WHERE x.credit_note_id = c.id AND x.refund_date > _as_of), 0)), 0)$n$);
SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation_ledgers(date)',
$o$(SELECT COALESCE(SUM(a.amount - a.amount_applied
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_supplier_advance_id = a.id AND x.payment_date > _as_of), 0)), 0)$o$,
$n$(SELECT COALESCE(SUM(a.amount - a.amount_applied - a.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_supplier_advance_id = a.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ap_supplier_refunds x WHERE x.advance_id = a.id AND x.refund_date > _as_of), 0)), 0)$n$);
-- Déclaration de TVA : lignes de l'avoir quand il en a, sinon son en-tête.
SELECT qerp_module_internal.patch_function('public.vat_return_documents(uuid,date,date)',
$o$  SELECT 'input', 'ap_credit_note', NULL, -c.subtotal, -c.tax_amount, e.status
    FROM public.ap_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')$o$,
$n$  SELECT 'input', 'ap_credit_note', l.tax_code_id, -l.net_amount, -l.tax_amount, e.status
    FROM public.ap_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
    JOIN public.ap_credit_note_lines l ON l.credit_note_id = c.id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
  UNION ALL
  SELECT 'input', 'ap_credit_note', NULL, -c.subtotal, -c.tax_amount, e.status
    FROM public.ap_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.ap_credit_note_lines l WHERE l.credit_note_id = c.id)$n$);

SELECT public.install_tenant_isolation_triggers();
