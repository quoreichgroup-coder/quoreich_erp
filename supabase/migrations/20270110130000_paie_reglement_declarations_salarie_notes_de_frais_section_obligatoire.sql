-- V458 — Grand livre et paie, troisième tranche (audit 60 : D6, D7 c, D8).
--
-- D6  : le règlement d'une déclaration (organismes sociaux, impôt sur salaires) devient une pièce : il solde le
--       compte de la dette par une écriture de banque liée à la déclaration, et s'annule avec motif. La
--       déclaration ne lit plus que les cycles comptabilisés.
-- D7c : les lignes des notes de frais et des avances de frais sur les comptes du personnel portent le salarié,
--       pour que le solde par salarié d'un compte commun avec la paie soit exact.
-- D8  : le précontrôle d'un cycle signale le salarié sans section quand un axe analytique est obligatoire sur
--       un compte de charges de paie ; l'approbation est alors refusée, comme pour tout autre constat.

-- ─── 1. D6 : règlements de déclarations ───
CREATE TABLE public.payroll_declaration_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  payment_number text NOT NULL,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  kind text NOT NULL CHECK (kind IN ('social', 'tax')),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  payment_date date NOT NULL,
  bank_account_id uuid NOT NULL REFERENCES public.bank_accounts(id),
  reference text,
  journal_entry_id uuid NOT NULL REFERENCES public.journal_entries(id),
  bank_transaction_id uuid REFERENCES public.bank_transactions(id),
  status text NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'cancelled')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at date,
  cancelled_by uuid,
  cancel_reason text,
  cancel_entry_id uuid REFERENCES public.journal_entries(id),
  cancel_transaction_id uuid REFERENCES public.bank_transactions(id),
  UNIQUE (tenant_id, payment_number),
  CHECK ((status = 'cancelled') = (cancel_entry_id IS NOT NULL))
);
CREATE INDEX payroll_declaration_payments_period_idx ON public.payroll_declaration_payments (tenant_id, period, kind);
CREATE INDEX payroll_declaration_payments_entry_idx ON public.payroll_declaration_payments (journal_entry_id);
CREATE INDEX payroll_declaration_payments_cancel_entry_idx ON public.payroll_declaration_payments (cancel_entry_id) WHERE cancel_entry_id IS NOT NULL;
COMMENT ON TABLE public.payroll_declaration_payments IS 'Règlements des déclarations de paie (organismes sociaux, impôt) : écrits par les seules fonctions de la base (V458)';
ALTER TABLE public.payroll_declaration_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture paie" ON public.payroll_declaration_payments FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'hr.view_payroll'));
CREATE POLICY company_module_read ON public.payroll_declaration_payments AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_insert ON public.payroll_declaration_payments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_update ON public.payroll_declaration_payments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('HR'))) WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_delete ON public.payroll_declaration_payments AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('HR')));
REVOKE ALL ON public.payroll_declaration_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payroll_declaration_payments TO authenticated;

-- Dette constatée pour une période : ce que les écritures des cycles comptabilisés ont porté au compte du rôle.
-- Un compte remplacé (replace_gl_account, migration de plan) garde ses lignes passées : les lectures de la paie
-- prennent le compte du rôle ET ses prédécesseurs, sinon une période non réglée afficherait un dû de 0 après
-- un changement de compte. Les prédécesseurs sont de la même société (clé étrangère composée de replaced_by).
CREATE FUNCTION public.gl_accounts_with_predecessors(_accounts uuid[]) RETURNS uuid[]
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH RECURSIVE chain(id) AS (
    SELECT a FROM unnest(_accounts) a WHERE a IS NOT NULL
    UNION
    SELECT g.id FROM public.gl_accounts g JOIN chain c ON g.replaced_by = c.id
  )
  SELECT COALESCE(array_agg(id), '{}') FROM chain
$function$;
REVOKE ALL ON FUNCTION public.gl_accounts_with_predecessors(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_accounts_with_predecessors(uuid[]) TO authenticated, qerp_api;

-- (ou à un compte qu'il a remplacé). _except_run : dette des AUTRES cycles, pour le garde de contre-passation.
CREATE FUNCTION qerp_module_internal.payroll_declaration_due(_tenant uuid, _period text, _kind text, _except_run uuid DEFAULT NULL) RETURNS numeric
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(SUM(jl.credit - jl.debit), 0)
    FROM public.payroll_runs r JOIN public.journal_lines jl ON jl.entry_id = r.journal_entry_id
   WHERE r.tenant_id = _tenant AND r.period = _period AND r.status = 'posted'
     AND (_except_run IS NULL OR r.id <> _except_run)
     AND jl.account_id = ANY(public.gl_accounts_with_predecessors(ARRAY[
           public.posting_account(_tenant, CASE _kind WHEN 'social' THEN 'PAYROLL_SOCIAL' ELSE 'PAYROLL_TAX' END)]))
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.payroll_declaration_due(uuid, text, text, uuid) FROM PUBLIC;

-- Contre-passer un cycle dont la déclaration est réglée laisserait la dette en débit et un reste dû négatif
-- (même famille que le salaire payé, V456) : refus tant que le réglé dépasse la dette des autres cycles.
DO $migration$
DECLARE
  _def text := pg_get_functiondef('qerp_module_internal.reverse_payroll_run(uuid, text, date)'::regprocedure);
  _anchor constant text := '  _entry := COALESCE(_run.journal_entry_id,';
  _block constant text := $block$  DECLARE _k text; _paid numeric;
  BEGIN
    FOREACH _k IN ARRAY ARRAY['social', 'tax'] LOOP
      SELECT COALESCE(sum(p.amount), 0) INTO _paid FROM public.payroll_declaration_payments p
       WHERE p.tenant_id = _tenant AND p.period = _run.period AND p.kind = _k AND p.status = 'paid';
      IF _paid > qerp_module_internal.payroll_declaration_due(_tenant, _run.period, _k, _run_id) THEN
        RAISE EXCEPTION 'Contre-passation refusée : la déclaration de % (%) est réglée (%). Annulez d''abord le règlement de la déclaration.',
          _run.period, CASE _k WHEN 'social' THEN 'cotisations sociales' ELSE 'impôt sur salaires' END, _paid
          USING ERRCODE = 'QG028';
      END IF;
    END LOOP;
  END;

$block$;
BEGIN
  IF (length(_def) - length(replace(_def, _anchor, ''))) / length(_anchor) <> 1 THEN
    RAISE EXCEPTION 'Contre-passation de la paie : point d''insertion introuvable ou multiple';
  END IF;
  EXECUTE replace(_def, _anchor, _block || _anchor);
END $migration$;

CREATE FUNCTION public.payroll_declaration_dues(_period text)
 RETURNS TABLE(kind text, account_code text, due numeric, paid numeric, remaining numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501';
  END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période attendue au format AAAA-MM' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT k.kind, (SELECT g.code::text FROM public.gl_accounts g WHERE g.id = public.posting_account(_tenant, k.role)),
         round(d.due, 2), round(p.paid, 2), round(d.due - p.paid, 2)
    FROM (VALUES ('social'::text, 'PAYROLL_SOCIAL'::text), ('tax', 'PAYROLL_TAX')) k(kind, role)
    CROSS JOIN LATERAL (SELECT qerp_module_internal.payroll_declaration_due(_tenant, _period, k.kind) AS due) d
    CROSS JOIN LATERAL (SELECT COALESCE(SUM(x.amount), 0) AS paid FROM public.payroll_declaration_payments x
                         WHERE x.tenant_id = _tenant AND x.period = _period AND x.kind = k.kind AND x.status = 'paid') p;
END $function$;
REVOKE ALL ON FUNCTION public.payroll_declaration_dues(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_declaration_dues(text) TO authenticated;

CREATE FUNCTION public.record_payroll_declaration_payment(_period text, _kind text, _amount numeric, _bank_account_id uuid,
                                                          _payment_date date, _reference text DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _d date := COALESCE(_payment_date, CURRENT_DATE); _amt numeric := round(COALESCE(_amount, 0), 2);
  _remaining numeric; _debt uuid; _bank_gl uuid; _entry uuid; _txn uuid; _id uuid; _number text; _label text;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_payment_approve') THEN
    RAISE EXCEPTION 'Droit requis : approuver les paiements de paie (hr.payroll_payment_approve)' USING ERRCODE = '42501';
  END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période attendue au format AAAA-MM' USING ERRCODE = '22023';
  END IF;
  IF _kind IS NULL OR _kind NOT IN ('social', 'tax') THEN
    RAISE EXCEPTION 'Nature de déclaration inconnue : organismes sociaux (social) ou impôt sur salaires (tax)' USING ERRCODE = '22023';
  END IF;
  IF _amt <= 0 THEN RAISE EXCEPTION 'Le montant réglé doit être positif' USING ERRCODE = 'QG028'; END IF;
  -- Un règlement à la fois par société : le reste dû se lit et s'écrit sans concurrence.
  PERFORM pg_advisory_xact_lock(hashtext('payroll_declaration:' || _tenant::text));
  _remaining := qerp_module_internal.payroll_declaration_due(_tenant, _period, _kind)
              - COALESCE((SELECT SUM(x.amount) FROM public.payroll_declaration_payments x
                           WHERE x.tenant_id = _tenant AND x.period = _period AND x.kind = _kind AND x.status = 'paid'), 0);
  IF _amt > round(_remaining, 2) THEN
    RAISE EXCEPTION 'Le montant (%) dépasse ce qui reste dû pour % (%) : seuls les cycles comptabilisés constatent une dette', _amt, _period, round(_remaining, 2)
      USING ERRCODE = 'QG028';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.id = _bank_account_id AND b.tenant_id = _tenant AND b.is_active) THEN
    RAISE EXCEPTION 'Compte de trésorerie introuvable ou inactif dans la société courante' USING ERRCODE = '42501';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY');
  _debt := public.require_posting_account(_tenant, CASE _kind WHEN 'social' THEN 'PAYROLL_SOCIAL' ELSE 'PAYROLL_TAX' END);
  _bank_gl := public.treasury_gl_account(_tenant, _bank_account_id, NULL);
  _number := 'RGD-' || _period || '-' || lpad((1 + (SELECT count(*) FROM public.payroll_declaration_payments x
                                                    WHERE x.tenant_id = _tenant AND x.period = _period))::text, 3, '0');
  _label := 'Règlement ' || CASE _kind WHEN 'social' THEN 'des cotisations sociales' ELSE 'de l''impôt sur salaires' END
            || ' de ' || _period || ' (' || _number || ')' || COALESCE(' : ' || NULLIF(btrim(_reference), ''), '');
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-PAYDCL-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6),
          _d, left(_label, 500), 'payroll_payment', 'draft', auth.uid())
  RETURNING id INTO _entry;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _debt, _amt, 0, left(_label, 500));
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _bank_gl, 0, _amt, left(_label, 500));
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  _txn := public.record_treasury_line(_tenant, _bank_account_id, _d, -_amt, 'payroll', left(_label, 500), _number, _entry, NULL, _debt);
  INSERT INTO public.payroll_declaration_payments (tenant_id, payment_number, period, kind, amount, payment_date, bank_account_id,
                                                   reference, journal_entry_id, bank_transaction_id, created_by)
  VALUES (_tenant, _number, _period, _kind, _amt, _d, _bank_account_id, NULLIF(btrim(_reference), ''), _entry, _txn, auth.uid())
  RETURNING id INTO _id;
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION public.record_payroll_declaration_payment(text, text, numeric, uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_payroll_declaration_payment(text, text, numeric, uuid, date, text) TO authenticated;

CREATE FUNCTION public.cancel_payroll_declaration_payment(_payment_id uuid, _reason text, _date date DEFAULT CURRENT_DATE)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _p public.payroll_declaration_payments%ROWTYPE;
  _motif text := btrim(COALESCE(_reason, '')); _d date := COALESCE(_date, CURRENT_DATE);
  _debt uuid; _bank_gl uuid; _entry uuid; _txn uuid; _label text;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_payment_approve') THEN
    RAISE EXCEPTION 'Droit requis : approuver les paiements de paie (hr.payroll_payment_approve)' USING ERRCODE = '42501';
  END IF;
  IF length(_motif) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE = 'QG028'; END IF;
  SELECT * INTO _p FROM public.payroll_declaration_payments WHERE id = _payment_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Règlement introuvable dans la société courante' USING ERRCODE = '42501'; END IF;
  IF _p.status <> 'paid' THEN RAISE EXCEPTION 'Ce règlement est déjà annulé' USING ERRCODE = 'QG028'; END IF;
  IF (SELECT s.payment_cancel_second_person FROM qerp_module_internal.payroll_ledger_setting_of(_tenant) s)
     AND _p.created_by IS NOT DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''annulation revient à une autre personne que celle qui a saisi le règlement' USING ERRCODE = 'QG028';
  END IF;
  IF _d < _p.payment_date THEN
    RAISE EXCEPTION 'L''annulation ne peut pas être datée avant le règlement (%)', to_char(_p.payment_date, 'DD/MM/YYYY') USING ERRCODE = 'QG028';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.id = _p.bank_transaction_id
              AND (t.is_reconciled OR EXISTS (SELECT 1 FROM public.bank_statement_lines sl WHERE sl.matched_transaction_id = t.id))) THEN
    RAISE EXCEPTION 'Le mouvement de banque de ce règlement est rapproché d''un relevé : la banque l''a exécuté. Détachez d''abord la ligne de relevé dans Trésorerie → Contrôle si le rapprochement est faux.'
      USING ERRCODE = 'QG023';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY');
  -- Les comptes sont ceux de l'écriture d'origine, même si le paramétrage a changé depuis.
  SELECT jl.account_id INTO _debt FROM public.journal_lines jl WHERE jl.entry_id = _p.journal_entry_id AND jl.debit > 0 LIMIT 1;
  SELECT jl.account_id INTO _bank_gl FROM public.journal_lines jl WHERE jl.entry_id = _p.journal_entry_id AND jl.credit > 0 LIMIT 1;
  _label := 'Annulation du règlement ' || _p.payment_number || ' : ' || _motif;
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-PAYDCA-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6),
          _d, left(_label, 500), 'payroll_payment', 'draft', auth.uid())
  RETURNING id INTO _entry;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _bank_gl, _p.amount, 0, left(_label, 500));
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _debt, 0, _p.amount, left(_label, 500));
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  _txn := public.record_treasury_line(_tenant, _p.bank_account_id, _d, _p.amount, 'payroll', left(_label, 500), _p.payment_number, _entry, NULL, _debt);
  UPDATE public.payroll_declaration_payments
     SET status = 'cancelled', cancelled_at = _d, cancelled_by = auth.uid(), cancel_reason = _motif,
         cancel_entry_id = _entry, cancel_transaction_id = _txn
   WHERE id = _payment_id;
  RETURN _entry;
END $function$;
REVOKE ALL ON FUNCTION public.cancel_payroll_declaration_payment(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_payroll_declaration_payment(uuid, text, date) TO authenticated;

-- Les deux écritures appartiennent au règlement : elles ne se contrepassent pas depuis le grand livre.
CREATE OR REPLACE FUNCTION qerp_module_internal.journal_entry_document(_entry uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _ref record; _found boolean;
BEGIN
  FOR _ref IN SELECT * FROM (VALUES
      ('ar_invoices', 'journal_entry_id', 'une facture client (Comptes clients : émettre un avoir)'),
      ('ar_credit_notes', 'journal_entry_id', 'un avoir client (Comptes clients)'),
      ('ar_customer_advances', 'journal_entry_id', 'un acompte client (Comptes clients)'),
      ('ar_customer_refunds', 'journal_entry_id', 'un remboursement client (Comptes clients)'),
      ('ap_invoices', 'journal_entry_id', 'une facture fournisseur (Comptes fournisseurs : établir un avoir)'),
      ('ap_credit_notes', 'journal_entry_id', 'un avoir fournisseur (Comptes fournisseurs)'),
      ('ap_supplier_advances', 'journal_entry_id', 'une avance fournisseur (Comptes fournisseurs)'),
      ('payments', 'journal_entry_id', 'un règlement (annuler le règlement dans son module)'),
      ('stock_movements', 'journal_entry_id', 'un mouvement de stock (Stocks)'),
      ('grni_ledger', 'journal_entry_id', 'une réception non facturée (Approvisionnement)'),
      ('import_file_transfers', 'journal_entry_id', 'un transfert de dossier d''import (Approvisionnement)'),
      ('import_files', 'allocation_entry_id', 'une répartition de frais d''approche (Approvisionnement : dossier d''import)'),
      ('payroll_runs', 'journal_entry_id', 'un cycle de paie (Ressources humaines : contrepasser le cycle)'),
      ('payroll_runs', 'reversal_entry_id', 'la contre-passation d''un cycle de paie (Ressources humaines : créer un nouveau cycle ou une régularisation)'),
      ('payroll_payment_lines', 'journal_entry_id', 'un paiement de paie (Ressources humaines : annuler le paiement)'),
      ('payroll_payment_lines', 'cancel_entry_id', 'l''annulation d''un paiement de paie (Ressources humaines : payer de nouveau le salaire)'),
      ('payroll_declaration_payments', 'journal_entry_id', 'le règlement d''une déclaration de paie (Ressources humaines : annuler le règlement)'),
      ('payroll_declaration_payments', 'cancel_entry_id', 'l''annulation du règlement d''une déclaration de paie (Ressources humaines)'),
      ('payroll_salary_advances', 'journal_entry_id', 'une avance sur salaire (Ressources humaines)'),
      ('payroll_salary_advances', 'reversal_entry_id', 'l''annulation d''une avance sur salaire (Ressources humaines)'),
      ('depreciation_runs', 'journal_entry_id', 'un calcul d''amortissements (Immobilisations)'),
      ('depreciation_entries', 'journal_entry_id', 'un amortissement (Immobilisations)'),
      ('asset_disposals', 'journal_entry_id', 'une cession d''immobilisation (Immobilisations)'),
      ('assets', 'source_reclass_entry_id', 'le reclassement d''une acquisition d''immobilisation (Immobilisations : annuler l''acquisition)'),
      ('asset_disposal_cancellations', 'journal_entry_id', 'une cession d''immobilisation annulée (Immobilisations)'),
      ('asset_disposal_cancellations', 'reversal_entry_id', 'l''annulation d''une cession d''immobilisation (Immobilisations)'),
      ('expense_reports', 'journal_entry_id', 'une note de frais (Notes de frais)'),
      ('expense_reports', 'payment_journal_entry_id', 'le paiement d''une note de frais (Notes de frais)'),
      ('expense_advances', 'journal_entry_id', 'une avance de frais (Notes de frais)'),
      ('expense_advance_movements', 'journal_entry_id', 'une avance de frais (Notes de frais)'),
      ('project_costs', 'journal_entry_id', 'un coût de projet (Projets)')
    ) AS v(tbl, col, label)
  LOOP
    -- Une table absente (module non installé sur cette base) est ignorée, jamais une erreur.
    CONTINUE WHEN to_regclass('public.' || _ref.tbl) IS NULL;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', _ref.tbl, _ref.col) INTO _found USING _entry;
    IF _found THEN RETURN _ref.label; END IF;
  END LOOP;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.journal_entry_document(uuid) FROM PUBLIC;

-- La déclaration ne lit plus que les cycles comptabilisés : seul un cycle comptabilisé constate une dette.
DO $migration$
DECLARE
  _def text := pg_get_functiondef('qerp_module_internal.payroll_declaration(text)'::regprocedure);
  _old constant text := 'r.status IN (''approved'', ''posted'')';
BEGIN
  IF position(_old IN _def) = 0 THEN RAISE EXCEPTION 'Déclaration de paie : sélection des cycles introuvable'; END IF;
  EXECUTE replace(_def, _old, 'r.status = ''posted''');
END $migration$;

-- Concordance : cotisations et impôt restant dus, règlements déduits.
CREATE OR REPLACE FUNCTION public.payroll_ledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('HR') ci-dessous ; module inactif = aucune ligne */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _tol numeric; _off text[];
  _acc uuid[]; _doc numeric; _led numeric; _other numeric; _n bigint; _pend numeric; _nolink bigint;
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('HR') THEN RETURN; END IF;
  -- Totaux de paie réservés à qui voit la paie ou contrôle le grand livre : dans une société à un salarié,
  -- un total est un salaire.
  IF NOT (COALESCE(public.has_permission(auth.uid(), 'hr.view_payroll'), false)
       OR COALESCE(public.has_permission(auth.uid(), 'accounting.controls'), false)) THEN RETURN; END IF;
  SELECT s.subledger_tolerance, s.disabled_checks INTO _tol, _off FROM public.gl_control_setting() s;
  _tol := COALESCE(_tol, 0); _off := COALESCE(_off, '{}');
  _as_of := COALESCE(_as_of, current_date);

  -- 4.1 Net à payer : cycles comptabilisés, moins cycles contrepassés, moins salaires payés (un paiement
  -- annulé compte comme payé jusqu'à la veille de son annulation).
  IF NOT ('RECON_PAY_NET' = ANY (_off)) THEN
    SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _acc FROM public.posting_role_accounts('PAYROLL_NET_PAYABLE') a;
    SELECT COALESCE(SUM(x.amount), 0) INTO _doc FROM (
      SELECT (SELECT COALESCE(SUM(pl.net), 0) FROM public.payroll_lines pl WHERE pl.run_id = r.id) AS amount
        FROM public.payroll_runs r JOIN public.journal_entries je ON je.id = r.journal_entry_id
       WHERE r.tenant_id = _tenant AND je.entry_date <= _as_of
      UNION ALL
      SELECT -(SELECT COALESCE(SUM(pl.net), 0) FROM public.payroll_lines pl WHERE pl.run_id = r.id)
        FROM public.payroll_runs r JOIN public.journal_entries je ON je.id = r.reversal_entry_id
       WHERE r.tenant_id = _tenant AND je.entry_date <= _as_of
      UNION ALL
      SELECT -l.amount FROM public.payroll_payment_lines l
       WHERE l.tenant_id = _tenant AND l.result_date <= _as_of
         AND (l.status = 'paid' OR (l.cancel_entry_id IS NOT NULL AND l.cancelled_at > _as_of))
    ) x;
    -- Grand livre : lignes du compte portées par les écritures de paie et leurs contre-passations.
    -- Passage différé au grand livre (V162) : une écriture « pending » n'y est pas encore, une écriture
    -- « consolidated » y est par son écriture de regroupement, qui n'est donc pas recomptée ici.
    SELECT COALESCE(SUM(jl.credit - jl.debit) FILTER (WHERE p.is_payroll AND je.status <> 'pending'), 0),
           COALESCE(SUM(jl.credit - jl.debit) FILTER (WHERE NOT p.is_payroll AND je.status <> 'pending'), 0),
           count(*) FILTER (WHERE NOT p.is_payroll AND je.status <> 'pending'),
           COALESCE(SUM(jl.credit - jl.debit) FILTER (WHERE p.is_payroll AND je.status = 'pending'), 0)
      INTO _led, _other, _n, _pend
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
      CROSS JOIN LATERAL (SELECT je.source IN ('payroll', 'payroll_payment')
                              OR EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.reversal_entry_id = je.id) AS is_payroll) p
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed', 'consolidated', 'pending') AND je.entry_date <= _as_of
       AND NOT EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = je.id)
       AND jl.account_id = ANY (_acc);
    SELECT count(*) INTO _nolink FROM public.payroll_runs r
     WHERE r.tenant_id = _tenant AND r.status IN ('posted', 'reversed') AND r.journal_entry_id IS NULL;
    RETURN QUERY SELECT 'PAY_NET'::text, 'Paie : net à payer aux salariés / compte de rémunérations dues'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass'
           WHEN _pend <> 0 AND abs(round(_doc - _led - _pend, 2)) <= _tol THEN 'pending' ELSE 'warning' END,
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'Cycles, paiements et grand livre concordent.'
           WHEN _pend <> 0 AND abs(round(_doc - _led - _pend, 2)) <= _tol THEN 'Cycles et paiements concordent avec leurs écritures.'
           ELSE 'Écart entre les cycles et paiements de paie et leurs écritures. Causes possibles : cycle comptabilisé avant la ventilation par salarié, écriture de paie modifiée, paiement marqué sans écriture.' END
        || CASE WHEN _pend <> 0 THEN format(' Dont %s en attente de passage au grand livre.', round(_pend, 2)) ELSE '' END
        || CASE WHEN _nolink > 0 THEN format(' %s cycle(s) comptabilisé(s) sans écriture liée ne sont pas comptés.', _nolink) ELSE '' END
        || CASE WHEN _other <> 0 OR _n > 0 THEN format(' Le compte porte aussi %s ligne(s) hors paie pour %s (notes de frais, écritures manuelles) : solde total du compte %s.', _n, round(_other, 2), round(_led + _other, 2)) ELSE '' END;
  END IF;

  -- 4.2 Avances sur salaire : information (le compte peut être partagé avec les avances de frais).
  IF NOT ('RECON_PAY_ADVANCES' = ANY (_off)) THEN
    SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _acc FROM public.posting_role_accounts('PAYROLL_ADVANCE_RECEIVABLE') a;
    -- Reste à récupérer : avance versée, moins les retenues approuvées des cycles comptabilisés à cette date.
    SELECT COALESCE(SUM(a.amount - COALESCE((
             SELECT SUM(v.amount) FROM public.payroll_salary_advance_recoveries rc
               JOIN public.payroll_run_variables v ON v.id = rc.variable_id AND v.tenant_id = rc.tenant_id AND v.status = 'approved'
               JOIN public.payroll_runs pr ON pr.id = rc.run_id AND pr.tenant_id = rc.tenant_id
               JOIN public.journal_entries pe ON pe.id = pr.journal_entry_id AND pe.entry_date <= _as_of
              WHERE rc.advance_id = a.id AND rc.tenant_id = _tenant
                AND NOT EXISTS (SELECT 1 FROM public.journal_entries rv WHERE rv.id = pr.reversal_entry_id AND rv.entry_date <= _as_of)), 0)), 0)
      INTO _doc FROM public.payroll_salary_advances a
     WHERE a.tenant_id = _tenant AND a.journal_entry_id IS NOT NULL AND a.paid_at <= _as_of
       AND (a.reversed_at IS NULL OR a.reversed_at > _as_of);
    SELECT COALESCE(SUM(jl.debit - jl.credit), 0) INTO _led
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
    RETURN QUERY SELECT 'PAY_ADVANCES'::text, 'Paie : avances sur salaire restant à récupérer / compte d''avances au personnel'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass' ELSE 'info' END,
      'Avances versées, moins les retenues des cycles comptabilisés, face au solde du compte. Le compte peut aussi porter les avances de frais.'::text;
  END IF;

  -- 4.3 Organismes sociaux et 4.4 impôt sur salaires : constaté par les cycles, moins les règlements de
  -- déclarations (V458). Reste une information : une cotisation peut avoir son propre compte.
  IF NOT ('RECON_PAY_SOCIAL' = ANY (_off)) THEN
    SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _acc FROM public.posting_role_accounts('PAYROLL_SOCIAL') a;
    SELECT COALESCE(SUM(c.amount), 0) INTO _doc
      FROM public.payroll_component_lines c JOIN public.payroll_runs r ON r.id = c.run_id
      JOIN public.journal_entries je ON je.id = r.journal_entry_id
     WHERE c.tenant_id = _tenant AND c.source_type = 'contribution' AND c.kind IN ('deduction', 'employer_charge')
       AND je.entry_date <= _as_of
       AND NOT EXISTS (SELECT 1 FROM public.journal_entries rv WHERE rv.id = r.reversal_entry_id AND rv.entry_date <= _as_of);
    -- V458 : ce qui a été réglé aux organismes ou à l'État n'est plus dû (un règlement annulé compte comme
    -- réglé jusqu'à la veille de son annulation).
    _doc := _doc - COALESCE((SELECT SUM(p.amount) FROM public.payroll_declaration_payments p
              WHERE p.tenant_id = _tenant AND p.kind = 'social' AND p.payment_date <= _as_of
                AND (p.status = 'paid' OR p.cancelled_at > _as_of)), 0);
    SELECT COALESCE(SUM(jl.credit - jl.debit), 0) INTO _led
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
    RETURN QUERY SELECT 'PAY_SOCIAL'::text, 'Paie : cotisations restant dues aux organismes / compte des organismes sociaux'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass' ELSE 'info' END,
      'Cotisations des cycles comptabilisés, moins les règlements de déclarations, face au solde du compte. Un écart vient d''une cotisation portée sur un compte qui lui est propre, ou d''une écriture passée hors de la paie.'::text;
  END IF;
  IF NOT ('RECON_PAY_TAX' = ANY (_off)) THEN
    SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _acc FROM public.posting_role_accounts('PAYROLL_TAX') a;
    SELECT COALESCE(SUM(pl.taxes), 0) INTO _doc
      FROM public.payroll_lines pl JOIN public.payroll_runs r ON r.id = pl.run_id
      JOIN public.journal_entries je ON je.id = r.journal_entry_id
     WHERE r.tenant_id = _tenant AND je.entry_date <= _as_of
       AND NOT EXISTS (SELECT 1 FROM public.journal_entries rv WHERE rv.id = r.reversal_entry_id AND rv.entry_date <= _as_of);
    -- V458 : ce qui a été réglé aux organismes ou à l'État n'est plus dû (un règlement annulé compte comme
    -- réglé jusqu'à la veille de son annulation).
    _doc := _doc - COALESCE((SELECT SUM(p.amount) FROM public.payroll_declaration_payments p
              WHERE p.tenant_id = _tenant AND p.kind = 'tax' AND p.payment_date <= _as_of
                AND (p.status = 'paid' OR p.cancelled_at > _as_of)), 0);
    SELECT COALESCE(SUM(jl.credit - jl.debit), 0) INTO _led
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
    RETURN QUERY SELECT 'PAY_TAX'::text, 'Paie : impôt sur salaires restant à reverser / compte de l''État'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass' ELSE 'info' END,
      'Impôt retenu par les cycles comptabilisés, moins les règlements de déclarations, face au solde du compte. Un écart vient d''une écriture passée hors de la paie.'::text;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.payroll_ledger_reconciliation(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_ledger_reconciliation(date) TO authenticated;

-- ─── 2. D7 c : le salarié sur les lignes de notes de frais et d'avances de frais ───
-- Une ligne figée garde son salarié (V185). Seule exception, pour le code de la base : renseigner le salarié
-- d'une ligne qui n'en porte pas. Montants, comptes et libellés restent intangibles, et un salarié déjà posé aussi.
DO $migration$
DECLARE
  _def text := pg_get_functiondef('public.protect_posted_lines()'::regprocedure);
  _new constant text := ',NEW.project,NEW.employee_id)';
  _old constant text := ',OLD.project,OLD.employee_id) THEN RETURN NEW; END IF;';
BEGIN
  IF position(_new IN _def) = 0 OR position(_old IN _def) = 0 THEN
    RAISE EXCEPTION 'Garde des lignes figées : comparaison du salarié introuvable';
  END IF;
  EXECUTE replace(replace(_def, _new, ',NEW.project)'), _old,
    ',OLD.project)' || E'\n      AND (NEW.employee_id IS NOT DISTINCT FROM OLD.employee_id OR OLD.employee_id IS NULL) THEN RETURN NEW; END IF;');
END $migration$;

CREATE FUNCTION public.stamp_expense_entry_employee() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _employee uuid; _tenant uuid; _entries uuid[];
BEGIN
  -- Une branche par table : PL/pgSQL prépare chaque expression d'un bloc (V30).
  IF TG_TABLE_NAME = 'expense_reports' THEN
    _employee := NEW.employee_id; _tenant := NEW.tenant_id;
    _entries := ARRAY[NEW.journal_entry_id, NEW.payment_journal_entry_id];
  ELSIF TG_TABLE_NAME = 'expense_advances' THEN
    _employee := NEW.employee_id; _tenant := NEW.tenant_id; _entries := ARRAY[NEW.journal_entry_id];
  ELSE
    SELECT a.employee_id, a.tenant_id INTO _employee, _tenant FROM public.expense_advances a WHERE a.id = NEW.advance_id;
    _entries := ARRAY[NEW.journal_entry_id];
  END IF;
  IF _employee IS NULL OR _tenant IS NULL THEN RETURN NEW; END IF;
  UPDATE public.journal_lines jl SET employee_id = _employee
   WHERE jl.entry_id = ANY (_entries) AND jl.employee_id IS NULL
     AND jl.account_id IN (public.posting_account(_tenant, 'EXPENSE_PAYABLE'), public.posting_account(_tenant, 'EXPENSE_ADVANCE'));
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.stamp_expense_entry_employee() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_expense_report_entry_employee AFTER INSERT OR UPDATE OF journal_entry_id, payment_journal_entry_id ON public.expense_reports
  FOR EACH ROW EXECUTE FUNCTION public.stamp_expense_entry_employee();
CREATE TRIGGER trg_expense_advance_entry_employee AFTER INSERT OR UPDATE OF journal_entry_id ON public.expense_advances
  FOR EACH ROW EXECUTE FUNCTION public.stamp_expense_entry_employee();
CREATE TRIGGER trg_expense_advance_movement_entry_employee AFTER INSERT OR UPDATE OF journal_entry_id ON public.expense_advance_movements
  FOR EACH ROW EXECUTE FUNCTION public.stamp_expense_entry_employee();

-- Historique : les écritures déjà passées reçoivent leur salarié (montants et comptes intacts).
UPDATE public.journal_lines jl SET employee_id = x.employee_id
  FROM (SELECT r.journal_entry_id AS entry_id, r.employee_id, r.tenant_id FROM public.expense_reports r WHERE r.journal_entry_id IS NOT NULL
        UNION ALL
        SELECT r.payment_journal_entry_id, r.employee_id, r.tenant_id FROM public.expense_reports r WHERE r.payment_journal_entry_id IS NOT NULL
        UNION ALL
        SELECT a.journal_entry_id, a.employee_id, a.tenant_id FROM public.expense_advances a WHERE a.journal_entry_id IS NOT NULL
        UNION ALL
        SELECT m.journal_entry_id, a.employee_id, a.tenant_id FROM public.expense_advance_movements m
          JOIN public.expense_advances a ON a.id = m.advance_id WHERE m.journal_entry_id IS NOT NULL) x
 WHERE jl.entry_id = x.entry_id AND jl.employee_id IS NULL AND x.employee_id IS NOT NULL
   AND jl.account_id IN (public.posting_account(x.tenant_id, 'EXPENSE_PAYABLE'), public.posting_account(x.tenant_id, 'EXPENSE_ADVANCE'));

-- ─── 3. D8 : section analytique obligatoire, au précontrôle ───
-- Le précontrôle garde son corps installé (V151, corrigé par V211) : un constat de plus y est inséré.
DO $migration$
DECLARE
  _def text := pg_get_functiondef('qerp_module_internal.precheck_payroll_run(uuid)'::regprocedure);
  _anchor constant text := '  IF _run.payroll_rules_snapshot IS NULL OR _run.payroll_country_code IS NULL OR _run.payroll_currency_code IS NULL THEN';
  _block constant text := $block$  -- V458 (D8) : axe analytique obligatoire sur un compte de charges de paie, salarié sans section.
  DECLARE _missing integer;
  BEGIN
  SELECT count(DISTINCT pl.employee_id) INTO _missing
    FROM public.payroll_lines pl
    JOIN public.analytic_axes a ON a.tenant_id = _tenant AND a.is_active
   WHERE pl.tenant_id = _tenant AND pl.run_id = _run_id
     AND NOT EXISTS (SELECT 1 FROM public.employee_analytics ea WHERE ea.employee_id = pl.employee_id AND ea.axis_id = a.id)
     AND EXISTS (SELECT 1 FROM public.gl_accounts g
                  WHERE g.id IN (public.posting_account(_tenant, 'PAYROLL_SALARIES'), public.posting_account(_tenant, 'PAYROLL_EMPLOYER_CHARGES'))
                    AND CASE WHEN g.analytic_policy IN ('required', 'forbidden') THEN g.analytic_policy
                             WHEN g.analytic_policy IS NULL THEN (SELECT ru.requirement FROM public.analytic_rules ru
                                                                   WHERE ru.axis_id = a.id AND g.code LIKE ru.account_prefix || '%'
                                                                   ORDER BY length(ru.account_prefix) DESC LIMIT 1) END = 'required');
  IF _missing > 0 THEN
    _findings := _findings || jsonb_build_array(format(
      '%s salarié(s) sans section sur un axe analytique obligatoire pour les charges de paie : renseignez la section dans la fiche du salarié.', _missing));
  END IF;
  END;
$block$;
BEGIN
  IF (length(_def) - length(replace(_def, _anchor, ''))) / length(_anchor) <> 1 THEN
    RAISE EXCEPTION 'Précontrôle de paie : point d''insertion introuvable';
  END IF;
  EXECUTE replace(_def, _anchor, _block || _anchor);
END $migration$;

SELECT public.install_tenant_isolation_triggers();
