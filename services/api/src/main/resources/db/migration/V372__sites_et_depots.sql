-- V372 — Sites d'une société et rattachement des dépôts (ST-31). Référence SAP : société → division (site)
-- → magasin (dépôt) → emplacement. Le site est facultatif : une société mono-site ne renseigne rien.
-- Règles : un dépôt ne se rattache qu'à un site actif de sa société ; un site qui a encore des dépôts actifs
-- ne se désactive pas ; un site rattaché ne se supprime pas (clé étrangère). Droit : inventory.settings.

CREATE TABLE public.sites (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9\-_]{0,9}$'),
  name text NOT NULL CHECK (btrim(name) <> ''),
  country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  city text,
  address text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
COMMENT ON TABLE public.sites IS 'Sites (divisions) d''une société : regroupent les dépôts (V372, ST-31).';

ALTER TABLE public.warehouses ADD COLUMN site_id uuid;
ALTER TABLE public.warehouses ADD CONSTRAINT warehouses_site_fkey
  FOREIGN KEY (tenant_id, site_id) REFERENCES public.sites(tenant_id, id);
CREATE INDEX warehouses_site_idx ON public.warehouses (tenant_id, site_id);
COMMENT ON COLUMN public.warehouses.site_id IS 'Site du dépôt (V372) ; vide = société sans sites.';

CREATE FUNCTION public.guard_warehouse_site() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  IF NEW.site_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.site_id IS DISTINCT FROM OLD.site_id)
     AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.site_id AND s.active) THEN
    RAISE EXCEPTION 'Site inconnu ou inactif' USING ERRCODE = 'QG059';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_warehouse_site() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_warehouse_site BEFORE INSERT OR UPDATE OF site_id ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public.guard_warehouse_site();

CREATE FUNCTION public.guard_site() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.active AND NOT NEW.active AND EXISTS (SELECT 1 FROM public.warehouses w
       WHERE w.tenant_id = NEW.tenant_id AND w.site_id = NEW.id AND w.status = 'active') THEN
    RAISE EXCEPTION 'Le site % a encore des dépôts actifs : rattachez-les ailleurs ou désactivez-les', NEW.code USING ERRCODE = 'QG059';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.tenant_id <> OLD.tenant_id THEN
    RAISE EXCEPTION 'Un site ne change pas de société' USING ERRCODE = 'QG059';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_site() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_site BEFORE UPDATE ON public.sites FOR EACH ROW EXECUTE FUNCTION public.guard_site();

-- Stock par site : quantité en stock et valeur au coût moyen, par site (NULL = dépôts sans site) et article.
CREATE VIEW public.stock_by_site WITH (security_invoker = true) AS
SELECT l.tenant_id, w.site_id, l.item_id,
       sum(l.quantity_on_hand) AS quantity,
       sum(l.quantity_on_hand * coalesce(i.average_cost, 0)) AS value,
       count(DISTINCT l.warehouse_id) AS warehouses
  FROM public.item_locations l
  JOIN public.warehouses w ON w.tenant_id = l.tenant_id AND w.id = l.warehouse_id
  JOIN public.items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
 WHERE l.quantity_on_hand <> 0
 GROUP BY l.tenant_id, w.site_id, l.item_id;
REVOKE ALL ON public.stock_by_site FROM PUBLIC, anon;
GRANT SELECT ON public.stock_by_site TO authenticated;

ALTER TABLE public.sites ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.sites FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Paramétrage habilité" ON public.sites FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'inventory.settings'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'inventory.settings'));
REVOKE ALL ON public.sites FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sites TO authenticated;
CREATE POLICY company_module_read ON public.sites AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_insert ON public.sites AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_update ON public.sites AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Inventory'))) WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_delete ON public.sites AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Inventory')));

-- Appartenance de la nouvelle table au module Stocks (définition de V342, complétée sans la recopier).
DO $migration$
DECLARE _def text := pg_get_functiondef('public.company_resource_module(text)'::regprocedure);
BEGIN
  IF position($q$WHEN _name IN ('bin_transfers') THEN 'Inventory'$q$ IN _def) = 0 THEN
    RAISE EXCEPTION 'V372 : company_resource_module ne correspond pas à la définition attendue';
  END IF;
  EXECUTE replace(_def, $q$WHEN _name IN ('bin_transfers') THEN 'Inventory'$q$, $q$WHEN _name IN ('bin_transfers','sites') THEN 'Inventory'$q$);
END $migration$;

SELECT public.install_tenant_isolation_triggers();
