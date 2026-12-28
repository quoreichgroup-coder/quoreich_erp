-- V384 : Production, réservation des composants au lancement (VS-07, audit 49 §8).
--
-- Décision du propriétaire du 21/12/2026 : un ordre de fabrication lancé rejoint la disponibilité de Stocks (V349,
-- modèle ATP de SAP). Ses composants non consommés (prévu − sorti + retourné) deviennent des besoins réservés dans son
-- dépôt de sortie, comme les pièces d'un ordre de maintenance libéré ; la réservation tombe quand l'ordre est terminé,
-- clôturé ou annulé. Le lancement suit le seul réglage de Stocks (inventory_settings.availability_check : arrêté,
-- avertir, bloquer) ; l'option Production « refuser le lancement si un composant manque » est retirée.

-- 1. Les ordres lancés comptent parmi les besoins réservés.
CREATE OR REPLACE FUNCTION qerp_module_internal.availability_shortfalls(_tenant uuid, _items uuid[])
RETURNS TABLE (item_id uuid, warehouse_id uuid, free_quantity numeric, reserved_quantity numeric, shortfall numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
  WITH needs AS (
    SELECT l.item_id, l.warehouse_id, greatest(l.quantity - coalesce(l.quantity_delivered, 0), 0) AS qty
      FROM public.so_lines l JOIN public.sales_orders h ON h.id = l.so_id
     WHERE h.tenant_id = _tenant AND h.status IN ('confirmed','partially_delivered') AND l.item_id = ANY(_items)
    UNION ALL
    SELECT m.item_id, m.warehouse_id, greatest(m.planned_quantity - m.issued_quantity + m.returned_quantity, 0)
      FROM public.eam_work_order_materials m JOIN public.eam_work_orders w ON w.tenant_id = m.tenant_id AND w.id = m.work_order_id
     WHERE m.tenant_id = _tenant AND w.status IN ('released','in_progress') AND m.item_id = ANY(_items)
    UNION ALL
    SELECT c.item_id, o.issue_warehouse_id, greatest(c.planned_quantity - c.issued_quantity + c.returned_quantity, 0)
      FROM public.production_order_components c
      JOIN public.production_orders o ON o.tenant_id = c.tenant_id AND o.id = c.order_id
     WHERE c.tenant_id = _tenant AND o.status = 'released' AND c.item_id = ANY(_items)
    UNION ALL
    SELECT r.item_id, r.warehouse_id, r.quantity - r.issued_quantity
      FROM public.stock_reservations r
     WHERE r.tenant_id = _tenant AND r.status = 'open' AND r.item_id = ANY(_items)
  ), reserved AS (
    SELECT n.item_id, n.warehouse_id, sum(n.qty) AS qty FROM needs n GROUP BY n.item_id, n.warehouse_id
  ), free AS (
    SELECT l.item_id, l.warehouse_id,
           greatest(l.quantity_on_hand - coalesce(t.quality_qty, 0) - coalesce(t.blocked_qty, 0), 0) AS qty
      FROM public.item_locations l
      LEFT JOIN public.item_stock_types t ON t.tenant_id = l.tenant_id AND t.item_id = l.item_id AND t.warehouse_id = l.warehouse_id
     WHERE l.tenant_id = _tenant AND l.item_id = ANY(_items)
  ), per_warehouse AS (
    SELECT r.item_id, r.warehouse_id, coalesce(f.qty, 0) AS free_qty, r.qty AS reserved_qty
      FROM reserved r LEFT JOIN free f ON f.item_id = r.item_id AND f.warehouse_id = r.warehouse_id
     WHERE r.warehouse_id IS NOT NULL
  ), per_item AS (
    SELECT r.item_id, NULL::uuid AS warehouse_id,
           coalesce((SELECT sum(f.qty) FROM free f WHERE f.item_id = r.item_id), 0) AS free_qty,
           (SELECT sum(x.qty) FROM reserved x WHERE x.item_id = r.item_id) AS reserved_qty
      FROM reserved r WHERE r.warehouse_id IS NULL
  )
  SELECT p.item_id, p.warehouse_id, p.free_qty, p.reserved_qty, p.reserved_qty - p.free_qty
    FROM (SELECT * FROM per_warehouse UNION ALL SELECT * FROM per_item) p
   WHERE p.reserved_qty > p.free_qty
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.availability_shortfalls(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

-- 2. Alerte « avertir » rattachée à l'ordre.
ALTER TABLE public.stock_availability_warnings DROP CONSTRAINT stock_availability_warnings_source_kind_check;
ALTER TABLE public.stock_availability_warnings ADD CONSTRAINT stock_availability_warnings_source_kind_check
  CHECK (source_kind IN ('sales_order','work_order','reservation','production_order'));

-- 3. Contrôle au lancement : après le passage au statut lancé, dans la même transaction ; « bloquer » annule le lancement.
CREATE FUNCTION public.check_availability_on_production_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  IF NEW.status <> 'released' OR OLD.status = 'released' THEN RETURN NEW; END IF;
  PERFORM qerp_module_internal.check_availability(NEW.tenant_id, 'production_order', NEW.id, NEW.number,
    ARRAY(SELECT DISTINCT c.item_id FROM public.production_order_components c WHERE c.tenant_id = NEW.tenant_id AND c.order_id = NEW.id));
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.check_availability_on_production_order() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_pp_order_availability_check AFTER UPDATE OF status ON public.production_orders
  FOR EACH ROW EXECUTE FUNCTION public.check_availability_on_production_order();

-- 4. Un seul contrôle : l'option Production est retirée (la colonne reste lue par les fonctions de V381).
UPDATE public.production_settings SET release_requires_availability = false WHERE release_requires_availability;
ALTER TABLE public.production_settings ADD CONSTRAINT production_settings_availability_in_stock
  CHECK (NOT release_requires_availability);
COMMENT ON COLUMN public.production_settings.release_requires_availability IS
  'Retirée par V384 : le lancement suit inventory_settings.availability_check (Stocks).';
