-- V343 — Lots et péremption (lot STK-LOT, étape 1 ; docs/audit-erp/45 §11 ; SAP gestion des lots comme référence,
-- périmètre validé par le propriétaire le 19/12/2026).
--   * suivi par article : aucun / lot / série (la série vient à l'étape 2) ; changement seulement sans stock ;
--   * lot unique par article (niveau « article » de SAP), péremption saisie ou calculée depuis la durée de vie ;
--   * entrée sans lot indiqué : lot créé par la base (numérotation interne LOT-, comme SAP) ;
--   * sortie sans lot indiqué : FEFO (péremption la plus proche), lots périmés exclus selon un paramètre de société ;
--   * transfert : la ligne d'arrivée reprend exactement les lots prélevés par la ligne de départ.
-- Aucune des neuf fonctions qui écrivent des mouvements n'est modifiée ; un article sans suivi ne change pas.

-- ─── 1. Suivi par article et paramètre de société ───────────────────────────────────────────────────────────
ALTER TABLE public.items
  ADD COLUMN tracking_mode text NOT NULL DEFAULT 'none' CHECK (tracking_mode IN ('none','batch','serial')),
  ADD COLUMN shelf_life_days integer CHECK (shelf_life_days IS NULL OR shelf_life_days > 0);
COMMENT ON COLUMN public.items.tracking_mode IS 'Suivi : none, batch (lots, V343), serial (numéros de série).';
COMMENT ON COLUMN public.items.shelf_life_days IS 'Durée de vie en jours : péremption d''un lot créé à l''entrée = date + durée.';

CREATE FUNCTION public.guard_item_tracking() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
BEGIN
  IF NEW.tracking_mode <> 'none' AND NEW.item_type <> 'stock' THEN
    RAISE EXCEPTION 'Seul un article stocké se suit par lot ou par numéro de série' USING ERRCODE = 'QG053';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
     AND (coalesce(OLD.quantity_on_hand, 0) <> 0 OR EXISTS (SELECT 1 FROM public.item_locations l
          WHERE l.tenant_id = OLD.tenant_id AND l.item_id = OLD.id AND l.quantity_on_hand <> 0)) THEN
    RAISE EXCEPTION 'Le suivi de l''article % ne change qu''avec un stock nul (comme SAP)', OLD.code USING ERRCODE = 'QG053';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_guard_item_tracking BEFORE INSERT OR UPDATE OF tracking_mode, item_type ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.guard_item_tracking();

ALTER TABLE public.inventory_settings
  ADD COLUMN expired_batch_policy text NOT NULL DEFAULT 'block_deliveries'
    CHECK (expired_batch_policy IN ('block_deliveries','block_all','allow'));
COMMENT ON COLUMN public.inventory_settings.expired_batch_policy IS
  'Lots périmés au prélèvement automatique : block_deliveries (exclus des livraisons), block_all (exclus partout), allow.';

-- La fiche article (inventory_catalog_save, V167) accepte le suivi et la durée de vie (ajouts contrôlés).
DO $migration$
DECLARE _def text := pg_get_functiondef('public.inventory_catalog_save(text,jsonb,uuid)'::regprocedure); _new text;
BEGIN
  _new := replace(_def, $$'account_set_id','status','reorder_level','safety_stock','max_stock','abc_class','valuation_method'];$$,
                         $$'account_set_id','status','reorder_level','safety_stock','max_stock','abc_class','valuation_method','tracking_mode','shelf_life_days'];$$);
  _new := replace(_new, $$'external_id','sales_price_currency','selling_price','max_stock','abc_class','reorder_level'])) THEN$$,
                         $$'external_id','sales_price_currency','selling_price','max_stock','abc_class','reorder_level','shelf_life_days'])) THEN$$);
  _new := replace(_new, $$ELSIF k=ANY(ARRAY['width','precision','next_number','selling_price','unit_cost','reorder_level','safety_stock','max_stock']) THEN$$,
                         $$ELSIF k=ANY(ARRAY['width','precision','next_number','selling_price','unit_cost','reorder_level','safety_stock','max_stock','shelf_life_days']) THEN$$);
  _new := replace(_new, $$IF (k IN ('width','precision','next_number') AND number<>trunc(number))$$,
                         $$IF (k IN ('width','precision','next_number','shelf_life_days') AND number<>trunc(number))$$);
  -- Quatre ajouts de « ,'shelf_life_days' » et un de « ,'tracking_mode' » : sinon la définition a changé depuis V167.
  IF length(_new) - length(_def) <> 4 * length($$,'shelf_life_days'$$) + length($$,'tracking_mode'$$) THEN
    RAISE EXCEPTION 'V343 : inventory_catalog_save ne correspond pas à la définition attendue de V167';
  END IF;
  EXECUTE _new;
END $migration$;

-- ─── 2. Lots, stock par lot, détail des mouvements ──────────────────────────────────────────────────────────
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('batch','Inventory','Lot','LOT-','LOT-YYYY-#####','yearly',54);

CREATE TABLE public.stock_batches (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  batch_number text NOT NULL CHECK (batch_number ~ '^[A-Za-z0-9][A-Za-z0-9.\-/_]{0,39}$'),
  production_date date,
  expiry_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, item_id, batch_number),
  CHECK (expiry_date IS NULL OR production_date IS NULL OR expiry_date >= production_date)
);
COMMENT ON TABLE public.stock_batches IS 'Lots d''un article (numéro unique par article, péremption).';

CREATE TABLE public.item_batch_stock (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  quantity numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, warehouse_id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, batch_id) REFERENCES public.stock_batches(tenant_id, id)
);
CREATE INDEX item_batch_stock_item ON public.item_batch_stock (tenant_id, item_id, warehouse_id);

CREATE TABLE public.stock_movement_batches (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  movement_id uuid NOT NULL REFERENCES public.stock_movements(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL,
  quantity numeric NOT NULL CHECK (quantity <> 0),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES public.stock_batches(tenant_id, id)
);
CREATE INDEX stock_movement_batches_movement ON public.stock_movement_batches (movement_id);
CREATE INDEX stock_movement_batches_batch ON public.stock_movement_batches (batch_id);

ALTER TABLE public.stock_movements
  ADD COLUMN batch_id uuid,
  ADD CONSTRAINT stock_movements_batch_fkey FOREIGN KEY (tenant_id, batch_id) REFERENCES public.stock_batches(tenant_id, id);
COMMENT ON COLUMN public.stock_movements.batch_id IS 'Lot demandé (facultatif) ; la répartition réelle est dans stock_movement_batches.';

CREATE FUNCTION public.stock_batch_post(_tenant uuid, _item uuid, _warehouse uuid, _batch uuid, _qty numeric, _movement uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  INSERT INTO public.item_batch_stock (tenant_id, item_id, warehouse_id, batch_id, quantity)
  VALUES (_tenant, _item, _warehouse, _batch, _qty)
  ON CONFLICT (batch_id, warehouse_id) DO UPDATE SET quantity = public.item_batch_stock.quantity + excluded.quantity, updated_at = now();
  INSERT INTO public.stock_movement_batches (tenant_id, movement_id, batch_id, quantity) VALUES (_tenant, _movement, _batch, _qty);
END $function$;
REVOKE ALL ON FUNCTION public.stock_batch_post(uuid, uuid, uuid, uuid, numeric, uuid) FROM PUBLIC, anon, authenticated;

-- Répartit un mouvement validé d'un article suivi par lot (après le contrôle et la valorisation par dépôt).
CREATE FUNCTION public.apply_stock_movement_batches() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _item public.items%ROWTYPE; _batch uuid; _remaining numeric; _take numeric; _row record; _policy text; _skip boolean;
BEGIN
  IF NEW.status <> 'posted' OR coalesce(NEW.quantity, 0) = 0 OR NEW.warehouse_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO _item FROM public.items i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.item_id;
  IF _item.tracking_mode IS DISTINCT FROM 'batch' THEN
    IF NEW.batch_id IS NOT NULL THEN
      RAISE EXCEPTION 'L''article % n''est pas suivi par lot', _item.code USING ERRCODE = 'QG053';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.batch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.stock_batches b
       WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id AND b.item_id = NEW.item_id) THEN
    RAISE EXCEPTION 'Lot inconnu pour l''article %', _item.code USING ERRCODE = 'QG053';
  END IF;

  IF NEW.quantity > 0 THEN
    -- Arrivée d'un transfert : exactement les lots prélevés par la ligne de départ (insérée avant dans la même instruction).
    IF NEW.reference_type = 'stock_transfer' AND NEW.batch_id IS NULL THEN
      FOR _row IN SELECT b.batch_id, -b.quantity AS quantity FROM public.stock_movement_batches b
                    JOIN public.stock_movements m ON m.id = b.movement_id
                   WHERE m.tenant_id = NEW.tenant_id AND m.reference_type = 'stock_transfer' AND m.reference_id = NEW.reference_id
                     AND m.movement_type = 'transfer_out' LOOP
        PERFORM public.stock_batch_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, _row.batch_id, _row.quantity, NEW.id);
      END LOOP;
      IF FOUND THEN RETURN NEW; END IF;
    END IF;
    _batch := NEW.batch_id;
    IF _batch IS NULL THEN
      INSERT INTO public.stock_batches (tenant_id, item_id, batch_number, production_date, expiry_date)
      VALUES (NEW.tenant_id, NEW.item_id, public.next_document_number(NEW.tenant_id, 'batch', NEW.movement_date), NEW.movement_date,
              CASE WHEN _item.shelf_life_days IS NOT NULL THEN NEW.movement_date + _item.shelf_life_days END)
      RETURNING id INTO _batch;
    END IF;
    PERFORM public.stock_batch_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, _batch, NEW.quantity, NEW.id);
    RETURN NEW;
  END IF;

  _remaining := -NEW.quantity;
  IF NEW.batch_id IS NOT NULL THEN
    SELECT coalesce(sum(s.quantity), 0) INTO _take FROM public.item_batch_stock s
     WHERE s.batch_id = NEW.batch_id AND s.warehouse_id = NEW.warehouse_id;
    IF _take < _remaining THEN
      RAISE EXCEPTION 'Stock insuffisant dans le lot choisi (disponible=%, demandé=%)', _take, _remaining USING ERRCODE = 'QG053';
    END IF;
    PERFORM public.stock_batch_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, NEW.batch_id, -_remaining, NEW.id);
    RETURN NEW;
  END IF;
  -- FEFO : péremption la plus proche d'abord, puis les lots sans péremption dans l'ordre de création.
  SELECT coalesce(s.expired_batch_policy, 'block_deliveries') INTO _policy FROM public.inventory_settings s WHERE s.tenant_id = NEW.tenant_id;
  _policy := coalesce(_policy, 'block_deliveries');
  FOR _row IN
    SELECT s.batch_id, s.quantity, b.expiry_date FROM public.item_batch_stock s JOIN public.stock_batches b ON b.id = s.batch_id
     WHERE s.tenant_id = NEW.tenant_id AND s.item_id = NEW.item_id AND s.warehouse_id = NEW.warehouse_id AND s.quantity > 0
     ORDER BY b.expiry_date NULLS LAST, b.created_at, b.id
     FOR UPDATE OF s
  LOOP
    EXIT WHEN _remaining <= 0;
    _skip := _row.expiry_date IS NOT NULL AND _row.expiry_date < NEW.movement_date
             AND (_policy = 'block_all' OR (_policy = 'block_deliveries' AND NEW.movement_type = 'delivery'));
    CONTINUE WHEN _skip;
    _take := least(_remaining, _row.quantity);
    PERFORM public.stock_batch_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, _row.batch_id, -_take, NEW.id);
    _remaining := _remaining - _take;
  END LOOP;
  IF _remaining > 0 THEN
    RAISE EXCEPTION 'Stock de lots utilisables insuffisant pour % (manque %, lots périmés exclus selon le paramétrage)', _item.code, _remaining
      USING ERRCODE = 'QG053';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_stock_mov_batches AFTER INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.apply_stock_movement_batches();

-- ─── 3. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.stock_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_batch_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movement_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.stock_batches FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.item_batch_stock FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.stock_movement_batches FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
-- Un lot peut être créé à l'avance (numéro du fournisseur) et sa péremption corrigée : droit « Mouvements de stock ».
CREATE POLICY "Paramétrage habilité" ON public.stock_batches FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'inventory.move'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'inventory.move'));
REVOKE ALL ON public.stock_batches, public.item_batch_stock, public.stock_movement_batches FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.item_batch_stock, public.stock_movement_batches FROM authenticated;
GRANT SELECT ON public.item_batch_stock, public.stock_movement_batches TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stock_batches TO authenticated;

-- Un lot qui a porté du stock ne se supprime pas et ne change ni d'article ni de numéro.
CREATE FUNCTION public.guard_stock_batch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
BEGIN
  IF (TG_OP = 'DELETE' OR NEW.item_id <> OLD.item_id OR NEW.batch_number <> OLD.batch_number)
     AND EXISTS (SELECT 1 FROM public.stock_movement_batches m WHERE m.batch_id = OLD.id) THEN
    RAISE EXCEPTION 'Lot % déjà mouvementé : il ne se supprime pas et ne change ni d''article ni de numéro', OLD.batch_number
      USING ERRCODE = 'QG053';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $function$;
CREATE TRIGGER trg_guard_stock_batch BEFORE UPDATE OR DELETE ON public.stock_batches
  FOR EACH ROW EXECUTE FUNCTION public.guard_stock_batch();

-- Comme toutes les tables du module Stocks (V161) : fermées quand le module est désactivé dans la société.
DO $migration$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['stock_batches','item_batch_stock','stock_movement_batches'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(%L))) WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory', 'Inventory');
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
  END LOOP;
END $migration$;

-- Nouvelles clés étrangères entre tables de société : la garde d'isolation les couvre (V55).
SELECT public.install_tenant_isolation_triggers();
