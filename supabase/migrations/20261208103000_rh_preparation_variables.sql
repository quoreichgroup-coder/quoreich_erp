-- MVP-04/09/10/12: monthly preparation on the existing payroll cycle and approval workflow.
-- Official Sage VM reference (211010150073404, consulted 2026-12-08 in the MVP plan)
-- distinguishes number/base/amount. QERP adapts that principle to explicit quantity/amount
-- columns in its own Excel/CSV format, tenant references and a server simulation.
-- No proprietary VM format, regulatory rates, posted-run rewrite or parallel workflow.
ALTER TABLE public.payroll_run_variables
  ADD COLUMN IF NOT EXISTS value_kind text CHECK (value_kind IN ('amount', 'quantity'));

-- The current employee file may already reflect a departure or future salary change.
-- Restore the first approved future before-value per field, then replay approved history.
-- This common resolver feeds presence segments, preparation, snapshots and the existing engine.
CREATE OR REPLACE FUNCTION public.hr_employee_state_internal(_employee_id uuid, _as_of date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _employee public.employees%ROWTYPE; _state jsonb; _before jsonb; _movement record;
BEGIN
  SELECT e.* INTO _employee FROM public.employees e WHERE e.id = _employee_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  _state := jsonb_build_object('base_salary', _employee.base_salary, 'currency', _employee.currency,
    'department', _employee.department, 'job_title', _employee.job_title, 'contract_type', _employee.contract_type,
    'hire_date', _employee.hire_date, 'end_date', _employee.end_date, 'status', _employee.status,
    'payroll_category', _employee.payroll_category, 'tax_dependents', _employee.tax_dependents);
  SELECT jsonb_object_agg(b.key, b.value) INTO _before FROM (
    SELECT DISTINCT ON (kv.key) kv.key, kv.value
      FROM public.employee_movements m CROSS JOIN LATERAL jsonb_each(m.before_values) kv
     WHERE m.tenant_id = _employee.tenant_id AND m.employee_id = _employee_id AND m.status = 'approved'
       AND m.effective_date > COALESCE(_as_of, CURRENT_DATE)
     ORDER BY kv.key, m.effective_date, m.decided_at, m.id
  ) b;
  _state := _state || COALESCE(_before, '{}'::jsonb);
  FOR _movement IN SELECT m.after_values FROM public.employee_movements m
    WHERE m.tenant_id = _employee.tenant_id AND m.employee_id = _employee_id AND m.status = 'approved'
      AND m.effective_date <= COALESCE(_as_of, CURRENT_DATE)
    ORDER BY m.effective_date, m.decided_at, m.id
  LOOP _state := _state || _movement.after_values; END LOOP;
  RETURN _state;
END $function$;
CREATE OR REPLACE FUNCTION public.hr_employee_state_at(_employee_id uuid, _as_of date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = _employee_id AND e.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Employe introuvable' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_hr_perm(auth.uid(), 'view_employee_history')
     AND NOT public.has_hr_perm(auth.uid(), 'view_payroll') AND NOT public.has_hr_perm(auth.uid(), 'view_employees') THEN
    RAISE EXCEPTION 'Droit RH insuffisant pour consulter le dossier effectif' USING ERRCODE = '42501'; END IF;
  RETURN public.hr_employee_state_internal(_employee_id, _as_of);
END $function$;
REVOKE ALL ON FUNCTION public.hr_employee_state_internal(uuid, date), public.hr_employee_state_at(uuid, date)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.payroll_presence_segments(_employee_id uuid, _period_start date, _period_end date)
RETURNS TABLE (segment_start date, segment_end date, present boolean, state jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _employee public.employees%ROWTYPE;
  _bounds date[];
  _i integer;
  _hire date;
  _end date;
BEGIN
  SELECT * INTO _employee FROM public.employees e WHERE e.id = _employee_id AND e.tenant_id = _tenant;
  IF _employee.id IS NULL THEN RAISE EXCEPTION 'Employe introuvable' USING ERRCODE = '42501'; END IF;

  SELECT array_agg(DISTINCT d ORDER BY d) INTO _bounds FROM (
    SELECT _period_start AS d
    UNION SELECT _employee.hire_date
    UNION SELECT _employee.end_date + 1
    UNION SELECT m.effective_date FROM public.employee_movements m
     WHERE m.tenant_id = _tenant AND m.employee_id = _employee_id AND m.status = 'approved'
    UNION SELECT NULLIF(m.after_values->>'end_date', '')::date + 1 FROM public.employee_movements m
     WHERE m.tenant_id = _tenant AND m.employee_id = _employee_id AND m.status = 'approved'
  ) b WHERE d IS NOT NULL AND d BETWEEN _period_start AND _period_end;

  FOR _i IN 1 .. array_length(_bounds, 1) LOOP
    segment_start := _bounds[_i];
    segment_end := CASE WHEN _i < array_length(_bounds, 1) THEN _bounds[_i + 1] - 1 ELSE _period_end END;
    state := public.hr_employee_state_internal(_employee_id, segment_start);
    _hire := NULLIF(state->>'hire_date', '')::date;
    _end := NULLIF(state->>'end_date', '')::date;
    present := COALESCE(state->>'status', '') = 'active'
      AND (_hire IS NULL OR _hire <= segment_start)
      AND (_end IS NULL OR _end >= segment_start);
    RETURN NEXT;
  END LOOP;
END
$function$;
REVOKE ALL ON FUNCTION public.payroll_presence_segments(uuid, date, date) FROM PUBLIC, anon, authenticated, service_role;

-- Internal pair validation: component dates must overlap a present segment of this employee,
-- not merely some day of the run month. It intentionally ignores the current employee status.
CREATE OR REPLACE FUNCTION public.payroll_variable_applies(_employee uuid, _component uuid, _start date, _end date)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _c public.hr_payroll_components%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.id = _employee AND e.tenant_id = _tenant) THEN RETURN false; END IF;
  SELECT c.* INTO _c FROM public.hr_payroll_components c WHERE c.id = _component AND c.tenant_id = _tenant AND c.active;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.payroll_presence_segments(_employee, _start, _end) s
    WHERE s.present AND s.segment_end >= _c.effective_from AND (_c.effective_to IS NULL OR s.segment_start <= _c.effective_to));
END $function$;
REVOKE ALL ON FUNCTION public.payroll_variable_applies(uuid, uuid, date, date) FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the existing six-argument contract and pending/decide separation.
-- The legacy amount storage also carries quantity for quantity_rate, as required by V150.
CREATE OR REPLACE FUNCTION public.create_payroll_run_variable(
  _run uuid, _employee uuid, _component uuid, _amount numeric, _source_key text, _reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.payroll_runs%ROWTYPE;
  _existing public.payroll_run_variables%ROWTYPE;
  _start date;
  _end date;
  _kind text;
  _source text;
  _id uuid;
BEGIN

  /* company_module_guard */ PERFORM public.require_company_module('HR');  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'create_payroll_run')
     OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Permission refusee : preparation sensible de paie' USING ERRCODE = '42501';
  END IF;
  SELECT r.* INTO _r FROM public.payroll_runs r WHERE r.id = _run AND r.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cycle introuvable' USING ERRCODE = '42501'; END IF;
  IF _r.status <> 'draft' OR _r.period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(_r.period, 4) = '0000' THEN
    RAISE EXCEPTION 'Cycle de paie non modifiable' USING ERRCODE = 'QG028';
  END IF;
  _start := (_r.period || '-01')::date;
  _end := (_start + interval '1 month - 1 day')::date;
  IF NOT public.payroll_variable_applies(_employee, _component, _start, _end)
     OR _amount IS NULL OR _amount <= 0 OR _amount >= 10000000000000000
     OR _amount <> round(_amount, 2) OR _amount::text IN ('NaN', 'Infinity', '-Infinity')
     OR length(btrim(COALESCE(_reason, ''))) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Variable de paie invalide pour ce cycle' USING ERRCODE = 'QG028';
  END IF;
  SELECT CASE WHEN c.calculation_method = 'quantity_rate' THEN 'quantity' ELSE 'amount' END INTO _kind
    FROM public.hr_payroll_components c WHERE c.id = _component AND c.tenant_id = _tenant;
  _source := COALESCE(NULLIF(btrim(_source_key), ''), 'manual:' || gen_random_uuid()::text);
  IF length(_source) > 120 THEN RAISE EXCEPTION 'Reference source trop longue' USING ERRCODE = 'QG028'; END IF;
  SELECT v.* INTO _existing FROM public.payroll_run_variables v
    WHERE v.tenant_id = _tenant AND v.run_id = _run AND v.source_key = _source;
  IF FOUND THEN
    IF _existing.employee_id = _employee AND _existing.component_id = _component AND _existing.amount = _amount
       AND COALESCE(_existing.value_kind, _kind) = _kind THEN RETURN _existing.id; END IF;
    RAISE EXCEPTION 'Reference source en conflit : aucune valeur ecrasee' USING ERRCODE = 'QG028';
  END IF;
  INSERT INTO public.payroll_run_variables(tenant_id, run_id, employee_id, component_id, amount, source_key, reason, created_by, value_kind)
    VALUES (_tenant, _run, _employee, _component, _amount, _source, btrim(_reason), auth.uid(), _kind)
    RETURNING id INTO _id;
  RETURN _id;
END $function$;

CREATE OR REPLACE FUNCTION public.payroll_preparation(_run uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.payroll_runs%ROWTYPE;
  _start date;
  _end date;
  _anomalies jsonb := '[]'::jsonb;
  _count integer;
  _stale boolean := false;
BEGIN

  /* company_module_guard */ PERFORM public.require_company_module('HR');  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_payroll') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit sensible de paie requis' USING ERRCODE = '42501';
  END IF;
  SELECT r.* INTO _r FROM public.payroll_runs r WHERE r.id = _run AND r.tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cycle introuvable' USING ERRCODE = '42501'; END IF;
  IF _r.period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(_r.period, 4) = '0000' THEN RAISE EXCEPTION 'Periode invalide' USING ERRCODE = 'QG028'; END IF;
  _start := (_r.period || '-01')::date;
  _end := (_start + interval '1 month - 1 day')::date;
  IF _r.status = 'draft' THEN
    SELECT count(*) INTO _count FROM public.payroll_run_variables v WHERE v.tenant_id = _tenant AND v.run_id = _run AND v.status = 'pending';
    IF _count > 0 THEN _anomalies := _anomalies || jsonb_build_array(jsonb_build_object('code', 'pending_variables', 'message', _count || ' variable(s) a decider', 'action', 'Approuver ou rejeter les variables dans cet onglet avec une autre personne.')); END IF;
    SELECT count(*) INTO _count FROM public.hr_time_requests t JOIN public.hr_time_types tt ON tt.id = t.type_id AND tt.tenant_id = t.tenant_id
      WHERE t.tenant_id = _tenant AND t.status = 'approved' AND t.payroll_run_id IS NULL AND tt.component_id IS NOT NULL
        AND t.start_date <= _end AND t.end_date >= _start;
    IF _count > 0 THEN _anomalies := _anomalies || jsonb_build_array(jsonb_build_object('code', 'untransferred_time', 'message', _count || ' temps approuve(s) non repris', 'action', 'Transmettre les temps approuves a ce cycle depuis la gestion des temps.')); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.payroll_lines l WHERE l.tenant_id = _tenant AND l.run_id = _run) THEN
      _anomalies := _anomalies || jsonb_build_array(jsonb_build_object('code', 'calculation_required', 'message', 'Aucune ligne de paie calculee', 'action', 'Decider les variables et reprendre les temps, puis generer les lignes dans le cycle.'));
    ELSE
      -- V211 owns source freshness. The guard also permits isolated migration tests before
      -- that sibling is integrated; once installed its common checker is authoritative.
      IF to_regprocedure('public.payroll_calculation_is_stale(uuid)') IS NOT NULL THEN
        EXECUTE 'SELECT public.payroll_calculation_is_stale($1)' INTO _stale USING _run;
      ELSE _stale := COALESCE((to_jsonb(_r)->>'calculation_stale')::boolean, false); END IF;
      IF _stale THEN _anomalies := _anomalies || jsonb_build_array(jsonb_build_object('code', 'stale_calculation', 'message', 'Le calcul de paie est obsolete', 'action', 'Regenerer les lignes puis relancer le precontrole dans le cycle.')); END IF;
    END IF;
    IF public.posting_account(_tenant, 'PAYROLL_SALARIES') IS NULL OR public.posting_account(_tenant, 'PAYROLL_NET_PAYABLE') IS NULL
       OR EXISTS (SELECT 1 FROM public.payroll_component_lines l WHERE l.tenant_id = _tenant AND l.run_id = _run
         AND NULLIF(btrim(l.definition_snapshot->>'gl_account_code'), '') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.tenant_id = _tenant AND g.code = btrim(l.definition_snapshot->>'gl_account_code') AND g.is_active AND NOT g.is_header)) THEN
      _anomalies := _anomalies || jsonb_build_array(jsonb_build_object('code', 'missing_accounts', 'message', 'Des comptes de paie sont absents ou non imputables', 'action', 'Completer les comptes de paie dans le parametrage comptable, puis relancer le precontrole.'));
    END IF;
  END IF;
  RETURN jsonb_build_object('run_id', _run, 'period', _r.period, 'status', _r.status,
    'employees', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'matricule', e.matricule, 'first_name', e.first_name, 'last_name', e.last_name) ORDER BY e.matricule, e.id)
      FROM public.employees e WHERE e.tenant_id = _tenant AND EXISTS (SELECT 1 FROM public.payroll_presence_segments(e.id, _start, _end) s WHERE s.present)), '[]'::jsonb),
    'components', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'label', c.label, 'calculation_method', c.calculation_method) ORDER BY c.sort_order, c.code, c.id)
      FROM public.hr_payroll_components c WHERE c.tenant_id = _tenant AND c.active AND c.effective_from <= _end AND (c.effective_to IS NULL OR c.effective_to >= _start)), '[]'::jsonb),
    'anomalies', _anomalies);
END $function$;

-- Both preview and confirm validate every row, resolve tenant references and detect duplicates.
-- Confirmation holds the run lock, then creates through the existing function in ONE transaction.
-- Any error aborts the whole statement, including if a source changes after the preview.
CREATE OR REPLACE FUNCTION public.prepare_payroll_variables(_run uuid, _rows jsonb, _confirm boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.payroll_runs%ROWTYPE;
  _row jsonb;
  _entry record;
  _e public.employees%ROWTYPE;
  _c public.hr_payroll_components%ROWTYPE;
  _existing public.payroll_run_variables%ROWTYPE;
  _start date;
  _end date;
  _kind text;
  _source text;
  _reason text;
  _text text;
  _value numeric;
  _line integer;
  _errors jsonb;
  _out jsonb := '[]'::jsonb;
  _final jsonb := '[]'::jsonb;
  _duplicates text[];
  _valid integer := 0;
  _invalid integer := 0;
  _created integer := 0;
  _existing_count integer := 0;
  _id uuid;
BEGIN

  /* company_module_guard */ PERFORM public.require_company_module('HR');  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'create_payroll_run') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit sensible de preparation requis' USING ERRCODE = '42501';
  END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' THEN RAISE EXCEPTION 'Lot invalide : tableau requis' USING ERRCODE = 'QG028'; END IF;
  IF jsonb_array_length(_rows) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Lot invalide : 1 a 2000 lignes requises' USING ERRCODE = 'QG028'; END IF;
  SELECT r.* INTO _r FROM public.payroll_runs r WHERE r.id = _run AND r.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cycle introuvable' USING ERRCODE = '42501'; END IF;
  IF _r.status <> 'draft' OR _r.period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(_r.period, 4) = '0000' THEN
    RAISE EXCEPTION 'Cycle non modifiable' USING ERRCODE = 'QG028';
  END IF;
  _start := (_r.period || '-01')::date;
  _end := (_start + interval '1 month - 1 day')::date;
  FOR _entry IN SELECT a.value, a.ordinality FROM jsonb_array_elements(_rows) WITH ORDINALITY a LOOP
    _row := _entry.value; _errors := '[]'::jsonb; _value := NULL; _id := NULL;
    _e := NULL; _c := NULL; _existing := NULL;
    _line := CASE WHEN (_row->>'line') ~ '^[1-9][0-9]{0,7}$' THEN (_row->>'line')::integer ELSE _entry.ordinality::integer END;
    IF jsonb_typeof(_row) <> 'object' THEN _errors := _errors || jsonb_build_array('Une ligne doit etre un objet.'); END IF;
    SELECT e.* INTO _e FROM public.employees e WHERE e.tenant_id = _tenant
      AND CASE WHEN NULLIF(btrim(_row->>'employee_id'), '') IS NOT NULL THEN e.id::text = btrim(_row->>'employee_id') ELSE e.matricule = btrim(_row->>'matricule') END;
    IF _e.id IS NULL THEN _errors := _errors || jsonb_build_array('Salarie introuvable dans cette societe.');
    ELSIF NULLIF(btrim(_row->>'matricule'), '') IS NOT NULL AND _e.matricule <> btrim(_row->>'matricule') THEN _errors := _errors || jsonb_build_array('Identifiant et matricule incoherents.'); END IF;
    SELECT c.* INTO _c FROM public.hr_payroll_components c WHERE c.tenant_id = _tenant
      AND CASE WHEN NULLIF(btrim(_row->>'component_id'), '') IS NOT NULL THEN c.id::text = btrim(_row->>'component_id') ELSE c.code = btrim(_row->>'component_code') END;
    IF _c.id IS NULL THEN _errors := _errors || jsonb_build_array('Rubrique introuvable dans cette societe.');
    ELSIF NULLIF(btrim(_row->>'component_code'), '') IS NOT NULL AND _c.code <> btrim(_row->>'component_code') THEN _errors := _errors || jsonb_build_array('Identifiant et code rubrique incoherents.'); END IF;
    IF _e.id IS NOT NULL AND _c.id IS NOT NULL AND NOT public.payroll_variable_applies(_e.id, _c.id, _start, _end) THEN
      _errors := _errors || jsonb_build_array('Salarie ou rubrique non eligible aux dates de presence de la periode.');
    END IF;
    _kind := CASE WHEN _c.calculation_method = 'quantity_rate' THEN 'quantity' ELSE 'amount' END;
    _text := btrim(COALESCE(_row->>_kind, ''));
    IF _text = '' OR NULLIF(btrim(_row->>(CASE WHEN _kind = 'quantity' THEN 'amount' ELSE 'quantity' END)), '') IS NOT NULL THEN
      _errors := _errors || jsonb_build_array(CASE WHEN _kind = 'quantity' THEN 'Quantite explicite requise, sans montant.' ELSE 'Montant explicite requis, sans quantite.' END);
    ELSIF length(_text) > 30 OR _text !~ '^[0-9]+([.,][0-9]{1,2})?$' THEN
      _errors := _errors || jsonb_build_array('Valeur positive attendue, avec deux decimales au maximum.');
    ELSE
      _value := replace(_text, ',', '.')::numeric;
      IF _value <= 0 OR _value >= 10000000000000000 THEN _errors := _errors || jsonb_build_array('Valeur positive hors limites.'); END IF;
    END IF;
    _reason := btrim(COALESCE(_row->>'reason', ''));
    IF jsonb_typeof(_row->'reason') IS DISTINCT FROM 'string' OR length(_reason) NOT BETWEEN 1 AND 500 THEN
      _errors := _errors || jsonb_build_array('Motif requis (1 a 500 caracteres).');
    END IF;
    _source := COALESCE(NULLIF(btrim(_row->>'source_key'), ''), 'prep:' || _e.id::text || ':' || _c.id::text);
    IF length(_source) > 120 THEN _errors := _errors || jsonb_build_array('Reference source limitee a 120 caracteres.'); END IF;
    IF _source IS NOT NULL THEN
      SELECT v.* INTO _existing FROM public.payroll_run_variables v WHERE v.tenant_id = _tenant AND v.run_id = _run AND v.source_key = _source;
      IF _existing.id IS NOT NULL AND (_existing.employee_id IS DISTINCT FROM _e.id OR _existing.component_id IS DISTINCT FROM _c.id
          OR _existing.amount IS DISTINCT FROM _value OR COALESCE(_existing.value_kind, _kind) IS DISTINCT FROM _kind) THEN
        _errors := _errors || jsonb_build_array('Reference source en conflit : aucune valeur ecrasee.');
      END IF;
    END IF;
    _out := _out || jsonb_build_array(jsonb_build_object('line', _line, 'employee_id', _e.id, 'matricule', _e.matricule,
      'component_id', _c.id, 'component_code', _c.code, 'source_key', _source, 'reason', _reason, 'value_kind', _kind,
      'amount', CASE WHEN _kind = 'amount' THEN _value END, 'quantity', CASE WHEN _kind = 'quantity' THEN _value END,
      'existing', _existing.id IS NOT NULL AND jsonb_array_length(_errors) = 0, 'variable_id', _existing.id, 'errors', _errors));
  END LOOP;
  SELECT array_agg(d.source) INTO _duplicates FROM (
    SELECT a.value->>'source_key' AS source FROM jsonb_array_elements(_out) a
     WHERE a.value->>'source_key' IS NOT NULL GROUP BY a.value->>'source_key' HAVING count(*) > 1
  ) d;
  FOR _row IN SELECT a.value FROM jsonb_array_elements(_out) a LOOP
    IF (_row->>'source_key') = ANY(_duplicates) THEN
      _row := jsonb_set(_row, '{errors}', (_row->'errors') || jsonb_build_array('Reference source dupliquee dans le lot.'));
    END IF;
    IF jsonb_array_length(_row->'errors') > 0 THEN _invalid := _invalid + 1;
    ELSE _valid := _valid + 1; IF (_row->>'existing')::boolean THEN _existing_count := _existing_count + 1; END IF; END IF;
    _final := _final || jsonb_build_array(_row);
  END LOOP;
  IF COALESCE(_confirm, false) AND _invalid > 0 THEN RAISE EXCEPTION 'Lot invalide : % ligne(s), aucune variable creee', _invalid USING ERRCODE = 'QG028'; END IF;
  IF COALESCE(_confirm, false) THEN
    _out := '[]'::jsonb;
    FOR _row IN SELECT a.value FROM jsonb_array_elements(_final) a LOOP
      IF NOT (_row->>'existing')::boolean THEN
        _id := public.create_payroll_run_variable(_run, (_row->>'employee_id')::uuid, (_row->>'component_id')::uuid,
          COALESCE(_row->>'quantity', _row->>'amount')::numeric, _row->>'source_key', _row->>'reason');
        _row := jsonb_set(_row, '{variable_id}', to_jsonb(_id)); _created := _created + 1;
      END IF;
      _out := _out || jsonb_build_array(_row);
    END LOOP;
    _final := _out;
  END IF;
  RETURN jsonb_build_object('run_id', _run, 'valid', _valid, 'invalid', _invalid, 'rows', _final, 'created', _created, 'existing', _existing_count);
END $function$;
REVOKE ALL ON FUNCTION public.create_payroll_run_variable(uuid, uuid, uuid, numeric, text, text),
  public.payroll_preparation(uuid), public.prepare_payroll_variables(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_payroll_run_variable(uuid, uuid, uuid, numeric, text, text),
  public.payroll_preparation(uuid), public.prepare_payroll_variables(uuid, jsonb, boolean) TO authenticated;
