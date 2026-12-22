-- V390 : échéance des factures fournisseurs calculée depuis une date de base, sur le modèle Oracle Payables
-- (« Terms Date Basis » : Invoice, Goods Received, Invoice Received, System ; « Receipt Acceptance Days »).
--
-- Avant V390, l'échéance était calculée par l'écran (date de facture + délai du fournisseur) et la base
-- ne faisait que la stocker. Une facture liée à un bon de commande partait donc de la date de facture,
-- même quand la marchandise arrivait après.
--
-- Désormais la base calcule :
--   date de base = selon ap_general_settings.terms_date_basis, que le fournisseur peut remplacer
--                  (suppliers.terms_date_basis, NULL = règle de la société) :
--     invoice          date de la facture (comportement d'avant V390, valeur par défaut) ;
--     goods_received   la plus tardive entre la date de facture et la date de réception des marchandises
--                      + receipt_acceptance_days ; facture liée à un bon de commande : dernière réception
--                      validée des lignes facturées (ou du bon s'il n'y a pas de ligne liée) ; sinon la date
--                      saisie ; sans réception, la date de facture (échéance provisoire) ;
--     invoice_received date de réception de la facture (saisie, sinon date d'enregistrement) ;
--     entry            date d'enregistrement de la facture.
--   échéance = date de base + suppliers.payment_terms (30 jours si vide), sauf échéance saisie
--              (due_date_manual).
-- Le calcul est refait à chaque écriture tant que la facture n'est pas approuvée, donc aussi à la soumission
-- et à l'approbation (comme le recalcul d'Oracle à la validation) ; une facture approuvée garde son échéance.
-- Les factures reprises (opening_batch_id) gardent l'échéance du fichier de reprise.

ALTER TABLE public.ap_general_settings
  ADD COLUMN terms_date_basis text NOT NULL DEFAULT 'invoice'
    CONSTRAINT ap_general_settings_terms_date_basis_ok
    CHECK (terms_date_basis IN ('invoice', 'goods_received', 'invoice_received', 'entry')),
  ADD COLUMN receipt_acceptance_days integer NOT NULL DEFAULT 0
    CONSTRAINT ap_general_settings_receipt_acceptance_days_ok CHECK (receipt_acceptance_days BETWEEN 0 AND 365);

ALTER TABLE public.suppliers
  ADD COLUMN terms_date_basis text
    CONSTRAINT suppliers_terms_date_basis_ok
    CHECK (terms_date_basis IS NULL OR terms_date_basis IN ('invoice', 'goods_received', 'invoice_received', 'entry'));

ALTER TABLE public.ap_invoices
  ADD COLUMN invoice_received_date date,
  ADD COLUMN goods_received_date date,
  ADD COLUMN terms_date date,
  ADD COLUMN terms_date_basis text
    CONSTRAINT ap_invoices_terms_date_basis_ok
    CHECK (terms_date_basis IS NULL OR terms_date_basis IN ('invoice', 'goods_received', 'invoice_received', 'entry')),
  ADD COLUMN due_date_manual boolean;

-- Dernière réception validée de ce qui est facturé. Lignes liées à des lignes de commande : les réceptions
-- qui contiennent ces lignes ; facture liée au seul en-tête du bon : les réceptions de ce bon.
CREATE FUNCTION public.ap_invoice_goods_received_date(_invoice uuid, _tenant uuid, _po uuid) RETURNS date
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT max(g.receipt_date)
    FROM public.goods_receipts g
   WHERE g.tenant_id = _tenant AND g.status = 'completed'
     AND (EXISTS (SELECT 1 FROM public.gr_lines gl
                    JOIN public.ap_invoice_lines l ON l.po_line_id = gl.po_line_id
                   WHERE gl.gr_id = g.id AND l.invoice_id = _invoice AND l.tenant_id = _tenant)
          OR (_po IS NOT NULL AND g.po_id = _po
              AND NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines l
                               WHERE l.invoice_id = _invoice AND l.po_line_id IS NOT NULL)));
$$;
REVOKE ALL ON FUNCTION public.ap_invoice_goods_received_date(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ap_invoice_terms_date() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _settings record; _supplier record;
  _basis text; _days integer; _accept integer; _computed date; _legacy date; _linked boolean; _received date;
BEGIN
  IF NEW.opening_batch_id IS NOT NULL THEN
    NEW.due_date_manual := true;
    RETURN NEW;
  END IF;
  -- Une facture approuvée garde l'échéance calculée à son approbation, sauf un départ encore provisoire
  -- (réception des marchandises attendue) : la première réception validée fixe alors l'échéance.
  IF TG_OP = 'UPDATE' AND OLD.approval_status = 'approved' THEN
    NEW.due_date_manual := COALESCE(NEW.due_date_manual, OLD.due_date_manual, true);
    IF OLD.terms_date_basis = 'goods_received' AND OLD.goods_received_date IS NULL AND NOT NEW.due_date_manual
       AND NEW.status IN ('open', 'partially_paid', 'overdue') THEN
      _received := public.ap_invoice_goods_received_date(NEW.id, NEW.tenant_id, NEW.po_id);
      IF _received IS NOT NULL THEN
        SELECT s.receipt_acceptance_days INTO _accept FROM public.ap_general_settings s WHERE s.tenant_id = NEW.tenant_id;
        SELECT CASE WHEN s.payment_terms >= 0 THEN s.payment_terms ELSE 30 END INTO _days
          FROM public.suppliers s WHERE s.id = NEW.supplier_id AND s.tenant_id = NEW.tenant_id;
        NEW.goods_received_date := _received;
        NEW.terms_date := GREATEST(NEW.invoice_date, _received + COALESCE(_accept, 0));
        NEW.due_date := NEW.terms_date + COALESCE(_days, 30);
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  SELECT s.terms_date_basis, s.receipt_acceptance_days INTO _settings
    FROM public.ap_general_settings s WHERE s.tenant_id = NEW.tenant_id;
  SELECT s.terms_date_basis, s.payment_terms INTO _supplier
    FROM public.suppliers s WHERE s.id = NEW.supplier_id AND s.tenant_id = NEW.tenant_id;
  _basis := COALESCE(_supplier.terms_date_basis, _settings.terms_date_basis, 'invoice');
  _accept := COALESCE(_settings.receipt_acceptance_days, 0);
  _days := CASE WHEN _supplier.payment_terms >= 0 THEN _supplier.payment_terms ELSE 30 END;

  _linked := NEW.po_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = NEW.id AND l.po_line_id IS NOT NULL);
  IF _linked THEN
    NEW.goods_received_date := public.ap_invoice_goods_received_date(NEW.id, NEW.tenant_id, NEW.po_id);
  END IF;

  NEW.terms_date := CASE _basis
    WHEN 'goods_received' THEN
      CASE WHEN NEW.goods_received_date IS NULL THEN NEW.invoice_date
           ELSE GREATEST(NEW.invoice_date, NEW.goods_received_date + _accept) END
    WHEN 'invoice_received' THEN
      GREATEST(NEW.invoice_date, COALESCE(NEW.invoice_received_date, NEW.created_at::date, CURRENT_DATE))
    WHEN 'entry' THEN COALESCE(NEW.created_at::date, CURRENT_DATE)
    ELSE NEW.invoice_date
  END;
  NEW.terms_date_basis := _basis;
  _computed := NEW.terms_date + _days;
  _legacy := NEW.invoice_date + _days;

  -- Sans indication, une échéance fournie différente du calcul est une échéance saisie (imports, anciens
  -- écrans). L'ancienne formule (date de facture + délai), qu'envoient encore les appelants d'avant V390,
  -- n'en est pas une.
  IF NEW.due_date_manual IS NULL THEN
    NEW.due_date_manual := NEW.due_date IS NOT NULL AND NEW.due_date IS DISTINCT FROM _computed
                           AND NEW.due_date IS DISTINCT FROM _legacy;
  END IF;
  -- Mise à jour qui change l'échéance sans toucher à l'indicateur (PATCH partiel) : la date envoyée est saisie.
  IF TG_OP = 'UPDATE' AND NEW.due_date_manual IS NOT DISTINCT FROM OLD.due_date_manual
     AND NEW.due_date IS DISTINCT FROM OLD.due_date AND NEW.due_date IS NOT NULL
     AND NEW.due_date IS DISTINCT FROM _computed AND NEW.due_date IS DISTINCT FROM _legacy THEN
    NEW.due_date_manual := true;
  END IF;
  IF NOT NEW.due_date_manual OR NEW.due_date IS NULL THEN
    NEW.due_date := _computed;
    NEW.due_date_manual := false;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ap_invoice_terms_date() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ap_invoice_terms_date BEFORE INSERT OR UPDATE ON public.ap_invoices
  FOR EACH ROW EXECUTE FUNCTION public.ap_invoice_terms_date();

-- Réception validée : les factures approuvées et non soldées de la commande dont le départ est encore
-- provisoire prennent leur échéance définitive.
CREATE FUNCTION public.ap_invoice_terms_date_on_receipt() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE public.ap_invoices i SET terms_date = i.terms_date
   WHERE i.tenant_id = NEW.tenant_id
     AND i.approval_status = 'approved'
     AND i.status IN ('open', 'partially_paid', 'overdue')
     AND i.terms_date_basis = 'goods_received'
     AND i.goods_received_date IS NULL
     AND NOT i.due_date_manual
     AND i.opening_batch_id IS NULL
     AND (i.po_id = NEW.po_id OR EXISTS (
           SELECT 1 FROM public.ap_invoice_lines l JOIN public.po_lines pl ON pl.id = l.po_line_id
            WHERE l.invoice_id = i.id AND pl.po_id = NEW.po_id));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ap_invoice_terms_date_on_receipt() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ap_invoice_terms_date_on_receipt AFTER UPDATE OF status ON public.goods_receipts
  FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed')
  EXECUTE FUNCTION public.ap_invoice_terms_date_on_receipt();

-- Les lignes s'enregistrent après l'en-tête : un changement de lien avec la commande relance le calcul.
CREATE FUNCTION public.ap_invoice_lines_terms_date() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE public.ap_invoices i SET terms_date = i.terms_date
   WHERE i.id = COALESCE(NEW.invoice_id, OLD.invoice_id)
     AND i.approval_status IN ('draft', 'rejected', 'pending')
     AND i.opening_batch_id IS NULL;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ap_invoice_lines_terms_date() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ap_invoice_lines_terms_date AFTER INSERT OR DELETE OR UPDATE OF po_line_id ON public.ap_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION public.ap_invoice_lines_terms_date();

-- Historique : la date de base était la date de facture ; une échéance différente du calcul d'alors
-- était saisie. Déclencheurs utilisateur suspendus pour cette seule mise à jour (périodes closes, garde).
ALTER TABLE public.ap_invoices DISABLE TRIGGER USER;
UPDATE public.ap_invoices i
   SET terms_date = i.invoice_date,
       terms_date_basis = 'invoice',
       due_date_manual = i.opening_batch_id IS NOT NULL
         OR i.due_date IS DISTINCT FROM i.invoice_date + COALESCE(
              (SELECT CASE WHEN s.payment_terms >= 0 THEN s.payment_terms END
                 FROM public.suppliers s WHERE s.id = i.supplier_id), 30);
ALTER TABLE public.ap_invoices ENABLE TRIGGER USER;
ALTER TABLE public.ap_invoices ALTER COLUMN due_date_manual SET NOT NULL;

-- Retard à la date du jour, sans dépendre du statut enregistré (« overdue » n'est posé qu'au paiement).
CREATE VIEW public.ap_invoice_due_status WITH (security_invoker = true) AS
SELECT i.id, i.tenant_id, i.supplier_id, i.po_id, i.invoice_number, i.invoice_date, i.terms_date_basis, i.terms_date,
       i.goods_received_date, i.due_date, i.due_date_manual, i.total, i.amount_paid,
       i.total - COALESCE(i.amount_paid, 0) AS outstanding,
       CASE WHEN i.approval_status = 'approved' AND i.total - COALESCE(i.amount_paid, 0) > 0 AND i.due_date < CURRENT_DATE
            THEN CURRENT_DATE - i.due_date ELSE 0 END AS days_overdue,
       (i.approval_status = 'approved' AND i.total - COALESCE(i.amount_paid, 0) > 0 AND i.due_date < CURRENT_DATE) AS is_overdue,
       (i.approval_status IN ('submitted', 'pending') AND i.due_date < CURRENT_DATE) AS due_while_in_approval
  FROM public.ap_invoices i;
GRANT SELECT ON public.ap_invoice_due_status TO authenticated;

-- save_document_draft (V325) : l'en-tête d'une facture accepte l'échéance saisie et les dates de réception.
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
    header_keys:=ARRAY['supplier_id','po_id','invoice_number','invoice_date','due_date','control_total','currency','exchange_rate','withholding_rate_id',
      'due_date_manual','invoice_received_date','goods_received_date'];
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
