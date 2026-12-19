-- PMV-01 (réserve du PV HRP-ACCEPT-001, écarts E-01 / E-02) : deux règles de l'indemnité de départ étaient figées.
--   * ancienneté minimale ouvrant droit (vide = aucun seuil) : en dessous, aucune indemnité, signalée dans l'aperçu ;
--   * décompte des années retenues : au prorata des jours (comportement de V326, valeur par défaut), en mois
--     complets, ou en années complètes. Le seuil se compare toujours à l'ancienneté réelle (jours / 365,25).
-- Aucune valeur légale n'est pré-remplie ; toute modification efface la validation par la seconde personne.

ALTER TABLE public.hr_exit_settings
  ADD COLUMN severance_min_years numeric(6,2)
    CHECK (severance_min_years IS NULL OR (severance_min_years > 0 AND severance_min_years <= 50)),
  ADD COLUMN severance_year_counting text NOT NULL DEFAULT 'prorata'
    CHECK (severance_year_counting IN ('prorata', 'completed_months', 'completed_years'));

CREATE OR REPLACE FUNCTION public.get_hr_exit_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _s public.hr_exit_settings%ROWTYPE;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT (public.has_hr_perm(auth.uid(), 'payroll_settings') OR public.has_hr_perm(auth.uid(), 'approve_payroll_run')) THEN
    RAISE EXCEPTION 'Droit de paramétrage ou d''approbation de paie requis' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _s FROM public.hr_exit_settings WHERE tenant_id = _tenant;
  RETURN jsonb_build_object(
    'leave_component_id', _s.leave_component_id,
    'leave_daily_divisor', _s.leave_daily_divisor,
    'leave_type_ids', to_jsonb(COALESCE(_s.leave_type_ids, '{}'::uuid[])),
    'leave_method', COALESCE(_s.leave_method, 'daily_rate'),
    'leave_tenth_months', _s.leave_tenth_months,
    'severance_component_id', _s.severance_component_id,
    'severance_base_months', _s.severance_base_months,
    'severance_bands', COALESCE(_s.severance_bands, '[]'::jsonb),
    'severance_reason_codes', to_jsonb(COALESCE(_s.severance_reason_codes, '{}'::text[])),
    'severance_min_years', _s.severance_min_years,
    'severance_year_counting', COALESCE(_s.severance_year_counting, 'prorata'),
    'rules_reference', _s.rules_reference,
    'rules_effective_from', _s.rules_effective_from,
    'updated_by', _s.updated_by, 'updated_at', _s.updated_at,
    'validated_by', _s.validated_by, 'validated_at', _s.validated_at);
END $$;

CREATE OR REPLACE FUNCTION public.set_hr_exit_settings(_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _leave uuid := NULLIF(_input ->> 'leave_component_id', '')::uuid;
  _severance uuid := NULLIF(_input ->> 'severance_component_id', '')::uuid;
  _divisor numeric := NULLIF(_input ->> 'leave_daily_divisor', '')::numeric;
  _types uuid[] := COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(_input -> 'leave_type_ids', '[]'::jsonb))::uuid), '{}');
  _method text := COALESCE(NULLIF(_input ->> 'leave_method', ''), 'daily_rate');
  _tenth integer := NULLIF(_input ->> 'leave_tenth_months', '')::integer;
  _base_months integer := NULLIF(_input ->> 'severance_base_months', '')::integer;
  _bands jsonb := COALESCE(NULLIF(_input -> 'severance_bands', 'null'::jsonb), '[]'::jsonb);
  _reasons text[] := COALESCE(ARRAY(SELECT DISTINCT btrim(r) FROM jsonb_array_elements_text(COALESCE(_input -> 'severance_reason_codes', '[]'::jsonb)) r
                       WHERE btrim(r) <> ''), '{}');
  _reference text := NULLIF(btrim(_input ->> 'rules_reference'), '');
  _effective date := NULLIF(_input ->> 'rules_effective_from', '')::date;
  _min_years numeric := NULLIF(_input ->> 'severance_min_years', '')::numeric;
  _counting text := COALESCE(NULLIF(_input ->> 'severance_year_counting', ''), 'prorata');
  _b jsonb; _prev numeric := 0; _from numeric; _to numeric; _rate numeric; _i integer := 0; _n integer;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_settings') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit de paramétrage RH sensible requis' USING ERRCODE = '42501';
  END IF;
  IF (_leave IS NULL) <> (_divisor IS NULL) THEN
    RAISE EXCEPTION 'Indemnité de congés : choisir la rubrique ET le nombre de jours du mois (ou aucun des deux)' USING ERRCODE = 'QG028';
  END IF;
  IF _divisor IS NOT NULL AND (_divisor <= 0 OR _divisor > 31 OR _divisor <> round(_divisor, 2)) THEN
    RAISE EXCEPTION 'Nombre de jours du mois invalide (entre 0 et 31)' USING ERRCODE = 'QG028';
  END IF;
  IF _leave IS NOT NULL AND cardinality(_types) = 0 THEN
    RAISE EXCEPTION 'Choisir au moins un type de congé payé à la sortie' USING ERRCODE = 'QG028';
  END IF;
  IF _method NOT IN ('daily_rate', 'best_of_tenth') THEN
    RAISE EXCEPTION 'Méthode de l''indemnité de congés inconnue' USING ERRCODE = 'QG028';
  END IF;
  IF _method = 'best_of_tenth' AND (_leave IS NULL OR _tenth IS NULL OR _tenth NOT BETWEEN 1 AND 24) THEN
    RAISE EXCEPTION 'Méthode « le plus favorable avec le dixième » : indiquer la période de référence (1 à 24 mois)' USING ERRCODE = 'QG028';
  END IF;
  IF jsonb_typeof(_bands) <> 'array' THEN RAISE EXCEPTION 'Barème d''ancienneté invalide' USING ERRCODE = 'QG028'; END IF;
  _n := jsonb_array_length(_bands);
  -- Tranches contiguës depuis 0 an, % de l'assiette par année ; seule la dernière peut rester ouverte.
  FOR _b IN SELECT * FROM jsonb_array_elements(_bands) LOOP
    _i := _i + 1;
    _from := NULLIF(_b ->> 'from_years', '')::numeric;
    _to := NULLIF(_b ->> 'to_years', '')::numeric;
    _rate := NULLIF(_b ->> 'rate_pct', '')::numeric;
    IF _from IS NULL OR _from <> _prev OR _rate IS NULL OR _rate < 0 OR _rate > 1000
       OR (_to IS NOT NULL AND _to <= _from) OR (_to IS NULL AND _i < _n) THEN
      RAISE EXCEPTION 'Barème d''ancienneté : tranche % invalide (tranches contiguës depuis 0 an, taux entre 0 et 1000 %%, seule la dernière sans fin)', _i
        USING ERRCODE = 'QG028';
    END IF;
    _prev := _to;
  END LOOP;
  IF _counting NOT IN ('prorata', 'completed_months', 'completed_years') THEN
    RAISE EXCEPTION 'Décompte des années d''ancienneté inconnu' USING ERRCODE = 'QG028';
  END IF;
  IF _min_years IS NOT NULL AND (_min_years <= 0 OR _min_years > 50 OR _min_years <> round(_min_years, 2)) THEN
    RAISE EXCEPTION 'Ancienneté minimale invalide (plus de 0 et au plus 50 ans, vide = aucun seuil)' USING ERRCODE = 'QG028';
  END IF;
  IF _n = 0 AND (_min_years IS NOT NULL OR _counting <> 'prorata') THEN
    RAISE EXCEPTION 'Ancienneté minimale et décompte des années : définir d''abord le barème de l''indemnité de départ' USING ERRCODE = 'QG028';
  END IF;
  IF _n > 0 AND (_severance IS NULL OR _base_months IS NULL OR _base_months NOT BETWEEN 1 AND 36) THEN
    RAISE EXCEPTION 'Indemnité de départ calculée : choisir sa rubrique et le nombre de mois de l''assiette (1 à 36)' USING ERRCODE = 'QG028';
  END IF;
  IF (_leave IS NOT NULL OR _n > 0) AND (_reference IS NULL OR length(_reference) < 3 OR _effective IS NULL) THEN
    RAISE EXCEPTION 'Indiquer le texte de référence (loi, convention, accord) et la date d''effet des règles de sortie' USING ERRCODE = 'QG028';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[_leave, _severance]) c(id) WHERE c.id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.hr_payroll_components p WHERE p.id = c.id AND p.tenant_id = _tenant AND p.kind = 'earning' AND p.active)) THEN
    RAISE EXCEPTION 'Les rubriques de sortie doivent être des gains actifs de la société' USING ERRCODE = 'QG028';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_types) t(id) WHERE NOT EXISTS (
      SELECT 1 FROM public.hr_time_types h WHERE h.id = t.id AND h.tenant_id = _tenant AND h.kind = 'leave'
        AND h.unit = 'day' AND h.tracks_balance)) THEN
    RAISE EXCEPTION 'Types de congés : seuls des congés en jours avec solde suivi peuvent être payés à la sortie' USING ERRCODE = 'QG028';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_reasons) r(code) WHERE NOT EXISTS (
      SELECT 1 FROM public.hr_movement_references m WHERE m.tenant_id = _tenant AND m.kind = 'reason_code' AND m.code = r.code)) THEN
    RAISE EXCEPTION 'Motifs de sortie : choisir des motifs du référentiel RH de la société' USING ERRCODE = 'QG028';
  END IF;
  INSERT INTO public.hr_exit_settings (tenant_id, leave_component_id, leave_daily_divisor, leave_type_ids, leave_method,
      leave_tenth_months, severance_component_id, severance_base_months, severance_bands, severance_reason_codes,
      severance_min_years, severance_year_counting,
      rules_reference, rules_effective_from, updated_by, validated_by, validated_at)
    VALUES (_tenant, _leave, _divisor, _types, _method, CASE WHEN _method = 'best_of_tenth' THEN _tenth END,
      _severance, _base_months, _bands, _reasons, _min_years, _counting, _reference, _effective, auth.uid(), NULL, NULL)
  ON CONFLICT (tenant_id) DO UPDATE SET leave_component_id = EXCLUDED.leave_component_id,
    leave_daily_divisor = EXCLUDED.leave_daily_divisor, leave_type_ids = EXCLUDED.leave_type_ids,
    leave_method = EXCLUDED.leave_method, leave_tenth_months = EXCLUDED.leave_tenth_months,
    severance_component_id = EXCLUDED.severance_component_id, severance_base_months = EXCLUDED.severance_base_months,
    severance_bands = EXCLUDED.severance_bands, severance_reason_codes = EXCLUDED.severance_reason_codes,
    severance_min_years = EXCLUDED.severance_min_years, severance_year_counting = EXCLUDED.severance_year_counting,
    rules_reference = EXCLUDED.rules_reference, rules_effective_from = EXCLUDED.rules_effective_from,
    updated_by = auth.uid(), updated_at = now(), validated_by = NULL, validated_at = NULL;
  RETURN public.get_hr_exit_settings();
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.hr_exit_settlement_compute(_tenant uuid, _employee uuid, _run uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _r public.payroll_runs%ROWTYPE;
  _e public.employees%ROWTYPE;
  _s public.hr_exit_settings%ROWTYPE;
  _found boolean;
  _start date; _end date; _exit date; _hire date; _state jsonb; _base numeric; _rate numeric;
  _issues jsonb := '[]'::jsonb; _leave jsonb := '[]'::jsonb; _days numeric := 0;
  _daily_amount numeric := 0; _tenth_amount numeric; _leave_amount numeric := 0; _method_used text;
  _t record; _balance numeric; _existing uuid; _reason_code text;
  _ref_start date; _ref_gross numeric; _accrued numeric;
  _sev_base numeric; _sev_months integer; _years numeric; _sev_detail jsonb := '[]'::jsonb; _severance numeric := 0;
  _b jsonb; _from numeric; _to numeric; _part numeric; _sev_due boolean := false;
  _seniority numeric; _age interval;
BEGIN
  SELECT * INTO _r FROM public.payroll_runs WHERE id = _run AND tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cycle de paie introuvable' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _e FROM public.employees WHERE id = _employee AND tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Salarié introuvable dans la société courante' USING ERRCODE = '42501'; END IF;
  _start := (_r.period || '-01')::date;
  _end := (_start + interval '1 month - 1 day')::date;
  _exit := NULLIF(public.hr_employee_state_internal(_employee, _end) ->> 'end_date', '')::date;
  IF _exit IS NULL THEN
    _issues := _issues || jsonb_build_object('code', 'no_exit_date', 'blocking', true,
      'message', 'Aucune fin d''emploi approuvée : approuver d''abord le mouvement de départ');
  ELSIF _exit < _start OR _exit > _end THEN
    _issues := _issues || jsonb_build_object('code', 'exit_outside_period', 'blocking', true,
      'message', format('La fin d''emploi (%s) n''est pas dans la période du cycle (%s)', to_char(_exit, 'DD/MM/YYYY'), _r.period));
  END IF;
  _state := public.hr_employee_state_internal(_employee, COALESCE(_exit, _end));
  _base := NULLIF(_state ->> 'base_salary', '')::numeric;
  _hire := NULLIF(_state ->> 'hire_date', '')::date;
  IF _base IS NULL OR _base <= 0 THEN
    _issues := _issues || jsonb_build_object('code', 'no_base_salary', 'blocking', true,
      'message', 'Salaire de base absent à la date de fin d''emploi');
  END IF;
  IF _r.status <> 'draft' THEN
    _issues := _issues || jsonb_build_object('code', 'run_not_draft', 'blocking', true,
      'message', 'Le cycle de paie n''est plus en brouillon');
  END IF;
  -- Motif du départ : celui du dernier mouvement approuvé qui fixe cette fin d'emploi.
  SELECT m.reason_code INTO _reason_code FROM public.employee_movements m
    WHERE m.tenant_id = _tenant AND m.employee_id = _employee AND m.status = 'approved'
      AND m.after_values ->> 'end_date' = _exit::text
    ORDER BY m.effective_date DESC, m.decided_at DESC LIMIT 1;

  SELECT * INTO _s FROM public.hr_exit_settings WHERE tenant_id = _tenant;
  _found := FOUND AND (_s.leave_component_id IS NOT NULL OR jsonb_array_length(_s.severance_bands) > 0);
  IF NOT _found THEN
    _issues := _issues || jsonb_build_object('code', 'exit_rules_missing', 'blocking', false,
      'message', 'Règles de sortie non paramétrées (Paramètres RH → Sortie des salariés) : seule une indemnité de départ saisie est possible');
  ELSIF _s.validated_at IS NULL THEN
    _issues := _issues || jsonb_build_object('code', 'exit_rules_not_validated', 'blocking', true,
      'message', 'Règles de sortie modifiées et non encore validées par une seconde personne');
  ELSIF _s.rules_effective_from > COALESCE(_exit, _end) THEN
    _issues := _issues || jsonb_build_object('code', 'exit_rules_not_effective', 'blocking', true,
      'message', format('Règles de sortie applicables à partir du %s seulement', to_char(_s.rules_effective_from, 'DD/MM/YYYY')));
  END IF;

  -- Indemnité de congés non pris.
  IF _found AND _s.leave_component_id IS NOT NULL THEN
    IF _base > 0 THEN _rate := round(_base / _s.leave_daily_divisor, 2); END IF;
    FOR _t IN SELECT h.id, h.code, h.label FROM public.hr_time_types h
        WHERE h.tenant_id = _tenant AND h.id = ANY(_s.leave_type_ids) ORDER BY h.sort_order, h.code LOOP
      SELECT COALESCE(sum(l.quantity), 0) INTO _balance FROM public.hr_leave_ledger l
        WHERE l.tenant_id = _tenant AND l.employee_id = _employee AND l.type_id = _t.id
          AND l.entry_date <= COALESCE(_exit, _end);
      IF _balance < 0 THEN
        _issues := _issues || jsonb_build_object('code', 'negative_leave_balance', 'blocking', false,
          'message', format('Solde négatif sur « %s » (%s j) : non déduit automatiquement', _t.label, _balance));
      END IF;
      _leave := _leave || jsonb_build_object('type_id', _t.id, 'code', _t.code, 'label', _t.label,
        'days', GREATEST(_balance, 0), 'balance', _balance);
      _days := _days + GREATEST(_balance, 0);
    END LOOP;
    IF _rate IS NOT NULL THEN _daily_amount := round(_days * _rate, 2); END IF;
    _leave_amount := _daily_amount; _method_used := 'daily_rate';
    IF _s.leave_method = 'best_of_tenth' AND _days > 0 THEN
      -- Dixième : rémunération brute des cycles comptabilisés de la période de référence (avant le dernier cycle),
      -- rapportée aux jours acquis sur cette période.
      _ref_start := (date_trunc('month', COALESCE(_exit, _end)) - make_interval(months => _s.leave_tenth_months))::date;
      SELECT COALESCE(sum(pl.gross), 0) INTO _ref_gross FROM public.payroll_lines pl
        JOIN public.payroll_runs pr ON pr.id = pl.run_id AND pr.tenant_id = _tenant
        WHERE pl.employee_id = _employee AND pr.status = 'posted' AND pr.id <> _run
          AND (pr.period || '-01')::date >= _ref_start AND (pr.period || '-01')::date < date_trunc('month', COALESCE(_exit, _end));
      SELECT COALESCE(sum(l.quantity), 0) INTO _accrued FROM public.hr_leave_ledger l
        WHERE l.tenant_id = _tenant AND l.employee_id = _employee AND l.type_id = ANY(_s.leave_type_ids)
          AND l.source = 'accrual' AND l.entry_date >= _ref_start AND l.entry_date <= COALESCE(_exit, _end);
      IF _ref_gross > 0 AND _accrued > 0 THEN
        _tenth_amount := round(_ref_gross / 10 * _days / _accrued, 2);
        IF _tenth_amount > _daily_amount THEN _leave_amount := _tenth_amount; _method_used := 'tenth'; END IF;
      ELSE
        _issues := _issues || jsonb_build_object('code', 'tenth_unavailable', 'blocking', false,
          'message', 'Dixième non calculable (aucune paie comptabilisée ou aucun jour acquis sur la période de référence) : taux journalier appliqué');
      END IF;
    END IF;
  END IF;

  -- Indemnité de départ selon le barème d'ancienneté.
  IF _found AND jsonb_array_length(_s.severance_bands) > 0 THEN
    _sev_due := cardinality(_s.severance_reason_codes) = 0 OR _reason_code = ANY(_s.severance_reason_codes);
    IF NOT _sev_due THEN
      _issues := _issues || jsonb_build_object('code', 'severance_not_due', 'blocking', false,
        'message', format('Motif de sortie « %s » : pas d''indemnité de départ selon les règles de la société', COALESCE(_reason_code, 'inconnu')));
    ELSIF _hire IS NULL THEN
      _issues := _issues || jsonb_build_object('code', 'no_hire_date', 'blocking', true,
        'message', 'Date d''entrée absente : ancienneté non calculable');
    ELSE
      SELECT COALESCE(sum(pl.gross), 0), count(DISTINCT pr.period) INTO _sev_base, _sev_months FROM public.payroll_lines pl
        JOIN public.payroll_runs pr ON pr.id = pl.run_id AND pr.tenant_id = _tenant
        WHERE pl.employee_id = _employee AND pr.status = 'posted' AND pr.id <> _run
          AND (pr.period || '-01')::date >= (date_trunc('month', COALESCE(_exit, _end)) - make_interval(months => _s.severance_base_months))::date
          AND (pr.period || '-01')::date < date_trunc('month', COALESCE(_exit, _end));
      IF _sev_months > 0 THEN
        _sev_base := round(_sev_base / _sev_months, 2);
        IF _sev_months < _s.severance_base_months THEN
          _issues := _issues || jsonb_build_object('code', 'severance_base_partial', 'blocking', false,
            'message', format('Assiette : moyenne de %s mois de paie comptabilisée sur les %s prévus', _sev_months, _s.severance_base_months));
        END IF;
      ELSE
        _sev_base := _base;
        _issues := _issues || jsonb_build_object('code', 'severance_base_fallback', 'blocking', false,
          'message', 'Aucune paie comptabilisée sur la période d''assiette : salaire de base retenu');
      END IF;
      -- Ancienneté réelle (jours / 365,25) ; les années retenues suivent le décompte de la société.
      _seniority := round(((COALESCE(_exit, _end) - _hire) + 1)::numeric / 365.25, 4);
      _age := age(COALESCE(_exit, _end) + 1, _hire);
      _years := CASE COALESCE(_s.severance_year_counting, 'prorata')
        WHEN 'completed_years' THEN extract(year FROM _age)::numeric
        WHEN 'completed_months' THEN round((extract(year FROM _age) * 12 + extract(month FROM _age))::numeric / 12, 4)
        ELSE _seniority END;
      IF _s.severance_min_years IS NOT NULL AND _seniority < _s.severance_min_years THEN
        _sev_due := false;
        _issues := _issues || jsonb_build_object('code', 'severance_below_min_seniority', 'blocking', false,
          'message', format('Ancienneté de %s an(s), inférieure au minimum de %s an(s) : pas d''indemnité de départ selon les règles de la société',
            to_char(_seniority, 'FM999990.00'), to_char(_s.severance_min_years, 'FM999990.00')));
      END IF;
      FOR _b IN SELECT * FROM jsonb_array_elements(_s.severance_bands) WHERE _sev_due LOOP
        _from := (_b ->> 'from_years')::numeric;
        _to := NULLIF(_b ->> 'to_years', '')::numeric;
        _part := GREATEST(LEAST(_years, COALESCE(_to, _years)) - _from, 0);
        CONTINUE WHEN _part <= 0;
        _sev_detail := _sev_detail || jsonb_build_object('from_years', _from, 'to_years', _to, 'rate_pct', (_b ->> 'rate_pct')::numeric,
          'years', _part, 'amount', round(_sev_base * _part * (_b ->> 'rate_pct')::numeric / 100, 2));
      END LOOP;
      _severance := COALESCE(round(_sev_base * (SELECT sum((d ->> 'years')::numeric * (d ->> 'rate_pct')::numeric / 100)
        FROM jsonb_array_elements(_sev_detail) d), 2), 0);
    END IF;
  END IF;

  SELECT x.id INTO _existing FROM public.hr_exit_settlements x
    WHERE x.tenant_id = _tenant AND x.employee_id = _employee AND x.status = 'prepared';
  RETURN jsonb_build_object(
    'employee_id', _employee, 'run_id', _run, 'period', _r.period, 'run_status', _r.status,
    'matricule', _e.matricule, 'employee_name', btrim(COALESCE(_e.first_name, '') || ' ' || COALESCE(_e.last_name, '')),
    'hire_date', _hire, 'exit_date', _exit, 'exit_reason_code', _reason_code, 'job_title', NULLIF(_state ->> 'job_title', ''),
    'base_salary', _base, 'currency', NULLIF(_state ->> 'currency', ''),
    'daily_divisor', _s.leave_daily_divisor, 'daily_rate', _rate,
    'leave', _leave, 'leave_days', _days, 'leave_method', _s.leave_method, 'leave_method_used', _method_used,
    'leave_daily_amount', _daily_amount, 'leave_tenth_amount', _tenth_amount, 'leave_amount', _leave_amount,
    'severance_due', _sev_due, 'severance_base', _sev_base, 'severance_years', _years, 'severance_seniority', _seniority,
    'severance_year_counting', COALESCE(_s.severance_year_counting, 'prorata'), 'severance_min_years', _s.severance_min_years,
    'severance_detail', _sev_detail,
    'severance_amount', _severance,
    'leave_component_id', _s.leave_component_id, 'severance_component_id', _s.severance_component_id,
    'rules_reference', _s.rules_reference, 'rules_validated_by', _s.validated_by,
    'existing_settlement_id', _existing, 'issues', _issues);
END $$;
