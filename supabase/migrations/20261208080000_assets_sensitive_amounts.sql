-- V206 — Les droits d'opération ne donnent pas implicitement accès aux montants.
-- Adaptation des workflows ERPNext : droits dédiés et rapports/lectures sécurisés,
-- tout en conservant les vues de registre non financières pour les utilisateurs autorisés.

INSERT INTO public.erp_permission_catalog (code, module, action, label) VALUES
  ('assets.view_sensitive', 'assets', 'view_sensitive', 'Consulter les montants des immobilisations')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.erp_system_role_permissions (role_code, permission_code)
SELECT v.role_code, 'assets.view_sensitive'
FROM (VALUES ('admin'), ('accountant'), ('asset_admin'), ('asset_accountant')) AS v(role_code)
WHERE EXISTS (SELECT 1 FROM public.erp_system_roles r WHERE r.code = v.role_code)
ON CONFLICT DO NOTHING;

SELECT set_config('qerp.system_roles_seed', 'on', true) IS NOT NULL AS alimentation;
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, 'assets.view_sensitive'
FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code = r.code
WHERE r.is_system AND p.permission_code = 'assets.view_sensitive'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true) IS NOT NULL AS fin_alimentation;

-- Les tables financières ne sont plus lisibles directement, y compris par un membre
-- de authenticated ayant uniquement assets.manage/depreciate/dispose.
DROP POLICY IF EXISTS "Lecture société" ON public.assets;
DROP POLICY IF EXISTS "Gestion habilitée" ON public.assets;
CREATE POLICY "Lecture montants habilitée" ON public.assets FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.view_sensitive'));
CREATE POLICY "Création habilitée" ON public.assets FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.manage'));
CREATE POLICY "Modification habilitée" ON public.assets FOR UPDATE TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.manage'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.manage'));
CREATE POLICY "Suppression habilitée" ON public.assets FOR DELETE TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.manage'));

DROP POLICY IF EXISTS "Lecture société" ON public.depreciation_entries;
CREATE POLICY "Lecture montants habilitée" ON public.depreciation_entries FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.view_sensitive'));
DROP POLICY IF EXISTS "Lecture société" ON public.depreciation_runs;
CREATE POLICY "Lecture montants habilitée" ON public.depreciation_runs FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.view_sensitive'));
DROP POLICY IF EXISTS "Lecture société" ON public.asset_disposals;
CREATE POLICY "Lecture montants habilitée" ON public.asset_disposals FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.view_sensitive'));

REVOKE SELECT ON public.assets, public.depreciation_entries, public.depreciation_runs, public.asset_disposals FROM PUBLIC, anon, authenticated;
-- The acquisition audit retains the original cost, including after cancellation.
CREATE POLICY asset_acquisition_amounts_read ON public.asset_acquisition_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.has_permission(auth.uid(), 'assets.view_sensitive'));

CREATE OR REPLACE VIEW public.asset_read_view WITH (security_barrier = true, security_invoker = false) AS
SELECT a.id, a.tenant_id, a.asset_code, a.name, a.category_id,
       CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('name', c.name) END AS category,
       a.acquisition_date,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.acquisition_cost END AS acquisition_cost,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.accumulated_depreciation END AS accumulated_depreciation,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.net_book_value END AS net_book_value,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.salvage_value END AS salvage_value,
       a.useful_life_months, a.depreciation_method, a.status, a.in_service_date,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.opening_accumulated END AS opening_accumulated,
       a.opening_date, a.location, a.assigned_to, a.warranty_expiry, a.next_maintenance,
       a.source_ap_invoice_line_id, a.source_ap_journal_entry_id,
       public.asset_source_posting(a) AS source_posting
  FROM public.assets a LEFT JOIN public.asset_categories c ON c.id = a.category_id AND c.tenant_id = a.tenant_id
 WHERE a.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('FixedAssets') IS TRUE;

CREATE OR REPLACE VIEW public.fixed_assets_register_view WITH (security_barrier = true, security_invoker = false) AS
SELECT a.tenant_id, a.id AS asset_id, a.asset_code, a.name, c.name AS category_name, a.acquisition_date,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.acquisition_cost END AS acquisition_cost,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.accumulated_depreciation END AS accumulated_depreciation,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.net_book_value END AS net_book_value,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN a.salvage_value END AS salvage_value,
       a.depreciation_method, a.useful_life_months, a.status, a.location, a.assigned_to
  FROM public.assets a LEFT JOIN public.asset_categories c ON c.id = a.category_id AND c.tenant_id = a.tenant_id
 WHERE a.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('FixedAssets') IS TRUE;

CREATE OR REPLACE VIEW public.asset_kpis_view WITH (security_barrier = true, security_invoker = false) AS
SELECT a.tenant_id,
       count(*) FILTER (WHERE a.status IN ('active', 'fully_depreciated')) AS active_count,
       count(*) FILTER (WHERE a.status = 'disposed') AS disposed_count,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN
         COALESCE(sum(a.acquisition_cost) FILTER (WHERE a.status IN ('active', 'fully_depreciated')), 0) END AS gross_value,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN
         COALESCE(sum(a.accumulated_depreciation) FILTER (WHERE a.status IN ('active', 'fully_depreciated')), 0) END AS accumulated,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN
         COALESCE(sum(a.net_book_value) FILTER (WHERE a.status IN ('active', 'fully_depreciated')), 0) END AS net_book_value,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN
         COALESCE((SELECT sum(d.amount) FROM public.depreciation_entries d
                    WHERE d.tenant_id = a.tenant_id AND d.period_date >= date_trunc('year', CURRENT_DATE)::date
                      AND d.period_date <= CURRENT_DATE), 0) END AS depreciation_ytd
  FROM public.assets a WHERE a.tenant_id = public.get_user_tenant_id(auth.uid())
    AND public.company_module_active('FixedAssets') IS TRUE GROUP BY a.tenant_id;

CREATE OR REPLACE VIEW public.asset_depreciation_entries_read_view WITH (security_barrier = true, security_invoker = false) AS
SELECT d.id, d.tenant_id, d.asset_id, d.period_date,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN d.amount END AS amount,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN d.accumulated END AS accumulated,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN d.net_book_value END AS net_book_value,
       d.kind, d.journal_entry_id,
       jsonb_build_object('name', a.name, 'asset_code', a.asset_code, 'depreciation_method', a.depreciation_method) AS asset,
       CASE WHEN j.id IS NULL THEN NULL ELSE jsonb_build_object('piece_number', j.piece_number, 'status', j.status) END AS entry
  FROM public.depreciation_entries d JOIN public.assets a ON a.id = d.asset_id AND a.tenant_id = d.tenant_id
  LEFT JOIN public.journal_entries j ON j.id = d.journal_entry_id AND j.tenant_id = d.tenant_id
 WHERE d.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('FixedAssets') IS TRUE;

CREATE OR REPLACE VIEW public.asset_disposals_read_view WITH (security_barrier = true, security_invoker = false) AS
SELECT d.id, d.tenant_id, d.asset_id, d.disposal_date, d.disposal_type,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN d.sale_price END AS sale_price,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN d.net_book_value_at_disposal END AS net_book_value_at_disposal,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN d.gain_loss END AS gain_loss,
       d.notes, d.journal_entry_id, d.created_by, d.created_at,
       CASE WHEN j.id IS NULL THEN NULL ELSE jsonb_build_object('piece_number', j.piece_number, 'status', j.status) END AS entry
  FROM public.asset_disposals d LEFT JOIN public.journal_entries j ON j.id = d.journal_entry_id AND j.tenant_id = d.tenant_id
 WHERE d.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('FixedAssets') IS TRUE;

CREATE OR REPLACE VIEW public.asset_depreciation_runs_read_view WITH (security_barrier = true, security_invoker = false) AS
SELECT r.id, r.tenant_id, r.period, r.journal_entry_id, r.assets_count,
       CASE WHEN public.has_permission(auth.uid(), 'assets.view_sensitive') THEN r.total END AS total,
       r.status, r.reversal_reason, r.created_by, r.created_at
  FROM public.depreciation_runs r WHERE r.tenant_id = public.get_user_tenant_id(auth.uid())
    AND public.company_module_active('FixedAssets') IS TRUE;

GRANT SELECT ON public.asset_read_view, public.fixed_assets_register_view, public.asset_kpis_view,
  public.asset_depreciation_entries_read_view, public.asset_disposals_read_view,
  public.asset_depreciation_runs_read_view TO authenticated;

-- L'API de création ne peut plus utiliser INSERT ... RETURNING * sur la table brute.
CREATE FUNCTION public.create_asset(_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _id uuid; _code text; _life integer;
BEGIN
  IF _tenant IS NULL OR public.company_module_active('FixedAssets') IS NOT TRUE
     OR public.has_permission(auth.uid(), 'assets.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : gérer les immobilisations' USING ERRCODE = '42501';
  END IF;
  IF _input IS NULL OR jsonb_typeof(_input) <> 'object' THEN RAISE EXCEPTION 'Fiche d’immobilisation invalide' USING ERRCODE = 'QG025'; END IF;
  _life := NULLIF(_input->>'useful_life_months', '')::integer;
  IF _life IS NULL THEN
    SELECT c.useful_life_years * 12 INTO _life FROM public.asset_categories c
    WHERE c.id = NULLIF(_input->>'category_id', '')::uuid AND c.tenant_id = _tenant;
    _life := COALESCE(_life, 60);
  END IF;
  -- guard_asset treats the definer as an owner: enforce its creation invariants here.
  IF NULLIF(_input->>'acquisition_cost', '')::numeric IS NULL OR (_input->>'acquisition_cost')::numeric <= 0
     OR COALESCE(NULLIF(_input->>'salvage_value', '')::numeric, 0) < 0
     OR COALESCE(NULLIF(_input->>'salvage_value', '')::numeric, 0) >= (_input->>'acquisition_cost')::numeric
     OR COALESCE(NULLIF(_input->>'opening_accumulated', '')::numeric, 0) < 0
     OR COALESCE(NULLIF(_input->>'opening_accumulated', '')::numeric, 0) > (_input->>'acquisition_cost')::numeric - COALESCE(NULLIF(_input->>'salvage_value', '')::numeric, 0)
     OR _life <= 0 THEN
    RAISE EXCEPTION 'Coût, valeur résiduelle, cumul ou durée invalides' USING ERRCODE = 'QG025';
  END IF;
  INSERT INTO public.assets (tenant_id, asset_code, name, category_id, acquisition_date, acquisition_cost, salvage_value,
    useful_life_months, depreciation_method, location, in_service_date, opening_accumulated, opening_date,
    warranty_expiry, next_maintenance, created_by, accumulated_depreciation, status)
  VALUES (_tenant, COALESCE(_input->>'asset_code', ''), btrim(COALESCE(_input->>'name', '')),
    NULLIF(_input->>'category_id', '')::uuid, NULLIF(_input->>'acquisition_date', '')::date,
    NULLIF(_input->>'acquisition_cost', '')::numeric, COALESCE(NULLIF(_input->>'salvage_value', '')::numeric, 0),
    _life,
    NULLIF(_input->>'depreciation_method', ''), NULLIF(btrim(_input->>'location'), ''),
    COALESCE(NULLIF(_input->>'in_service_date', '')::date, NULLIF(_input->>'acquisition_date', '')::date), COALESCE(NULLIF(_input->>'opening_accumulated', '')::numeric, 0),
    NULLIF(_input->>'opening_date', '')::date, NULLIF(_input->>'warranty_expiry', '')::date,
    NULLIF(_input->>'next_maintenance', '')::date, auth.uid(), COALESCE(NULLIF(_input->>'opening_accumulated', '')::numeric, 0), 'active')
  RETURNING id, asset_code INTO _id, _code;
  RETURN jsonb_build_object('id', _id, 'asset_code', _code);
END $$;
REVOKE ALL ON FUNCTION public.create_asset(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_asset(jsonb) TO authenticated;

-- Les fonctions comptables historiques restent appelables, mais leurs retours sont expurgés.
ALTER FUNCTION public.get_asset_depreciation_plan(uuid) RENAME TO get_asset_depreciation_plan_internal;
REVOKE ALL ON FUNCTION public.get_asset_depreciation_plan_internal(uuid) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.get_asset_depreciation_plan(_asset uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE _result jsonb; _can_view boolean := public.has_permission(auth.uid(), 'assets.view_sensitive');
BEGIN
  _result := public.get_asset_depreciation_plan_internal(_asset);
  IF NOT _can_view THEN
    SELECT COALESCE(jsonb_agg(v.row || jsonb_build_object('openingNBV', NULL, 'depreciationCharge', NULL,
      'accumulatedDep', NULL, 'closingNBV', NULL) ORDER BY v.ordinality), '[]'::jsonb)
      INTO _result FROM jsonb_array_elements(_result) WITH ORDINALITY AS v(row, ordinality);
  END IF;
  RETURN _result;
END $$;
REVOKE ALL ON FUNCTION public.get_asset_depreciation_plan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_asset_depreciation_plan(uuid) TO authenticated;

ALTER FUNCTION public.get_asset_reporting(date, date) RENAME TO get_asset_reporting_internal;
REVOKE ALL ON FUNCTION public.get_asset_reporting_internal(date, date) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.get_asset_reporting(_from date, _to date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE _result jsonb; _can_view boolean := public.has_permission(auth.uid(), 'assets.view_sensitive');
BEGIN
  _result := public.get_asset_reporting_internal(_from, _to);
  IF NOT _can_view THEN
    SELECT COALESCE(jsonb_agg(v.row || jsonb_build_object('linear', NULL, 'declining', NULL, 'total', NULL,
      'gross_value', NULL, 'accumulated', NULL, 'net_book_value', NULL) ORDER BY v.ordinality), '[]'::jsonb)
      INTO _result FROM jsonb_array_elements(_result) WITH ORDINALITY AS v(row, ordinality);
  END IF;
  RETURN _result;
END $$;
REVOKE ALL ON FUNCTION public.get_asset_reporting(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_asset_reporting(date, date) TO authenticated;

ALTER FUNCTION public.run_depreciation(text) RENAME TO run_depreciation_internal;
REVOKE ALL ON FUNCTION public.run_depreciation_internal(text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.run_depreciation(_period text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE _result jsonb;
BEGIN
  _result := public.run_depreciation_internal(_period);
  IF public.has_permission(auth.uid(), 'assets.view_sensitive') IS NOT TRUE THEN
    _result := _result || jsonb_build_object('total', NULL);
  END IF;
  RETURN _result;
END $$;
REVOKE ALL ON FUNCTION public.run_depreciation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_depreciation(text) TO authenticated;

ALTER FUNCTION public.dispose_asset(uuid, date, text, numeric, text, text) RENAME TO dispose_asset_internal;
REVOKE ALL ON FUNCTION public.dispose_asset_internal(uuid, date, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.dispose_asset(_asset uuid, _date date, _type text, _price numeric, _proceeds text DEFAULT 'receivable', _notes text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE _result jsonb;
BEGIN
  _result := public.dispose_asset_internal(_asset, _date, _type, _price, _proceeds, _notes);
  IF public.has_permission(auth.uid(), 'assets.view_sensitive') IS NOT TRUE THEN
    _result := _result || jsonb_build_object('valeur_nette', NULL, 'prix', NULL, 'plus_ou_moins_value', NULL);
  END IF;
  RETURN _result;
END $$;
REVOKE ALL ON FUNCTION public.dispose_asset(uuid, date, text, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispose_asset(uuid, date, text, numeric, text, text) TO authenticated;

ALTER FUNCTION public.list_asset_acquisition_sources() RENAME TO list_asset_acquisition_sources_internal;
REVOKE ALL ON FUNCTION public.list_asset_acquisition_sources_internal() FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.list_asset_acquisition_sources() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF public.has_permission(auth.uid(), 'assets.view_sensitive') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : consulter les montants des immobilisations' USING ERRCODE = '42501';
  END IF;
  RETURN public.list_asset_acquisition_sources_internal();
END $$;
REVOKE ALL ON FUNCTION public.list_asset_acquisition_sources() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_asset_acquisition_sources() TO authenticated;

SELECT public.install_tenant_isolation_triggers() AS tables_protegees;
