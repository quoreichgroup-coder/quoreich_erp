-- V185 — Corrections de la revue de la PR #19 (3 déc. 2026).
--   1. Solde du net à payer : écritures « pending » (passage au grand livre différé, V162) et « consolidated »
--      comprises ; seuls les comptes du rôle PAYROLL_NET_PAYABLE (défaut société + jeux de comptes) comptent.
--   2. protect_posted_lines : le salarié d'une ligne figée (V183) ne change plus.
--   3. Déclaration : refus si les cycles de la période sont dans plusieurs devises de paie.
--   4. Bulletin : l'emploi imprimé est celui en vigueur à la fin de la période (mouvements RH approuvés).
--   5. save_hr_employee : un mode de règlement demandé sans hr.manage_bank_details est refusé (42501).


CREATE OR REPLACE FUNCTION qerp_module_internal.payroll_employee_payable_balances(_as_of date)
 RETURNS TABLE(employee_id uuid, matricule text, employee_name text, credited numeric, debited numeric, balance numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _accounts uuid[];
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(array_agg(a), '{}') INTO _accounts FROM public.posting_role_accounts('PAYROLL_NET_PAYABLE') a;
  RETURN QUERY
  SELECT jl.employee_id, e.matricule::text,
         CASE WHEN jl.employee_id IS NULL THEN 'Écritures antérieures non ventilées'
              ELSE btrim(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')) END,
         sum(jl.credit), sum(jl.debit), sum(jl.credit) - sum(jl.debit)
    FROM public.journal_lines jl
    JOIN public.journal_entries je ON je.id = jl.entry_id AND je.tenant_id = _tenant
    LEFT JOIN public.employees e ON e.id = jl.employee_id AND e.tenant_id = _tenant
   WHERE je.status IN ('posted', 'reversed', 'pending', 'consolidated')
     AND je.entry_date <= COALESCE(_as_of, current_date)
     AND jl.account_id = ANY(_accounts)
   GROUP BY jl.employee_id, e.matricule, e.first_name, e.last_name
  HAVING sum(jl.credit) <> 0 OR sum(jl.debit) <> 0
   ORDER BY jl.employee_id IS NULL, e.matricule;
END $function$;

CREATE OR REPLACE FUNCTION public.protect_posted_lines()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE s text;
BEGIN
  IF TG_OP='UPDATE' AND NEW.entry_id IS DISTINCT FROM OLD.entry_id AND EXISTS(
    SELECT 1 FROM public.journal_entries e WHERE e.id=OLD.entry_id AND e.status IN ('posted','reversed','pending','consolidated','cancelled')) THEN
    RAISE EXCEPTION 'Une ligne comptable figée ne peut pas changer de pièce' USING ERRCODE='QG040';
  END IF;
  SELECT status INTO s FROM public.journal_entries WHERE id=coalesce(NEW.entry_id,OLD.entry_id);
  IF s IN ('posted','reversed','pending','consolidated','cancelled') THEN
    IF TG_OP='UPDATE' AND current_user NOT IN ('authenticated','anon','qerp_api')
      AND (NEW.entry_id,NEW.account_id,NEW.debit,NEW.credit,NEW.description,NEW.cost_center,NEW.department,NEW.project,NEW.employee_id)
      IS NOT DISTINCT FROM (OLD.entry_id,OLD.account_id,OLD.debit,OLD.credit,OLD.description,OLD.cost_center,OLD.department,OLD.project,OLD.employee_id) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Une ligne comptable figée ne peut pas être ajoutée, modifiée ou supprimée' USING ERRCODE='QG040';
  END IF;
  RETURN coalesce(NEW,OLD);
END $function$;

-- Emploi en vigueur à la fin de la période du cycle, pour le bulletin (mouvements RH approuvés compris).
CREATE FUNCTION qerp_module_internal.payroll_run_job_titles(_run_id uuid)
 RETURNS TABLE(employee_id uuid, job_title text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _run public.payroll_runs%ROWTYPE; _end date;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _run FROM public.payroll_runs r WHERE r.id = _run_id AND r.tenant_id = _tenant;
  IF _run.id IS NULL THEN RAISE EXCEPTION 'Cycle de paie introuvable' USING ERRCODE = '42501'; END IF;
  _end := CASE WHEN _run.period ~ '^\d{4}-(0[1-9]|1[0-2])$'
               THEN (to_date(_run.period || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date END;
  RETURN QUERY
  SELECT pl.employee_id, NULLIF(public.hr_employee_state_internal(pl.employee_id, COALESCE(_end, current_date)) ->> 'job_title', '')
    FROM (SELECT DISTINCT l.employee_id FROM public.payroll_lines l WHERE l.run_id = _run.id AND l.tenant_id = _tenant) pl;
END $function$;

CREATE FUNCTION public.payroll_run_job_titles(_run_id uuid)
 RETURNS TABLE(employee_id uuid, job_title text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN QUERY SELECT * FROM qerp_module_internal.payroll_run_job_titles($1); END;$function$;

REVOKE ALL ON FUNCTION qerp_module_internal.payroll_run_job_titles(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payroll_run_job_titles(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_run_job_titles(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION qerp_module_internal.save_hr_employee(_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _id uuid := NULLIF(_payload ->> 'id', '')::uuid;
  _employee public.employees%ROWTYPE;
  _state jsonb;
  _manage_compensation boolean := public.has_hr_perm(auth.uid(), 'manage_compensation');
  _manage_bank boolean := public.has_hr_perm(auth.uid(), 'manage_bank_details');
  _salary numeric := NULLIF(_payload ->> 'base_salary', '')::numeric;
  _bank text := NULLIF(btrim(_payload ->> 'bank_account'), '');
  _method text := NULLIF(btrim(_payload ->> 'payment_method'), '');
  _matricule text := NULLIF(btrim(_payload ->> 'matricule'), '');
  _pay_currency text := public.payroll_tenant_currency(public.get_user_tenant_id(auth.uid()));
  _dependents integer := COALESCE(NULLIF(_payload ->> 'tax_dependents', '')::integer, 0);
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'manage_employees') THEN
    RAISE EXCEPTION 'Permission refusee : hr.manage_employees' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(btrim(_payload ->> 'first_name'), '') IS NULL
     OR NULLIF(btrim(_payload ->> 'last_name'), '') IS NULL
     OR NULLIF(btrim(_payload ->> 'contract_type'), '') IS NULL THEN
    RAISE EXCEPTION 'Prenom, nom et contrat sont obligatoires' USING ERRCODE = 'QG028';
  END IF;
  IF _salary IS NOT NULL AND _salary < 0 THEN
    RAISE EXCEPTION 'La remuneration ne peut pas etre negative' USING ERRCODE = 'QG028';
  END IF;
  IF NOT _manage_bank AND _bank IS NOT NULL THEN
    RAISE EXCEPTION 'Permission refusee : hr.manage_bank_details' USING ERRCODE = '42501';
  END IF;
  IF _method IS NOT NULL AND _method NOT IN ('bank_transfer', 'cheque', 'cash', 'mobile_money') THEN
    RAISE EXCEPTION 'Mode de règlement inconnu : virement, chèque, espèces ou mobile money' USING ERRCODE = 'QG028';
  END IF;
  -- V185 : un mode de règlement demandé sans le droit est refusé, jamais ignoré en silence.
  IF NOT _manage_bank AND _method IS NOT NULL AND _method IS DISTINCT FROM (
       CASE WHEN _id IS NULL THEN 'bank_transfer'
            ELSE (SELECT e.payment_method FROM public.employees e WHERE e.id = _id AND e.tenant_id = _tenant) END) THEN
    RAISE EXCEPTION 'Permission refusee : hr.manage_bank_details' USING ERRCODE = '42501';
  END IF;
  IF _id IS NULL THEN
    IF _salary IS NOT NULL AND _salary <> 0 AND NOT _manage_compensation THEN
      RAISE EXCEPTION 'Permission refusee : hr.manage_compensation' USING ERRCODE = '42501';
    END IF;
    IF _pay_currency IS NULL THEN
      RAISE EXCEPTION 'Devise de paie non configurée : renseigner d''abord les règles de paie (Paramètres RH → Règles de paie)' USING ERRCODE = 'QG028';
    END IF;
    IF _matricule IS NULL THEN _matricule := public.next_hr_employee_number(_tenant); END IF;
    INSERT INTO public.employees (
      tenant_id, matricule, first_name, last_name, email, phone, job_title, department,
      contract_type, hire_date, end_date, base_salary, currency, bank_account, status, payroll_category, tax_dependents, payment_method
    ) VALUES (
      _tenant, _matricule, btrim(_payload ->> 'first_name'), btrim(_payload ->> 'last_name'),
      NULLIF(lower(btrim(_payload ->> 'email')), ''), NULLIF(btrim(_payload ->> 'phone'), ''),
      NULLIF(btrim(_payload ->> 'job_title'), ''), NULLIF(btrim(_payload ->> 'department'), ''),
      btrim(_payload ->> 'contract_type'), COALESCE(NULLIF(_payload ->> 'hire_date', '')::date, CURRENT_DATE),
      NULLIF(_payload ->> 'end_date', '')::date, COALESCE(_salary, 0),
      CASE WHEN _manage_compensation THEN upper(COALESCE(NULLIF(_payload ->> 'currency', ''), _pay_currency)) ELSE _pay_currency END,
      CASE WHEN _manage_bank THEN _bank ELSE NULL END,
      COALESCE((SELECT s.default_status FROM public.hr_employee_number_settings s WHERE s.tenant_id = _tenant), 'active'),
      NULLIF(btrim(_payload ->> 'payroll_category'), ''), _dependents,
      CASE WHEN _manage_bank THEN COALESCE(_method, 'bank_transfer') ELSE 'bank_transfer' END
    ) RETURNING id INTO _id;
    RETURN _id;
  END IF;

  SELECT * INTO _employee FROM public.employees e WHERE e.id = _id AND e.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Employe introuvable dans la societe courante' USING ERRCODE = '42501'; END IF;
  IF NOT _manage_compensation AND _salary IS NOT NULL AND _salary IS DISTINCT FROM _employee.base_salary THEN
    RAISE EXCEPTION 'Permission refusee : hr.manage_compensation' USING ERRCODE = '42501';
  END IF;
  IF _manage_compensation AND _salary IS NOT NULL AND _salary IS DISTINCT FROM _employee.base_salary THEN
    RAISE EXCEPTION 'Une modification de remuneration doit etre enregistree comme mouvement RH effectif-date' USING ERRCODE = 'QG028';
  END IF;
  _state := public.hr_employee_state_at(_id, CURRENT_DATE);
  IF (_payload ? 'currency' AND upper(_payload->>'currency') IS DISTINCT FROM upper(_state->>'currency'))
     OR (_payload ? 'job_title' AND NULLIF(btrim(_payload->>'job_title'), '') IS DISTINCT FROM _state->>'job_title')
     OR (_payload ? 'department' AND NULLIF(btrim(_payload->>'department'), '') IS DISTINCT FROM _state->>'department')
     OR (_payload ? 'contract_type' AND btrim(_payload->>'contract_type') IS DISTINCT FROM _state->>'contract_type')
     OR (_payload ? 'hire_date' AND NULLIF(_payload->>'hire_date', '')::date IS DISTINCT FROM NULLIF(_state->>'hire_date', '')::date)
     OR (_payload ? 'end_date' AND NULLIF(_payload->>'end_date', '')::date IS DISTINCT FROM NULLIF(_state->>'end_date', '')::date)
     OR (_payload ? 'status' AND _payload->>'status' IS DISTINCT FROM _state->>'status')
     OR (_payload ? 'payroll_category' AND NULLIF(btrim(_payload->>'payroll_category'), '') IS DISTINCT FROM _state->>'payroll_category')
     OR (_payload ? 'tax_dependents' AND COALESCE(NULLIF(_payload->>'tax_dependents', '')::integer, 0)
           IS DISTINCT FROM COALESCE(NULLIF(_state->>'tax_dependents', '')::integer, 0)) THEN
    RAISE EXCEPTION 'Les changements de paie, poste, service, contrat, catégorie, charges de famille, dates ou statut doivent passer par un mouvement RH' USING ERRCODE = 'QG028';
  END IF;
  UPDATE public.employees SET
    matricule = COALESCE(_matricule, _employee.matricule), first_name = btrim(_payload ->> 'first_name'),
    last_name = btrim(_payload ->> 'last_name'), email = NULLIF(lower(btrim(_payload ->> 'email')), ''),
    phone = NULLIF(btrim(_payload ->> 'phone'), ''), base_salary = _employee.base_salary, currency = _employee.currency,
    bank_account = CASE WHEN _manage_bank THEN _bank ELSE _employee.bank_account END,
    payment_method = CASE WHEN _manage_bank AND _method IS NOT NULL THEN _method ELSE _employee.payment_method END,
    updated_at = now()
   WHERE id = _id AND tenant_id = _tenant;
  RETURN _id;
END
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.payroll_declaration(_period text)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _runs uuid[];
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501';
  END IF;
  IF _period IS NULL OR _period !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période attendue au format AAAA-MM' USING ERRCODE = 'QG028';
  END IF;
  SELECT COALESCE(array_agg(r.id ORDER BY r.created_at), '{}') INTO _runs
    FROM public.payroll_runs r
   WHERE r.tenant_id = _tenant AND r.period = _period AND r.status IN ('approved', 'posted');
  -- V185 : jamais de totaux mêlant plusieurs devises de paie sous une seule étiquette.
  IF (SELECT count(DISTINCT r.payroll_currency_code) FROM public.payroll_runs r WHERE r.id = ANY(_runs)) > 1 THEN
    RAISE EXCEPTION 'Les cycles de % sont dans plusieurs devises de paie : déclaration impossible sans les séparer', _period USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'period', _period,
    'runs_count', cardinality(_runs),
    'currency', (SELECT r.payroll_currency_code FROM public.payroll_runs r WHERE r.id = ANY(_runs) AND r.payroll_currency_code IS NOT NULL LIMIT 1),
    -- Cotisations par organisme et par cotisation : assiettes et parts salariale / patronale.
    'social', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('organism', s.organism, 'code', s.code, 'label', s.label,
               'employees', s.employees, 'employee_base', s.employee_base, 'employee_amount', s.employee_amount,
               'employer_base', s.employer_base, 'employer_amount', s.employer_amount,
               'total', s.employee_amount + s.employer_amount) ORDER BY s.organism NULLS LAST, s.code)
        FROM (SELECT NULLIF(btrim(l.definition_snapshot -> 'contribution' ->> 'organism'), '') AS organism,
                     l.code_snapshot AS code,
                     COALESCE(l.definition_snapshot -> 'contribution' ->> 'label', l.code_snapshot) AS label,
                     count(DISTINCT l.employee_id) AS employees,
                     COALESCE(sum(l.calculation_base) FILTER (WHERE l.kind = 'deduction'), 0) AS employee_base,
                     COALESCE(sum(l.amount) FILTER (WHERE l.kind = 'deduction'), 0) AS employee_amount,
                     COALESCE(sum(l.calculation_base) FILTER (WHERE l.kind = 'employer_charge'), 0) AS employer_base,
                     COALESCE(sum(l.amount) FILTER (WHERE l.kind = 'employer_charge'), 0) AS employer_amount
                FROM public.payroll_component_lines l
               WHERE l.tenant_id = _tenant AND l.run_id = ANY(_runs) AND l.source_type = 'contribution'
               GROUP BY 1, 2, 3) s), '[]'::jsonb),
    -- Détail individuel des cotisations (liste nominative jointe à la déclaration sociale).
    'social_lines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('employee_id', d.employee_id, 'matricule', d.matricule, 'employee_name', d.employee_name,
               'organism', d.organism, 'code', d.code, 'employee_base', d.employee_base, 'employee_amount', d.employee_amount,
               'employer_base', d.employer_base, 'employer_amount', d.employer_amount)
               ORDER BY d.organism NULLS LAST, d.code, d.matricule)
        FROM (SELECT l.employee_id, e.matricule,
                     btrim(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')) AS employee_name,
                     NULLIF(btrim(l.definition_snapshot -> 'contribution' ->> 'organism'), '') AS organism,
                     l.code_snapshot AS code,
                     COALESCE(sum(l.calculation_base) FILTER (WHERE l.kind = 'deduction'), 0) AS employee_base,
                     COALESCE(sum(l.amount) FILTER (WHERE l.kind = 'deduction'), 0) AS employee_amount,
                     COALESCE(sum(l.calculation_base) FILTER (WHERE l.kind = 'employer_charge'), 0) AS employer_base,
                     COALESCE(sum(l.amount) FILTER (WHERE l.kind = 'employer_charge'), 0) AS employer_amount
                FROM public.payroll_component_lines l
                LEFT JOIN public.employees e ON e.id = l.employee_id AND e.tenant_id = _tenant
               WHERE l.tenant_id = _tenant AND l.run_id = ANY(_runs) AND l.source_type = 'contribution'
               GROUP BY l.employee_id, e.matricule, e.first_name, e.last_name, 4, 5) d), '[]'::jsonb),
    -- Impôt sur salaires retenu par salarié.
    'tax_lines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('employee_id', t.employee_id, 'matricule', t.matricule, 'employee_name', t.employee_name,
               'gross', t.gross, 'tax', t.tax) ORDER BY t.matricule)
        FROM (SELECT pl.employee_id, e.matricule,
                     btrim(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')) AS employee_name,
                     sum(pl.gross) AS gross, sum(pl.taxes) AS tax
                FROM public.payroll_lines pl
                LEFT JOIN public.employees e ON e.id = pl.employee_id AND e.tenant_id = _tenant
               WHERE pl.tenant_id = _tenant AND pl.run_id = ANY(_runs)
               GROUP BY pl.employee_id, e.matricule, e.first_name, e.last_name
              HAVING sum(pl.taxes) <> 0 OR sum(pl.gross) <> 0) t), '[]'::jsonb),
    'tax_total', COALESCE((SELECT sum(pl.taxes) FROM public.payroll_lines pl WHERE pl.tenant_id = _tenant AND pl.run_id = ANY(_runs)), 0),
    'gross_total', COALESCE((SELECT sum(pl.gross) FROM public.payroll_lines pl WHERE pl.tenant_id = _tenant AND pl.run_id = ANY(_runs)), 0));
END $function$;
