-- V344 — Numéros de série (lot STK-LOT, étape 2 ; docs/audit-erp/45 §11 ; SAP gestion des numéros de série comme
-- référence, périmètre validé par le propriétaire le 19/12/2026).
--   * article suivi « serial » : quantités entières, un numéro par unité, unique par article ;
--   * entrée : numéros indiqués (stock_movements.serial_numbers), sinon numéros créés par la base (SN-, comme la
--     création automatique de SAP) ; un numéro déjà sorti peut revenir (retour) ;
--   * sortie : numéros indiqués, sinon les plus anciens du dépôt ; transfert : les mêmes numéros changent de dépôt ;
--   * option par article « créer l'équipement à la réception » : à l'entrée dans un dépôt « parc » (garde des
--     équipements, V171), chaque numéro devient un équipement du registre, par la fonction du registre elle-même.
--     Hors parc, aucun équipement n'est créé : il réserverait le stock et bloquerait les ventes (règle de V171).

-- ─── 1. Article ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.items ADD COLUMN serial_equipment_on_receipt boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.items.serial_equipment_on_receipt IS
  'Article sérialisé : créer un équipement du registre à chaque entrée dans un dépôt parc (garde des équipements).';

-- La fiche article accepte l'option (même méthode que V343 : ajout contrôlé à inventory_catalog_save).
DO $migration$
DECLARE _def text := pg_get_functiondef('public.inventory_catalog_save(text,jsonb,uuid)'::regprocedure); _new text;
BEGIN
  _new := replace(_def, $$'valuation_method','tracking_mode','shelf_life_days'];$$,
                         $$'valuation_method','tracking_mode','shelf_life_days','serial_equipment_on_receipt'];$$);
  _new := replace(_new, $$ELSIF k IN ('active','is_default') THEN$$, $$ELSIF k IN ('active','is_default','serial_equipment_on_receipt') THEN$$);
  IF length(_new) - length(_def) <> 2 * length($$,'serial_equipment_on_receipt'$$) THEN
    RAISE EXCEPTION 'V344 : inventory_catalog_save ne correspond pas à la définition attendue de V343';
  END IF;
  EXECUTE _new;
END $migration$;

-- ─── 2. Numéros de série et détail des mouvements ───────────────────────────────────────────────────────────
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('serial','Inventory','Numéro de série','SN-','SN-YYYY-#####','yearly',55);

CREATE TABLE public.stock_serials (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  serial_number text NOT NULL CHECK (serial_number ~ '^[A-Za-z0-9][A-Za-z0-9.\-/_]{0,59}$'),
  status text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','issued')),
  warehouse_id uuid,
  equipment_id uuid,
  received_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, item_id, serial_number),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id),
  FOREIGN KEY (tenant_id, equipment_id) REFERENCES public.inventory_equipment(tenant_id, id),
  CHECK ((status = 'in_stock') = (warehouse_id IS NOT NULL))
);
CREATE INDEX stock_serials_stock ON public.stock_serials (tenant_id, item_id, warehouse_id) WHERE status = 'in_stock';
COMMENT ON TABLE public.stock_serials IS 'Numéros de série : un par unité d''un article suivi « serial », avec son dépôt et son équipement.';

CREATE TABLE public.stock_movement_serials (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  movement_id uuid NOT NULL REFERENCES public.stock_movements(id) ON DELETE CASCADE,
  serial_id uuid NOT NULL,
  FOREIGN KEY (tenant_id, serial_id) REFERENCES public.stock_serials(tenant_id, id)
);
CREATE INDEX stock_movement_serials_movement ON public.stock_movement_serials (movement_id);
CREATE INDEX stock_movement_serials_serial ON public.stock_movement_serials (serial_id);

ALTER TABLE public.stock_movements ADD COLUMN serial_numbers text[];
COMMENT ON COLUMN public.stock_movements.serial_numbers IS
  'Numéros de série demandés (facultatif) ; le détail réel est dans stock_movement_serials.';

-- Crée l'équipement d'un numéro entré dans un parc, par la fonction du registre (contrôles, événement, numérotation).
CREATE FUNCTION public.serial_equipment_on_receipt(_tenant uuid, _item public.items, _warehouse uuid, _serial uuid, _number text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _response jsonb; _equipment uuid;
BEGIN
  _response := public.inventory_equipment('save', jsonb_build_object(
    'expected_tenant_id', _tenant, 'request_id', gen_random_uuid(), 'name', _item.name, 'manufacturer_serial', _number,
    'origin', 'stock', 'item_id', _item.id, 'park_id', _warehouse, 'warehouse_id', _warehouse,
    'base_quantity', '1', 'base_unit', _item.unit, 'condition', 'serviceable'));
  _equipment := (_response->'equipment'->>'id')::uuid;
  UPDATE public.stock_serials SET equipment_id = _equipment WHERE id = _serial;
END $function$;
REVOKE ALL ON FUNCTION public.serial_equipment_on_receipt(uuid, public.items, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.apply_stock_movement_serials() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _item public.items%ROWTYPE; _qty integer; _number text; _serial public.stock_serials%ROWTYPE; _park boolean; _row record; _count integer;
BEGIN
  IF NEW.status <> 'posted' OR coalesce(NEW.quantity, 0) = 0 OR NEW.warehouse_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO _item FROM public.items i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.item_id;
  IF _item.tracking_mode IS DISTINCT FROM 'serial' THEN
    IF NEW.serial_numbers IS NOT NULL THEN
      RAISE EXCEPTION 'L''article % n''est pas suivi par numéro de série', _item.code USING ERRCODE = 'QG054';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.quantity <> trunc(NEW.quantity) THEN
    RAISE EXCEPTION 'Article % suivi par numéro de série : quantité entière obligatoire', _item.code USING ERRCODE = 'QG054';
  END IF;
  _qty := abs(NEW.quantity)::integer;
  IF NEW.serial_numbers IS NOT NULL AND (cardinality(NEW.serial_numbers) <> _qty
       OR (SELECT count(DISTINCT upper(x)) FROM unnest(NEW.serial_numbers) x) <> _qty) THEN
    RAISE EXCEPTION 'Il faut % numéros de série distincts pour ce mouvement', _qty USING ERRCODE = 'QG054';
  END IF;

  IF NEW.quantity > 0 THEN
    SELECT w.purpose = 'equipment_custody' INTO _park FROM public.warehouses w WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.warehouse_id;
    -- Arrivée d'un transfert : les numéros prélevés par la ligne de départ changent de dépôt.
    IF NEW.reference_type = 'stock_transfer' AND NEW.serial_numbers IS NULL THEN
      SELECT count(*) INTO _count FROM public.stock_movement_serials ms JOIN public.stock_movements m ON m.id = ms.movement_id
       WHERE m.tenant_id = NEW.tenant_id AND m.reference_type = 'stock_transfer' AND m.reference_id = NEW.reference_id AND m.movement_type = 'transfer_out';
      IF _count > 0 THEN
        FOR _row IN SELECT ms.serial_id FROM public.stock_movement_serials ms JOIN public.stock_movements m ON m.id = ms.movement_id
                     WHERE m.tenant_id = NEW.tenant_id AND m.reference_type = 'stock_transfer' AND m.reference_id = NEW.reference_id
                       AND m.movement_type = 'transfer_out' LOOP
          UPDATE public.stock_serials SET status = 'in_stock', warehouse_id = NEW.warehouse_id WHERE id = _row.serial_id;
          INSERT INTO public.stock_movement_serials (tenant_id, movement_id, serial_id) VALUES (NEW.tenant_id, NEW.id, _row.serial_id);
        END LOOP;
        RETURN NEW;
      END IF;
    END IF;
    FOR _i IN 1.._qty LOOP
      _number := CASE WHEN NEW.serial_numbers IS NOT NULL THEN btrim(NEW.serial_numbers[_i])
                      ELSE public.next_document_number(NEW.tenant_id, 'serial', NEW.movement_date) END;
      SELECT * INTO _serial FROM public.stock_serials s
       WHERE s.tenant_id = NEW.tenant_id AND s.item_id = NEW.item_id AND upper(s.serial_number) = upper(_number) FOR UPDATE;
      IF FOUND THEN
        IF _serial.status = 'in_stock' THEN
          RAISE EXCEPTION 'Numéro de série % déjà en stock pour l''article %', _number, _item.code USING ERRCODE = 'QG054';
        END IF;
        UPDATE public.stock_serials SET status = 'in_stock', warehouse_id = NEW.warehouse_id, received_at = now()
         WHERE id = _serial.id RETURNING * INTO _serial;
      ELSE
        INSERT INTO public.stock_serials (tenant_id, item_id, serial_number, status, warehouse_id)
        VALUES (NEW.tenant_id, NEW.item_id, _number, 'in_stock', NEW.warehouse_id) RETURNING * INTO _serial;
      END IF;
      INSERT INTO public.stock_movement_serials (tenant_id, movement_id, serial_id) VALUES (NEW.tenant_id, NEW.id, _serial.id);
      IF _item.serial_equipment_on_receipt AND coalesce(_park, false) AND _serial.equipment_id IS NULL THEN
        PERFORM public.serial_equipment_on_receipt(NEW.tenant_id, _item, NEW.warehouse_id, _serial.id, _serial.serial_number);
      END IF;
    END LOOP;
    RETURN NEW;
  END IF;

  IF NEW.serial_numbers IS NOT NULL THEN
    FOREACH _number IN ARRAY NEW.serial_numbers LOOP
      SELECT * INTO _serial FROM public.stock_serials s
       WHERE s.tenant_id = NEW.tenant_id AND s.item_id = NEW.item_id AND upper(s.serial_number) = upper(btrim(_number)) FOR UPDATE;
      IF NOT FOUND OR _serial.status <> 'in_stock' OR _serial.warehouse_id <> NEW.warehouse_id THEN
        RAISE EXCEPTION 'Numéro de série % absent du dépôt', _number USING ERRCODE = 'QG054';
      END IF;
      UPDATE public.stock_serials SET status = 'issued', warehouse_id = NULL WHERE id = _serial.id;
      INSERT INTO public.stock_movement_serials (tenant_id, movement_id, serial_id) VALUES (NEW.tenant_id, NEW.id, _serial.id);
    END LOOP;
    RETURN NEW;
  END IF;
  -- Sans numéro indiqué : les plus anciens entrés dans le dépôt.
  _count := 0;
  FOR _serial IN SELECT s.* FROM public.stock_serials s
     WHERE s.tenant_id = NEW.tenant_id AND s.item_id = NEW.item_id AND s.warehouse_id = NEW.warehouse_id AND s.status = 'in_stock'
     ORDER BY s.received_at, s.serial_number LIMIT _qty FOR UPDATE LOOP
    UPDATE public.stock_serials SET status = 'issued', warehouse_id = NULL WHERE id = _serial.id;
    INSERT INTO public.stock_movement_serials (tenant_id, movement_id, serial_id) VALUES (NEW.tenant_id, NEW.id, _serial.id);
    _count := _count + 1;
  END LOOP;
  IF _count < _qty THEN
    RAISE EXCEPTION 'Numéros de série en stock insuffisants pour % (manque %)', _item.code, _qty - _count USING ERRCODE = 'QG054';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_stock_mov_serials AFTER INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.apply_stock_movement_serials();

-- ─── 3. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.stock_serials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movement_serials ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.stock_serials FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.stock_movement_serials FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.stock_serials, public.stock_movement_serials FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.stock_serials, public.stock_movement_serials FROM authenticated;
GRANT SELECT ON public.stock_serials, public.stock_movement_serials TO authenticated;

DO $migration$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['stock_serials','stock_movement_serials'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(%L))) WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory', 'Inventory');
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
  END LOOP;
END $migration$;

SELECT public.install_tenant_isolation_triggers();
