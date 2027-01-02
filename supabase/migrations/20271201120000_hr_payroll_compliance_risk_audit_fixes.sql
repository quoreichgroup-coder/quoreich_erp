-- V810 — Audit de consolidation : RH, paie, conformité et risques.
--
-- 1. Régularisation : les variables des cycles déjà comptabilisés de la période sont reprises dans le recalcul (heures, avances, solde).
-- 2. Contrepassation : les temps transmis et le solde de tout compte du cycle sont libérés ; une régularisation approuvée la bloque.
-- 3. Prorata 30 jours : le 31 ne compte pas quand le salarié a déjà une présence dans le mois.
-- 4. Solde de tout compte : congés acquis le mois de sortie compris.
-- 5. Avances : salaire et situation du jour (mouvements approuvés), pas la fiche d'origine.
-- 6. Conformité et risques : un ancien test n'écrase pas l'état, les preuves ne se suppriment pas, cotations cohérentes.
-- 7. Journaux des rôles : écrits par les fonctions seulement, lus par droit du catalogue.

-- Remplacement contrôlé dans une grande fonction : le motif doit exister une fois et une seule.
CREATE FUNCTION pg_temp.v810_patch(_function regprocedure, _old text, _new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _def text := replace(pg_get_functiondef(_function), chr(13), '');
BEGIN
  _old := replace(_old, chr(13), '');
  IF (length(_def) - length(replace(_def, _old, ''))) / length(_old) <> 1 THEN
    RAISE EXCEPTION 'V810 : motif introuvable ou multiple dans %', _function;
  END IF;
  EXECUTE replace(_def, _old, replace(_new, chr(13), ''));
END $$;

-- ── 1. Régularisation ───────────────────────────────────────────────────────
SELECT pg_temp.v810_patch('public.payroll_generate_core(uuid)',
  $p$      WHERE v.tenant_id = _tenant AND v.run_id = _run_id AND v.employee_id = _employee.id
        AND v.status = 'approved' AND c.active$p$,
  $p$      WHERE v.tenant_id = _tenant AND v.employee_id = _employee.id AND v.status = 'approved'
        -- V810 : une régularisation recalcule le mois entier, donc aussi les variables déjà comptabilisées de la période.
        AND ((v.run_id = _run_id AND c.active) OR (_run.run_kind = 'regularization' AND v.run_id IN (
          SELECT p.id FROM public.payroll_runs p WHERE p.tenant_id = _tenant AND p.period = _run.period
            AND p.status = 'posted' AND p.id <> _run_id)))$p$);

SELECT pg_temp.v810_patch('qerp_module_internal.payroll_source_signature(uuid)',
  $p$WHERE v.tenant_id = _run.tenant_id AND v.run_id = _run.id AND v.status = 'approved' AND c.active$p$,
  $p$WHERE v.tenant_id = _run.tenant_id AND v.status = 'approved'
       AND ((v.run_id = _run.id AND c.active) OR (_run.run_kind = 'regularization' AND v.run_id IN (
         SELECT p.id FROM public.payroll_runs p WHERE p.tenant_id = _run.tenant_id AND p.period = _run.period
           AND p.status = 'posted' AND p.id <> _run.id)))$p$);

-- Brouillon de régularisation dont le cycle d'origine a été contrepassé : il se rattache au cycle refait de la période.
SELECT pg_temp.v810_patch('public.payroll_apply_regularization(uuid)',
  $p$  SELECT * INTO _run FROM public.payroll_runs WHERE id = _run_id;$p$,
  $p$  UPDATE public.payroll_runs r SET regularizes_run_id = n.id
    FROM public.payroll_runs n
   WHERE r.id = _run_id AND n.tenant_id = r.tenant_id AND n.period = r.period AND n.run_kind = 'regular' AND n.status = 'posted'
     AND n.id <> r.regularizes_run_id;
  SELECT * INTO _run FROM public.payroll_runs WHERE id = _run_id;$p$);

-- ── 2. Contrepassation ──────────────────────────────────────────────────────
SELECT pg_temp.v810_patch('qerp_module_internal.reverse_payroll_run(uuid,text,date)',
  $p$  IF _run.status <> 'posted' THEN RAISE EXCEPTION 'Seul un cycle comptabilisé se contrepasse' USING ERRCODE = 'QG028'; END IF;$p$,
  $p$  IF _run.status <> 'posted' THEN RAISE EXCEPTION 'Seul un cycle comptabilisé se contrepasse' USING ERRCODE = 'QG028'; END IF;
  IF EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.tenant_id = _tenant AND r.period = _run.period
             AND r.run_kind = 'regularization' AND r.status = 'approved') THEN
    RAISE EXCEPTION 'Une régularisation approuvée de la période % attend sa comptabilisation : la comptabiliser puis la contrepasser d''abord', _run.period
      USING ERRCODE = 'QG028';
  END IF;$p$);
SELECT pg_temp.v810_patch('qerp_module_internal.reverse_payroll_run(uuid,text,date)',
  $p$  RETURN _reversal;$p$,
  $p$  -- V810 : les temps transmis redeviennent à reprendre, sinon le cycle refait les oublie sans le dire.
  UPDATE public.hr_time_requests SET payroll_run_id = NULL, variable_id = NULL WHERE tenant_id = _tenant AND payroll_run_id = _run_id;
  RETURN _reversal;$p$);

SELECT pg_temp.v810_patch('qerp_module_internal.post_payroll_run(uuid)',
  $p$  IF _run.status<>'approved' THEN RAISE EXCEPTION 'Le cycle doit être approuvé avant comptabilisation' USING ERRCODE='QG028'; END IF;$p$,
  $p$  IF _run.status<>'approved' THEN RAISE EXCEPTION 'Le cycle doit être approuvé avant comptabilisation' USING ERRCODE='QG028'; END IF;
  IF _run.run_kind='regularization' THEN
    PERFORM 1 FROM public.payroll_runs o WHERE o.id=_run.regularizes_run_id AND o.status='posted' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Le cycle régularisé a été contrepassé : cette régularisation ne se comptabilise plus' USING ERRCODE='QG028'; END IF;
  END IF;$p$);

-- ── 3. Prorata 30 jours ─────────────────────────────────────────────────────
SELECT pg_temp.v810_patch('public.payroll_generate_core(uuid)',
  $p$        _weight := public.payroll_day_weight(_segment.segment_start, _segment.segment_end, _period_end, _rules ->> 'proration_method');$p$,
  $p$        _weight := public.payroll_day_weight(_segment.segment_start, _segment.segment_end, _period_end, _rules ->> 'proration_method');
        -- V810 : mois de 30 jours, un segment réduit au 31 ne pèse rien si le salarié a déjà une présence dans le mois.
        IF _rules ->> 'proration_method' = 'thirty_days' AND _days_present > 0 AND extract(day FROM _segment.segment_start) = 31 THEN
          _weight := 0;
        END IF;$p$);

-- ── 4. Solde de tout compte ─────────────────────────────────────────────────
-- Jours acquis par un salarié pour un mois : même règle que hr_leave_accrue_month.
CREATE FUNCTION qerp_module_internal.hr_leave_month_quantity(_type uuid, _employee uuid, _start date)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN p.days <= 0 THEN 0
              WHEN t.accrual_prorata THEN round(t.accrual_per_month * p.days / (m.last - _start + 1), 3)
              ELSE t.accrual_per_month END
    FROM public.hr_time_types t
    CROSS JOIN LATERAL (SELECT (_start + interval '1 month - 1 day')::date AS last) m
    CROSS JOIN LATERAL (SELECT public.hr_employee_presence_days(_employee, _start, m.last) AS days) p
   WHERE t.id = _type
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.hr_leave_month_quantity(uuid, uuid, date) FROM PUBLIC;

SELECT pg_temp.v810_patch('qerp_module_internal.hr_exit_settlement_compute(uuid,uuid,uuid)',
  $p$_ref_gross numeric; _accrued numeric;$p$, $p$_ref_gross numeric; _accrued numeric; _month_accrual numeric; _month_expected numeric;$p$);
SELECT pg_temp.v810_patch('qerp_module_internal.hr_exit_settlement_compute(uuid,uuid,uuid)',
  $p$SELECT h.id, h.code, h.label FROM public.hr_time_types h$p$,
  $p$SELECT h.id, h.code, h.label, h.active, h.tracks_balance, h.accrual_per_month, h.accrual_prorata, h.accrual_from FROM public.hr_time_types h$p$);
SELECT pg_temp.v810_patch('qerp_module_internal.hr_exit_settlement_compute(uuid,uuid,uuid)',
  $p$          AND l.entry_date <= COALESCE(_exit, _end);$p$,
  $p$          AND l.entry_date <= COALESCE(_exit, _end) AND NOT (l.source = 'accrual' AND l.period = _r.period);
      -- V810 : l'acquisition du mois de sortie est datée du dernier jour du mois, donc après la sortie ; elle est due quand même.
      -- Déjà inscrite : au plus la part du mois travaillé. Pas encore inscrite : calculée ici, inscrite à la comptabilisation.
      SELECT sum(l.quantity) INTO _month_accrual FROM public.hr_leave_ledger l
        WHERE l.tenant_id = _tenant AND l.employee_id = _employee AND l.type_id = _t.id
          AND l.source = 'accrual' AND l.period = _r.period;
      _month_expected := CASE WHEN _t.accrual_per_month IS NULL THEN 0
                              ELSE COALESCE(qerp_module_internal.hr_leave_month_quantity(_t.id, _employee, _start), 0) END;
      IF _month_accrual IS NOT NULL THEN
        _balance := _balance + CASE WHEN _t.accrual_prorata AND _month_expected > 0 THEN LEAST(_month_accrual, _month_expected) ELSE _month_accrual END;
      ELSIF _t.active AND _t.tracks_balance AND _month_expected > 0 THEN
        IF _t.accrual_from IS NULL THEN
          _issues := _issues || jsonb_build_object('code', 'exit_month_accrual_missing', 'blocking', false,
            'message', format('Acquisition de congés de %s non lancée pour « %s » : la lancer avant de préparer le solde', _r.period, _t.label));
        ELSIF _end >= _t.accrual_from THEN
          _balance := _balance + _month_expected;
        END IF;
      END IF;$p$);

-- Les mois échus sont d'abord acquis, comme à la lecture des soldes de congés.
SELECT pg_temp.v810_patch('public.prepare_hr_exit_settlement(uuid,uuid,numeric,text)',
  $p$  _p := qerp_module_internal.hr_exit_settlement_compute(_tenant, _employee, _run);$p$,
  $p$  PERFORM public.hr_leave_accrue_due(_tenant, auth.uid());
  _p := qerp_module_internal.hr_exit_settlement_compute(_tenant, _employee, _run);$p$);
CREATE OR REPLACE FUNCTION public.hr_exit_settlement_preview(_employee uuid, _run uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('HR');
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'create_payroll_run') OR NOT public.has_hr_perm(auth.uid(), 'view_sensitive') THEN
    RAISE EXCEPTION 'Droit de préparation de paie requis' USING ERRCODE = '42501';
  END IF;
  PERFORM public.hr_leave_accrue_due(_tenant, auth.uid());
  RETURN qerp_module_internal.hr_exit_settlement_compute(_tenant, _employee, _run);
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.hr_exit_settlement_on_run_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _x record; _l jsonb; _sign integer; _source text; _start date;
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
      -- V810 : l'acquisition automatique du mois de sortie, comptée dans le solde, entre au registre avant d'être payée.
      IF _sign < 0 THEN
        _start := to_date(NEW.period || '-01', 'YYYY-MM-DD');
        INSERT INTO public.hr_leave_ledger (tenant_id, employee_id, type_id, entry_date, quantity, source, period, note, created_by)
        SELECT _x.tenant_id, _x.employee_id, t.id, (_start + interval '1 month - 1 day')::date, q.days, 'accrual', NEW.period,
               'Acquisition ' || NEW.period || ' (mois de sortie)', auth.uid()
          FROM public.hr_time_types t
          CROSS JOIN LATERAL (SELECT qerp_module_internal.hr_leave_month_quantity(t.id, _x.employee_id, _start) AS days) q
         WHERE t.id = (_l ->> 'type_id')::uuid AND t.tenant_id = _x.tenant_id AND t.active AND t.tracks_balance
           AND t.accrual_from <= (_start + interval '1 month - 1 day')::date AND q.days > 0
        ON CONFLICT DO NOTHING;
      END IF;
      INSERT INTO public.hr_leave_ledger (tenant_id, employee_id, type_id, entry_date, quantity, source, note, created_by, exit_settlement_id)
      VALUES (_x.tenant_id, _x.employee_id, (_l ->> 'type_id')::uuid, _x.exit_date, _sign * (_l ->> 'days')::numeric, _source,
              CASE WHEN _sign < 0 THEN 'Congés payés au solde de tout compte (cycle ' || NEW.period || ')'
                   ELSE 'Contrepassation du cycle ' || NEW.period || ' : congés recrédités' END,
              auth.uid(), _x.id)
      ON CONFLICT DO NOTHING;
    END LOOP;
  END LOOP;
  -- V810 : le solde suit son cycle ; il se prépare à nouveau dans le cycle refait.
  IF _sign > 0 THEN
    UPDATE public.hr_exit_settlements SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(),
           cancel_reason = 'Cycle ' || NEW.period || ' contrepassé : ' || COALESCE(NULLIF(btrim(NEW.reversal_reason), ''), 'sans motif')
     WHERE tenant_id = NEW.tenant_id AND run_id = NEW.id AND status = 'prepared';
  END IF;
  RETURN NEW;
END $$;
-- Soldes restés bloqués par une contrepassation passée.
UPDATE public.hr_exit_settlements x SET status = 'cancelled', cancelled_at = now(), cancelled_by = r.reversed_by,
       cancel_reason = 'Cycle ' || r.period || ' contrepassé'
  FROM public.payroll_runs r WHERE r.id = x.run_id AND r.tenant_id = x.tenant_id AND r.status = 'reversed' AND x.status = 'prepared';

-- ── 5. Avances sur salaire ──────────────────────────────────────────────────
-- assert_payroll_salary_advance_cap : le salaire du jour vient des mouvements approuvés.
CREATE OR REPLACE FUNCTION public.assert_payroll_salary_advance_cap(_tenant uuid, _employee uuid, _amount numeric, _except uuid, _include_unpaid boolean)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _pct numeric; _base numeric; _cap numeric; _used numeric;
BEGIN
  SELECT max_pct_of_base INTO _pct FROM public.payroll_salary_advance_limits WHERE tenant_id=_tenant;
  IF _pct IS NULL THEN RETURN; END IF;
  SELECT NULLIF(public.hr_employee_state_internal(e.id,CURRENT_DATE)->>'base_salary','')::numeric INTO _base
    FROM public.employees e WHERE e.id=_employee AND e.tenant_id=_tenant;
  IF COALESCE(_base,0)<=0 THEN
    RAISE EXCEPTION 'Plafond des avances : salaire de base du salarié non renseigné' USING ERRCODE='QG028';
  END IF;
  _cap:=round(_base*_pct/100,2);
  _used:=public.payroll_salary_advance_exposure(_tenant,_employee,_except,_include_unpaid);
  IF _used+_amount>_cap THEN
    RAISE EXCEPTION 'Plafond des avances dépassé : % % du salaire de base = %, encours %, disponible %',
      _pct,'%',_cap,_used,GREATEST(_cap-_used,0) USING ERRCODE='QG028';
  END IF;
END $function$;
-- request_payroll_salary_advance : la situation du jour vient des mouvements approuvés.
CREATE OR REPLACE FUNCTION public.request_payroll_salary_advance(_employee uuid, _amount numeric, _purpose text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  SELECT first_name||' '||last_name INTO _who FROM public.employees WHERE id=_employee AND tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND OR (SELECT s->>'status' IS DISTINCT FROM 'active' OR NULLIF(s->>'end_date','')::date<CURRENT_DATE
                   FROM public.hr_employee_state_internal(_employee,CURRENT_DATE) s) THEN RAISE EXCEPTION 'Salarié actif introuvable dans la société' USING ERRCODE='QG027'; END IF;
  -- Le verrou du salarié sérialise deux demandes simultanées face au plafond.
  PERFORM public.assert_payroll_salary_advance_cap(_tenant,_employee,_amount,NULL,true);
  INSERT INTO public.ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency)
    SELECT _tenant,'payroll_salary_advance','AVP-','AVP-YYYY-####',1,'yearly'
    WHERE NOT EXISTS(SELECT 1 FROM public.ar_numbering_series WHERE tenant_id=_tenant AND doc_type='payroll_salary_advance');
  _number:=public.next_document_number(_tenant,'payroll_salary_advance',CURRENT_DATE);
  INSERT INTO public.payroll_salary_advances(id,tenant_id,request_number,employee_id,amount,purpose,requested_by)
    VALUES(_id,_tenant,_number,_employee,_amount,btrim(_purpose),auth.uid());
  RETURN _id;
END $function$;
-- payroll_close_issues : NO_RUN compte les salariés présents dans le mois, mouvements compris.
CREATE OR REPLACE FUNCTION qerp_module_internal.payroll_close_issues(_tenant uuid, _period text)
 RETURNS TABLE(code text, issues bigint, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _from date := to_date(_period || '-01', 'YYYY-MM-DD');
  _to date := (to_date(_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  _n bigint; _m bigint; _amount numeric;
BEGIN
  -- Cycles de la période encore en brouillon ou approuvés : leur charge n'est pas au grand livre.
  SELECT count(*) INTO _n FROM public.payroll_runs r
   WHERE r.tenant_id = _tenant AND r.period = _period AND r.status IN ('draft', 'approved');
  RETURN QUERY SELECT 'UNPOSTED_RUN'::text, _n,
    CASE WHEN _n > 0 THEN format('%s cycle(s) de paie de %s non comptabilisé(s)', _n, _period) END;
  -- Aucun cycle pour la période (un cycle en cours est déjà compté ci-dessus) alors que des salariés actifs étaient en poste.
  SELECT count(*) INTO _n FROM public.employees e
   WHERE e.tenant_id = _tenant AND public.hr_employee_presence_days(e.id, _from, _to) > 0;
  SELECT count(*) INTO _m FROM public.payroll_runs r
   WHERE r.tenant_id = _tenant AND r.period = _period AND r.status IN ('draft', 'approved', 'posted');
  -- Seulement si la société tenait déjà sa paie ici à cette période : un mois antérieur à la première paie
  -- saisie ne manque de rien (les salariés sont comptés tels qu'ils sont aujourd'hui).
  IF NOT EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.tenant_id = _tenant AND r.period <= _period) THEN _n := 0; END IF;
  RETURN QUERY SELECT 'NO_RUN'::text, CASE WHEN _n > 0 AND _m = 0 THEN 1::bigint ELSE 0::bigint END,
    CASE WHEN _n > 0 AND _m = 0 THEN format('aucun cycle de paie pour %s alors que %s salarié(s) sont actifs', _period, _n) END;
  -- Net comptabilisé de la période non encore payé : à connaître, jamais bloquant (les salaires se paient souvent le mois suivant).
  SELECT COALESCE(SUM(x.due) FILTER (WHERE x.due > 0), 0), count(*) FILTER (WHERE x.due > 0) INTO _amount, _n FROM (
    SELECT (SELECT COALESCE(SUM(pl.net), 0) FROM public.payroll_lines pl WHERE pl.run_id = r.id)
         - (SELECT COALESCE(SUM(l.amount + l.recovery_amount), 0) FROM public.payroll_payment_lines l WHERE l.run_id = r.id AND l.status = 'paid') AS due
      FROM public.payroll_runs r
     WHERE r.tenant_id = _tenant AND r.period = _period AND r.status = 'posted') x;
  RETURN QUERY SELECT 'UNPAID_NET'::text, _n,
    CASE WHEN _n > 0 THEN format('%s de net à payer non encore réglé sur %s cycle(s)', round(_amount, 2), _n) END;
END $function$;

-- list_payroll_register : message sans caractère abîmé.
CREATE OR REPLACE FUNCTION public.list_payroll_register(_from text, _to text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _tenant uuid := qerp_module_internal.payroll_read_tenant();
  _sensitive boolean := public.has_hr_perm(auth.uid(),'view_sensitive');
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('HR');
  IF _from IS NULL OR _to IS NULL OR _from !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      OR _to !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR _from>_to THEN
    RAISE EXCEPTION 'Période de rapport invalide' USING ERRCODE='22023';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(v)-'line_id' ORDER BY v.period,v.matricule,v.line_id) FROM (
    SELECT l.id AS line_id,l.tenant_id,r.period,r.status,
      CASE WHEN to_jsonb(l) ? 'employee_snapshot' THEN to_jsonb(l)->'employee_snapshot'->>'matricule' ELSE e.matricule END AS matricule,
      COALESCE(l.department_snapshot,e.department) AS department,
      CASE WHEN _sensitive THEN l.gross END AS gross,CASE WHEN _sensitive THEN l.net END AS net
    FROM public.payroll_lines l
    JOIN public.payroll_runs r ON r.id=l.run_id AND r.tenant_id=_tenant
    JOIN public.employees e ON e.id=l.employee_id AND e.tenant_id=_tenant
    WHERE l.tenant_id=_tenant AND r.status='posted' AND r.period BETWEEN _from AND _to
  ) v),'[]'::jsonb);
END $function$;

-- ── 6. Conformité et risques ────────────────────────────────────────────────
-- compliance_record_test : seul le test le plus récent fixe l’état du contrôle.
CREATE OR REPLACE FUNCTION qerp_module_internal.compliance_record_test(_control uuid, _date date, _result text, _findings integer DEFAULT 0, _notes text DEFAULT NULL::text, _issue_title text DEFAULT NULL::text, _issue_severity text DEFAULT 'medium'::text, _issue_due date DEFAULT NULL::date, _issue_owner text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _c public.compliance_controls%ROWTYPE; _id uuid;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'compliance.test') THEN RAISE EXCEPTION 'Droit insuffisant : « compliance.test » requis' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _c FROM public.compliance_controls WHERE id = _control AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contrôle introuvable dans la société active' USING ERRCODE = 'QG029'; END IF;
  IF NOT _c.is_active THEN RAISE EXCEPTION 'Contrôle inactif' USING ERRCODE = 'QG029'; END IF;
  IF _result NOT IN ('pass', 'partial', 'fail', 'not_applicable') THEN RAISE EXCEPTION 'Résultat inconnu : %', _result USING ERRCODE = 'QG029'; END IF;
  IF _date > CURRENT_DATE THEN RAISE EXCEPTION 'Un test ne se date pas dans le futur' USING ERRCODE = 'QG029'; END IF;
  IF _result IN ('partial', 'fail') AND btrim(COALESCE(_notes, '')) = '' THEN
    RAISE EXCEPTION 'Décrire les anomalies d''un test non concluant' USING ERRCODE = 'QG029';
  END IF;
  INSERT INTO public.compliance_test_logs (tenant_id, control_id, test_date, tester, result, findings, notes, tested_by)
  VALUES (_tenant, _control, _date, COALESCE((SELECT full_name FROM public.profiles WHERE id = auth.uid()), ''), _result, GREATEST(COALESCE(_findings, 0), 0),
          NULLIF(btrim(_notes), ''), auth.uid())
  RETURNING id INTO _id;
  PERFORM set_config('qerp.compliance_system', 'on', true);
  UPDATE public.compliance_controls SET
    status = CASE _result WHEN 'pass' THEN 'effective' WHEN 'partial' THEN 'partially_effective' WHEN 'fail' THEN 'deficient' ELSE 'not_applicable' END,
    last_tested_at = _date::timestamptz,
    next_review_at = CASE frequency WHEN 'monthly' THEN _date + interval '1 month' WHEN 'quarterly' THEN _date + interval '3 months'
                       WHEN 'semiannual' THEN _date + interval '6 months' WHEN 'annual' THEN _date + interval '1 year' ELSE next_review_at END
   WHERE id = _control AND (last_tested_at IS NULL OR _date >= last_tested_at::date); -- V810 : un test plus ancien reste à l'historique
  PERFORM set_config('qerp.compliance_system', 'off', true);
  IF btrim(COALESCE(_issue_title, '')) <> '' THEN
    INSERT INTO public.compliance_issues (tenant_id, control_id, test_id, title, description, severity, owner, due_date, raised_by)
    VALUES (_tenant, _control, _id, btrim(_issue_title), NULLIF(btrim(_notes), ''), COALESCE(_issue_severity, 'medium'), NULLIF(btrim(_issue_owner), ''), _issue_due, auth.uid());
  END IF;
  RETURN _id;
END $function$;

-- risk_assess : résiduel complet ou absent, cotation dans l’échelle.
CREATE OR REPLACE FUNCTION qerp_module_internal.risk_assess(_risk uuid, _likelihood integer, _impact integer, _residual_likelihood integer, _residual_impact integer, _notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _r public.risk_register%ROWTYPE; _s public.risk_settings; _id uuid;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'risks.assess') THEN RAISE EXCEPTION 'Droit insuffisant : « risks.assess » requis' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _r FROM public.risk_register WHERE id = _risk AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Risque introuvable dans la société active' USING ERRCODE = 'QG029'; END IF;
  IF _r.status = 'closed' THEN RAISE EXCEPTION 'Risque clôturé : le rouvrir avant de l''évaluer' USING ERRCODE = 'QG029'; END IF;
  _s := public.risk_setting(_tenant);
  IF (_residual_likelihood IS NULL) <> (_residual_impact IS NULL) THEN
    RAISE EXCEPTION 'Risque résiduel : indiquer la probabilité et l''impact, ou aucun des deux' USING ERRCODE = 'QG029';
  END IF;
  -- guard_risk ne contrôle que les cotations qui changent : une évaluation, elle, se donne toujours dans l'échelle.
  IF _likelihood NOT BETWEEN 1 AND _s.scale_max OR _impact NOT BETWEEN 1 AND _s.scale_max
     OR _residual_likelihood NOT BETWEEN 1 AND _s.scale_max OR _residual_impact NOT BETWEEN 1 AND _s.scale_max THEN
    RAISE EXCEPTION 'Cotation hors de l''échelle de la société (1 à %)', _s.scale_max USING ERRCODE = 'QG029';
  END IF;
  IF _residual_likelihood IS NOT NULL AND _residual_impact IS NOT NULL AND _residual_likelihood * _residual_impact > _likelihood * _impact THEN
    RAISE EXCEPTION 'Le risque résiduel ne dépasse pas le risque inhérent' USING ERRCODE = 'QG029';
  END IF;
  INSERT INTO public.risk_assessments (tenant_id, risk_id, assessment_date, assessor, likelihood, impact, residual_likelihood, residual_impact, notes, assessed_by)
  VALUES (_tenant, _risk, CURRENT_DATE, COALESCE((SELECT full_name FROM public.profiles WHERE id = auth.uid()), ''), _likelihood, _impact,
          _residual_likelihood, _residual_impact, NULLIF(btrim(_notes), ''), auth.uid())
  RETURNING id INTO _id;
  PERFORM set_config('qerp.risk_system', 'on', true);
  UPDATE public.risk_register SET likelihood = _likelihood, impact = _impact, residual_likelihood = _residual_likelihood, residual_impact = _residual_impact,
         last_assessed_at = now(), status = CASE WHEN status = 'identified' THEN 'assessed' ELSE status END,
         review_date = CASE WHEN _s.review_days IS NOT NULL THEN CURRENT_DATE + _s.review_days ELSE review_date END
   WHERE id = _risk;
  PERFORM set_config('qerp.risk_system', 'off', true);
  RETURN _id;
END $function$;

-- L'échelle ne se vérifie que lorsqu'une cotation est donnée ou change : la réduire ne bloque plus les risques déjà cotés.
-- guard_risk : l’échelle se vérifie quand une cotation est donnée ou change.
CREATE OR REPLACE FUNCTION public.guard_risk()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _max integer := (public.risk_setting(NEW.tenant_id)).scale_max;
BEGIN
  IF (TG_OP = 'INSERT' OR (NEW.likelihood, NEW.impact, NEW.residual_likelihood, NEW.residual_impact)
        IS DISTINCT FROM (OLD.likelihood, OLD.impact, OLD.residual_likelihood, OLD.residual_impact))
     AND (NEW.likelihood NOT BETWEEN 1 AND _max OR NEW.impact NOT BETWEEN 1 AND _max
     OR (NEW.residual_likelihood IS NOT NULL AND NEW.residual_likelihood NOT BETWEEN 1 AND _max)
     OR (NEW.residual_impact IS NOT NULL AND NEW.residual_impact NOT BETWEEN 1 AND _max)) THEN
    RAISE EXCEPTION 'Cotation hors de l''échelle de la société (1 à %)', _max USING ERRCODE = 'QG029';
  END IF;
  IF current_user IN ('authenticated', 'anon', 'qerp_api') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.created_by := auth.uid(); NEW.status := 'identified'; NEW.residual_likelihood := NULL; NEW.residual_impact := NULL; NEW.last_assessed_at := NULL;
    ELSIF current_setting('qerp.risk_system', true) IS DISTINCT FROM 'on' AND (
          NEW.likelihood IS DISTINCT FROM OLD.likelihood OR NEW.impact IS DISTINCT FROM OLD.impact
       OR NEW.residual_likelihood IS DISTINCT FROM OLD.residual_likelihood OR NEW.residual_impact IS DISTINCT FROM OLD.residual_impact
       OR NEW.status IS DISTINCT FROM OLD.status OR NEW.last_assessed_at IS DISTINCT FROM OLD.last_assessed_at
       OR NEW.risk_code IS DISTINCT FROM OLD.risk_code OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) THEN
      RAISE EXCEPTION 'Cotation et statut d''un risque changent par « Évaluer » et « Changer le statut » (historique tracé) ; le code ne change pas'
        USING ERRCODE = 'QG029';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;

CREATE FUNCTION qerp_module_internal.guard_grc_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN RETURN OLD; END IF;
  IF TG_TABLE_NAME = 'risk_register' THEN
    IF EXISTS (SELECT 1 FROM public.risk_assessments a WHERE a.risk_id = OLD.id)
       OR EXISTS (SELECT 1 FROM public.risk_actions a WHERE a.risk_id = OLD.id) THEN
      RAISE EXCEPTION 'Ce risque a des évaluations ou des actions : le clôturer au lieu de le supprimer' USING ERRCODE = 'QG029';
    END IF;
  ELSIF TG_TABLE_NAME = 'compliance_controls' THEN
    IF EXISTS (SELECT 1 FROM public.compliance_test_logs l WHERE l.control_id = OLD.id)
       OR EXISTS (SELECT 1 FROM public.compliance_issues i WHERE i.control_id = OLD.id) THEN
      RAISE EXCEPTION 'Ce contrôle a des tests ou des constats : le désactiver au lieu de le supprimer' USING ERRCODE = 'QG029';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.compliance_controls c WHERE c.framework_id = OLD.id
                AND (EXISTS (SELECT 1 FROM public.compliance_test_logs l WHERE l.control_id = c.id)
                  OR EXISTS (SELECT 1 FROM public.compliance_issues i WHERE i.control_id = c.id))) THEN
    RAISE EXCEPTION 'Ce référentiel a des contrôles testés ou des constats : désactiver ses contrôles au lieu de le supprimer' USING ERRCODE = 'QG029';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER trg_guard_grc_evidence BEFORE DELETE ON public.risk_register FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_grc_evidence();
CREATE TRIGGER trg_guard_grc_evidence BEFORE DELETE ON public.compliance_controls FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_grc_evidence();
CREATE TRIGGER trg_guard_grc_evidence BEFORE DELETE ON public.compliance_frameworks FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_grc_evidence();
REVOKE ALL ON FUNCTION qerp_module_internal.guard_grc_evidence() FROM PUBLIC, anon, authenticated;

-- ── 7. Journaux des rôles ───────────────────────────────────────────────────
DROP POLICY "hr_role_audit admin insert" ON public.hr_role_audit;
DROP POLICY hr_role_audit_admin_insert ON public.hr_role_audit;
DROP POLICY risk_audit_admin_select ON public.risk_role_audit; -- doublon de tenant_risk_audit_select
REVOKE INSERT, UPDATE, DELETE ON public.hr_role_audit, public.risk_role_audit, public.compliance_role_audit FROM authenticated;
ALTER POLICY "hr_role_audit tenant read" ON public.hr_role_audit
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'hr.audit_payroll')));
ALTER POLICY tenant_risk_audit_select ON public.risk_role_audit
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'risks.settings')));
ALTER POLICY tenant_compliance_audit_select ON public.compliance_role_audit
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'compliance.settings')));
