-- V457 — Grand livre et paie (audit 60, décisions D2, D5, D7 a et b).
--
--   1. D2 : annulation d'un salaire payé. Une écriture inverse et un mouvement de trésorerie inverse pour
--      ce salarié seulement ; le salaire redevient payable dans un nouveau lot. Motif, droit d'approbation
--      des paiements, autre personne que celle qui a saisi le paiement (réglable), période Trésorerie
--      ouverte, refus si le mouvement d'origine est rapproché d'un relevé.
--   2. D5 : date de l'écriture d'un cycle, réglée par la société : dernier jour de la période travaillée
--      (par défaut) ou jour de paie. Les sociétés qui ont déjà des cycles comptabilisés gardent le jour de
--      paie, explicitement.
--   3. D7 : comptes de paie réservés au module (réglage, désactivé par défaut) ; le compte du net à payer,
--      des organismes sociaux et de l'impôt ne change pas tant qu'il porte un solde.

-- ─── 1. Paramètres ───
ALTER TABLE public.payroll_ledger_settings
  ADD COLUMN entry_date_mode text NOT NULL DEFAULT 'period_end' CHECK (entry_date_mode IN ('period_end', 'pay_date')),
  ADD COLUMN payment_cancel_second_person boolean NOT NULL DEFAULT true,
  ADD COLUMN reserve_gl_accounts boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.payroll_ledger_settings.entry_date_mode IS 'Date de l''écriture d''un cycle : period_end = dernier jour de la période, pay_date = jour de paie (V457)';

-- Une société qui a déjà comptabilisé des cycles au jour de paie continue ainsi : rien ne change pour elle
-- sans décision de son comptable.
INSERT INTO public.payroll_ledger_settings (tenant_id, entry_date_mode)
SELECT DISTINCT r.tenant_id, 'pay_date' FROM public.payroll_runs r
 WHERE r.journal_entry_id IS NOT NULL OR r.status IN ('posted', 'reversed')
ON CONFLICT (tenant_id) DO UPDATE SET entry_date_mode = 'pay_date';

-- Paramètres d'une société : réservé au code de la base.
CREATE FUNCTION qerp_module_internal.payroll_ledger_setting_of(_tenant uuid)
 RETURNS TABLE(close_control text, entry_date_mode text, payment_cancel_second_person boolean, reserve_gl_accounts boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(s.close_control, 'warning'), COALESCE(s.entry_date_mode, 'period_end'),
         COALESCE(s.payment_cancel_second_person, true), COALESCE(s.reserve_gl_accounts, false)
    FROM (SELECT 1) one LEFT JOIN public.payroll_ledger_settings s ON s.tenant_id = _tenant
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.payroll_ledger_setting_of(uuid) FROM PUBLIC;

CREATE FUNCTION public.payroll_ledger_settings_view()
 RETURNS TABLE(close_control text, entry_date_mode text, payment_cancel_second_person boolean, reserve_gl_accounts boolean)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('HR') ci-dessous ; module inactif = aucune ligne */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('HR') THEN RETURN; END IF;
  RETURN QUERY SELECT * FROM qerp_module_internal.payroll_ledger_setting_of(_tenant);
END $function$;
REVOKE ALL ON FUNCTION public.payroll_ledger_settings_view() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_ledger_settings_view() TO authenticated;

-- ─── 2. D5 : date de l'écriture du cycle ───
CREATE OR REPLACE FUNCTION qerp_module_internal.post_payroll_run(_run_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _run public.payroll_runs%ROWTYPE;
  _entry uuid; _line record; _line_id uuid; _number text; _count integer:=0; _date date;
BEGIN
  IF NOT coalesce(public.has_hr_perm(auth.uid(),'execute_payroll'),false) THEN
    RAISE EXCEPTION 'Permission refusée : exécuter la paie' USING ERRCODE='42501'; END IF;
  SELECT r.* INTO _run FROM public.payroll_runs r WHERE r.id=_run_id AND r.tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cycle introuvable' USING ERRCODE='42501'; END IF;
  IF _run.status<>'approved' THEN RAISE EXCEPTION 'Le cycle doit être approuvé avant comptabilisation' USING ERRCODE='QG028'; END IF;
  IF public.payroll_calculation_is_stale(_run_id) THEN
    RAISE EXCEPTION 'Le calcul est obsolète : recalculer et approuver avant comptabilisation' USING ERRCODE='QG028'; END IF;
  IF _run.payroll_rules_snapshot IS NULL OR _run.payroll_country_code IS NULL THEN
    RAISE EXCEPTION 'Photographie des règles absente' USING ERRCODE='QG028'; END IF;
  IF _run.run_kind='regular' AND _run.gross_total<=0 THEN
    RAISE EXCEPTION 'Cycle vide : aucune paie à comptabiliser' USING ERRCODE='QG028'; END IF;
  -- V457 (D5) : la charge d'une paie mensuelle appartient au mois travaillé. Une régularisation reste datée
  -- de son jour de paie : elle est constatée quand elle est décidée, même si son mois d'origine est clos.
  _date := CASE WHEN _run.run_kind='regular' AND _run.period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
                 AND (SELECT s.entry_date_mode FROM qerp_module_internal.payroll_ledger_setting_of(_tenant) s)='period_end'
                THEN (to_date(_run.period||'-01','YYYY-MM-DD') + interval '1 month - 1 day')::date
                ELSE _run.pay_date END;
  PERFORM public.assert_fiscal_period_open(_tenant,_date,'PAYROLL');
  _number:='JE-PAY-'||_run.period||'-'||substr(_run_id::text,1,8);
  INSERT INTO public.journal_entries(tenant_id,entry_number,entry_date,description,source,status,created_by)
    VALUES(_tenant,_number,_date,CASE WHEN _run.run_kind='regularization' THEN 'Régularisation paie ' ELSE 'Paie ' END
      ||_run.period||' ('||_run.payroll_country_code||')','payroll','draft',auth.uid()) RETURNING id INTO _entry;
  FOR _line IN SELECT * FROM qerp_module_internal.payroll_posting_rows(_run_id) LOOP
    INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description,employee_id)
      VALUES(_entry,_line.account_id,_line.debit,_line.credit,_line.label,_line.employee_id) RETURNING id INTO _line_id;
    IF cardinality(_line.analytics)>0 THEN PERFORM public.impute_line_analytics(_line_id,_line.analytics); END IF;
    _count:=_count+1;
  END LOOP;
  IF _count=0 THEN RAISE EXCEPTION 'Aucune ligne comptable à produire' USING ERRCODE='QG028'; END IF;
  UPDATE public.journal_entries SET status='posted',posted_by=auth.uid(),posted_at=now() WHERE id=_entry;
  UPDATE public.payroll_runs SET status='posted',executed_by=auth.uid(),executed_at=now(),journal_entry_id=_entry,
    notes=coalesce(notes,'')||' | JE='||_number WHERE id=_run_id;
  RETURN _entry;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.post_payroll_run(uuid) FROM PUBLIC;

-- ─── 3. D2 : annulation d'un salaire payé ───
ALTER TABLE public.payroll_payment_lines
  ADD COLUMN cancelled_at date,
  ADD COLUMN cancelled_by uuid,
  ADD COLUMN cancel_reason text,
  ADD COLUMN cancel_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  ADD COLUMN cancel_transaction_id uuid REFERENCES public.bank_transactions(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.payroll_payment_lines.cancel_entry_id IS 'Écriture qui annule le paiement de ce salaire (V457)';

CREATE FUNCTION public.cancel_payroll_payment(_line_id uuid, _reason text, _date date DEFAULT CURRENT_DATE)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _l public.payroll_payment_lines%ROWTYPE; _b public.payroll_payment_batches%ROWTYPE;
  _motif text := btrim(COALESCE(_reason, '')); _d date := COALESCE(_date, CURRENT_DATE);
  _entry uuid; _txn uuid; _bank_gl uuid; _payable uuid; _label text;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_payment_approve') THEN
    RAISE EXCEPTION 'Droit requis : approuver les paiements de paie (hr.payroll_payment_approve)' USING ERRCODE = '42501';
  END IF;
  IF length(_motif) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE = 'QG028'; END IF;
  SELECT * INTO _l FROM public.payroll_payment_lines WHERE id = _line_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Paiement introuvable dans la société courante' USING ERRCODE = '42501'; END IF;
  IF _l.status <> 'paid' OR _l.journal_entry_id IS NULL THEN
    RAISE EXCEPTION 'Seul un salaire payé s''annule' USING ERRCODE = 'QG028';
  END IF;
  IF (SELECT s.payment_cancel_second_person FROM qerp_module_internal.payroll_ledger_setting_of(_tenant) s)
     AND _l.decided_by IS NOT DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''annulation revient à une autre personne que celle qui a saisi le paiement' USING ERRCODE = 'QG028';
  END IF;
  IF _d < _l.result_date THEN
    RAISE EXCEPTION 'L''annulation ne peut pas être datée avant le paiement (%)', to_char(_l.result_date, 'DD/MM/YYYY') USING ERRCODE = 'QG028';
  END IF;
  -- Un mouvement rapproché d'un relevé a été exécuté par la banque : il ne s'annule pas ici. Un salaire
  -- revenu de la banque apparaît sur le relevé comme une rentrée, à comptabiliser dans Trésorerie.
  IF EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.id = _l.bank_transaction_id
              AND (t.is_reconciled OR EXISTS (SELECT 1 FROM public.bank_statement_lines sl WHERE sl.matched_transaction_id = t.id))) THEN
    RAISE EXCEPTION 'Le mouvement de banque de ce paiement est rapproché d''un relevé : la banque l''a exécuté. Détachez d''abord la ligne de relevé dans Trésorerie → Contrôle si le rapprochement est faux.'
      USING ERRCODE = 'QG023';
  END IF;
  SELECT * INTO _b FROM public.payroll_payment_batches WHERE id = _l.batch_id AND tenant_id = _tenant;
  PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY');
  _bank_gl := public.treasury_gl_account(_tenant, _b.bank_account_id, NULL);
  -- Le compte crédité est celui que le paiement avait débité pour ce salarié.
  SELECT jl.account_id INTO _payable FROM public.journal_lines jl
   WHERE jl.entry_id = _l.journal_entry_id AND jl.employee_id = _l.employee_id AND jl.debit > 0 LIMIT 1;
  _payable := COALESCE(_payable, public.require_posting_account(_tenant, 'PAYROLL_NET_PAYABLE'));
  _label := 'Annulation paiement de salaire ' || _b.batch_number || ' (' || _l.beneficiary_name || ') : ' || _motif;
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-PAYANN-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6),
          _d, left(_label, 500), 'payroll_payment', 'draft', auth.uid())
  RETURNING id INTO _entry;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry, _bank_gl, _l.amount, 0, left(_label, 500));
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description, employee_id)
  VALUES (_entry, _payable, 0, _l.amount, left(_label, 500), _l.employee_id);
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  _txn := public.record_treasury_line(_tenant, _b.bank_account_id, _d, _l.amount, 'payroll', left(_label, 500), _b.batch_number, _entry, NULL, _payable);
  UPDATE public.payroll_payment_lines
     SET status = 'cancelled', cancelled_at = _d, cancelled_by = auth.uid(), cancel_reason = _motif,
         cancel_entry_id = _entry, cancel_transaction_id = _txn
   WHERE id = _line_id;
  RETURN _entry;
END $function$;
REVOKE ALL ON FUNCTION public.cancel_payroll_payment(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_payroll_payment(uuid, text, date) TO authenticated;

-- L'écriture d'annulation appartient au paiement : elle ne se contrepasse pas depuis le grand livre.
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

-- ─── 4. D7 : comptes de paie protégés ───
-- (a) Réglage : aucune écriture manuelle sur un compte de paie.
CREATE FUNCTION public.guard_reserved_payroll_account() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _e record; _code text;
BEGIN
  SELECT je.tenant_id, je.source INTO _e FROM public.journal_entries je WHERE je.id = NEW.entry_id;
  IF _e.source IS DISTINCT FROM 'manual' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = _e.tenant_id AND p.gl_account_id = NEW.account_id
                  AND p.role_code IN ('PAYROLL_NET_PAYABLE', 'PAYROLL_SOCIAL', 'PAYROLL_TAX', 'PAYROLL_ADVANCE_RECEIVABLE')) THEN
    RETURN NEW;
  END IF;
  IF NOT (SELECT s.reserve_gl_accounts FROM qerp_module_internal.payroll_ledger_setting_of(_e.tenant_id) s) THEN RETURN NEW; END IF;
  SELECT g.code INTO _code FROM public.gl_accounts g WHERE g.id = NEW.account_id;
  RAISE EXCEPTION 'Compte % : réservé à la paie (cycles, paiements, avances, déclarations), écriture manuelle refusée', _code
    USING ERRCODE = 'QG019', HINT = 'Passer par Ressources humaines, ou désactiver le réglage dans Ressources humaines → Paramètres → Paie.';
END $function$;
REVOKE ALL ON FUNCTION public.guard_reserved_payroll_account() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_reserved_payroll_account BEFORE INSERT OR UPDATE OF account_id ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_payroll_account();

-- (b) Le compte d'un rôle de dette de paie ne change pas tant que l'ancien compte porte un solde : la dette
-- resterait sur un compte que la paie ne solde plus. Un compte remplacé (replaced_by) suit son remplaçant.
-- Solde d'un compte de dette de paie, pour le garde ci-dessous : société de l'appelant seulement, et NULL
-- tant que la société n'a aucun cycle comptabilisé (le compte n'a jamais servi à la paie).
CREATE FUNCTION public.payroll_liability_balance(_account uuid) RETURNS numeric
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture limitée à la société de l'appelant, sans effet si elle n'a aucune paie comptabilisée */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _balance numeric;
BEGIN
  IF _tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.tenant_id = _tenant
                                       AND (r.journal_entry_id IS NOT NULL OR r.status IN ('posted', 'reversed'))) THEN
    RETURN NULL;
  END IF;
  -- Une écriture en attente de passage au grand livre (V162) est déjà une dette portée par ce compte.
  SELECT COALESCE(SUM(jl.credit - jl.debit), 0) INTO _balance
    FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
   WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed', 'pending') AND jl.account_id = _account;
  RETURN _balance;
END $function$;
REVOKE ALL ON FUNCTION public.payroll_liability_balance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_liability_balance(uuid) TO authenticated;

-- Pas SECURITY DEFINER, comme le garde de V105 : il regarde le rôle courant. Le remplacement de compte et la
-- migration du plan (fonctions de la base) redirigent le rôle AVANT de marquer l'ancien compte remplacé :
-- ils passent, et le solde se reclasse par leurs propres écritures.
CREATE FUNCTION public.guard_payroll_liability_mapping() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE _balance numeric; _code text;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api')
     OR OLD.role_code NOT IN ('PAYROLL_NET_PAYABLE', 'PAYROLL_SOCIAL', 'PAYROLL_TAX')
     OR (TG_OP = 'UPDATE' AND NEW.gl_account_id IS NOT DISTINCT FROM OLD.gl_account_id) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW;
  END IF;
  _balance := public.payroll_liability_balance(OLD.gl_account_id);
  IF COALESCE(_balance, 0) <> 0 THEN
    SELECT g.code INTO _code FROM public.gl_accounts g WHERE g.id = OLD.gl_account_id;
    RAISE EXCEPTION 'Le compte % porte encore un solde de paie de % : il ne peut pas être remplacé tant que cette dette n''est pas soldée', _code, round(_balance, 2)
      USING ERRCODE = 'QG026', HINT = 'Soldez la dette, ou reclassez le solde par le remplacement de compte du plan comptable.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_payroll_liability_mapping() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_payroll_liability_mapping BEFORE UPDATE OR DELETE ON public.tenant_posting_accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_liability_mapping();

-- ─── 5. Concordance : un salaire annulé redevient dû à la date de son annulation ───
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
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('PAYROLL_NET_PAYABLE') a;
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
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('PAYROLL_ADVANCE_RECEIVABLE') a;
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

  -- 4.3 Organismes sociaux et 4.4 impôt sur salaires : information tant que le règlement des déclarations
  -- n'est pas une pièce (l'écart est ce qui a été réglé ou passé à la main).
  IF NOT ('RECON_PAY_SOCIAL' = ANY (_off)) THEN
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('PAYROLL_SOCIAL') a;
    SELECT COALESCE(SUM(c.amount), 0) INTO _doc
      FROM public.payroll_component_lines c JOIN public.payroll_runs r ON r.id = c.run_id
      JOIN public.journal_entries je ON je.id = r.journal_entry_id
     WHERE c.tenant_id = _tenant AND c.source_type = 'contribution' AND c.kind IN ('deduction', 'employer_charge')
       AND je.entry_date <= _as_of
       AND NOT EXISTS (SELECT 1 FROM public.journal_entries rv WHERE rv.id = r.reversal_entry_id AND rv.entry_date <= _as_of);
    SELECT COALESCE(SUM(jl.credit - jl.debit), 0) INTO _led
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
    RETURN QUERY SELECT 'PAY_SOCIAL'::text, 'Paie : cotisations constatées par les cycles / compte des organismes sociaux'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass' ELSE 'info' END,
      'Cotisations salariales et patronales des cycles comptabilisés, face au solde du compte. L''écart correspond aux cotisations déjà versées, ou portées sur un compte propre à une cotisation.'::text;
  END IF;
  IF NOT ('RECON_PAY_TAX' = ANY (_off)) THEN
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('PAYROLL_TAX') a;
    SELECT COALESCE(SUM(pl.taxes), 0) INTO _doc
      FROM public.payroll_lines pl JOIN public.payroll_runs r ON r.id = pl.run_id
      JOIN public.journal_entries je ON je.id = r.journal_entry_id
     WHERE r.tenant_id = _tenant AND je.entry_date <= _as_of
       AND NOT EXISTS (SELECT 1 FROM public.journal_entries rv WHERE rv.id = r.reversal_entry_id AND rv.entry_date <= _as_of);
    SELECT COALESCE(SUM(jl.credit - jl.debit), 0) INTO _led
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
    RETURN QUERY SELECT 'PAY_TAX'::text, 'Paie : impôt sur salaires retenu par les cycles / compte de l''État'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass' ELSE 'info' END,
      'Impôt retenu par les cycles comptabilisés, face au solde du compte. L''écart correspond à l''impôt déjà reversé.'::text;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.payroll_ledger_reconciliation(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_ledger_reconciliation(date) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
