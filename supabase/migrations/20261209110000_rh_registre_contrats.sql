-- MVP-14 documentary contracts: no mutation of employment or payroll.
CREATE TABLE public.hr_contract_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  reminder_days integer CHECK (reminder_days IS NULL OR reminder_days BETWEEN 0 AND 3660)
);
CREATE TABLE public.hr_employee_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  employee_id uuid NOT NULL,
  contract_number text NOT NULL,
  contract_type text NOT NULL,
  starts_on date NOT NULL,
  ends_on date,
  revises_id uuid,
  attachment_id uuid REFERENCES public.document_attachments(id) ON DELETE RESTRICT,
  reason text NOT NULL DEFAULT '',
  recorded_by uuid NOT NULL REFERENCES auth.users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id,tenant_id),
  UNIQUE (tenant_id,contract_number),
  UNIQUE (revises_id),
  FOREIGN KEY (employee_id,tenant_id) REFERENCES public.employees(id,tenant_id),
  FOREIGN KEY (revises_id,tenant_id) REFERENCES public.hr_employee_contracts(id,tenant_id),
  CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CHECK (revises_id IS NULL OR length(btrim(reason)) >= 3)
);
CREATE INDEX hr_contract_employee_dates ON public.hr_employee_contracts(tenant_id,employee_id,starts_on);
ALTER TABLE public.hr_employee_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_contract_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_employee_contracts,public.hr_contract_settings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.hr_employee_contracts,public.hr_contract_settings TO authenticated;
CREATE POLICY hr_contracts_read ON public.hr_employee_contracts FOR SELECT TO authenticated
 USING(tenant_id=public.get_user_tenant_id(auth.uid()) AND public.has_hr_perm(auth.uid(),'view_sensitive') AND public.has_hr_perm(auth.uid(),'view_employees'));
CREATE POLICY hr_contract_settings_read ON public.hr_contract_settings FOR SELECT TO authenticated
 USING(tenant_id=public.get_user_tenant_id(auth.uid()) AND public.has_hr_perm(auth.uid(),'view_employees'));
DO $company_module_policies$
DECLARE _table text;
BEGIN
 FOREACH _table IN ARRAY ARRAY['hr_contract_settings','hr_employee_contracts'] LOOP
  EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''HR'')))',_table);
  EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''HR'')))',_table);
  EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''HR''))) WITH CHECK ((SELECT public.company_module_active(''HR'')))',_table);
  EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''HR'')))',_table);
 END LOOP;
END $company_module_policies$;
CREATE FUNCTION qerp_module_internal.guard_hr_contract_history()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN RAISE EXCEPTION 'Historique contractuel immuable : enregistrer une revision' USING ERRCODE='QG028'; END $$;
CREATE TRIGGER hr_contract_history_guard BEFORE UPDATE OR DELETE ON public.hr_employee_contracts
 FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_hr_contract_history();
REVOKE ALL ON FUNCTION qerp_module_internal.guard_hr_contract_history() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.get_hr_contract_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM public.require_company_module('HR');
 IF NOT public.has_hr_perm(auth.uid(),'view_employees') THEN RAISE EXCEPTION 'Droit RH requis' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('reminder_days',(SELECT s.reminder_days FROM public.hr_contract_settings s WHERE s.tenant_id=public.get_user_tenant_id(auth.uid())));
END $$;
CREATE FUNCTION public.set_hr_contract_reminder_days(_days integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid());
BEGIN
 PERFORM public.require_company_module('HR');
 IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(),'payroll_settings') THEN RAISE EXCEPTION 'Droit de parametrage RH requis' USING ERRCODE='42501'; END IF;
 IF _days IS NOT NULL AND (_days<0 OR _days>3660) THEN RAISE EXCEPTION 'Delai de rappel invalide' USING ERRCODE='QG028'; END IF;
 INSERT INTO public.hr_contract_settings(tenant_id,reminder_days) VALUES(_tenant,_days)
 ON CONFLICT(tenant_id) DO UPDATE SET reminder_days=EXCLUDED.reminder_days;
 RETURN public.get_hr_contract_settings();
END $$;

CREATE FUNCTION public.record_hr_employee_contract(_input jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _employee uuid:=(_input->>'employee_id')::uuid;
 _start date:=NULLIF(_input->>'starts_on','')::date; _end date:=NULLIF(_input->>'ends_on','')::date;
 _parent uuid:=NULLIF(_input->>'revises_id','')::uuid; _attachment uuid:=NULLIF(_input->>'attachment_id','')::uuid;
 _id uuid:=gen_random_uuid(); _number text; _state jsonb; _previous public.hr_employee_contracts%ROWTYPE;
BEGIN
 PERFORM public.require_company_module('HR');
 IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(),'manage_employees') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive')
 THEN RAISE EXCEPTION 'Droits de gestion RH sensible requis' USING ERRCODE='42501'; END IF;
 IF _start IS NULL OR (_end IS NOT NULL AND _end<_start) THEN RAISE EXCEPTION 'Dates contractuelles invalides' USING ERRCODE='QG028'; END IF;
 PERFORM 1 FROM public.employees e WHERE e.id=_employee AND e.tenant_id=_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Salarie introuvable dans la societe' USING ERRCODE='42501'; END IF;
 IF _parent IS NOT NULL THEN
  SELECT * INTO _previous FROM public.hr_employee_contracts c WHERE c.id=_parent AND c.tenant_id=_tenant AND c.employee_id=_employee FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.hr_employee_contracts c WHERE c.revises_id=_parent)
  THEN RAISE EXCEPTION 'Source de revision indisponible' USING ERRCODE='QG028'; END IF;
  IF length(btrim(COALESCE(_input->>'reason','')))<3 THEN RAISE EXCEPTION 'Motif de revision requis' USING ERRCODE='QG028'; END IF;
 END IF;
 IF _attachment IS NOT NULL THEN
  PERFORM 1 FROM public.document_attachments a WHERE a.id=_attachment AND a.tenant_id=_tenant AND a.doc_type='employee' AND a.doc_id=_employee AND a.deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Justificatif du salarie introuvable' USING ERRCODE='42501'; END IF;
 END IF;
 _state:=public.hr_employee_state_internal(_employee,_start);
 IF NULLIF(_state->>'contract_type','') IS NULL THEN RAISE EXCEPTION 'Contrat RH approuve manquant' USING ERRCODE='QG028'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr-contract-number:'||_tenant::text,0));
 INSERT INTO public.ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency)
 SELECT _tenant,'hr_employee_contract','CTR-','CTR-YYYY-####',1,'yearly'
 WHERE NOT EXISTS(SELECT 1 FROM public.ar_numbering_series s WHERE s.tenant_id=_tenant AND s.doc_type='hr_employee_contract');
 _number:=public.next_document_number(_tenant,'hr_employee_contract',CURRENT_DATE);
 INSERT INTO public.hr_employee_contracts(id,tenant_id,employee_id,contract_number,contract_type,starts_on,ends_on,revises_id,attachment_id,reason,recorded_by)
 VALUES(_id,_tenant,_employee,_number,_state->>'contract_type',_start,_end,_parent,_attachment,COALESCE(_input->>'reason',''),auth.uid());
 RETURN _id;
END $$;

CREATE FUNCTION public.list_hr_employee_contracts(_employee uuid DEFAULT NULL,_as_of date DEFAULT CURRENT_DATE)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _result jsonb; _days integer;
BEGIN
 PERFORM public.require_company_module('HR');
 IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(),'view_employees') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive')
 THEN RAISE EXCEPTION 'Droit RH sensible requis' USING ERRCODE='42501'; END IF;
 IF _as_of IS NULL THEN RAISE EXCEPTION 'Date de consultation requise' USING ERRCODE='QG028'; END IF;
 SELECT s.reminder_days INTO _days FROM public.hr_contract_settings s WHERE s.tenant_id=_tenant;
 SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.is_current DESC,x.starts_on DESC,x.recorded_at DESC,x.id),'[]'::jsonb) INTO _result FROM (
 SELECT c.*,e.matricule,e.first_name,e.last_name,
  NOT EXISTS(SELECT 1 FROM public.hr_employee_contracts n WHERE n.revises_id=c.id) AS is_current,
  CASE WHEN EXISTS(SELECT 1 FROM public.hr_employee_contracts n WHERE n.revises_id=c.id) THEN 'superseded'
       WHEN c.ends_on IS NULL THEN 'open'
       WHEN c.ends_on<_as_of THEN 'expired'
       WHEN _days IS NOT NULL AND c.ends_on<=_as_of+_days THEN 'due' ELSE 'future' END AS deadline_status,
  CASE WHEN c.ends_on IS NOT NULL AND _days IS NOT NULL THEN c.ends_on-_days END AS reminder_on
 FROM public.hr_employee_contracts c JOIN public.employees e ON e.id=c.employee_id AND e.tenant_id=c.tenant_id
 WHERE c.tenant_id=_tenant AND (_employee IS NULL OR c.employee_id=_employee)
 ) x;
 RETURN _result;
END $$;
REVOKE ALL ON FUNCTION public.get_hr_contract_settings(),public.set_hr_contract_reminder_days(integer),
 public.record_hr_employee_contract(jsonb),public.list_hr_employee_contracts(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_hr_contract_settings(),public.set_hr_contract_reminder_days(integer),
 public.record_hr_employee_contract(jsonb),public.list_hr_employee_contracts(uuid,date) TO authenticated;
COMMENT ON FUNCTION public.get_hr_contract_settings() IS 'company_module_guard';
COMMENT ON FUNCTION public.set_hr_contract_reminder_days(integer) IS 'company_module_guard';
COMMENT ON FUNCTION public.record_hr_employee_contract(jsonb) IS 'company_module_guard';
COMMENT ON FUNCTION public.list_hr_employee_contracts(uuid,date) IS 'company_module_guard';

CREATE FUNCTION qerp_module_internal.guard_hr_contract_attachment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.hr_employee_contracts c WHERE c.attachment_id=OLD.id)
 AND (TG_OP='DELETE' OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.storage_path IS DISTINCT FROM OLD.storage_path OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.doc_id IS DISTINCT FROM OLD.doc_id OR NEW.doc_type IS DISTINCT FROM OLD.doc_type)
 THEN RAISE EXCEPTION 'Justificatif utilise dans un historique contractuel' USING ERRCODE='QG028'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hr_contract_attachment_guard BEFORE UPDATE OR DELETE ON public.document_attachments
 FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_hr_contract_attachment();
REVOKE ALL ON FUNCTION qerp_module_internal.guard_hr_contract_attachment() FROM PUBLIC,anon,authenticated,service_role;
SELECT public.install_tenant_isolation_triggers();
