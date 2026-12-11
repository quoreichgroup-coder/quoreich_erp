-- MVP-03: one row generator for preview and posting, including employee payable and analytics.
CREATE FUNCTION qerp_module_internal.payroll_posting_rows(_run_id uuid)
RETURNS TABLE(account_id uuid,debit numeric,credit numeric,label text,employee_id uuid,analytics uuid[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.payroll_runs%ROWTYPE;
  _gross numeric; _ded numeric; _tax numeric; _charges numeric;
  _component_charges numeric := 0; _component_deductions numeric := 0;
  _row record;
BEGIN
  SELECT r.* INTO _run FROM public.payroll_runs r WHERE r.id=_run_id AND r.tenant_id=_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cycle introuvable' USING ERRCODE='42501'; END IF;
  -- Existing postings are read from their recorded lines, never reconstructed from today's mappings.
  IF _run.journal_entry_id IS NOT NULL THEN
    RETURN QUERY SELECT l.account_id,l.debit,l.credit,l.description,l.employee_id,
      coalesce((SELECT array_agg(a.value_id ORDER BY a.value_id) FROM public.journal_line_analytics a WHERE a.line_id=l.id),'{}'::uuid[])
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id=l.entry_id AND e.tenant_id=_tenant
      WHERE l.entry_id=_run.journal_entry_id ORDER BY l.account_id,l.id;
    RETURN;
  END IF;
  SELECT coalesce(sum(l.gross),0),coalesce(sum(l.deductions),0),coalesce(sum(l.taxes),0),coalesce(sum(l.employer_charges),0)
    INTO _gross,_ded,_tax,_charges FROM public.payroll_lines l WHERE l.run_id=_run_id AND l.tenant_id=_tenant;

  IF _run.payroll_rules_snapshot->>'engine'='v149' THEN
    RETURN QUERY WITH raw AS (
      SELECT public.hr_component_posting_account(_tenant,coalesce(l.definition_snapshot->>'gl_account_code',''),
          CASE WHEN l.kind='earning' THEN 'PAYROLL_SALARIES' ELSE 'PAYROLL_EMPLOYER_CHARGES' END) AS aid,
        l.amount AS amt,l.label_snapshot AS lbl,
        CASE WHEN l.kind='earning' THEN 'Rémunérations' ELSE 'Charges patronales' END AS grp,'D' AS side,
        coalesce((SELECT array_agg(ea.value_id ORDER BY ea.value_id) FROM public.employee_analytics ea
          WHERE ea.tenant_id=_tenant AND ea.employee_id=l.employee_id),'{}'::uuid[]) AS vals
      FROM public.payroll_component_lines l WHERE l.tenant_id=_tenant AND l.run_id=_run_id
        AND l.kind IN ('earning','employer_charge') AND l.amount<>0
      UNION ALL
      SELECT public.hr_component_posting_account(_tenant,coalesce(l.definition_snapshot->>'gl_account_code',''),'PAYROLL_SOCIAL'),
        l.amount,l.label_snapshot,'Retenues et cotisations','C','{}'::uuid[]
      FROM public.payroll_component_lines l WHERE l.tenant_id=_tenant AND l.run_id=_run_id AND l.kind='deduction' AND l.amount<>0
      UNION ALL
      SELECT public.hr_component_posting_account(_tenant,
        CASE WHEN coalesce(l.definition_snapshot->>'side','')='employer' OR l.source_type='contribution'
          THEN coalesce(l.definition_snapshot->>'payable_account_code','') ELSE '' END,'PAYROLL_SOCIAL'),
        l.amount,l.label_snapshot,'Organismes sociaux','C','{}'::uuid[]
      FROM public.payroll_component_lines l WHERE l.tenant_id=_tenant AND l.run_id=_run_id AND l.kind='employer_charge' AND l.amount<>0
    ), grouped AS (
      SELECT x.aid,sum(CASE WHEN x.side='D' THEN x.amt ELSE -x.amt END) AS signed,
        CASE WHEN count(DISTINCT x.lbl)=1 THEN min(x.lbl) ELSE min(x.grp) END AS lbl,x.vals
      FROM raw x GROUP BY x.aid,x.side,x.vals
    ) SELECT g.aid,greatest(g.signed,0),greatest(-g.signed,0),g.lbl,NULL::uuid,g.vals
      FROM grouped g WHERE g.signed<>0 ORDER BY g.aid,g.signed;
  ELSIF EXISTS(SELECT 1 FROM public.payroll_component_lines l WHERE l.run_id=_run_id AND l.tenant_id=_tenant) THEN
    SELECT coalesce(sum(l.amount),0) INTO _component_charges FROM public.payroll_component_lines l
      WHERE l.run_id=_run_id AND l.tenant_id=_tenant AND l.kind='employer_charge';
    RETURN QUERY SELECT public.hr_component_posting_account(_tenant,
        coalesce(nullif(btrim(l.definition_snapshot->>'gl_account_code'),''),''),
        CASE WHEN l.kind='earning' THEN 'PAYROLL_SALARIES' ELSE 'PAYROLL_EMPLOYER_CHARGES' END),
      sum(l.amount),0::numeric,min(l.label_snapshot),NULL::uuid,'{}'::uuid[]
    FROM public.payroll_component_lines l WHERE l.run_id=_run_id AND l.tenant_id=_tenant
      AND l.kind IN ('earning','employer_charge') AND l.amount>0
    GROUP BY l.kind,coalesce(nullif(btrim(l.definition_snapshot->>'gl_account_code'),''),'');
    IF _charges>_component_charges THEN
      RETURN QUERY SELECT public.require_posting_account(_tenant,'PAYROLL_EMPLOYER_CHARGES'),
        _charges-_component_charges,0::numeric,'Cotisations patronales legales'::text,NULL::uuid,'{}'::uuid[];
    END IF;
    SELECT coalesce(sum(l.amount),0) INTO _component_deductions FROM public.payroll_component_lines l
      WHERE l.run_id=_run_id AND l.tenant_id=_tenant AND l.kind='deduction' AND l.amount>0;
    RETURN QUERY SELECT public.hr_component_posting_account(_tenant,
        coalesce(nullif(btrim(l.definition_snapshot->>'gl_account_code'),''),''),'PAYROLL_SOCIAL'),
      0::numeric,sum(l.amount),min(l.label_snapshot),NULL::uuid,'{}'::uuid[]
      FROM public.payroll_component_lines l WHERE l.run_id=_run_id AND l.tenant_id=_tenant AND l.kind='deduction' AND l.amount>0
      GROUP BY coalesce(nullif(btrim(l.definition_snapshot->>'gl_account_code'),''),'');
  ELSE
    IF _gross<>0 THEN RETURN QUERY SELECT public.require_posting_account(_tenant,'PAYROLL_SALARIES'),
      greatest(_gross,0),greatest(-_gross,0),'Salaires bruts'::text,NULL::uuid,'{}'::uuid[]; END IF;
    IF _charges<>0 THEN RETURN QUERY SELECT public.require_posting_account(_tenant,'PAYROLL_EMPLOYER_CHARGES'),
      greatest(_charges,0),greatest(-_charges,0),'Charges patronales'::text,NULL::uuid,'{}'::uuid[]; END IF;
  END IF;
  RETURN QUERY SELECT public.require_posting_account(_tenant,'PAYROLL_NET_PAYABLE'),greatest(-n.amt,0),greatest(n.amt,0),
    CASE WHEN n.amt<0 THEN 'Personnel - trop-perçu à récupérer' ELSE 'Personnel - remunerations dues' END,
    n.eid,'{}'::uuid[] FROM (SELECT l.employee_id AS eid,sum(l.net) AS amt FROM public.payroll_lines l
      WHERE l.run_id=_run_id AND l.tenant_id=_tenant GROUP BY l.employee_id) n WHERE n.amt<>0 ORDER BY n.eid;
  IF _run.payroll_rules_snapshot->>'engine' IS DISTINCT FROM 'v149' AND _ded+_charges-_component_deductions>0 THEN
    RETURN QUERY SELECT public.require_posting_account(_tenant,'PAYROLL_SOCIAL'),0::numeric,
      _ded+_charges-_component_deductions,'Organismes sociaux'::text,NULL::uuid,'{}'::uuid[];
  END IF;
  IF _tax<>0 THEN RETURN QUERY SELECT public.require_posting_account(_tenant,'PAYROLL_TAX'),
    greatest(-_tax,0),greatest(_tax,0),'Etat - impot sur salaires'::text,NULL::uuid,'{}'::uuid[]; END IF;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.payroll_posting_rows(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.preview_payroll_posting(_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _lines jsonb; _debit numeric; _credit numeric;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT coalesce(public.has_hr_perm(auth.uid(),'view_sensitive'),false) THEN
    RAISE EXCEPTION 'Droit sensible requis pour consulter l’écriture de paie' USING ERRCODE='42501';
  END IF;
  WITH rows AS MATERIALIZED (
    SELECT p.*,g.code AS account,g.name AS account_name,
      coalesce((SELECT string_agg(v.code||' — '||v.name,', ' ORDER BY v.code) FROM public.analytic_values v
        WHERE v.id=ANY(p.analytics) AND v.tenant_id=public.get_user_tenant_id(auth.uid())),'') AS analytic_labels
      FROM qerp_module_internal.payroll_posting_rows(_run_id) p JOIN public.gl_accounts g ON g.id=p.account_id
  ) SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.account,r.employee_id,r.label),'[]'),
      coalesce(sum(r.debit),0),coalesce(sum(r.credit),0) INTO _lines,_debit,_credit FROM rows r;
  RETURN jsonb_build_object('lines',_lines,'total_debit',_debit,'total_credit',_credit,
    'balanced',jsonb_array_length(_lines)>0 AND abs(_debit-_credit)<0.01);
END $$;
REVOKE ALL ON FUNCTION public.preview_payroll_posting(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.preview_payroll_posting(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION qerp_module_internal.post_payroll_run(_run_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _run public.payroll_runs%ROWTYPE;
  _entry uuid; _line record; _line_id uuid; _number text; _count integer:=0;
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
  _number:='JE-PAY-'||_run.period||'-'||substr(_run_id::text,1,8);
  INSERT INTO public.journal_entries(tenant_id,entry_number,entry_date,description,source,status,created_by)
    VALUES(_tenant,_number,_run.pay_date,CASE WHEN _run.run_kind='regularization' THEN 'Régularisation paie ' ELSE 'Paie ' END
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
