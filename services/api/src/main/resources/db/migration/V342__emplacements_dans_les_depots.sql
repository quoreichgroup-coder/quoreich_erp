-- V342 — Emplacements dans les dépôts (lot STK-EMP, docs/audit-erp/45 §10 ; SAP WM / EWM comme référence).
-- Décisions du propriétaire du 18/12/2026 :
--   R1 entrée sans emplacement choisi → emplacement fixe de l'article dans le dépôt, sinon zone de réception ;
--   R2 sortie sans emplacement choisi → prélèvement automatique : emplacement fixe d'abord, puis FIFO des entrées ;
--   R3 passage d'un dépôt en « géré par emplacement » → tout son stock va dans l'emplacement de réception.
-- Un dépôt non géré par emplacement fonctionne exactement comme avant ; aucune des neuf fonctions qui écrivent des
-- mouvements n'est modifiée : la base répartit chaque mouvement sur les emplacements après le contrôle par dépôt.

-- Clé (société, id) des dépôts : les emplacements s'y rattachent par des clés composites (isolation des sociétés).
ALTER TABLE public.warehouses ADD CONSTRAINT warehouses_tenant_id_id_key UNIQUE (tenant_id, id);

-- ─── 1. Emplacements ────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.code_structures DROP CONSTRAINT code_structures_object_kind_check;
ALTER TABLE public.code_structures ADD CONSTRAINT code_structures_object_kind_check
  CHECK (object_kind IN ('functional_location','warehouse_bin'));

CREATE TABLE public.warehouse_bins (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9.\-/_=+;:]{0,39}$'),
  bin_type text NOT NULL DEFAULT 'storage' CHECK (bin_type IN ('receiving','storage','picking','quarantine')),
  structure_id uuid,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, warehouse_id, code),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, structure_id) REFERENCES public.code_structures(tenant_id, id)
);
COMMENT ON TABLE public.warehouse_bins IS 'Emplacements d''un dépôt (allée, travée, niveau…), codifiés par une structure de type warehouse_bin.';

-- Code en majuscules et conforme au masque de sa structure (s'il en a une) ; un emplacement qui porte du stock ne
-- se supprime pas et ne change ni de dépôt ni de code.
CREATE FUNCTION public.guard_warehouse_bin() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
DECLARE _s public.code_structures%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.item_bin_stock b WHERE b.bin_id = OLD.id AND b.quantity <> 0) THEN
      RAISE EXCEPTION 'Emplacement % non vide : il ne se supprime pas (désactivez-le)', OLD.code USING ERRCODE = 'QG052';
    END IF;
    RETURN OLD;
  END IF;
  NEW.code := upper(btrim(NEW.code));
  IF TG_OP = 'UPDATE' AND (NEW.code <> OLD.code OR NEW.warehouse_id <> OLD.warehouse_id)
     AND EXISTS (SELECT 1 FROM public.stock_movement_bins m WHERE m.bin_id = OLD.id) THEN
    RAISE EXCEPTION 'Emplacement % déjà mouvementé : son code et son dépôt ne changent plus', OLD.code USING ERRCODE = 'QG052';
  END IF;
  IF NEW.structure_id IS NOT NULL THEN
    SELECT * INTO _s FROM public.code_structures s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.structure_id;
    IF _s.object_kind <> 'warehouse_bin' THEN
      RAISE EXCEPTION 'La structure % ne code pas des emplacements de dépôt', _s.code USING ERRCODE = 'QG051';
    END IF;
    IF public.code_mask_level(_s.edit_mask, _s.level_ends, NEW.code) IS NULL THEN
      RAISE EXCEPTION 'Le code % ne respecte pas la structure % (masque %)', NEW.code, _s.code, _s.edit_mask USING ERRCODE = 'QG051';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

-- ─── 2. Dépôt géré par emplacement, emplacement fixe d'un article ───────────────────────────────────────────
ALTER TABLE public.warehouses
  ADD COLUMN bin_managed boolean NOT NULL DEFAULT false,
  ADD COLUMN receiving_bin_id uuid,
  ADD CONSTRAINT warehouses_receiving_bin_fkey FOREIGN KEY (tenant_id, receiving_bin_id)
    REFERENCES public.warehouse_bins(tenant_id, id);

CREATE TABLE public.item_fixed_bins (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  bin_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, item_id, warehouse_id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, bin_id) REFERENCES public.warehouse_bins(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (item_id) REFERENCES public.items(id) ON DELETE CASCADE
);
COMMENT ON TABLE public.item_fixed_bins IS 'Emplacement fixe d''un article dans un dépôt : entrées sans emplacement (R1) et premier prélèvement (R2).';

-- ─── 3. Stock par emplacement et détail des mouvements ──────────────────────────────────────────────────────
CREATE TABLE public.item_bin_stock (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL,
  bin_id uuid NOT NULL,
  quantity numeric NOT NULL DEFAULT 0,
  first_in_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bin_id, item_id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, bin_id) REFERENCES public.warehouse_bins(tenant_id, id)
);
CREATE INDEX item_bin_stock_item ON public.item_bin_stock (tenant_id, item_id, warehouse_id);
COMMENT ON COLUMN public.item_bin_stock.first_in_at IS 'Première entrée depuis que l''emplacement a été vidé : ordre FIFO des prélèvements (R2).';

CREATE TABLE public.stock_movement_bins (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  movement_id uuid NOT NULL REFERENCES public.stock_movements(id) ON DELETE CASCADE,
  bin_id uuid NOT NULL,
  quantity numeric NOT NULL CHECK (quantity <> 0),
  FOREIGN KEY (tenant_id, bin_id) REFERENCES public.warehouse_bins(tenant_id, id)
);
CREATE INDEX stock_movement_bins_movement ON public.stock_movement_bins (movement_id);
CREATE INDEX stock_movement_bins_bin ON public.stock_movement_bins (bin_id);

ALTER TABLE public.stock_movements ADD COLUMN bin_id uuid;
COMMENT ON COLUMN public.stock_movements.bin_id IS
  'Emplacement demandé (facultatif) ; la répartition réelle est dans stock_movement_bins.';

CREATE TRIGGER trg_guard_warehouse_bin BEFORE INSERT OR UPDATE OR DELETE ON public.warehouse_bins
  FOR EACH ROW EXECUTE FUNCTION public.guard_warehouse_bin();

-- Ajoute (ou retire) une quantité sur un emplacement et trace la ligne de détail du mouvement.
CREATE FUNCTION public.stock_bin_post(_tenant uuid, _item uuid, _warehouse uuid, _bin uuid, _qty numeric, _movement uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  INSERT INTO public.item_bin_stock (tenant_id, item_id, warehouse_id, bin_id, quantity, first_in_at)
  VALUES (_tenant, _item, _warehouse, _bin, _qty, CASE WHEN _qty > 0 THEN now() END)
  ON CONFLICT (bin_id, item_id) DO UPDATE SET
    quantity = public.item_bin_stock.quantity + excluded.quantity,
    first_in_at = CASE WHEN public.item_bin_stock.quantity <= 0 AND excluded.quantity > 0 THEN now()
                       WHEN public.item_bin_stock.quantity + excluded.quantity <= 0 THEN NULL
                       ELSE public.item_bin_stock.first_in_at END,
    updated_at = now();
  IF _movement IS NOT NULL THEN
    INSERT INTO public.stock_movement_bins (tenant_id, movement_id, bin_id, quantity) VALUES (_tenant, _movement, _bin, _qty);
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.stock_bin_post(uuid, uuid, uuid, uuid, numeric, uuid) FROM PUBLIC, anon, authenticated;

-- Répartit un mouvement validé d'un dépôt géré par emplacement (après le contrôle et la valorisation par dépôt).
CREATE FUNCTION public.apply_stock_movement_bins() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _w public.warehouses%ROWTYPE; _bin uuid; _remaining numeric; _take numeric; _row record; _negative boolean;
BEGIN
  IF NEW.status <> 'posted' OR coalesce(NEW.quantity, 0) = 0 OR NEW.warehouse_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO _w FROM public.warehouses w WHERE w.tenant_id = NEW.tenant_id AND w.id = NEW.warehouse_id;
  IF NOT coalesce(_w.bin_managed, false) THEN RETURN NEW; END IF;
  IF NEW.bin_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.warehouse_bins b
       WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.bin_id AND b.warehouse_id = NEW.warehouse_id AND b.active) THEN
    RAISE EXCEPTION 'Emplacement inconnu, inactif ou d''un autre dépôt' USING ERRCODE = 'QG052';
  END IF;

  IF NEW.quantity > 0 THEN
    -- R1 : emplacement choisi, sinon emplacement fixe actif de l'article, sinon zone de réception du dépôt.
    _bin := coalesce(NEW.bin_id,
      (SELECT f.bin_id FROM public.item_fixed_bins f JOIN public.warehouse_bins b ON b.id = f.bin_id AND b.active
        WHERE f.tenant_id = NEW.tenant_id AND f.item_id = NEW.item_id AND f.warehouse_id = NEW.warehouse_id),
      _w.receiving_bin_id);
    PERFORM public.stock_bin_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, _bin, NEW.quantity, NEW.id);
    RETURN NEW;
  END IF;

  _remaining := -NEW.quantity;
  IF NEW.bin_id IS NOT NULL THEN
    SELECT coalesce(sum(s.quantity), 0) INTO _take FROM public.item_bin_stock s WHERE s.bin_id = NEW.bin_id AND s.item_id = NEW.item_id;
    IF _take < _remaining THEN
      RAISE EXCEPTION 'Stock insuffisant dans l''emplacement choisi (disponible=%, demandé=%)', _take, _remaining USING ERRCODE = 'QG052';
    END IF;
    PERFORM public.stock_bin_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, NEW.bin_id, -_remaining, NEW.id);
    RETURN NEW;
  END IF;
  -- R2 : emplacement fixe d'abord, puis les autres dans l'ordre des entrées (FIFO), sur les seules quantités positives.
  FOR _row IN
    SELECT s.bin_id, s.quantity FROM public.item_bin_stock s
      LEFT JOIN public.item_fixed_bins f ON f.tenant_id = s.tenant_id AND f.item_id = s.item_id
        AND f.warehouse_id = s.warehouse_id AND f.bin_id = s.bin_id
     WHERE s.tenant_id = NEW.tenant_id AND s.item_id = NEW.item_id AND s.warehouse_id = NEW.warehouse_id AND s.quantity > 0
     ORDER BY (f.bin_id IS NULL), s.first_in_at NULLS LAST, s.bin_id
     FOR UPDATE OF s
  LOOP
    EXIT WHEN _remaining <= 0;
    _take := least(_remaining, _row.quantity);
    PERFORM public.stock_bin_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, _row.bin_id, -_take, NEW.id);
    _remaining := _remaining - _take;
  END LOOP;
  IF _remaining > 0 THEN
    SELECT coalesce(s.negative_stock_allowed, false) INTO _negative FROM public.inventory_settings s WHERE s.tenant_id = NEW.tenant_id;
    IF NOT coalesce(_negative, false) THEN
      RAISE EXCEPTION 'Stock des emplacements insuffisant pour cette sortie (manque %)', _remaining USING ERRCODE = 'QG052';
    END IF;
    -- Stock négatif autorisé par la société : le manque est porté par la zone de réception.
    PERFORM public.stock_bin_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, _w.receiving_bin_id, -_remaining, NEW.id);
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_stock_mov_bins AFTER INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.apply_stock_movement_bins();

-- R3 : passage en « géré par emplacement » = tout le stock du dépôt dans l'emplacement de réception ; un dépôt géré
-- par emplacement a toujours une zone de réception active de ce dépôt ; le retour arrière exige des emplacements vides.
CREATE FUNCTION public.guard_warehouse_bin_management() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  IF NEW.bin_managed AND (NEW.receiving_bin_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.warehouse_bins b
       WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.receiving_bin_id AND b.warehouse_id = NEW.id AND b.active)) THEN
    RAISE EXCEPTION 'Un dépôt géré par emplacement a besoin d''un emplacement de réception actif de ce dépôt' USING ERRCODE = 'QG052';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.bin_managed AND NOT NEW.bin_managed
     AND EXISTS (SELECT 1 FROM public.item_bin_stock s WHERE s.tenant_id = NEW.tenant_id AND s.warehouse_id = NEW.id AND s.quantity <> 0) THEN
    RAISE EXCEPTION 'Le dépôt % a encore du stock par emplacement : videz-le avant de revenir au dépôt sans emplacements', NEW.code
      USING ERRCODE = 'QG052';
  END IF;
  IF NEW.bin_managed AND (TG_OP = 'INSERT' OR NOT OLD.bin_managed) THEN
    INSERT INTO public.item_bin_stock (tenant_id, item_id, warehouse_id, bin_id, quantity, first_in_at)
    SELECT l.tenant_id, l.item_id, l.warehouse_id, NEW.receiving_bin_id, l.quantity_on_hand, now()
      FROM public.item_locations l
     WHERE l.tenant_id = NEW.tenant_id AND l.warehouse_id = NEW.id AND l.quantity_on_hand <> 0
    ON CONFLICT (bin_id, item_id) DO UPDATE SET quantity = excluded.quantity, first_in_at = excluded.first_in_at, updated_at = now();
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_guard_warehouse_bin_management AFTER INSERT OR UPDATE OF bin_managed, receiving_bin_id ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public.guard_warehouse_bin_management();

-- ─── 4. Transfert entre emplacements d'un même dépôt (rangement, réapprovisionnement de la préparation) ───────
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('bin_transfer','Inventory','Transfert entre emplacements','TE-','TE-YYYY-#####','yearly',53);

CREATE TABLE public.bin_transfers (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  number text NOT NULL,
  item_id uuid NOT NULL REFERENCES public.items(id),
  warehouse_id uuid NOT NULL,
  from_bin_id uuid NOT NULL,
  to_bin_id uuid NOT NULL,
  quantity numeric NOT NULL CHECK (quantity > 0),
  reason text,
  transfer_date date NOT NULL DEFAULT CURRENT_DATE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES public.warehouses(tenant_id, id),
  FOREIGN KEY (tenant_id, from_bin_id) REFERENCES public.warehouse_bins(tenant_id, id),
  FOREIGN KEY (tenant_id, to_bin_id) REFERENCES public.warehouse_bins(tenant_id, id),
  CHECK (from_bin_id <> to_bin_id)
);

-- Ni la quantité du dépôt ni la valorisation ne changent : seul le stock par emplacement bouge.
CREATE FUNCTION qerp_module_internal.transfer_between_bins(_item uuid, _from_bin uuid, _to_bin uuid, _quantity numeric, _reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _from public.warehouse_bins%ROWTYPE; _to public.warehouse_bins%ROWTYPE;
  _available numeric; _row public.bin_transfers%ROWTYPE;
BEGIN
  IF _tenant IS NULL OR NOT public.has_inventory_perm(auth.uid(), 'transfer') THEN
    RAISE EXCEPTION 'Droit insuffisant : transfert de stock' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _from FROM public.warehouse_bins b WHERE b.tenant_id = _tenant AND b.id = _from_bin;
  SELECT * INTO _to FROM public.warehouse_bins b WHERE b.tenant_id = _tenant AND b.id = _to_bin;
  IF _from.id IS NULL OR _to.id IS NULL OR _from.warehouse_id <> _to.warehouse_id OR NOT _to.active THEN
    RAISE EXCEPTION 'Emplacements introuvables, inactifs ou de dépôts différents' USING ERRCODE = 'QG052'; END IF;
  IF _from.id = _to.id OR coalesce(_quantity, 0) <= 0 THEN
    RAISE EXCEPTION 'Transfert vers le même emplacement ou quantité nulle' USING ERRCODE = 'QG052'; END IF;
  PERFORM public.lock_inventory_scope(_tenant, ARRAY[_from.warehouse_id], ARRAY[_item]);
  SELECT coalesce(sum(s.quantity), 0) INTO _available FROM public.item_bin_stock s
   WHERE s.tenant_id = _tenant AND s.bin_id = _from.id AND s.item_id = _item;
  IF _available < _quantity THEN
    RAISE EXCEPTION 'Stock insuffisant dans l''emplacement % (disponible=%, demandé=%)', _from.code, _available, _quantity
      USING ERRCODE = 'QG052'; END IF;
  INSERT INTO public.bin_transfers (tenant_id, number, item_id, warehouse_id, from_bin_id, to_bin_id, quantity, reason, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'bin_transfer', CURRENT_DATE), _item, _from.warehouse_id, _from.id, _to.id,
          _quantity, nullif(btrim(coalesce(_reason, '')), ''), auth.uid())
  RETURNING * INTO _row;
  PERFORM public.stock_bin_post(_tenant, _item, _from.warehouse_id, _from.id, -_quantity, NULL);
  PERFORM public.stock_bin_post(_tenant, _item, _from.warehouse_id, _to.id, _quantity, NULL);
  RETURN to_jsonb(_row) - 'tenant_id';
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.transfer_between_bins(uuid, uuid, uuid, numeric, text) FROM PUBLIC, anon, authenticated;
-- Point d'entrée public : garde commune du module (V161), corps dans qerp_module_internal.
CREATE FUNCTION public.transfer_between_bins(_item uuid, _from_bin uuid, _to_bin uuid, _quantity numeric, _reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.transfer_between_bins($1,$2,$3,$4,$5); END;$function$;
REVOKE ALL ON FUNCTION public.transfer_between_bins(uuid, uuid, uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_between_bins(uuid, uuid, uuid, numeric, text) TO authenticated;

-- ─── 5. Droits ──────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.warehouse_bins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_fixed_bins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_bin_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movement_bins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bin_transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.warehouse_bins FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.item_fixed_bins FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.item_bin_stock FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.stock_movement_bins FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.bin_transfers FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
-- Emplacements et emplacements fixes : même droit que les dépôts (V53).
CREATE POLICY "Paramétrage habilité" ON public.warehouse_bins FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'inventory.move'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'inventory.move'));
CREATE POLICY "Paramétrage habilité" ON public.item_fixed_bins FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'inventory.move'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'inventory.move'));
REVOKE ALL ON public.warehouse_bins, public.item_fixed_bins, public.item_bin_stock, public.stock_movement_bins, public.bin_transfers
  FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.item_bin_stock, public.stock_movement_bins, public.bin_transfers FROM authenticated;
GRANT SELECT ON public.item_bin_stock, public.stock_movement_bins, public.bin_transfers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.warehouse_bins, public.item_fixed_bins TO authenticated;

-- Appartenance des nouvelles tables (définition de V340) : structures de codification en Administration (V341),
-- transferts entre emplacements dans les Stocks.
CREATE OR REPLACE FUNCTION public.company_resource_module(_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE
 WHEN _name ~ '^eam_' OR _name='maintenance' THEN 'Maintenance'
 WHEN _name IN ('attachment_categories','attachment_settings','document_templates','document_template_versions','document_counters','ar_numbering_series','numbering_document_types','code_structures') THEN 'Admin'
 WHEN _name IN ('bin_transfers') THEN 'Inventory'
 WHEN _name IN ('request_document_edition','retry_document_edition') THEN 'AR'
 WHEN _name IN ('save_document_template','publish_document_template','set_default_document_template','install_purchase_order_templates','ensure_attachment_categories') THEN 'Admin'
 WHEN _name IN ('workflow_rules','workflow_instances') THEN 'AP'
 WHEN _name IN ('pr','po','gr') THEN 'Procurement'
 WHEN _name IN ('so','dn') THEN 'Sales'
 WHEN _name ~ '(crm|opportunit|contact)' THEN 'CRM'
 WHEN _name ~ '(^|_)(hr|payroll|employee|employees|my_time|time_request)(_|$)' THEN 'HR'
 WHEN _name ~ '(budget)' THEN 'Budget'
 WHEN _name ~ '(inventory|stock|^items$|^item_|warehouse|replenishment)' THEN 'Inventory'
 WHEN _name ~ '(treasury|bank_|cashflow|settlement)' THEN 'Treasury'
 WHEN _name ~ '(asset|depreciation)' THEN 'FixedAssets'
 WHEN _name ~ '(procurement|purchase|^po_|_po$|^gr_|grni|goods_receipt|requisition|rfq|import_file|tracking|shipment|landed_cost|customs)' THEN 'Procurement'
 WHEN _name ~ '(sales|quotation|quote|delivery|^so_|^dn_|customer_return)' THEN 'Sales'
 WHEN _name ~ '(expense)' THEN 'Expenses'
 WHEN _name ~ '(project)' THEN 'ProjectAccounting'
 WHEN _name ~ '(risk)' THEN 'RiskManagement'
 WHEN _name ~ '(compliance)' THEN 'Compliance'
 WHEN _name ~ '(^ar_|_ar_|customer|dunning|receivable)' THEN 'AR'
 WHEN _name ~ '(^ap_|_ap_|supplier|payable|withholding)' THEN 'AP'
 WHEN _name ~ '(report|annex|consolidated_cfo|ai_analysis)' THEN 'Reporting'
 WHEN _name ~ '(accounting|^gl_|chart|journal|fiscal|period|analytic|tax_code|posting|framework|syscohada|^currency|^exchange_rate|^fx_|^payments?$|^mapping_|quality_rule|^import_profiles$|^import_settings$)' THEN 'GL'
 WHEN _name IN ('issued_documents','document_attachments') THEN 'Reporting'
 ELSE NULL END
$function$;

-- Comme toutes les tables du module Stocks (V161) : fermées quand le module est désactivé dans la société.
DO $migration$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['warehouse_bins','item_fixed_bins','item_bin_stock','stock_movement_bins','bin_transfers'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(%L))) WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory', 'Inventory');
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
  END LOOP;
END $migration$;

-- Nouvelles clés étrangères entre tables de société : la garde d'isolation les couvre (V55).
SELECT public.install_tenant_isolation_triggers();
