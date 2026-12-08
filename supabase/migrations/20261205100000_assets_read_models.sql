-- V200 — Indicateurs, historique et projection : même moteur que la comptabilisation.
CREATE OR REPLACE VIEW public.asset_kpis_view WITH (security_invoker = true) AS
SELECT a.tenant_id,
       count(*) FILTER (WHERE a.status IN ('active', 'fully_depreciated')) AS active_count,
       count(*) FILTER (WHERE a.status = 'disposed') AS disposed_count,
       COALESCE(sum(a.acquisition_cost) FILTER (WHERE a.status IN ('active', 'fully_depreciated')), 0) AS gross_value,
       COALESCE(sum(a.accumulated_depreciation) FILTER (WHERE a.status IN ('active', 'fully_depreciated')), 0) AS accumulated,
       COALESCE(sum(a.net_book_value) FILTER (WHERE a.status IN ('active', 'fully_depreciated')), 0) AS net_book_value,
       COALESCE((SELECT sum(d.amount) FROM public.depreciation_entries d
                 WHERE d.tenant_id = a.tenant_id AND d.period_date >= date_trunc('year', CURRENT_DATE)::date
                   AND d.period_date <= CURRENT_DATE), 0) AS depreciation_ytd
  FROM public.assets a GROUP BY a.tenant_id;

CREATE OR REPLACE FUNCTION public.asset_depreciation_amount(_a public.assets, _period date, _until date DEFAULT NULL)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _s public.asset_settings := public.asset_setting(_a.tenant_id);
  _start date := date_trunc('month', _period)::date;
  _end date := (date_trunc('month', _period) + interval '1 month - 1 day')::date;
  _days numeric := extract(day FROM _end);
  _base numeric := _a.acquisition_cost - _a.salvage_value;
  _done numeric := _a.opening_accumulated + COALESCE((SELECT sum(e.amount) FROM public.depreciation_entries e WHERE e.asset_id = _a.id AND e.period_date < _start), 0);
  _left numeric := _base - _done;
  -- Une dotation rétroactive doit tenir compte des montants déjà comptabilisés après sa période.
  _available numeric := trunc(least(_left, _base - _a.accumulated_depreciation), 2);
  _elapsed int; _remaining int; _years numeric; _coef numeric; _monthly numeric; _share numeric := 1;
BEGIN
  IF _a.in_service_date IS NULL OR _a.in_service_date > COALESCE(_until, _end) OR _available <= 0 THEN RETURN 0; END IF;
  _elapsed := (extract(year FROM age(_start, date_trunc('month', _a.in_service_date))) * 12 + extract(month FROM age(_start, date_trunc('month', _a.in_service_date))))::int;
  IF _a.opening_date IS NOT NULL AND _period <= _a.opening_date THEN RETURN 0; END IF;
  _remaining := greatest(_a.useful_life_months - _elapsed, 1);
  IF _a.depreciation_method = 'declining_balance' THEN
    _years := _a.useful_life_months / 12.0;
    _coef := CASE WHEN _years <= 4 THEN _s.declining_coef_short WHEN _years <= 6 THEN _s.declining_coef_mid ELSE _s.declining_coef_long END;
    _monthly := greatest((_a.acquisition_cost - _done) * _coef / _years / 12, _left / _remaining);
  ELSE
    _monthly := _base / _a.useful_life_months;
  END IF;
  -- Prorata des jours : du jour de mise en service (premier mois, si paramétré) au jour de sortie.
  _share := ((COALESCE(_until, _end) - greatest(_start, CASE WHEN _s.first_month_prorata THEN _a.in_service_date ELSE _start END)) + 1) / _days;
  RETURN least(round(_monthly * _share, 2), _available);
END $$;

CREATE FUNCTION public.get_asset_depreciation_plan(_asset uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _a public.assets; _simulation public.assets;
  _result jsonb; _period date; _done numeric; _projected numeric := 0; _charge numeric;
  _forecast jsonb[] := '{}';
  _steps integer := 0;
BEGIN
  IF _tenant IS NULL OR public.can_access_alert_module('FixedAssets') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : consulter les immobilisations' USING ERRCODE = '42501';
  END IF;
  SELECT a.* INTO _a FROM public.assets a WHERE a.id = _asset AND a.tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Immobilisation inaccessible' USING ERRCODE = '42501'; END IF;
  IF _a.opening_accumulated > 0 AND _a.opening_date IS NULL THEN
    RAISE EXCEPTION 'Date d’arrêté de la reprise requise pour afficher le plan d’amortissement' USING ERRCODE = 'QG025';
  END IF;
  -- Les cumuls des écritures suivent l'ordre de comptabilisation, qui peut différer de l'ordre des mois.
  WITH monthly AS (
    SELECT date_trunc('month', e.period_date)::date AS period_date, sum(e.amount) AS charge
      FROM public.depreciation_entries e WHERE e.asset_id = _asset AND e.tenant_id = _tenant GROUP BY 1
  ), balances AS (
    SELECT m.period_date, m.charge, _a.opening_accumulated + sum(m.charge) OVER (ORDER BY m.period_date) AS accumulated
      FROM monthly m
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'period', to_char(b.period_date, 'YYYY-MM'), 'openingNBV', _a.acquisition_cost - b.accumulated + b.charge,
      'depreciationCharge', b.charge, 'accumulatedDep', b.accumulated,
      'closingNBV', _a.acquisition_cost - b.accumulated, 'origin', 'posted') ORDER BY b.period_date), '[]'::jsonb),
    _a.opening_accumulated + COALESCE(sum(b.charge), 0),
    greatest(date_trunc('month', _a.in_service_date)::date,
      (date_trunc('month', _a.opening_date) + interval '1 month')::date,
      (max(b.period_date) + interval '1 month')::date)
    INTO _result, _done, _period FROM balances b;
  IF _a.status = 'disposed' THEN RETURN _result; END IF;
  IF _a.useful_life_months > 12000 THEN
    RAISE EXCEPTION 'Durée trop grande pour afficher la projection' USING ERRCODE = 'QG025';
  END IF;
  _simulation := _a;
  _simulation.accumulated_depreciation := _done;
  IF _done < _a.acquisition_cost - _a.salvage_value AND _a.depreciation_method = 'straight_line'
     AND public.asset_depreciation_amount(_simulation, greatest(_period, (date_trunc('month', _a.in_service_date) + interval '1 month')::date)) = 0 THEN
    RAISE EXCEPTION 'La dotation linéaire d''un mois complet s''arrondit à zéro' USING ERRCODE = 'QG025';
  END IF;
  WHILE _done < _a.acquisition_cost - _a.salvage_value LOOP
    _steps := _steps + 1;
    -- Un montant mensuel arrondi à la baisse peut prolonger la projection au-delà de la durée nominale.
    IF _period IS NULL OR _steps > 24002 OR _a.acquisition_cost - _a.salvage_value - _done < 0.01 THEN
      RAISE EXCEPTION 'Projection non calculable avec les paramètres actuels' USING ERRCODE = 'QG025';
    END IF;
    -- Le helper lit les dotations réelles ; seule la partie projetée est ajoutée au cumul simulé.
    _simulation.opening_accumulated := _a.opening_accumulated + _projected;
    _charge := public.asset_depreciation_amount(_simulation, _period);
    _forecast := array_append(_forecast, jsonb_build_object(
      'period', to_char(_period, 'YYYY-MM'), 'openingNBV', _a.acquisition_cost - _done,
      'depreciationCharge', _charge, 'accumulatedDep', _done + _charge,
      'closingNBV', _a.acquisition_cost - _done - _charge, 'origin', 'forecast'));
    _done := _done + _charge; _projected := _projected + _charge;
    _simulation.accumulated_depreciation := _done;
    _period := (_period + interval '1 month')::date;
  END LOOP;
  RETURN _result || to_jsonb(_forecast);
END $$;
REVOKE ALL ON FUNCTION public.get_asset_depreciation_plan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_asset_depreciation_plan(uuid) TO authenticated;

CREATE FUNCTION public.get_asset_reporting(_from date, _to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _result jsonb;
BEGIN
  IF _tenant IS NULL OR public.can_access_alert_module('FixedAssets') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : consulter les immobilisations' USING ERRCODE = '42501';
  END IF;
  IF _from IS NULL OR _to IS NULL OR _from > _to OR _to > _from + interval '100 years' THEN
    RAISE EXCEPTION 'Période invalide (100 ans au maximum)' USING ERRCODE = 'QG025';
  END IF;
  WITH months AS (
    SELECT m::date AS period, (m + interval '1 month - 1 day')::date AS closing_date
      FROM generate_series(date_trunc('month', _from), date_trunc('month', _to), interval '1 month') m
  ), charges AS (
    SELECT date_trunc('month', d.period_date)::date AS period,
      sum(d.amount) FILTER (WHERE a.depreciation_method <> 'declining_balance') AS linear,
      sum(d.amount) FILTER (WHERE a.depreciation_method = 'declining_balance') AS declining,
      sum(d.amount) AS total
      FROM public.depreciation_entries d JOIN public.assets a ON a.id = d.asset_id AND a.tenant_id = d.tenant_id
     WHERE d.tenant_id = _tenant AND d.period_date BETWEEN _from AND _to GROUP BY 1
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'month', to_char(m.period, 'YYYY-MM'), 'linear', COALESCE(c.linear, 0),
      'declining', COALESCE(c.declining, 0), 'total', COALESCE(c.total, 0),
      'gross_value', s.gross,
      'accumulated', CASE WHEN s.unknown_history THEN NULL ELSE s.accumulated END,
      'net_book_value', CASE WHEN s.unknown_history THEN NULL ELSE s.gross - s.accumulated END
    ) ORDER BY m.period), '[]'::jsonb) INTO _result
    FROM months m LEFT JOIN charges c ON c.period = m.period
    CROSS JOIN LATERAL (
      SELECT COALESCE(sum(a.acquisition_cost), 0) AS gross,
        COALESCE(sum(a.opening_accumulated + COALESCE((
          SELECT sum(e.amount) FROM public.depreciation_entries e
           WHERE e.asset_id = a.id AND e.tenant_id = _tenant AND e.period_date <= m.closing_date
        ), 0)), 0) AS accumulated,
        COALESCE(bool_or(a.opening_accumulated > 0 AND (a.opening_date IS NULL OR a.opening_date > m.closing_date)), false) AS unknown_history
        FROM public.assets a WHERE a.tenant_id = _tenant AND a.acquisition_date <= m.closing_date
         AND (a.disposal_date IS NULL OR a.disposal_date > m.closing_date)
    ) s;
  RETURN _result;
END $$;
REVOKE ALL ON FUNCTION public.get_asset_reporting(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_asset_reporting(date, date) TO authenticated;
