-- MVP-01: confidentiality is enforced by PostgreSQL, identically for Java and PostgREST.
-- Keep public signatures/module wrappers and historical values. NULL means withheld, never zero.
-- Sage reference/adaptation: docs/superpowers/plans/2026-12-08-rh-paie-mvp.md.
-- Payroll workflow metadata stays visible; money, calculation snapshots and bank exports need view_sensitive.

CREATE FUNCTION qerp_module_internal.payroll_read_tenant() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(),'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE='42501';
  END IF;
  RETURN _tenant;
END $$;

-- Restrictive policies intersect every existing permissive SELECT policy, including custom roles.
-- Owner computations still see their source rows; authenticated direct SQL cannot read their amounts.
DO $migration$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['payroll_runs','payroll_lines','payroll_run_variables','payroll_component_lines',
      'hr_payroll_components','hr_employee_payroll_components','hr_payroll_component_history',
      'hr_payroll_settings','payroll_rule_versions','payroll_contributions','payroll_run_audit','payroll_run_prechecks'] LOOP
    EXECUTE format('CREATE POLICY payroll_sensitive_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
      USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_hr_perm(auth.uid(),''view_sensitive''))',_table);
  END LOOP;
END $migration$;

CREATE FUNCTION public.list_payroll_runs() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid := qerp_module_internal.payroll_read_tenant();
  _sensitive boolean := public.has_hr_perm(auth.uid(),'view_sensitive');
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('HR');
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.pay_date DESC,v.id) FROM (
    SELECT r.id,r.tenant_id,r.period,r.pay_date,r.status,
      CASE WHEN _sensitive THEN r.gross_total END AS gross_total,
      CASE WHEN _sensitive THEN r.net_total END AS net_total,
      CASE WHEN _sensitive THEN r.deductions_total END AS deductions_total,
      CASE WHEN _sensitive THEN r.taxes_total END AS taxes_total,
      CASE WHEN _sensitive THEN r.employer_charges_total END AS employer_charges_total,
      r.employee_count,r.created_by,r.approved_by,r.executed_by,r.approved_at,r.executed_at,
      CASE WHEN _sensitive THEN r.notes END AS notes,r.payroll_country_code,r.payroll_currency_code,
      CASE WHEN _sensitive THEN r.payroll_rules_snapshot END AS payroll_rules_snapshot,
      r.created_at,r.updated_at,r.run_kind,r.regularizes_run_id,r.journal_entry_id,r.reversed_at,r.reversed_by,
      CASE WHEN _sensitive THEN r.reversal_reason END AS reversal_reason,r.reversal_entry_id
    FROM public.payroll_runs r WHERE r.tenant_id=_tenant
  ) v),'[]'::jsonb);
END $$;

CREATE FUNCTION public.list_payroll_lines(_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid := qerp_module_internal.payroll_read_tenant();
  _sensitive boolean := public.has_hr_perm(auth.uid(),'view_sensitive');
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('HR');
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM (
    SELECT l.id,l.tenant_id,l.run_id,l.employee_id,
      CASE WHEN _sensitive THEN l.gross END AS gross,
      CASE WHEN _sensitive THEN l.deductions END AS deductions,
      CASE WHEN _sensitive THEN l.taxes END AS taxes,
      CASE WHEN _sensitive THEN l.net END AS net,
      CASE WHEN _sensitive THEN l.employer_charges END AS employer_charges,l.department_snapshot,
      -- V212 adds snapshots later. JSON access keeps V210 independently installable; once the
      -- snapshot columns exist, a legacy NULL identity stays NULL instead of using today's file.
      CASE WHEN to_jsonb(l) ? 'employee_snapshot' THEN
        CASE WHEN jsonb_typeof(to_jsonb(l)->'employee_snapshot')='object' THEN
          jsonb_build_object('matricule',to_jsonb(l)->'employee_snapshot'->'matricule',
            'first_name',to_jsonb(l)->'employee_snapshot'->'first_name',
            'last_name',to_jsonb(l)->'employee_snapshot'->'last_name',
            'job_title',COALESCE(to_jsonb(l)->'employment_snapshot'->>'job_title_label',to_jsonb(l)->'employment_snapshot'->>'job_title'),
            'hire_date',to_jsonb(l)->'employment_snapshot'->'hire_date')
        END
      ELSE
      jsonb_build_object('matricule',e.matricule,'first_name',e.first_name,'last_name',e.last_name,
        'job_title',COALESCE(NULLIF(public.hr_employee_state_internal(e.id,
          CASE WHEN r.period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
            THEN (to_date(r.period||'-01','YYYY-MM-DD')+interval '1 month - 1 day')::date ELSE CURRENT_DATE END)->>'job_title',''),e.job_title),
        'hire_date',e.hire_date) END AS employee
    FROM public.payroll_lines l
    JOIN public.payroll_runs r ON r.id=l.run_id AND r.tenant_id=_tenant
    JOIN public.employees e ON e.id=l.employee_id AND e.tenant_id=_tenant
    WHERE l.tenant_id=_tenant AND l.run_id=_run_id
  ) v),'[]'::jsonb);
END $$;

CREATE FUNCTION public.list_payroll_run_variables(_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid := qerp_module_internal.payroll_read_tenant();
  _sensitive boolean := public.has_hr_perm(auth.uid(),'view_sensitive');
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('HR');
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.created_at,v.id) FROM (
    SELECT p.id,p.tenant_id,p.run_id,p.employee_id,p.component_id,p.source_key,
      CASE WHEN _sensitive THEN p.amount END AS amount,
      CASE WHEN _sensitive THEN p.reason END AS reason,p.status,p.created_by,p.created_at,p.decided_by,p.decided_at,
      to_jsonb(p)->>'value_kind' AS value_kind,
      CASE WHEN _sensitive THEN p.decision_reason END AS decision_reason
    FROM public.payroll_run_variables p
    JOIN public.payroll_runs r ON r.id=p.run_id AND r.tenant_id=_tenant
    WHERE p.tenant_id=_tenant AND p.run_id=_run_id
  ) v),'[]'::jsonb);
END $$;

CREATE FUNCTION public.list_payroll_register(_from text,_to text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid := qerp_module_internal.payroll_read_tenant();
  _sensitive boolean := public.has_hr_perm(auth.uid(),'view_sensitive');
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('HR');
  IF _from IS NULL OR _to IS NULL OR _from !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      OR _to !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR _from>_to THEN
    RAISE EXCEPTION 'P?riode de rapport invalide' USING ERRCODE='22023';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(v)-'line_id' ORDER BY v.period,v.matricule,v.line_id) FROM (
    SELECT l.id AS line_id,l.tenant_id,r.period,r.status,
      CASE WHEN to_jsonb(l) ? 'employee_snapshot' THEN to_jsonb(l)->'employee_snapshot'->>'matricule' ELSE e.matricule END AS matricule,
      COALESCE(l.department_snapshot,e.department) AS department,
      CASE WHEN _sensitive THEN l.gross END AS gross,CASE WHEN _sensitive THEN l.net END AS net
    FROM public.payroll_lines l
    JOIN public.payroll_runs r ON r.id=l.run_id AND r.tenant_id=_tenant
    JOIN public.employees e ON e.id=l.employee_id AND e.tenant_id=_tenant
    WHERE l.tenant_id=_tenant AND r.status='posted' AND r.period BETWEEN _from AND _to
  ) v),'[]'::jsonb);
END $$;

CREATE FUNCTION public.get_hr_payroll_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid := qerp_module_internal.payroll_read_tenant();
  _sensitive boolean := public.has_hr_perm(auth.uid(),'view_sensitive');
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('HR');
  RETURN (SELECT to_jsonb(v) FROM (
    SELECT s.tenant_id,s.country_code,s.currency_code,s.employee_contribution_pct,
      CASE WHEN _sensitive THEN s.employee_contribution_cap END AS employee_contribution_cap,
      s.employer_contribution_pct,CASE WHEN _sensitive THEN s.employer_contribution_cap END AS employer_contribution_cap,
      CASE WHEN _sensitive THEN s.income_tax_bands END AS income_tax_bands,
      s.rules_effective_from,s.rules_reference,s.rules_validated_at,s.rules_validated_by,s.proration_method,s.ytd_start_month
    FROM public.hr_payroll_settings s WHERE s.tenant_id=_tenant
  ) v);
END $$;

-- Preserve V161 public OIDs/ACLs and their module guards. Add the sensitive guard to the installed
-- internal bodies (V182/V185 override older definitions). No legacy algorithm is forked or reimplemented.
DO $migration$
DECLARE _signature text; _fn regprocedure; _definition text;
BEGIN
  FOREACH _signature IN ARRAY ARRAY[
    'qerp_module_internal.compute_payroll_line(uuid)',
    'qerp_module_internal.payroll_employee_year_to_date(uuid,uuid)',
    'qerp_module_internal.payroll_employee_payable_balances(date)',
    'qerp_module_internal.payroll_declaration(text)',
    'qerp_module_internal.list_payroll_rule_versions()',
    'qerp_module_internal.generate_payroll_payment_file(uuid)',
    'qerp_module_internal.record_payroll_payment_results(uuid,jsonb,date)'] LOOP
    _fn := _signature::regprocedure;
    _definition := pg_get_functiondef(_fn);
    IF _definition !~* '\mBEGIN\M' THEN RAISE EXCEPTION 'Corps PL/pgSQL attendu : %',_signature; END IF;
    _definition := regexp_replace(_definition,'\mBEGIN\M',
      'BEGIN IF NOT COALESCE(public.has_hr_perm(auth.uid(),''view_sensitive''),false) THEN RAISE EXCEPTION ''Droit insuffisant : hr.view_sensitive'' USING ERRCODE=''42501''; END IF;', 'i');
    EXECUTE _definition;
  END LOOP;
END $migration$;

-- Effective salary/state and low-level computations were already owner-only (V82/V153).
-- Keep their existing signatures and ACL boundary, so no new RPC bypass is introduced.
REVOKE ALL ON FUNCTION public.hr_employee_state_at(uuid,date),public.hr_employee_state_internal(uuid,date),
  public.compute_payroll_line_at(uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;

-- Component definitions: values may be fixed money, unit rates or embedded formula/scale constants.
CREATE OR REPLACE FUNCTION qerp_module_internal.list_hr_payroll_components(_include_inactive boolean DEFAULT false)
RETURNS TABLE (id uuid, tenant_id uuid, code text, label text, kind text, calculation_method text,
  amount numeric, cap numeric, effective_from date, effective_to date, gl_account_code text,
  printable boolean, active boolean, sort_order integer, taxable boolean,
  subject_employee_social boolean, subject_employer_social boolean, prorated boolean,
  tax_exempt_pct numeric, tax_exempt_cap numeric, priority integer, base_code text, formula text,
  scale jsonb, scale_mode text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR (NOT public.has_hr_perm(auth.uid(), 'view_payroll')
      AND NOT public.has_hr_perm(auth.uid(), 'manage_payroll_components')) THEN
    RAISE EXCEPTION 'Droit insuffisant pour consulter les rubriques de paie' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT c.id, c.tenant_id, c.code, c.label, c.kind, c.calculation_method, CASE WHEN public.has_hr_perm(auth.uid(),'view_sensitive') THEN c.amount END, CASE WHEN public.has_hr_perm(auth.uid(),'view_sensitive') THEN c.cap END,
      c.effective_from, c.effective_to, c.gl_account_code, c.printable, c.active, c.sort_order,
      c.taxable, c.subject_employee_social, c.subject_employer_social, c.prorated, c.tax_exempt_pct, CASE WHEN public.has_hr_perm(auth.uid(),'view_sensitive') THEN c.tax_exempt_cap END,
      c.priority, c.base_code, CASE WHEN public.has_hr_perm(auth.uid(),'view_sensitive') THEN c.formula END, CASE WHEN public.has_hr_perm(auth.uid(),'view_sensitive') THEN c.scale END, c.scale_mode
    FROM public.hr_payroll_components c
   WHERE c.tenant_id = _tenant AND (_include_inactive OR c.active)
   ORDER BY c.sort_order, c.label, c.code;
END
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.list_hr_employee_payroll_components(_employee uuid)
RETURNS TABLE (id uuid, tenant_id uuid, employee_id uuid, component_id uuid, code text, label text,
  kind text, calculation_method text, amount numeric, amount_override numeric, cap numeric,
  effective_from date, effective_to date, active boolean, quantity numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR (NOT public.has_hr_perm(auth.uid(), 'view_payroll')
      AND NOT public.has_hr_perm(auth.uid(), 'manage_payroll_components')) THEN
    RAISE EXCEPTION 'Droit insuffisant pour consulter les affectations de paie' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = _employee AND e.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Salarie introuvable dans la societe courante' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT a.id, a.tenant_id, a.employee_id, c.id, c.code, c.label, c.kind,
      c.calculation_method, CASE WHEN public.has_hr_perm(auth.uid(),'view_sensitive') THEN COALESCE(a.amount_override, c.amount) END, CASE WHEN public.has_hr_perm(auth.uid(),'view_sensitive') THEN a.amount_override END, CASE WHEN public.has_hr_perm(auth.uid(),'view_sensitive') THEN c.cap END,
      a.effective_from, a.effective_to, a.active, a.quantity
    FROM public.hr_employee_payroll_components a
    JOIN public.hr_payroll_components c ON c.id = a.component_id AND c.tenant_id = a.tenant_id
   WHERE a.tenant_id = _tenant AND a.employee_id = _employee
   ORDER BY a.effective_from DESC, c.sort_order, c.code;
END
$function$;

-- Payment workflow remains visible, including cheque/cash batches; neither a payment permission nor
-- the payment method is a substitute for view_sensitive. No file payload/hash is exposed to a reader.
CREATE OR REPLACE FUNCTION qerp_module_internal.list_payroll_payment_batches(_run_id uuid DEFAULT NULL::uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
  _sensitive boolean := public.has_hr_perm(auth.uid(),'view_sensitive');
BEGIN
  IF _tenant IS NULL OR NOT (public.has_hr_perm(auth.uid(),'payroll_payment')
      OR public.has_hr_perm(auth.uid(),'payroll_payment_approve') OR public.has_hr_perm(auth.uid(),'view_payroll')) THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.payroll_payment' USING ERRCODE='42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(
    (to_jsonb(b)-'tenant_id'-'file_content') || jsonb_build_object(
      'total_amount',CASE WHEN _sensitive THEN b.total_amount END,
      'file_sha256',CASE WHEN _sensitive THEN b.file_sha256 END,
      'reference',CASE WHEN _sensitive THEN b.reference END,
      'cancelled_reason',CASE WHEN _sensitive THEN b.cancelled_reason END,
      'period',r.period,'bank_account_name',a.name,'profile_label',p.label,
      'lines',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',l.id,'line_number',l.line_number,
        'employee_id',l.employee_id,'matricule',e.matricule,'beneficiary_name',l.beneficiary_name,
        'amount',CASE WHEN _sensitive THEN l.amount END,'status',l.status,
        'bank_account',CASE WHEN _sensitive THEN l.bank_account_snapshot END,
        'rejection_reason',CASE WHEN _sensitive THEN l.rejection_reason END,'result_date',l.result_date) ORDER BY l.line_number)
        FROM public.payroll_payment_lines l JOIN public.employees e ON e.id=l.employee_id AND e.tenant_id=_tenant
        WHERE l.batch_id=b.id AND l.tenant_id=_tenant AND l.run_id=b.run_id),'[]'::jsonb)) ORDER BY b.created_at DESC,b.id)
    FROM public.payroll_payment_batches b
    JOIN public.payroll_runs r ON r.id=b.run_id AND r.tenant_id=_tenant
    JOIN public.bank_accounts a ON a.id=b.bank_account_id AND a.tenant_id=_tenant
    LEFT JOIN public.payroll_bank_file_profiles p ON p.id=b.profile_id AND p.tenant_id=_tenant
    WHERE b.tenant_id=_tenant AND (_run_id IS NULL OR b.run_id=_run_id)),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.payroll_run_payment_status(_run_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
  _sensitive boolean := public.has_hr_perm(auth.uid(),'view_sensitive');
BEGIN
  IF _tenant IS NULL OR NOT (public.has_hr_perm(auth.uid(),'payroll_payment') OR public.has_hr_perm(auth.uid(),'view_payroll')) THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.payroll_payment' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.payroll_runs r WHERE r.id=_run_id AND r.tenant_id=_tenant) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'net_total',CASE WHEN _sensitive THEN (SELECT COALESCE(sum(l.net) FILTER(WHERE l.net>0),0)
      FROM public.payroll_lines l WHERE l.tenant_id=_tenant AND l.run_id=_run_id) END,
    'paid',CASE WHEN _sensitive THEN (SELECT COALESCE(sum(p.amount),0) FROM public.payroll_payment_lines p
      WHERE p.tenant_id=_tenant AND p.run_id=_run_id AND p.status='paid') END,
    'in_progress',CASE WHEN _sensitive THEN (SELECT COALESCE(sum(p.amount),0) FROM public.payroll_payment_lines p
      WHERE p.tenant_id=_tenant AND p.run_id=_run_id AND p.status='pending') END,
    'rejected_open',(SELECT count(*) FROM public.payroll_payment_lines p WHERE p.tenant_id=_tenant AND p.run_id=_run_id AND p.status='rejected'
      AND NOT EXISTS(SELECT 1 FROM public.payroll_payment_lines q WHERE q.tenant_id=_tenant AND q.run_id=_run_id
        AND q.employee_id=p.employee_id AND q.status IN ('pending','paid'))));
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.list_payroll_runs(),public.list_payroll_lines(uuid),public.list_payroll_run_variables(uuid),
  public.list_payroll_register(text,text),public.get_hr_payroll_settings() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.list_payroll_runs(),public.list_payroll_lines(uuid),public.list_payroll_run_variables(uuid),
  public.list_payroll_register(text,text),public.get_hr_payroll_settings() TO authenticated;
