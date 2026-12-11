-- V183 — Salarié porté sur les lignes du net à payer (revue RH du 3 déc. 2026 ; références : SAP HCM comptes tiers
-- par numéro de personnel, Sage Paie compte 421/422 détaillé par salarié, Odoo salarié en tiers sur la ligne du net).
-- Le compte reste le compte collectif du rôle PAYROLL_NET_PAYABLE (SYSCOHADA 422) ; chaque ligne porte le salarié :
--   - comptabilisation du cycle : une ligne de net par salarié (au lieu d'une ligne globale) ;
--   - paiement des salaires : un débit par salarié payé, la banque en une ligne ;
--   - contre-passation : le salarié est recopié.
-- Les écritures antérieures restent globales : elles apparaissent en « non ventilé » dans le solde par salarié.
-- Lecture : payroll_employee_payable_balances(date) (droit hr.view_payroll), frontière de module RH.

ALTER TABLE public.journal_lines ADD COLUMN employee_id uuid REFERENCES public.employees(id);
CREATE INDEX journal_lines_employee_idx ON public.journal_lines (employee_id) WHERE employee_id IS NOT NULL;

CREATE OR REPLACE FUNCTION qerp_module_internal.post_payroll_run(_run_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _r public.payroll_runs%ROWTYPE;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _entry_id uuid;
  _entry_number text;
  _gross numeric;
  _ded numeric;
  _tax numeric;
  _net numeric;
  _patronal numeric;
  _component_deductions numeric := 0;
  _component_charges numeric := 0;
  _social_credit numeric;
  _account_id uuid;
  _line record;
  _lid uuid;
BEGIN
  IF NOT public.has_hr_perm(auth.uid(), 'execute_payroll') THEN
    RAISE EXCEPTION 'Permission refusee : role Officier de Paie requis' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _r FROM public.payroll_runs WHERE id = _run_id FOR UPDATE;
  IF _r.tenant_id IS NULL OR _r.tenant_id <> _tenant THEN RAISE EXCEPTION 'Cycle introuvable'; END IF;
  IF _r.status = 'posted' THEN RAISE EXCEPTION 'Cycle deja comptabilise'; END IF;
  IF _r.status <> 'approved' THEN RAISE EXCEPTION 'Le cycle doit etre approuve avant comptabilisation'; END IF;
  IF _r.payroll_rules_snapshot IS NULL OR _r.payroll_country_code IS NULL THEN
    RAISE EXCEPTION 'Le cycle ne contient pas de photographie des baremes valides' USING ERRCODE = 'QG028';
  END IF;

  SELECT COALESCE(SUM(gross), 0), COALESCE(SUM(deductions), 0), COALESCE(SUM(taxes), 0),
         COALESCE(SUM(net), 0), COALESCE(SUM(employer_charges), 0)
    INTO _gross, _ded, _tax, _net, _patronal FROM public.payroll_lines
   WHERE tenant_id = _tenant AND run_id = _run_id;
  IF _r.run_kind = 'regular' AND _gross <= 0 THEN RAISE EXCEPTION 'Cycle vide - aucune ligne a comptabiliser'; END IF;
  IF _r.run_kind = 'regularization' AND NOT EXISTS (SELECT 1 FROM public.payroll_lines WHERE run_id = _run_id) THEN
    RAISE EXCEPTION 'Régularisation vide - aucune différence à comptabiliser' USING ERRCODE = 'QG028';
  END IF;

  _entry_number := 'JE-PAY-' || _r.period || '-' || substr(_run_id::text, 1, 8);
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, _entry_number, _r.pay_date,
    CASE WHEN _r.run_kind = 'regularization' THEN 'Régularisation paie ' ELSE 'Paie ' END || _r.period || ' (' || _r.payroll_country_code || ')',
    'payroll', 'draft', auth.uid())
  RETURNING id INTO _entry_id;

  IF _r.payroll_rules_snapshot ->> 'engine' = 'v149' THEN
    -- Montant signé par compte : + au côté nominal, − au côté opposé ; le solde décide du côté de la ligne.
    -- V175 : les lignes de charges sont éclatées par jeu de sections du salarié (clé analytique), puis imputées.
    FOR _line IN
    SELECT s.account_id, s.signed, s.label, s.vals
      FROM (
        SELECT x.account_id, sum(CASE WHEN x.side = 'D' THEN x.amount ELSE -x.amount END) signed,
               CASE WHEN count(DISTINCT x.label) = 1 THEN min(x.label) ELSE min(x.grp) END label,
               string_to_array(min(public.analytic_key(x.vals)), ',')::uuid[] vals
          FROM (
            SELECT y.*, CASE WHEN y.side = 'D' THEN COALESCE((SELECT array_agg(ea.value_id ORDER BY ea.value_id)
                     FROM public.employee_analytics ea WHERE ea.tenant_id = _tenant AND ea.employee_id = y.employee_id), '{}'::uuid[])
                   ELSE '{}'::uuid[] END vals
              FROM (
            SELECT public.hr_component_posting_account(_tenant, COALESCE(l.definition_snapshot ->> 'gl_account_code', ''),
                     CASE WHEN l.kind = 'earning' THEN 'PAYROLL_SALARIES' ELSE 'PAYROLL_EMPLOYER_CHARGES' END) account_id,
                   l.amount, l.label_snapshot label,
                   CASE WHEN l.kind = 'earning' THEN 'Rémunérations' ELSE 'Charges patronales' END grp, 'D' side, l.employee_id
              FROM public.payroll_component_lines l
             WHERE l.tenant_id = _tenant AND l.run_id = _run_id AND l.kind IN ('earning', 'employer_charge') AND l.amount <> 0
            UNION ALL
            SELECT public.hr_component_posting_account(_tenant, COALESCE(l.definition_snapshot ->> 'gl_account_code', ''), 'PAYROLL_SOCIAL'),
                   l.amount, l.label_snapshot, 'Retenues et cotisations', 'C', l.employee_id
              FROM public.payroll_component_lines l
             WHERE l.tenant_id = _tenant AND l.run_id = _run_id AND l.kind = 'deduction' AND l.amount <> 0
            UNION ALL
            SELECT public.hr_component_posting_account(_tenant,
                     CASE WHEN COALESCE(l.definition_snapshot ->> 'side', '') = 'employer'
                            OR l.source_type = 'contribution' THEN COALESCE(l.definition_snapshot ->> 'payable_account_code', '') ELSE '' END,
                     'PAYROLL_SOCIAL'),
                   l.amount, l.label_snapshot, 'Organismes sociaux', 'C', l.employee_id
              FROM public.payroll_component_lines l
             WHERE l.tenant_id = _tenant AND l.run_id = _run_id AND l.kind = 'employer_charge' AND l.amount <> 0
              ) y
          ) x
         GROUP BY x.account_id, x.side, public.analytic_key(x.vals)
      ) s
     WHERE s.signed <> 0
     ORDER BY s.account_id, s.signed
    LOOP
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _line.account_id, CASE WHEN _line.signed > 0 THEN _line.signed ELSE 0 END,
              CASE WHEN _line.signed < 0 THEN -_line.signed ELSE 0 END, _line.label)
      RETURNING id INTO _lid;
      PERFORM public.impute_line_analytics(_lid, _line.vals);
    END LOOP;
  ELSIF EXISTS (SELECT 1 FROM public.payroll_component_lines WHERE tenant_id = _tenant AND run_id = _run_id) THEN
    SELECT COALESCE(sum(amount), 0) INTO _component_charges
      FROM public.payroll_component_lines
     WHERE tenant_id = _tenant AND run_id = _run_id AND kind = 'employer_charge';
    FOR _line IN
      SELECT kind, COALESCE(NULLIF(btrim(definition_snapshot->>'gl_account_code'), ''), '') AS account_code,
             sum(amount) AS amount, min(label_snapshot) AS label
        FROM public.payroll_component_lines
       WHERE tenant_id = _tenant AND run_id = _run_id AND kind IN ('earning', 'employer_charge') AND amount > 0
       GROUP BY kind, COALESCE(NULLIF(btrim(definition_snapshot->>'gl_account_code'), ''), '')
       ORDER BY kind, account_code
    LOOP
      _account_id := public.hr_component_posting_account(_tenant, _line.account_code,
        CASE WHEN _line.kind = 'earning' THEN 'PAYROLL_SALARIES' ELSE 'PAYROLL_EMPLOYER_CHARGES' END);
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _account_id, _line.amount, 0, _line.label);
    END LOOP;
    IF _patronal > _component_charges THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, public.require_posting_account(_tenant, 'PAYROLL_EMPLOYER_CHARGES'),
        _patronal - _component_charges, 0, 'Cotisations patronales legales');
    END IF;
    FOR _line IN
      SELECT COALESCE(NULLIF(btrim(definition_snapshot->>'gl_account_code'), ''), '') AS account_code,
             sum(amount) AS amount, min(label_snapshot) AS label
        FROM public.payroll_component_lines
       WHERE tenant_id = _tenant AND run_id = _run_id AND kind = 'deduction' AND amount > 0
       GROUP BY COALESCE(NULLIF(btrim(definition_snapshot->>'gl_account_code'), ''), '')
       ORDER BY account_code
    LOOP
      _component_deductions := _component_deductions + _line.amount;
      _account_id := public.hr_component_posting_account(_tenant, _line.account_code, 'PAYROLL_SOCIAL');
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _account_id, 0, _line.amount, _line.label);
    END LOOP;
  ELSE
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, public.require_posting_account(_tenant, 'PAYROLL_SALARIES'), _gross, 0, 'Salaires bruts');
    IF _patronal > 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, public.require_posting_account(_tenant, 'PAYROLL_EMPLOYER_CHARGES'), _patronal, 0, 'Charges patronales');
    END IF;
  END IF;

  IF _net <> 0 THEN
    -- V183 : une ligne de net à payer par salarié (compte collectif, salarié porté sur la ligne).
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description, employee_id)
    SELECT _entry_id, public.require_posting_account(_tenant, 'PAYROLL_NET_PAYABLE'),
      CASE WHEN n.net < 0 THEN -n.net ELSE 0 END, CASE WHEN n.net > 0 THEN n.net ELSE 0 END,
      CASE WHEN n.net < 0 THEN 'Personnel - trop-perçu à récupérer' ELSE 'Personnel - remunerations dues' END, n.employee_id
      FROM (SELECT pl.employee_id, sum(pl.net) AS net FROM public.payroll_lines pl
             WHERE pl.run_id = _run_id AND pl.tenant_id = _tenant GROUP BY pl.employee_id) n
     WHERE n.net <> 0
     ORDER BY n.employee_id;
  END IF;
  IF _r.payroll_rules_snapshot ->> 'engine' IS DISTINCT FROM 'v149' THEN
    _social_credit := _ded + _patronal - _component_deductions;
    IF _social_credit > 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, public.require_posting_account(_tenant, 'PAYROLL_SOCIAL'), 0, _social_credit, 'Organismes sociaux');
    END IF;
  END IF;
  IF _tax <> 0 THEN
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, public.require_posting_account(_tenant, 'PAYROLL_TAX'),
      CASE WHEN _tax < 0 THEN -_tax ELSE 0 END, CASE WHEN _tax > 0 THEN _tax ELSE 0 END, 'Etat - impot sur salaires');
  END IF;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry_id;
  UPDATE public.payroll_runs
     SET status = 'posted', executed_by = auth.uid(), executed_at = now(), journal_entry_id = _entry_id,
         notes = COALESCE(notes, '') || ' | JE=' || _entry_number
   WHERE id = _run_id;
  RETURN _entry_id;
END
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.record_payroll_payment_results(_batch_id uuid, _results jsonb, _result_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _b public.payroll_payment_batches%ROWTYPE;
  _r jsonb;
  _line public.payroll_payment_lines%ROWTYPE;
  _paid numeric := 0;
  _paid_count integer := 0;
  _rejected integer := 0;
  _ids uuid[] := '{}';
  _entry uuid;
  _txn uuid;
  _bank_gl uuid;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_payment') THEN
    RAISE EXCEPTION 'Permission refusée : hr.payroll_payment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _b FROM public.payroll_payment_batches WHERE id = _batch_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot introuvable dans la société courante' USING ERRCODE = '42501'; END IF;
  -- Virement : après l'émission du fichier ; chèque, espèces, mobile money : dès l'approbation (pas de fichier).
  IF NOT (_b.status = 'sent' OR (_b.status = 'approved' AND _b.payment_method <> 'bank_transfer')) THEN
    RAISE EXCEPTION '%', CASE WHEN _b.payment_method = 'bank_transfer' THEN 'Les retours se saisissent sur un lot émis à la banque'
      ELSE 'Les règlements se saisissent sur un lot approuvé' END USING ERRCODE = 'QG028';
  END IF;
  IF _result_date IS NULL OR jsonb_typeof(_results) <> 'array' OR jsonb_array_length(_results) = 0 THEN
    RAISE EXCEPTION 'Date et liste des retours obligatoires' USING ERRCODE = 'QG028';
  END IF;
  FOR _r IN SELECT value FROM jsonb_array_elements(_results) LOOP
    SELECT * INTO _line FROM public.payroll_payment_lines
     WHERE batch_id = _batch_id AND (id = NULLIF(_r ->> 'line_id', '')::uuid
        OR employee_id = (SELECT e.id FROM public.employees e WHERE e.tenant_id = _tenant AND e.matricule = _r ->> 'matricule'))
     FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ligne de retour inconnue dans le lot : %', COALESCE(_r ->> 'matricule', _r ->> 'line_id') USING ERRCODE = 'QG028'; END IF;
    IF _line.status <> 'pending' THEN
      RAISE EXCEPTION 'Ligne % déjà décidée (%)', _line.line_number, _line.status USING ERRCODE = 'QG028';
    END IF;
    IF _r ->> 'status' = 'paid' THEN
      _paid := _paid + _line.amount; _paid_count := _paid_count + 1; _ids := _ids || _line.id;
    ELSIF _r ->> 'status' = 'rejected' THEN
      IF length(btrim(COALESCE(_r ->> 'reason', ''))) < 3 THEN
        RAISE EXCEPTION 'Motif de rejet obligatoire (ligne %)', _line.line_number USING ERRCODE = 'QG028';
      END IF;
      UPDATE public.payroll_payment_lines SET status = 'rejected', result_date = _result_date, rejection_reason = btrim(_r ->> 'reason'),
             decided_by = auth.uid(), decided_at = now() WHERE id = _line.id;
      _rejected := _rejected + 1;
    ELSE
      RAISE EXCEPTION 'Statut de retour inconnu (payé ou rejeté attendu)' USING ERRCODE = 'QG028';
    END IF;
  END LOOP;
  IF _paid > 0 THEN
    PERFORM public.assert_fiscal_period_open(_tenant, _result_date, 'TREASURY');
    _bank_gl := public.treasury_gl_account(_tenant, _b.bank_account_id, NULL);
    -- V183 : le débit du net à payer est ventilé par salarié payé ; la banque reste en une ligne.
    INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
    VALUES (_tenant, 'JE-PAYROL-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6),
            _result_date, CASE _b.payment_method WHEN 'bank_transfer' THEN 'Virement des salaires ' WHEN 'cheque' THEN 'Chèques de salaires ' WHEN 'cash' THEN 'Salaires payés en espèces ' ELSE 'Salaires payés par mobile money ' END || _b.batch_number, 'payroll_payment', 'draft', auth.uid())
    RETURNING id INTO _entry;
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description, employee_id)
    SELECT _entry, public.require_posting_account(_tenant, 'PAYROLL_NET_PAYABLE'), sum(pl.amount), 0,
           CASE _b.payment_method WHEN 'bank_transfer' THEN 'Virement des salaires ' WHEN 'cheque' THEN 'Chèques de salaires ' WHEN 'cash' THEN 'Salaires payés en espèces ' ELSE 'Salaires payés par mobile money ' END || _b.batch_number, pl.employee_id
      FROM public.payroll_payment_lines pl WHERE pl.id = ANY(_ids) GROUP BY pl.employee_id ORDER BY pl.employee_id;
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry, _bank_gl, 0, _paid, CASE _b.payment_method WHEN 'bank_transfer' THEN 'Virement des salaires ' WHEN 'cheque' THEN 'Chèques de salaires ' WHEN 'cash' THEN 'Salaires payés en espèces ' ELSE 'Salaires payés par mobile money ' END || _b.batch_number);
    UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
    _txn := public.record_treasury_line(_tenant, _b.bank_account_id, _result_date, -_paid, 'payroll',
      CASE _b.payment_method WHEN 'bank_transfer' THEN 'Virement des salaires ' WHEN 'cheque' THEN 'Chèques de salaires ' WHEN 'cash' THEN 'Salaires payés en espèces ' ELSE 'Salaires payés par mobile money ' END || _b.batch_number || ' (' || _paid_count || ' salarié(s))', _b.batch_number, _entry, NULL,
      public.require_posting_account(_tenant, 'PAYROLL_NET_PAYABLE'));
    UPDATE public.payroll_payment_lines SET status = 'paid', result_date = _result_date, journal_entry_id = _entry,
           bank_transaction_id = _txn, decided_by = auth.uid(), decided_at = now() WHERE id = ANY(_ids);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payroll_payment_lines WHERE batch_id = _batch_id AND status = 'pending') THEN
    UPDATE public.payroll_payment_batches SET status = 'closed' WHERE id = _batch_id;
  END IF;
  RETURN jsonb_build_object('paid_count', _paid_count, 'paid_amount', _paid, 'rejected_count', _rejected, 'journal_entry_id', _entry);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.reverse_journal_entry(_entry_id uuid, _reverse_date date DEFAULT CURRENT_DATE, _reason text DEFAULT 'Contre-passation'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _src public.journal_entries%ROWTYPE;
  _line public.journal_lines%ROWTYPE;
  _new_id uuid;
  _new_line uuid;
  _new_number text;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _link public.gl_transfer_links%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT * INTO _src FROM public.journal_entries WHERE id = _entry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF _src.tenant_id <> _tenant THEN RAISE EXCEPTION 'Tenant mismatch'; END IF;

  IF EXISTS(SELECT 1 FROM public.gl_transfer_links l WHERE l.consolidated_entry_id=_src.id) THEN
    RAISE EXCEPTION 'Écriture regroupée : annulez les pièces d''origine pour conserver la traçabilité et éviter une double contre-passation.' USING ERRCODE='QG040';
  END IF;

  IF _src.status = 'pending' THEN
    PERFORM set_config('qerp.gl_transfer', 'on', true);
    UPDATE public.journal_entries SET status = 'cancelled' WHERE id = _src.id;
    PERFORM set_config('qerp.gl_transfer', 'off', true);
    RETURN _src.id;
  END IF;

  IF _src.status = 'consolidated' THEN
    SELECT * INTO _link FROM public.gl_transfer_links WHERE source_entry_id = _src.id FOR UPDATE;
    IF _link.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Écriture % déjà contre-passée', _src.piece_number USING ERRCODE = 'QG040';
    END IF;
  ELSIF _src.status <> 'posted' THEN
    RAISE EXCEPTION 'Only posted entries can be reversed (status=%)', _src.status;
  END IF;

  _new_number := 'REV-' || _src.entry_number || '-' || to_char(now(),'YYYYMMDDHH24MISS');

  INSERT INTO public.journal_entries
    (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES
    (_src.tenant_id, _new_number, _reverse_date,
     'Reversal of '||_src.entry_number||' — '||COALESCE(_reason,''),
     'reversal', 'draft', auth.uid())
  RETURNING id INTO _new_id;

  FOR _line IN SELECT * FROM public.journal_lines WHERE entry_id = _src.id ORDER BY id LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description, cost_center, department, project, employee_id)
    VALUES (_new_id, _line.account_id, _line.credit, _line.debit,
            'Reversal: '||COALESCE(_line.description,''), _line.cost_center, _line.department, _line.project, _line.employee_id)
    RETURNING id INTO _new_line;
    INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
    SELECT _new_line, la.axis_id, la.value_id FROM public.journal_line_analytics la WHERE la.line_id = _line.id;
  END LOOP;

  UPDATE public.journal_entries
     SET status='posted', posted_by=auth.uid(), posted_at=now()
   WHERE id = _new_id;

  IF _src.status = 'consolidated' THEN
    -- Ses montants sont dans l'écriture regroupée : l'origine reste « regroupée », la contre-passation est tracée.
    UPDATE public.gl_transfer_links SET reversal_entry_id = _new_id WHERE source_entry_id = _src.id;
  ELSE
    UPDATE public.journal_entries SET status='reversed' WHERE id = _src.id;
  END IF;

  RETURN _new_id;
END; $function$;

-- Solde du net à payer par salarié à une date (crédits − débits des écritures comptabilisées).
CREATE FUNCTION qerp_module_internal.payroll_employee_payable_balances(_as_of date)
 RETURNS TABLE(employee_id uuid, matricule text, employee_name text, credited numeric, debited numeric, balance numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _account uuid;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501';
  END IF;
  _account := public.posting_account(_tenant, 'PAYROLL_NET_PAYABLE');
  RETURN QUERY
  SELECT jl.employee_id, e.matricule::text,
         CASE WHEN jl.employee_id IS NULL THEN 'Écritures antérieures non ventilées'
              ELSE btrim(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')) END,
         sum(jl.credit), sum(jl.debit), sum(jl.credit) - sum(jl.debit)
    FROM public.journal_lines jl
    JOIN public.journal_entries je ON je.id = jl.entry_id AND je.tenant_id = _tenant
    LEFT JOIN public.employees e ON e.id = jl.employee_id AND e.tenant_id = _tenant
   WHERE je.status IN ('posted', 'reversed')
     AND je.entry_date <= COALESCE(_as_of, current_date)
     AND (jl.employee_id IS NOT NULL OR jl.account_id = _account)
   GROUP BY jl.employee_id, e.matricule, e.first_name, e.last_name
  HAVING sum(jl.credit) <> 0 OR sum(jl.debit) <> 0
   ORDER BY jl.employee_id IS NULL, e.matricule;
END $function$;

CREATE FUNCTION public.payroll_employee_payable_balances(_as_of date DEFAULT NULL)
 RETURNS TABLE(employee_id uuid, matricule text, employee_name text, credited numeric, debited numeric, balance numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN QUERY SELECT * FROM qerp_module_internal.payroll_employee_payable_balances($1); END;$function$;

REVOKE ALL ON FUNCTION qerp_module_internal.payroll_employee_payable_balances(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payroll_employee_payable_balances(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_employee_payable_balances(date) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
