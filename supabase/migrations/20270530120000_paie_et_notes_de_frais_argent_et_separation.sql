-- V631 — audit 76, lot B : l'argent de la paie et des notes de frais.
--   H1 (E1) : la paie se tient dans la devise de la société, sinon elle s'écrirait au nominal.
--   H2 (E2) : un trop-perçu (régularisation négative) est signalé et repris sur le paiement suivant, montant modifiable.
--   H3      : une avance sur salaire versée s'annule comme un salaire payé (mouvement non rapproché, autre personne).
--   F1 (E3) : le bénéficiaire n'approuve ni ne paie sa propre note ou avance, réglable par société.
--   F3, F4  : une avance de frais ne s'impute ni ne se restitue avant d'avoir été versée ; une restitution s'annule.

-- ---------------------------------------------------------------------------------------------------------
-- H1 : devise de la paie
-- ---------------------------------------------------------------------------------------------------------
CREATE FUNCTION qerp_module_internal.assert_payroll_currency(_tenant uuid, _currency text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _company text := (SELECT upper(btrim(t.currency)) FROM public.tenants t WHERE t.id = _tenant);
BEGIN
  IF _currency IS NOT NULL AND upper(btrim(_currency)) <> _company THEN
    RAISE EXCEPTION 'La paie est en % alors que la comptabilité de la société est en % : corrigez la devise dans les règles de paie', upper(btrim(_currency)), _company
      USING ERRCODE = 'QG028';
  END IF;
END $$;

SELECT qerp_module_internal.patch_function('qerp_module_internal.confirm_payroll_rules()',
$o$  UPDATE public.hr_payroll_settings
     SET rules_validated_at$o$,
$n$  PERFORM qerp_module_internal.assert_payroll_currency(_tenant, _settings.currency_code::text);
  UPDATE public.hr_payroll_settings
     SET rules_validated_at$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.validate_payroll_rule_version(uuid)',
$o$  IF EXISTS (SELECT 1 FROM public.payroll_rule_versions v WHERE v.tenant_id = _tenant AND v.status = 'validated'$o$,
$n$  PERFORM qerp_module_internal.assert_payroll_currency(_tenant, _v.currency_code::text);
  IF EXISTS (SELECT 1 FROM public.payroll_rule_versions v WHERE v.tenant_id = _tenant AND v.status = 'validated'$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.precheck_payroll_run(uuid)',
$o$  IF _count = 0 THEN$o$,
$n$  IF upper(btrim(_run.payroll_currency_code)) <> (SELECT upper(btrim(t.currency)) FROM public.tenants t WHERE t.id = _tenant) THEN
    _findings := _findings || jsonb_build_array(format(
      'La paie est en %s alors que la comptabilité de la société est en %s : corrigez la devise dans les règles de paie.',
      upper(btrim(_run.payroll_currency_code)), (SELECT upper(btrim(t.currency)) FROM public.tenants t WHERE t.id = _tenant)));
  END IF;
  IF _count = 0 THEN$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.post_payroll_run(uuid)',
$o$  IF _run.run_kind='regular' AND _run.gross_total<=0 THEN$o$,
$n$  PERFORM qerp_module_internal.assert_payroll_currency(_tenant, _run.payroll_currency_code::text);
  IF _run.run_kind='regular' AND _run.gross_total<=0 THEN$n$);

-- ---------------------------------------------------------------------------------------------------------
-- H2 : trop-perçu repris sur le paiement suivant. Le compte du net à payer du salarié porte déjà la dette
-- (débit de la régularisation) : verser le net moins la reprise le solde, sans autre écriture.
-- ---------------------------------------------------------------------------------------------------------
ALTER TABLE public.payroll_payment_lines ADD COLUMN recovery_amount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE public.payroll_payment_lines DROP CONSTRAINT payroll_payment_lines_amount_check;
ALTER TABLE public.payroll_payment_lines ADD CONSTRAINT payroll_payment_lines_amount_check
  CHECK (recovery_amount >= 0 AND amount >= 0 AND amount + recovery_amount > 0);
COMMENT ON COLUMN public.payroll_payment_lines.recovery_amount IS
  'Trop-perçu d''une régularisation repris sur ce paiement : montant versé = net du cycle moins cette reprise.';

-- Reste à reprendre à un salarié : nets négatifs des cycles comptabilisés, moins les reprises en cours ou faites.
-- Indépendant des salaires payés hors de l'application, qui fausseraient un calcul par le solde du compte.
CREATE FUNCTION qerp_module_internal.payroll_overpaid(_tenant uuid, _employee uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT greatest(0,
    COALESCE((SELECT sum(-x.net) FROM (SELECT sum(l.net) AS net FROM public.payroll_lines l JOIN public.payroll_runs r ON r.id = l.run_id
                WHERE r.tenant_id = _tenant AND r.status = 'posted' AND l.employee_id = _employee GROUP BY l.run_id) x WHERE x.net < 0), 0)
    - COALESCE((SELECT sum(p.recovery_amount) FROM public.payroll_payment_lines p
                WHERE p.tenant_id = _tenant AND p.employee_id = _employee AND p.status IN ('pending', 'paid')), 0))
$$;

CREATE FUNCTION public.payroll_payment_proposal(_run_id uuid)
RETURNS TABLE(employee_id uuid, matricule text, employee_name text, payment_method text, net numeric, overpaid numeric, proposed numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_payment') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.payroll_payment et hr.view_sensitive' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT x.eid, x.mat, x.who, x.meth, x.due, x.claim, least(x.due, x.claim)
    FROM (SELECT e.id AS eid, e.matricule::text AS mat, btrim(COALESCE(e.last_name, '') || ' ' || COALESCE(e.first_name, '')) AS who,
                 e.payment_method::text AS meth, sum(l.net) AS due, qerp_module_internal.payroll_overpaid(_tenant, e.id) AS claim
            FROM public.payroll_lines l JOIN public.payroll_runs r ON r.id = l.run_id AND r.tenant_id = _tenant AND r.status = 'posted'
            JOIN public.employees e ON e.id = l.employee_id AND e.tenant_id = _tenant
           WHERE l.run_id = _run_id
             AND NOT EXISTS (SELECT 1 FROM public.payroll_payment_lines p WHERE p.run_id = _run_id AND p.employee_id = l.employee_id
                              AND p.status IN ('pending', 'paid'))
           GROUP BY e.id) x
   WHERE x.due > 0 AND x.claim > 0
   ORDER BY x.mat;
END $$;
REVOKE ALL ON FUNCTION public.payroll_payment_proposal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_payment_proposal(uuid) TO authenticated;

-- Un paramètre de plus : la fonction est recréée (une surcharge rendrait les appels à cinq arguments ambigus).
DO $do$
DECLARE _def text := pg_get_functiondef('qerp_module_internal.create_payroll_payment_batch(uuid,uuid,uuid,date,text)'::regprocedure);
BEGIN
  DROP FUNCTION public.create_payroll_payment_batch(uuid, uuid, uuid, date, text);
  DROP FUNCTION qerp_module_internal.create_payroll_payment_batch(uuid, uuid, uuid, date, text);
  EXECUTE replace(_def, '_reference text DEFAULT NULL::text)', '_reference text DEFAULT NULL::text, _recoveries jsonb DEFAULT NULL::jsonb)');
END $do$;
REVOKE ALL ON FUNCTION qerp_module_internal.create_payroll_payment_batch(uuid, uuid, uuid, date, text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.create_payroll_payment_batch(_run_id uuid, _bank_account_id uuid, _profile_id uuid, _payment_date date,
  _reference text DEFAULT NULL, _recoveries jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN qerp_module_internal.create_payroll_payment_batch($1,$2,$3,$4,$5,$6); END;$$;
REVOKE ALL ON FUNCTION public.create_payroll_payment_batch(uuid, uuid, uuid, date, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_payroll_payment_batch(uuid, uuid, uuid, date, text, jsonb) TO authenticated;
COMMENT ON FUNCTION public.create_payroll_payment_batch(uuid, uuid, uuid, date, text, jsonb) IS
  '_recoveries : [{employee_id, amount}] = reprises de trop-perçu voulues (salarié absent = aucune) ; NULL = reprises proposées.';

SELECT qerp_module_internal.patch_function('qerp_module_internal.create_payroll_payment_batch(uuid,uuid,uuid,date,text,jsonb)',
$o$  _method text;
BEGIN$o$,
$n$  _method text;
  _bad text;
BEGIN$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_payroll_payment_batch(uuid,uuid,uuid,date,text,jsonb)',
$o$  INSERT INTO public.payroll_payment_batches ($o$,
$n$  PERFORM qerp_module_internal.assert_payroll_currency(_tenant, _run.payroll_currency_code::text);
  -- V631 (E2) : deux lots préparés en même temps ne reprennent pas deux fois le même trop-perçu.
  PERFORM pg_advisory_xact_lock(hashtextextended('payroll-recovery:' || _tenant::text, 0));
  IF _recoveries IS NULL THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('employee_id', x.eid, 'amount', least(x.due, x.claim))), '[]'::jsonb) INTO _recoveries
      FROM (SELECT l.employee_id AS eid, sum(l.net) AS due, qerp_module_internal.payroll_overpaid(_tenant, l.employee_id) AS claim
              FROM public.payroll_lines l WHERE l.run_id = _run_id GROUP BY l.employee_id) x WHERE x.due > 0 AND x.claim > 0;
  ELSIF jsonb_typeof(_recoveries) <> 'array' THEN
    RAISE EXCEPTION 'Liste des reprises de trop-perçu invalide' USING ERRCODE = 'QG028';
  ELSE
    SELECT string_agg(COALESCE(e.matricule, v.eid::text, '?'), ', ') INTO _bad
      FROM (SELECT NULLIF(j ->> 'employee_id', '')::uuid AS eid, sum((j ->> 'amount')::numeric) AS amt, min((j ->> 'amount')::numeric) AS low,
                   bool_or(j ->> 'amount' IS NULL) AS empty
              FROM jsonb_array_elements(_recoveries) j GROUP BY 1) v
      LEFT JOIN public.employees e ON e.id = v.eid AND e.tenant_id = _tenant
     WHERE v.empty OR v.low < 0 OR v.amt <> round(v.amt, 2)
        OR v.amt > least(qerp_module_internal.payroll_overpaid(_tenant, v.eid),
                         (SELECT COALESCE(sum(l.net), 0) FROM public.payroll_lines l WHERE l.run_id = _run_id AND l.employee_id = v.eid));
    IF _bad IS NOT NULL THEN
      RAISE EXCEPTION 'Reprise de trop-perçu supérieure au reste à reprendre ou au net du salarié : %', _bad USING ERRCODE = 'QG028';
    END IF;
  END IF;
  INSERT INTO public.payroll_payment_batches ($n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_payroll_payment_batch(uuid,uuid,uuid,date,text,jsonb)',
$o$employee_id, line_number, amount, beneficiary_name, bank_account_snapshot)
  SELECT _tenant, _id, _run_id, x.employee_id, row_number() OVER (ORDER BY x.matricule), x.net, x.name, x.rib$o$,
$n$employee_id, line_number, amount, recovery_amount, beneficiary_name, bank_account_snapshot)
  SELECT _tenant, _id, _run_id, x.employee_id, row_number() OVER (ORDER BY x.matricule), x.net - k.amount, k.amount, x.name, x.rib$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_payroll_payment_batch(uuid,uuid,uuid,date,text,jsonb)',
$o$ e.bank_account, e.phone) x
   WHERE x.net > 0;$o$,
$n$ e.bank_account, e.phone) x
    CROSS JOIN LATERAL (SELECT COALESCE(sum((j ->> 'amount')::numeric), 0) AS amount FROM jsonb_array_elements(_recoveries) j
                         WHERE NULLIF(j ->> 'employee_id', '')::uuid = x.employee_id) k
   WHERE x.net > 0;$n$);

-- Une ligne entièrement reprise n'a rien à virer ni à comptabiliser : elle se clôt avec le lot, sans écriture.
SELECT qerp_module_internal.patch_function('qerp_module_internal.generate_payroll_payment_file(uuid)',
$o$AND pl.status = 'pending' ORDER BY$o$, $n$AND pl.status = 'pending' AND pl.amount > 0 ORDER BY$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.record_payroll_payment_results(uuid,jsonb,date)',
$o$WHERE pl.id = ANY(_ids) GROUP BY$o$, $n$WHERE pl.id = ANY(_ids) AND pl.amount > 0 GROUP BY$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.record_payroll_payment_results(uuid,jsonb,date)',
$o$           bank_transaction_id = _txn, decided_by = auth.uid(), decided_at = now() WHERE id = ANY(_ids);
  END IF;$o$,
$n$           bank_transaction_id = _txn, decided_by = auth.uid(), decided_at = now() WHERE id = ANY(_ids) AND amount > 0;
  END IF;
  UPDATE public.payroll_payment_lines SET status = 'paid', result_date = _result_date, decided_by = auth.uid(), decided_at = now()
   WHERE id = ANY(_ids) AND amount = 0;$n$);
SELECT qerp_module_internal.patch_function('public.cancel_payroll_payment(uuid,text,date)',
$o$_l.journal_entry_id IS NULL THEN$o$, $n$(_l.journal_entry_id IS NULL AND _l.amount > 0) THEN$n$);
SELECT qerp_module_internal.patch_function('public.cancel_payroll_payment(uuid,text,date)',
$o$  -- Un mouvement rapproché d'un relevé$o$,
$n$  IF _l.amount = 0 THEN
    UPDATE public.payroll_payment_lines SET status = 'cancelled', cancelled_at = _d, cancelled_by = auth.uid(), cancel_reason = _motif WHERE id = _line_id;
    RETURN NULL;
  END IF;
  -- Un mouvement rapproché d'un relevé$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.list_payroll_payment_batches(uuid)',
$o$'amount',CASE WHEN _sensitive THEN l.amount END,$o$,
$n$'amount',CASE WHEN _sensitive THEN l.amount END,'recovery_amount',CASE WHEN _sensitive THEN l.recovery_amount END,$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_run_payment_status(uuid)',
$o$    'in_progress',$o$,
$n$    'recovered',CASE WHEN _sensitive THEN (SELECT COALESCE(sum(p.recovery_amount),0) FROM public.payroll_payment_lines p
      WHERE p.tenant_id=_tenant AND p.run_id=_run_id AND p.status IN ('pending','paid')) END,
    'in_progress',$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_close_issues(uuid,text)',
$o$SUM(l.amount), 0) FROM public.payroll_payment_lines l$o$, $n$SUM(l.amount + l.recovery_amount), 0) FROM public.payroll_payment_lines l$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_close_issues(uuid,text)',
$o$SELECT COALESCE(SUM(x.due), 0), count(*)$o$, $n$SELECT COALESCE(SUM(x.due) FILTER (WHERE x.due > 0), 0), count(*)$n$);

-- Contrepasser la régularisation d'un trop-perçu déjà repris laisserait au salarié une somme que plus rien ne paie.
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_payroll_run(uuid,text,date)',
$o$  DECLARE _k text; _paid numeric;$o$,
$n$  SELECT count(*), string_agg(e.matricule, ', ' ORDER BY e.matricule) INTO _n, _txt
    FROM (SELECT l.employee_id, sum(l.net) AS net FROM public.payroll_lines l WHERE l.run_id = _run_id GROUP BY l.employee_id) x
    JOIN public.employees e ON e.id = x.employee_id
   WHERE x.net < 0
     AND (SELECT COALESCE(sum(p.recovery_amount), 0) FROM public.payroll_payment_lines p
           WHERE p.tenant_id = _tenant AND p.employee_id = x.employee_id AND p.status IN ('pending', 'paid'))
       > (SELECT COALESCE(sum(-y.net), 0) FROM (SELECT sum(l.net) AS net FROM public.payroll_lines l JOIN public.payroll_runs r ON r.id = l.run_id
             WHERE r.tenant_id = _tenant AND r.status = 'posted' AND r.id <> _run_id AND l.employee_id = x.employee_id GROUP BY l.run_id) y WHERE y.net < 0);
  IF _n > 0 THEN
    RAISE EXCEPTION 'Contre-passation refusée : le trop-perçu de cette régularisation est déjà repris sur un paiement (%). Annulez d''abord ce paiement.', _txt
      USING ERRCODE = 'QG028';
  END IF;

  DECLARE _k text; _paid numeric;$n$);

-- ---------------------------------------------------------------------------------------------------------
-- F1 (E3) : le bénéficiaire
-- ---------------------------------------------------------------------------------------------------------
ALTER TABLE public.expense_settings ADD COLUMN beneficiary_separation boolean NOT NULL DEFAULT true;
ALTER TABLE public.payroll_ledger_settings ADD COLUMN beneficiary_separation boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.expense_settings.beneficiary_separation IS 'Le bénéficiaire n''approuve ni ne paie sa note ou son avance de frais.';
COMMENT ON COLUMN public.payroll_ledger_settings.beneficiary_separation IS 'Le bénéficiaire n''approuve ni ne paie son avance sur salaire.';

DROP FUNCTION public.payroll_ledger_settings_view();
DROP FUNCTION qerp_module_internal.payroll_ledger_setting_of(uuid);
CREATE FUNCTION qerp_module_internal.payroll_ledger_setting_of(_tenant uuid)
RETURNS TABLE(close_control text, entry_date_mode text, payment_cancel_second_person boolean, reserve_gl_accounts boolean, beneficiary_separation boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT COALESCE(s.close_control, 'warning'), COALESCE(s.entry_date_mode, 'period_end'),
         COALESCE(s.payment_cancel_second_person, true), COALESCE(s.reserve_gl_accounts, false), COALESCE(s.beneficiary_separation, true)
    FROM (SELECT 1) one LEFT JOIN public.payroll_ledger_settings s ON s.tenant_id = _tenant
$$;
CREATE FUNCTION public.payroll_ledger_settings_view()
RETURNS TABLE(close_control text, entry_date_mode text, payment_cancel_second_person boolean, reserve_gl_accounts boolean, beneficiary_separation boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
/* company_module_guard : lecture filtrée par company_module_active('HR') ci-dessous ; module inactif = aucune ligne */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('HR') THEN RETURN; END IF;
  RETURN QUERY SELECT * FROM qerp_module_internal.payroll_ledger_setting_of(_tenant);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.payroll_ledger_setting_of(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payroll_ledger_settings_view() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_ledger_settings_view() TO authenticated;

CREATE FUNCTION qerp_module_internal.assert_not_beneficiary(_tenant uuid, _employee uuid, _module text, _action text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = _employee AND e.tenant_id = _tenant AND e.user_id = auth.uid()) THEN RETURN; END IF;
  IF (_module = 'HR' AND (SELECT s.beneficiary_separation FROM qerp_module_internal.payroll_ledger_setting_of(_tenant) s))
     OR (_module <> 'HR' AND COALESCE((SELECT s.beneficiary_separation FROM public.expense_settings s WHERE s.tenant_id = _tenant), true)) THEN
    RAISE EXCEPTION 'Séparation des tâches : le bénéficiaire ne peut pas % ; une autre personne doit le faire', _action USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.assert_not_beneficiary(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.assert_payroll_currency(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.payroll_overpaid(uuid, uuid) FROM PUBLIC, anon, authenticated;

SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_report_decide(uuid,boolean,text)',
$o$  IF EXISTS (SELECT 1 FROM public.expense_report_approvals WHERE report_id = _a.report_id AND status = 'approved' AND decided_by$o$,
$n$  IF _approve THEN PERFORM qerp_module_internal.assert_not_beneficiary(_tenant, _r.employee_id, 'Expenses', 'approuver sa propre note de frais'); END IF;
  IF EXISTS (SELECT 1 FROM public.expense_report_approvals WHERE report_id = _a.report_id AND status = 'approved' AND decided_by$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_report_pay(uuid,date,text,uuid,text,boolean)',
$o$  _rest := _r.total;$o$,
$n$  PERFORM qerp_module_internal.assert_not_beneficiary(_tenant, _r.employee_id, 'Expenses', 'se rembourser sa propre note de frais');
  _rest := _r.total;$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_advance_pay(uuid,date,numeric,text,text,uuid,text)',
$o$  IF _amount IS NULL OR _amount <= 0 THEN$o$,
$n$  PERFORM qerp_module_internal.assert_not_beneficiary(_tenant, _employee, 'Expenses', 'se verser une avance de frais');
  IF _amount IS NULL OR _amount <= 0 THEN$n$);
SELECT qerp_module_internal.patch_function('public.decide_payroll_salary_advance(uuid,boolean,text)',
$o$  IF NOT _approve AND length($o$,
$n$  IF _approve THEN PERFORM qerp_module_internal.assert_not_beneficiary(_tenant, _a.employee_id, 'HR', 'approuver sa propre avance sur salaire'); END IF;
  IF NOT _approve AND length($n$);
SELECT qerp_module_internal.patch_function('public.payroll_salary_advance_pay(uuid,date,text,uuid,text)',
$o$  IF _date IS NULL OR _method NOT IN$o$,
$n$  PERFORM qerp_module_internal.assert_not_beneficiary(_tenant, _a.employee_id, 'HR', 'se verser une avance sur salaire');
  IF _date IS NULL OR _method NOT IN$n$);

-- ---------------------------------------------------------------------------------------------------------
-- H3 : annuler une avance sur salaire versée
-- ---------------------------------------------------------------------------------------------------------
SELECT qerp_module_internal.patch_function('public.reverse_payroll_salary_advance(uuid,text,date)',
$o$  PERFORM public.assert_fiscal_period_open(_tenant,_date,'TREASURY');$o$,
$n$  IF (SELECT s.payment_cancel_second_person FROM qerp_module_internal.payroll_ledger_setting_of(_tenant) s)
     AND EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id=_a.journal_entry_id AND e.created_by=auth.uid()) THEN
    RAISE EXCEPTION 'Séparation des tâches : l''annulation revient à une autre personne que celle qui a versé l''avance' USING ERRCODE='QG028';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.journal_entry_id=_a.journal_entry_id AND t.tenant_id=_tenant
              AND (t.is_reconciled OR EXISTS (SELECT 1 FROM public.bank_statement_lines sl WHERE sl.matched_transaction_id=t.id))) THEN
    RAISE EXCEPTION 'Le mouvement de banque de cette avance est rapproché d''un relevé : la banque l''a exécuté. Détachez d''abord la ligne de relevé dans Trésorerie → Contrôle si le rapprochement est faux.'
      USING ERRCODE='QG023';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant,_date,'TREASURY');$n$);

-- ---------------------------------------------------------------------------------------------------------
-- F3, F4 : dates des avances de frais, annulation d'une restitution
-- ---------------------------------------------------------------------------------------------------------
SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_report_pay(uuid,date,text,uuid,text,boolean)',
$o$AND cancelled_at IS NULL ORDER BY advance_date$o$, $n$AND cancelled_at IS NULL AND advance_date <= _date ORDER BY advance_date$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_advance_refund(uuid,date,numeric,text,uuid,text)',
$o$  IF _amount IS NULL OR _amount <= 0 OR _amount >$o$,
$n$  IF _date IS NULL OR _date < _a.advance_date THEN
    RAISE EXCEPTION 'La restitution ne peut pas être datée avant l''avance (%)', to_char(_a.advance_date, 'DD/MM/YYYY') USING ERRCODE = 'QG027';
  END IF;
  IF _amount IS NULL OR _amount <= 0 OR _amount >$n$);
SELECT qerp_module_internal.patch_function('public.expense_advance_cancel(uuid,text,date)',
$o$  IF _a.amount_applied <> 0 OR _a.amount_refunded <> 0 THEN
    RAISE EXCEPTION 'Avance % déjà imputée ou restituée : annulez d''abord le remboursement de la note, ou faites restituer le solde', _a.advance_number
      USING ERRCODE = 'QG027';
  END IF;$o$,
$n$  IF _a.amount_applied <> 0 THEN
    RAISE EXCEPTION 'Avance % déjà imputée sur une note : annulez d''abord le remboursement de la note, ou faites restituer le solde', _a.advance_number
      USING ERRCODE = 'QG027';
  END IF;
  IF _a.amount_refunded <> 0 THEN
    RAISE EXCEPTION 'Avance % déjà restituée : annulez d''abord la restitution', _a.advance_number USING ERRCODE = 'QG027';
  END IF;$n$);

ALTER TABLE public.expense_cancellations DROP CONSTRAINT expense_cancellations_kind_check;
ALTER TABLE public.expense_cancellations ADD CONSTRAINT expense_cancellations_kind_check
  CHECK (kind IN ('payment', 'advance_application', 'posting', 'approval', 'advance', 'advance_refund'));

CREATE FUNCTION public.expense_advance_refund_cancel(_movement uuid, _reason text, _date date DEFAULT CURRENT_DATE)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _m public.expense_advance_movements%ROWTYPE; _a public.expense_advances%ROWTYPE;
  _motif text := btrim(COALESCE(_reason, '')); _d date := COALESCE(_date, CURRENT_DATE); _rev uuid;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('Expenses');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'expenses.cancel') THEN
    RAISE EXCEPTION 'Droit insuffisant : « expenses.cancel » requis' USING ERRCODE = '42501';
  END IF;
  IF length(_motif) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Motif de l''annulation obligatoire' USING ERRCODE = 'QG027'; END IF;
  -- L'avance d'abord, comme le paiement et la restitution : même ordre de verrous.
  SELECT a.* INTO _a FROM public.expense_advances a
   WHERE a.tenant_id = _tenant AND a.id = (SELECT m.advance_id FROM public.expense_advance_movements m WHERE m.id = _movement AND m.tenant_id = _tenant) FOR UPDATE;
  SELECT * INTO _m FROM public.expense_advance_movements WHERE id = _movement AND tenant_id = _tenant AND kind = 'refund' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Restitution introuvable dans la société active' USING ERRCODE = 'QG027'; END IF;
  IF _m.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'Restitution déjà annulée' USING ERRCODE = 'QG027'; END IF;
  IF (SELECT f.cancel_second_person FROM qerp_module_internal.expense_ledger_flags(_tenant) f) AND _m.created_by = auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''annulation revient à une autre personne que celle qui a enregistré la restitution' USING ERRCODE = 'QG027';
  END IF;
  _rev := qerp_module_internal.expense_reverse_entry(_tenant, _m.journal_entry_id, _d, 'Annulation de la restitution de l''avance ' || _a.advance_number || ' : ' || _motif);
  UPDATE public.expense_advance_movements SET reversed_at = _d, reversal_entry_id = _rev WHERE id = _movement;
  UPDATE public.expense_advances SET amount_refunded = amount_refunded - _m.amount WHERE id = _a.id;
  INSERT INTO public.expense_cancellations (tenant_id, kind, advance_id, amount, original_date, original_entry_id, reversal_entry_id, cancel_date, reason)
  VALUES (_tenant, 'advance_refund', _a.id, _m.amount, _m.movement_date, _m.journal_entry_id, _rev, _d, _motif);
  RETURN _rev;
END $$;
REVOKE ALL ON FUNCTION public.expense_advance_refund_cancel(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_advance_refund_cancel(uuid, text, date) TO authenticated;

SELECT qerp_module_internal.patch_function('public.expense_ledger_reconciliation(date)',
$o$AND (m.kind = 'refund' OR (m.kind = 'application' AND (m.reversed_at IS NULL OR m.reversed_at > _as_of)))), 0)$o$,
$n$AND (m.reversed_at IS NULL OR m.reversed_at > _as_of)), 0)$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)',
$o$(Notes de frais : annuler le remboursement de la note)$o$, $n$(Notes de frais : annuler le remboursement de la note ou la restitution)$n$);
