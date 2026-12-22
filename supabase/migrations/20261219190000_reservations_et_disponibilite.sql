-- V349 — Réservations et contrôle de disponibilité (ST-30 ; décision du propriétaire du 19/12/2026 : contrôle de
-- disponibilité à la SAP (ATP), réglable arrêté / avertir / bloquer, sans bloquer les sorties ; réservations
-- manuelles par le magasinier ; réservation par article et dépôt, le lot et l'emplacement restant choisis à la sortie).
--   * besoins réservés = commandes clients confirmées non livrées + pièces des ordres de maintenance libérés +
--     réservations manuelles ouvertes ; stock libre = en stock − contrôle qualité − bloqué (V346) ;
--   * le contrôle s'exécute à la confirmation d'une commande client, à la libération d'un ordre de maintenance et à la
--     création d'une réservation manuelle : si les besoins réservés dépassent le stock libre d'un article dans un
--     dépôt, « avertir » inscrit une alerte (stock_availability_warnings), « bloquer » refuse (QG057) ;
--     inventory_settings.availability_check, défaut « off » : rien ne change tant que la société ne l'active pas ;
--   * réservation manuelle (droit inventory.reserve, numéro RES-) : article, dépôt, quantité, date de besoin, motif ;
--     sortie sur réservation = ajustement négatif ordinaire (droit inventory.adjust) ; annulation motivée.

ALTER TABLE public.inventory_settings ADD COLUMN availability_check text NOT NULL DEFAULT 'off'
  CHECK (availability_check IN ('off','warn','block'));
COMMENT ON COLUMN public.inventory_settings.availability_check IS
  'Contrôle de disponibilité à la confirmation des commandes clients, à la libération des ordres de maintenance et aux réservations : off, warn, block.';

INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('reservation','Inventory','Réservation de stock','RES-','RES-YYYY-#####','yearly',57);

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('inventory.reserve','inventory','reserve','Réserver du stock pour un besoin (réservation manuelle) et l''annuler');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
  ('admin','inventory.reserve'),('inventory_manager','inventory.reserve'),('inventory_controller','inventory.reserve'),
  ('inventory_clerk','inventory.reserve');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'inventory.reserve' FROM public.erp_roles r
 WHERE r.is_system AND r.code IN ('admin','inventory_manager','inventory_controller','inventory_clerk')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE TABLE public.stock_reservations (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  document_number text NOT NULL,
  item_id uuid NOT NULL REFERENCES public.items(id),
  warehouse_id uuid NOT NULL,
  quantity numeric NOT NULL CHECK (quantity > 0),
  issued_quantity numeric NOT NULL DEFAULT 0 CHECK (issued_quantity >= 0),
  needed_date date NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','cancelled')),
  cancel_reason text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, document_number),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id),
  CHECK (issued_quantity <= quantity),
  CHECK (status <> 'cancelled' OR btrim(coalesce(cancel_reason, '')) <> '')
);
CREATE INDEX stock_reservations_open ON public.stock_reservations (tenant_id, item_id, warehouse_id) WHERE status = 'open';

CREATE TABLE public.stock_availability_warnings (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('sales_order','work_order','reservation')),
  source_id uuid NOT NULL,
  source_number text,
  item_id uuid NOT NULL REFERENCES public.items(id),
  warehouse_id uuid,
  free_quantity numeric NOT NULL,
  reserved_quantity numeric NOT NULL,
  shortfall numeric NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_availability_warnings_recent ON public.stock_availability_warnings (tenant_id, created_at DESC);

-- Besoins réservés et stock libre d'une société pour des articles donnés ; un dépôt absent sur une ligne de commande
-- est comparé au stock de l'article tous dépôts confondus.
CREATE FUNCTION qerp_module_internal.availability_shortfalls(_tenant uuid, _items uuid[])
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

-- Contrôle d'une pièce (après son passage en confirmé / libéré / création) : avertir ou refuser.
CREATE FUNCTION qerp_module_internal.check_availability(_tenant uuid, _kind text, _source uuid, _number text, _items uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _mode text; _short record; _first text;
BEGIN
  SELECT s.availability_check INTO _mode FROM public.inventory_settings s WHERE s.tenant_id = _tenant;
  IF coalesce(_mode, 'off') = 'off' OR _items IS NULL OR cardinality(_items) = 0 THEN RETURN; END IF;
  FOR _short IN SELECT * FROM qerp_module_internal.availability_shortfalls(_tenant, _items) LOOP
    IF _mode = 'block' THEN
      SELECT i.code || ' — ' || i.name INTO _first FROM public.items i WHERE i.id = _short.item_id;
      RAISE EXCEPTION 'Stock disponible insuffisant pour % : libre %, réservé % (manque %)', _first,
        trim_scale(_short.free_quantity), trim_scale(_short.reserved_quantity), trim_scale(_short.shortfall)
        USING ERRCODE = 'QG057', HINT = 'Réapprovisionnez, libérez du stock ou passez le contrôle de disponibilité en « avertir ».';
    END IF;
    INSERT INTO public.stock_availability_warnings (tenant_id, source_kind, source_id, source_number, item_id, warehouse_id,
      free_quantity, reserved_quantity, shortfall, created_by)
    VALUES (_tenant, _kind, _source, _number, _short.item_id, _short.warehouse_id, _short.free_quantity, _short.reserved_quantity,
      _short.shortfall, auth.uid());
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.check_availability(uuid, text, uuid, text, uuid[]) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.check_availability_on_sales_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  IF NEW.status <> 'confirmed' OR (TG_OP = 'UPDATE' AND OLD.status IN ('confirmed','partially_delivered')) THEN RETURN NEW; END IF;
  PERFORM qerp_module_internal.check_availability(NEW.tenant_id, 'sales_order', NEW.id, NEW.so_number,
    ARRAY(SELECT DISTINCT l.item_id FROM public.so_lines l WHERE l.so_id = NEW.id AND l.item_id IS NOT NULL));
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_so_availability_check AFTER INSERT OR UPDATE OF status ON public.sales_orders
  FOR EACH ROW EXECUTE FUNCTION public.check_availability_on_sales_order();

CREATE FUNCTION public.check_availability_on_work_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  IF NEW.status <> 'released' OR (TG_OP = 'UPDATE' AND OLD.status IN ('released','in_progress')) THEN RETURN NEW; END IF;
  PERFORM qerp_module_internal.check_availability(NEW.tenant_id, 'work_order', NEW.id, NULL,
    ARRAY(SELECT DISTINCT m.item_id FROM public.eam_work_order_materials m WHERE m.tenant_id = NEW.tenant_id AND m.work_order_id = NEW.id));
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_wo_availability_check AFTER UPDATE OF status ON public.eam_work_orders
  FOR EACH ROW EXECUTE FUNCTION public.check_availability_on_work_order();

-- Réservations manuelles.
CREATE FUNCTION qerp_module_internal.stock_reservation(_action text, _data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.stock_reservations%ROWTYPE; _qty numeric;
BEGIN
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE = '42501'; END IF;
  IF _action = 'create' THEN
    IF NOT public.has_permission(auth.uid(), 'inventory.reserve') THEN
      RAISE EXCEPTION 'Droit requis : inventory.reserve' USING ERRCODE = '42501'; END IF;
    IF NOT EXISTS (SELECT FROM public.items i WHERE i.tenant_id = _tenant AND i.id = (_data->>'item_id')::uuid AND i.item_type = 'stock')
       OR NOT EXISTS (SELECT FROM public.warehouses w WHERE w.tenant_id = _tenant AND w.id = (_data->>'warehouse_id')::uuid) THEN
      RAISE EXCEPTION 'Article stocké ou dépôt introuvable dans la société' USING ERRCODE = '42501'; END IF;
    IF coalesce((_data->>'quantity')::numeric, 0) <= 0 OR nullif(btrim(_data->>'reason'), '') IS NULL OR _data->>'needed_date' IS NULL THEN
      RAISE EXCEPTION 'Quantité positive, date de besoin et motif requis' USING ERRCODE = 'QG057'; END IF;
    INSERT INTO public.stock_reservations (tenant_id, document_number, item_id, warehouse_id, quantity, needed_date, reason, created_by)
    VALUES (_tenant, public.next_document_number(_tenant, 'reservation', CURRENT_DATE), (_data->>'item_id')::uuid,
      (_data->>'warehouse_id')::uuid, (_data->>'quantity')::numeric, (_data->>'needed_date')::date, btrim(_data->>'reason'), auth.uid())
    RETURNING * INTO _row;
    PERFORM qerp_module_internal.check_availability(_tenant, 'reservation', _row.id, _row.document_number, ARRAY[_row.item_id]);
    RETURN to_jsonb(_row);
  END IF;
  SELECT * INTO _row FROM public.stock_reservations r WHERE r.tenant_id = _tenant AND r.id = (_data->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Réservation introuvable dans la société' USING ERRCODE = '42501'; END IF;
  IF _row.status <> 'open' THEN RAISE EXCEPTION 'Réservation déjà soldée ou annulée' USING ERRCODE = 'QG057'; END IF;
  IF _action = 'cancel' THEN
    IF NOT public.has_permission(auth.uid(), 'inventory.reserve') THEN
      RAISE EXCEPTION 'Droit requis : inventory.reserve' USING ERRCODE = '42501'; END IF;
    IF nullif(btrim(_data->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'Motif d''annulation requis' USING ERRCODE = 'QG057'; END IF;
    UPDATE public.stock_reservations SET status = 'cancelled', cancel_reason = btrim(_data->>'reason'), updated_at = now()
     WHERE id = _row.id RETURNING * INTO _row;
    RETURN to_jsonb(_row);
  ELSIF _action = 'issue' THEN
    _qty := coalesce((_data->>'quantity')::numeric, _row.quantity - _row.issued_quantity);
    IF _qty <= 0 OR _qty > _row.quantity - _row.issued_quantity THEN
      RAISE EXCEPTION 'Quantité à sortir entre 0 et le reste de la réservation (%)', trim_scale(_row.quantity - _row.issued_quantity)
        USING ERRCODE = 'QG057'; END IF;
    PERFORM qerp_module_internal.create_stock_adjustment(_row.item_id, _row.warehouse_id, -_qty, 0,
      coalesce((_data->>'date')::date, CURRENT_DATE), 'Sortie sur réservation ' || _row.document_number || ' : ' || _row.reason);
    UPDATE public.stock_reservations SET issued_quantity = issued_quantity + _qty,
      status = CASE WHEN issued_quantity + _qty >= quantity THEN 'closed' ELSE 'open' END, updated_at = now()
     WHERE id = _row.id RETURNING * INTO _row;
    RETURN to_jsonb(_row);
  END IF;
  RAISE EXCEPTION 'Action inconnue' USING ERRCODE = '22023';
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_reservation(text, jsonb) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.stock_reservation(_action text, _data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_reservation($1,$2); END;$function$;
REVOKE ALL ON FUNCTION public.stock_reservation(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stock_reservation(text, jsonb) TO authenticated;

-- Le réapprovisionnement compte aussi les réservations manuelles ouvertes.
DO $migration$
DECLARE _def text := pg_get_functiondef('public.stock_planning_reservations()'::regprocedure); _new text;
  _anchor text := E'  ) x\n  GROUP BY x.tenant_id,x.item_id,x.warehouse_id';
BEGIN
  IF position(_anchor IN _def) = 0 THEN RAISE EXCEPTION 'V349 : stock_planning_reservations ne correspond pas à la définition attendue'; END IF;
  _new := replace(_def, _anchor, E'    UNION ALL\n'
    || E'    SELECT r.tenant_id,r.item_id,r.warehouse_id,r.quantity-r.issued_quantity\n'
    || E'    FROM public.stock_reservations r\n'
    || E'    WHERE r.status=''open''\n'
    || E'      AND (\n'
    || E'        (auth.uid() IS NULL AND session_user=current_user)\n'
    || E'        OR (r.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))\n'
    || E'          AND (SELECT public.company_module_active(''Inventory''))\n'
    || E'          AND ((SELECT public.can_access_alert_module(''Inventory'')) OR (SELECT public.can_access_alert_module(''Procurement''))))\n'
    || E'      )\n' || _anchor);
  EXECUTE _new;
END $migration$;

-- Droits : lecture société, écriture par les seules fonctions.
ALTER TABLE public.stock_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_availability_warnings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.stock_reservations FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.stock_availability_warnings FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.stock_reservations, public.stock_availability_warnings FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.stock_reservations, public.stock_availability_warnings FROM authenticated;
GRANT SELECT ON public.stock_reservations, public.stock_availability_warnings TO authenticated;

DO $migration$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['stock_reservations','stock_availability_warnings'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(%L))) WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory', 'Inventory');
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
  END LOOP;
END $migration$;

SELECT public.install_tenant_isolation_triggers();
