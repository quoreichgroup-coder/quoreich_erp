-- V346 — Types de stock (lot STK-LOT, étape 3 ; docs/audit-erp/45 §11 ; SAP comme référence : stock libre, en
-- contrôle qualité, bloqué ; seul le libre se prélève ; passage de l'un à l'autre = mouvement tracé).
--   * le stock d'un article dans un dépôt reste unique (item_locations, couches V166) ; item_stock_types en isole une
--     part « contrôle qualité » et une part « bloqué » ; libre = en stock − contrôle − bloqué ;
--   * article « réception en contrôle qualité » : chaque réception d'achat entre en contrôle qualité ;
--   * une sortie prend le stock libre seulement, sauf : retour fournisseur (bloqué, puis contrôle, puis libre),
--     mise au rebut d'un stock restreint (scrap_restricted_stock), écart d'inventaire (la part restreinte est réduite
--     si le stock compté descend sous elle) ;
--   * change_stock_type (droit inventory.stock_status) déplace une quantité d'un type à l'autre, avec motif et
--     numéro CS- du registre ; journal stock_type_postings en lecture seule.

ALTER TABLE public.items ADD COLUMN receive_into_quality boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.items.receive_into_quality IS 'Les réceptions d''achat de l''article entrent en stock « contrôle qualité ».';

DO $migration$
DECLARE _def text := pg_get_functiondef('public.inventory_catalog_save(text,jsonb,uuid)'::regprocedure); _new text;
BEGIN
  _new := replace(_def, $$'shelf_life_days','serial_equipment_on_receipt'];$$,
                         $$'shelf_life_days','serial_equipment_on_receipt','receive_into_quality'];$$);
  _new := replace(_new, $$ELSIF k IN ('active','is_default','serial_equipment_on_receipt') THEN$$,
                         $$ELSIF k IN ('active','is_default','serial_equipment_on_receipt','receive_into_quality') THEN$$);
  IF length(_new) - length(_def) <> 2 * length($$,'receive_into_quality'$$) THEN
    RAISE EXCEPTION 'V346 : inventory_catalog_save ne correspond pas à la définition attendue de V344';
  END IF;
  EXECUTE _new;
END $migration$;

INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('stock_type_change','Inventory','Changement de type de stock','CS-','CS-YYYY-#####','yearly',56);

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('inventory.stock_status','inventory','stock_status','Libérer, bloquer ou mettre au rebut du stock en contrôle qualité ou bloqué');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
  ('admin','inventory.stock_status'),('inventory_manager','inventory.stock_status'),('inventory_controller','inventory.stock_status');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'inventory.stock_status' FROM public.erp_roles r
 WHERE r.is_system AND r.code IN ('admin','inventory_manager','inventory_controller')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE TABLE public.item_stock_types (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL,
  quality_qty numeric NOT NULL DEFAULT 0 CHECK (quality_qty >= 0),
  blocked_qty numeric NOT NULL DEFAULT 0 CHECK (blocked_qty >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, item_id, warehouse_id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id)
);
COMMENT ON TABLE public.item_stock_types IS
  'Part du stock d''un article dans un dépôt en contrôle qualité ou bloquée ; le reste du stock est libre.';

CREATE TABLE public.stock_type_postings (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  document_number text NOT NULL,
  item_id uuid NOT NULL REFERENCES public.items(id),
  warehouse_id uuid NOT NULL,
  quantity numeric NOT NULL CHECK (quantity > 0),
  from_type text NOT NULL CHECK (from_type IN ('unrestricted','quality','blocked')),
  to_type text NOT NULL CHECK (to_type IN ('unrestricted','quality','blocked','scrapped')),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  movement_id uuid REFERENCES public.stock_movements(id),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, document_number),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id),
  CHECK (from_type <> to_type)
);
CREATE INDEX stock_type_postings_item ON public.stock_type_postings (tenant_id, item_id, created_at DESC);

-- Mouvements : réception en contrôle qualité, sortie du seul stock libre (sauf cas listés en tête).
CREATE FUNCTION public.apply_stock_movement_types() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _row public.item_stock_types%ROWTYPE; _on_hand numeric; _qty numeric; _from text; _take numeric;
BEGIN
  IF NEW.status <> 'posted' OR coalesce(NEW.quantity, 0) = 0 OR NEW.warehouse_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.quantity > 0 THEN
    IF NEW.movement_type = 'receipt' AND EXISTS (SELECT FROM public.items i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.item_id
                                                   AND i.receive_into_quality) THEN
      INSERT INTO public.item_stock_types (tenant_id, item_id, warehouse_id, quality_qty)
      VALUES (NEW.tenant_id, NEW.item_id, NEW.warehouse_id, NEW.quantity)
      ON CONFLICT (tenant_id, item_id, warehouse_id)
        DO UPDATE SET quality_qty = item_stock_types.quality_qty + EXCLUDED.quality_qty, updated_at = now();
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO _row FROM public.item_stock_types t
   WHERE t.tenant_id = NEW.tenant_id AND t.item_id = NEW.item_id AND t.warehouse_id = NEW.warehouse_id FOR UPDATE;
  IF NOT FOUND OR _row.quality_qty + _row.blocked_qty = 0 THEN RETURN NEW; END IF;
  _qty := -NEW.quantity;
  _from := nullif(current_setting('qerp.stock_type_issue', true), '');
  IF _from IN ('quality', 'blocked') THEN
    IF (_from = 'quality' AND _row.quality_qty < _qty) OR (_from = 'blocked' AND _row.blocked_qty < _qty) THEN
      RAISE EXCEPTION 'Quantité insuffisante dans ce type de stock' USING ERRCODE = 'QG055';
    END IF;
    IF _from = 'quality' THEN _row.quality_qty := _row.quality_qty - _qty; ELSE _row.blocked_qty := _row.blocked_qty - _qty; END IF;
  ELSIF NEW.reference_type = 'supplier_return' THEN
    _take := least(_row.blocked_qty, _qty); _row.blocked_qty := _row.blocked_qty - _take; _qty := _qty - _take;
    _take := least(_row.quality_qty, _qty); _row.quality_qty := _row.quality_qty - _take;
  END IF;
  SELECT coalesce(l.quantity_on_hand, 0) INTO _on_hand FROM public.item_locations l
   WHERE l.tenant_id = NEW.tenant_id AND l.item_id = NEW.item_id AND l.warehouse_id = NEW.warehouse_id;
  _on_hand := coalesce(_on_hand, 0);
  IF _on_hand < _row.quality_qty + _row.blocked_qty THEN
    IF NEW.reference_type IN ('inventory_count', 'inventory_count_campaign') THEN
      -- Écart d'inventaire : le stock compté prime ; la part restreinte est ramenée au stock réel (bloqué d'abord).
      _take := least(_row.blocked_qty, _row.quality_qty + _row.blocked_qty - greatest(_on_hand, 0));
      _row.blocked_qty := _row.blocked_qty - _take;
      _row.quality_qty := least(_row.quality_qty, greatest(_on_hand, 0) - _row.blocked_qty);
    ELSE
      RAISE EXCEPTION 'Stock en contrôle qualité ou bloqué : seul le stock libre (%) peut sortir',
        greatest(_on_hand - NEW.quantity - _row.quality_qty - _row.blocked_qty, 0) USING ERRCODE = 'QG055';
    END IF;
  END IF;
  UPDATE public.item_stock_types SET quality_qty = _row.quality_qty, blocked_qty = _row.blocked_qty, updated_at = now()
   WHERE tenant_id = NEW.tenant_id AND item_id = NEW.item_id AND warehouse_id = NEW.warehouse_id;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_stock_mov_types AFTER INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.apply_stock_movement_types();

-- Changement de type (libérer, bloquer, remettre en contrôle).
CREATE FUNCTION qerp_module_internal.change_stock_type(_item uuid, _warehouse uuid, _quantity numeric, _from text, _to text, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.item_stock_types%ROWTYPE; _on_hand numeric;
  _posting public.stock_type_postings%ROWTYPE;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'inventory.stock_status') THEN
    RAISE EXCEPTION 'Droit requis : inventory.stock_status' USING ERRCODE = '42501'; END IF;
  IF _from NOT IN ('unrestricted','quality','blocked') OR _to NOT IN ('unrestricted','quality','blocked') OR _from = _to
     OR coalesce(_quantity, 0) <= 0 OR nullif(btrim(_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Types de stock, quantité positive et motif requis' USING ERRCODE = 'QG055'; END IF;
  IF NOT EXISTS (SELECT FROM public.items i WHERE i.tenant_id = _tenant AND i.id = _item AND i.item_type = 'stock')
     OR NOT EXISTS (SELECT FROM public.warehouses w WHERE w.tenant_id = _tenant AND w.id = _warehouse) THEN
    RAISE EXCEPTION 'Article stocké ou dépôt introuvable dans la société' USING ERRCODE = '42501'; END IF;
  PERFORM public.lock_inventory_scope(_tenant, ARRAY[_warehouse], ARRAY[_item]);
  INSERT INTO public.item_stock_types (tenant_id, item_id, warehouse_id) VALUES (_tenant, _item, _warehouse) ON CONFLICT DO NOTHING;
  SELECT * INTO _row FROM public.item_stock_types t WHERE t.tenant_id = _tenant AND t.item_id = _item AND t.warehouse_id = _warehouse FOR UPDATE;
  SELECT coalesce(max(l.quantity_on_hand), 0) INTO _on_hand FROM public.item_locations l
   WHERE l.tenant_id = _tenant AND l.item_id = _item AND l.warehouse_id = _warehouse;
  IF (_from = 'unrestricted' AND _on_hand - _row.quality_qty - _row.blocked_qty < _quantity)
     OR (_from = 'quality' AND _row.quality_qty < _quantity) OR (_from = 'blocked' AND _row.blocked_qty < _quantity) THEN
    RAISE EXCEPTION 'Quantité insuffisante dans ce type de stock' USING ERRCODE = 'QG055'; END IF;
  UPDATE public.item_stock_types SET
    quality_qty = quality_qty - CASE WHEN _from = 'quality' THEN _quantity ELSE 0 END + CASE WHEN _to = 'quality' THEN _quantity ELSE 0 END,
    blocked_qty = blocked_qty - CASE WHEN _from = 'blocked' THEN _quantity ELSE 0 END + CASE WHEN _to = 'blocked' THEN _quantity ELSE 0 END,
    updated_at = now()
   WHERE tenant_id = _tenant AND item_id = _item AND warehouse_id = _warehouse;
  INSERT INTO public.stock_type_postings (tenant_id, document_number, item_id, warehouse_id, quantity, from_type, to_type, reason, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'stock_type_change', CURRENT_DATE), _item, _warehouse, _quantity, _from, _to,
          btrim(_reason), auth.uid())
  RETURNING * INTO _posting;
  RETURN to_jsonb(_posting);
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.change_stock_type(uuid, uuid, numeric, text, text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.change_stock_type(_item uuid, _warehouse uuid, _quantity numeric, _from text, _to text, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.change_stock_type($1,$2,$3,$4,$5,$6); END;$function$;
REVOKE ALL ON FUNCTION public.change_stock_type(uuid, uuid, numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_stock_type(uuid, uuid, numeric, text, text, text) TO authenticated;

-- Mise au rebut d'un stock en contrôle ou bloqué : ajustement négatif ordinaire (fonction interne de l'ajustement : droit inventory.adjust, valorisé au
-- coût moyen) qui puise dans ce type, plus le droit inventory.stock_status.
CREATE FUNCTION qerp_module_internal.scrap_restricted_stock(_item uuid, _warehouse uuid, _quantity numeric, _from text, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _movement uuid; _posting public.stock_type_postings%ROWTYPE;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'inventory.stock_status') THEN
    RAISE EXCEPTION 'Droit requis : inventory.stock_status' USING ERRCODE = '42501'; END IF;
  IF _from NOT IN ('quality','blocked') OR coalesce(_quantity, 0) <= 0 OR nullif(btrim(_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Type contrôle qualité ou bloqué, quantité positive et motif requis' USING ERRCODE = 'QG055'; END IF;
  PERFORM set_config('qerp.stock_type_issue', _from, true);
  PERFORM qerp_module_internal.create_stock_adjustment(_item, _warehouse, -_quantity, 0, CURRENT_DATE, btrim(_reason));
  PERFORM set_config('qerp.stock_type_issue', '', true);
  SELECT m.id INTO _movement FROM public.stock_movements m
   WHERE m.tenant_id = _tenant AND m.item_id = _item AND m.warehouse_id = _warehouse AND m.quantity = -_quantity
   ORDER BY m.created_at DESC LIMIT 1;
  INSERT INTO public.stock_type_postings (tenant_id, document_number, item_id, warehouse_id, quantity, from_type, to_type, reason, movement_id, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'stock_type_change', CURRENT_DATE), _item, _warehouse, _quantity, _from, 'scrapped',
          btrim(_reason), _movement, auth.uid())
  RETURNING * INTO _posting;
  RETURN to_jsonb(_posting);
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.scrap_restricted_stock(uuid, uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.scrap_restricted_stock(_item uuid, _warehouse uuid, _quantity numeric, _from text, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.scrap_restricted_stock($1,$2,$3,$4,$5); END;$function$;
REVOKE ALL ON FUNCTION public.scrap_restricted_stock(uuid, uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scrap_restricted_stock(uuid, uuid, numeric, text, text) TO authenticated;

-- Droits : lecture société, écriture par les seules fonctions.
ALTER TABLE public.item_stock_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_type_postings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.item_stock_types FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.stock_type_postings FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.item_stock_types, public.stock_type_postings FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.item_stock_types, public.stock_type_postings FROM authenticated;
GRANT SELECT ON public.item_stock_types, public.stock_type_postings TO authenticated;

DO $migration$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['item_stock_types','stock_type_postings'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(%L))) WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory', 'Inventory');
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
  END LOOP;
END $migration$;

SELECT public.install_tenant_isolation_triggers();
