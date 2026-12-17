-- Corrige le registre des avances : le montant récupéré est la somme des retenues postées.
CREATE OR REPLACE FUNCTION public.payroll_salary_advance_list()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _rows jsonb;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN RAISE EXCEPTION 'Droit sensible requis' USING ERRCODE='42501'; END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.requested_at DESC),'[]'::jsonb) INTO _rows FROM (
    SELECT a.id,a.request_number,a.employee_id,e.matricule,e.first_name,e.last_name,a.amount,a.purpose,a.status,
      a.requested_by,a.requested_at,a.decided_by,a.decided_at,a.decision_reason,a.paid_at,a.payment_method,
      a.treasury_account_id,a.journal_entry_id,
      COALESCE((SELECT sum(v.amount) FROM public.payroll_salary_advance_recoveries r
        JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id
        JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id
        WHERE r.advance_id=a.id AND r.tenant_id=_tenant AND v.status='approved' AND pr.status='posted'),0) AS recovered_amount,
      a.amount-COALESCE((SELECT sum(v.amount) FROM public.payroll_salary_advance_recoveries r
        JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id
        JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id
        WHERE r.advance_id=a.id AND r.tenant_id=_tenant AND v.status IN ('pending','approved') AND pr.status<>'reversed'),0) AS remaining_amount
    FROM public.payroll_salary_advances a JOIN public.employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id
    WHERE a.tenant_id=_tenant
  ) x;
  RETURN _rows;
END $$;
