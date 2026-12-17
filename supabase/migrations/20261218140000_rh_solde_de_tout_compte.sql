-- MVP-15 : solde de tout compte (références : Sage Paie & RH — indemnité compensatrice de congés au plus favorable
-- du maintien de salaire et du dixième ; SAP HCM — règle d'indemnité de départ par pays : assiette, barème
-- d'ancienneté, motif de sortie).
-- Le départ (mouvement daté approuvé), les congés (registre V152), les variables de paie (V213, approbation par un
-- tiers) et le dernier cycle existent déjà. Cette migration ajoute :
--   * des règles de sortie par société, SANS aucune valeur par défaut ni taux légal pré-rempli : rubriques, jours par
--     mois, méthode de l'indemnité de congés (taux journalier, ou le plus favorable avec le dixième), barème
--     d'ancienneté de l'indemnité de départ (tranches, % de l'assiette par année), assiette (moyenne des N derniers
--     mois de paie comptabilisée), motifs de sortie qui ouvrent droit ; texte source et date d'effet obligatoires ;
--   * une validation par une seconde personne (toute modification l'efface) : rien n'est calculé avant ;
--   * aperçu, préparation en variables du dernier cycle (approuvées par un tiers), annulation ;
--   * une indemnité de départ saisie différente du calcul reste possible, tracée comme dérogation motivée ;
--   * le registre des congés est débité quand le cycle est comptabilisé, recrédité s'il est contrepassé.
-- La conformité des valeurs saisies au droit applicable relève de la validation réglementaire (MVP-17).

ALTER TABLE public.hr_leave_ledger DROP CONSTRAINT hr_leave_ledger_source_check;
ALTER TABLE public.hr_leave_ledger ADD CONSTRAINT hr_leave_ledger_source_check
  CHECK (source IN ('accrual', 'request', 'cancellation', 'adjustment', 'exit_payout', 'exit_payout_reversal'));

CREATE TABLE public.hr_exit_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  leave_component_id uuid,
  leave_daily_divisor numeric(5,2)
    CHECK (leave_daily_divisor IS NULL OR (leave_daily_divisor > 0 AND leave_daily_divisor <= 31)),
  leave_type_ids uuid[] NOT NULL DEFAULT '{}',
  leave_method text NOT NULL DEFAULT 'daily_rate' CHECK (leave_method IN ('daily_rate', 'best_of_tenth')),
  leave_tenth_months integer CHECK (leave_tenth_months IS NULL OR leave_tenth_months BETWEEN 1 AND 24),
  severance_component_id uuid,
  severance_base_months integer CHECK (severance_base_months IS NULL OR severance_base_months BETWEEN 1 AND 36),
  severance_bands jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(severance_bands) = 'array'),
  severance_reason_codes text[] NOT NULL DEFAULT '{}',
  rules_reference text CHECK (rules_reference IS NULL OR length(btrim(rules_reference)) BETWEEN 3 AND 500),
  rules_effective_from date,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  validated_by uuid,
  validated_at timestamptz,
  CONSTRAINT hr_exit_settings_leave_complete CHECK ((leave_component_id IS NULL) = (leave_daily_divisor IS NULL)),
  CONSTRAINT hr_exit_settings_tenth_months CHECK (leave_method = 'daily_rate' OR leave_tenth_months IS NOT NULL),
  CONSTRAINT hr_exit_settings_validation CHECK ((validated_by IS NULL) = (validated_at IS NULL)),
  FOREIGN KEY (leave_component_id, tenant_id) REFERENCES public.hr_payroll_components(id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (severance_component_id, tenant_id) REFERENCES public.hr_payroll_components(id, tenant_id) ON DELETE RESTRICT
);

CREATE TABLE public.hr_exit_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  run_id uuid NOT NULL,
  exit_date date NOT NULL,
  exit_reason_code text,
  base_salary numeric(18,2) NOT NULL,
  currency text,
  daily_divisor numeric(5,2),
  daily_rate numeric(18,2),
  leave_days numeric(10,3) NOT NULL DEFAULT 0 CHECK (leave_days >= 0),
  leave_detail jsonb NOT NULL DEFAULT '[]'::jsonb,
  leave_method_used text CHECK (leave_method_used IS NULL OR leave_method_used IN ('daily_rate', 'tenth')),
  leave_daily_amount numeric(18,2),
  leave_tenth_amount numeric(18,2),
  leave_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (leave_amount >= 0),
  severance_base numeric(18,2),
  severance_years numeric(8,4),
  severance_detail jsonb NOT NULL DEFAULT '[]'::jsonb,
  severance_computed numeric(18,2) NOT NULL DEFAULT 0 CHECK (severance_computed >= 0),
  severance_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (severance_amount >= 0),
  severance_overridden boolean NOT NULL DEFAULT false,
  rules_reference text,
  rules_validated_by uuid,
  leave_variable_id uuid,
  severance_variable_id uuid,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'cancelled')),
  prepared_by uuid NOT NULL,
  prepared_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  CONSTRAINT hr_exit_settlements_id_tenant UNIQUE (id, tenant_id),
  CONSTRAINT hr_exit_settlements_something_to_pay CHECK (leave_amount + severance_amount > 0),
  CONSTRAINT hr_exit_settlements_cancel_reason CHECK (status = 'prepared' OR length(btrim(COALESCE(cancel_reason, ''))) >= 3),
  FOREIGN KEY (employee_id, tenant_id) REFERENCES public.employees(id, tenant_id) ON DELETE RESTRICT,
  FOREIGN KEY (run_id, tenant_id) REFERENCES public.payroll_runs(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (leave_variable_id, tenant_id) REFERENCES public.payroll_run_variables(id, tenant_id),
  FOREIGN KEY (severance_variable_id, tenant_id) REFERENCES public.payroll_run_variables(id, tenant_id)
);
CREATE UNIQUE INDEX hr_exit_settlements_one_prepared ON public.hr_exit_settlements (tenant_id, employee_id)
  WHERE status = 'prepared';
CREATE INDEX hr_exit_settlements_run_idx ON public.hr_exit_settlements (tenant_id, run_id);

ALTER TABLE public.hr_leave_ledger ADD COLUMN exit_settlement_id uuid;
ALTER TABLE public.hr_leave_ledger ADD CONSTRAINT hr_leave_ledger_exit_settlement_fkey
  FOREIGN KEY (exit_settlement_id, tenant_id) REFERENCES public.hr_exit_settlements(id, tenant_id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX hr_leave_ledger_one_exit_entry ON public.hr_leave_ledger (exit_settlement_id, type_id, source)
  WHERE exit_settlement_id IS NOT NULL;

ALTER TABLE public.hr_exit_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_exit_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_exit_settings, public.hr_exit_settlements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hr_exit_settings, public.hr_exit_settlements TO authenticated;
CREATE POLICY hr_exit_settings_read ON public.hr_exit_settings FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_hr_perm(auth.uid(), 'payroll_settings'));
CREATE POLICY hr_exit_settlements_read ON public.hr_exit_settlements FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_hr_perm(auth.uid(), 'view_sensitive'));

DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['hr_exit_settings', 'hr_exit_settlements'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''HR'')))', _table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''HR'')))', _table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''HR''))) WITH CHECK ((SELECT public.company_module_active(''HR'')))', _table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''HR'')))', _table);
  END LOOP;
END $company_module_policies$;

-- Paramètres : lecture par le paramétrage de paie ou l'approbation de paie (la seconde personne doit les voir).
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
      rules_reference, rules_effective_from, updated_by, validated_by, validated_at)
    VALUES (_tenant, _leave, _divisor, _types, _method, CASE WHEN _method = 'best_of_tenth' THEN _tenth END,
      _severance, _base_months, _bands, _reasons, _reference, _effective, auth.uid(), NULL, NULL)
  ON CONFLICT (tenant_id) DO UPDATE SET leave_component_id = EXCLUDED.leave_component_id,
    leave_daily_divisor = EXCLUDED.leave_daily_divisor, leave_type_ids = EXCLUDED.leave_type_ids,
    leave_method = EXCLUDED.leave_method, leave_tenth_months = EXCLUDED.leave_tenth_months,
    severance_component_id = EXCLUDED.severance_component_id, severance_base_months = EXCLUDED.severance_base_months,
    severance_bands = EXCLUDED.severance_bands, severance_reason_codes = EXCLUDED.severance_reason_codes,
    rules_reference = EXCLUDED.rules_reference, rules_effective_from = EXCLUDED.rules_effective_from,
    updated_by = auth.uid(), updated_at = now(), validated_by = NULL, validated_at = NULL;
  RETURN public.get_hr_exit_settings();
END $$;

-- Validation par une seconde personne habilitée à approuver la paie (pas l'auteur des règles).
CREATE OR REPLACE FUNCTION public.confirm_hr_exit_settings()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _s public.hr_exit_settings%ROWTYPE;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'approve_payroll_run') THEN
    RAISE EXCEPTION 'Droit d''approbation de paie requis pour valider les règles de sortie' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _s FROM public.hr_exit_settings WHERE tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR (_s.leave_component_id IS NULL AND jsonb_array_length(_s.severance_bands) = 0) THEN
    RAISE EXCEPTION 'Aucune règle de sortie à valider' USING ERRCODE = 'QG028';
  END IF;
  IF _s.updated_by IS NULL OR _s.updated_by = auth.uid() THEN
    RAISE EXCEPTION 'Les règles de sortie doivent être validées par une autre personne que leur auteur' USING ERRCODE = '42501';
  END IF;
  UPDATE public.hr_exit_settings SET validated_by = auth.uid(), validated_at = now() WHERE tenant_id = _tenant;
  RETURN public.get_hr_exit_settings();
END $$;

-- Calcul commun à l'aperçu et à la préparation (interne, jamais exposé).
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
      _years := round(((COALESCE(_exit, _end) - _hire) + 1)::numeric / 365.25, 4);
      FOR _b IN SELECT * FROM jsonb_array_elements(_s.severance_bands) LOOP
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
    'severance_due', _sev_due, 'severance_base', _sev_base, 'severance_years', _years, 'severance_detail', _sev_detail,
    'severance_amount', _severance,
    'leave_component_id', _s.leave_component_id, 'severance_component_id', _s.severance_component_id,
    'rules_reference', _s.rules_reference, 'rules_validated_by', _s.validated_by,
    'existing_settlement_id', _existing, 'issues', _issues);
END $$;

CREATE OR REPLACE FUNCTION public.hr_exit_settlement_preview(_employee uuid, _run uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'create_payroll_run') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit de préparation de paie requis' USING ERRCODE = '42501';
  END IF;
  RETURN qerp_module_internal.hr_exit_settlement_compute(_tenant, _employee, _run);
END $$;

-- _severance_amount NULL = montant calculé ; un autre montant est une dérogation, tracée avec le motif.
CREATE OR REPLACE FUNCTION public.prepare_hr_exit_settlement(_employee uuid, _run uuid, _severance_amount numeric, _reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _p jsonb; _computed numeric; _severance numeric; _leave_amount numeric;
  _leave_var uuid; _sev_var uuid; _id uuid := gen_random_uuid(); _blocking text;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'create_payroll_run') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit de préparation de paie requis' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Motif du solde de tout compte requis (3 à 500 caractères)' USING ERRCODE = 'QG028';
  END IF;
  IF _severance_amount IS NOT NULL AND (_severance_amount < 0 OR _severance_amount <> round(_severance_amount, 2)) THEN
    RAISE EXCEPTION 'Indemnité de départ invalide' USING ERRCODE = 'QG028';
  END IF;
  PERFORM 1 FROM public.payroll_runs WHERE id = _run AND tenant_id = _tenant FOR UPDATE;
  PERFORM 1 FROM public.employees WHERE id = _employee AND tenant_id = _tenant FOR UPDATE;
  _p := qerp_module_internal.hr_exit_settlement_compute(_tenant, _employee, _run);
  SELECT i ->> 'message' INTO _blocking FROM jsonb_array_elements(_p -> 'issues') i WHERE (i ->> 'blocking')::boolean LIMIT 1;
  IF _blocking IS NOT NULL THEN RAISE EXCEPTION '%', _blocking USING ERRCODE = 'QG028'; END IF;
  IF _p ->> 'existing_settlement_id' IS NOT NULL THEN
    RAISE EXCEPTION 'Un solde de tout compte est déjà préparé pour ce salarié : l''annuler avant d''en préparer un autre' USING ERRCODE = 'QG028';
  END IF;
  _computed := COALESCE((_p ->> 'severance_amount')::numeric, 0);
  _severance := COALESCE(_severance_amount, _computed);
  IF _severance > 0 AND _p ->> 'severance_component_id' IS NULL THEN
    RAISE EXCEPTION 'Indemnité de départ : choisir sa rubrique dans Paramètres RH → Sortie des salariés' USING ERRCODE = 'QG001';
  END IF;
  _leave_amount := COALESCE((_p ->> 'leave_amount')::numeric, 0);
  IF _leave_amount + _severance <= 0 THEN
    RAISE EXCEPTION 'Rien à régler : aucun congé restant et aucune indemnité de départ' USING ERRCODE = 'QG028';
  END IF;
  IF _leave_amount > 0 THEN
    _leave_var := public.create_payroll_run_variable(_run, _employee, (_p ->> 'leave_component_id')::uuid, _leave_amount,
      'exit-leave:' || _id::text,
      CASE WHEN _p ->> 'leave_method_used' = 'tenth' THEN format('Indemnité de congés non pris : %s j, règle du dixième', _p ->> 'leave_days')
           ELSE format('Indemnité de congés non pris : %s j × %s', _p ->> 'leave_days', _p ->> 'daily_rate') END);
  END IF;
  IF _severance > 0 THEN
    _sev_var := public.create_payroll_run_variable(_run, _employee, (_p ->> 'severance_component_id')::uuid, _severance,
      'exit-severance:' || _id::text,
      CASE WHEN _severance = _computed THEN format('Indemnité de départ : %s ans d''ancienneté, assiette %s', _p ->> 'severance_years', _p ->> 'severance_base')
           ELSE 'Indemnité de départ (dérogation au calcul) : ' || btrim(_reason) END);
  END IF;
  INSERT INTO public.hr_exit_settlements (id, tenant_id, employee_id, run_id, exit_date, exit_reason_code, base_salary, currency,
      daily_divisor, daily_rate, leave_days, leave_detail, leave_method_used, leave_daily_amount, leave_tenth_amount, leave_amount,
      severance_base, severance_years, severance_detail, severance_computed, severance_amount, severance_overridden,
      rules_reference, rules_validated_by, leave_variable_id, severance_variable_id, reason, prepared_by)
    VALUES (_id, _tenant, _employee, _run, (_p ->> 'exit_date')::date, _p ->> 'exit_reason_code', (_p ->> 'base_salary')::numeric,
      _p ->> 'currency', (_p ->> 'daily_divisor')::numeric, (_p ->> 'daily_rate')::numeric,
      CASE WHEN _leave_amount > 0 THEN (_p ->> 'leave_days')::numeric ELSE 0 END,
      CASE WHEN _leave_amount > 0 THEN _p -> 'leave' ELSE '[]'::jsonb END,
      CASE WHEN _leave_amount > 0 THEN _p ->> 'leave_method_used' END,
      (_p ->> 'leave_daily_amount')::numeric, (_p ->> 'leave_tenth_amount')::numeric, _leave_amount,
      (_p ->> 'severance_base')::numeric, (_p ->> 'severance_years')::numeric, COALESCE(_p -> 'severance_detail', '[]'::jsonb),
      _computed, _severance, _severance <> _computed,
      _p ->> 'rules_reference', (_p ->> 'rules_validated_by')::uuid, _leave_var, _sev_var, btrim(_reason), auth.uid());
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_hr_exit_settlement(_id uuid, _reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _x public.hr_exit_settlements%ROWTYPE; _status text;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'create_payroll_run') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit de préparation de paie requis' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Motif d''annulation requis' USING ERRCODE = 'QG028';
  END IF;
  SELECT * INTO _x FROM public.hr_exit_settlements WHERE id = _id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR _x.status <> 'prepared' THEN RAISE EXCEPTION 'Solde de tout compte introuvable ou déjà annulé' USING ERRCODE = 'QG028'; END IF;
  SELECT status INTO _status FROM public.payroll_runs WHERE id = _x.run_id AND tenant_id = _tenant FOR UPDATE;
  IF _status <> 'draft' THEN
    RAISE EXCEPTION 'Le cycle n''est plus en brouillon : corriger par une régularisation de paie' USING ERRCODE = 'QG028';
  END IF;
  UPDATE public.payroll_run_variables SET status = 'rejected', decided_by = auth.uid(), decided_at = now(),
      decision_reason = 'Solde de tout compte annulé : ' || btrim(_reason)
    WHERE tenant_id = _tenant AND id IN (_x.leave_variable_id, _x.severance_variable_id) AND status IN ('pending', 'approved');
  UPDATE public.hr_exit_settlements SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(),
      cancel_reason = btrim(_reason)
    WHERE id = _id;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.list_hr_exit_settlements(_run uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _rows jsonb;
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit sensible requis' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', x.id, 'employee_id', x.employee_id, 'matricule', e.matricule,
      'employee_name', btrim(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')),
      'hire_date', NULLIF(st.state ->> 'hire_date', ''),
      'job_title', COALESCE(jt.label, NULLIF(st.state ->> 'job_title', '')),
      'run_id', x.run_id, 'period', r.period, 'run_status', r.status, 'pay_date', r.pay_date,
      'exit_date', x.exit_date, 'base_salary', x.base_salary, 'currency', x.currency,
      'daily_divisor', x.daily_divisor, 'daily_rate', x.daily_rate, 'leave_days', x.leave_days, 'leave_detail', x.leave_detail,
      'exit_reason_code', x.exit_reason_code, 'leave_method_used', x.leave_method_used,
      'leave_daily_amount', x.leave_daily_amount, 'leave_tenth_amount', x.leave_tenth_amount,
      'severance_base', x.severance_base, 'severance_years', x.severance_years, 'severance_detail', x.severance_detail,
      'severance_computed', x.severance_computed, 'severance_overridden', x.severance_overridden,
      'rules_reference', x.rules_reference,
      'leave_amount', x.leave_amount, 'severance_amount', x.severance_amount,
      'leave_variable_status', lv.status, 'severance_variable_status', sv.status,
      'reason', x.reason, 'status', x.status, 'prepared_at', x.prepared_at,
      'cancelled_at', x.cancelled_at, 'cancel_reason', x.cancel_reason
    ) ORDER BY x.prepared_at DESC), '[]'::jsonb) INTO _rows
  FROM public.hr_exit_settlements x
  JOIN public.employees e ON e.id = x.employee_id AND e.tenant_id = x.tenant_id
  JOIN public.payroll_runs r ON r.id = x.run_id AND r.tenant_id = x.tenant_id
  CROSS JOIN LATERAL (SELECT public.hr_employee_state_internal(x.employee_id, x.exit_date) AS state) st
  LEFT JOIN public.hr_movement_references jt ON jt.tenant_id = x.tenant_id AND jt.kind = 'job_title'
    AND jt.code = st.state ->> 'job_title'
  LEFT JOIN public.payroll_run_variables lv ON lv.id = x.leave_variable_id AND lv.tenant_id = x.tenant_id
  LEFT JOIN public.payroll_run_variables sv ON sv.id = x.severance_variable_id AND sv.tenant_id = x.tenant_id
  WHERE x.tenant_id = _tenant AND (_run IS NULL OR x.run_id = _run);
  RETURN _rows;
END $$;

-- Registre des congés : débit à la comptabilisation du dernier cycle, recrédit à sa contrepassation.
CREATE OR REPLACE FUNCTION qerp_module_internal.hr_exit_settlement_on_run_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _x record; _l jsonb; _sign integer; _source text;
BEGIN
  IF NEW.status = 'posted' AND OLD.status IS DISTINCT FROM 'posted' THEN
    _sign := -1; _source := 'exit_payout';
  ELSIF NEW.status = 'reversed' AND OLD.status = 'posted' THEN
    _sign := 1; _source := 'exit_payout_reversal';
  ELSE
    RETURN NEW;
  END IF;
  FOR _x IN SELECT x.* FROM public.hr_exit_settlements x
      JOIN public.payroll_run_variables v ON v.id = x.leave_variable_id AND v.tenant_id = x.tenant_id AND v.status = 'approved'
      WHERE x.tenant_id = NEW.tenant_id AND x.run_id = NEW.id AND x.status = 'prepared' LOOP
    FOR _l IN SELECT * FROM jsonb_array_elements(_x.leave_detail) LOOP
      CONTINUE WHEN COALESCE((_l ->> 'days')::numeric, 0) <= 0;
      INSERT INTO public.hr_leave_ledger (tenant_id, employee_id, type_id, entry_date, quantity, source, note, created_by, exit_settlement_id)
        VALUES (_x.tenant_id, _x.employee_id, (_l ->> 'type_id')::uuid, _x.exit_date, _sign * (_l ->> 'days')::numeric, _source,
          CASE WHEN _sign < 0 THEN 'Congés payés au solde de tout compte (cycle ' || NEW.period || ')'
               ELSE 'Contrepassation du cycle ' || NEW.period || ' : congés recrédités' END,
          auth.uid(), _x.id)
      ON CONFLICT DO NOTHING;
    END LOOP;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_hr_exit_settlement_on_run_status AFTER UPDATE OF status ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.hr_exit_settlement_on_run_status();

REVOKE ALL ON FUNCTION public.get_hr_exit_settings(), public.set_hr_exit_settings(jsonb), public.confirm_hr_exit_settings(),
  public.hr_exit_settlement_preview(uuid, uuid), public.prepare_hr_exit_settlement(uuid, uuid, numeric, text),
  public.cancel_hr_exit_settlement(uuid, text), public.list_hr_exit_settlements(uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_hr_exit_settings(), public.set_hr_exit_settings(jsonb), public.confirm_hr_exit_settings(),
  public.hr_exit_settlement_preview(uuid, uuid), public.prepare_hr_exit_settlement(uuid, uuid, numeric, text),
  public.cancel_hr_exit_settlement(uuid, text), public.list_hr_exit_settlements(uuid)
  TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.hr_exit_settlement_compute(uuid, uuid, uuid),
  qerp_module_internal.hr_exit_settlement_on_run_status() FROM PUBLIC, anon, authenticated, service_role;

SELECT public.install_tenant_isolation_triggers();
