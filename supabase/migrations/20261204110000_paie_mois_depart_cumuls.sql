-- V182 — Mois de départ des cumuls annuels du bulletin, paramétrable par société (revue RH du 3 déc. 2026).
-- Références : Odoo Payroll « YTD Reset Date » (1er janvier par défaut), SAP HCM cumuls annuels selon l'année
-- fiscale du pays. Défaut 1 = année civile (comportement de V181, inchangé). Réglage d'affichage des cumuls : il ne
-- fait pas partie des barèmes, donc sa modification n'annule pas la confirmation des règles (guard_hr_payroll_settings
-- ne le compare pas). Écrit seulement par set_payroll_ytd_start_month (droit hr.payroll_settings).

ALTER TABLE public.hr_payroll_settings
  ADD COLUMN ytd_start_month smallint NOT NULL DEFAULT 1 CHECK (ytd_start_month BETWEEN 1 AND 12);

CREATE FUNCTION qerp_module_internal.set_payroll_ytd_start_month(_month integer)
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'hr.payroll_settings') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.payroll_settings' USING ERRCODE = '42501';
  END IF;
  IF _month IS NULL OR _month NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'Le mois de départ des cumuls doit être compris entre 1 et 12' USING ERRCODE = 'QG028';
  END IF;
  UPDATE public.hr_payroll_settings SET ytd_start_month = _month WHERE tenant_id = _tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Enregistrez d''abord les règles de paie de la société' USING ERRCODE = 'QG028';
  END IF;
  RETURN _month;
END $function$;

CREATE FUNCTION public.set_payroll_ytd_start_month(_month integer)
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN qerp_module_internal.set_payroll_ytd_start_month($1); END;$function$;

REVOKE ALL ON FUNCTION qerp_module_internal.set_payroll_ytd_start_month(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_payroll_ytd_start_month(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_payroll_ytd_start_month(integer) TO authenticated;

-- Cumuls : de la dernière occurrence du mois de départ (au plus tard la période du bulletin) jusqu'à cette période.
CREATE OR REPLACE FUNCTION qerp_module_internal.payroll_employee_year_to_date(_run_id uuid, _employee_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.payroll_runs%ROWTYPE;
  _start_month integer;
  _year integer;
  _month integer;
  _from text;
  _result jsonb;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _run FROM public.payroll_runs WHERE id = _run_id AND tenant_id = _tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cycle de paie introuvable dans la société' USING ERRCODE = 'QG028';
  END IF;
  IF _run.period !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période du cycle illisible : %', _run.period USING ERRCODE = 'QG028';
  END IF;
  SELECT COALESCE((SELECT s.ytd_start_month FROM public.hr_payroll_settings s WHERE s.tenant_id = _tenant), 1) INTO _start_month;
  _year := left(_run.period, 4)::integer;
  _month := substr(_run.period, 6, 2)::integer;
  IF _month < _start_month THEN _year := _year - 1; END IF;
  _from := lpad(_year::text, 4, '0') || '-' || lpad(_start_month::text, 2, '0');
  SELECT jsonb_build_object(
           'year', lpad(_year::text, 4, '0'),
           'start_month', _start_month,
           'from_period', _from,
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
     AND r.period ~ '^\d{4}-(0[1-9]|1[0-2])$'
     AND r.period >= _from
     AND r.period <= _run.period
     AND (r.id = _run.id OR r.status IN ('approved', 'posted'));
  RETURN _result;
END $function$;
