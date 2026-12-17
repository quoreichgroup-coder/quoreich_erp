-- Avances sur salaire : plafond paramétrable et contre-passation d'un paiement fait par erreur.
-- 1. Plafond par société en % du salaire de base mensuel (NULL = aucun plafond), contrôlé à la demande
--    (avances en attente, approuvées et soldes non récupérés compris) et au paiement (soldes payés seulement).
-- 2. Annulation d'une avance payée : motif obligatoire, refusée dès qu'une retenue de paie la vise,
--    contre-passation de l'écriture de paiement et mouvement de trésorerie inverse.

CREATE TABLE public.payroll_salary_advance_limits (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  max_pct_of_base numeric(5,2) CHECK (max_pct_of_base IS NULL OR (max_pct_of_base > 0 AND max_pct_of_base <= 100)),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.payroll_salary_advance_limits ENABLE ROW LEVEL SECURITY;
CREATE POLICY payroll_salary_advance_limits_read ON public.payroll_salary_advance_limits
  FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_hr_perm(auth.uid(),'view_sensitive'));
REVOKE INSERT, UPDATE, DELETE ON public.payroll_salary_advance_limits FROM PUBLIC, anon, authenticated;
CREATE POLICY company_module_read ON public.payroll_salary_advance_limits AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_insert ON public.payroll_salary_advance_limits AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_update ON public.payroll_salary_advance_limits AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('HR'))) WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_delete ON public.payroll_salary_advance_limits AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('HR')));

ALTER TABLE public.payroll_salary_advances
  ADD COLUMN reversed_at date,
  ADD COLUMN reversed_by uuid,
  ADD COLUMN reversal_reason text,
  ADD COLUMN reversal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT;
ALTER TABLE public.payroll_salary_advances DROP CONSTRAINT payroll_salary_advances_status_check;
ALTER TABLE public.payroll_salary_advances ADD CONSTRAINT payroll_salary_advances_status_check
  CHECK (status IN ('pending','approved','rejected','cancelled','paid','reversed'));
ALTER TABLE public.payroll_salary_advances DROP CONSTRAINT payroll_salary_advances_check;
ALTER TABLE public.payroll_salary_advances ADD CONSTRAINT payroll_salary_advances_check
  CHECK ((status IN ('paid','reversed'))=(journal_entry_id IS NOT NULL AND paid_at IS NOT NULL AND payment_method IS NOT NULL));
ALTER TABLE public.payroll_salary_advances ADD CONSTRAINT payroll_salary_advances_reversal_check
  CHECK ((status='reversed')=(reversed_at IS NOT NULL AND reversed_by IS NOT NULL
    AND length(btrim(COALESCE(reversal_reason,''))) BETWEEN 1 AND 500 AND reversal_entry_id IS NOT NULL));
CREATE INDEX payroll_salary_advances_reversal_entry ON public.payroll_salary_advances(reversal_entry_id);

-- Encours d'un salarié : soldes payés non récupérés par une paie comptabilisée, plus (à la demande)
-- les demandes en attente ou approuvées. Interne.
CREATE FUNCTION public.payroll_salary_advance_exposure(_tenant uuid, _employee uuid, _except uuid, _include_unpaid boolean)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT COALESCE(sum(CASE
      WHEN a.status='paid' THEN a.amount-COALESCE((SELECT sum(v.amount) FROM public.payroll_salary_advance_recoveries r
        JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id
        JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id
        WHERE r.advance_id=a.id AND r.tenant_id=_tenant AND v.status='approved' AND pr.status='posted'),0)
      WHEN _include_unpaid AND a.status IN ('pending','approved') THEN a.amount
      ELSE 0 END),0)
  FROM public.payroll_salary_advances a
  WHERE a.tenant_id=_tenant AND a.employee_id=_employee AND a.id IS DISTINCT FROM _except
$$;

-- Refuse si l'encours plus le montant dépasse le plafond. Interne.
CREATE FUNCTION public.assert_payroll_salary_advance_cap(_tenant uuid, _employee uuid, _amount numeric, _except uuid, _include_unpaid boolean)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE _pct numeric; _base numeric; _cap numeric; _used numeric;
BEGIN
  SELECT max_pct_of_base INTO _pct FROM public.payroll_salary_advance_limits WHERE tenant_id=_tenant;
  IF _pct IS NULL THEN RETURN; END IF;
  SELECT base_salary INTO _base FROM public.employees WHERE id=_employee AND tenant_id=_tenant;
  IF COALESCE(_base,0)<=0 THEN
    RAISE EXCEPTION 'Plafond des avances : salaire de base du salarié non renseigné' USING ERRCODE='QG028';
  END IF;
  _cap:=round(_base*_pct/100,2);
  _used:=public.payroll_salary_advance_exposure(_tenant,_employee,_except,_include_unpaid);
  IF _used+_amount>_cap THEN
    RAISE EXCEPTION 'Plafond des avances dépassé : % % du salaire de base = %, encours %, disponible %',
      _pct,'%',_cap,_used,GREATEST(_cap-_used,0) USING ERRCODE='QG028';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.payroll_salary_advance_exposure(uuid,uuid,uuid,boolean),
  public.assert_payroll_salary_advance_cap(uuid,uuid,numeric,uuid,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.set_payroll_salary_advance_limit(_max_pct_of_base numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'payroll_settings') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN
    RAISE EXCEPTION 'Droit de paramétrage RH sensible requis' USING ERRCODE='42501';
  END IF;
  IF _max_pct_of_base IS NOT NULL AND (_max_pct_of_base<=0 OR _max_pct_of_base>100 OR _max_pct_of_base<>round(_max_pct_of_base,2)) THEN
    RAISE EXCEPTION 'Plafond : pourcentage entre 0 et 100 (vide = aucun plafond)' USING ERRCODE='QG028';
  END IF;
  INSERT INTO public.payroll_salary_advance_limits(tenant_id,max_pct_of_base,updated_by)
    VALUES(_tenant,_max_pct_of_base,auth.uid()) ON CONFLICT(tenant_id) DO UPDATE
      SET max_pct_of_base=EXCLUDED.max_pct_of_base,updated_by=auth.uid(),updated_at=now();
  RETURN jsonb_build_object('max_pct_of_base',_max_pct_of_base);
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
  RETURN COALESCE(_result,'{}'::jsonb)||jsonb_build_object('max_pct_of_base',
    (SELECT l.max_pct_of_base FROM public.payroll_salary_advance_limits l WHERE l.tenant_id=_tenant));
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
  SELECT first_name||' '||last_name INTO _who FROM public.employees WHERE id=_employee AND tenant_id=_tenant AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Salarié actif introuvable dans la société' USING ERRCODE='QG027'; END IF;
  -- Le verrou du salarié sérialise deux demandes simultanées face au plafond.
  PERFORM public.assert_payroll_salary_advance_cap(_tenant,_employee,_amount,NULL,true);
  INSERT INTO public.ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency)
    SELECT _tenant,'payroll_salary_advance','AVP-','AVP-YYYY-####',1,'yearly'
    WHERE NOT EXISTS(SELECT 1 FROM public.ar_numbering_series WHERE tenant_id=_tenant AND doc_type='payroll_salary_advance');
  _number:=public.next_document_number(_tenant,'payroll_salary_advance',CURRENT_DATE);
  INSERT INTO public.payroll_salary_advances(id,tenant_id,request_number,employee_id,amount,purpose,requested_by)
    VALUES(_id,_tenant,_number,_employee,_amount,btrim(_purpose),auth.uid());
  RETURN _id;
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
  PERFORM 1 FROM public.employees WHERE id=_a.employee_id AND tenant_id=_tenant FOR UPDATE;
  PERFORM public.assert_payroll_salary_advance_cap(_tenant,_a.employee_id,_a.amount,_a.id,false);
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

-- Paiement fait par erreur : possible tant qu'aucune retenue de paie (proposée, approuvée ou comptabilisée,
-- hors cycle contre-passé) ne vise l'avance.
CREATE FUNCTION public.reverse_payroll_salary_advance(_advance uuid,_reason text,_date date DEFAULT CURRENT_DATE)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _a public.payroll_salary_advances%ROWTYPE; _reversal uuid;
BEGIN
  PERFORM public.require_company_module('HR');
  IF NOT public.has_hr_perm(auth.uid(),'payroll_payment_approve') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN
    RAISE EXCEPTION 'Droit d''approbation des paiements de paie requis' USING ERRCODE='42501';
  END IF;
  IF length(btrim(COALESCE(_reason,''))) NOT BETWEEN 1 AND 500 OR _date IS NULL THEN
    RAISE EXCEPTION 'Motif et date de l''annulation requis' USING ERRCODE='QG028';
  END IF;
  SELECT * INTO _a FROM public.payroll_salary_advances WHERE id=_advance AND tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND OR _a.status<>'paid' THEN RAISE EXCEPTION 'Seule une avance payée peut être annulée' USING ERRCODE='QG028'; END IF;
  IF _date<_a.paid_at THEN RAISE EXCEPTION 'L''annulation ne peut précéder le paiement (%)',_a.paid_at USING ERRCODE='QG028'; END IF;
  IF EXISTS(SELECT 1 FROM public.payroll_salary_advance_recoveries r
      JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id
      JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id
      WHERE r.tenant_id=_tenant AND r.advance_id=_advance AND v.status IN ('pending','approved') AND pr.status<>'reversed') THEN
    RAISE EXCEPTION 'Une retenue de paie vise déjà cette avance : rejetez-la avant d''annuler le paiement' USING ERRCODE='QG028';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant,_date,'TREASURY');
  _reversal:=public.reverse_journal_entry(_a.journal_entry_id,_date,'Annulation avance '||_a.request_number||' : '||btrim(_reason));
  PERFORM public.record_treasury_line(_tenant,_a.treasury_account_id,_date,_a.amount,'advance',
    'Annulation avance sur salaire '||_a.request_number,NULL,_reversal,NULL,NULL);
  UPDATE public.payroll_salary_advances SET status='reversed',reversed_at=_date,reversed_by=auth.uid(),
    reversal_reason=btrim(_reason),reversal_entry_id=_reversal WHERE id=_advance;
  RETURN _reversal;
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
      a.treasury_account_id,a.journal_entry_id,a.reversed_at,a.reversal_reason,a.reversal_entry_id,
      COALESCE((SELECT sum(v.amount) FROM public.payroll_salary_advance_recoveries r
        JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id
        JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id
        WHERE r.advance_id=a.id AND r.tenant_id=_tenant AND v.status='approved' AND pr.status='posted'),0) AS recovered_amount,
      CASE WHEN a.status='reversed' THEN 0 ELSE a.amount-COALESCE((SELECT sum(v.amount) FROM public.payroll_salary_advance_recoveries r
        JOIN public.payroll_run_variables v ON v.id=r.variable_id AND v.tenant_id=r.tenant_id
        JOIN public.payroll_runs pr ON pr.id=r.run_id AND pr.tenant_id=r.tenant_id
        WHERE r.advance_id=a.id AND r.tenant_id=_tenant AND v.status IN ('pending','approved') AND pr.status<>'reversed'),0) END AS remaining_amount
    FROM public.payroll_salary_advances a JOIN public.employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id
    WHERE a.tenant_id=_tenant
  ) x;
  RETURN _rows;
END $$;

REVOKE ALL ON FUNCTION public.set_payroll_salary_advance_limit(numeric),
  public.reverse_payroll_salary_advance(uuid,text,date) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_payroll_salary_advance_limit(numeric),
  public.reverse_payroll_salary_advance(uuid,text,date) TO authenticated;
SELECT public.install_tenant_isolation_triggers();
NOTIFY pgrst, 'reload schema';
