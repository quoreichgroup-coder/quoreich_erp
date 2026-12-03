-- Reference data and permission flags come from a single read snapshot, including
-- the active profile. Keep the legacy read usable in a read-only transaction.
CREATE FUNCTION qerp_module_internal.read_inventory_catalog(_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant uuid:=public.get_user_tenant_id(auth.uid()); perms jsonb;
BEGIN
  IF _data ? 'expected_tenant' THEN
    IF (_data->>'expected_tenant')::uuid IS DISTINCT FROM tenant THEN
      RAISE EXCEPTION 'Société affichée différente de la société active' USING ERRCODE='42501';
    END IF;
    _data:=_data-'expected_tenant';
  END IF;
  IF auth.uid() IS NULL OR tenant IS NULL THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501'; END IF;
  PERFORM public.require_company_module('Inventory');
  IF NOT public.can_access_alert_module('Inventory') THEN RAISE EXCEPTION 'Accès Stocks requis' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Objet catalogue requis' USING ERRCODE='22023'; END IF;
  IF _data<>'{}' THEN RAISE EXCEPTION 'La lecture ne prend aucun filtre' USING ERRCODE='22023'; END IF;
  SELECT jsonb_object_agg(p.code,public.has_permission(auth.uid(),p.code)) INTO perms
  FROM public.erp_permission_catalog p WHERE p.code IN ('inventory.settings','inventory.manage_catalog','inventory.manage_prices',
    'inventory.import','inventory.assign_equipment','inventory.export');
  RETURN jsonb_build_object(
    'units',coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.name,u.id) FROM public.inventory_units u WHERE u.tenant_id=tenant),'[]'),
    'categories',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name,c.id) FROM public.inventory_categories c WHERE c.tenant_id=tenant),'[]'),
    'series',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.code,s.id) FROM public.inventory_item_series s WHERE s.tenant_id=tenant),'[]'),
    'permissions',perms);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.read_inventory_catalog(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.inventory_catalog(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  tenant uuid;
  item_id uuid; ids uuid[]; changes jsonb; outcomes jsonb:='[]'; failed boolean:=false; error_message text;
BEGIN
  IF _action='read' THEN RETURN qerp_module_internal.read_inventory_catalog(_data); END IF;
  SELECT p.tenant_id INTO tenant FROM public.profiles p WHERE p.id=auth.uid() FOR SHARE;
  IF _data ? 'expected_tenant' THEN
    IF (_data->>'expected_tenant')::uuid IS DISTINCT FROM tenant THEN
      RAISE EXCEPTION 'Société affichée différente de la société active' USING ERRCODE='42501';
    END IF;
    _data:=_data-'expected_tenant';
  END IF;
  IF auth.uid() IS NULL OR tenant IS NULL THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501'; END IF;
  PERFORM public.require_company_module('Inventory');
  IF NOT public.can_access_alert_module('Inventory') THEN RAISE EXCEPTION 'Accès Stocks requis' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Objet catalogue requis' USING ERRCODE='22023'; END IF;
  CASE _action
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
      IF changes ?| ARRAY['unit_cost','selling_price','sales_price_currency']
          AND public.has_permission(auth.uid(),'inventory.manage_prices') IS NOT TRUE THEN
        RAISE EXCEPTION 'Droit requis : inventory.manage_prices' USING ERRCODE='42501';
      END IF;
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

-- Both generation and conversion select the same current supplier and quantity conditions.
CREATE FUNCTION qerp_module_internal.replenishment_supplier(_tenant uuid,_item uuid,_currency text)
RETURNS TABLE(supplier_id uuid,unit_price numeric,currency text,lead_time_days integer,min_order_qty numeric,order_multiple numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    SELECT s.supplier_id,CASE WHEN NOT s.price_needs_confirmation THEN s.unit_price END AS unit_price,
      s.currency,s.lead_time_days,s.min_order_qty,s.order_multiple
    FROM public.supplier_items s JOIN public.suppliers h ON h.id=s.supplier_id AND h.tenant_id=s.tenant_id
    WHERE s.tenant_id=_tenant AND s.item_id=_item AND s.active
      AND (s.valid_from IS NULL OR s.valid_from<=CURRENT_DATE) AND (s.valid_to IS NULL OR s.valid_to>=CURRENT_DATE)
    ORDER BY (s.currency=_currency AND s.unit_price IS NOT NULL AND NOT s.price_needs_confirmation) DESC,s.is_preferred DESC,
      CASE WHEN s.currency=_currency AND NOT s.price_needs_confirmation THEN s.unit_price END NULLS LAST,s.supplier_id
    LIMIT 1

$$;
REVOKE ALL ON FUNCTION qerp_module_internal.replenishment_supplier(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION qerp_module_internal.generate_replenishment_proposals()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  tenant uuid:=qerp_module_internal.replenishment_tenant();
  company_currency text;
  generated integer;
BEGIN
  PERFORM public.require_company_module('Procurement');
  IF EXISTS (SELECT FROM public.replenishment_rule_scope_view r WHERE r.tenant_id=tenant AND r.scope_conflict) THEN
    RAISE EXCEPTION 'Conflit de règles de réapprovisionnement : suspendez la règle globale ou les règles par dépôt' USING ERRCODE='QG016';
  END IF;
  SELECT t.currency INTO company_currency FROM public.tenants t WHERE t.id=tenant FOR SHARE;
  IF company_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Devise de la société invalide' USING ERRCODE='QG016';
  END IF;

  DELETE FROM public.replenishment_proposals p WHERE p.tenant_id=tenant AND p.status='proposed';
  INSERT INTO public.replenishment_proposals
    (tenant_id,rule_id,item_id,warehouse_id,supplier_id,on_hand,available_on_hand,on_order,reserved,projected,
     reorder_point,quantity,unit_price,currency,needed_by,required_date,expected_date,created_by,
     price_amount,price_unit,price_source,supplier_item_id,price_issue,offered_price_amount,offered_currency)
  SELECT tenant,r.rule_id,r.item_id,r.warehouse_id,v.supplier_id,r.on_hand,r.available_on_hand,r.on_order,r.reserved,r.projected,
    r.reorder_point,q.qty,(p.price->>'amount')::numeric,company_currency,d.eta,CURRENT_DATE,d.eta,auth.uid(),
    p.price->>'amount',p.price->>'unit',p.price->>'source',(p.price->>'supplier_item_id')::uuid,p.price->>'reason',
    CASE WHEN v.currency<>company_currency THEN trim_scale(v.unit_price)::text END,
    CASE WHEN v.currency<>company_currency THEN v.currency END
  FROM public.replenishment_rule_scope_view r
  LEFT JOIN public.procurement_settings cfg ON cfg.tenant_id=r.tenant_id
  LEFT JOIN LATERAL qerp_module_internal.replenishment_supplier(r.tenant_id,r.item_id,company_currency) v ON true
  CROSS JOIN LATERAL (SELECT public.replenishment_quantity(r.method,r.projected,r.reorder_point,r.order_qty,
      r.max_qty,v.min_order_qty,v.order_multiple) AS qty) q
  CROSS JOIN LATERAL (SELECT CURRENT_DATE+coalesce(v.lead_time_days,cfg.default_lead_time_days,0) AS eta) d
  CROSS JOIN LATERAL (SELECT public.resolve_item_price(r.item_id,'purchase',v.supplier_id,company_currency,CURRENT_DATE,q.qty) AS price) p
  WHERE r.tenant_id=tenant AND r.active AND r.available_scope AND r.item_status='active'
    AND r.procurement_mode IN ('purchased','mixed') AND q.qty>0;
  GET DIAGNOSTICS generated=ROW_COUNT;
  RETURN generated;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.convert_replenishment_proposals(_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  tenant uuid:=qerp_module_internal.replenishment_tenant();
  company_currency text;
  grouped record;
  pr uuid;
  converted integer:=0;
BEGIN
  PERFORM public.require_company_module('Procurement');
  IF coalesce(cardinality(_ids),0)=0 THEN
    RAISE EXCEPTION 'Sélectionner au moins une proposition' USING ERRCODE='QG016';
  END IF;
  PERFORM FROM public.replenishment_proposals p WHERE p.tenant_id=tenant AND p.id=ANY(_ids) ORDER BY p.id FOR UPDATE;
  IF EXISTS (
    SELECT FROM unnest(_ids) x(id) LEFT JOIN public.replenishment_proposals p ON p.id=x.id AND p.tenant_id=tenant
    WHERE p.id IS NULL OR p.status<>'proposed'
  ) THEN
    RAISE EXCEPTION 'Proposition introuvable ou déjà traitée : relancer le calcul' USING ERRCODE='QG016';
  END IF;

  SELECT t.currency INTO company_currency FROM public.tenants t WHERE t.id=tenant FOR SHARE;
  IF EXISTS (
    SELECT FROM public.replenishment_proposals p WHERE p.tenant_id=tenant AND p.id=ANY(_ids)
      AND (p.price_amount IS NULL OR p.price_source IS NULL OR p.currency IS DISTINCT FROM company_currency)
  ) THEN
    RAISE EXCEPTION 'Prix de la demande incomplet : confirmez une estimation dans la devise de la société' USING ERRCODE='QG016';
  END IF;
  IF EXISTS (
    SELECT FROM public.replenishment_proposals p
    LEFT JOIN public.replenishment_rule_scope_view r ON r.rule_id=p.rule_id AND r.tenant_id=p.tenant_id
  LEFT JOIN LATERAL qerp_module_internal.replenishment_supplier(r.tenant_id,r.item_id,company_currency) v ON true
    WHERE p.tenant_id=tenant AND p.id=ANY(_ids) AND (
      r.rule_id IS NULL OR NOT r.active OR r.scope_conflict OR NOT r.available_scope OR r.item_status<>'active'
      OR r.procurement_mode NOT IN ('purchased','mixed') OR r.item_id<>p.item_id
      OR r.warehouse_id IS DISTINCT FROM p.warehouse_id OR v.supplier_id IS DISTINCT FROM p.supplier_id
      OR public.replenishment_quantity(r.method,r.projected,r.reorder_point,r.order_qty,
          r.max_qty,v.min_order_qty,v.order_multiple) IS DISTINCT FROM p.quantity
    )
  ) THEN
    RAISE EXCEPTION 'Le besoin d’achat ou la portée a changé : relancez le calcul' USING ERRCODE='QG016';
  END IF;
  IF EXISTS (
    SELECT FROM public.replenishment_proposals p
    CROSS JOIN LATERAL (SELECT public.resolve_item_price(p.item_id,'purchase',p.supplier_id,company_currency,CURRENT_DATE,p.quantity) AS value) s
    WHERE p.tenant_id=tenant AND p.id=ANY(_ids) AND p.price_source='supplier_item'
      AND (s.value->>'amount' IS DISTINCT FROM p.price_amount OR s.value->>'unit' IS DISTINCT FROM p.price_unit
        OR (s.value->>'supplier_item_id')::uuid IS DISTINCT FROM p.supplier_item_id)
  ) THEN
    RAISE EXCEPTION 'Prix fournisseur modifié : relancez le calcul ou confirmez une estimation' USING ERRCODE='QG016';
  END IF;

  FOR grouped IN
    SELECT p.supplier_id,s.name AS supplier_name,p.warehouse_id,p.required_date,
      sum(p.quantity*p.unit_price) AS total
    FROM public.replenishment_proposals p LEFT JOIN public.suppliers s ON s.id=p.supplier_id AND s.tenant_id=p.tenant_id
    WHERE p.tenant_id=tenant AND p.id=ANY(_ids)
    GROUP BY p.supplier_id,s.name,p.warehouse_id,p.required_date
    ORDER BY p.supplier_id,p.warehouse_id,p.required_date
  LOOP
    INSERT INTO public.purchase_requisitions
      (tenant_id,requested_by,request_date,description,status,warehouse_id,required_date,supplier_id,estimated_total)
    VALUES (tenant,auth.uid(),CURRENT_DATE,
      'Réapprovisionnement' || coalesce(' — '||grouped.supplier_name,' — fournisseur à choisir'),
      'draft',grouped.warehouse_id,grouped.required_date,grouped.supplier_id,grouped.total)
    RETURNING id INTO pr;
    WITH picked AS (
      UPDATE public.replenishment_proposals p SET status='converted',requisition_id=pr,decided_by=auth.uid(),decided_at=now()
      WHERE p.tenant_id=tenant AND p.id=ANY(_ids) AND p.supplier_id IS NOT DISTINCT FROM grouped.supplier_id
        AND p.warehouse_id IS NOT DISTINCT FROM grouped.warehouse_id AND p.required_date IS NOT DISTINCT FROM grouped.required_date
      RETURNING p.*
    )
    INSERT INTO public.requisition_lines
      (requisition_id,item_id,description,quantity,estimated_unit_cost,price_amount,price_unit,price_currency,price_source,supplier_item_id)
    SELECT pr,p.item_id,i.name,p.quantity,p.unit_price,p.price_amount,p.price_unit,p.currency,p.price_source,p.supplier_item_id
    FROM picked p JOIN public.items i ON i.id=p.item_id AND i.tenant_id=p.tenant_id;
    converted:=converted+1;
  END LOOP;
  RETURN converted;
END $$;

-- Stored line evidence is private and bound to its document, party and accepted terms.
-- Draft RPCs replace lines. A deleted snapshot may be consumed once within that
-- transaction. Deferred cleanup prevents its reuse by a later edit or an extra line.
CREATE TABLE qerp_module_internal.document_line_price (
  line_table text NOT NULL, line_id uuid NOT NULL, document_id uuid NOT NULL,
  tenant_id uuid NOT NULL, party_id uuid, document_date date, quantity numeric,
  item_id uuid, amount numeric, currency text, unit text, source text, supplier_item_id uuid,
  removed_in xid8, PRIMARY KEY(line_table,line_id)
);
CREATE INDEX ON qerp_module_internal.document_line_price(line_table,document_id);
REVOKE ALL ON qerp_module_internal.document_line_price FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION qerp_module_internal.remove_line_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE qerp_module_internal.document_line_price SET removed_in=pg_current_xact_id()
    WHERE line_table=TG_TABLE_NAME AND line_id=OLD.id;
  RETURN OLD;
END $$;
CREATE FUNCTION qerp_module_internal.finish_line_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM qerp_module_internal.document_line_price WHERE line_table=TG_TABLE_NAME AND line_id=OLD.id AND removed_in=pg_current_xact_id();
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.remove_line_price(),qerp_module_internal.finish_line_price()
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.check_document_price_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  row_data jsonb:=to_jsonb(NEW);
  doc_id uuid:=(row_data->>TG_ARGV[1])::uuid;
  doc jsonb; company_currency text; doc_currency text; doc_tenant uuid; doc_party uuid; doc_date date;
  submitted numeric; quoted jsonb; retained qerp_module_internal.document_line_price%ROWTYPE;
  src_table text; src_id uuid; src_doc uuid; qty numeric:=(row_data->>'quantity')::numeric;
BEGIN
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

DO $$
DECLARE entry text[];
BEGIN
  FOREACH entry SLICE 1 IN ARRAY ARRAY[
    ['quote_lines','quotations','quotation_id','quote_date','sale'],
    ['so_lines','sales_orders','so_id','order_date','sale'],
    ['dn_lines','delivery_notes','dn_id','delivery_date','sale'],
    ['ar_invoice_lines','ar_invoices','invoice_id','invoice_date','ar'],
    ['requisition_lines','purchase_requisitions','requisition_id','request_date','purchase'],
    ['po_lines','purchase_orders','po_id','order_date','purchase'],
    ['ap_invoice_lines','ap_invoices','invoice_id','invoice_date','ap']
  ] LOOP
    EXECUTE format('INSERT INTO qerp_module_internal.document_line_price
      SELECT %L,l.id,h.id,h.tenant_id,coalesce(to_jsonb(h)->>''supplier_id'',to_jsonb(h)->>''customer_id'')::uuid,
        h.%I,l.quantity,l.item_id,l.price_amount::numeric,l.price_currency,l.price_unit,l.price_source,l.supplier_item_id,NULL
      FROM public.%I l JOIN public.%I h ON h.id=l.%I WHERE l.price_source IN (''supplier_item'',''sales_default'')',
      entry[1],entry[4],entry[1],entry[2],entry[3]);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_document_price_currency ON public.%I',entry[1]);
    EXECUTE format('CREATE TRIGGER trg_document_price_currency BEFORE INSERT OR UPDATE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.check_document_price_currency(%L,%L,%L,%L)',entry[1],entry[2],entry[3],entry[4],entry[5]);
    EXECUTE format('CREATE TRIGGER trg_remove_line_price BEFORE DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.remove_line_price()',entry[1]);
    EXECUTE format('CREATE CONSTRAINT TRIGGER trg_finish_line_price AFTER DELETE ON public.%I DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.finish_line_price()',entry[1]);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.inherit_document_item_price() RETURNS trigger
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
      IF coalesce(NEW.fx_unit_cost,NEW.unit_cost) IS DISTINCT FROM src.estimated_unit_cost OR NEW.fx_unit_cost IS NOT NULL THEN
        IF NEW.price_source IS NULL THEN
          SELECT coalesce(h.currency,t.currency) INTO target_currency FROM public.purchase_orders h
            JOIN public.tenants t ON t.id=h.tenant_id WHERE h.id=NEW.po_id;
          NEW.price_source:='manual'; NEW.supplier_item_id:=NULL; NEW.price_unit:=src.price_unit;
          NEW.price_currency:=target_currency; NEW.price_amount:=trim_scale(coalesce(NEW.fx_unit_cost,NEW.unit_cost))::text;
        END IF;
        RETURN NEW;
      END IF;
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

CREATE OR REPLACE FUNCTION public.document_item_page(_side text,_after uuid,_expected_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE tenant uuid := public.document_item_tenant(_side);
BEGIN
  IF tenant IS DISTINCT FROM _expected_tenant THEN RAISE EXCEPTION 'Société active modifiée' USING ERRCODE='42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb)
    FROM (SELECT i.id,i.code,i.name,i.item_type,i.unit,u.precision AS unit_precision FROM public.items i
          LEFT JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=i.tenant_id
          WHERE i.tenant_id=tenant AND i.status='active' AND (_after IS NULL OR i.id>_after)
          ORDER BY i.id LIMIT 300) p);
END $$;


-- Activation du module Stocks (V161 / V163) : les six tables du catalogue (V167, V168, V171) n'avaient pas
-- les politiques restrictives ; une société ayant désactivé Stocks pouvait encore les lire et les écrire.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_units','inventory_categories','inventory_item_series','inventory_import_batches',
                           'inventory_equipment','inventory_equipment_events'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS company_module_read ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS company_module_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS company_module_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS company_module_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Inventory'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Inventory'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Inventory''))) WITH CHECK ((SELECT public.company_module_active(''Inventory'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Inventory'')))', t);
  END LOOP;
END $$;

-- Fonctions internes ajoutées par V171, V172 et V180 après la révocation en bloc de V170 : aucune ne doit rester
-- exécutable par les rôles applicatifs (garde de CompanySetupIT).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

-- Garde commune des modules (V163) : ces points d'entrée du lot catalogue contrôlent déjà l'activation dans leur
-- corps, souvent selon une règle à plusieurs modules (Stocks et Ventes, CRM et Ventes, Ventes et Comptes clients, ou
-- le module de la pièce pour les tarifs) que l'enveloppe générique à module unique ne sait pas exprimer. On pose le
-- repère canonique après avoir vérifié que chaque corps contient bien un contrôle ; sinon la migration échoue.
DO $migration$
DECLARE _fn record; _definition text;
BEGIN
  FOR _fn IN SELECT p.oid, p.proname, p.prosrc, pg_get_functiondef(p.oid) AS definition
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prosecdef AND p.prosrc NOT LIKE '%company_module_guard%'
      AND p.proname IN ('inventory_catalog','inventory_import','resolve_item_price','document_item_page','inventory_equipment',
        'review_crm_conversion_link','crm_converted_quotations','stock_planning_reservations','resolve_replenishment_proposal_price',
        'convert_opportunity_to_quote','crm_opportunity_quote','ar_advance_order_options')
  LOOP
    IF _fn.prosrc !~ '(require_company_module|company_module_active|document_item_tenant|read_inventory_catalog)' THEN
      RAISE EXCEPTION 'Fonction % sans contrôle du module', _fn.proname;
    END IF;
    _definition:=regexp_replace(_fn.definition,'AS \$function\$',
      'AS $function$ /* company_module_guard : contrôle du module dans le corps */ ');
    IF _definition=_fn.definition THEN RAISE EXCEPTION 'Définition inattendue pour %', _fn.proname; END IF;
    EXECUTE _definition;
  END LOOP;
END $migration$;
