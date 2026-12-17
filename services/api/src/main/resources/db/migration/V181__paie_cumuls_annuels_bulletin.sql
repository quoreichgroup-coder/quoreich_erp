-- V181 — Cumuls annuels du salarié sur le bulletin (revue RH du 3 déc. 2026 ; référence Sage Paie & RH i7 :
-- cumuls de l'année civile imprimés sur chaque bulletin). Le bulletin ne montrait que la période.
-- Cumul = lignes du salarié dans les cycles de la même année civile (période AAAA-MM), jusqu'à la période du
-- bulletin incluse, approuvés ou comptabilisés (régularisations comprises : ce sont des différences) ; le cycle du
-- bulletin compte toujours, même en brouillon, pour que l'aperçu donne le cumul qu'il produira. Un cycle
-- contre-passé (« reversed ») ou un autre brouillon ne compte pas. Lecture : société de l'appelant et droit
-- hr.view_payroll, comme les lignes de paie ; frontière de module RH.

CREATE FUNCTION qerp_module_internal.payroll_employee_year_to_date(_run_id uuid, _employee_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.payroll_runs%ROWTYPE;
  _result jsonb;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _run FROM public.payroll_runs WHERE id = _run_id AND tenant_id = _tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cycle de paie introuvable dans la société' USING ERRCODE = 'QG028';
  END IF;
  IF _run.period !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Période du cycle illisible : %', _run.period USING ERRCODE = 'QG028';
  END IF;
  SELECT jsonb_build_object(
           'year', left(_run.period, 4),
           'from_period', left(_run.period, 4) || '-01',
           'to_period', _run.period,
           'runs_count', count(DISTINCT r.id),
           'gross', COALESCE(sum(l.gross), 0),
           'deductions', COALESCE(sum(l.deductions), 0),
           'taxes', COALESCE(sum(l.taxes), 0),
           'net', COALESCE(sum(l.net), 0),
           'employer_charges', COALESCE(sum(l.employer_charges), 0))
    INTO _result
    FROM public.payroll_runs r
    JOIN public.payroll_lines l ON l.run_id = r.id AND l.tenant_id = _tenant AND l.employee_id = _employee_id
   WHERE r.tenant_id = _tenant
     AND left(r.period, 4) = left(_run.period, 4)
     AND r.period <= _run.period
     AND (r.id = _run.id OR r.status IN ('approved', 'posted'));
  RETURN _result;
END $function$;

CREATE FUNCTION public.payroll_employee_year_to_date(_run_id uuid, _employee_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN qerp_module_internal.payroll_employee_year_to_date($1, $2); END;$function$;

REVOKE ALL ON FUNCTION qerp_module_internal.payroll_employee_year_to_date(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payroll_employee_year_to_date(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_employee_year_to_date(uuid, uuid) TO authenticated;
