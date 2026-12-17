-- V211 / MVP-02: a calculation belongs to its applicable sources, not just its totals.
-- Reference checked 2026-12-08: https://www.sage.com/fr-fr/produits/sage-100-paie-rh/
-- Sage preparation reuses personnel/time data and preserves payroll records. QERP keeps its
-- V150/V151 engine and V161 module wrappers; only open calculations are invalidated.
-- No French statutory rules are imported. Posted/reversed rows are never backfilled.
ALTER TABLE public.payroll_runs
  ADD COLUMN calculation_stale boolean NOT NULL DEFAULT false,
  ADD COLUMN calculation_signature text,
  ADD COLUMN calculation_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.payroll_runs ALTER COLUMN calculation_stale SET DEFAULT true;
ALTER TABLE public.payroll_run_prechecks ADD COLUMN calculation_revision bigint;
-- Existing open calculations have no proof of their source revision: recalculate explicitly.
UPDATE public.payroll_runs SET calculation_stale = true, status = 'draft', approved_by = NULL, approved_at = NULL
 WHERE status IN ('draft', 'approved');

-- Owner-only: deliberately usable from triggers without auth.uid(). The historical resolver is
-- shared with HR (V153, corrected by V213); it is not reimplemented here.
CREATE FUNCTION qerp_module_internal.payroll_source_signature(_run_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _run public.payroll_runs%ROWTYPE; _start date; _end date; _rules jsonb; _sources jsonb;
BEGIN
  SELECT r.* INTO _run FROM public.payroll_runs r WHERE r.id = _run_id;
  IF _run.id IS NULL OR _run.period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(_run.period, 4) = '0000' THEN RETURN NULL; END IF;
  _start := to_date(_run.period || '-01', 'YYYY-MM-DD');
  _end := (_start + interval '1 month - 1 day')::date;
  BEGIN
    _rules := public.payroll_effective_rules(_run.tenant_id, _start);
  EXCEPTION WHEN SQLSTATE 'QG028' THEN
    -- Editing legacy settings legitimately removes their confirmation. Keep the edit and
    -- invalidate its calculation; the existing calculation function still explains recovery.
    _rules := jsonb_build_object('rules_error', SQLERRM);
  END;
  WITH bounds AS MATERIALIZED (
    SELECT e.id employee_id, b.d
      FROM public.employees e CROSS JOIN LATERAL (
        SELECT _start d UNION SELECT e.hire_date UNION SELECT e.end_date + 1
        UNION SELECT m.effective_date FROM public.employee_movements m
          WHERE m.employee_id = e.id AND m.tenant_id = e.tenant_id AND m.status = 'approved'
        UNION SELECT NULLIF(m.after_values->>'end_date', '')::date + 1 FROM public.employee_movements m
          WHERE m.employee_id = e.id AND m.tenant_id = e.tenant_id AND m.status = 'approved'
      ) b WHERE e.tenant_id = _run.tenant_id AND b.d BETWEEN _start AND _end
  ), segments AS (
    SELECT b.employee_id, b.d segment_start,
      lead(b.d, 1, _end + 1) OVER (PARTITION BY b.employee_id ORDER BY b.d) - 1 segment_end,
      public.hr_employee_state_internal(b.employee_id, b.d) state FROM bounds b
  ), eligible AS MATERIALIZED (
    SELECT s.employee_id, jsonb_agg(jsonb_build_object('from', s.segment_start, 'to', s.segment_end,
      'state', s.state) ORDER BY s.segment_start) segments
      FROM segments s WHERE s.state->>'status' = 'active'
        AND (NULLIF(s.state->>'hire_date', '')::date IS NULL OR (s.state->>'hire_date')::date <= s.segment_start)
        AND (NULLIF(s.state->>'end_date', '')::date IS NULL OR (s.state->>'end_date')::date >= s.segment_start)
      GROUP BY s.employee_id
  ), assignments AS MATERIALIZED (
    SELECT a.* FROM public.hr_employee_payroll_components a
      JOIN eligible e ON e.employee_id = a.employee_id
      JOIN public.hr_payroll_components c ON c.id = a.component_id AND c.tenant_id = a.tenant_id
     WHERE a.tenant_id = _run.tenant_id AND a.active AND c.active
       AND a.effective_from <= _end AND (a.effective_to IS NULL OR a.effective_to >= _start)
       AND c.effective_from <= _end AND (c.effective_to IS NULL OR c.effective_to >= _start)
  ), variables AS MATERIALIZED (
    SELECT v.* FROM public.payroll_run_variables v
      JOIN eligible e ON e.employee_id = v.employee_id
      JOIN public.hr_payroll_components c ON c.id = v.component_id AND c.tenant_id = v.tenant_id
     WHERE v.tenant_id = _run.tenant_id AND v.run_id = _run.id AND v.status = 'approved' AND c.active
  ), components AS MATERIALIZED (
    SELECT c.* FROM public.hr_payroll_components c WHERE c.tenant_id = _run.tenant_id
      AND (c.id IN (SELECT a.component_id FROM assignments a) OR c.id IN (SELECT v.component_id FROM variables v))
  )
  SELECT jsonb_build_object('rules', _rules,
    'employees', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'matricule', e.matricule,
      'first_name', e.first_name, 'last_name', e.last_name, 'email', e.email, 'phone', e.phone,
      'segments', x.segments) ORDER BY e.id) FROM eligible x JOIN public.employees e ON e.id = x.employee_id), '[]'::jsonb),
    'assignments', COALESCE((SELECT jsonb_agg(to_jsonb(a) - ARRAY['created_at','updated_at'] ORDER BY a.id)
      FROM assignments a), '[]'::jsonb),
    'variables', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'employee_id', v.employee_id,
      'component_id', v.component_id, 'amount', v.amount) ORDER BY v.id) FROM variables v), '[]'::jsonb),
    -- Pending variables are calculation blockers in V150, even after a prior passed precheck.
    'pending_variables', COALESCE((SELECT jsonb_agg(v.id ORDER BY v.id) FROM public.payroll_run_variables v
      WHERE v.tenant_id = _run.tenant_id AND v.run_id = _run.id AND v.status = 'pending'), '[]'::jsonb),
    'components', COALESCE((SELECT jsonb_agg(to_jsonb(c) - ARRAY['created_at','updated_at'] ORDER BY c.id)
      FROM components c), '[]'::jsonb),
    'bases', COALESCE((SELECT jsonb_agg(to_jsonb(b) - ARRAY['created_at','updated_at'] ORDER BY b.id)
      FROM public.payroll_bases b WHERE b.tenant_id = _run.tenant_id AND b.active AND EXISTS (
        SELECT 1 FROM components c WHERE c.base_code = b.code
          OR (c.formula IS NOT NULL AND b.code = ANY(public.payroll_formula_refs(c.formula))))), '[]'::jsonb),
    'time', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'employee_id', q.employee_id,
      'component_id', t.component_id, 'start_date', q.start_date, 'end_date', q.end_date,
      'quantity', q.quantity, 'payroll_run_id', q.payroll_run_id, 'variable_id', q.variable_id) ORDER BY q.id)
      FROM public.hr_time_requests q JOIN public.hr_time_types t ON t.id = q.type_id AND t.tenant_id = q.tenant_id
      JOIN public.hr_payroll_components c ON c.id = t.component_id AND c.tenant_id = t.tenant_id
      JOIN eligible e ON e.employee_id = q.employee_id
      WHERE q.tenant_id = _run.tenant_id AND q.status = 'approved' AND c.active
        AND q.start_date BETWEEN _start AND _end AND (q.payroll_run_id IS NULL OR q.payroll_run_id = _run.id)), '[]'::jsonb))
    INTO _sources;
  RETURN encode(sha256(convert_to(_sources::text, 'UTF8')), 'hex');
END $function$;

CREATE FUNCTION qerp_module_internal.payroll_source_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid; _run record;
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN RETURN NEW; END IF;
  FOR _tenant IN SELECT DISTINCT x.t FROM unnest(ARRAY[
    (to_jsonb(NEW)->>'tenant_id')::uuid, (to_jsonb(OLD)->>'tenant_id')::uuid]) x(t) WHERE x.t IS NOT NULL ORDER BY x.t
  LOOP
    IF TG_WHEN = 'BEFORE' THEN
      -- Same row locks as generation/precheck/approval/posting, retained until COMMIT.
      PERFORM r.id FROM public.payroll_runs r WHERE r.tenant_id = _tenant AND r.status IN ('draft','approved')
        ORDER BY r.id FOR UPDATE;
    ELSE
      FOR _run IN SELECT r.id, r.calculation_signature FROM public.payroll_runs r
        WHERE r.tenant_id = _tenant AND r.status IN ('draft','approved')
          AND NOT r.calculation_stale AND r.calculation_signature IS NOT NULL ORDER BY r.id FOR UPDATE
      LOOP
        IF _run.calculation_signature IS DISTINCT FROM qerp_module_internal.payroll_source_signature(_run.id) THEN
          UPDATE public.payroll_runs SET calculation_stale = true, status = 'draft', approved_by = NULL, approved_at = NULL
            WHERE id = _run.id;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END $function$;
DO $migration$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['employees','employee_movements','hr_employee_payroll_components',
    'hr_payroll_components','payroll_run_variables','hr_time_requests','hr_time_types',
    'hr_payroll_settings','payroll_rule_versions','payroll_contributions','payroll_bases']
  LOOP
    EXECUTE format('CREATE TRIGGER aa_payroll_source_lock BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.payroll_source_changed()', _table);
    EXECUTE format('CREATE TRIGGER zz_payroll_source_changed AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.payroll_source_changed()', _table);
  END LOOP;
END $migration$;

CREATE FUNCTION qerp_module_internal.payroll_calculation_is_stale(_run_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _run public.payroll_runs%ROWTYPE; _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') THEN
    RAISE EXCEPTION 'Droit insuffisant : hr.view_payroll' USING ERRCODE = '42501'; END IF;
  SELECT r.* INTO _run FROM public.payroll_runs r WHERE r.id = _run_id AND r.tenant_id = _tenant;
  IF _run.id IS NULL THEN RAISE EXCEPTION 'Cycle de paie introuvable' USING ERRCODE = '42501'; END IF;
  IF _run.status IN ('posted','reversed') THEN RETURN _run.calculation_stale; END IF;
  RETURN _run.calculation_stale OR _run.calculation_signature IS NULL
    OR _run.calculation_signature IS DISTINCT FROM qerp_module_internal.payroll_source_signature(_run.id);
END $function$;
CREATE FUNCTION public.payroll_calculation_is_stale(_run_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR');
  RETURN qerp_module_internal.payroll_calculation_is_stale($1); END $function$;
REVOKE ALL ON FUNCTION public.payroll_calculation_is_stale(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_calculation_is_stale(uuid) TO authenticated;

-- Preserve the latest V151 regularisation pipeline and V161 public wrapper.
ALTER FUNCTION qerp_module_internal.generate_payroll_lines(uuid) RENAME TO generate_payroll_lines_before_v211;
CREATE FUNCTION qerp_module_internal.generate_payroll_lines(_run_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _count integer;
BEGIN
  _count := qerp_module_internal.generate_payroll_lines_before_v211(_run_id);
  UPDATE public.payroll_runs r SET calculation_stale = false,
    calculation_signature = qerp_module_internal.payroll_source_signature(r.id), calculation_revision = r.calculation_revision + 1
    WHERE r.id = _run_id;
  RETURN _count;
END $function$;

CREATE FUNCTION qerp_module_internal.stamp_payroll_precheck_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  SELECT r.calculation_revision INTO NEW.calculation_revision FROM public.payroll_runs r
    WHERE r.id = NEW.run_id AND r.tenant_id = NEW.tenant_id FOR UPDATE;
  RETURN NEW;
END $function$;
CREATE TRIGGER aa_payroll_precheck_revision BEFORE INSERT ON public.payroll_run_prechecks
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.stamp_payroll_precheck_revision();

-- Insert findings into the existing precheck BEFORE it persists/audits its result. Do not
-- replace its checks or alter immutable prechecks afterwards; its returned and saved result agree.
DO $migration$
DECLARE _definition text; _marker text := '  IF _count = 0 THEN'; _extra text;
BEGIN
  SELECT pg_get_functiondef('qerp_module_internal.precheck_payroll_run(uuid)'::regprocedure) INTO _definition;
  IF strpos(_definition, _marker) = 0 THEN RAISE EXCEPTION 'Précontrôle V151 introuvable : adaptation V211 à vérifier'; END IF;
  _extra := $body$
  IF _run.calculation_stale OR _run.calculation_signature IS NULL
     OR _run.calculation_signature IS DISTINCT FROM qerp_module_internal.payroll_source_signature(_run.id) THEN
    _findings := _findings || jsonb_build_array('Calcul obsolète : des sources applicables ont changé, un recalcul est obligatoire.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.hr_time_requests q
      JOIN public.hr_time_types t ON t.id = q.type_id AND t.tenant_id = q.tenant_id
      JOIN public.hr_payroll_components c ON c.id = t.component_id AND c.tenant_id = t.tenant_id
     WHERE q.tenant_id = _tenant AND q.status = 'approved' AND c.active
       AND q.start_date BETWEEN to_date(_run.period || '-01', 'YYYY-MM-DD')
         AND (to_date(_run.period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date
       AND (q.payroll_run_id IS NULL OR q.payroll_run_id = _run.id)
       AND EXISTS (SELECT 1 FROM public.payroll_lines l WHERE l.run_id = _run.id AND l.employee_id = q.employee_id AND l.tenant_id = _tenant)
       AND (q.payroll_run_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.payroll_run_variables v
         WHERE v.id = q.variable_id AND v.run_id = _run.id AND v.tenant_id = _tenant AND v.status = 'approved'
           AND v.employee_id = q.employee_id AND v.component_id = t.component_id AND v.amount = q.quantity))) THEN
    _findings := _findings || jsonb_build_array('Des temps approuvés applicables restent à transmettre ou ne correspondent plus aux variables : reprendre les temps et recalculer.');
  END IF;
$body$;
  EXECUTE replace(_definition, _marker, _extra || _marker);
END $migration$;

-- V103 also selects its precheck by transaction timestamp. Filter that original selection
-- by revision, so an old failed check cannot shadow a new passed check at the same now().
DO $migration$
DECLARE _definition text; _marker text := 'FROM public.payroll_run_prechecks';
BEGIN
  SELECT pg_get_functiondef('qerp_module_internal.approve_payroll_run(uuid)'::regprocedure) INTO _definition;
  IF strpos(_definition, _marker) = 0 THEN RAISE EXCEPTION 'V103 approval precheck query missing: review V211 adaptation'; END IF;
  EXECUTE replace(_definition, _marker,
    'FROM (SELECT p.* FROM public.payroll_run_prechecks p WHERE p.calculation_revision = _run.calculation_revision) AS current_revision');
END $migration$;

ALTER FUNCTION qerp_module_internal.approve_payroll_run(uuid) RENAME TO approve_payroll_run_before_v211;
CREATE FUNCTION qerp_module_internal.approve_payroll_run(_run_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _run public.payroll_runs%ROWTYPE; _check public.payroll_run_prechecks%ROWTYPE;
BEGIN
  IF NOT public.has_hr_perm(auth.uid(), 'approve_payroll_run') THEN
    RAISE EXCEPTION 'Permission refusée : approbation paie requise' USING ERRCODE = '42501'; END IF;
  SELECT r.* INTO _run FROM public.payroll_runs r WHERE r.id = _run_id
    AND r.tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  IF _run.id IS NULL THEN RAISE EXCEPTION 'Cycle de paie introuvable' USING ERRCODE = '42501'; END IF;
  IF _run.status = 'draft' AND (_run.calculation_stale OR _run.calculation_signature IS NULL
     OR _run.calculation_signature IS DISTINCT FROM qerp_module_internal.payroll_source_signature(_run.id)) THEN
    RAISE EXCEPTION 'Calcul obsolète : recalcul obligatoire avant approbation' USING ERRCODE = 'QG028'; END IF;
  SELECT p.* INTO _check FROM public.payroll_run_prechecks p WHERE p.run_id = _run.id AND p.tenant_id = _run.tenant_id
    AND p.calculation_revision = _run.calculation_revision ORDER BY p.checked_at DESC, p.id DESC LIMIT 1;
  IF _run.status = 'draft' AND (_check.id IS NULL OR NOT _check.passed) THEN
    RAISE EXCEPTION 'Un précontrôle sans anomalie après le dernier recalcul est requis avant approbation' USING ERRCODE = 'QG028'; END IF;
  PERFORM qerp_module_internal.approve_payroll_run_before_v211(_run_id);
END $function$;

-- Final gate also covers posting (including V214) without replacing its implementation.
CREATE FUNCTION qerp_module_internal.guard_payroll_calculation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_user IN ('authenticated','anon','qerp_api') THEN
      NEW.calculation_stale := true; NEW.calculation_signature := NULL; NEW.calculation_revision := 0;
    END IF;
  ELSIF NEW.status IN ('approved','posted') AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.calculation_stale OR NEW.calculation_signature IS NULL
       OR NEW.calculation_signature IS DISTINCT FROM qerp_module_internal.payroll_source_signature(NEW.id) THEN
      RAISE EXCEPTION 'Calcul obsolète : recalcul obligatoire avant approbation ou comptabilisation' USING ERRCODE = 'QG028'; END IF;
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER aa_payroll_calculation_gate BEFORE INSERT OR UPDATE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_payroll_calculation();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC, anon, authenticated, service_role;
