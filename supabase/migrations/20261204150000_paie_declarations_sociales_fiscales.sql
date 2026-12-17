-- V184 — Déclarations sociales et fiscales de la paie (revue RH du 3 déc. 2026). Références : Sage Paie (états des
-- cotisations par organisme), SAP HCM (déclarations par pays construites à partir des résultats de paie).
-- Aucun taux, organisme ni format légal n'est fourni : la déclaration est construite à partir des cotisations que la
-- société a paramétrées et confirmées (organisme, code, libellé) et des lignes figées des cycles de la période.
-- Périmètre : cycles de la période AAAA-MM approuvés ou comptabilisés (régularisations comprises, ce sont des
-- différences) ; un brouillon ou un cycle contre-passé ne compte pas. Droit hr.view_payroll, frontière de module RH.

CREATE FUNCTION qerp_module_internal.payroll_declaration(_period text)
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

CREATE FUNCTION public.payroll_declaration(_period text)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN qerp_module_internal.payroll_declaration($1); END;$function$;

REVOKE ALL ON FUNCTION qerp_module_internal.payroll_declaration(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payroll_declaration(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_declaration(text) TO authenticated;
