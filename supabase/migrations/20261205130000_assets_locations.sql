-- Réutilisation des localisations de la société ; aucun mouvement de stock ni montant modifié.
CREATE FUNCTION public.list_asset_locations() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _locations jsonb;
  _managed jsonb;
BEGIN
  IF _tenant IS NULL OR public.can_access_alert_module('FixedAssets') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : consulter les immobilisations' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(s.location ORDER BY s.location), '[]'::jsonb) INTO _locations
  FROM (
    SELECT NULLIF(btrim(a.location), '') AS location FROM public.assets a WHERE a.tenant_id = _tenant
    UNION
    SELECT NULLIF(btrim(w.name), '') FROM public.warehouses w
      WHERE w.tenant_id = _tenant AND w.status = 'active' AND public.has_permission(auth.uid(), 'assets.manage')
  ) s WHERE s.location IS NOT NULL;
  SELECT COALESCE(jsonb_agg(DISTINCT e.asset_id), '[]'::jsonb) INTO _managed
    FROM public.inventory_equipment e JOIN public.assets a ON a.id = e.asset_id AND a.tenant_id = _tenant
    WHERE e.tenant_id = _tenant;
  RETURN jsonb_build_object('tenant_id', _tenant, 'locations', _locations, 'managed_asset_ids', _managed);
END $$;

CREATE FUNCTION public.set_asset_location(_asset uuid, _location text, _expected_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _a public.assets;
  _label text := NULLIF(btrim(_location), '');
BEGIN
  IF _tenant IS NULL OR _expected_tenant IS DISTINCT FROM _tenant
     OR public.company_module_active('FixedAssets') IS NOT TRUE
     OR public.has_permission(auth.uid(), 'assets.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant ou société sélectionnée différente' USING ERRCODE = '42501';
  END IF;
  IF length(_label) > 160 THEN
    RAISE EXCEPTION 'Localisation limitée à 160 caractères' USING ERRCODE = 'QG025';
  END IF;
  SELECT a.* INTO _a FROM public.assets a WHERE a.id = _asset AND a.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Immobilisation inaccessible' USING ERRCODE = '42501'; END IF;
  IF _a.status = 'disposed' THEN
    RAISE EXCEPTION 'Immobilisation cédée : sa fiche est figée' USING ERRCODE = 'QG025';
  END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_equipment e WHERE e.tenant_id = _tenant AND e.asset_id = _asset) THEN
    RAISE EXCEPTION 'Localisation suivie dans le matériel : utiliser un mouvement de matériel' USING ERRCODE = 'QG025';
  END IF;
  UPDATE public.assets a SET location = _label WHERE a.id = _asset AND a.tenant_id = _tenant;
  RETURN jsonb_build_object('id', _asset, 'tenant_id', _tenant, 'location', _label);
END $$;

-- La garde porte aussi sur les UPDATE/PATCH directs de la table, sans dépendre des droits Stocks.
-- Le circuit de matériel V171 conserve sa localisation dans inventory_equipment.
CREATE FUNCTION public.guard_asset_location() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.location IS DISTINCT FROM OLD.location AND EXISTS (
    SELECT 1 FROM public.inventory_equipment e WHERE e.asset_id = OLD.id AND e.tenant_id = OLD.tenant_id
  ) THEN
    RAISE EXCEPTION 'Localisation suivie dans le matériel : utiliser un mouvement de matériel' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_location_guard BEFORE UPDATE OF location ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_location();
REVOKE ALL ON FUNCTION public.guard_asset_location() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.list_asset_locations(), public.set_asset_location(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_asset_locations(), public.set_asset_location(uuid, text, uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
