-- Run after all migrations and fixtures/reference-dataset.sql on a disposable database.
-- Every fixture and assertion is rolled back. No production connection is needed.
\set ON_ERROR_STOP on
BEGIN;
UPDATE public.company_setup SET status='complete', step=4;
INSERT INTO public.tenant_modules(tenant_id,module_name,status,activated_at)
SELECT t.id,c.key,'active',now() FROM public.tenants t CROSS JOIN jsonb_each(public.company_module_catalog()) c
ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001',r.id,r.tenant_id FROM public.erp_roles r
WHERE r.tenant_id='11111111-1111-1111-1111-111111111111' AND r.code='admin';
INSERT INTO auth.users(id) VALUES ('aaaaaaaa-0000-0000-0000-000000000206');
INSERT INTO public.profiles(id,tenant_id,full_name)
VALUES ('aaaaaaaa-0000-0000-0000-000000000206','11111111-1111-1111-1111-111111111111','Lecteur recette');
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
SELECT 'aaaaaaaa-0000-0000-0000-000000000206',r.id,r.tenant_id FROM public.erp_roles r
WHERE r.tenant_id='11111111-1111-1111-1111-111111111111' AND r.code='viewer';
INSERT INTO public.gl_accounts(tenant_id,code,name,account_type)
VALUES ('11111111-1111-1111-1111-111111111111','2441','Matériel recette','asset'),
('11111111-1111-1111-1111-111111111111','2844','Amortissement recette','asset'),
('11111111-1111-1111-1111-111111111111','6813','Dotations recette','expense')
ON CONFLICT(tenant_id,code) DO NOTHING;
INSERT INTO public.asset_categories(id,tenant_id,name,depreciation_method,useful_life_years,gl_asset_account_id,gl_depreciation_account_id,gl_expense_account_id)
SELECT 'aaaaaaaa-0000-0000-0000-000000000207','11111111-1111-1111-1111-111111111111','Catégorie recette','straight_line',3,a.id,d.id,e.id
FROM public.gl_accounts a, public.gl_accounts d, public.gl_accounts e
WHERE a.tenant_id='11111111-1111-1111-1111-111111111111' AND d.tenant_id=a.tenant_id AND e.tenant_id=a.tenant_id
AND a.code='2441' AND d.code='2844' AND e.code='6813';
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE created jsonb; _asset_id uuid; batch jsonb; n integer; gl_before integer;
BEGIN
  SELECT count(*) INTO gl_before FROM public.journal_entries;
  created := public.create_asset('{"asset_code":"REC-208","name":"Matériel reprise","category_id":"aaaaaaaa-0000-0000-0000-000000000207","acquisition_date":"2025-01-01","acquisition_cost":100000,"opening_accumulated":10000,"opening_date":"2025-12-31"}'::jsonb);
  _asset_id := (created->>'id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.asset_read_view a WHERE a.id=_asset_id AND a.useful_life_months=36 AND a.acquisition_cost=100000 AND a.in_service_date='2025-01-01' AND a.accumulated_depreciation=10000 AND a.net_book_value=90000) THEN
    RAISE EXCEPTION 'Category defaults or authorised amounts failed';
  END IF;
  PERFORM public.record_asset_movement(_asset_id,'2026-01-02','Atelier','Awa','Transfert recette','11111111-1111-1111-1111-111111111111');
  PERFORM public.record_asset_movement(_asset_id,'2026-01-03','Atelier','','Fin affectation','11111111-1111-1111-1111-111111111111');
  SELECT count(*) INTO n FROM public.asset_movement_events_read_view m WHERE m.asset_id=_asset_id;
  IF n<>2 THEN RAISE EXCEPTION 'Expected exactly two movement events'; END IF;
  IF (SELECT count(*) FROM public.journal_entries)<>gl_before THEN RAISE EXCEPTION 'Movement generated a GL entry'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.asset_movement_events_read_view m WHERE m.asset_id=_asset_id AND m.movement_type='assignment' AND m.from_assigned_to='Awa' AND m.to_assigned_to IS NULL AND m.reason='Fin affectation') THEN
    RAISE EXCEPTION 'Assignment history failed';
  END IF;
  BEGIN
    PERFORM public.record_asset_movement(_asset_id,current_date,'Autre',NULL,'Tenant erroné','22222222-2222-2222-2222-222222222222');
    RAISE EXCEPTION 'Cross tenant movement accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  batch := jsonb_build_array(jsonb_build_object('asset_code','ATOMIC-208','name','Doit être annulé','acquisition_date','2025-01-01','acquisition_cost',50000),jsonb_build_object('name','Invalide','acquisition_cost',-1));
  BEGIN
    PERFORM public.import_asset_opening_balances(batch);
    RAISE EXCEPTION 'Invalid batch accepted';
  EXCEPTION WHEN SQLSTATE 'QG025' OR check_violation OR not_null_violation THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.asset_read_view WHERE asset_code='ATOMIC-208') THEN RAISE EXCEPTION 'Batch was partially imported'; END IF;
END $$;
RESET ROLE;
UPDATE public.asset_categories SET useful_life_years=0 WHERE id='aaaaaaaa-0000-0000-0000-000000000207';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM public.create_asset('{"name":"Durée héritée invalide","category_id":"aaaaaaaa-0000-0000-0000-000000000207","acquisition_date":"2025-01-01","acquisition_cost":1000}'::jsonb);
    RAISE EXCEPTION 'Invalid inherited lifetime accepted';
  EXCEPTION WHEN SQLSTATE 'QG025' THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.asset_categories SET useful_life_years=3 WHERE id='aaaaaaaa-0000-0000-0000-000000000207';
INSERT INTO public.inventory_equipment(id,tenant_id,code,name,origin,asset_id,asset_code,condition,version,created_at,updated_at)
SELECT gen_random_uuid(),a.tenant_id,'EQ-REC-208',a.name,'capitalized',a.id,a.asset_code,'serviceable',1,now(),now()
FROM public.assets a WHERE a.asset_code='REC-208';
SET LOCAL ROLE authenticated;
DO $$
DECLARE _asset uuid;
BEGIN
  SELECT id INTO STRICT _asset FROM public.asset_read_view WHERE asset_code='REC-208';
  BEGIN
    PERFORM public.record_asset_movement(_asset,current_date,'Interdit',NULL,'Matériel lié','11111111-1111-1111-1111-111111111111');
    RAISE EXCEPTION 'Stocks equipment moved from asset register';
  EXCEPTION WHEN SQLSTATE 'QG025' THEN NULL; END;
  IF (SELECT count(*) FROM public.asset_movement_events_read_view m WHERE m.asset_id=_asset)<>2 THEN RAISE EXCEPTION 'Refused movement was recorded'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-0000-0000-0000-000000000206","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.asset_read_view WHERE asset_code='REC-208' AND acquisition_cost IS NULL AND net_book_value IS NULL AND opening_accumulated IS NULL) THEN
    RAISE EXCEPTION 'Sensitive amounts leaked or nonfinancial row missing';
  END IF;
  BEGIN
    PERFORM acquisition_cost FROM public.assets LIMIT 1;
    RAISE EXCEPTION 'Raw table readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.import_asset_opening_balances('[{}]'::jsonb);
    RAISE EXCEPTION 'Viewer import accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- An operational permission must not implicitly grant access to amounts.
INSERT INTO public.asset_acquisition_events(tenant_id,asset_id,asset_code,source_ap_invoice_line_id,source_ap_journal_entry_id,acquisition_cost,event_type,actor_id)
SELECT a.tenant_id,a.id,a.asset_code,gen_random_uuid(),gen_random_uuid(),a.acquisition_cost,'created','aaaaaaaa-0000-0000-0000-000000000001'
FROM public.assets a WHERE a.asset_code='REC-208';
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM public.erp_roles r CROSS JOIN public.erp_permission_catalog p
WHERE r.tenant_id='11111111-1111-1111-1111-111111111111' AND r.code='viewer'
AND (p.code='assets.manage' OR p.code LIKE 'ap.%')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE plan jsonb; report jsonb; _asset uuid;
BEGIN
  IF public.can_access_alert_module('AP') IS NOT TRUE THEN RAISE EXCEPTION 'AP prerequisite missing in operational role fixture'; END IF;
  IF EXISTS(SELECT 1 FROM public.asset_acquisition_events WHERE asset_code='REC-208') THEN RAISE EXCEPTION 'Acquisition audit exposed original cost'; END IF;
  SELECT id INTO STRICT _asset FROM public.asset_read_view WHERE asset_code='REC-208';
  plan := public.get_asset_depreciation_plan(_asset);
  report := public.get_asset_reporting('2026-01-01','2026-02-28');
  IF jsonb_array_length(plan)=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(plan) p WHERE p->>'openingNBV' IS NOT NULL OR p->>'depreciationCharge' IS NOT NULL OR p->>'accumulatedDep' IS NOT NULL OR p->>'closingNBV' IS NOT NULL) THEN
    RAISE EXCEPTION 'Operational permission exposed plan amounts';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(report) r WHERE r->>'total' IS NOT NULL OR r->>'gross_value' IS NOT NULL OR r->>'net_book_value' IS NOT NULL) THEN
    RAISE EXCEPTION 'Operational permission exposed report amounts';
  END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'assets remaining: checks passed' AS result;
