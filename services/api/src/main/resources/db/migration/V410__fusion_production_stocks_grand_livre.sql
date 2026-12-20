-- V410 : raccords entre Production (#65), Stocks (#67) et Grand livre (#69) après leur fusion.
-- V328 (Production) puis V340 et V342 (Stocks) redéfinissent public.company_resource_module ; V342, appliquée
-- après V328, ne connaissait pas la branche Production : les 32 tables production_* et core_site* n'avaient
-- plus de module de société. On complète la définition en place (comme V372), sans la recopier, pour garder
-- toutes les branches ajoutées depuis. Les politiques company_module_* créées par V328 restent inchangées.
DO $migration$
DECLARE
  _def text := pg_get_functiondef('public.company_resource_module(text)'::regprocedure);
  _maint constant text := $q$WHEN _name ~ '^eam_' OR _name='maintenance' THEN 'Maintenance'$q$;
BEGIN
  IF position($q$THEN 'Production'$q$ IN _def) > 0 THEN
    RETURN;
  END IF;
  IF position(_maint IN _def) = 0 THEN
    RAISE EXCEPTION 'V410 : company_resource_module ne correspond pas à la définition attendue';
  END IF;
  EXECUTE replace(_def, _maint, _maint || E'\n WHEN _name ~ ''^(production_|core_site)'' THEN ''Production''');
END $migration$;

-- Registre transverse des numérotations (V340, Stocks) : sa clé étrangère sur ar_numbering_series.doc_type
-- refusait la série « production_order » que crée pp_order_next_number (Production) au premier ordre de fabrication.
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('production_order','Production','Ordre de fabrication','OF-','OF-YYYY-####','yearly',60)
ON CONFLICT (code) DO NOTHING;

-- Passage au grand livre (V162, V360) : les écritures d'en-cours et d'écarts de production (V381–V382) doivent
-- relever d'un module source, comme toute origine d'écriture.
INSERT INTO public.gl_transfer_modules (code, label, sort_order) VALUES ('PRODUCTION', 'Production', 100)
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.gl_transfer_sources (source, module_code) VALUES
  ('production_wip', 'PRODUCTION'), ('production_variance', 'PRODUCTION')
ON CONFLICT (source) DO NOTHING;

CREATE OR REPLACE FUNCTION public.require_gl_transfer_access(_module text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); m text;
BEGIN
  IF t IS NULL OR NOT public.has_permission(auth.uid(),'accounting.transfer') THEN
    RAISE EXCEPTION 'Droit requis : passage au grand livre (accounting.transfer)' USING ERRCODE='42501'; END IF;
  SELECT CASE code WHEN 'PURCHASING' THEN 'Procurement' WHEN 'INVENTORY' THEN 'Inventory'
    WHEN 'TREASURY' THEN 'Treasury' WHEN 'EXPENSES' THEN 'Expenses' WHEN 'PAYROLL' THEN 'HR'
    WHEN 'ASSETS' THEN 'FixedAssets' WHEN 'MAINTENANCE' THEN 'Maintenance' WHEN 'PRODUCTION' THEN 'Production'
    ELSE code END INTO m
    FROM public.gl_transfer_modules WHERE code=_module;
  IF m IS NULL THEN RAISE EXCEPTION 'Module inconnu' USING ERRCODE='22023'; END IF;
  PERFORM public.require_company_module('GL');
  PERFORM public.require_company_module(m);
  RETURN t;
END $$;
REVOKE ALL ON FUNCTION public.require_gl_transfer_access(text) FROM PUBLIC,anon,authenticated;
