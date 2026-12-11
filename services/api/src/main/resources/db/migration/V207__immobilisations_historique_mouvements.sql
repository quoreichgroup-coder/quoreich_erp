-- Un transfert/une affectation de localisation est un mouvement de registre, sans effet GL.
ALTER TABLE public.assets ADD CONSTRAINT assets_id_tenant_unique UNIQUE (id, tenant_id);
CREATE TABLE public.asset_movement_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES public.assets(id) ON DELETE RESTRICT,
  movement_date date NOT NULL DEFAULT CURRENT_DATE,
  movement_type text NOT NULL CHECK (movement_type IN ('transfer', 'assignment')),
  from_location text,
  to_location text,
  from_assigned_to text,
  to_assigned_to text,
  reason text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_movement_event_change CHECK (
    from_location IS DISTINCT FROM to_location OR from_assigned_to IS DISTINCT FROM to_assigned_to
  ),
  CONSTRAINT asset_movement_event_tenant_asset_fk FOREIGN KEY (asset_id, tenant_id)
    REFERENCES public.assets(id, tenant_id) ON DELETE RESTRICT
);
CREATE INDEX asset_movement_events_asset_date_idx ON public.asset_movement_events(asset_id, movement_date DESC, id);
ALTER TABLE public.asset_movement_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY asset_movement_events_read ON public.asset_movement_events FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY asset_movement_events_manage ON public.asset_movement_events FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.manage'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.manage'));
REVOKE ALL ON public.asset_movement_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE VIEW public.asset_movement_events_read_view WITH (security_barrier = true, security_invoker = false) AS
SELECT e.id, e.tenant_id, e.asset_id, a.asset_code, a.name AS asset_name, e.movement_date,
       e.movement_type, e.from_location, e.to_location, e.from_assigned_to, e.to_assigned_to,
       e.reason, e.created_by, e.created_at
FROM public.asset_movement_events e JOIN public.assets a ON a.id = e.asset_id AND a.tenant_id = e.tenant_id
WHERE e.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('FixedAssets') IS TRUE;
GRANT SELECT ON public.asset_movement_events_read_view TO authenticated;

CREATE FUNCTION public.record_asset_movement(
  _asset uuid, _movement_date date, _to_location text, _to_assigned_to text, _reason text, _expected_tenant uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _a public.assets; _location text; _custodian text; _kind text;
BEGIN
  IF _tenant IS NULL OR _expected_tenant IS DISTINCT FROM _tenant
     OR public.company_module_active('FixedAssets') IS NOT TRUE
     OR public.has_permission(auth.uid(), 'assets.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant ou sociÃ©tÃ© sÃ©lectionnÃ©e diffÃ©rente' USING ERRCODE = '42501';
  END IF;
  _location := NULLIF(btrim(_to_location), ''); _custodian := NULLIF(btrim(_to_assigned_to), '');
  IF length(_location) > 160 OR length(_custodian) > 160 OR length(btrim(COALESCE(_reason, ''))) > 500 THEN
    RAISE EXCEPTION 'Valeur de mouvement trop longue' USING ERRCODE = 'QG025';
  END IF;
  SELECT * INTO _a FROM public.assets WHERE id = _asset AND tenant_id = _tenant FOR UPDATE;
  IF _to_assigned_to IS NULL THEN _custodian := _a.assigned_to; END IF;
  IF NOT FOUND OR _a.status = 'disposed' THEN RAISE EXCEPTION 'Immobilisation inaccessible ou cÃ©dÃ©e' USING ERRCODE = 'QG025'; END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_equipment WHERE tenant_id = _tenant AND asset_id = _asset) THEN
    RAISE EXCEPTION 'Actif gÃ©rÃ© par le matÃ©riel : enregistrer le mouvement dans Stocks' USING ERRCODE = 'QG025';
  END IF;
  IF _a.location IS NOT DISTINCT FROM _location AND _a.assigned_to IS NOT DISTINCT FROM _custodian THEN
    RAISE EXCEPTION 'Le mouvement doit modifier la localisation ou le responsable' USING ERRCODE = 'QG025';
  END IF;
  _kind := CASE WHEN _a.location IS DISTINCT FROM _location THEN 'transfer' ELSE 'assignment' END;
  -- L'UPDATE ci-dessous est journalisé exactement une fois par audit_asset_movement_update.
  PERFORM set_config('qerp.asset_movement_date', COALESCE(_movement_date, CURRENT_DATE)::text, true);
  PERFORM set_config('qerp.asset_movement_reason', COALESCE(NULLIF(btrim(_reason), ''), 'Mouvement enregistré'), true);
  UPDATE public.assets SET location = _location, assigned_to = _custodian WHERE id = _asset AND tenant_id = _tenant;
  PERFORM set_config('qerp.asset_movement_date', '', true);
  PERFORM set_config('qerp.asset_movement_reason', '', true);
  RETURN jsonb_build_object('asset_id', _asset, 'tenant_id', _tenant, 'movement_type', _kind,
    'location', _location, 'assigned_to', _custodian);
END $$;
REVOKE ALL ON FUNCTION public.record_asset_movement(uuid, date, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_asset_movement(uuid, date, text, text, text, uuid) TO authenticated;

-- Capture également les mises à jour de localisation par l'API historique sans toucher au responsable.
CREATE FUNCTION public.audit_asset_movement_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.location IS DISTINCT FROM OLD.location OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    INSERT INTO public.asset_movement_events(tenant_id, asset_id, movement_date, movement_type, from_location, to_location,
      from_assigned_to, to_assigned_to, reason, created_by)
    VALUES (NEW.tenant_id, NEW.id, COALESCE(NULLIF(current_setting('qerp.asset_movement_date', true), '')::date, CURRENT_DATE),
      CASE WHEN NEW.location IS DISTINCT FROM OLD.location THEN 'transfer' ELSE 'assignment' END,
      OLD.location, NEW.location, OLD.assigned_to, NEW.assigned_to,
      COALESCE(NULLIF(current_setting('qerp.asset_movement_reason', true), ''), 'Mise à jour de la fiche'), auth.uid());
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_asset_movement_audit AFTER UPDATE OF location, assigned_to ON public.assets
  FOR EACH ROW EXECUTE FUNCTION public.audit_asset_movement_update();
REVOKE ALL ON FUNCTION public.audit_asset_movement_update() FROM PUBLIC, anon, authenticated;
SELECT public.install_tenant_isolation_triggers() AS tables_protegees;
NOTIFY pgrst, 'reload schema';
