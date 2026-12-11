-- Article selection within the document module. Only the active company's commercial fields are exposed.
CREATE FUNCTION public.document_item_tenant(_side text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  actor uuid := auth.uid();
  tenant uuid := public.get_user_tenant_id(actor);
  document_module text := CASE _side WHEN 'sale' THEN 'Sales' WHEN 'sales' THEN 'Sales'
    WHEN 'purchase' THEN 'Procurement' WHEN 'ar' THEN 'AR' WHEN 'ap' THEN 'AP' END;
BEGIN
  IF tenant IS NULL OR document_module IS NULL OR public.can_access_alert_module(document_module) IS NOT TRUE THEN
    RAISE EXCEPTION 'Accès au catalogue de la pièce interdit' USING ERRCODE='42501';
  END IF;
  RETURN tenant;
END $$;
REVOKE ALL ON FUNCTION public.document_item_tenant(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.document_item_page(_side text,_after uuid,_expected_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid := public.document_item_tenant(_side);
BEGIN
  IF tenant IS DISTINCT FROM _expected_tenant THEN RAISE EXCEPTION 'Société active modifiée' USING ERRCODE='42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb)
    FROM (SELECT i.id,i.code,i.name,i.item_type,i.unit FROM public.items i
          WHERE i.tenant_id=tenant AND i.status='active' AND (_after IS NULL OR i.id>_after)
          ORDER BY i.id LIMIT 300) p);
END $$;

CREATE FUNCTION public.resolve_item_price(_item_id uuid,_side text,_supplier_id uuid DEFAULT NULL,
    _currency text DEFAULT NULL,_date date DEFAULT CURRENT_DATE,_quantity numeric DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  tenant uuid := public.document_item_tenant(_side);
  item public.items%ROWTYPE;
  supplier_price public.supplier_items%ROWTYPE;
  amount numeric;
  currency text;
  source text;
  reason text;
BEGIN
  SELECT i.* INTO item FROM public.items i WHERE i.id=_item_id AND i.tenant_id=tenant AND i.status='active';
  IF NOT FOUND THEN reason := 'unavailable_item';
  ELSIF _quantity IS NULL OR _quantity<=0 OR _quantity::text IN ('NaN','Infinity') THEN reason := 'invalid_quantity';
  ELSIF _date IS NULL THEN reason := 'missing_date';
  ELSIF _side IN ('sale','sales','ar') THEN
    IF item.sales_price_currency IS NULL OR item.selling_price IS NULL THEN reason := 'missing_price';
    ELSIF _currency IS NOT NULL AND _currency<>item.sales_price_currency THEN reason := 'currency_mismatch';
    ELSE amount := item.selling_price; currency := item.sales_price_currency; source := 'sales_default'; END IF;
  ELSIF _supplier_id IS NULL THEN reason := 'missing_supplier';
  ELSE
    SELECT s.* INTO supplier_price FROM public.supplier_items s
      JOIN public.suppliers v ON v.id=s.supplier_id AND v.tenant_id=tenant
      WHERE s.tenant_id=tenant AND s.item_id=item.id AND s.supplier_id=_supplier_id AND s.active;
    IF NOT FOUND THEN reason := 'missing_price';
    ELSIF _currency IS NOT NULL AND supplier_price.currency<>_currency THEN reason := 'currency_mismatch';
    ELSIF _date<supplier_price.valid_from OR _date>supplier_price.valid_to THEN reason := 'date_mismatch';
    ELSIF _quantity<supplier_price.min_order_qty OR mod(_quantity,nullif(supplier_price.order_multiple,0))<>0 THEN reason := 'quantity_mismatch';
    ELSE amount := supplier_price.unit_price; currency := supplier_price.currency; source := 'supplier_item'; END IF;
  END IF;
  RETURN jsonb_build_object('matched',amount IS NOT NULL,'amount',trim_scale(amount)::text,'unit',item.unit,
    'source',source,'currency',currency,'supplier_item_id',CASE WHEN source='supplier_item' THEN supplier_price.id END,'reason',reason);
END $$;
REVOKE ALL ON FUNCTION public.document_item_page(text,uuid,uuid),public.resolve_item_price(uuid,text,uuid,text,date,numeric) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.document_item_page(text,uuid,uuid),public.resolve_item_price(uuid,text,uuid,text,date,numeric) TO authenticated;

-- Supplier catalogue prices have four decimal places. Keep existing integer capacity
-- while allowing the invoice calculation to use the full submitted unit price.
ALTER TABLE public.ap_invoice_lines ALTER COLUMN unit_price TYPE numeric;
ALTER TABLE public.ar_invoice_lines ALTER COLUMN unit_price TYPE numeric;

-- Text retains exactly the document-currency price across JSON transports and legacy monetary scales.
DO $$
DECLARE line_table text;
BEGIN
  FOREACH line_table IN ARRAY ARRAY['quote_lines','so_lines','dn_lines','ar_invoice_lines','requisition_lines','po_lines','gr_lines','ap_invoice_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN price_amount text CHECK (price_amount ~ %L),
      ADD COLUMN price_unit text, ADD COLUMN price_currency text CHECK (price_currency ~ %L),
      ADD COLUMN price_source text CHECK (price_source IN (%L,%L,%L)), ADD COLUMN supplier_item_id uuid',
      line_table,'^[0-9]+([.][0-9]+)?$','^[A-Z]{3}$','manual','sales_default','supplier_item');
  END LOOP;
END $$;
ALTER TABLE public.ar_invoice_lines ADD COLUMN item_id uuid REFERENCES public.items(id);
ALTER TABLE public.ap_invoice_lines ADD COLUMN item_id uuid REFERENCES public.items(id);

CREATE OR REPLACE FUNCTION qerp_module_internal.create_sales_quotation(_customer_id uuid, _quote_date date, _valid_until date, _lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _quote_id uuid;
BEGIN
  IF NOT public.has_sales_perm(auth.uid(), 'create') THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = _customer_id AND tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Client introuvable dans la société active';
  END IF;
  IF _quote_date IS NULL OR _valid_until IS NULL OR _valid_until < _quote_date THEN
    RAISE EXCEPTION 'La date de validité doit être égale ou postérieure à la date du devis';
  END IF;
  PERFORM public.sales_check_lines(_tenant, _lines, 'du devis');
  INSERT INTO public.quotations (tenant_id, quote_number, customer_id, quote_date, valid_until, total, created_by)
  VALUES (_tenant, '', _customer_id, _quote_date, _valid_until, 0, auth.uid())
  RETURNING id INTO _quote_id;
  INSERT INTO public.quote_lines (quotation_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id,
      price_amount, price_unit, price_currency, price_source, supplier_item_id)
  SELECT _quote_id, NULLIF(l->>'item_id', '')::uuid, btrim(l->>'description'), (l->>'quantity')::numeric,
         (l->>'unit_price')::numeric, COALESCE(NULLIF(l->>'discount_pct', '')::numeric, 0), NULLIF(l->>'tax_code_id', '')::uuid,
         trim_scale((l->>'unit_price')::numeric)::text, l->>'price_unit', l->>'price_currency', l->>'price_source', NULLIF(l->>'supplier_item_id','')::uuid
    FROM jsonb_array_elements(_lines) WITH ORDINALITY AS t(l, n) ORDER BY n;
  RETURN _quote_id;
END;
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.create_sales_order(_customer_id uuid, _order_date date, _lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _so_id uuid;
BEGIN
  IF NOT public.has_sales_perm(auth.uid(), 'create') THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = _customer_id AND tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Client introuvable dans la société active';
  END IF;
  IF _order_date IS NULL THEN RAISE EXCEPTION 'La date de commande est requise'; END IF;
  PERFORM public.sales_check_lines(_tenant, _lines, 'de la commande');
  INSERT INTO public.sales_orders (tenant_id, so_number, customer_id, order_date, total, status, created_by)
  VALUES (_tenant, '', _customer_id, _order_date, 0, 'draft', auth.uid())
  RETURNING id INTO _so_id;
  INSERT INTO public.so_lines (so_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id,
      price_amount, price_unit, price_currency, price_source, supplier_item_id)
  SELECT _so_id, NULLIF(l->>'item_id', '')::uuid, btrim(l->>'description'), (l->>'quantity')::numeric,
         (l->>'unit_price')::numeric, COALESCE(NULLIF(l->>'discount_pct', '')::numeric, 0), NULLIF(l->>'tax_code_id', '')::uuid,
         trim_scale((l->>'unit_price')::numeric)::text, l->>'price_unit', l->>'price_currency', l->>'price_source', NULLIF(l->>'supplier_item_id','')::uuid
    FROM jsonb_array_elements(_lines) WITH ORDINALITY AS t(l, n) ORDER BY n;
  RETURN _so_id;
END;
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.update_sales_quotation(_quote_id uuid, _customer_id uuid, _quote_date date,
                                                        _valid_until date, _lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _q public.quotations%ROWTYPE;
BEGIN
  IF NOT public.has_sales_perm(auth.uid(), 'create') THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _q FROM public.quotations WHERE id = _quote_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Devis introuvable dans la société active' USING ERRCODE = 'QG010'; END IF;
  IF _q.status NOT IN ('draft', 'sent', 'accepted')
     OR EXISTS (SELECT 1 FROM public.quote_lines WHERE quotation_id = _quote_id AND quantity_ordered > 0) THEN
    RAISE EXCEPTION 'Le devis % est déjà repris en commande : il ne se modifie plus', _q.quote_number USING ERRCODE = 'QG010';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = _customer_id AND tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Client introuvable dans la société active' USING ERRCODE = 'QG010';
  END IF;
  IF _quote_date IS NULL OR _valid_until IS NULL OR _valid_until < _quote_date THEN
    RAISE EXCEPTION 'La date de validité doit être égale ou postérieure à la date du devis' USING ERRCODE = 'QG010';
  END IF;
  PERFORM public.sales_check_lines(_tenant, _lines, 'du devis');
  UPDATE public.quotations SET customer_id = _customer_id, quote_date = _quote_date, valid_until = _valid_until
   WHERE id = _quote_id;
  DELETE FROM public.quote_lines WHERE quotation_id = _quote_id;
  INSERT INTO public.quote_lines (quotation_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id,
      price_amount, price_unit, price_currency, price_source, supplier_item_id)
  SELECT _quote_id, NULLIF(l->>'item_id', '')::uuid, btrim(l->>'description'), (l->>'quantity')::numeric,
         (l->>'unit_price')::numeric, COALESCE(NULLIF(l->>'discount_pct', '')::numeric, 0), NULLIF(l->>'tax_code_id', '')::uuid,
         trim_scale((l->>'unit_price')::numeric)::text, l->>'price_unit', l->>'price_currency', l->>'price_source', NULLIF(l->>'supplier_item_id','')::uuid
    FROM jsonb_array_elements(_lines) WITH ORDINALITY AS t(l, n) ORDER BY n;
  RETURN _quote_id;
END;
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.update_sales_order(_so_id uuid, _order_date date, _lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _s public.sales_orders%ROWTYPE;
BEGIN
  IF NOT public.has_sales_perm(auth.uid(), 'create') THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _s FROM public.sales_orders WHERE id = _so_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Commande introuvable dans la société active' USING ERRCODE = 'QG010'; END IF;
  IF _s.status <> 'draft' THEN
    RAISE EXCEPTION 'Seule une commande en brouillon se modifie (statut %)', _s.status USING ERRCODE = 'QG010';
  END IF;
  IF _s.quotation_id IS NOT NULL THEN
    RAISE EXCEPTION 'Commande reprise du devis : la supprimer puis la recréer depuis le devis' USING ERRCODE = 'QG010';
  END IF;
  IF _order_date IS NULL THEN RAISE EXCEPTION 'La date de commande est requise' USING ERRCODE = 'QG010'; END IF;
  PERFORM public.sales_check_lines(_tenant, _lines, 'de la commande');
  UPDATE public.sales_orders SET order_date = _order_date WHERE id = _so_id;
  DELETE FROM public.so_lines WHERE so_id = _so_id;
  INSERT INTO public.so_lines (so_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id,
      price_amount, price_unit, price_currency, price_source, supplier_item_id)
  SELECT _so_id, NULLIF(l->>'item_id', '')::uuid, btrim(l->>'description'), (l->>'quantity')::numeric,
         (l->>'unit_price')::numeric, COALESCE(NULLIF(l->>'discount_pct', '')::numeric, 0), NULLIF(l->>'tax_code_id', '')::uuid,
         trim_scale((l->>'unit_price')::numeric)::text, l->>'price_unit', l->>'price_currency', l->>'price_source', NULLIF(l->>'supplier_item_id','')::uuid
    FROM jsonb_array_elements(_lines) WITH ORDINALITY AS t(l, n) ORDER BY n;
  RETURN _so_id;
END;
$function$;

CREATE FUNCTION public.inherit_document_item_price() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE src record; target_currency text; submitted numeric;
BEGIN
  IF TG_TABLE_NAME='so_lines' THEN
    SELECT l.* INTO src FROM public.quote_lines l WHERE l.id=NEW.quote_line_id;
  ELSIF TG_TABLE_NAME='dn_lines' THEN
    SELECT l.* INTO src FROM public.so_lines l WHERE l.id=NEW.so_line_id;
  ELSIF TG_TABLE_NAME='ar_invoice_lines' THEN
    SELECT l.* INTO src FROM public.dn_lines l WHERE l.id=NEW.dn_line_id;
  ELSIF TG_TABLE_NAME='po_lines' THEN
    SELECT l.* INTO src FROM public.requisition_lines l
      JOIN public.purchase_requisitions r ON r.id=l.requisition_id
      JOIN public.purchase_orders o ON o.id=NEW.po_id AND o.tenant_id=r.tenant_id WHERE l.id=NEW.requisition_line_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ligne de demande hors de la société' USING ERRCODE='QG017'; END IF;
  ELSE
    SELECT l.* INTO src FROM public.po_lines l WHERE l.id=NEW.po_line_id;
  END IF;
  IF FOUND THEN
    IF NEW.item_id IS NULL THEN NEW.item_id:=src.item_id; END IF;
    IF NEW.item_id IS DISTINCT FROM src.item_id THEN RAISE EXCEPTION 'Article incompatible avec la ligne d’origine'; END IF;
    IF TG_TABLE_NAME='po_lines' THEN
      -- A negotiated supplier price may replace the estimate only for the source article.
      IF NEW.fx_unit_cost IS NOT NULL OR NEW.unit_cost IS DISTINCT FROM src.estimated_unit_cost THEN RETURN NEW; END IF;
    END IF;
    IF TG_TABLE_NAME='ap_invoice_lines' AND NEW.price_source IS NULL THEN
      SELECT coalesce(h.currency,t.currency) INTO target_currency FROM public.ap_invoices h
        JOIN public.tenants t ON t.id=h.tenant_id WHERE h.id=NEW.invoice_id;
      submitted := coalesce(NEW.fx_unit_price,NEW.unit_price);
      IF src.price_currency IS DISTINCT FROM target_currency OR src.price_amount::numeric IS DISTINCT FROM submitted THEN
        NEW.price_unit:=src.price_unit; NEW.price_currency:=target_currency; NEW.price_source:='manual';
        NEW.price_amount:=trim_scale(submitted)::text; NEW.supplier_item_id:=NULL;
        RETURN NEW;
      END IF;
    END IF;
    IF NEW.price_source IS NULL THEN
      NEW.price_amount:=src.price_amount; NEW.price_unit:=src.price_unit; NEW.price_currency:=src.price_currency;
      NEW.price_source:=src.price_source; NEW.supplier_item_id:=src.supplier_item_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.inherit_document_item_price() FROM PUBLIC,anon,authenticated,service_role;
DO $$
DECLARE entry text[];
BEGIN
  FOREACH entry SLICE 1 IN ARRAY ARRAY[['so_lines','quote_line_id'],['dn_lines','so_line_id'],['ar_invoice_lines','dn_line_id'],
    ['po_lines','requisition_line_id'],['gr_lines','po_line_id'],['ap_invoice_lines','po_line_id']] LOOP
    EXECUTE format('CREATE TRIGGER trg_aa_document_source_price BEFORE INSERT ON public.%I FOR EACH ROW WHEN (NEW.%I IS NOT NULL) EXECUTE FUNCTION public.inherit_document_item_price()',entry[1],entry[2]);
  END LOOP;
END $$;
-- Check submitted currency against the server's actual document header. A client may
-- have read a customer default before another user changed it.
-- A withdrawn catalogue entry can still substantiate the exact snapshot accepted on this
-- draft or copied from its source order. Foreign keys remove the evidence with its document.
CREATE TABLE qerp_module_internal.accepted_supplier_price (
  po_id uuid REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES public.ap_invoices(id) ON DELETE CASCADE,
  supplier_item_id uuid NOT NULL,
  snapshot_digest bytea NOT NULL,
  CHECK (num_nonnulls(po_id,invoice_id)=1),
  UNIQUE NULLS NOT DISTINCT (po_id,invoice_id,supplier_item_id,snapshot_digest)
);
REVOKE ALL ON qerp_module_internal.accepted_supplier_price FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.check_document_price_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE document_currency text; document_tenant uuid; document_supplier uuid; po uuid; invoice uuid; digest bytea; row_data jsonb := to_jsonb(NEW); submitted numeric;
BEGIN
  EXECUTE format('SELECT coalesce(to_jsonb(h)->>''currency'',t.currency),h.tenant_id,(to_jsonb(h)->>''supplier_id'')::uuid FROM public.%I h
    JOIN public.tenants t ON t.id=h.tenant_id WHERE h.id=$1',TG_ARGV[0])
    INTO document_currency,document_tenant,document_supplier USING (to_jsonb(NEW)->>TG_ARGV[1])::uuid;
  NEW.price_currency:=coalesce(NEW.price_currency,document_currency);
  IF NEW.price_currency IS DISTINCT FROM document_currency THEN
    RAISE EXCEPTION 'Devise du prix différente de la devise de la pièce' USING ERRCODE='22023';
  END IF;
  submitted := coalesce(row_data->>'fx_unit_price',row_data->>'fx_unit_cost',row_data->>'unit_price',
    row_data->>'unit_cost',row_data->>'estimated_unit_cost')::numeric;
  IF NEW.price_amount IS NOT NULL AND NEW.price_amount::numeric IS DISTINCT FROM submitted THEN
    RAISE EXCEPTION 'Montant du prix différent du montant retenu sur la ligne' USING ERRCODE='22023';
  END IF;
  NEW.price_amount:=trim_scale(submitted)::text;
  IF (NEW.price_source IS NOT DISTINCT FROM 'supplier_item') <> (NEW.supplier_item_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Référence et source du prix fournisseur incompatibles' USING ERRCODE='QG017';
  END IF;
  IF NEW.supplier_item_id IS NOT NULL THEN
    po:=(row_data->>'po_id')::uuid;
    IF TG_TABLE_NAME='ap_invoice_lines' THEN invoice:=NEW.invoice_id; END IF;
    IF num_nonnulls(po,invoice)<>1 OR document_supplier IS NULL THEN
      RAISE EXCEPTION 'Prix fournisseur sans document fournisseur' USING ERRCODE='QG017';
    END IF;
    digest:=sha256(convert_to(jsonb_build_array(document_tenant,document_supplier,NEW.item_id,NEW.price_amount,
        NEW.price_currency,NEW.price_unit)::text,'UTF8'));
    IF NOT EXISTS (SELECT 1 FROM public.supplier_items s WHERE s.id=NEW.supplier_item_id AND s.tenant_id=document_tenant
          AND s.item_id=NEW.item_id AND s.supplier_id=document_supplier)
        AND NOT EXISTS (SELECT 1 FROM qerp_module_internal.accepted_supplier_price a
          WHERE a.po_id IS NOT DISTINCT FROM po AND a.invoice_id IS NOT DISTINCT FROM invoice
            AND a.supplier_item_id=NEW.supplier_item_id AND a.snapshot_digest=digest)
        AND NOT EXISTS (SELECT 1 FROM public.po_lines pl JOIN public.purchase_orders h ON h.id=pl.po_id
          WHERE pl.id=(row_data->>'po_line_id')::uuid AND invoice IS NOT NULL
            AND h.tenant_id=document_tenant AND h.supplier_id=document_supplier AND pl.item_id=NEW.item_id
            AND pl.supplier_item_id=NEW.supplier_item_id AND pl.price_amount=NEW.price_amount
            AND pl.price_currency=NEW.price_currency AND pl.price_unit IS NOT DISTINCT FROM NEW.price_unit) THEN
      RAISE EXCEPTION 'Référence de prix fournisseur incompatible avec la ligne' USING ERRCODE='QG017';
    END IF;
    INSERT INTO qerp_module_internal.accepted_supplier_price(po_id,invoice_id,supplier_item_id,snapshot_digest)
      VALUES(po,invoice,NEW.supplier_item_id,digest) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_document_price_currency() FROM PUBLIC,anon,authenticated,service_role;
DO $$
DECLARE entry text[];
BEGIN
  FOREACH entry SLICE 1 IN ARRAY ARRAY[['quote_lines','quotations','quotation_id'],['so_lines','sales_orders','so_id'],
    ['requisition_lines','purchase_requisitions','requisition_id'],['po_lines','purchase_orders','po_id'],
    ['ar_invoice_lines','ar_invoices','invoice_id'],['ap_invoice_lines','ap_invoices','invoice_id']] LOOP
    EXECUTE format('CREATE TRIGGER trg_document_price_currency BEFORE INSERT OR UPDATE OF price_currency,supplier_item_id,item_id,price_amount,price_source,price_unit,%I ON public.%I
      FOR EACH ROW WHEN (NEW.price_currency IS NOT NULL OR NEW.price_source IS NOT NULL OR NEW.supplier_item_id IS NOT NULL) EXECUTE FUNCTION public.check_document_price_currency(%L,%L)',entry[3],entry[1],entry[2],entry[3]);
  END LOOP;
END $$;
DROP FUNCTION public.ap_po_lines_to_invoice(uuid, uuid);
CREATE FUNCTION public.ap_po_lines_to_invoice(_po uuid, _except uuid DEFAULT NULL::uuid)
 RETURNS TABLE(po_line_id uuid, description text, unit_cost numeric, ordered numeric, received numeric, invoiced numeric, remaining numeric, fx_unit_cost numeric, currency text,
   item_id uuid, price_amount text, price_currency text, price_unit text, price_source text, supplier_item_id uuid, base_unit_cost_text text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT pl.id, COALESCE(pl.description, i.name, 'Ligne'), pl.unit_cost, pl.quantity, public.po_line_received(pl.id), public.po_line_invoiced(pl.id, _except),
         greatest(public.po_line_received(pl.id) - public.po_line_invoiced(pl.id, _except), 0), pl.fx_unit_cost, po.currency, pl.item_id,
         coalesce(pl.price_amount, coalesce(pl.fx_unit_cost,pl.unit_cost)::text), pl.price_currency, pl.price_unit, pl.price_source, pl.supplier_item_id, pl.unit_cost::text
    FROM public.po_lines pl JOIN public.purchase_orders po ON po.id = pl.po_id
    LEFT JOIN public.items i ON i.id = pl.item_id
   WHERE pl.po_id = _po AND po.tenant_id = public.get_user_tenant_id(auth.uid())
   ORDER BY pl.id
$function$;
REVOKE EXECUTE ON FUNCTION public.ap_po_lines_to_invoice(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ap_po_lines_to_invoice(uuid, uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();

-- A draft and every analytic assignment form one write, under the caller's RLS policies.
CREATE FUNCTION public.save_document_draft(_kind text, _id uuid, _expected_tenant uuid,
    _header jsonb, _lines jsonb, _analytics jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE
  tenant uuid := public.get_user_tenant_id(auth.uid());
  module_name text; permission_name text; doc_table text; line_table text; parent_key text;
  doc_sections text; line_sections text; header_keys text[]; line_keys text[];
  doc_id uuid := _id; doc jsonb; payload jsonb; raw_line jsonb; cols text;
  line_id uuid; line_no integer := 0;
BEGIN
  CASE _kind
  WHEN 'PR' THEN
    module_name:='Procurement'; permission_name:='procurement.requisition';
    doc_table:='purchase_requisitions'; line_table:='requisition_lines'; parent_key:='requisition_id';
    doc_sections:='purchase_requisition_analytics'; line_sections:='requisition_line_analytics';
    header_keys:=ARRAY['pr_number','description','request_date','estimated_total']; line_keys:=ARRAY['estimated_unit_cost'];
  WHEN 'PO' THEN
    module_name:='Procurement'; permission_name:='procurement.order';
    doc_table:='purchase_orders'; line_table:='po_lines'; parent_key:='po_id';
    doc_sections:='purchase_order_analytics'; line_sections:='po_line_analytics';
    header_keys:=ARRAY['po_number','supplier_id','order_date','expected_date','incoterm','total','currency','exchange_rate'];
    line_keys:=ARRAY['unit_cost','expected_date','fx_unit_cost','requisition_line_id'];
  WHEN 'AP' THEN
    module_name:='AP'; permission_name:='ap.invoice';
    doc_table:='ap_invoices'; line_table:='ap_invoice_lines'; parent_key:='invoice_id';
    doc_sections:='ap_invoice_analytics'; line_sections:='ap_invoice_line_analytics';
    header_keys:=ARRAY['supplier_id','po_id','invoice_number','invoice_date','due_date','control_total','currency','exchange_rate','withholding_rate_id'];
    line_keys:=ARRAY['unit_price','discount_pct','tax_code_id','po_line_id','expense_account_id','fx_unit_price'];
  ELSE RAISE EXCEPTION 'Type de pièce inconnu' USING ERRCODE='22023';
  END CASE;
  IF tenant IS NULL OR tenant IS DISTINCT FROM _expected_tenant OR public.can_access_alert_module(module_name) IS NOT TRUE
      OR public.has_permission(auth.uid(),permission_name) IS NOT TRUE THEN
    RAISE EXCEPTION 'Écriture de la pièce interdite dans la société active' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(_header) IS DISTINCT FROM 'object' OR jsonb_typeof(_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'En-tête ou lignes invalides' USING ERRCODE='22023';
  END IF;
  IF _kind='AP' AND jsonb_array_length(_lines)=0 THEN RAISE EXCEPTION 'Au moins une ligne de facture' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO payload FROM jsonb_each(_header) WHERE key=ANY(header_keys);
  IF _id IS NULL THEN
    payload:=payload || jsonb_build_object('tenant_id',tenant,CASE _kind WHEN 'PR' THEN 'requested_by' ELSE 'created_by' END,auth.uid());
    IF _kind='AP' THEN payload:=payload || '{"status":"draft","approval_status":"draft","amount_paid":0,"subtotal":0,"tax_amount":0,"total":0}'; END IF;
    SELECT string_agg(quote_ident(k),',' ORDER BY k) INTO cols FROM jsonb_object_keys(payload) k;
    EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1) RETURNING id',doc_table,cols)
      INTO doc_id USING payload;
  ELSE
    EXECUTE format('SELECT to_jsonb(h) FROM public.%I h WHERE id=$1 AND tenant_id=$2 FOR UPDATE',doc_table) INTO doc USING doc_id,tenant;
    IF doc IS NULL THEN RAISE EXCEPTION 'Pièce introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF (_kind='AP' AND (doc->>'status'<>'draft' OR doc->>'approval_status' NOT IN ('draft','rejected','pending') OR doc->>'journal_entry_id' IS NOT NULL))
        OR (_kind<>'AP' AND doc->>'status' NOT IN ('draft','rejected')) THEN
      RAISE EXCEPTION 'La pièce ne peut plus être modifiée' USING ERRCODE='QG008';
    END IF;
    IF payload<>'{}'::jsonb THEN
      SELECT string_agg(quote_ident(k),',' ORDER BY k) INTO cols FROM jsonb_object_keys(payload) k;
      EXECUTE format('UPDATE public.%1$I SET (%2$s)=(SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1)) WHERE id=$2 AND tenant_id=$3 RETURNING id',doc_table,cols)
        INTO doc_id USING payload,_id,tenant;
      IF doc_id IS NULL THEN RAISE EXCEPTION 'Écriture de la pièce interdite' USING ERRCODE='42501'; END IF;
    END IF;
    EXECUTE format('DELETE FROM public.%I WHERE %I=$1',line_table,parent_key) USING doc_id;
  END IF;
  IF _analytics IS NOT NULL AND _analytics <> 'null'::jsonb THEN
    EXECUTE format('DELETE FROM public.%I WHERE document_id=$1 AND tenant_id=$2',doc_sections) USING doc_id,tenant;
    EXECUTE format('INSERT INTO public.%I (tenant_id,document_id,axis_id,value_id)
      SELECT $1,$2,key::uuid,value::uuid FROM jsonb_each_text($3) WHERE nullif(btrim(value),'''') IS NOT NULL',doc_sections)
      USING tenant,doc_id,_analytics;
  END IF;
  line_keys:=line_keys || ARRAY['item_id','description','quantity','price_amount','price_unit','price_currency','price_source','supplier_item_id'];
  FOR raw_line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO payload FROM jsonb_each(raw_line) WHERE key=ANY(line_keys);
    payload:=payload || jsonb_build_object(parent_key,doc_id);
    IF payload->>'item_id'='' THEN payload:=payload-'item_id'; END IF;
    IF _kind='AP' THEN
      line_no:=line_no+1;
      payload:=payload || jsonb_build_object('tenant_id',tenant,'line_no',line_no,'discount_pct',coalesce(payload->>'discount_pct','0'));
    END IF;
    SELECT string_agg(quote_ident(k),',' ORDER BY k) INTO cols FROM jsonb_object_keys(payload) k;
    EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1) RETURNING id',line_table,cols)
      INTO line_id USING payload;
    IF jsonb_typeof(raw_line->'analytics') IS DISTINCT FROM 'null' AND raw_line ? 'analytics' THEN
      EXECUTE format('INSERT INTO public.%I (tenant_id,line_id,axis_id,value_id)
        SELECT $1,$2,key::uuid,value::uuid FROM jsonb_each_text($3) WHERE nullif(btrim(value),'''') IS NOT NULL
        ON CONFLICT (line_id,axis_id) DO UPDATE SET value_id=excluded.value_id',line_sections) USING tenant,line_id,raw_line->'analytics';
    END IF;
  END LOOP;
  EXECUTE format('SELECT to_jsonb(h) FROM public.%I h WHERE id=$1 AND tenant_id=$2',doc_table) INTO doc USING doc_id,tenant;
  RETURN doc;
END $$;
REVOKE ALL ON FUNCTION public.save_document_draft(text,uuid,uuid,jsonb,jsonb,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.save_document_draft(text,uuid,uuid,jsonb,jsonb,jsonb) TO authenticated;
