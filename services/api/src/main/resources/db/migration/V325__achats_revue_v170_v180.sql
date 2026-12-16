-- V325 : Achats — points 1, 2 et 4 de la revue V170 / V180 (audit 43 §7), accord du propriétaire du 16/12/2026.
-- 1. Une ligne de commande ne peut plus citer une ligne de demande annulée ou rejetée : le besoin n'existe plus.
--    Une demande en brouillon ou en approbation reste citable : V170 s'en sert pour déduire la couverture
--    du réapprovisionnement, et la commande passe elle-même par son circuit d'approbation.
--    Vérifié par déclencheur, quel que soit le chemin (brouillon, API, conversion).
-- 2. Le tarif d'une ligne n'est revérifié que si l'article, la quantité, le prix ou la pièce d'origine changent.
-- 3. Le brouillon d'une facture fournisseur n'accepte plus l'état d'approbation hérité « pending »
--    (V41 l'a remplacé par « draft » ; aucune facture « pending » dans le nuage au 16/12/2026).

CREATE FUNCTION qerp_module_internal.check_po_line_requisition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE req_status text; req_number text;
BEGIN
  IF NEW.requisition_line_id IS NULL
     OR (TG_OP='UPDATE' AND NEW.requisition_line_id IS NOT DISTINCT FROM OLD.requisition_line_id) THEN
    RETURN NEW;
  END IF;
  SELECT r.status, r.pr_number INTO req_status, req_number
    FROM public.requisition_lines l JOIN public.purchase_requisitions r ON r.id=l.requisition_id
   WHERE l.id=NEW.requisition_line_id;
  -- Ligne inconnue ou d'une autre société : inherit_document_item_price le refuse avec son propre message.
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF req_status IN ('cancelled','rejected') THEN
    RAISE EXCEPTION 'La demande % est % : sa ligne ne peut plus être commandée', req_number,
      CASE req_status WHEN 'cancelled' THEN 'annulée' ELSE 'rejetée' END
      USING ERRCODE='QG007';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.check_po_line_requisition() FROM PUBLIC;

CREATE TRIGGER trg_po_line_requisition_status BEFORE INSERT OR UPDATE OF requisition_line_id ON public.po_lines
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.check_po_line_requisition();

CREATE OR REPLACE FUNCTION public.check_document_price_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  row_data jsonb:=to_jsonb(NEW);
  doc_id uuid:=(row_data->>TG_ARGV[1])::uuid;
  doc jsonb; company_currency text; doc_currency text; doc_tenant uuid; doc_party uuid; doc_date date;
  submitted numeric; quoted jsonb; retained qerp_module_internal.document_line_price%ROWTYPE;
  src_table text; src_id uuid; src_doc uuid; qty numeric:=(row_data->>'quantity')::numeric;
  price_keys text[]:=ARRAY['item_id','quantity','unit_price','unit_cost','fx_unit_price','fx_unit_cost',
    'estimated_unit_cost','price_amount','price_currency','price_source','price_unit','supplier_item_id',
    'quote_line_id','so_line_id','dn_line_id','requisition_line_id','po_line_id'];
BEGIN
  -- V325 : une mise à jour qui ne touche ni l'article, ni la quantité, ni le prix, ni la pièce d'origine
  -- (montants calculés, quantités commandées ou facturées, lettrage…) ne revérifie plus le tarif.
  IF TG_OP='UPDATE' AND (SELECT jsonb_object_agg(k,to_jsonb(NEW)->k) FROM unnest(price_keys||TG_ARGV[1]) k)
      IS NOT DISTINCT FROM (SELECT jsonb_object_agg(k,to_jsonb(OLD)->k) FROM unnest(price_keys||TG_ARGV[1]) k) THEN
    RETURN NEW;
  END IF;
  IF NEW.price_source IS NULL AND NEW.price_currency IS NULL AND NEW.supplier_item_id IS NULL THEN
    IF TG_OP='UPDATE' THEN
      DELETE FROM qerp_module_internal.document_line_price WHERE line_table=TG_TABLE_NAME AND line_id=NEW.id;
    END IF;
    RETURN NEW;
  END IF;
  EXECUTE format('SELECT to_jsonb(h),t.currency FROM public.%I h JOIN public.tenants t ON t.id=h.tenant_id WHERE h.id=$1',TG_ARGV[0])
    INTO STRICT doc,company_currency USING doc_id;
  doc_tenant:=(doc->>'tenant_id')::uuid;
  doc_party:=coalesce(doc->>'supplier_id',doc->>'customer_id')::uuid;
  doc_date:=(doc->>TG_ARGV[2])::date;
  doc_currency:=coalesce(doc->>'currency',company_currency);
  IF TG_TABLE_NAME='dn_lines' THEN
    -- delivery_notes carry no currency: a delivery is priced in its sales order's currency.
    SELECT o.currency INTO doc_currency FROM public.sales_orders o WHERE o.id=(doc->>'so_id')::uuid;
    doc_currency:=coalesce(doc_currency,company_currency);
  END IF;
  NEW.price_currency:=coalesce(NEW.price_currency,doc_currency);
  IF NEW.price_currency IS DISTINCT FROM doc_currency THEN
    RAISE EXCEPTION 'Devise du prix différente de la devise de la pièce' USING ERRCODE='22023';
  END IF;
  submitted:=coalesce(row_data->>'fx_unit_price',row_data->>'fx_unit_cost',row_data->>'unit_price',
    row_data->>'unit_cost',row_data->>'estimated_unit_cost')::numeric;
  IF TG_TABLE_NAME='dn_lines' THEN
    -- dn_lines have no currency price column: the order line holds the amount in the order's currency.
    SELECT coalesce(l.fx_unit_price,l.unit_price) INTO submitted FROM public.so_lines l WHERE l.id=(row_data->>'so_line_id')::uuid;
    submitted:=coalesce(submitted,(row_data->>'unit_price')::numeric);
  END IF;
  IF TG_OP='UPDATE' AND NEW.price_amount IS NOT DISTINCT FROM OLD.price_amount
     AND NEW.price_source IS NOT DISTINCT FROM OLD.price_source
     AND submitted IS DISTINCT FROM OLD.price_amount::numeric THEN
    -- The line's own price was edited (draft correction) without touching the price fields:
    -- the inherited or catalogue price no longer applies, the line is priced manually.
    NEW.price_amount:=NULL; NEW.price_source:='manual'; NEW.supplier_item_id:=NULL;
  END IF;
  IF NEW.price_amount IS NOT NULL AND NEW.price_amount::numeric IS DISTINCT FROM submitted THEN
    RAISE EXCEPTION 'Montant du prix différent du montant retenu sur la ligne' USING ERRCODE='22023';
  END IF;
  NEW.price_amount:=trim_scale(submitted)::text;
  IF (NEW.price_source IS NOT DISTINCT FROM 'supplier_item') <> (NEW.supplier_item_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Référence et source du prix fournisseur incompatibles' USING ERRCODE='QG017';
  END IF;
  IF NEW.price_source IS NULL OR NEW.price_source='manual' THEN
    DELETE FROM qerp_module_internal.document_line_price WHERE line_table=TG_TABLE_NAME AND line_id=NEW.id;
    RETURN NEW;
  END IF;

  SELECT e.* INTO retained FROM qerp_module_internal.document_line_price e
    WHERE e.line_table=TG_TABLE_NAME AND e.document_id=doc_id AND e.tenant_id=doc_tenant
      AND e.party_id IS NOT DISTINCT FROM doc_party AND e.document_date IS NOT DISTINCT FROM doc_date
      AND e.quantity=qty AND e.item_id=NEW.item_id AND e.amount=submitted AND e.currency=NEW.price_currency
      AND (NEW.price_unit IS NULL OR e.unit=NEW.price_unit) AND e.source=NEW.price_source
      AND e.supplier_item_id IS NOT DISTINCT FROM NEW.supplier_item_id
      AND ((TG_OP='UPDATE' AND e.line_id=NEW.id AND e.removed_in IS NULL) OR e.removed_in=pg_current_xact_id())
    ORDER BY e.line_id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    NEW.price_unit:=retained.unit;
    IF retained.removed_in IS NOT NULL THEN
      DELETE FROM qerp_module_internal.document_line_price WHERE line_table=retained.line_table AND line_id=retained.line_id;
    END IF;
  ELSE
    CASE TG_TABLE_NAME
      WHEN 'so_lines' THEN src_table:='quote_lines'; src_id:=(row_data->>'quote_line_id')::uuid; src_doc:=(doc->>'quotation_id')::uuid;
      WHEN 'dn_lines' THEN src_table:='so_lines'; src_id:=(row_data->>'so_line_id')::uuid; src_doc:=(doc->>'so_id')::uuid;
      WHEN 'ar_invoice_lines' THEN src_table:='dn_lines'; src_id:=(row_data->>'dn_line_id')::uuid; src_doc:=(doc->>'dn_id')::uuid;
      WHEN 'po_lines' THEN src_table:='requisition_lines'; src_id:=(row_data->>'requisition_line_id')::uuid;
      WHEN 'ap_invoice_lines' THEN src_table:='po_lines'; src_id:=(row_data->>'po_line_id')::uuid; src_doc:=(doc->>'po_id')::uuid;
      ELSE NULL;
    END CASE;
    SELECT e.* INTO retained FROM qerp_module_internal.document_line_price e
      WHERE e.line_table=src_table AND e.line_id=src_id AND e.removed_in IS NULL
        AND (src_doc IS NULL OR e.document_id=src_doc) AND e.tenant_id=doc_tenant AND e.party_id IS NOT DISTINCT FROM doc_party
        AND e.item_id=NEW.item_id AND e.amount=submitted AND e.currency=NEW.price_currency
        AND (NEW.price_unit IS NULL OR e.unit=NEW.price_unit) AND e.source=NEW.price_source
        AND e.supplier_item_id IS NOT DISTINCT FROM NEW.supplier_item_id;
    IF FOUND THEN
      NEW.price_unit:=retained.unit;
    ELSE
      quoted:=public.resolve_item_price(NEW.item_id,TG_ARGV[3],(doc->>'supplier_id')::uuid,doc_currency,doc_date,qty);
      IF (quoted->>'matched')::boolean IS NOT TRUE OR quoted->>'source' IS DISTINCT FROM NEW.price_source
          OR (quoted->>'amount')::numeric IS DISTINCT FROM submitted OR quoted->>'currency' IS DISTINCT FROM NEW.price_currency
          OR (NEW.price_unit IS NOT NULL AND quoted->>'unit' IS DISTINCT FROM NEW.price_unit)
          OR (quoted->>'supplier_item_id')::uuid IS DISTINCT FROM NEW.supplier_item_id THEN
        RAISE EXCEPTION 'Tarif incompatible avec la ligne : actualisez le tarif ou confirmez un prix manuel' USING ERRCODE='QG017';
      END IF;
      NEW.price_unit:=quoted->>'unit';
    END IF;
  END IF;
  INSERT INTO qerp_module_internal.document_line_price
    VALUES(TG_TABLE_NAME,NEW.id,doc_id,doc_tenant,doc_party,doc_date,qty,NEW.item_id,submitted,NEW.price_currency,
      NEW.price_unit,NEW.price_source,NEW.supplier_item_id,NULL)
    ON CONFLICT(line_table,line_id) DO UPDATE SET document_id=excluded.document_id,tenant_id=excluded.tenant_id,
      party_id=excluded.party_id,document_date=excluded.document_date,quantity=excluded.quantity,item_id=excluded.item_id,
      amount=excluded.amount,currency=excluded.currency,unit=excluded.unit,source=excluded.source,
      supplier_item_id=excluded.supplier_item_id,removed_in=NULL;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.save_document_draft(_kind text, _id uuid, _expected_tenant uuid, _header jsonb, _lines jsonb, _analytics jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  tenant uuid := public.get_user_tenant_id(auth.uid());
  module_name text; permission_name text; doc_table text; line_table text; parent_key text;
  doc_sections text; line_sections text; header_keys text[]; line_keys text[];
  doc_id uuid := _id; doc jsonb; payload jsonb; raw_line jsonb; cols text;
  saved_line_id uuid; line_no integer := 0; linked_pr_lines uuid[] := ARRAY[]::uuid[];
BEGIN
  CASE _kind
  WHEN 'PR' THEN
    module_name:='Procurement'; permission_name:='procurement.requisition';
    doc_table:='purchase_requisitions'; line_table:='requisition_lines'; parent_key:='requisition_id';
    doc_sections:='purchase_requisition_analytics'; line_sections:='requisition_line_analytics';
    header_keys:=ARRAY['pr_number','description','request_date','estimated_total','warehouse_id','required_date','supplier_id']; line_keys:=ARRAY['estimated_unit_cost'];
  WHEN 'PO' THEN
    module_name:='Procurement'; permission_name:='procurement.order';
    doc_table:='purchase_orders'; line_table:='po_lines'; parent_key:='po_id';
    doc_sections:='purchase_order_analytics'; line_sections:='po_line_analytics';
    header_keys:=ARRAY['po_number','supplier_id','order_date','expected_date','incoterm','total','currency','exchange_rate','warehouse_id','required_date','supply_type'];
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
    IF (_kind='AP' AND (doc->>'status'<>'draft' OR doc->>'approval_status' NOT IN ('draft','rejected') OR doc->>'journal_entry_id' IS NOT NULL))
        OR (_kind<>'AP' AND doc->>'status' NOT IN ('draft','rejected')) THEN
      RAISE EXCEPTION 'La pièce ne peut plus être modifiée' USING ERRCODE='QG008';
    END IF;
    IF _kind='PR' THEN
      -- A PO source foreign key takes a key-share lock on its PR line. Lock
      -- these rows before checking references so a concurrent link cannot be cleared by deletion.
      PERFORM l.id FROM public.requisition_lines l WHERE l.requisition_id=doc_id ORDER BY l.id FOR UPDATE;
      IF EXISTS (
        SELECT FROM jsonb_array_elements(_lines) AS x(line)
        WHERE x.line->>'id' IS NOT NULL AND NOT EXISTS (
          SELECT FROM public.requisition_lines l WHERE l.requisition_id=doc_id AND l.id=(x.line->>'id')::uuid)
      ) THEN RAISE EXCEPTION 'Identifiant de ligne de la demande invalide' USING ERRCODE='QG017'; END IF;
      IF EXISTS (
        SELECT FROM jsonb_array_elements(_lines) AS x(line) WHERE x.line->>'id' IS NOT NULL
        GROUP BY (x.line->>'id')::uuid HAVING count(*)>1
      ) THEN RAISE EXCEPTION 'Une ligne de la demande figure en double' USING ERRCODE='QG017'; END IF;
      SELECT coalesce(array_agg(l.id),ARRAY[]::uuid[]) INTO linked_pr_lines
      FROM public.requisition_lines l WHERE l.requisition_id=doc_id AND EXISTS (
        SELECT FROM public.po_lines p JOIN public.purchase_orders o ON o.id=p.po_id
        WHERE p.requisition_line_id=l.id AND o.tenant_id=tenant);
      IF EXISTS (
        SELECT FROM public.requisition_lines l WHERE l.id=ANY(linked_pr_lines) AND NOT EXISTS (
          SELECT FROM jsonb_array_elements(_lines) AS x(line)
          WHERE (x.line->>'id')::uuid=l.id AND nullif(x.line->>'item_id','')::uuid IS NOT DISTINCT FROM l.item_id
            AND (x.line->>'quantity')::numeric IS NOT DISTINCT FROM l.quantity)
      ) THEN
        RAISE EXCEPTION 'Une ligne liée à une commande doit garder son article et sa quantité. Conservez la ligne et enregistrez le besoin supplémentaire séparément.'
          USING ERRCODE='QG016';
      END IF;
    END IF;
    IF payload<>'{}'::jsonb THEN
      SELECT string_agg(quote_ident(k),',' ORDER BY k) INTO cols FROM jsonb_object_keys(payload) k;
      EXECUTE format('UPDATE public.%1$I SET (%2$s)=(SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1)) WHERE id=$2 AND tenant_id=$3 RETURNING id',doc_table,cols)
        INTO doc_id USING payload,_id,tenant;
      IF doc_id IS NULL THEN RAISE EXCEPTION 'Écriture de la pièce interdite' USING ERRCODE='42501'; END IF;
    END IF;
    EXECUTE format('DELETE FROM public.%I WHERE %I=$1 AND NOT (id=ANY($2))',line_table,parent_key) USING doc_id,linked_pr_lines;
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
    IF _kind='PR' AND (raw_line->>'id')::uuid=ANY(linked_pr_lines) THEN
      EXECUTE format('UPDATE public.requisition_lines SET (%1$s)=(SELECT %1$s FROM jsonb_populate_record(NULL::public.requisition_lines,$1))
        WHERE id=$2 AND requisition_id=$3 RETURNING id',cols) INTO saved_line_id USING payload,(raw_line->>'id')::uuid,doc_id;
      IF saved_line_id IS NULL THEN RAISE EXCEPTION 'Écriture de la ligne de demande interdite' USING ERRCODE='42501'; END IF;
      IF raw_line ? 'analytics' AND jsonb_typeof(raw_line->'analytics')='object' THEN
        DELETE FROM public.requisition_line_analytics a WHERE a.line_id=saved_line_id AND a.tenant_id=tenant;
      END IF;
    ELSE
      EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1) RETURNING id',line_table,cols)
        INTO saved_line_id USING payload;
    END IF;
    IF jsonb_typeof(raw_line->'analytics') IS DISTINCT FROM 'null' AND raw_line ? 'analytics' THEN
      EXECUTE format('INSERT INTO public.%I (tenant_id,line_id,axis_id,value_id)
        SELECT $1,$2,key::uuid,value::uuid FROM jsonb_each_text($3) WHERE nullif(btrim(value),'''') IS NOT NULL
        ON CONFLICT (line_id,axis_id) DO UPDATE SET value_id=excluded.value_id',line_sections) USING tenant,saved_line_id,raw_line->'analytics';
    END IF;
  END LOOP;
  EXECUTE format('SELECT to_jsonb(h) FROM public.%I h WHERE id=$1 AND tenant_id=$2',doc_table) INTO doc USING doc_id,tenant;
  RETURN doc;
END $function$;
