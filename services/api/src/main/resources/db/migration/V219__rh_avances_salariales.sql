-- MVP-13: advances paid to employees, separate from expense advances (V112).
INSERT INTO public.posting_roles(code,label,module,description,expected_prefixes)
VALUES ('PAYROLL_ADVANCE_RECEIVABLE','Avances sur salaire à récupérer','PAY',
  'Débit au décaissement et crédit à la récupération en paie',NULL)
ON CONFLICT(code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.journal_for_source(_source text)
RETURNS text LANGUAGE sql IMMUTABLE AS $function$
  SELECT CASE _source
    WHEN 'ar_invoice' THEN 'VT' WHEN 'ar_credit_note' THEN 'VT' WHEN 'ap_invoice' THEN 'AC'
    WHEN 'ap_credit_note' THEN 'AC' WHEN 'goods_receipt' THEN 'AC' WHEN 'grni_return' THEN 'AC'
    WHEN 'ar_receipt' THEN 'BQ' WHEN 'ar_advance' THEN 'BQ' WHEN 'ar_refund' THEN 'BQ'
    WHEN 'ap_payment' THEN 'BQ' WHEN 'ap_advance' THEN 'BQ' WHEN 'treasury' THEN 'BQ' WHEN 'expense_payment' THEN 'BQ'
    WHEN 'expense_advance' THEN 'BQ' WHEN 'expense_advance_refund' THEN 'BQ'
    WHEN 'payroll_payment' THEN 'BQ' WHEN 'payroll_advance' THEN 'BQ' WHEN 'payroll' THEN 'PA' ELSE 'OD' END
$function$;

ALTER TABLE public.employees ADD CONSTRAINT payroll_salary_advance_employee_tenant UNIQUE(id,tenant_id);
ALTER TABLE public.bank_accounts ADD CONSTRAINT payroll_salary_advance_bank_tenant UNIQUE(id,tenant_id);
ALTER TABLE public.payroll_runs ADD CONSTRAINT payroll_salary_advance_run_tenant UNIQUE(id,tenant_id);
ALTER TABLE public.payroll_run_variables ADD CONSTRAINT payroll_salary_advance_variable_tenant UNIQUE(id,tenant_id);

CREATE TABLE public.payroll_salary_advance_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  deduction_component_id uuid NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(deduction_component_id,tenant_id)
    REFERENCES public.hr_payroll_components(id,tenant_id) ON DELETE RESTRICT
);

CREATE TABLE public.payroll_salary_advances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  request_number text NOT NULL,
  employee_id uuid NOT NULL,
  amount numeric(18,2) NOT NULL CHECK(amount>0),
  purpose text NOT NULL CHECK(length(btrim(purpose)) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled','paid')),
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_reason text,
  paid_at date,
  payment_method text,
  treasury_account_id uuid,
  journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,request_number),
  UNIQUE(id,tenant_id),
  FOREIGN KEY(employee_id,tenant_id) REFERENCES public.employees(id,tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY(treasury_account_id,tenant_id) REFERENCES public.bank_accounts(id,tenant_id) ON DELETE RESTRICT,
  CHECK((status='paid')=(journal_entry_id IS NOT NULL AND paid_at IS NOT NULL AND payment_method IS NOT NULL))
);
CREATE INDEX payroll_salary_advances_employee_idx
  ON public.payroll_salary_advances(tenant_id,employee_id,status,requested_at DESC);

CREATE TABLE public.payroll_salary_advance_recoveries (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  advance_id uuid NOT NULL,
  run_id uuid NOT NULL,
  variable_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,advance_id,run_id),
  FOREIGN KEY(advance_id,tenant_id) REFERENCES public.payroll_salary_advances(id,tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY(run_id,tenant_id) REFERENCES public.payroll_runs(id,tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY(variable_id,tenant_id) REFERENCES public.payroll_run_variables(id,tenant_id) ON DELETE RESTRICT
);

CREATE OR REPLACE FUNCTION qerp_module_internal.guard_payroll_salary_advance_account_mapping()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=OLD.tenant_id;
BEGIN
  IF OLD.role_code='PAYROLL_ADVANCE_RECEIVABLE'
    AND (TG_OP='DELETE' OR NEW.gl_account_id IS DISTINCT FROM OLD.gl_account_id)
    AND EXISTS (
      SELECT 1 FROM public.payroll_salary_advances a
      WHERE a.tenant_id=_tenant AND a.status='paid' AND a.amount-COALESCE((
        SELECT sum(v.amount) FROM public.payroll_salary_advance_recoveries r
        JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id AND v.status='approved'
        JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id AND pr.status='posted'
        WHERE r.advance_id=a.id AND r.tenant_id=_tenant),0)>0
    ) THEN RAISE EXCEPTION 'Le compte de créance ne peut pas changer tant qu''une avance reste à récupérer' USING ERRCODE='QG028'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payroll_salary_advance_account_mapping_guard
  BEFORE UPDATE OR DELETE ON public.tenant_posting_accounts
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_payroll_salary_advance_account_mapping();

CREATE OR REPLACE FUNCTION qerp_module_internal.guard_payroll_salary_advance_component()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=OLD.tenant_id;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.payroll_salary_advances a WHERE a.tenant_id=_tenant AND a.status='paid'
      AND a.amount-COALESCE((SELECT sum(v.amount) FROM public.payroll_salary_advance_recoveries r
        JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id AND v.status='approved'
        JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id AND pr.status='posted'
        WHERE r.advance_id=a.id AND r.tenant_id=_tenant),0)>0
  ) AND (EXISTS(SELECT 1 FROM public.payroll_salary_advance_settings s WHERE s.tenant_id=_tenant AND s.deduction_component_id=OLD.id)
      OR EXISTS(SELECT 1 FROM public.payroll_salary_advance_recoveries r JOIN public.payroll_run_variables v ON v.id=r.variable_id
        WHERE r.tenant_id=_tenant AND v.component_id=OLD.id))
  THEN
    IF TG_OP='DELETE' OR NEW.kind<>'deduction' OR NOT NEW.active OR NEW.gl_account_code IS DISTINCT FROM (
      SELECT g.code FROM public.gl_accounts g WHERE g.id=public.posting_account(_tenant,'PAYROLL_ADVANCE_RECEIVABLE') AND g.tenant_id=_tenant
    ) THEN RAISE EXCEPTION 'La rubrique d''une avance ouverte doit rester active et imputée à son compte de créance' USING ERRCODE='QG028'; END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payroll_salary_advance_component_guard
  BEFORE UPDATE OF gl_account_code,kind,active,effective_from,effective_to OR DELETE ON public.hr_payroll_components
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_payroll_salary_advance_component();

ALTER TABLE public.payroll_salary_advance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_salary_advances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_salary_advance_recoveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payroll_salary_advance_settings,public.payroll_salary_advances,
  public.payroll_salary_advance_recoveries FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.payroll_salary_advance_settings,public.payroll_salary_advances,
  public.payroll_salary_advance_recoveries TO authenticated;
CREATE POLICY payroll_salary_advance_settings_read ON public.payroll_salary_advance_settings
  FOR SELECT TO authenticated USING(tenant_id=public.get_user_tenant_id(auth.uid())
    AND public.has_hr_perm(auth.uid(),'payroll_settings'));
CREATE POLICY payroll_salary_advances_read ON public.payroll_salary_advances
  FOR SELECT TO authenticated USING(tenant_id=public.get_user_tenant_id(auth.uid())
    AND public.has_hr_perm(auth.uid(),'view_sensitive'));
CREATE POLICY payroll_salary_advance_recoveries_read ON public.payroll_salary_advance_recoveries
  FOR SELECT TO authenticated USING(tenant_id=public.get_user_tenant_id(auth.uid())
    AND public.has_hr_perm(auth.uid(),'view_sensitive'));

DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['payroll_salary_advance_settings','payroll_salary_advances','payroll_salary_advance_recoveries'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''HR'')))',_table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''HR'')))',_table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''HR''))) WITH CHECK ((SELECT public.company_module_active(''HR'')))',_table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''HR'')))',_table);
  END LOOP;
END $company_module_policies$;

CREATE OR REPLACE FUNCTION public.set_payroll_salary_advance_component(_component uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _account uuid; _code text;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'payroll_settings') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN
    RAISE EXCEPTION 'Droit de paramétrage RH sensible requis' USING ERRCODE='42501';
  END IF;
  SELECT c.gl_account_code INTO _code FROM public.hr_payroll_components c
    WHERE c.id=_component AND c.tenant_id=_tenant AND c.active AND c.kind='deduction'
      AND c.effective_from<=CURRENT_DATE AND (c.effective_to IS NULL OR c.effective_to>=CURRENT_DATE);
  IF NOT FOUND THEN RAISE EXCEPTION 'Choisir une rubrique de retenue active et applicable' USING ERRCODE='QG028'; END IF;
  _account:=public.posting_account(_tenant,'PAYROLL_ADVANCE_RECEIVABLE');
  IF _account IS NULL OR NULLIF(btrim(_code),'') IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.gl_accounts g WHERE g.id=_account AND g.tenant_id=_tenant AND g.code=_code AND g.account_type='asset') THEN
    RAISE EXCEPTION 'Configurer le compte de créance puis une rubrique qui impute ce même compte' USING ERRCODE='QG001';
  END IF;
  INSERT INTO public.payroll_salary_advance_settings(tenant_id,deduction_component_id,updated_by)
    VALUES(_tenant,_component,auth.uid()) ON CONFLICT(tenant_id) DO UPDATE
      SET deduction_component_id=EXCLUDED.deduction_component_id,updated_by=auth.uid(),updated_at=now();
  RETURN jsonb_build_object('tenant_id',_tenant,'deduction_component_id',_component,'receivable_account_id',_account);
END $$;

CREATE OR REPLACE FUNCTION public.get_payroll_salary_advance_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _result jsonb;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'payroll_settings') THEN RAISE EXCEPTION 'Droit de paramétrage paie requis' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('deduction_component_id',s.deduction_component_id,'component_code',c.code,
    'component_label',c.label,'component_account_code',c.gl_account_code,
    'receivable_account_id',public.posting_account(_tenant,'PAYROLL_ADVANCE_RECEIVABLE'))
    INTO _result FROM public.payroll_salary_advance_settings s
    JOIN public.hr_payroll_components c ON c.id=s.deduction_component_id AND c.tenant_id=s.tenant_id
    WHERE s.tenant_id=_tenant;
  RETURN COALESCE(_result,'{}'::jsonb);
END $$;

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
      a.amount-COALESCE((SELECT sum(v.amount) FROM public.payroll_salary_advance_recoveries r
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

CREATE OR REPLACE FUNCTION public.request_payroll_salary_advance(_employee uuid,_amount numeric,_purpose text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _id uuid:=gen_random_uuid(); _number text; _who text;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'payroll_payment') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN
    RAISE EXCEPTION 'Droit de demande d''avance salariale requis' USING ERRCODE='42501';
  END IF;
  IF _amount IS NULL OR _amount<=0 OR _amount>=10000000000000000 OR _amount<>round(_amount,2)
    OR length(btrim(COALESCE(_purpose,''))) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Montant et motif de la demande requis' USING ERRCODE='QG028';
  END IF;
  SELECT first_name||' '||last_name INTO _who FROM public.employees WHERE id=_employee AND tenant_id=_tenant AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Salarié actif introuvable dans la société' USING ERRCODE='QG027'; END IF;
  INSERT INTO public.ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency)
    SELECT _tenant,'payroll_salary_advance','AVP-','AVP-YYYY-####',1,'yearly'
    WHERE NOT EXISTS(SELECT 1 FROM public.ar_numbering_series WHERE tenant_id=_tenant AND doc_type='payroll_salary_advance');
  _number:=public.next_document_number(_tenant,'payroll_salary_advance',CURRENT_DATE);
  INSERT INTO public.payroll_salary_advances(id,tenant_id,request_number,employee_id,amount,purpose,requested_by)
    VALUES(_id,_tenant,_number,_employee,_amount,btrim(_purpose),auth.uid());
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.decide_payroll_salary_advance(_advance uuid,_approve boolean,_reason text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _a public.payroll_salary_advances%ROWTYPE;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'payroll_payment_approve') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN
    RAISE EXCEPTION 'Droit d''approbation des avances salariales requis' USING ERRCODE='42501';
  END IF;
  SELECT * INTO _a FROM public.payroll_salary_advances WHERE id=_advance AND tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND OR _a.status<>'pending' THEN RAISE EXCEPTION 'Demande en attente introuvable' USING ERRCODE='QG028'; END IF;
  IF _a.requested_by=auth.uid() THEN RAISE EXCEPTION 'Une autre personne doit approuver la demande' USING ERRCODE='42501'; END IF;
  IF NOT _approve AND length(btrim(COALESCE(_reason,''))) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Motif de rejet requis' USING ERRCODE='QG028';
  END IF;
  UPDATE public.payroll_salary_advances SET status=CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,
    decided_by=auth.uid(),decided_at=now(),decision_reason=NULLIF(btrim(_reason),'') WHERE id=_advance;
  RETURN CASE WHEN _approve THEN 'approved' ELSE 'rejected' END;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_payroll_salary_advance(_advance uuid,_reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _a public.payroll_salary_advances%ROWTYPE;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'payroll_payment') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN RAISE EXCEPTION 'Droit insuffisant' USING ERRCODE='42501'; END IF;
  SELECT * INTO _a FROM public.payroll_salary_advances WHERE id=_advance AND tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND OR _a.status NOT IN ('pending','approved','rejected') OR length(btrim(COALESCE(_reason,''))) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Seule une demande non payée peut être annulée avec motif' USING ERRCODE='QG028';
  END IF;
  IF _a.requested_by<>auth.uid() AND NOT public.has_hr_perm(auth.uid(),'payroll_payment_approve') THEN RAISE EXCEPTION 'Droit insuffisant' USING ERRCODE='42501'; END IF;
  UPDATE public.payroll_salary_advances SET status='cancelled',decision_reason=btrim(_reason),decided_by=auth.uid(),decided_at=now() WHERE id=_advance;
  RETURN 'cancelled';
END $$;

CREATE OR REPLACE FUNCTION public.payroll_salary_advance_pay(_advance uuid,_date date,_method text DEFAULT 'bank_transfer',
  _treasury_account uuid DEFAULT NULL,_reference text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _a public.payroll_salary_advances%ROWTYPE; _account uuid; _entry uuid;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'payroll_payment') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN RAISE EXCEPTION 'Droit de paiement requis' USING ERRCODE='42501'; END IF;
  SELECT * INTO _a FROM public.payroll_salary_advances WHERE id=_advance AND tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND OR _a.status<>'approved' THEN RAISE EXCEPTION 'Seule une avance approuvée peut être payée' USING ERRCODE='QG028'; END IF;
  IF _date IS NULL OR _method NOT IN ('cash','mobile_money','bank_transfer') THEN RAISE EXCEPTION 'Date ou mode de paiement invalide' USING ERRCODE='QG028'; END IF;
  PERFORM public.assert_fiscal_period_open(_tenant,_date,'TREASURY');
  _account:=public.resolve_treasury_account(_tenant,_treasury_account,_method);
  IF _account IS NULL THEN RAISE EXCEPTION 'Un compte de trésorerie actif est requis pour confirmer le paiement' USING ERRCODE='QG023'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.gl_accounts g WHERE g.id=public.require_posting_account(_tenant,'PAYROLL_ADVANCE_RECEIVABLE')
    AND g.tenant_id=_tenant AND g.account_type='asset') THEN RAISE EXCEPTION 'Le rôle de créance doit pointer vers un compte d''actif' USING ERRCODE='QG001'; END IF;
  _entry:=public.post_two_line_entry(_tenant,_date,'payroll_advance','Avance sur salaire '||_a.request_number,
    public.require_posting_account(_tenant,'PAYROLL_ADVANCE_RECEIVABLE'),public.treasury_gl_account(_tenant,_account,_method,true),_a.amount);
  PERFORM public.record_treasury_line(_tenant,_account,_date,-_a.amount,'advance','Avance sur salaire '||_a.request_number,
    NULLIF(btrim(_reference),''),_entry,NULL,NULL);
  UPDATE public.payroll_salary_advances SET status='paid',paid_at=_date,payment_method=_method,treasury_account_id=_account,journal_entry_id=_entry
    WHERE id=_advance;
  RETURN _entry;
END $$;

CREATE OR REPLACE FUNCTION public.propose_payroll_salary_advance_recovery(_advance uuid,_run uuid,_amount numeric,_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _a public.payroll_salary_advances%ROWTYPE; _runrow public.payroll_runs%ROWTYPE;
  _component uuid; _remaining numeric; _variable uuid; _source text;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'create_payroll_run') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN RAISE EXCEPTION 'Droit de préparation de paie requis' USING ERRCODE='42501'; END IF;
  SELECT * INTO _a FROM public.payroll_salary_advances WHERE id=_advance AND tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND OR _a.status<>'paid' THEN RAISE EXCEPTION 'Seule une avance payée peut être récupérée' USING ERRCODE='QG028'; END IF;
  SELECT * INTO _runrow FROM public.payroll_runs WHERE id=_run AND tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND OR _runrow.status<>'draft' THEN RAISE EXCEPTION 'Cycle de paie brouillon introuvable' USING ERRCODE='QG028'; END IF;
  SELECT deduction_component_id INTO _component FROM public.payroll_salary_advance_settings WHERE tenant_id=_tenant;
  IF _component IS NULL THEN RAISE EXCEPTION 'Configurer la rubrique de retenue des avances' USING ERRCODE='QG001'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.hr_payroll_components c JOIN public.gl_accounts g
      ON g.id=public.posting_account(_tenant,'PAYROLL_ADVANCE_RECEIVABLE') AND g.tenant_id=_tenant AND g.account_type='asset'
    WHERE c.id=_component AND c.tenant_id=_tenant AND c.kind='deduction' AND c.active AND c.gl_account_code=g.code) THEN
    RAISE EXCEPTION 'La rubrique configurée doit rester une retenue active imputée au compte de créance' USING ERRCODE='QG001';
  END IF;
  SELECT _a.amount-COALESCE(sum(v.amount) FILTER(WHERE v.status IN ('pending','approved') AND pr.status<>'reversed'),0)
    INTO _remaining FROM public.payroll_salary_advance_recoveries r
    JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id
    JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id
    WHERE r.tenant_id=_tenant AND r.advance_id=_advance;
  IF _amount IS NULL OR _amount<=0 OR _amount>_remaining OR _amount<>round(_amount,2) THEN RAISE EXCEPTION 'Montant supérieur au solde disponible (%)',_remaining USING ERRCODE='QG028'; END IF;
  _source:='salary-advance:'||_advance::text;
  _variable:=public.create_payroll_run_variable(_run,_a.employee_id,_component,_amount,_source,
    COALESCE(NULLIF(btrim(_reason),''),'Récupération avance '||_a.request_number));
  INSERT INTO public.payroll_salary_advance_recoveries(tenant_id,advance_id,run_id,variable_id)
    VALUES(_tenant,_advance,_run,_variable) ON CONFLICT(tenant_id,advance_id,run_id) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM public.payroll_salary_advance_recoveries WHERE tenant_id=_tenant AND advance_id=_advance AND run_id=_run AND variable_id=_variable) THEN
    RAISE EXCEPTION 'Une retenue différente existe déjà pour cette avance et ce cycle' USING ERRCODE='QG028';
  END IF;
  RETURN _variable;
END $$;

REVOKE ALL ON FUNCTION public.set_payroll_salary_advance_component(uuid),public.get_payroll_salary_advance_settings(),
  public.payroll_salary_advance_list(),public.request_payroll_salary_advance(uuid,numeric,text),
  public.decide_payroll_salary_advance(uuid,boolean,text),public.cancel_payroll_salary_advance(uuid,text),
  public.payroll_salary_advance_pay(uuid,date,text,uuid,text),public.propose_payroll_salary_advance_recovery(uuid,uuid,numeric,text)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_payroll_salary_advance_component(uuid),public.get_payroll_salary_advance_settings(),
  public.payroll_salary_advance_list(),public.request_payroll_salary_advance(uuid,numeric,text),
  public.decide_payroll_salary_advance(uuid,boolean,text),public.cancel_payroll_salary_advance(uuid,text),
  public.payroll_salary_advance_pay(uuid,date,text,uuid,text),public.propose_payroll_salary_advance_recovery(uuid,uuid,numeric,text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.set_payroll_salary_advance_component(uuid),public.get_payroll_salary_advance_settings(),
  public.payroll_salary_advance_list(),public.request_payroll_salary_advance(uuid,numeric,text),
  public.decide_payroll_salary_advance(uuid,boolean,text),public.cancel_payroll_salary_advance(uuid,text),
  public.payroll_salary_advance_pay(uuid,date,text,uuid,text),public.propose_payroll_salary_advance_recovery(uuid,uuid,numeric,text)
  FROM service_role;

REVOKE ALL ON FUNCTION qerp_module_internal.guard_payroll_salary_advance_account_mapping(),
  qerp_module_internal.guard_payroll_salary_advance_component() FROM PUBLIC,anon,authenticated,service_role;
SELECT public.install_tenant_isolation_triggers();
