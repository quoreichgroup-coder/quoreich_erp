-- V371 — Choix de l'emplacement sur les réceptions et les livraisons (ST-26, suite de V342 ; SAP : rangement et
-- prélèvement par emplacement). Une ligne de réception ou de livraison peut désigner l'emplacement ; le mouvement de
-- stock le porte et apply_stock_movement_bins (V342) l'applique. Sans emplacement, les règles R1 / R2 restent :
-- réception → emplacement fixe de l'article, sinon zone de réception ; sortie → emplacement fixe puis FIFO.
-- Un emplacement choisi sur une livraison fixe le dépôt de sortie ; il doit être actif et du dépôt de la réception.

ALTER TABLE public.gr_lines ADD COLUMN bin_id uuid REFERENCES public.warehouse_bins(id);
ALTER TABLE public.dn_lines ADD COLUMN bin_id uuid REFERENCES public.warehouse_bins(id);
COMMENT ON COLUMN public.gr_lines.bin_id IS 'Emplacement de rangement choisi (V371) ; vide = emplacement fixe de l''article, sinon zone de réception.';
COMMENT ON COLUMN public.dn_lines.bin_id IS 'Emplacement de prélèvement choisi (V371) ; vide = emplacement fixe puis FIFO.';

-- Ligne de réception : l'emplacement doit être actif et du dépôt de la réception (choisi avant les lignes).
CREATE FUNCTION public.guard_gr_line_bin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _wh uuid;
BEGIN
  IF NEW.bin_id IS NULL THEN RETURN NEW; END IF;
  SELECT g.warehouse_id INTO _wh FROM public.goods_receipts g WHERE g.id = NEW.gr_id;
  IF _wh IS NULL THEN
    RAISE EXCEPTION 'Choisissez le dépôt de réception avant l''emplacement' USING ERRCODE = 'QG052';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_bins b WHERE b.id = NEW.bin_id AND b.warehouse_id = _wh AND b.active) THEN
    RAISE EXCEPTION 'Emplacement inconnu, inactif ou d''un autre dépôt' USING ERRCODE = 'QG052';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_gr_line_bin() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_gr_line_bin BEFORE INSERT OR UPDATE OF bin_id ON public.gr_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_gr_line_bin();

-- Réception validée : chaque mouvement porte l'emplacement de sa ligne.
DO $migration$
DECLARE _def text := pg_get_functiondef('public.on_gr_completed()'::regprocedure);
  _old_cols text := E'reference_type, reference_id, created_by, warehouse_id)\n  SELECT NEW.tenant_id, COALESCE(gl.item_id, pl.item_id), ''receipt'', gl.quantity_received, COALESCE(pl.unit_cost, 0),\n         COALESCE(NEW.receipt_date, CURRENT_DATE), ''goods_receipt'', NEW.id, NEW.received_by, NEW.warehouse_id\n';
  _new_cols text := E'reference_type, reference_id, created_by, warehouse_id, bin_id)\n  SELECT NEW.tenant_id, COALESCE(gl.item_id, pl.item_id), ''receipt'', gl.quantity_received, COALESCE(pl.unit_cost, 0),\n         COALESCE(NEW.receipt_date, CURRENT_DATE), ''goods_receipt'', NEW.id, NEW.received_by, NEW.warehouse_id, gl.bin_id\n';
BEGIN
  IF position(_old_cols IN _def) = 0 THEN RAISE EXCEPTION 'V371 : on_gr_completed ne correspond pas à la définition attendue'; END IF;
  EXECUTE replace(_def, _old_cols, _new_cols);
END $migration$;

-- Livraison : emplacement par ligne (clé « bin_id » des lignes), qui fixe le dépôt de sortie.
DO $migration$
DECLARE _def text := pg_get_functiondef('qerp_module_internal.post_delivery(uuid,jsonb)'::regprocedure);
  _decl text := E'DECLARE\n  _s public.sales_orders%ROWTYPE;';
  _resolve text := E'      _warehouse:=public.resolve_inventory_outbound_warehouse(_tenant,_so_line.item_id,_quantity,nullif(_line->>''warehouse_id'','''')::uuid);';
  _dn_cols text := E'INSERT INTO public.dn_lines(dn_id, so_line_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id)\n    VALUES (_dn_id, _so_line.id, _so_line.item_id, _so_line.description, _quantity, _so_line.unit_price,';
  _mov text := E'(tenant_id, item_id, movement_type, quantity, unit_cost, movement_date, reference_type, reference_id, created_by, warehouse_id)\n      VALUES (_tenant, _so_line.item_id, ''delivery'', -_quantity, _cost, CURRENT_DATE, ''delivery_note'', _dn_id, auth.uid(), _warehouse);';
  _tax text := E'(SELECT id FROM public.tax_codes WHERE id = _so_line.tax_code_id AND is_active));';
  _bin_check text := E'    _bin := nullif(_line->>''bin_id'', '''')::uuid; _bin_wh := NULL;\n'
    || E'    IF _bin IS NOT NULL THEN\n'
    || E'      SELECT b.warehouse_id INTO _bin_wh FROM public.warehouse_bins b WHERE b.tenant_id = _tenant AND b.id = _bin AND b.active;\n'
    || E'      IF _bin_wh IS NULL OR (nullif(_line->>''warehouse_id'', '''') IS NOT NULL AND _bin_wh <> (_line->>''warehouse_id'')::uuid) THEN\n'
    || E'        RAISE EXCEPTION ''Emplacement inconnu, inactif ou d''''un autre dépôt'' USING ERRCODE = ''QG052'';\n'
    || E'      END IF;\n'
    || E'    END IF;\n';
BEGIN
  IF position(_decl IN _def) = 0 OR position(_resolve IN _def) = 0 OR position(_dn_cols IN _def) = 0 OR position(_mov IN _def) = 0
     OR (length(_def) - length(replace(_def, _tax, ''))) <> length(_tax) THEN
    RAISE EXCEPTION 'V371 : post_delivery ne correspond pas à la définition attendue';
  END IF;
  _def := replace(_def, _decl, E'DECLARE\n  _bin uuid;\n  _bin_wh uuid;\n  _s public.sales_orders%ROWTYPE;');
  _def := replace(_def, _dn_cols, _bin_check || E'    INSERT INTO public.dn_lines(dn_id, so_line_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id, bin_id)\n    VALUES (_dn_id, _so_line.id, _so_line.item_id, _so_line.description, _quantity, _so_line.unit_price,');
  _def := replace(_def, _resolve, E'      _warehouse:=public.resolve_inventory_outbound_warehouse(_tenant,_so_line.item_id,_quantity,coalesce(_bin_wh,nullif(_line->>''warehouse_id'','''')::uuid));');
  _def := replace(_def, _mov, E'(tenant_id, item_id, movement_type, quantity, unit_cost, movement_date, reference_type, reference_id, created_by, warehouse_id, bin_id)\n      VALUES (_tenant, _so_line.item_id, ''delivery'', -_quantity, _cost, CURRENT_DATE, ''delivery_note'', _dn_id, auth.uid(), _warehouse, _bin);');
  _def := replace(_def, _tax, E'(SELECT id FROM public.tax_codes WHERE id = _so_line.tax_code_id AND is_active), _bin);');
  EXECUTE _def;
END $migration$;

SELECT public.install_tenant_isolation_triggers();
