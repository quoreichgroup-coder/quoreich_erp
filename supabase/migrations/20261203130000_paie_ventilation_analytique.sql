-- V175 — Ventilation analytique de la paie par salarié (revue RH du 3 déc. 2026 ; référence Sage Paie & RH i7 :
-- ventilation analytique du salarié). Chaque salarié porte au plus une section par axe ; l'écriture de paie (moteur
-- v149) éclate les lignes de charges (rémunérations, charges patronales) par jeu de sections et les impute
-- (impute_line_analytics : comptes de charges seulement, règles d'axe respectées). Les lignes de bilan (personnel,
-- organismes, État) ne sont pas éclatées. Les sections lues sont celles du salarié au moment de la comptabilisation ;
-- une section inactive ou hors validité à la date de paie est refusée par enforce_analytics (QG002).

CREATE TABLE public.employee_analytics (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  axis_id uuid NOT NULL REFERENCES public.analytic_axes(id),
  value_id uuid NOT NULL REFERENCES public.analytic_values(id),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, axis_id)
);
CREATE INDEX employee_analytics_value_idx ON public.employee_analytics (value_id);
ALTER TABLE public.employee_analytics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.employee_analytics FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.employee_analytics TO authenticated;
CREATE POLICY "Lecture société" ON public.employee_analytics FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));

CREATE FUNCTION qerp_module_internal.get_employee_analytics(_employee_id uuid)
 RETURNS TABLE(axis_id uuid, value_id uuid)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT (public.has_hr_perm(auth.uid(), 'view_employees') OR public.has_hr_perm(auth.uid(), 'manage_employees')) THEN
    RAISE EXCEPTION 'Droit insuffisant pour consulter la ventilation analytique' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT a.axis_id, a.value_id FROM public.employee_analytics a
   WHERE a.tenant_id = _tenant AND a.employee_id = _employee_id ORDER BY a.axis_id;
END $function$;

-- Remplace la ventilation du salarié : une valeur par axe, axe et valeur actifs de la société.
CREATE FUNCTION qerp_module_internal.set_employee_analytics(_employee_id uuid, _values uuid[])
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _n integer;
BEGIN
  IF NOT public.has_hr_perm(auth.uid(), 'manage_employees') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.manage_employees' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = _employee_id AND e.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Salarié introuvable dans la société active' USING ERRCODE = 'QG028';
  END IF;
  _values := ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(_values, '{}'::uuid[])) x WHERE x IS NOT NULL);
  IF EXISTS (SELECT 1 FROM unnest(_values) x LEFT JOIN public.analytic_values v ON v.id = x AND v.tenant_id = _tenant
              LEFT JOIN public.analytic_axes ax ON ax.id = v.axis_id
             WHERE v.id IS NULL OR NOT v.is_active OR NOT ax.is_active) THEN
    RAISE EXCEPTION 'Section analytique inconnue ou inactive' USING ERRCODE = 'QG028';
  END IF;
  IF (SELECT count(*) FROM public.analytic_values v WHERE v.id = ANY (_values))
     <> (SELECT count(DISTINCT v.axis_id) FROM public.analytic_values v WHERE v.id = ANY (_values)) THEN
    RAISE EXCEPTION 'Une seule section par axe analytique' USING ERRCODE = 'QG028';
  END IF;
  DELETE FROM public.employee_analytics a WHERE a.employee_id = _employee_id AND a.tenant_id = _tenant;
  INSERT INTO public.employee_analytics (tenant_id, employee_id, axis_id, value_id, updated_by)
  SELECT _tenant, _employee_id, v.axis_id, v.id, auth.uid() FROM public.analytic_values v WHERE v.id = ANY (_values);
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $function$;

CREATE FUNCTION public.get_employee_analytics(_employee_id uuid)
 RETURNS TABLE(axis_id uuid, value_id uuid)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN QUERY SELECT * FROM qerp_module_internal.get_employee_analytics($1); END;$function$;
CREATE FUNCTION public.set_employee_analytics(_employee_id uuid, _values uuid[])
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN qerp_module_internal.set_employee_analytics($1, $2); END;$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.get_employee_analytics(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.set_employee_analytics(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_employee_analytics(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_employee_analytics(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_employee_analytics(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_employee_analytics(uuid, uuid[]) TO authenticated;

-- Comptabilisation de la paie : charges éclatées par section du salarié (moteur v149 ; anciens moteurs inchangés).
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
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, public.require_posting_account(_tenant, 'PAYROLL_NET_PAYABLE'),
      CASE WHEN _net < 0 THEN -_net ELSE 0 END, CASE WHEN _net > 0 THEN _net ELSE 0 END,
      CASE WHEN _net < 0 THEN 'Personnel - trop-perçu à récupérer' ELSE 'Personnel - remunerations dues' END);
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

SELECT public.install_tenant_isolation_triggers();
