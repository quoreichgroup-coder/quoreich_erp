-- Import initial transactionnel : chaque ligne reprend les gardes de la création unitaire.
CREATE FUNCTION public.import_asset_opening_balances(_assets jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _item jsonb; _result jsonb := '[]'::jsonb; _count integer;
BEGIN
  IF public.get_user_tenant_id(auth.uid()) IS NULL
     OR public.company_module_active('FixedAssets') IS NOT TRUE
     OR public.has_permission(auth.uid(), 'assets.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant pour importer les immobilisations' USING ERRCODE = '42501';
  END IF;
  IF _assets IS NULL OR jsonb_typeof(_assets) <> 'array' THEN
    RAISE EXCEPTION 'Fichier d’import invalide : tableau attendu' USING ERRCODE = 'QG025';
  END IF;
  _count := jsonb_array_length(_assets);
  IF _count < 1 OR _count > 500 THEN
    RAISE EXCEPTION 'Un import doit contenir de 1 à 500 lignes' USING ERRCODE = 'QG025';
  END IF;
  FOR _item IN SELECT value FROM jsonb_array_elements(_assets) LOOP
    _result := _result || jsonb_build_array(public.create_asset(_item));
  END LOOP;
  RETURN jsonb_build_object('imported_count', _count, 'assets', _result);
END $$;
REVOKE ALL ON FUNCTION public.import_asset_opening_balances(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_asset_opening_balances(jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
