-- V348 — Unités alternatives des articles (lot STK-UOM ; docs/audit-erp/45 §6 bis, décision 5 ; SAP comme référence :
-- unités alternatives de la fiche article, facteur numérateur / dénominateur vers l'unité de base).
--   * le stock reste tenu dans l'unité de base de l'article ; une unité alternative vaut numérateur / dénominateur
--     unités de base (1 carton = 12 / 1 unités) ; une unité d'achat et une unité de vente proposées par défaut ;
--   * la conversion est exacte : une quantité qui tomberait sous la précision de l'unité de base est refusée (QG056),
--     jamais arrondie en silence ;
--   * le facteur est figé sur la pièce au moment de la saisie : un mouvement de stock saisi dans une unité alternative
--     garde l'unité et la quantité saisies (entry_unit_id, entry_quantity) ; changer un facteur ne modifie rien
--     de ce qui est déjà saisi ;
--   * Achats et Ventes convertissent par item_unit_to_base (contrat dans QERP-audits/FRONTIERES-MODULES.md §9).

CREATE TABLE public.item_units (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL,
  numerator numeric NOT NULL CHECK (numerator > 0),
  denominator numeric NOT NULL DEFAULT 1 CHECK (denominator > 0),
  purchase_default boolean NOT NULL DEFAULT false,
  sales_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, item_id, unit_id),
  FOREIGN KEY (unit_id, tenant_id) REFERENCES public.inventory_units(id, tenant_id)
);
CREATE UNIQUE INDEX item_units_purchase_default ON public.item_units (tenant_id, item_id) WHERE purchase_default AND active;
CREATE UNIQUE INDEX item_units_sales_default ON public.item_units (tenant_id, item_id) WHERE sales_default AND active;
COMMENT ON TABLE public.item_units IS
  'Unités alternatives d''un article : 1 unité = numerator / denominator unités de base. Le stock reste en unité de base.';

ALTER TABLE public.stock_movements ADD COLUMN entry_unit_id uuid REFERENCES public.inventory_units(id),
  ADD COLUMN entry_quantity numeric;
COMMENT ON COLUMN public.stock_movements.entry_unit_id IS 'Unité saisie quand elle diffère de l''unité de base (facteur figé à la saisie).';

-- Facteur : unités de base pour une unité donnée (1 pour l'unité de base de l'article).
CREATE FUNCTION qerp_module_internal.item_unit_factor(_item uuid, _unit uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _base uuid; _factor numeric;
BEGIN
  SELECT i.unit_id INTO _base FROM public.items i WHERE i.tenant_id = _tenant AND i.id = _item;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société' USING ERRCODE = '42501'; END IF;
  IF _unit IS NULL OR _unit = _base THEN RETURN 1; END IF;
  SELECT u.numerator / u.denominator INTO _factor FROM public.item_units u
   WHERE u.tenant_id = _tenant AND u.item_id = _item AND u.unit_id = _unit AND u.active;
  IF _factor IS NULL THEN RAISE EXCEPTION 'Unité non définie pour cet article' USING ERRCODE = 'QG056'; END IF;
  RETURN _factor;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.item_unit_factor(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Quantité en unité de base, exacte à la précision de l'unité de base.
CREATE FUNCTION qerp_module_internal.item_unit_to_base(_item uuid, _unit uuid, _quantity numeric) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _num numeric; _den numeric; _base uuid; _precision int; _result numeric;
BEGIN
  SELECT i.unit_id, coalesce(b.precision, 2) INTO _base, _precision FROM public.items i
    LEFT JOIN public.inventory_units b ON b.id = i.unit_id AND b.tenant_id = i.tenant_id
   WHERE i.tenant_id = _tenant AND i.id = _item;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société' USING ERRCODE = '42501'; END IF;
  IF _quantity IS NULL THEN RETURN NULL; END IF;
  IF _unit IS NULL OR _unit = _base THEN RETURN _quantity; END IF;
  SELECT u.numerator, u.denominator INTO _num, _den FROM public.item_units u
   WHERE u.tenant_id = _tenant AND u.item_id = _item AND u.unit_id = _unit AND u.active;
  IF _num IS NULL THEN RAISE EXCEPTION 'Unité non définie pour cet article' USING ERRCODE = 'QG056'; END IF;
  _result := _quantity * _num / _den;
  IF round(_result, _precision) <> _result THEN
    RAISE EXCEPTION 'Conversion inexacte : % unités de base, au-delà de la précision de l''unité de base (% décimales)',
      round(_result, _precision + 4), _precision USING ERRCODE = 'QG056';
  END IF;
  RETURN round(_result, _precision);
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.item_unit_to_base(uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;

-- Enregistrement des unités alternatives d'un article (remplace la liste) : droit de la fiche article.
CREATE FUNCTION qerp_module_internal.item_units_save(_item uuid, _units jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _base uuid; _row jsonb; _unit uuid;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'inventory.manage_catalog') THEN
    RAISE EXCEPTION 'Droit requis : inventory.manage_catalog' USING ERRCODE = '42501'; END IF;
  SELECT i.unit_id INTO _base FROM public.items i WHERE i.tenant_id = _tenant AND i.id = _item FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société' USING ERRCODE = '42501'; END IF;
  IF _base IS NULL THEN RAISE EXCEPTION 'Choisissez d''abord l''unité de base de l''article' USING ERRCODE = 'QG056'; END IF;
  IF jsonb_typeof(_units) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Liste d''unités requise' USING ERRCODE = '22023'; END IF;
  FOR _row IN SELECT value FROM jsonb_array_elements(_units) LOOP
    IF jsonb_typeof(_row) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(_row) k
         WHERE k NOT IN ('unit_id','numerator','denominator','purchase_default','sales_default','active')) > 0 THEN
      RAISE EXCEPTION 'Champ d''unité interdit' USING ERRCODE = '22023'; END IF;
    _unit := nullif(_row->>'unit_id', '')::uuid;
    IF _unit IS NULL OR _unit = _base THEN
      RAISE EXCEPTION 'Une unité alternative doit différer de l''unité de base' USING ERRCODE = 'QG056'; END IF;
    IF NOT EXISTS (SELECT FROM public.inventory_units u WHERE u.tenant_id = _tenant AND u.id = _unit AND u.active) THEN
      RAISE EXCEPTION 'Unité introuvable ou inactive dans la société' USING ERRCODE = '42501'; END IF;
    IF coalesce((_row->>'numerator')::numeric, 0) <= 0 OR coalesce((_row->>'denominator')::numeric, 1) <= 0 THEN
      RAISE EXCEPTION 'Facteur de conversion positif requis' USING ERRCODE = 'QG056'; END IF;
  END LOOP;
  IF (SELECT count(DISTINCT value->>'unit_id') <> count(*) FROM jsonb_array_elements(_units)) THEN
    RAISE EXCEPTION 'Une unité apparaît deux fois' USING ERRCODE = 'QG056'; END IF;
  DELETE FROM public.item_units WHERE tenant_id = _tenant AND item_id = _item;
  INSERT INTO public.item_units (tenant_id, item_id, unit_id, numerator, denominator, purchase_default, sales_default, active, updated_by)
  SELECT _tenant, _item, (r->>'unit_id')::uuid, (r->>'numerator')::numeric, coalesce((r->>'denominator')::numeric, 1),
         coalesce((r->>'purchase_default')::boolean, false), coalesce((r->>'sales_default')::boolean, false),
         coalesce((r->>'active')::boolean, true), auth.uid()
    FROM jsonb_array_elements(_units) r;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(u) ORDER BY u.numerator / u.denominator), '[]'::jsonb)
            FROM public.item_units u WHERE u.tenant_id = _tenant AND u.item_id = _item);
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.item_units_save(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- Unité saisie figée sur les mouvements créés dans la même opération (posée par les fonctions « _in_unit »).
CREATE FUNCTION public.stamp_stock_movement_entry_unit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
DECLARE _setting text := nullif(current_setting('qerp.entry_unit', true), ''); _parts text[];
BEGIN
  IF _setting IS NULL THEN RETURN NEW; END IF;
  _parts := string_to_array(_setting, '|');
  IF _parts[1]::uuid = NEW.item_id THEN
    NEW.entry_unit_id := _parts[2]::uuid;
    NEW.entry_quantity := sign(NEW.quantity) * abs(_parts[3]::numeric);
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_stock_mov_entry_unit BEFORE INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.stamp_stock_movement_entry_unit();

CREATE FUNCTION qerp_module_internal.create_stock_adjustment_in_unit(_item_id uuid, _warehouse_id uuid, _quantity numeric, _unit_id uuid,
  _unit_cost numeric, _movement_date date, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _base numeric := qerp_module_internal.item_unit_to_base(_item_id, _unit_id, _quantity);
  _factor numeric := qerp_module_internal.item_unit_factor(_item_id, _unit_id); _result uuid;
BEGIN
  IF _factor <> 1 THEN PERFORM set_config('qerp.entry_unit', _item_id || '|' || _unit_id || '|' || _quantity, true); END IF;
  _result := qerp_module_internal.create_stock_adjustment(_item_id, _warehouse_id, _base,
    CASE WHEN _unit_cost IS NULL THEN NULL ELSE _unit_cost / _factor END, _movement_date, _reason);
  PERFORM set_config('qerp.entry_unit', '', true);
  RETURN _result;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.create_stock_adjustment_in_unit(uuid, uuid, numeric, uuid, numeric, date, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION qerp_module_internal.transfer_stock_in_unit(_item_id uuid, _from_wh uuid, _to_wh uuid, _qty numeric, _unit_id uuid, _notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _base numeric := qerp_module_internal.item_unit_to_base(_item_id, _unit_id, _qty);
BEGIN
  IF qerp_module_internal.item_unit_factor(_item_id, _unit_id) <> 1 THEN
    PERFORM set_config('qerp.entry_unit', _item_id || '|' || _unit_id || '|' || _qty, true); END IF;
  PERFORM qerp_module_internal.transfer_stock(_item_id, _from_wh, _to_wh, _base, _notes);
  PERFORM set_config('qerp.entry_unit', '', true);
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.transfer_stock_in_unit(uuid, uuid, uuid, numeric, uuid, text) FROM PUBLIC, anon, authenticated;

-- Points d'entrée publics, gardés par le module Stocks.
CREATE FUNCTION public.item_unit_to_base(_item uuid, _unit uuid, _quantity numeric) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.item_unit_to_base($1,$2,$3); END;$function$;
CREATE FUNCTION public.item_units_save(_item uuid, _units jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.item_units_save($1,$2); END;$function$;
CREATE FUNCTION public.create_stock_adjustment_in_unit(_item_id uuid, _warehouse_id uuid, _quantity numeric, _unit_id uuid,
  _unit_cost numeric, _movement_date date, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.create_stock_adjustment_in_unit($1,$2,$3,$4,$5,$6,$7); END;$function$;
CREATE FUNCTION public.transfer_stock_in_unit(_item_id uuid, _from_wh uuid, _to_wh uuid, _qty numeric, _unit_id uuid, _notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); PERFORM qerp_module_internal.transfer_stock_in_unit($1,$2,$3,$4,$5,$6); END;$function$;
REVOKE ALL ON FUNCTION public.item_unit_to_base(uuid, uuid, numeric), public.item_units_save(uuid, jsonb),
  public.create_stock_adjustment_in_unit(uuid, uuid, numeric, uuid, numeric, date, text),
  public.transfer_stock_in_unit(uuid, uuid, uuid, numeric, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.item_unit_to_base(uuid, uuid, numeric), public.item_units_save(uuid, jsonb),
  public.create_stock_adjustment_in_unit(uuid, uuid, numeric, uuid, numeric, date, text),
  public.transfer_stock_in_unit(uuid, uuid, uuid, numeric, uuid, text) TO authenticated;

-- Droits : lecture société, écriture par la seule fonction.
ALTER TABLE public.item_units ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.item_units FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.item_units FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.item_units FROM authenticated;
GRANT SELECT ON public.item_units TO authenticated;
CREATE POLICY company_module_read ON public.item_units AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_insert ON public.item_units AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_update ON public.item_units AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Inventory'))) WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_delete ON public.item_units AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Inventory')));

SELECT public.install_tenant_isolation_triggers();
