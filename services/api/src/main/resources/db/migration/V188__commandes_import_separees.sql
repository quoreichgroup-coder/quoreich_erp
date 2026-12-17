-- V188 — Commandes locales et commandes import séparées (audit docs/audit-erp/35).
-- Avant V188, une commande à l'étranger était une commande ordinaire : rien ne la distinguait d'une
-- commande locale, et le dossier d'import se créait à part en ressaisissant fournisseur, Incoterm,
-- transport et ETA.
--  * purchase_orders.supply_type 'local' | 'import' : proposé par la base à la création (pays du
--    fournisseur différent de celui de la société, UEMOA comprise sauf paramètre ; à défaut de pays,
--    devise étrangère), recalculé tant que le brouillon change de fournisseur ou de devise sans que
--    l'utilisateur ait choisi lui-même, modifiable en brouillon seulement (garde V39).
--  * import_settings : home_country, auto_detect_import, uemoa_as_local, auto_create_file (décisions du
--    propriétaire du 4 décembre 2026 : dossier automatique, UEMOA = import, les deux paramétrables).
--  * suppliers : default_forwarder_id, default_transport_mode, repris par le dossier.
--  * À l'approbation d'une commande import, le dossier est ouvert automatiquement depuis la commande
--    (fournisseur, transitaire, transport, Incoterm, pays, ETA) et les règles de frais estimés s'appliquent.
-- Les commandes existantes rattachées à un dossier deviennent « import », les autres restent « local ».

ALTER TABLE public.import_settings
  ADD COLUMN home_country text CHECK (home_country ~ '^[A-Z]{2}$'),
  ADD COLUMN auto_detect_import boolean NOT NULL DEFAULT true,
  ADD COLUMN uemoa_as_local boolean NOT NULL DEFAULT false,
  ADD COLUMN auto_create_file boolean NOT NULL DEFAULT true;

ALTER TABLE public.suppliers
  ADD COLUMN default_forwarder_id uuid REFERENCES public.suppliers(id),
  ADD COLUMN default_transport_mode text
    CHECK (default_transport_mode IN ('sea','air','road','rail','multimodal'));

ALTER TABLE public.purchase_orders ADD COLUMN supply_type text CHECK (supply_type IN ('local','import'));
UPDATE public.purchase_orders po SET supply_type = CASE WHEN EXISTS (
  SELECT 1 FROM public.import_file_orders o WHERE o.po_id = po.id) THEN 'import' ELSE 'local' END;
ALTER TABLE public.purchase_orders ALTER COLUMN supply_type SET NOT NULL;
CREATE INDEX purchase_orders_supply_type_idx ON public.purchase_orders (tenant_id, supply_type);

-- Nature proposée : interne, appelée par le déclencheur (jamais par un utilisateur).
CREATE FUNCTION public.po_supply_type(_tenant uuid, _supplier uuid, _currency text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH s AS (
    SELECT coalesce(i.auto_detect_import, true) AS auto, i.home_country AS home, coalesce(i.uemoa_as_local, false) AS uemoa,
           (SELECT CASE WHEN f.country ~ '^[A-Z]{2}$' THEN f.country END FROM public.suppliers f
             WHERE f.id = _supplier AND f.tenant_id = _tenant) AS country,
           (SELECT t.currency FROM public.tenants t WHERE t.id = _tenant) AS base
      FROM (SELECT 1) one LEFT JOIN public.import_settings i ON i.tenant_id = _tenant)
  SELECT CASE
    WHEN NOT auto THEN 'local'
    WHEN home IS NOT NULL AND country IS NOT NULL THEN
      CASE WHEN country = home THEN 'local'
           WHEN uemoa AND country = ANY (ARRAY['BJ','BF','CI','GW','ML','NE','SN','TG'])
                      AND home = ANY (ARRAY['BJ','BF','CI','GW','ML','NE','SN','TG']) THEN 'local'
           ELSE 'import' END
    WHEN _currency IS NOT NULL AND _currency IS DISTINCT FROM coalesce(base, 'XOF') THEN 'import'
    ELSE 'local' END
  FROM s
$$;
REVOKE ALL ON FUNCTION public.po_supply_type(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.default_po_supply_type() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.supply_type IS NULL THEN
    -- Nature non choisie (création, ou « automatique » remis en brouillon) : la base la propose.
    NEW.supply_type := public.po_supply_type(NEW.tenant_id, NEW.supplier_id, NEW.currency);
  ELSIF TG_OP = 'UPDATE' AND NEW.status IN ('draft','rejected') AND NEW.supply_type IS NOT DISTINCT FROM OLD.supply_type
        AND (NEW.supplier_id IS DISTINCT FROM OLD.supplier_id OR NEW.currency IS DISTINCT FROM OLD.currency) THEN
    -- Fournisseur ou devise changés sans choix explicite : la proposition suit.
    NEW.supply_type := public.po_supply_type(NEW.tenant_id, NEW.supplier_id, NEW.currency);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_ab_default_po_supply_type BEFORE INSERT OR UPDATE ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.default_po_supply_type();

-- Dossier ouvert depuis la commande : même contenu que create_import_file_from_po, plus les valeurs
-- par défaut du fournisseur et le pays de la société. Interne.
CREATE FUNCTION public.open_import_file_for_po(_p public.purchase_orders) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _s public.suppliers%ROWTYPE;
BEGIN
  SELECT * INTO _s FROM public.suppliers WHERE id = _p.supplier_id AND tenant_id = _p.tenant_id;
  INSERT INTO public.import_files (tenant_id, supplier_id, forwarder_id, transport_mode, incoterm, eta,
                                   origin_country, destination_country, created_by)
  VALUES (_p.tenant_id, _p.supplier_id,
          (SELECT f.id FROM public.suppliers f WHERE f.id = _s.default_forwarder_id AND f.tenant_id = _p.tenant_id),
          _s.default_transport_mode, coalesce(_p.incoterm, _s.default_incoterm), _p.expected_date,
          CASE WHEN _s.country ~ '^[A-Z]{2}$' THEN _s.country END,
          (SELECT i.home_country FROM public.import_settings i WHERE i.tenant_id = _p.tenant_id),
          coalesce(auth.uid(), _p.created_by))
  RETURNING id INTO _id;
  INSERT INTO public.import_file_orders (tenant_id, import_file_id, po_id) VALUES (_p.tenant_id, _id, _p.id);
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.open_import_file_for_po(public.purchase_orders) FROM PUBLIC, anon, authenticated, service_role;

-- « Ouvrir le dossier » depuis la commande reprend désormais les mêmes valeurs par défaut.
CREATE OR REPLACE FUNCTION public.create_import_file_from_po(_po uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE _p public.purchase_orders%ROWTYPE; _id uuid;
BEGIN
  SELECT * INTO _p FROM public.purchase_orders WHERE id = _po AND tenant_id = public.get_user_tenant_id(auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'Commande introuvable dans la société active' USING ERRCODE = 'QG033'; END IF;
  IF EXISTS (SELECT 1 FROM public.import_file_orders WHERE po_id = _po) THEN
    RAISE EXCEPTION 'La commande % appartient déjà à un dossier d''importation', _p.po_number USING ERRCODE = 'QG033';
  END IF;
  _id := public.open_import_file_for_po(_p);
  RETURN _id;
END $function$;

CREATE FUNCTION public.auto_import_file_on_po_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid;
BEGIN
  IF NEW.supply_type = 'import' AND NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved'
     AND coalesce((SELECT i.auto_create_file FROM public.import_settings i WHERE i.tenant_id = NEW.tenant_id), true)
     AND NOT EXISTS (SELECT 1 FROM public.import_file_orders o WHERE o.po_id = NEW.id) THEN
    _id := public.open_import_file_for_po(NEW);
    -- Frais estimés selon les règles de la société (V132), sans bloquer l'approbation.
    BEGIN
      PERFORM public.apply_landed_cost_rules(_id);
    EXCEPTION WHEN sqlstate 'QG033' THEN NULL;
    END;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_auto_import_file_on_po_approval AFTER UPDATE OF status ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.auto_import_file_on_po_approval();

-- Brouillons (V170) : la nature fait partie de l'en-tête enregistrable d'une commande.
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
    IF (_kind='AP' AND (doc->>'status'<>'draft' OR doc->>'approval_status' NOT IN ('draft','rejected','pending') OR doc->>'journal_entry_id' IS NOT NULL))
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

SELECT public.install_tenant_isolation_triggers();
