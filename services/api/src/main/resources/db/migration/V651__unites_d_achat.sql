-- V651 : acheter dans l'unité du fournisseur (audit-erp/82, unités alternatives V348).
--
-- « 5 cartons à 7 000 » s'écrit tel quel sur la demande, la commande, la réception et la facture. La base convertit seule : la quantité et le
-- prix en unité de base gardent leurs colonnes, donc stock, rapprochement, budget et écritures ne changent pas. La saisie (unité, quantité,
-- prix) est figée sur la ligne et le facteur se lit entre les deux quantités : modifier l'article plus tard ne change pas une pièce.
-- Le prix de base n'est plus arrondi à quatre décimales : 100 / 7 × 7 000 redonne 100 000.

ALTER TABLE public.po_lines ALTER COLUMN fx_unit_cost TYPE numeric;
ALTER TABLE public.ap_invoice_lines ALTER COLUMN fx_unit_price TYPE numeric;

DO $$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['requisition_lines', 'po_lines', 'gr_lines', 'ap_invoice_lines', 'rfq_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%1$I
      ADD COLUMN entry_unit_id uuid REFERENCES public.inventory_units(id),
      ADD COLUMN entry_unit_code text, ADD COLUMN base_unit_code text,
      ADD COLUMN entry_quantity numeric(18,4),
      ADD CONSTRAINT %2$I CHECK (entry_unit_id IS NULL OR entry_quantity > 0)', _table, _table || '_entry_unit');
    EXECUTE format('CREATE INDEX %1$I ON public.%2$I(entry_unit_id) WHERE entry_unit_id IS NOT NULL', _table || '_entry_unit_idx', _table);
    IF _table IN ('requisition_lines', 'po_lines', 'ap_invoice_lines') THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN entry_unit_price numeric', _table);
    END IF;
  END LOOP;
END $$;
COMMENT ON COLUMN public.po_lines.entry_quantity IS 'Quantité dans l''unité d''achat ; quantity est sa conversion en unité de base.';
COMMENT ON COLUMN public.po_lines.entry_unit_price IS 'Prix dans l''unité d''achat et la devise de la pièce.';

-- Prix d'une unité de base. Douze décimales : une ligne d'un million d'unités reste juste au centime.
CREATE FUNCTION qerp_module_internal.unit_base_price(_price numeric, _num numeric, _den numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$ SELECT trim_scale(round(_price * _den / _num, 12)) $$;

-- La saisie fait foi : quantité et prix de base sont recalculés d'elle. Facteur : celui de la pièce d'origine, de la ligne, sinon de l'article.
CREATE FUNCTION qerp_module_internal.line_entry_unit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  _new jsonb := to_jsonb(NEW); _old jsonb; _patch jsonb; _src record; _item record; _unit uuid := (_new ->> 'entry_unit_id')::uuid;
  _keys text[] := ARRAY['entry_unit_id', 'entry_quantity', 'entry_unit_price', 'item_id', 'quantity', 'quantity_received', 'unit_cost', 'fx_unit_cost', 'unit_price', 'fx_unit_price', 'estimated_unit_cost'];
  _prices text[] := CASE TG_TABLE_NAME WHEN 'requisition_lines' THEN ARRAY['estimated_unit_cost'] WHEN 'po_lines' THEN ARRAY['unit_cost', 'fx_unit_cost']
                                       WHEN 'ap_invoice_lines' THEN ARRAY['unit_price', 'fx_unit_price'] ELSE ARRAY[]::text[] END;
  _qty_key text := CASE TG_TABLE_NAME WHEN 'gr_lines' THEN 'quantity_received' ELSE 'quantity' END;
  _item_id uuid := (_new ->> 'item_id')::uuid; _entry numeric := (_new ->> 'entry_quantity')::numeric; _num numeric; _den numeric; _code text; _qty numeric; _price numeric;
BEGIN
  -- Prix en devise tel que saisi : quatre décimales, comme avant l'élargissement de la colonne.
  IF _unit IS NULL THEN
    IF _prices[2] IS NOT NULL AND _new ->> _prices[2] IS NOT NULL THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(_prices[2], round((_new ->> _prices[2])::numeric, 4)));
    END IF;
    IF _new ->> 'entry_quantity' IS NOT NULL OR _new ->> 'entry_unit_code' IS NOT NULL THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object('entry_quantity', NULL, 'entry_unit_code', NULL, 'base_unit_code', NULL, 'entry_unit_price', NULL));
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    _old := to_jsonb(OLD);
    IF NOT EXISTS (SELECT FROM unnest(_keys) k WHERE _new -> k IS DISTINCT FROM _old -> k) THEN RETURN NEW; END IF;
  END IF;

  IF TG_TABLE_NAME IN ('po_lines', 'rfq_lines') THEN
    SELECT l.item_id, l.entry_unit_id, l.entry_unit_code, l.quantity, l.entry_quantity INTO _src FROM public.requisition_lines l WHERE l.id = (_new ->> 'requisition_line_id')::uuid;
  ELSIF TG_TABLE_NAME IN ('gr_lines', 'ap_invoice_lines') THEN
    SELECT l.item_id, l.entry_unit_id, l.entry_unit_code, l.quantity, l.entry_quantity INTO _src FROM public.po_lines l WHERE l.id = (_new ->> 'po_line_id')::uuid;
  ELSE
    SELECT NULL::uuid AS item_id, NULL::uuid AS entry_unit_id, NULL::text AS entry_unit_code, NULL::numeric AS quantity, NULL::numeric AS entry_quantity INTO _src;
  END IF;
  _item_id := coalesce(_item_id, _src.item_id);
  SELECT i.unit, coalesce(b.code, i.unit) AS code, coalesce(b.precision, 2) AS precision INTO _item
    FROM public.items i LEFT JOIN public.inventory_units b ON b.id = i.unit_id WHERE i.id = _item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choisissez un article pour saisir une quantité dans une autre unité' USING ERRCODE = 'QG056'; END IF;

  IF _src.entry_unit_id = _unit THEN
    _num := _src.quantity; _den := _src.entry_quantity; _code := _src.entry_unit_code;
  ELSIF TG_OP = 'UPDATE' AND _old ->> 'entry_unit_id' = _unit::text AND _old -> 'item_id' = _new -> 'item_id' THEN
    _num := (_old ->> _qty_key)::numeric; _den := (_old ->> 'entry_quantity')::numeric; _code := _old ->> 'entry_unit_code';
  ELSE
    SELECT u.numerator, u.denominator, v.code INTO _num, _den, _code FROM public.item_units u JOIN public.inventory_units v ON v.id = u.unit_id
     WHERE u.item_id = _item_id AND u.unit_id = _unit AND u.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unité non définie pour cet article' USING ERRCODE = 'QG056', HINT = 'Ajoutez-la dans la fiche de l''article, « Unités alternatives ».'; END IF;
  END IF;

  IF coalesce(_entry, 0) <= 0 THEN RAISE EXCEPTION 'Quantité positive requise dans l''unité %', _code USING ERRCODE = 'QG056'; END IF;
  _qty := _entry * _num / _den;
  IF round(_qty, _item.precision) <> _qty THEN
    RAISE EXCEPTION '% % ne donne pas un nombre exact de % : changez la quantité ou l''unité', trim_scale(_entry), _code, _item.code USING ERRCODE = 'QG056';
  END IF;
  _patch := jsonb_build_object(_qty_key, round(_qty, _item.precision), 'entry_unit_code', _code, 'base_unit_code', _item.code);

  IF cardinality(_prices) > 0 THEN
    _price := (_new ->> 'entry_unit_price')::numeric;
    IF _price IS NULL THEN
      _price := qerp_module_internal.unit_base_price(coalesce(_new ->> _prices[2], _new ->> _prices[1])::numeric, _den, _num);
    ELSIF _prices[2] IS NOT NULL AND _new ->> _prices[2] IS NOT NULL THEN
      _price := round(_price, 4);
    END IF;
    _patch := _patch || jsonb_build_object('entry_unit_price', trim_scale(_price));
    _price := qerp_module_internal.unit_base_price(_price, _num, _den);
    -- Les deux colonnes reçoivent le prix en devise de la pièce ; le calcul de la ligne garde la bonne et convertit l'autre.
    SELECT _patch || jsonb_object_agg(k, _price) INTO _patch FROM unnest(_prices) k;
    IF _new ->> 'price_amount' IS NOT NULL THEN _patch := _patch || jsonb_build_object('price_amount', _price::text); END IF;
    IF _new ->> 'price_unit' IS NOT NULL THEN _patch := _patch || jsonb_build_object('price_unit', _item.unit); END IF;
  END IF;
  NEW := jsonb_populate_record(NEW, _patch);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.unit_base_price(numeric, numeric, numeric), qerp_module_internal.line_entry_unit() FROM PUBLIC;

-- Premier déclencheur de la ligne : reprise du prix d'origine, contrôle du tarif et totaux travaillent ensuite en unité de base.
CREATE TRIGGER trg_a0_entry_unit BEFORE INSERT OR UPDATE ON public.requisition_lines FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.line_entry_unit();
CREATE TRIGGER trg_a0_entry_unit BEFORE INSERT OR UPDATE ON public.po_lines FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.line_entry_unit();
CREATE TRIGGER trg_a0_entry_unit BEFORE INSERT OR UPDATE ON public.gr_lines FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.line_entry_unit();
CREATE TRIGGER trg_a0_entry_unit BEFORE INSERT OR UPDATE ON public.ap_invoice_lines FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.line_entry_unit();
CREATE TRIGGER trg_a0_entry_unit BEFORE INSERT OR UPDATE ON public.rfq_lines FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.line_entry_unit();

-- Totaux d'en-tête : le reste infime d'un prix divisé ne doit pas y paraître (34 999,999999999 au lieu de 35 000).
SELECT qerp_module_internal.patch_function('public.recompute_po_total()'::regprocedure, $a$COALESCE(SUM(total),0)$a$, $b$COALESCE(trim_scale(round(SUM(total),6)),0)$b$);
SELECT qerp_module_internal.patch_function('public.recompute_pr_total()'::regprocedure, $a$COALESCE(SUM(total),0)$a$, $b$COALESCE(trim_scale(round(SUM(total),6)),0)$b$);
-- Facture en devise saisie en unité d'achat : même précision que la commande (quatre décimales), sinon l'arrondi seul passerait pour un écart de prix.
SELECT qerp_module_internal.patch_function('public.compute_ap_invoice_line()'::regprocedure,
  $a$NEW.unit_price := round(NEW.fx_unit_price * _inv.exchange_rate, 2);$a$, $b$NEW.unit_price := round(NEW.fx_unit_price * _inv.exchange_rate, CASE WHEN NEW.entry_unit_id IS NULL THEN 2 ELSE 4 END);$b$);

-- ─── Saisie des pièces ───
SELECT qerp_module_internal.patch_function(p.oid::regprocedure,
  $a$ARRAY['item_id','description','quantity',$a$, $b$ARRAY['item_id','entry_unit_id','description','quantity',$b$) FROM pg_proc p WHERE p.oid = 'public.save_document_draft(text,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure;
SELECT qerp_module_internal.patch_function('public.save_document_draft(text,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure,
$a$    IF payload->>'item_id'='' THEN payload:=payload-'item_id'; END IF;$a$,
$b$    IF payload->>'item_id'='' THEN payload:=payload-'item_id'; END IF;
    -- V651 : avec une unité d'achat, quantité et prix envoyés sont ceux de cette unité.
    IF nullif(payload->>'entry_unit_id','') IS NULL THEN payload:=payload || '{"entry_unit_id":null}';
    ELSE payload:=payload || jsonb_build_object('entry_quantity',payload->'quantity','entry_unit_price',
      CASE _kind WHEN 'PR' THEN payload->'estimated_unit_cost' WHEN 'PO' THEN coalesce(nullif(payload->'fx_unit_cost','null'::jsonb),payload->'unit_cost')
        ELSE coalesce(nullif(payload->'fx_unit_price','null'::jsonb),payload->'unit_price') END);
    END IF;$b$);
SELECT qerp_module_internal.patch_function('public.save_document_draft(text,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure,
$a$            AND (x.line->>'quantity')::numeric IS NOT DISTINCT FROM l.quantity)$a$,
$b$            AND nullif(x.line->>'entry_unit_id','')::uuid IS NOT DISTINCT FROM l.entry_unit_id
            AND (x.line->>'quantity')::numeric IS NOT DISTINCT FROM coalesce(l.entry_quantity,l.quantity))$b$);

-- ─── Pièces créées par la base : la saisie suit ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.convert_pr_to_po(uuid,uuid)'::regprocedure,
$a$  INSERT INTO public.po_lines (po_id, item_id, description, quantity, unit_cost, requisition_line_id)
  SELECT _po_id, rl.item_id, rl.description, rl.quantity, rl.estimated_unit_cost, rl.id$a$,
$b$  INSERT INTO public.po_lines (po_id, item_id, description, quantity, unit_cost, requisition_line_id, entry_unit_id, entry_quantity, entry_unit_price)
  SELECT _po_id, rl.item_id, rl.description, rl.quantity, rl.estimated_unit_cost, rl.id, rl.entry_unit_id, rl.entry_quantity, rl.entry_unit_price$b$);
SELECT qerp_module_internal.patch_function(p.oid::regprocedure,
$a$    INSERT INTO public.rfq_lines (tenant_id, rfq_id, line_no, item_id, description, quantity, requisition_line_id)
    SELECT _t, _id, row_number() OVER (ORDER BY rl.line_seq), rl.item_id, rl.description, rl.quantity, rl.id$a$,
$b$    INSERT INTO public.rfq_lines (tenant_id, rfq_id, line_no, item_id, description, quantity, requisition_line_id, entry_unit_id, entry_quantity)
    SELECT _t, _id, row_number() OVER (ORDER BY rl.line_seq), rl.item_id, rl.description, rl.quantity, rl.id, rl.entry_unit_id, rl.entry_quantity$b$)
  FROM pg_proc p WHERE p.pronamespace = 'qerp_module_internal'::regnamespace AND p.proname = 'create_rfq';
-- Le fournisseur consulté répond dans l'unité de la ligne : son prix devient le prix de saisie de la commande.
SELECT qerp_module_internal.patch_function('qerp_module_internal.award_rfq(uuid,jsonb)'::regprocedure,
$a$requisition_line_id,price_source,price_unit)
    SELECT$a$, $b$requisition_line_id,price_source,price_unit,entry_unit_id,entry_quantity,entry_unit_price)
    SELECT$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.award_rfq(uuid,jsonb)'::regprocedure,
$a$l.requisition_line_id,'manual',i.unit
$a$, $b$l.requisition_line_id,'manual',i.unit,l.entry_unit_id,l.entry_quantity,CASE WHEN l.entry_unit_id IS NOT NULL THEN a.unit_price END
$b$);

CREATE OR REPLACE VIEW public.rfq_comparison WITH (security_invoker = true) AS
SELECT q.tenant_id, q.rfq_id, q.rfq_line_id, l.line_no, l.description, coalesce(l.entry_quantity, l.quantity)::numeric(18,4) AS quantity, q.supplier_id, s.name AS supplier_name,
       q.unit_price, q.currency, q.lead_time_days, q.min_quantity, rs.valid_until, rs.payment_terms, rs.incoterm,
       round(q.unit_price * COALESCE(public.exchange_rate_at(q.tenant_id, q.currency, CURRENT_DATE), 1), 4) AS unit_price_base,
       round(q.unit_price * COALESCE(public.exchange_rate_at(q.tenant_id, q.currency, CURRENT_DATE), 1) * coalesce(l.entry_quantity, l.quantity), 2) AS amount_base,
       rank() OVER (PARTITION BY q.rfq_line_id ORDER BY q.unit_price * COALESCE(public.exchange_rate_at(q.tenant_id, q.currency, CURRENT_DATE), 1)) AS price_rank,
       (rs.valid_until IS NOT NULL AND rs.valid_until < CURRENT_DATE) AS expired,
       l.entry_unit_code, l.base_unit_code, l.quantity AS base_quantity
  FROM public.rfq_quotes q JOIN public.rfq_lines l ON l.id = q.rfq_line_id JOIN public.suppliers s ON s.id = q.supplier_id
  JOIN public.rfq_suppliers rs ON rs.rfq_id = q.rfq_id AND rs.supplier_id = q.supplier_id;

-- ─── Catalogue fournisseur : prix, minimum et multiple dans l'unité du fournisseur (vide = unité de base) ───
ALTER TABLE public.supplier_items ADD COLUMN unit_id uuid REFERENCES public.inventory_units(id);
CREATE INDEX supplier_items_unit ON public.supplier_items(unit_id) WHERE unit_id IS NOT NULL;
CREATE FUNCTION qerp_module_internal.guard_supplier_item_unit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF NEW.unit_id IS NOT NULL AND EXISTS (SELECT FROM public.items i WHERE i.id = NEW.item_id AND i.unit_id = NEW.unit_id) THEN NEW.unit_id := NULL; END IF;
  IF NEW.unit_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.item_units u WHERE u.tenant_id = NEW.tenant_id AND u.item_id = NEW.item_id AND u.unit_id = NEW.unit_id AND u.active) THEN
    RAISE EXCEPTION 'Unité non définie pour cet article' USING ERRCODE = 'QG056', HINT = 'Ajoutez-la dans la fiche de l''article, « Unités alternatives ».';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.guard_supplier_item_unit() FROM PUBLIC;
CREATE TRIGGER trg_supplier_item_unit BEFORE INSERT OR UPDATE OF unit_id, item_id ON public.supplier_items FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_supplier_item_unit();

-- Facteur d'une unité pour un article, et plus petite quantité achetable. Aucune ligne = unité retirée de l'article.
CREATE FUNCTION qerp_module_internal.item_unit_ratio(_item uuid, _unit uuid) RETURNS TABLE (num numeric, den numeric, step numeric, code text)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT 1::numeric, 1::numeric, NULL::numeric, i.unit FROM public.items i WHERE i.id = _item AND (_unit IS NULL OR i.unit_id = _unit)
  UNION ALL
  SELECT u.numerator, u.denominator, power(10::numeric, -coalesce(v.precision, 0)), v.code
    FROM public.item_units u JOIN public.inventory_units v ON v.id = u.unit_id JOIN public.items i ON i.id = u.item_id
   WHERE u.item_id = _item AND u.unit_id = _unit AND i.unit_id IS DISTINCT FROM _unit
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.item_unit_ratio(uuid, uuid) FROM PUBLIC;

-- Quantité et prix sont ceux de l'unité demandée (_unit_id vide = unité de base, comme avant).
DROP FUNCTION public.resolve_item_price(uuid, text, uuid, text, date, numeric);
CREATE FUNCTION public.resolve_item_price(_item_id uuid, _side text, _supplier_id uuid DEFAULT NULL, _currency text DEFAULT NULL, _date date DEFAULT CURRENT_DATE,
  _quantity numeric DEFAULT 1, _unit_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$ /* company_module_guard : contrôle du module dans le corps */
DECLARE
  tenant uuid := public.document_item_tenant(_side);
  item public.items%ROWTYPE;
  supplier_price public.supplier_items%ROWTYPE;
  asked record; sold record;
  amount numeric; currency text; source text; reason text; multiple numeric;
BEGIN
  SELECT i.* INTO item FROM public.items i WHERE i.id=_item_id AND i.tenant_id=tenant AND i.status='active';
  SELECT r.* INTO asked FROM qerp_module_internal.item_unit_ratio(item.id,_unit_id) r;
  IF item.id IS NULL THEN reason := 'unavailable_item';
  ELSIF asked.num IS NULL THEN reason := 'missing_unit';
  ELSIF _quantity IS NULL OR _quantity<=0 OR _quantity::text IN ('NaN','Infinity') THEN reason := 'invalid_quantity';
  ELSIF _date IS NULL THEN reason := 'missing_date';
  ELSIF _side IN ('sale','sales','ar') THEN
    IF item.sales_price_currency IS NULL OR item.selling_price IS NULL THEN reason := 'missing_price';
    ELSIF _currency IS NOT NULL AND _currency<>item.sales_price_currency THEN reason := 'currency_mismatch';
    ELSE amount := qerp_module_internal.unit_base_price(item.selling_price,asked.den,asked.num); currency := item.sales_price_currency; source := 'sales_default'; END IF;
  ELSIF _supplier_id IS NULL THEN reason := 'missing_supplier';
  ELSE
    SELECT s.* INTO supplier_price FROM public.supplier_items s
      JOIN public.suppliers v ON v.id=s.supplier_id AND v.tenant_id=tenant
      WHERE s.tenant_id=tenant AND s.item_id=item.id AND s.supplier_id=_supplier_id AND s.active;
    SELECT r.* INTO sold FROM qerp_module_internal.item_unit_ratio(item.id,supplier_price.unit_id) r;
    -- Sans multiple, le fournisseur livre des unités entières de son catalogue (à la précision de l'unité).
    multiple := coalesce(nullif(supplier_price.order_multiple,0),sold.step);
    IF supplier_price.id IS NULL OR supplier_price.unit_price IS NULL THEN reason := 'missing_price';
    ELSIF supplier_price.price_needs_confirmation THEN reason := 'unconfirmed_legacy_price';
    ELSIF sold.num IS NULL THEN reason := 'missing_unit';
    ELSIF _currency IS NOT NULL AND supplier_price.currency<>_currency THEN reason := 'currency_mismatch';
    ELSIF _date<supplier_price.valid_from OR _date>supplier_price.valid_to THEN reason := 'date_mismatch';
    ELSIF _quantity*asked.num*sold.den<supplier_price.min_order_qty*sold.num*asked.den
       OR mod(_quantity*asked.num*sold.den,multiple*sold.num*asked.den)<>0 THEN reason := 'quantity_mismatch';
    ELSE
      amount := CASE WHEN asked.num*sold.den=sold.num*asked.den THEN supplier_price.unit_price
        ELSE qerp_module_internal.unit_base_price(supplier_price.unit_price,sold.num*asked.den,asked.num*sold.den) END;
      currency := supplier_price.currency; source := 'supplier_item';
    END IF;
  END IF;
  RETURN jsonb_build_object('matched',amount IS NOT NULL,'amount',trim_scale(amount)::text,'unit',coalesce(asked.code,item.unit),
    'source',source,'currency',currency,'supplier_item_id',CASE WHEN source='supplier_item' THEN supplier_price.id END,'reason',reason);
END $function$;
REVOKE ALL ON FUNCTION public.resolve_item_price(uuid, text, uuid, text, date, numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_item_price(uuid, text, uuid, text, date, numeric, uuid) TO authenticated;
-- Prix saisi par unité d'achat ou relu par unité de base : la dernière décimale peut différer.
SELECT qerp_module_internal.patch_function('public.check_document_price_currency()'::regprocedure,
  $a$OR (quoted->>'amount')::numeric IS DISTINCT FROM submitted OR$a$, $b$OR round((quoted->>'amount')::numeric,9) IS DISTINCT FROM round(submitted,9) OR$b$);

-- Articles des pièces d'achat : leurs unités, lisibles même sans le module Stocks.
SELECT qerp_module_internal.patch_function('public.document_item_page(text,uuid,uuid)'::regprocedure,
$a$u.precision AS unit_precision FROM public.items i$a$,
$b$u.precision AS unit_precision,
            CASE WHEN _side IN ('purchase','ap') THEN (SELECT jsonb_agg(jsonb_build_object('id',a.unit_id,'code',v.code,'numerator',a.numerator,'denominator',a.denominator,
              'precision',v.precision,'purchase_default',a.purchase_default) ORDER BY a.numerator/a.denominator,v.code)
              FROM public.item_units a JOIN public.inventory_units v ON v.id=a.unit_id WHERE a.tenant_id=i.tenant_id AND a.item_id=i.id AND a.active) END AS units FROM public.items i$b$);

-- ─── Réapprovisionnement : la proposition tombe sur des unités entières du fournisseur ───
ALTER TABLE public.replenishment_proposals ADD COLUMN entry_unit_id uuid REFERENCES public.inventory_units(id), ADD COLUMN entry_unit_code text, ADD COLUMN entry_quantity numeric(18,4),
  ADD CONSTRAINT replenishment_proposals_entry_unit CHECK (entry_unit_id IS NULL OR entry_quantity > 0);
CREATE INDEX replenishment_proposals_entry_unit_idx ON public.replenishment_proposals(entry_unit_id) WHERE entry_unit_id IS NOT NULL;
DROP FUNCTION qerp_module_internal.replenishment_supplier(uuid, uuid, text);
CREATE FUNCTION qerp_module_internal.replenishment_supplier(_tenant uuid, _item uuid, _currency text)
RETURNS TABLE (supplier_id uuid, unit_price numeric, currency text, lead_time_days integer, min_order_qty numeric, order_multiple numeric, unit_id uuid, unit_code text, num numeric, den numeric)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $function$
    -- Prix, minimum et multiple rendus en unité de base ; unité retirée de l'article : aucun prix, la proposition le signale.
    SELECT s.supplier_id, CASE WHEN s.price_needs_confirmation THEN NULL WHEN s.unit_id IS NULL THEN s.unit_price ELSE qerp_module_internal.unit_base_price(s.unit_price, r.num, r.den) END,
      s.currency, s.lead_time_days,
      CASE WHEN r.step IS NULL THEN s.min_order_qty ELSE trim_scale(s.min_order_qty * r.num / r.den) END,
      CASE WHEN r.step IS NULL THEN s.order_multiple ELSE trim_scale(coalesce(nullif(s.order_multiple, 0), r.step) * r.num / r.den) END,
      CASE WHEN r.step IS NOT NULL THEN s.unit_id END, CASE WHEN r.step IS NOT NULL THEN r.code END, r.num, r.den
    FROM public.supplier_items s JOIN public.suppliers h ON h.id=s.supplier_id AND h.tenant_id=s.tenant_id
    LEFT JOIN LATERAL qerp_module_internal.item_unit_ratio(s.item_id, s.unit_id) r ON true
    WHERE s.tenant_id=_tenant AND s.item_id=_item AND s.active
      AND (s.valid_from IS NULL OR s.valid_from<=CURRENT_DATE) AND (s.valid_to IS NULL OR s.valid_to>=CURRENT_DATE)
    ORDER BY (s.currency=_currency AND s.unit_price IS NOT NULL AND NOT s.price_needs_confirmation) DESC,s.is_preferred DESC,
      CASE WHEN s.currency=_currency AND NOT s.price_needs_confirmation THEN qerp_module_internal.unit_base_price(s.unit_price, r.num, r.den) END NULLS LAST,s.supplier_id
    LIMIT 1
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.replenishment_supplier(uuid, uuid, text) FROM PUBLIC;
SELECT qerp_module_internal.patch_function('qerp_module_internal.generate_replenishment_proposals()'::regprocedure,
  $a$price_issue,offered_price_amount,offered_currency)$a$, $b$price_issue,offered_price_amount,offered_currency,entry_unit_id,entry_unit_code,entry_quantity)$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.generate_replenishment_proposals()'::regprocedure,
  $a$    CASE WHEN v.currency<>company_currency THEN v.currency END
$a$, $b$    CASE WHEN v.currency<>company_currency THEN v.currency END,v.unit_id,v.unit_code,CASE WHEN v.unit_id IS NOT NULL THEN q.qty*v.den/v.num END
$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.convert_replenishment_proposals(uuid[])'::regprocedure,
  $a$price_currency,price_source,supplier_item_id)
    SELECT$a$, $b$price_currency,price_source,supplier_item_id,entry_unit_id,entry_quantity,entry_unit_price)
    SELECT$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.convert_replenishment_proposals(uuid[])'::regprocedure,
$a$p.currency,p.price_source,p.supplier_item_id
$a$,
$b$p.currency,p.price_source,p.supplier_item_id,p.entry_unit_id,p.entry_quantity,
      CASE WHEN p.entry_unit_id IS NOT NULL THEN coalesce(
        (SELECT s.unit_price FROM public.supplier_items s WHERE s.id=p.supplier_item_id AND p.price_source='supplier_item' AND s.unit_id=p.entry_unit_id),
        qerp_module_internal.unit_base_price(p.price_amount::numeric,p.entry_quantity,p.quantity)) END
$b$);

-- ─── Facture : ce qui reste à facturer, avec l'unité de la commande ───
DROP FUNCTION public.ap_po_lines_to_invoice(uuid, uuid);
CREATE FUNCTION public.ap_po_lines_to_invoice(_po uuid, _except uuid DEFAULT NULL)
RETURNS TABLE (po_line_id uuid, description text, unit_cost numeric, ordered numeric, received numeric, invoiced numeric, remaining numeric, fx_unit_cost numeric, currency text, item_id uuid,
  price_amount text, price_currency text, price_unit text, price_source text, supplier_item_id uuid, base_unit_cost_text text,
  entry_unit_id uuid, entry_unit_code text, base_unit_code text, entry_quantity numeric, entry_unit_price text)
LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT pl.id, COALESCE(pl.description, i.name, 'Ligne'), pl.unit_cost, pl.quantity, public.po_line_received(pl.id), public.po_line_invoiced(pl.id, _except),
         greatest(public.po_line_received(pl.id) - public.po_line_invoiced(pl.id, _except), 0), pl.fx_unit_cost, po.currency, pl.item_id,
         coalesce(pl.price_amount, coalesce(pl.fx_unit_cost,pl.unit_cost)::text), pl.price_currency, pl.price_unit, pl.price_source, pl.supplier_item_id, pl.unit_cost::text,
         pl.entry_unit_id, pl.entry_unit_code, pl.base_unit_code, pl.entry_quantity, trim_scale(pl.entry_unit_price)::text
    FROM public.po_lines pl JOIN public.purchase_orders po ON po.id = pl.po_id
    LEFT JOIN public.items i ON i.id = pl.item_id
   WHERE pl.po_id = _po AND po.tenant_id = public.get_user_tenant_id(auth.uid())
   ORDER BY pl.line_seq
$function$;
REVOKE ALL ON FUNCTION public.ap_po_lines_to_invoice(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ap_po_lines_to_invoice(uuid, uuid) TO authenticated;

-- ─── Bon de commande émis : l'unité du fournisseur, et l'équivalent dans la nôtre ───
SELECT qerp_module_internal.patch_function(p.oid::regprocedure, $a$'description',l.description,$a$,
  $b$'description',l.description||CASE WHEN l.entry_unit_id IS NOT NULL THEN ' (soit '||public.document_format_quantity(l.quantity,'fr')||' '||l.base_unit_code||')' ELSE '' END,$b$)
  FROM pg_proc p WHERE p.proname = 'document_purchase_order_snapshot' AND p.prosrc LIKE '%po_lines l%';
SELECT qerp_module_internal.patch_function(p.oid::regprocedure, $a$public.document_format_quantity(l.quantity,'fr'),'unit',coalesce(u.code,i.unit)$a$,
  $b$public.document_format_quantity(coalesce(l.entry_quantity,l.quantity),'fr'),'unit',coalesce(l.entry_unit_code,u.code,i.unit)$b$)
  FROM pg_proc p WHERE p.proname = 'document_purchase_order_snapshot' AND p.prosrc LIKE '%po_lines l%';
SELECT qerp_module_internal.patch_function(p.oid::regprocedure, $a$CASE WHEN _order.currency IS NULL THEN l.unit_cost ELSE l.fx_unit_cost END$a$,
  $b$CASE WHEN l.entry_unit_id IS NOT NULL THEN l.entry_unit_price WHEN _order.currency IS NULL THEN l.unit_cost ELSE l.fx_unit_cost END$b$)
  FROM pg_proc p WHERE p.proname = 'document_purchase_order_snapshot' AND p.prosrc LIKE '%po_lines l%';

SELECT public.install_tenant_isolation_triggers();
