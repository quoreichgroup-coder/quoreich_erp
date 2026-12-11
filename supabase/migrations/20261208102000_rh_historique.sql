-- V212 / MVP-05/06. Server numbering has a finite capacity; printed identity belongs
-- to the calculation. Reference/adaptation: Sage personnel records, payroll preparation
-- and archives, https://www.sage.com/fr-fr/produits/sage-100-paie-rh/ (checked 2026-12-08).
-- QERP reuses V95 numbering, V150/V151 calculation snapshots and the shared HR resolver.
-- No employer/employee identity is guessed for an already calculated legacy bulletin.
CREATE OR REPLACE FUNCTION public.next_hr_employee_number(_tenant uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _settings public.hr_employee_number_settings%ROWTYPE; _prefix text; _capacity bigint; _number bigint;
BEGIN
  INSERT INTO public.hr_employee_number_settings(tenant_id) VALUES (_tenant) ON CONFLICT(tenant_id) DO NOTHING;
  SELECT s.* INTO _settings FROM public.hr_employee_number_settings s WHERE s.tenant_id = _tenant FOR UPDATE;
  _capacity := (power(10::numeric, _settings.number_width) - 1)::bigint;
  _prefix := _settings.prefix
    || CASE WHEN _settings.include_year THEN _settings.separator || to_char(CURRENT_DATE, 'YYYY') ELSE '' END
    || _settings.separator;
  IF _settings.next_number <= _capacity THEN
    -- Existing manual numbers may occupy the next candidate. Search their gaps, not an
    -- unbounded series, and never pass an over-width value to lpad (which truncates).
    WITH suffixes AS MATERIALIZED (
      SELECT substr(e.matricule, length(_prefix) + 1) suffix FROM public.employees e
       WHERE e.tenant_id = _tenant AND left(e.matricule, length(_prefix)) = _prefix
         AND length(e.matricule) = length(_prefix) + _settings.number_width
    ), occupied AS MATERIALIZED (
      SELECT CASE WHEN s.suffix ~ '^[0-9]+$' THEN s.suffix::bigint END n FROM suffixes s
    ), candidates AS (
      SELECT _settings.next_number n UNION SELECT o.n + 1 FROM occupied o
       WHERE o.n >= _settings.next_number AND o.n < _capacity
    )
    SELECT min(c.n) INTO _number FROM candidates c
     WHERE c.n BETWEEN _settings.next_number AND _capacity AND NOT EXISTS (SELECT 1 FROM occupied o WHERE o.n = c.n);
  END IF;
  IF _number IS NULL THEN
    RAISE EXCEPTION 'La capacité de numérotation des matricules est atteinte (largeur %, maximum %). Augmentez la largeur ou changez le préfixe.',
      _settings.number_width, _capacity USING ERRCODE = 'QG028';
  END IF;
  UPDATE public.hr_employee_number_settings SET next_number = _number + 1, updated_at = now() WHERE tenant_id = _tenant;
  RETURN _prefix || lpad(_number::text, _settings.number_width, '0');
END $function$;
REVOKE ALL ON FUNCTION public.next_hr_employee_number(uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.payroll_runs ADD COLUMN employer_snapshot jsonb, ADD COLUMN identity_captured_at timestamptz;
ALTER TABLE public.payroll_lines ADD COLUMN employee_snapshot jsonb, ADD COLUMN employment_snapshot jsonb;
COMMENT ON COLUMN public.payroll_runs.employer_snapshot IS 'Employer identity captured at calculation; NULL for legacy data without reliable historical identity.';
COMMENT ON COLUMN public.payroll_lines.employee_snapshot IS 'id, matricule, first_name, last_name, email, phone captured at calculation; never a live employee join.';
COMMENT ON COLUMN public.payroll_lines.employment_snapshot IS 'Shared historical HR state at period end plus frozen job_title_label, department_label, contract_type_label, payroll_category_label.';

ALTER FUNCTION qerp_module_internal.generate_payroll_lines(uuid) RENAME TO generate_payroll_lines_before_v212;
CREATE FUNCTION qerp_module_internal.generate_payroll_lines(_run_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _run public.payroll_runs%ROWTYPE; _end date; _count integer; _captured timestamptz; _employer jsonb;
BEGIN
  -- V81: a clerk may calculate (counter only), while snapshot reads require view_sensitive.
  _count := qerp_module_internal.generate_payroll_lines_before_v212(_run_id);
  SELECT r.* INTO _run FROM public.payroll_runs r WHERE r.id = _run_id;
  _end := (to_date(_run.period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  _captured := clock_timestamp();
  SELECT jsonb_build_object('id', t.id, 'name', t.name, 'legal_name', to_jsonb(t)->'legal_name',
    'address', to_jsonb(t)->'address', 'phone', to_jsonb(t)->'phone', 'email', to_jsonb(t)->'email',
    'rccm', to_jsonb(t)->'rccm', 'tax_id', to_jsonb(t)->'tax_id', 'currency', t.currency,
    'fiscal_year_start', t.fiscal_year_start) INTO _employer FROM public.tenants t WHERE t.id = _run.tenant_id;
  WITH identity AS MATERIALIZED (
    SELECT e.id, jsonb_build_object('id', e.id, 'matricule', e.matricule, 'first_name', e.first_name,
      'last_name', e.last_name, 'email', e.email, 'phone', e.phone) employee,
      public.hr_employee_state_internal(e.id, _end) employment
    FROM public.employees e WHERE e.tenant_id = _run.tenant_id
      AND EXISTS (SELECT 1 FROM public.payroll_lines l WHERE l.run_id = _run.id AND l.tenant_id = _run.tenant_id AND l.employee_id = e.id)
  )
  UPDATE public.payroll_lines l SET employee_snapshot = i.employee,
    employment_snapshot = i.employment || jsonb_build_object(
      'job_title_label', COALESCE((SELECT r.label FROM public.hr_movement_references r WHERE r.tenant_id = _run.tenant_id
        AND r.kind = 'job_title' AND r.code = lower(btrim(i.employment->>'job_title'))), i.employment->>'job_title'),
      'department_label', COALESCE(NULLIF(l.department_snapshot, ''),
        (SELECT r.label FROM public.hr_movement_references r WHERE r.tenant_id = _run.tenant_id
          AND r.kind = 'department' AND r.code = lower(btrim(i.employment->>'department'))), i.employment->>'department'),
      'contract_type_label', COALESCE((SELECT r.label FROM public.hr_movement_references r WHERE r.tenant_id = _run.tenant_id
        AND r.kind = 'contract_type' AND r.code = lower(btrim(i.employment->>'contract_type'))), i.employment->>'contract_type'),
      'payroll_category_label', COALESCE((SELECT r.label FROM public.hr_movement_references r WHERE r.tenant_id = _run.tenant_id
        AND r.kind = 'payroll_category' AND r.code = lower(btrim(i.employment->>'payroll_category'))), i.employment->>'payroll_category'))
    FROM identity i WHERE l.run_id = _run.id AND l.tenant_id = _run.tenant_id AND l.employee_id = i.id;
  UPDATE public.payroll_runs SET employer_snapshot = _employer, identity_captured_at = _captured WHERE id = _run.id;
  RETURN _count;
END $function$;

CREATE FUNCTION qerp_module_internal.guard_payroll_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
DECLARE _status text;
BEGIN
  IF TG_TABLE_NAME = 'payroll_runs' THEN
    IF TG_OP = 'INSERT' THEN
      IF current_user IN ('authenticated','anon','qerp_api') THEN
        NEW.employer_snapshot := NULL; NEW.identity_captured_at := NULL;
      END IF;
      RETURN NEW;
    END IF;
    -- V151 already narrowly guards posted -> reversed. Close its posted -> posted gap.
    IF OLD.status IN ('posted','reversed') AND NEW.status = OLD.status
       AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
      RAISE EXCEPTION 'Un cycle de paie figé conserve ses valeurs et son identité historique' USING ERRCODE = 'QG028'; END IF;
    RETURN NEW;
  END IF;
  -- A line cannot be moved away from a frozen run or inserted into it, even by a definer.
  IF TG_OP IN ('UPDATE','DELETE') THEN
    SELECT r.status INTO _status FROM public.payroll_runs r WHERE r.id = OLD.run_id FOR UPDATE;
    IF _status IN ('posted','reversed') THEN
      RAISE EXCEPTION 'Les lignes et photographies d''une paie figée sont immuables' USING ERRCODE = 'QG028'; END IF;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN
    SELECT r.status INTO _status FROM public.payroll_runs r WHERE r.id = NEW.run_id FOR UPDATE;
    IF _status IN ('posted','reversed') THEN
      RAISE EXCEPTION 'Les lignes et photographies d''une paie figée sont immuables' USING ERRCODE = 'QG028'; END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;
CREATE TRIGGER aa_payroll_history BEFORE INSERT OR UPDATE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_payroll_history();
CREATE TRIGGER aa_payroll_history BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_lines
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_payroll_history();
CREATE TRIGGER aa_payroll_history BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_component_lines
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_payroll_history();

-- Stable integration contract for HrQuery, Supabase and exports. NULL explicitly means
-- historical identity unavailable; never silently substitute today's employee or employer.
CREATE FUNCTION qerp_module_internal.payroll_run_identity_snapshots(_run_id uuid)
RETURNS TABLE(employee_id uuid, employer_snapshot jsonb, employee_snapshot jsonb, employment_snapshot jsonb, captured_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droits insuffisants : hr.view_payroll et hr.view_sensitive requis' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.id = _run_id AND r.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Cycle de paie introuvable' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT l.employee_id, r.employer_snapshot, l.employee_snapshot, l.employment_snapshot, r.identity_captured_at
    FROM public.payroll_lines l JOIN public.payroll_runs r ON r.id = l.run_id AND r.tenant_id = l.tenant_id
    WHERE r.id = _run_id AND r.tenant_id = _tenant ORDER BY l.employee_id;
END $function$;
CREATE FUNCTION public.payroll_run_identity_snapshots(_run_id uuid)
RETURNS TABLE(employee_id uuid, employer_snapshot jsonb, employee_snapshot jsonb, employment_snapshot jsonb, captured_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR');
  RETURN QUERY SELECT * FROM qerp_module_internal.payroll_run_identity_snapshots($1); END $function$;
REVOKE ALL ON FUNCTION public.payroll_run_identity_snapshots(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_run_identity_snapshots(uuid) TO authenticated;

-- Job labels alone remain workflow metadata under the V185 view_payroll permission.
-- Never return the salary-bearing employment JSON through this narrower reader.
CREATE OR REPLACE FUNCTION qerp_module_internal.payroll_run_job_titles(_run_id uuid)
RETURNS TABLE(employee_id uuid, job_title text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.id = _run_id AND r.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Cycle de paie introuvable' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT l.employee_id, COALESCE(l.employment_snapshot->>'job_title_label', l.employment_snapshot->>'job_title')
    FROM public.payroll_lines l WHERE l.run_id = _run_id AND l.tenant_id = _tenant;
END $function$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC, anon, authenticated, service_role;
