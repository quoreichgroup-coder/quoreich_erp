-- Tenant catalogue. Existing item identities and document codes remain stable.
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('inventory.manage_catalog','inventory','manage_catalog','Créer et modifier les articles'),
 ('inventory.manage_prices','inventory','manage_prices','Gérer les prix du catalogue'),
 ('inventory.import','inventory','import','Importer le catalogue des articles'),
 ('inventory.assign_equipment','inventory','assign_equipment','Affecter les équipements');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
SELECT r.code,p.code FROM public.erp_system_roles r CROSS JOIN public.erp_permission_catalog p
WHERE r.code IN ('admin','inventory_manager')
  AND p.code IN ('inventory.manage_catalog','inventory.manage_prices','inventory.import','inventory.assign_equipment');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code=r.code
WHERE r.is_system AND p.permission_code IN ('inventory.manage_catalog','inventory.manage_prices','inventory.import','inventory.assign_equipment')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE TABLE public.inventory_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (btrim(code)<>''), name text NOT NULL CHECK (btrim(name)<>''),
  active boolean NOT NULL DEFAULT true, precision integer NOT NULL DEFAULT 2 CHECK (precision BETWEEN 0 AND 9),
  UNIQUE (tenant_id,code), UNIQUE (tenant_id,name), UNIQUE (id,tenant_id)
);
-- Item series have an independent, non-periodic identity. Store their locked counter
-- with the prefix/width; invoice document_counters are keyed by document type and period.
CREATE TABLE public.inventory_item_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (btrim(code)<>''), name text NOT NULL CHECK (btrim(name)<>''),
  active boolean NOT NULL DEFAULT true, prefix text NOT NULL CHECK (length(btrim(prefix)) BETWEEN 1 AND 32),
  width integer NOT NULL DEFAULT 6 CHECK (width BETWEEN 1 AND 15),
  next_number bigint NOT NULL DEFAULT 1 CHECK (next_number BETWEEN 1 AND 1000000000000000),
  is_default boolean NOT NULL DEFAULT false CHECK (NOT is_default OR active),
  UNIQUE (tenant_id,code), UNIQUE (id,tenant_id)
);
CREATE UNIQUE INDEX inventory_item_series_default ON public.inventory_item_series(tenant_id) WHERE is_default;
CREATE UNIQUE INDEX warehouses_catalog_id_tenant ON public.warehouses(id,tenant_id);
CREATE TABLE public.inventory_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (btrim(code)<>''), name text NOT NULL CHECK (btrim(name)<>''),
  active boolean NOT NULL DEFAULT true,
  default_unit_id uuid, default_item_type text CHECK (default_item_type IN ('stock','non_stock','service')),
  default_warehouse_id uuid, account_set_id uuid, series_id uuid,
  FOREIGN KEY (default_unit_id,tenant_id) REFERENCES public.inventory_units(id,tenant_id),
  FOREIGN KEY (default_warehouse_id,tenant_id) REFERENCES public.warehouses(id,tenant_id),
  FOREIGN KEY (account_set_id,tenant_id) REFERENCES public.posting_account_sets(id,tenant_id),
  FOREIGN KEY (series_id,tenant_id) REFERENCES public.inventory_item_series(id,tenant_id),
  UNIQUE (tenant_id,code), UNIQUE (tenant_id,name), UNIQUE (id,tenant_id)
);
ALTER TABLE public.items
  ADD COLUMN category_id uuid, ADD COLUMN unit_id uuid, ADD COLUMN series_id uuid, ADD COLUMN external_id text,
  ADD COLUMN sales_price_currency text CHECK (sales_price_currency ~ '^[A-Z]{3}$'),
  ADD COLUMN procurement_mode text NOT NULL DEFAULT 'purchased' CHECK (procurement_mode IN ('purchased','manufactured','mixed')),
  ADD COLUMN usage_tags text[] NOT NULL DEFAULT '{}',
  ADD FOREIGN KEY (category_id,tenant_id) REFERENCES public.inventory_categories(id,tenant_id),
  ADD FOREIGN KEY (unit_id,tenant_id) REFERENCES public.inventory_units(id,tenant_id),
  ADD FOREIGN KEY (series_id,tenant_id) REFERENCES public.inventory_item_series(id,tenant_id);
CREATE UNIQUE INDEX items_catalog_external ON public.items(tenant_id,external_id) WHERE external_id IS NOT NULL;

-- Equal historical labels in the same company map to one identity. Distinct spelling is
-- preserved; the generated import code cannot collide after punctuation/accent normalization.
INSERT INTO public.inventory_units(tenant_id,code,name)
SELECT t.id,'UNIT','unit' FROM public.tenants t;
INSERT INTO public.inventory_units(tenant_id,code,name)
SELECT DISTINCT i.tenant_id,'U-'||md5(i.unit),i.unit FROM public.items i WHERE btrim(i.unit)<>'' AND i.unit<>'unit';
INSERT INTO public.inventory_categories(tenant_id,code,name)
SELECT DISTINCT i.tenant_id,'C-'||md5(i.category),i.category FROM public.items i WHERE btrim(i.category)<>'';
INSERT INTO public.inventory_item_series(tenant_id,code,name,prefix,is_default)
SELECT t.id,'GENERAL','Série générale','ART-',true FROM public.tenants t;
UPDATE public.items i SET unit_id=u.id FROM public.inventory_units u WHERE u.tenant_id=i.tenant_id AND u.name=i.unit;
UPDATE public.items i SET category_id=c.id FROM public.inventory_categories c WHERE c.tenant_id=i.tenant_id AND c.name=i.category;
-- Existing prices did not record currency. Preserve every original amount unconfirmed.
-- A BEFORE trigger still supplies the legacy zero after distinguishing an omitted amount.
ALTER TABLE public.items ALTER COLUMN selling_price DROP DEFAULT;

CREATE FUNCTION public.inventory_seed_catalog() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO public.inventory_units(tenant_id,code,name) VALUES (NEW.id,'UNIT','unit');
  INSERT INTO public.inventory_item_series(tenant_id,code,name,prefix,is_default)
    VALUES (NEW.id,'GENERAL','Série générale','ART-',true);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.inventory_seed_catalog() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER aa_seed_inventory_catalog AFTER INSERT ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.inventory_seed_catalog();

DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['inventory_units','inventory_categories','inventory_item_series'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',tab);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',tab);
    EXECUTE format('CREATE POLICY catalogue_read ON public.%I FOR SELECT TO authenticated USING
      (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.can_access_alert_module(''Inventory'')))',tab);
  END LOOP;
END $$;
DROP POLICY "Création habilitée" ON public.items;
DROP POLICY "Modification habilitée" ON public.items;
DROP POLICY "Lecture société" ON public.items;
CREATE POLICY catalogue_read ON public.items FOR SELECT TO authenticated USING
 (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())) AND
 ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))
  OR (SELECT public.can_access_alert_module('Sales'))));
CREATE POLICY catalogue_insert ON public.items FOR INSERT TO authenticated WITH CHECK
 (tenant_id=public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(),'inventory.manage_catalog'));
CREATE POLICY catalogue_update ON public.items FOR UPDATE TO authenticated USING
 (tenant_id=public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(),'inventory.manage_catalog')) WITH CHECK
 (tenant_id=public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(),'inventory.manage_catalog'));

-- Legacy direct writes also need the explicit price right (including the reference purchase price).
CREATE FUNCTION public.inventory_guard_catalog_prices() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='INSERT' AND NEW.selling_price IS NULL THEN
    IF NEW.sales_price_currency IS NOT NULL THEN RAISE EXCEPTION 'Devise sans prix' USING ERRCODE='22023'; END IF;
    NEW.selling_price:=0;
  ELSIF TG_OP='UPDATE' AND current_user IN ('qerp_api','authenticated','anon') AND OLD.sales_price_currency IS NULL
     AND NEW.sales_price_currency IS NOT NULL AND OLD.selling_price=0 AND NEW.selling_price=0 THEN
    RAISE EXCEPTION 'Confirmer le montant zéro et la devise via le catalogue' USING ERRCODE='22023';
  END IF;
  IF current_user IN ('qerp_api','authenticated','anon') AND
     ((TG_OP='INSERT' AND (NEW.unit_cost<>0 OR NEW.selling_price<>0 OR NEW.sales_price_currency IS NOT NULL)) OR
      (TG_OP='UPDATE' AND (NEW.unit_cost,NEW.selling_price,NEW.sales_price_currency) IS DISTINCT FROM
                          (OLD.unit_cost,OLD.selling_price,OLD.sales_price_currency)))
     AND NOT public.has_permission(auth.uid(),'inventory.manage_prices') THEN
    RAISE EXCEPTION 'Droit requis : inventory.manage_prices' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.inventory_guard_catalog_prices() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER inventory_catalog_prices BEFORE INSERT OR UPDATE OF unit_cost,selling_price,sales_price_currency ON public.items
FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_catalog_prices();

-- Check history only for identity changes/deletions. Inspect actual foreign keys so
-- future document and equipment lines that cite an item receive the same protection.
CREATE FUNCTION public.inventory_catalog_item_used(_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ref record; used boolean;
BEGIN
  FOR ref IN
    SELECT DISTINCT n.nspname,c.relname,a.attname
    FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN LATERAL generate_subscripts(f.conkey,1) k(pos)
    JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=f.conkey[k.pos]
    JOIN pg_attribute target ON target.attrelid=f.confrelid AND target.attnum=f.confkey[k.pos]
    WHERE f.contype='f' AND f.confrelid='public.items'::regclass AND target.attname='id' AND n.nspname='public'
  LOOP
    EXECUTE format('SELECT EXISTS(SELECT FROM %I.%I WHERE %I=$1)',ref.nspname,ref.relname,ref.attname) INTO used USING _id;
    IF used THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.inventory_catalog_item_used(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Legacy clients identify a unit or category by the exact, case-sensitive label.
-- The private helper can create that identity only for settings writers or owner fixtures.
CREATE FUNCTION public.inventory_catalog_label(_table text,_tenant uuid,_label text,_current uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ref uuid; enabled boolean; prefix text;
BEGIN
  IF _table='inventory_units' THEN prefix:='U-';
  ELSIF _table='inventory_categories' THEN prefix:='C-';
  ELSE RAISE EXCEPTION 'Référentiel inconnu' USING ERRCODE='22023'; END IF;
  IF nullif(btrim(_label),'') IS NULL THEN RAISE EXCEPTION 'Libellé de référence obligatoire' USING ERRCODE='22023'; END IF;
  IF auth.uid() IS NOT NULL AND public.get_user_tenant_id(auth.uid()) IS DISTINCT FROM _tenant THEN
    RAISE EXCEPTION 'Société incorrecte' USING ERRCODE='42501';
  END IF;
  EXECUTE format('SELECT id,active FROM public.%I WHERE tenant_id=$1 AND name=$2 FOR SHARE',_table)
    INTO ref,enabled USING _tenant,_label;
  IF ref IS NULL THEN
    IF auth.uid() IS NOT NULL AND NOT public.has_permission(auth.uid(),'inventory.settings') THEN
      RAISE EXCEPTION 'Création de référence : droit inventory.settings requis' USING ERRCODE='42501';
    END IF;
    EXECUTE format('INSERT INTO public.%I(tenant_id,code,name) VALUES ($1,$2,$3) ON CONFLICT (tenant_id,name) DO NOTHING',_table)
      USING _tenant,prefix||md5(_label),_label;
    EXECUTE format('SELECT id,active FROM public.%I WHERE tenant_id=$1 AND name=$2 FOR SHARE',_table)
      INTO STRICT ref,enabled USING _tenant,_label;
  END IF;
  IF NOT enabled AND ref IS DISTINCT FROM _current THEN RAISE EXCEPTION 'Référence inactive' USING ERRCODE='QG017'; END IF;
  RETURN ref;
END $$;
REVOKE ALL ON FUNCTION public.inventory_catalog_label(text,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inventory_catalog_item_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  category_row public.inventory_categories%ROWTYPE;
  series_row public.inventory_item_series%ROWTYPE;
  label text; candidate text; sequence_value bigint;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.quantity_on_hand<>0 OR public.inventory_catalog_item_used(OLD.id) THEN
      RAISE EXCEPTION 'Article utilisé : suppression impossible' USING ERRCODE='QG015';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP='INSERT' OR NEW.category_id IS DISTINCT FROM OLD.category_id OR NEW.category IS DISTINCT FROM OLD.category THEN
    IF NEW.category_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.category_id IS DISTINCT FROM OLD.category_id) THEN
      SELECT c.* INTO STRICT category_row FROM public.inventory_categories c
      WHERE c.tenant_id=NEW.tenant_id AND c.id=NEW.category_id AND c.active FOR SHARE;
      NEW.category:=category_row.name;
    ELSIF TG_OP='UPDATE' AND NEW.category_id IS DISTINCT FROM OLD.category_id THEN
      NEW.category:=NULL;
    ELSIF nullif(btrim(NEW.category),'') IS NOT NULL THEN
      NEW.category_id:=public.inventory_catalog_label('inventory_categories',NEW.tenant_id,NEW.category,NEW.category_id);
      SELECT c.* INTO category_row FROM public.inventory_categories c WHERE c.id=NEW.category_id;
    ELSE
      NEW.category_id:=NULL;
      NEW.category:=NULL;
    END IF;
  END IF;
  IF TG_OP='INSERT' OR NEW.unit_id IS DISTINCT FROM OLD.unit_id OR NEW.unit IS DISTINCT FROM OLD.unit THEN
    IF NEW.unit_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.unit_id IS DISTINCT FROM OLD.unit_id) THEN
      SELECT u.name INTO STRICT label FROM public.inventory_units u
      WHERE u.tenant_id=NEW.tenant_id AND u.id=NEW.unit_id AND u.active FOR SHARE;
      NEW.unit:=label;
    ELSE
      NEW.unit_id:=public.inventory_catalog_label('inventory_units',NEW.tenant_id,NEW.unit,NEW.unit_id);
    END IF;
  END IF;

  IF (TG_OP='INSERT' OR NEW.default_warehouse_id IS DISTINCT FROM OLD.default_warehouse_id)
     AND NEW.default_warehouse_id IS NOT NULL AND NOT EXISTS (
       SELECT FROM public.warehouses w WHERE w.tenant_id=NEW.tenant_id AND w.id=NEW.default_warehouse_id AND w.status='active' FOR SHARE) THEN
    RAISE EXCEPTION 'Dépôt inconnu ou inactif dans la société' USING ERRCODE='QG017';
  END IF;
  IF TG_OP='INSERT' OR NEW.code IS DISTINCT FROM OLD.code OR NEW.series_id IS DISTINCT FROM OLD.series_id THEN
    -- The same lock orders explicit codes, series configuration and allocations across series sharing a prefix.
    PERFORM pg_advisory_xact_lock(hashtextextended('inventory-catalog-series:'||NEW.tenant_id::text,0));
    IF NEW.series_id IS NOT NULL THEN
      SELECT s.* INTO STRICT series_row FROM public.inventory_item_series s
      WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.series_id AND (s.active OR (TG_OP='UPDATE' AND s.id=OLD.series_id));
    END IF;
    IF nullif(btrim(NEW.code),'') IS NULL THEN
      IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Le code article ne peut être effacé' USING ERRCODE='QG015'; END IF;
      SELECT s.* INTO STRICT series_row FROM public.inventory_item_series s
      WHERE s.tenant_id=NEW.tenant_id AND s.active AND
        CASE WHEN coalesce(NEW.series_id,category_row.series_id) IS NULL THEN s.is_default
             ELSE s.id=coalesce(NEW.series_id,category_row.series_id) END FOR UPDATE;
      sequence_value:=series_row.next_number;
      LOOP
        IF length(sequence_value::text)>series_row.width THEN
          RAISE EXCEPTION 'Série article épuisée : %',series_row.code USING ERRCODE='QG015';
        END IF;
        candidate:=series_row.prefix||lpad(sequence_value::text,series_row.width,'0');
        sequence_value:=sequence_value+1;
        EXIT WHEN NOT EXISTS (SELECT FROM public.items i WHERE i.tenant_id=NEW.tenant_id AND i.code=candidate);
      END LOOP;
      NEW.code:=candidate;
      NEW.series_id:=series_row.id;
      UPDATE public.inventory_item_series SET next_number=sequence_value WHERE id=series_row.id;
    END IF;
  END IF;

  IF TG_OP='UPDATE' AND (NEW.code IS DISTINCT FROM OLD.code OR NEW.item_type IS DISTINCT FROM OLD.item_type
     OR NEW.unit_id IS DISTINCT FROM OLD.unit_id OR (NEW.unit_id IS NULL AND NEW.unit IS DISTINCT FROM OLD.unit))
     AND (OLD.quantity_on_hand<>0 OR public.inventory_catalog_item_used(OLD.id)) THEN
    RAISE EXCEPTION 'Article utilisé : le code, le type et l’unité de base sont protégés' USING ERRCODE='QG015';
  END IF;
  IF TG_OP='UPDATE' AND OLD.status='active' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.quantity_on_hand<>0 OR EXISTS (SELECT FROM public.item_locations l WHERE l.item_id=OLD.id AND l.quantity_on_hand<>0)
       OR EXISTS (SELECT FROM public.stock_valuation_layers l WHERE l.item_id=OLD.id AND l.qty_remaining<>0) THEN
      RAISE EXCEPTION 'Archivage impossible : stock restant' USING ERRCODE='QG015';
    END IF;
    IF EXISTS (SELECT FROM public.requisition_lines l JOIN public.purchase_requisitions r ON r.id=l.requisition_id
      WHERE l.item_id=OLD.id AND r.tenant_id=OLD.tenant_id AND r.po_id IS NULL
        AND r.status IN ('draft','submitted','pending_approval','approved')) THEN
      RAISE EXCEPTION 'Archivage impossible : demande d’achat ouverte' USING ERRCODE='QG015';
    END IF;
    IF EXISTS (SELECT FROM public.po_lines l JOIN public.purchase_orders o ON o.id=l.po_id
      WHERE l.item_id=OLD.id AND o.tenant_id=OLD.tenant_id AND o.status IN ('draft','submitted','pending_approval','approved','ordered','partially_received','received')
        AND l.quantity+public.po_line_returned(l.id,true)>coalesce((SELECT sum(g.quantity_received) FROM public.gr_lines g
             JOIN public.goods_receipts r ON r.id=g.gr_id WHERE g.po_line_id=l.id AND r.status='completed'),0))
      OR EXISTS (SELECT FROM public.so_lines l JOIN public.sales_orders o ON o.id=l.so_id
        WHERE l.item_id=OLD.id AND o.tenant_id=OLD.tenant_id AND o.status IN ('draft','pending_approval','confirmed','partially_delivered')
          AND l.quantity>coalesce(l.quantity_delivered,0)) THEN
      RAISE EXCEPTION 'Archivage impossible : commande non soldée' USING ERRCODE='QG015';
    END IF;
    IF EXISTS (SELECT FROM public.inventory_campaign_lines l JOIN public.inventory_campaigns c ON c.id=l.campaign_id
      WHERE l.item_id=OLD.id AND l.tenant_id=OLD.tenant_id AND c.state IN ('counting','submitted')) THEN
      RAISE EXCEPTION 'Archivage impossible : campagne ouverte' USING ERRCODE='QG015';
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN no_data_found THEN
  RAISE EXCEPTION 'Référence catalogue inconnue ou inactive dans la société' USING ERRCODE='QG017';
END $$;
REVOKE ALL ON FUNCTION public.inventory_catalog_item_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_inventory_catalog_item BEFORE INSERT OR DELETE OR UPDATE OF category_id,category,unit_id,unit,series_id,
 code,status,item_type,default_warehouse_id,selling_price,sales_price_currency ON public.items
FOR EACH ROW EXECUTE FUNCTION public.inventory_catalog_item_guard();

-- Serialize the creation of new commitments with an archive or identity change; a
-- document may keep its historical item even when that item is no longer selectable.
CREATE FUNCTION public.inventory_catalog_line_item_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.item_id IS NULL THEN RETURN NEW; END IF;
  PERFORM FROM public.items i WHERE i.id=NEW.item_id AND i.status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article inactif ou introuvable' USING ERRCODE='QG015'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.inventory_catalog_line_item_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER catalogue_po_item BEFORE INSERT OR UPDATE OF item_id ON public.po_lines
 FOR EACH ROW EXECUTE FUNCTION public.inventory_catalog_line_item_guard();
CREATE TRIGGER catalogue_so_item BEFORE INSERT OR UPDATE OF item_id ON public.so_lines
 FOR EACH ROW EXECUTE FUNCTION public.inventory_catalog_line_item_guard();
CREATE TRIGGER catalogue_pr_item BEFORE INSERT OR UPDATE OF item_id,requisition_id ON public.requisition_lines
 FOR EACH ROW EXECUTE FUNCTION public.inventory_catalog_line_item_guard();
CREATE FUNCTION public.inventory_catalog_reopen_requisition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item record;
BEGIN
  IF NEW.po_id IS NULL AND NEW.status IN ('draft','submitted','pending_approval','approved')
    AND (OLD.po_id IS NOT NULL OR OLD.status NOT IN ('draft','submitted','pending_approval','approved')) THEN
    FOR item IN SELECT i.status FROM public.items i WHERE i.tenant_id=NEW.tenant_id AND EXISTS
      (SELECT FROM public.requisition_lines l WHERE l.item_id=i.id AND l.requisition_id=NEW.id) ORDER BY i.id FOR SHARE
    LOOP
      IF item.status<>'active' THEN RAISE EXCEPTION 'Demande : article inactif' USING ERRCODE='QG015'; END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.inventory_catalog_reopen_requisition() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER catalogue_pr_reopen BEFORE UPDATE OF status,po_id ON public.purchase_requisitions
 FOR EACH ROW EXECUTE FUNCTION public.inventory_catalog_reopen_requisition();
-- A frozen inventory can include inactive opening balances (V140). Those rows must
-- still be countable, while the item lock serializes opening against archival.
CREATE FUNCTION public.inventory_catalog_campaign_item_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM FROM public.items i WHERE i.id=NEW.item_id AND i.tenant_id=NEW.tenant_id
    AND (i.status='active' OR NEW.expected<>0 OR EXISTS
      (SELECT FROM public.item_locations l JOIN public.inventory_campaigns c ON c.warehouse_id=l.warehouse_id
       WHERE l.item_id=i.id AND c.id=NEW.campaign_id AND c.tenant_id=i.tenant_id)) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article devenu inactif, rouvrir la campagne' USING ERRCODE='QG015'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.inventory_catalog_campaign_item_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER catalogue_campaign_item BEFORE INSERT ON public.inventory_campaign_lines
 FOR EACH ROW EXECUTE FUNCTION public.inventory_catalog_campaign_item_guard();

-- Private DML shared by the four save actions. Only the checked action's allowlist
-- supplies column names; all user values stay bound as JSON through typed record conversion.
CREATE FUNCTION public.inventory_catalog_save(_action text,_data jsonb,_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  tab text; fields text[]; k text; value text; number numeric;
  id_value uuid; existing jsonb; result jsonb; category_row public.inventory_categories%ROWTYPE;
  cols text; values_sql text; assign_sql text; unknown text; key_value uuid;
BEGIN
  IF _tenant IS DISTINCT FROM public.get_user_tenant_id(auth.uid()) OR _tenant IS NULL OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Inventory');
  IF _action='save_item' THEN
    tab:='items';
    fields:=ARRAY['code','name','category','unit','category_id','unit_id','series_id','external_id','item_type',
      'selling_price','unit_cost','sales_price_currency','procurement_mode','usage_tags','default_warehouse_id',
      'account_set_id','status','reorder_level','safety_stock','max_stock','abc_class','valuation_method'];
    IF NOT public.has_permission(auth.uid(),'inventory.manage_catalog') THEN
      RAISE EXCEPTION 'Droit requis : inventory.manage_catalog' USING ERRCODE='42501';
    END IF;
  ELSE
    IF NOT public.has_permission(auth.uid(),'inventory.settings') THEN
      RAISE EXCEPTION 'Droit requis : inventory.settings' USING ERRCODE='42501';
    END IF;
    fields:=ARRAY['code','name','active'];
    CASE _action
      WHEN 'save_unit' THEN tab:='inventory_units'; fields:=fields||ARRAY['precision'];
      WHEN 'save_series' THEN tab:='inventory_item_series'; fields:=fields||ARRAY['prefix','width','next_number','is_default'];
      WHEN 'save_category' THEN tab:='inventory_categories'; fields:=fields||ARRAY['default_unit_id','default_item_type','default_warehouse_id','account_set_id','series_id'];
      ELSE RAISE EXCEPTION 'Action catalogue inconnue' USING ERRCODE='22023';
    END CASE;
  END IF;
  IF jsonb_typeof(_data) IS DISTINCT FROM 'object' OR _data='{}' THEN RAISE EXCEPTION 'Objet catalogue requis' USING ERRCODE='22023'; END IF;
  SELECT x INTO unknown FROM jsonb_object_keys(_data) x WHERE x<>'id' AND NOT (x=ANY(fields)) LIMIT 1;
  IF unknown IS NOT NULL THEN RAISE EXCEPTION 'Champ catalogue interdit : %',unknown USING ERRCODE='22023'; END IF;

  IF tab='inventory_item_series' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('inventory-catalog-series:'||_tenant::text,0));
  END IF;
  IF _data ? 'id' THEN
    id_value:=(_data->>'id')::uuid;
    EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.tenant_id=$1 AND t.id=$2 FOR UPDATE',tab)
      INTO existing USING _tenant,id_value;
    IF existing IS NULL THEN RAISE EXCEPTION 'Objet catalogue introuvable dans la société' USING ERRCODE='QG017'; END IF;
    _data:=_data-'id';
  END IF;
  FOR k,value IN SELECT e.key,e.value FROM jsonb_each_text(_data) e LOOP
    IF value IS NULL THEN
      IF NOT (k=ANY(ARRAY['category','category_id','series_id','default_unit_id','default_item_type','default_warehouse_id','account_set_id',
                          'external_id','sales_price_currency','selling_price','max_stock','abc_class','reorder_level'])) THEN
        RAISE EXCEPTION 'Valeur obligatoire : %',k USING ERRCODE='22023';
      END IF;
    ELSIF k=ANY(ARRAY['width','precision','next_number','selling_price','unit_cost','reorder_level','safety_stock','max_stock']) THEN
      IF value !~ '^[0-9]+([.][0-9]+)?$' THEN RAISE EXCEPTION 'Nombre invalide : %',k USING ERRCODE='22023'; END IF;
      number:=value::numeric;
      IF (k IN ('width','precision','next_number') AND number<>trunc(number))
        OR (k IN ('selling_price','unit_cost','reorder_level') AND (number<>trunc(number,2) OR number>=1e16)) THEN
        RAISE EXCEPTION 'Précision ou taille invalide : %',k USING ERRCODE='22023';
      END IF;
    ELSIF k IN ('active','is_default') THEN
      IF jsonb_typeof(_data->k)<>'boolean' THEN RAISE EXCEPTION 'Booléen requis : %',k USING ERRCODE='22023'; END IF;
    ELSIF k='usage_tags' THEN
      IF jsonb_typeof(_data->k)<>'array' THEN RAISE EXCEPTION 'Liste d’usages requise' USING ERRCODE='22023'; END IF;
      IF jsonb_array_length(_data->k)>32 OR EXISTS (
        SELECT FROM jsonb_array_elements(_data->k) e(v) WHERE jsonb_typeof(v)<>'string' OR length(btrim(v#>>'{}')) NOT BETWEEN 1 AND 80)
      THEN RAISE EXCEPTION 'Usage invalide' USING ERRCODE='22023'; END IF;
    ELSE
      IF jsonb_typeof(_data->k)<>'string' OR (btrim(value)='' AND NOT (tab='items' AND k='code' AND id_value IS NULL)) THEN
        RAISE EXCEPTION 'Texte invalide : %',k USING ERRCODE='22023';
      END IF;
    END IF;
  END LOOP;
  IF _data->>'status' NOT IN ('active','inactive') OR _data->>'abc_class' NOT IN ('A','B','C')
      OR _data->>'valuation_method' NOT IN ('CMP','FIFO') THEN
    RAISE EXCEPTION 'Statut, classe ABC ou méthode non valide' USING ERRCODE='22023';
  END IF;

  IF tab='items' THEN
    IF _data ? 'category' AND _data ? 'category_id' OR _data ? 'unit' AND _data ? 'unit_id' THEN
      RAISE EXCEPTION 'Fournir une seule référence par unité ou catégorie' USING ERRCODE='22023';
    END IF;
    IF _data->>'category' IS NOT NULL THEN
      key_value:=public.inventory_catalog_label('inventory_categories',_tenant,_data->>'category',(existing->>'category_id')::uuid);
      _data:=(_data-'category')||jsonb_build_object('category_id',key_value);
    END IF;
    IF _data ? 'unit' THEN
      key_value:=public.inventory_catalog_label('inventory_units',_tenant,_data->>'unit',(existing->>'unit_id')::uuid);
      _data:=(_data-'unit')||jsonb_build_object('unit_id',key_value);
    END IF;
    IF id_value IS NULL AND _data->>'category_id' IS NOT NULL THEN
      SELECT c.* INTO STRICT category_row FROM public.inventory_categories c
        WHERE c.tenant_id=_tenant AND c.id=(_data->>'category_id')::uuid AND c.active FOR SHARE;
      _data:=jsonb_strip_nulls(jsonb_build_object('unit_id',category_row.default_unit_id,'item_type',category_row.default_item_type,
        'default_warehouse_id',category_row.default_warehouse_id,'account_set_id',category_row.account_set_id,'series_id',category_row.series_id))||_data;
    END IF;
    IF _data ? 'selling_price' AND _data->>'selling_price' IS NULL THEN
      IF _data->>'sales_price_currency' IS NOT NULL THEN RAISE EXCEPTION 'Devise sans prix' USING ERRCODE='22023'; END IF;
      _data:=_data||'{"selling_price":0,"sales_price_currency":null}'::jsonb;
    END IF;
    -- Historical clients send complete records. Compare exact numerics with the
    -- locked row, including effective clearing of the price and its currency.
    IF _data ?| ARRAY['selling_price','unit_cost','sales_price_currency'] AND
       (existing IS NULL
        OR (_data ? 'selling_price' AND (_data->>'selling_price')::numeric IS DISTINCT FROM (existing->>'selling_price')::numeric)
        OR (_data ? 'unit_cost' AND (_data->>'unit_cost')::numeric IS DISTINCT FROM (existing->>'unit_cost')::numeric)
        OR (_data ? 'sales_price_currency' AND _data->>'sales_price_currency' IS DISTINCT FROM existing->>'sales_price_currency'))
        AND NOT public.has_permission(auth.uid(),'inventory.manage_prices') THEN
      RAISE EXCEPTION 'Droit requis : inventory.manage_prices' USING ERRCODE='42501';
    END IF;
    IF _data->>'sales_price_currency' IS NOT NULL AND NOT (_data ? 'selling_price')
       AND _data->>'sales_price_currency' IS DISTINCT FROM existing->>'sales_price_currency' THEN
      RAISE EXCEPTION 'Confirmer ensemble le montant et la devise du prix de vente' USING ERRCODE='22023';
    END IF;
    IF id_value IS NOT NULL AND _data ? 'account_set_id' AND _data->>'account_set_id' IS DISTINCT FROM existing->>'account_set_id'
       AND public.posting_lock_on(_tenant) AND public.posting_member_has_open_items('item',id_value) THEN
      RAISE EXCEPTION 'Jeu de comptes non modifiable : stock non nul' USING ERRCODE='QG026';
    END IF;
  ELSIF tab='inventory_units' AND id_value IS NOT NULL AND
      ((_data ? 'name' AND _data->>'name' IS DISTINCT FROM existing->>'name')
       OR (_data ? 'code' AND _data->>'code' IS DISTINCT FROM existing->>'code')) THEN
    PERFORM FROM public.items i WHERE i.tenant_id=_tenant AND i.unit_id=id_value ORDER BY i.id FOR UPDATE;
    IF EXISTS (SELECT FROM public.items i WHERE i.tenant_id=_tenant AND i.unit_id=id_value
      AND (i.quantity_on_hand<>0 OR public.inventory_catalog_item_used(i.id))) THEN
      RAISE EXCEPTION 'Unité utilisée : son symbole et son code sont protégés' USING ERRCODE='QG015';
    END IF;
  ELSIF tab='inventory_categories' THEN
    IF _data->>'default_unit_id' IS NOT NULL THEN
      PERFORM FROM public.inventory_units u WHERE u.id=(_data->>'default_unit_id')::uuid AND u.tenant_id=_tenant AND u.active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unité inconnue ou inactive dans la société' USING ERRCODE='QG017'; END IF;
    END IF;
    IF _data->>'series_id' IS NOT NULL THEN
      PERFORM FROM public.inventory_item_series s WHERE s.id=(_data->>'series_id')::uuid AND s.tenant_id=_tenant AND s.active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Série inconnue ou inactive dans la société' USING ERRCODE='QG017'; END IF;
    END IF;
    IF _data->>'default_warehouse_id' IS NOT NULL THEN
      PERFORM FROM public.warehouses w WHERE w.id=(_data->>'default_warehouse_id')::uuid AND w.tenant_id=_tenant AND w.status='active' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt inconnu ou inactif dans la société' USING ERRCODE='QG017'; END IF;
    END IF;
    IF _data->>'account_set_id' IS NOT NULL THEN
      PERFORM FROM public.posting_account_sets a WHERE a.id=(_data->>'account_set_id')::uuid AND a.tenant_id=_tenant AND a.kind='item' AND a.is_active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Jeu de comptes article inconnu ou inactif' USING ERRCODE='QG017'; END IF;
    END IF;
  ELSIF tab='inventory_item_series' THEN
    IF (_data->>'next_number')::bigint<(existing->>'next_number')::bigint THEN
      RAISE EXCEPTION 'Le compteur ne peut pas reculer' USING ERRCODE='22023';
    END IF;
    IF (_data->>'is_default')::boolean THEN
      UPDATE public.inventory_item_series s SET is_default=false WHERE s.tenant_id=_tenant AND s.is_default AND s.id IS DISTINCT FROM id_value;
    ELSIF (_data->>'is_default')::boolean=false AND (existing->>'is_default')::boolean THEN
      RAISE EXCEPTION 'Désigner une nouvelle série par défaut' USING ERRCODE='22023';
    END IF;
  END IF;

  IF _data='{}' THEN RETURN existing; END IF;
  SELECT string_agg(format('%I',x),',' ORDER BY x),string_agg(format('v.%I',x),',' ORDER BY x),
    string_agg(format('%I=v.%I',x,x),',' ORDER BY x) INTO cols,values_sql,assign_sql FROM jsonb_object_keys(_data) x;
  IF id_value IS NULL THEN
    EXECUTE format('INSERT INTO public.%1$I AS t(tenant_id,%2$s) SELECT $2,%3$s FROM jsonb_populate_record(NULL::public.%1$I,$1) v RETURNING to_jsonb(t)',
      tab,cols,values_sql) INTO result USING _data,_tenant;
  ELSE
    EXECUTE format('UPDATE public.%1$I t SET %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1) v WHERE t.tenant_id=$2 AND t.id=$3 RETURNING to_jsonb(t)',
      tab,assign_sql) INTO result USING _data,_tenant,id_value;
    IF result->>'name' IS DISTINCT FROM existing->>'name' THEN
      IF tab='inventory_units' THEN UPDATE public.items SET unit=result->>'name' WHERE tenant_id=_tenant AND unit_id=id_value;
      ELSIF tab='inventory_categories' THEN UPDATE public.items SET category=result->>'name' WHERE tenant_id=_tenant AND category_id=id_value;
      END IF;
    END IF;
  END IF;
  RETURN result;
EXCEPTION WHEN no_data_found THEN RAISE EXCEPTION 'Référence catalogue inconnue ou inactive dans la société' USING ERRCODE='QG017';
END $$;
REVOKE ALL ON FUNCTION public.inventory_catalog_save(text,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.inventory_catalog(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  tenant uuid:=public.get_user_tenant_id(auth.uid());
  perms jsonb; item_id uuid; ids uuid[]; changes jsonb; outcomes jsonb:='[]'; failed boolean:=false; error_message text;
BEGIN
  IF auth.uid() IS NULL OR tenant IS NULL THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501'; END IF;
  PERFORM public.require_company_module('Inventory');
  IF NOT public.can_access_alert_module('Inventory') THEN RAISE EXCEPTION 'Accès Stocks requis' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Objet catalogue requis' USING ERRCODE='22023'; END IF;
  CASE _action
    WHEN 'read' THEN
      IF _data<>'{}' THEN RAISE EXCEPTION 'La lecture ne prend aucun filtre' USING ERRCODE='22023'; END IF;
      SELECT jsonb_object_agg(p.code,public.has_permission(auth.uid(),p.code)) INTO perms
      FROM public.erp_permission_catalog p WHERE p.code IN ('inventory.settings','inventory.manage_catalog','inventory.manage_prices',
        'inventory.import','inventory.assign_equipment','inventory.export');
      RETURN jsonb_build_object(
        'units',coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.name,u.id) FROM public.inventory_units u WHERE u.tenant_id=tenant),'[]'),
        'categories',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name,c.id) FROM public.inventory_categories c WHERE c.tenant_id=tenant),'[]'),
        'series',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.code,s.id) FROM public.inventory_item_series s WHERE s.tenant_id=tenant),'[]'),
        'permissions',perms);
    WHEN 'save_item','save_unit','save_category','save_series' THEN
      RETURN public.inventory_catalog_save(_action,_data,tenant);
    WHEN 'bulk_items' THEN
      IF NOT public.has_permission(auth.uid(),'inventory.manage_catalog') THEN
        RAISE EXCEPTION 'Droit requis : inventory.manage_catalog' USING ERRCODE='42501';
      END IF;
      IF _data-ARRAY['ids','changes']<>'{}' OR jsonb_typeof(_data->'ids') IS DISTINCT FROM 'array'
        OR jsonb_typeof(_data->'changes') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Lot invalide' USING ERRCODE='22023'; END IF;
      IF jsonb_array_length(_data->'ids') NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Sélection de 1 à 500 articles requise' USING ERRCODE='22023'; END IF;
      changes:=_data->'changes';
      IF changes='{}' OR changes-ARRAY['category_id','unit_id','status','item_type','procurement_mode','usage_tags','default_warehouse_id',
        'account_set_id','selling_price','sales_price_currency','unit_cost','reorder_level','safety_stock','max_stock','abc_class']<>'{}' THEN
        RAISE EXCEPTION 'Champs de modification groupée invalides' USING ERRCODE='22023'; END IF;
      SELECT array_agg(v::uuid ORDER BY n) INTO ids FROM jsonb_array_elements_text(_data->'ids') WITH ORDINALITY e(v,n);
      IF cardinality(ids)<>(SELECT count(DISTINCT v) FROM unnest(ids) v) THEN RAISE EXCEPTION 'Sélection dupliquée ou vide' USING ERRCODE='22023'; END IF;
      -- Validate each write using the same rules. A private subtransaction gives callers
      -- specific row failures while rolling back every otherwise valid write in this batch.
      BEGIN
        PERFORM FROM public.items i WHERE i.tenant_id=tenant AND i.id=ANY(ids) ORDER BY i.id FOR UPDATE;
        FOREACH item_id IN ARRAY ids LOOP
          BEGIN
            PERFORM public.inventory_catalog_save('save_item',changes||jsonb_build_object('id',item_id),tenant);
            outcomes:=outcomes||jsonb_build_array(jsonb_build_object('id',item_id,'ok',true));
          EXCEPTION WHEN integrity_constraint_violation OR data_exception OR insufficient_privilege OR SQLSTATE 'QG015'
                    OR SQLSTATE 'QG017' OR SQLSTATE 'QG026' OR SQLSTATE 'QG037' THEN
            GET STACKED DIAGNOSTICS error_message=MESSAGE_TEXT;
            failed:=true;
            outcomes:=outcomes||jsonb_build_array(jsonb_build_object('id',item_id,'ok',false,'error',error_message));
          END;
        END LOOP;
        IF failed THEN RAISE EXCEPTION USING ERRCODE='P0167',MESSAGE='Annulation du lot'; END IF;
      EXCEPTION WHEN SQLSTATE 'P0167' THEN
        SELECT jsonb_agg(CASE WHEN (v->>'ok')::boolean THEN v||'{"ok":false,"error":"Lot annulé"}'::jsonb ELSE v END ORDER BY n)
          INTO outcomes FROM jsonb_array_elements(outcomes) WITH ORDINALITY e(v,n);
      END;
      RETURN jsonb_build_object('applied',NOT failed,'results',outcomes);
    ELSE RAISE EXCEPTION 'Action catalogue inconnue' USING ERRCODE='22023';
  END CASE;
END $$;
REVOKE ALL ON FUNCTION public.inventory_catalog(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.inventory_catalog(text,jsonb) TO authenticated;

CREATE OR REPLACE VIEW public.stock_valuation_view WITH(security_invoker=on) AS
WITH located AS (
  SELECT l.tenant_id,l.item_id,sum(l.quantity_on_hand) AS qty FROM public.item_locations l GROUP BY l.tenant_id,l.item_id
), quantities AS (
  SELECT l.tenant_id,l.item_id,l.warehouse_id,l.quantity_on_hand FROM public.item_locations l
  UNION ALL
  SELECT i.tenant_id,i.id,NULL::uuid,i.quantity_on_hand-coalesce(l.qty,0)
    FROM public.items i LEFT JOIN located l ON l.tenant_id=i.tenant_id AND l.item_id=i.id
    WHERE l.item_id IS NULL OR i.quantity_on_hand<>l.qty
)
SELECT i.tenant_id,i.id AS item_id,i.code,i.name,i.unit,q.warehouse_id,w.code AS warehouse_code,w.name AS warehouse_name,
  q.quantity_on_hand,i.average_cost,round(q.quantity_on_hand*coalesce(i.average_cost,0),2) AS stock_value
FROM public.items i JOIN quantities q ON q.tenant_id=i.tenant_id AND q.item_id=i.id
LEFT JOIN public.warehouses w ON w.id=q.warehouse_id AND w.tenant_id=i.tenant_id
WHERE i.item_type='stock' AND (i.status='active' OR q.quantity_on_hand<>0);

CREATE OR REPLACE VIEW public.inventory_kpis_view WITH(security_invoker=on) AS
SELECT i.tenant_id,count(*) FILTER(WHERE i.status='active') AS active_items,
  count(*) FILTER(WHERE i.status='active' AND coalesce(i.reorder_level,0)>0 AND i.quantity_on_hand<=i.reorder_level) AS low_stock_items,
  count(*) FILTER(WHERE i.status='active' AND i.quantity_on_hand<=0) AS out_of_stock_items,
  round(coalesce(sum(i.quantity_on_hand*i.average_cost),0),2) AS total_stock_value
FROM public.items i WHERE i.item_type='stock' GROUP BY i.tenant_id;

CREATE OR REPLACE VIEW public.inventory_valuation_by_category_view WITH(security_invoker=on) AS
WITH stock AS (
  SELECT i.* FROM public.items i WHERE i.item_type='stock' AND (i.status='active' OR i.quantity_on_hand<>0 OR EXISTS (SELECT FROM public.stock_valuation_layers l WHERE l.item_id=i.id AND l.qty_remaining<>0))
), fifo AS (
  SELECT i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie') AS category,sum(l.qty_remaining*l.cost_in) AS value
  FROM stock i LEFT JOIN public.stock_valuation_layers l ON l.item_id=i.id AND l.tenant_id=i.tenant_id
  GROUP BY i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie')
), cmp AS (
  SELECT i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie') AS category,count(*) AS items_count,
    sum(i.quantity_on_hand) AS total_qty,sum(i.quantity_on_hand*coalesce(i.average_cost,i.unit_cost,0)) AS value
  FROM stock i GROUP BY i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie')
)
SELECT a.tenant_id,a.category,a.items_count,a.total_qty,coalesce(f.value,0) AS fifo_value,a.value AS avg_cost_value,
  coalesce(f.value,0)-a.value AS variance FROM cmp a LEFT JOIN fifo f ON f.tenant_id=a.tenant_id AND f.category=a.category;

CREATE OR REPLACE VIEW public.stock_aging_view WITH(security_invoker=on) AS
SELECT l.tenant_id,CASE WHEN CURRENT_DATE-l.layer_date<=30 THEN '0-30 jours' WHEN CURRENT_DATE-l.layer_date<=60 THEN '31-60 jours'
  WHEN CURRENT_DATE-l.layer_date<=90 THEN '61-90 jours' ELSE '90+ jours' END AS age_bucket,
  sum(l.qty_remaining*l.cost_in) AS stock_value,sum(l.qty_remaining) AS qty_remaining,count(DISTINCT l.item_id) AS items_count
FROM public.stock_valuation_layers l JOIN public.items i ON i.id=l.item_id AND i.tenant_id=l.tenant_id
WHERE l.qty_remaining>0 AND i.item_type='stock'
GROUP BY l.tenant_id,CASE WHEN CURRENT_DATE-l.layer_date<=30 THEN '0-30 jours' WHEN CURRENT_DATE-l.layer_date<=60 THEN '31-60 jours'
  WHEN CURRENT_DATE-l.layer_date<=90 THEN '61-90 jours' ELSE '90+ jours' END;

CREATE OR REPLACE VIEW public.inventory_turnover_view WITH (security_invoker=on) AS
WITH cogs AS (
  SELECT i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie') AS category,
    sum(abs(m.quantity)*coalesce(m.unit_cost,i.average_cost,i.unit_cost,0)) AS cogs_12m
  FROM public.stock_movements m JOIN public.items i ON i.id=m.item_id AND i.tenant_id=m.tenant_id
  WHERE m.quantity<0 AND m.movement_date>=CURRENT_DATE-INTERVAL '365 days'
    AND m.movement_type NOT IN ('transfer_in','transfer_out','transfer')
  GROUP BY i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie')
), inv AS (
  SELECT i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie') AS category,
    sum(i.quantity_on_hand*coalesce(i.average_cost,i.unit_cost,0)) AS inv_value
  FROM public.items i WHERE i.item_type='stock' AND (i.status='active' OR i.quantity_on_hand<>0)
  GROUP BY i.tenant_id,coalesce(nullif(i.category,''),'Sans catégorie')
)
SELECT inv.tenant_id,inv.category,inv.inv_value,coalesce(c.cogs_12m,0) AS cogs_12m,
  CASE WHEN inv.inv_value>0 THEN round(coalesce(c.cogs_12m,0)/inv.inv_value,2) ELSE 0 END AS turnover_ratio,
  CASE WHEN c.cogs_12m>0 THEN round(365.0*inv.inv_value/c.cogs_12m,0) END AS days_on_hand
FROM inv LEFT JOIN cogs c USING (tenant_id,category);

CREATE OR REPLACE VIEW public.inventory_slow_moving_view WITH (security_invoker=on) AS
SELECT i.tenant_id,i.id AS item_id,i.code,i.name,i.category,i.quantity_on_hand,
  coalesce(i.average_cost,i.unit_cost,0) AS unit_cost,i.quantity_on_hand*coalesce(i.average_cost,i.unit_cost,0) AS stock_value,
  history.last_outbound_date,
  CASE WHEN history.last_negative IS NULL THEN 'Dormant'
       WHEN history.last_negative<CURRENT_DATE-INTERVAL '180 days' THEN 'Mort'
       WHEN history.last_negative<CURRENT_DATE-INTERVAL '90 days' THEN 'Lent' ELSE 'Actif' END AS movement_class
FROM public.items i CROSS JOIN LATERAL (
  SELECT max(m.movement_date) FILTER (WHERE m.movement_type NOT IN ('transfer_in','transfer_out','transfer','adjust_in','adjust_out')) AS last_outbound_date,
    max(m.movement_date) AS last_negative FROM public.stock_movements m WHERE m.item_id=i.id AND m.tenant_id=i.tenant_id AND m.quantity<0
) history WHERE i.item_type='stock' AND i.quantity_on_hand>0;

SELECT public.install_tenant_isolation_triggers();
