-- V510 : justesse comptable des fournisseurs (audit 68, lot A ; décisions D1 à D4 du propriétaire, 27/12/2026).
-- 1. Date comptable séparée de la date de facture (Sage 300 : « Posting Date ») : proposée à la date de facture, reportée au
--    premier jour ouvert quand la période Fournisseurs est close. L'échéance et l'âge gardent la date de facture.
-- 2. L'avoir reprend les comptes de charge, de TVA et les sections de la facture, au prorata ou selon la répartition choisie.
-- 3. La retenue à la source se recalcule sur le net après avoir.
-- 4. Un règlement, un avoir ou une imputation ne précède pas la facture (clients et fournisseurs).
-- 5. Avances fournisseurs dans la concordance ; écritures en attente de transfert visibles dans la balance âgée.

ALTER TABLE public.ap_invoices ADD COLUMN posting_date date;
COMMENT ON COLUMN public.ap_invoices.posting_date IS 'Date comptable : facultative en brouillon, fixée à l''approbation (premier jour ouvert si la période est close). NULL sur une dette reprise.';
ALTER TABLE public.ap_credit_notes ADD COLUMN withholding_adjustment numeric NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.ap_credit_notes.withholding_adjustment IS 'Retenue à la source retirée de la facture par cet avoir.';

-- Factures déjà comptabilisées : la date de leur écriture. Les déclencheurs sont suspendus pour cette seule reprise.
ALTER TABLE public.ap_invoices DISABLE TRIGGER USER;
UPDATE public.ap_invoices i SET posting_date = e.entry_date
  FROM public.journal_entries e WHERE e.id = i.journal_entry_id AND i.opening_batch_id IS NULL;
ALTER TABLE public.ap_invoices ENABLE TRIGGER USER;

CREATE FUNCTION public.ap_first_open_date(_tenant uuid, _date date) RETURNS date
LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE _d date := _date;
BEGIN
  LOOP
    BEGIN
      PERFORM public.assert_fiscal_period_open(_tenant, _d, 'AP');
      RETURN _d;
    EXCEPTION WHEN SQLSTATE 'QG003' THEN
      -- Date à venir, ou aucun jour ouvert jusqu'à aujourd'hui : l'appelant contrôle la période et refuse avec son motif.
      IF _d >= CURRENT_DATE THEN RETURN _d; END IF;
      _d := least((date_trunc('month', _d) + interval '1 month')::date, CURRENT_DATE);
    END;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public.ap_first_open_date(uuid, date) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ap_invoice_posting_date() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  -- Une dette reprise n'est pas comptabilisée ici ; une facture approuvée garde sa date comptable.
  IF NEW.opening_batch_id IS NOT NULL THEN NEW.posting_date := NULL; RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.approval_status = 'approved' THEN NEW.posting_date := OLD.posting_date; RETURN NEW; END IF;
  IF NEW.approval_status = 'approved' THEN
    NEW.posting_date := public.ap_first_open_date(NEW.tenant_id, greatest(NEW.posting_date, NEW.invoice_date));
  ELSIF NEW.posting_date < NEW.invoice_date THEN
    RAISE EXCEPTION 'Facture % : la date comptable (%) ne peut pas précéder la date de facture (%)', NEW.invoice_number,
      to_char(NEW.posting_date, 'DD/MM/YYYY'), to_char(NEW.invoice_date, 'DD/MM/YYYY') USING ERRCODE = 'QG008';
  ELSIF NEW.approval_status = 'submitted' THEN
    -- L'auteur apprend tout de suite qu'aucune période ne peut recevoir la facture, pas l'approbateur.
    PERFORM public.assert_fiscal_period_open(NEW.tenant_id,
      public.ap_first_open_date(NEW.tenant_id, COALESCE(NEW.posting_date, NEW.invoice_date)), 'AP');
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.ap_invoice_posting_date() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER trg_ap_invoice_posting_date BEFORE INSERT OR UPDATE ON public.ap_invoices
  FOR EACH ROW EXECUTE FUNCTION public.ap_invoice_posting_date();

-- Date comptable qu'aurait la facture si elle était approuvée maintenant.
CREATE FUNCTION public.ap_invoice_expected_posting_date(_id uuid) RETURNS date
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _inv public.ap_invoices%ROWTYPE;
BEGIN
  PERFORM public.require_company_module('AP');
  _inv := public.ap_invoice_for_caller(_id);
  IF _inv.opening_batch_id IS NOT NULL THEN RETURN NULL; END IF;
  IF _inv.approval_status = 'approved' THEN RETURN _inv.posting_date; END IF;
  RETURN public.ap_first_open_date(_inv.tenant_id, COALESCE(_inv.posting_date, _inv.invoice_date));
END $function$;
REVOKE ALL ON FUNCTION public.ap_invoice_expected_posting_date(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ap_invoice_expected_posting_date(uuid) TO authenticated;

-- Le brouillon peut porter la vraie date d'une facture reçue après la clôture ; la période se contrôle à l'approbation.
CREATE OR REPLACE FUNCTION public.enforce_fiscal_period()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid;
BEGIN
  IF TG_TABLE_NAME = 'ar_invoices' THEN
    -- Émission (sortie du brouillon) ou changement de date d'une facture émise ; les mises à jour
    -- de règlement (montant payé, statut) d'une facture d'une période close restent possibles.
    IF NEW.status = 'draft' THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' OR OLD.status = 'draft' OR OLD.invoice_date IS DISTINCT FROM NEW.invoice_date THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.invoice_date, 'AR');
    END IF;
  ELSIF TG_TABLE_NAME = 'ap_invoices' THEN
    -- V330 : une facture reprise n'est pas comptabilisée ; sa date d'origine précède souvent le premier exercice.
    IF NEW.opening_batch_id IS NULL AND NEW.approval_status = 'approved' THEN
      IF TG_OP = 'INSERT' THEN
        PERFORM public.assert_fiscal_period_open(NEW.tenant_id, COALESCE(NEW.posting_date, NEW.invoice_date), 'AP');
      ELSIF OLD.approval_status IS DISTINCT FROM 'approved' THEN
        PERFORM public.assert_fiscal_period_open(NEW.tenant_id, COALESCE(NEW.posting_date, NEW.invoice_date), 'AP');
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'payments' THEN
    IF TG_OP = 'INSERT' OR OLD.payment_date IS DISTINCT FROM NEW.payment_date THEN
      IF NEW.payment_type = 'ar_receipt' THEN
        PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.payment_date, 'AR');
      ELSIF NEW.payment_type = 'ap_payment' THEN
        PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.payment_date, 'AP');
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'purchase_orders' THEN
    IF TG_OP = 'INSERT' OR OLD.order_date IS DISTINCT FROM NEW.order_date THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.order_date, 'PURCHASING');
    END IF;
  ELSIF TG_TABLE_NAME = 'bank_transactions' THEN
    IF TG_OP = 'INSERT' OR OLD.transaction_date IS DISTINCT FROM NEW.transaction_date THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.transaction_date, 'TREASURY');
    END IF;
  ELSIF TG_TABLE_NAME = 'payroll_runs' THEN
    IF TG_OP = 'INSERT' OR OLD.pay_date IS DISTINCT FROM NEW.pay_date OR OLD.status IS DISTINCT FROM NEW.status THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.pay_date, 'PAYROLL');
    END IF;
  ELSIF TG_TABLE_NAME = 'depreciation_entries' THEN
    IF TG_OP = 'INSERT' OR OLD.period_date IS DISTINCT FROM NEW.period_date THEN
      SELECT tenant_id INTO _tenant FROM public.assets WHERE id = NEW.asset_id;
      PERFORM public.assert_fiscal_period_open(_tenant, NEW.period_date, 'ASSETS');
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.ap_invoice_journal_entry(_inv ap_invoices)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _entry_id uuid;
  _payable uuid := public.posting_account_for(_inv.tenant_id, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id));
  _purchases uuid := public.posting_account_for(_inv.tenant_id, 'PURCHASES', public.supplier_account_set(_inv.supplier_id));
  _vat uuid := public.posting_account(_inv.tenant_id, 'VAT_INPUT');
  _grni uuid := public.posting_account_for(_inv.tenant_id, 'GRNI', public.supplier_account_set(_inv.supplier_id));
  _grni_on boolean := COALESCE((public.procurement_setting(_inv.tenant_id)).grni_on_receipt, false);
  _has_lines boolean := EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _inv.id);
  _tax numeric := COALESCE(_inv.tax_amount, 0);
  _net numeric := COALESCE(_inv.subtotal, 0);
  _total numeric := round(COALESCE(_inv.subtotal, 0) + COALESCE(_inv.tax_amount, 0), 2);
  _manquants text[] := '{}';
  _l record; _clear numeric; _left numeric; _acc uuid[] := '{}'; _amt numeric[] := '{}'; _lbl text[] := '{}';
  _sec text[] := '{}'; _g record; _jl uuid; _hdr text := public.analytic_key(public.document_analytic_values('AP', _inv.id));
BEGIN
  IF _payable IS NULL THEN _manquants := _manquants || 'AP_PAYABLE'::text; END IF;
  IF _purchases IS NULL AND (NOT _has_lines OR EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _inv.id AND expense_account_id IS NULL)) THEN
    _manquants := _manquants || 'PURCHASES'::text;
  END IF;
  IF _tax <> 0 AND _vat IS NULL AND (NOT _has_lines OR EXISTS (
       SELECT 1 FROM public.ap_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
        WHERE l.invoice_id = _inv.id AND l.tax_amount <> 0 AND t.gl_account_id IS NULL)) THEN
    _manquants := _manquants || 'VAT_INPUT'::text;
  END IF;
  IF _grni_on AND _grni IS NULL AND _inv.po_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.grni_ledger g JOIN public.po_lines pl ON pl.id = g.po_line_id WHERE pl.po_id = _inv.po_id) THEN
    _manquants := _manquants || 'GRNI'::text;
  END IF;
  IF cardinality(_manquants) > 0 THEN
    RAISE EXCEPTION 'Paramétrage comptable incomplet : % ; la facture fournisseur % ne peut pas être comptabilisée',
      public.posting_roles_label(_manquants), _inv.invoice_number
      USING ERRCODE = 'QG001', HINT = 'Associer un compte actif à chaque rôle dans le paramétrage comptable.';
  END IF;
  PERFORM set_config('qerp.ap_posting', 'on', true);

  IF _has_lines THEN
    FOR _l IN SELECT l.*, pl.unit_cost FROM public.ap_invoice_lines l LEFT JOIN public.po_lines pl ON pl.id = l.po_line_id
               WHERE l.invoice_id = _inv.id ORDER BY l.line_no LOOP
      _clear := 0;
      IF _grni_on AND _l.po_line_id IS NOT NULL THEN
        _clear := greatest(0, least(round(_l.quantity * COALESCE(_l.unit_cost, 0), 2), public.grni_open(_l.po_line_id)));
        IF _clear > 0 THEN
          INSERT INTO public.grni_ledger (tenant_id, po_line_id, source, source_id, amount) VALUES (_inv.tenant_id, _l.po_line_id, 'invoice', _inv.id, -_clear);
          UPDATE public.ap_invoice_lines SET grni_cleared = _clear WHERE id = _l.id;
          _acc := _acc || _grni; _amt := _amt || _clear; _lbl := _lbl || 'DR Factures non parvenues'::text; _sec := _sec || ''::text;
        END IF;
      END IF;
      IF _l.net_amount - _clear <> 0 THEN
        _acc := _acc || COALESCE(_l.expense_account_id, _purchases); _amt := _amt || (_l.net_amount - _clear);
        _lbl := _lbl || CASE WHEN _clear > 0 THEN 'Écart de prix / quantité' ELSE 'DR Achats HT' END;
        _sec := _sec || public.analytic_key(public.line_effective_analytics('AP', _l.id));
      END IF;
    END LOOP;
    FOR _l IN SELECT COALESCE(t.gl_account_id, _vat) AS acc, sum(l.tax_amount) AS tax FROM public.ap_invoice_lines l
                LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id WHERE l.invoice_id = _inv.id AND l.tax_amount <> 0 GROUP BY 1 LOOP
      _acc := _acc || _l.acc; _amt := _amt || _l.tax; _lbl := _lbl || 'DR TVA déductible'::text; _sec := _sec || ''::text;
    END LOOP;
  ELSE
    _clear := 0;
    IF _grni_on AND _inv.po_id IS NOT NULL THEN
      _left := _net;
      FOR _l IN SELECT pl.id, public.grni_open(pl.id) AS open FROM public.po_lines pl WHERE pl.po_id = _inv.po_id ORDER BY pl.id LOOP
        EXIT WHEN _left <= 0;
        IF _l.open > 0 THEN
          INSERT INTO public.grni_ledger (tenant_id, po_line_id, source, source_id, amount) VALUES (_inv.tenant_id, _l.id, 'invoice', _inv.id, -least(_l.open, _left));
          _clear := _clear + least(_l.open, _left); _left := _left - least(_l.open, _left);
        END IF;
      END LOOP;
    END IF;
    IF _clear > 0 THEN _acc := _acc || _grni; _amt := _amt || _clear; _lbl := _lbl || 'DR Factures non parvenues'::text; _sec := _sec || ''::text; END IF;
    IF _net - _clear <> 0 THEN _acc := _acc || _purchases; _amt := _amt || (_net - _clear); _lbl := _lbl || 'DR Achats HT'::text; _sec := _sec || _hdr; END IF;
    IF _tax <> 0 THEN _acc := _acc || _vat; _amt := _amt || _tax; _lbl := _lbl || 'DR TVA déductible'::text; _sec := _sec || ''::text; END IF;
  END IF;

  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_inv.tenant_id, 'JE-AP-' || to_char(now(), 'YYYYMMDD') || '-' || substr(_inv.id::text, 1, 8),
          COALESCE(_inv.posting_date, _inv.invoice_date), 'Facture fournisseur ' || _inv.invoice_number, 'ap_invoice', 'draft', _inv.created_by)
  RETURNING id INTO _entry_id;
  -- Une ligne d'écriture par compte × ensemble de sections (V78), imputée avant la comptabilisation.
  FOR _g IN SELECT x.a, x.s, sum(x.m) AS m, min(x.l) AS l FROM unnest(_acc, _amt, _lbl, _sec) AS x(a, m, l, s)
             GROUP BY x.a, x.s HAVING sum(x.m) <> 0 ORDER BY min(x.l), x.s LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, _g.a, greatest(_g.m, 0), greatest(-_g.m, 0), _g.l) RETURNING id INTO _jl;
    IF _g.s <> '' THEN PERFORM public.impute_line_analytics(_jl, string_to_array(_g.s, ',')::uuid[]); END IF;
  END LOOP;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry_id, _payable, 0, _total, 'CR Fournisseurs');
  UPDATE public.grni_ledger SET journal_entry_id = _entry_id WHERE source = 'invoice' AND source_id = _inv.id AND journal_entry_id IS NULL;
  UPDATE public.journal_entries SET status = 'posted', posted_by = _inv.created_by, posted_at = now() WHERE id = _entry_id;
  PERFORM set_config('qerp.ap_posting', 'off', true);
  RETURN _entry_id;
END $function$;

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
      'due_date_manual','invoice_received_date','goods_received_date','posting_date'];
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

-- Répartition d'un avoir : mêmes comptes et sections que la facture, au prorata ; le reste d'arrondi va à la plus grande part.
-- La part déjà passée par « Factures non parvenues » revient au compte d'achats, débité à la réception.
CREATE FUNCTION qerp_module_internal.ap_credit_note_split(_invoice uuid, _subtotal numeric, _tax numeric)
RETURNS TABLE(kind text, account_id uuid, sections text, amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _inv public.ap_invoices%ROWTYPE;
  _purchases uuid; _vat uuid; _missing text[];
BEGIN
  SELECT * INTO STRICT _inv FROM public.ap_invoices WHERE id = _invoice;
  _purchases := public.posting_account_for(_inv.tenant_id, 'PURCHASES', public.supplier_account_set(_inv.supplier_id));
  _vat := public.posting_account(_inv.tenant_id, 'VAT_INPUT');
  RETURN QUERY
  WITH w AS (
    SELECT 'net'::text AS k, COALESCE(l.expense_account_id, _purchases) AS acc,
           public.analytic_key(public.line_effective_analytics('AP', l.id)) AS sec,
           l.net_amount - least(COALESCE(l.grni_cleared, 0), l.net_amount) AS w
      FROM public.ap_invoice_lines l WHERE l.invoice_id = _invoice
    UNION ALL
    SELECT 'net', _purchases, public.analytic_key(public.line_effective_analytics('AP', l.id)), least(l.grni_cleared, l.net_amount)
      FROM public.ap_invoice_lines l WHERE l.invoice_id = _invoice AND l.grni_cleared > 0
    UNION ALL
    SELECT 'tax', COALESCE(t.gl_account_id, _vat), '', l.tax_amount
      FROM public.ap_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id WHERE l.invoice_id = _invoice
    UNION ALL
    SELECT v.k, v.acc, v.sec, 1 FROM (VALUES ('net', _purchases, public.analytic_key(public.document_analytic_values('AP', _invoice))),
                                             ('tax', _vat, '')) AS v(k, acc, sec)
     WHERE NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _invoice)
  ), g AS (
    SELECT w.k, w.acc, COALESCE(w.sec, '') AS sec, sum(w.w) AS w, CASE w.k WHEN 'net' THEN _subtotal ELSE _tax END AS base
      FROM w WHERE w.w > 0 GROUP BY 1, 2, 3
  ), a AS (
    SELECT g.*, round(g.base * g.w / sum(g.w) OVER (PARTITION BY g.k), 2) AS amt,
           row_number() OVER (PARTITION BY g.k ORDER BY g.w DESC, g.acc, g.sec) AS rn
      FROM g WHERE g.base > 0
  )
  SELECT a.k, a.acc, a.sec, a.amt + CASE WHEN a.rn = 1 THEN a.base - sum(a.amt) OVER (PARTITION BY a.k) ELSE 0 END
    FROM a ORDER BY a.k, a.w DESC, a.acc, a.sec;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_credit_note_split(uuid, numeric, numeric) FROM PUBLIC, anon, authenticated, service_role;

-- Répartition proposée à l'écran, modifiable avant comptabilisation.
CREATE FUNCTION public.ap_credit_note_distribution(_invoice_id uuid, _subtotal numeric)
RETURNS TABLE(account_id uuid, account_code text, account_name text, sections text, section_label text, amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.require_company_module('AP');
  IF NOT public.has_permission(auth.uid(), 'ap.credit_note') THEN
    RAISE EXCEPTION 'Droit insuffisant : établir un avoir fournisseur' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ap_invoices i WHERE i.id = _invoice_id AND i.tenant_id = public.get_user_tenant_id(auth.uid())) THEN
    RAISE EXCEPTION 'Facture fournisseur introuvable dans la société active' USING ERRCODE = 'QG014';
  END IF;
  RETURN QUERY
  SELECT s.account_id, g.code::text, g.name::text, s.sections,
         (SELECT string_agg(v.code, ' · ' ORDER BY v.code) FROM public.analytic_values v
           WHERE v.id = ANY (string_to_array(NULLIF(s.sections, ''), ',')::uuid[])), s.amount
    FROM qerp_module_internal.ap_credit_note_split(_invoice_id, round(COALESCE(_subtotal, 0), 2), 0) s
    LEFT JOIN public.gl_accounts g ON g.id = s.account_id;
END $function$;
REVOKE ALL ON FUNCTION public.ap_credit_note_distribution(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ap_credit_note_distribution(uuid, numeric) TO authenticated;

DROP FUNCTION public.create_ap_credit_note(uuid, text, date, numeric, numeric, text);
DROP FUNCTION qerp_module_internal.create_ap_credit_note(uuid, text, date, numeric, numeric, text);
CREATE OR REPLACE FUNCTION qerp_module_internal.create_ap_credit_note(_invoice_id uuid, _reason text, _credit_date date, _subtotal numeric, _tax_amount numeric, _supplier_reference text DEFAULT NULL::text, _accounts jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _inv public.ap_invoices%ROWTYPE;
  _date date := COALESCE(_credit_date, CURRENT_DATE);
  _sub numeric := ROUND(COALESCE(_subtotal, 0), 2);
  _tax numeric := ROUND(COALESCE(_tax_amount, 0), 2);
  _total numeric;
  _done_sub numeric; _done_tax numeric;
  _payable uuid;
  _split record; _line uuid;
  _base text; _wh numeric := 0; _wh_new numeric; _wh_taken numeric; _step numeric;
  _id uuid := gen_random_uuid();
  _number text; _entry uuid; _alloc numeric;
BEGIN
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Aucune société active' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_permission(auth.uid(), 'ap.credit_note') THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'ap.credit_note')
      USING ERRCODE = '42501';
  END IF;
  IF _reason IS NULL OR btrim(_reason) = '' THEN
    RAISE EXCEPTION 'Motif de l''avoir obligatoire' USING ERRCODE = 'QG014';
  END IF;
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture fournisseur introuvable dans la société active' USING ERRCODE = 'QG014'; END IF;
  IF _inv.approval_status <> 'approved' OR _inv.status NOT IN ('open', 'partially_paid', 'overdue', 'paid') THEN
    RAISE EXCEPTION 'Seule une facture fournisseur approuvée se crédite (facture %)', _inv.invoice_number
      USING ERRCODE = 'QG014';
  END IF;
  IF _sub < 0 OR _tax < 0 OR _sub + _tax <= 0 THEN
    RAISE EXCEPTION 'Montants de l''avoir invalides (HT %, TVA %)', _sub, _tax USING ERRCODE = 'QG014';
  END IF;
  SELECT COALESCE(sum(subtotal), 0), COALESCE(sum(tax_amount), 0) INTO _done_sub, _done_tax
    FROM public.ap_credit_notes WHERE invoice_id = _invoice_id;
  IF _done_sub + _sub > _inv.subtotal THEN
    RAISE EXCEPTION 'HT des avoirs (%) supérieur au HT de la facture % (%)', _done_sub + _sub, _inv.invoice_number, _inv.subtotal
      USING ERRCODE = 'QG014';
  END IF;
  IF _done_tax + _tax > _inv.tax_amount THEN
    RAISE EXCEPTION 'TVA des avoirs (%) supérieure à la TVA de la facture % (%)', _done_tax + _tax, _inv.invoice_number, _inv.tax_amount
      USING ERRCODE = 'QG014';
  END IF;
  IF _date < COALESCE(_inv.posting_date, _inv.invoice_date) THEN
    RAISE EXCEPTION 'La date de l''avoir (%) ne peut pas précéder celle de la facture % (%)', to_char(_date, 'DD/MM/YYYY'), _inv.invoice_number,
      to_char(COALESCE(_inv.posting_date, _inv.invoice_date), 'DD/MM/YYYY') USING ERRCODE = 'QG014';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AP');
  _total := _sub + _tax;

  _payable := public.require_posting_account(_tenant, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id));
  -- Répartition choisie : comptes de la société, ouverts à la saisie, dont la somme fait le HT de l'avoir.
  IF _accounts IS NOT NULL AND _sub > 0 THEN
    IF jsonb_typeof(_accounts) <> 'array' OR jsonb_array_length(_accounts) = 0 THEN
      RAISE EXCEPTION 'Répartition de l''avoir invalide' USING ERRCODE = 'QG014';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(_accounts) x WHERE COALESCE((x ->> 'amount')::numeric, 0) <= 0) THEN
      RAISE EXCEPTION 'Chaque ligne de la répartition porte un montant positif' USING ERRCODE = 'QG014';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(_accounts) x
                WHERE NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = (x ->> 'account_id')::uuid AND g.tenant_id = _tenant
                                     AND g.is_active AND NOT g.is_header)) THEN
      RAISE EXCEPTION 'La répartition de l''avoir cite un compte absent, inactif ou de regroupement' USING ERRCODE = 'QG014';
    END IF;
    IF (SELECT sum(round((x ->> 'amount')::numeric, 2)) FROM jsonb_array_elements(_accounts) x) <> _sub THEN
      RAISE EXCEPTION 'La répartition (%) ne fait pas le HT de l''avoir (%)',
        (SELECT sum(round((x ->> 'amount')::numeric, 2)) FROM jsonb_array_elements(_accounts) x), _sub USING ERRCODE = 'QG014';
    END IF;
  END IF;
  IF _accounts IS NULL AND EXISTS (SELECT 1 FROM qerp_module_internal.ap_credit_note_split(_invoice_id, _sub, 0) s WHERE s.account_id IS NULL) THEN
    PERFORM public.require_posting_account(_tenant, 'PURCHASES', public.supplier_account_set(_inv.supplier_id));
  END IF;
  IF EXISTS (SELECT 1 FROM qerp_module_internal.ap_credit_note_split(_invoice_id, 0, _tax) s WHERE s.account_id IS NULL) THEN
    PERFORM public.require_posting_account(_tenant, 'VAT_INPUT');
  END IF;

  INSERT INTO public.ar_numbering_series (tenant_id, doc_type, prefix, format, next_number, reset_frequency)
  SELECT _tenant, 'ap_credit_note', 'AVF-', 'AVF-YYYY-####', 1, 'yearly'
   WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series WHERE tenant_id = _tenant AND doc_type = 'ap_credit_note');
  _number := public.next_document_number(_tenant, 'ap_credit_note', _date);

  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-AVF-' || to_char(now(), 'YYYYMMDD') || '-' || substr(_id::text, 1, 8), _date,
          'Avoir fournisseur ' || _number || ' sur facture ' || _inv.invoice_number || ' — ' || btrim(_reason),
          'ap_credit_note', 'draft', auth.uid())
  RETURNING id INTO _entry;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry, _payable, _total, 0, 'DR Fournisseurs (avoir)');
  FOR _split IN
    SELECT z.kind, z.account_id, z.sections, sum(z.amount) AS amount FROM (
      SELECT s.* FROM qerp_module_internal.ap_credit_note_split(_invoice_id, CASE WHEN _accounts IS NULL THEN _sub ELSE 0 END, _tax) s
      UNION ALL
      SELECT 'net', (x ->> 'account_id')::uuid, COALESCE(x ->> 'sections', ''), round((x ->> 'amount')::numeric, 2)
        FROM jsonb_array_elements(CASE WHEN _sub > 0 THEN COALESCE(_accounts, '[]'::jsonb) ELSE '[]'::jsonb END) x
    ) z GROUP BY 1, 2, 3 HAVING sum(z.amount) <> 0 ORDER BY 1, 4 DESC, 2, 3
  LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry, _split.account_id, 0, _split.amount, CASE _split.kind WHEN 'net' THEN 'CR Achats (avoir)' ELSE 'CR TVA récupérable (avoir)' END)
    RETURNING id INTO _line;
    IF _split.sections <> '' THEN PERFORM public.impute_line_analytics(_line, string_to_array(_split.sections, ',')::uuid[]); END IF;
  END LOOP;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;

  -- Retenue à la source : recalculée sur le net après avoir, jamais sous ce qui est déjà retenu.
  IF COALESCE(_inv.withholding_amount, 0) > 0 THEN
    SELECT r.base INTO _base FROM public.ap_withholding_rates r WHERE r.id = _inv.withholding_rate_id;
    SELECT COALESCE(sum(p.withholding_amount), 0) INTO _wh_taken FROM public.payments p WHERE p.ap_invoice_id = _invoice_id AND p.payment_type = 'ap_payment';
    _step := (public.withholding_setting(_tenant)).rounding_step;
    _wh_new := round((CASE WHEN _base = 'gross' THEN _inv.total - _done_sub - _done_tax - _total ELSE _inv.subtotal - _done_sub - _sub END)
                     * _inv.withholding_rate_pct / 100 / _step) * _step;
    _wh_new := least(_inv.withholding_amount, greatest(_wh_new, _wh_taken, 0));
    _wh := _inv.withholding_amount - _wh_new;
    IF _wh > 0 THEN
      PERFORM set_config('qerp.ap_withholding_adjust', 'on', true);
      UPDATE public.ap_invoices SET withholding_amount = _wh_new WHERE id = _invoice_id;
      PERFORM set_config('qerp.ap_withholding_adjust', 'off', true);
    END IF;
  END IF;

  _alloc := LEAST(_total, GREATEST(_inv.total - _inv.amount_paid, 0));
  INSERT INTO public.ap_credit_notes (id, tenant_id, credit_note_number, invoice_id, supplier_id, supplier_reference, credit_date,
                                      reason, subtotal, tax_amount, total, amount_allocated, journal_entry_id, created_by, withholding_adjustment)
  VALUES (_id, _tenant, _number, _invoice_id, _inv.supplier_id, NULLIF(btrim(COALESCE(_supplier_reference, '')), ''), _date,
          btrim(_reason), _sub, _tax, _total, _alloc, _entry, auth.uid(), _wh);
  IF _alloc > 0 THEN
    INSERT INTO public.payments (tenant_id, payment_type, ap_invoice_id, amount, payment_date, payment_method,
                                 reference, journal_entry_id, created_by, source_ap_credit_note_id)
    VALUES (_tenant, 'ap_credit', _invoice_id, _alloc, _date, 'credit_note', _number, _entry, auth.uid(), _id);
  END IF;
  RETURN _id;
END; $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.create_ap_credit_note(uuid, text, date, numeric, numeric, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.create_ap_credit_note(_invoice_id uuid, _reason text, _credit_date date, _subtotal numeric, _tax_amount numeric,
  _supplier_reference text DEFAULT NULL::text, _accounts jsonb DEFAULT NULL::jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AP'); RETURN qerp_module_internal.create_ap_credit_note($1,$2,$3,$4,$5,$6,$7); END;$function$;
REVOKE ALL ON FUNCTION public.create_ap_credit_note(uuid, text, date, numeric, numeric, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ap_credit_note(uuid, text, date, numeric, numeric, text, jsonb) TO authenticated;

-- Marchandise rendue avant la facture : l'avoir du retour prend au plus tôt la date de la facture.
CREATE OR REPLACE FUNCTION qerp_module_internal.credit_supplier_return(_return_id uuid, _invoice_id uuid, _supplier_reference text DEFAULT NULL::text, _credit_date date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.supplier_returns%ROWTYPE;
  _inv public.ap_invoices%ROWTYPE;
  _tax numeric; _cn uuid;
BEGIN
  SELECT * INTO _r FROM public.supplier_returns WHERE id = _return_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Retour fournisseur introuvable dans la société active' USING ERRCODE = 'QG014'; END IF;
  IF _r.credit_note_id IS NOT NULL THEN
    RAISE EXCEPTION 'Le retour % a déjà son avoir', _r.return_number USING ERRCODE = 'QG014';
  END IF;
  IF _r.total_value <= 0 THEN
    RAISE EXCEPTION 'Le retour % n''a pas de valeur à créditer', _r.return_number USING ERRCODE = 'QG014';
  END IF;
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice_id AND tenant_id = _tenant;
  IF NOT FOUND OR _inv.po_id IS DISTINCT FROM _r.po_id THEN
    RAISE EXCEPTION 'La facture à créditer doit être une facture de la commande du retour' USING ERRCODE = 'QG014';
  END IF;
  _tax := CASE WHEN _inv.subtotal > 0 THEN ROUND(_r.total_value * _inv.tax_amount / _inv.subtotal, 2) ELSE 0 END;
  _cn := public.create_ap_credit_note(_invoice_id, 'Retour ' || _r.return_number || ' — ' || _r.reason,
                                      CASE WHEN _credit_date IS DISTINCT FROM _r.return_date AND _credit_date IS NOT NULL THEN _credit_date
                                           ELSE greatest(_r.return_date, COALESCE(_inv.posting_date, _inv.invoice_date)) END, _r.total_value, _tax, _supplier_reference);
  UPDATE public.ap_credit_notes SET supplier_return_id = _r.id WHERE id = _cn;
  UPDATE public.supplier_returns SET credit_note_id = _cn WHERE id = _r.id;
  RETURN _cn;
END; $function$;

CREATE OR REPLACE FUNCTION public.ap_invoice_withholding()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _r public.ap_withholding_rates%ROWTYPE;
  _s public.ap_withholding_settings;
  _exempt date;
  _base numeric;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.withholding_rate_id IS NULL THEN
    SELECT s.withholding_rate_id INTO NEW.withholding_rate_id FROM public.suppliers s WHERE s.id = NEW.supplier_id;
  END IF;
  -- Seul un avoir (create_ap_credit_note) réduit la retenue d'une facture approuvée.
  IF TG_OP = 'UPDATE' AND OLD.approval_status = 'approved' AND current_setting('qerp.ap_withholding_adjust', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.approval_status = 'approved' THEN
    NEW.withholding_rate_id := OLD.withholding_rate_id; NEW.withholding_rate_pct := OLD.withholding_rate_pct; NEW.withholding_amount := OLD.withholding_amount;
    RETURN NEW;
  END IF;
  NEW.withholding_rate_pct := NULL; NEW.withholding_amount := 0;
  IF NEW.withholding_rate_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO _r FROM public.ap_withholding_rates WHERE id = NEW.withholding_rate_id AND tenant_id = NEW.tenant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catégorie de retenue inconnue dans la société' USING ERRCODE = 'QG034'; END IF;
  _s := public.withholding_setting(NEW.tenant_id);
  IF NOT _s.enabled OR NOT _r.is_active OR COALESCE(_r.rate_pct, 0) <= 0 THEN RETURN NEW; END IF;
  SELECT s.withholding_exempt_until INTO _exempt FROM public.suppliers s WHERE s.id = NEW.supplier_id;
  IF _exempt IS NOT NULL AND NEW.invoice_date <= _exempt THEN RETURN NEW; END IF;
  IF (_r.valid_from IS NOT NULL AND NEW.invoice_date < _r.valid_from) OR (_r.valid_to IS NOT NULL AND NEW.invoice_date > _r.valid_to) THEN
    -- Hors validité : la facture reste modifiable en brouillon, mais ne se soumet pas avec un taux périmé.
    IF NEW.approval_status NOT IN ('draft', 'rejected') THEN
      RAISE EXCEPTION 'Retenue « % » : taux non valable au % (validité % → %) ; choisissez la catégorie en vigueur',
        _r.category, NEW.invoice_date, COALESCE(_r.valid_from::text, '…'), COALESCE(_r.valid_to::text, '…') USING ERRCODE = 'QG034';
    END IF;
    RETURN NEW;
  END IF;
  _base := CASE _r.base WHEN 'gross' THEN COALESCE(NEW.subtotal, 0) + COALESCE(NEW.tax_amount, 0) ELSE COALESCE(NEW.subtotal, 0) END;
  IF _r.min_base IS NOT NULL AND _base < _r.min_base THEN RETURN NEW; END IF;
  NEW.withholding_rate_pct := _r.rate_pct;
  NEW.withholding_amount := round(_base * _r.rate_pct / 100 / _s.rounding_step) * _s.rounding_step;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  _app boolean := current_user IN ('authenticated', 'anon', 'qerp_api');
  _tenant uuid; _status text; _total numeric; _paid numeric; _droit text; _piece date;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    IF _app THEN
      RAISE EXCEPTION 'Un règlement enregistré ne se modifie pas et ne se supprime pas : l''annuler (contre-passation)'
        USING ERRCODE = 'QG005';
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF NEW.reversal_of IS NOT NULL THEN
    IF _app THEN
      RAISE EXCEPTION 'Une annulation de règlement passe par la fonction d''annulation' USING ERRCODE = 'QG005';
    END IF;
    RETURN NEW;
  END IF;

  -- V510 : un règlement ou une imputation ne précède pas la facture, sinon la balance âgée et le compte diffèrent entre les deux dates.
  IF NEW.payment_type LIKE 'ar%' THEN
    SELECT i.invoice_date INTO _piece FROM public.ar_invoices i WHERE i.id = NEW.ar_invoice_id;
  ELSE
    SELECT COALESCE(i.posting_date, i.invoice_date) INTO _piece FROM public.ap_invoices i WHERE i.id = NEW.ap_invoice_id;
  END IF;
  IF COALESCE(NEW.payment_date, CURRENT_DATE) < _piece THEN
    RAISE EXCEPTION 'La date du règlement (%) précède celle de la facture (%) : un paiement anticipé s''enregistre en %',
      to_char(COALESCE(NEW.payment_date, CURRENT_DATE), 'DD/MM/YYYY'), to_char(_piece, 'DD/MM/YYYY'),
      CASE WHEN NEW.payment_type LIKE 'ar%' THEN 'acompte client' ELSE 'avance fournisseur' END USING ERRCODE = 'QG005';
  END IF;

  IF NEW.payment_type IN ('ar_credit', 'ar_advance') THEN
    -- Imputation d'un avoir (V45) ou d'un acompte (V49) : uniquement par les fonctions dédiées.
    IF _app THEN
      RAISE EXCEPTION 'L''imputation d''un avoir ou d''un acompte passe par la fonction d''imputation' USING ERRCODE = 'QG005';
    END IF;
    SELECT tenant_id INTO _tenant FROM public.ar_invoices WHERE id = NEW.ar_invoice_id;
    IF _tenant IS NULL OR _tenant <> NEW.tenant_id OR NEW.ap_invoice_id IS NOT NULL THEN
      RAISE EXCEPTION 'Facture introuvable dans la société du règlement' USING ERRCODE = 'QG005';
    END IF;
    RETURN NEW;
  ELSIF NEW.payment_type IN ('ap_credit', 'ap_advance') THEN
    -- Imputation d'un avoir fournisseur (V52) : uniquement par create_ap_credit_note.
    IF _app THEN
      RAISE EXCEPTION 'L''imputation d''un avoir fournisseur passe par la fonction d''avoir' USING ERRCODE = 'QG005';
    END IF;
    SELECT tenant_id INTO _tenant FROM public.ap_invoices WHERE id = NEW.ap_invoice_id;
    IF _tenant IS NULL OR _tenant <> NEW.tenant_id OR NEW.ar_invoice_id IS NOT NULL THEN
      RAISE EXCEPTION 'Facture introuvable dans la société du règlement' USING ERRCODE = 'QG005';
    END IF;
    RETURN NEW;
  ELSIF NEW.payment_type = 'ar_receipt' THEN
    IF NEW.ar_invoice_id IS NULL OR NEW.ap_invoice_id IS NOT NULL THEN
      RAISE EXCEPTION 'Un encaissement client cite une facture client, et une seule' USING ERRCODE = 'QG005';
    END IF;
    SELECT tenant_id, status, total, amount_paid INTO _tenant, _status, _total, _paid
      FROM public.ar_invoices WHERE id = NEW.ar_invoice_id;
    _droit := 'ar.receipt';
  ELSIF NEW.payment_type = 'ap_payment' THEN
    IF NEW.ap_invoice_id IS NULL OR NEW.ar_invoice_id IS NOT NULL THEN
      RAISE EXCEPTION 'Un paiement fournisseur cite une facture fournisseur, et une seule' USING ERRCODE = 'QG005';
    END IF;
    SELECT tenant_id, status, total, amount_paid INTO _tenant, _status, _total, _paid
      FROM public.ap_invoices WHERE id = NEW.ap_invoice_id;
    _droit := 'ap.pay';
  ELSE
    RAISE EXCEPTION 'Type de règlement inconnu : %', NEW.payment_type USING ERRCODE = 'QG005';
  END IF;

  IF _tenant IS NULL OR _tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'Facture introuvable dans la société du règlement' USING ERRCODE = 'QG005';
  END IF;

  IF _app THEN
    IF NEW.created_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Un règlement est enregistré au nom de l''utilisateur connecté' USING ERRCODE = 'QG005';
    END IF;
    IF NOT public.has_permission(auth.uid(), _droit) THEN
      RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = _droit)
        USING ERRCODE = '42501';
    END IF;
    IF NEW.payment_type = 'ar_receipt' AND _status NOT IN ('sent', 'open', 'posted', 'partially_paid', 'overdue') THEN
      RAISE EXCEPTION 'La facture n''est pas ouverte à l''encaissement (statut %)', _status USING ERRCODE = 'QG005';
    END IF;
    IF NEW.payment_type = 'ap_payment' AND _status NOT IN ('open', 'partially_paid', 'overdue') THEN
      RAISE EXCEPTION 'La facture n''est pas ouverte au paiement (statut %)', _status USING ERRCODE = 'QG005';
    END IF;
    IF NEW.amount > COALESCE(_total, 0) - COALESCE(_paid, 0) THEN
      RAISE EXCEPTION 'Montant (%) supérieur au reste dû (%)', NEW.amount, COALESCE(_total, 0) - COALESCE(_paid, 0)
        USING ERRCODE = 'QG005';
    END IF;
  END IF;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.apply_supplier_advance(_invoice_id uuid, _advance_id uuid, _amount numeric, _apply_date date DEFAULT CURRENT_DATE)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _inv public.ap_invoices%ROWTYPE;
  _adv public.ap_supplier_advances%ROWTYPE;
  _date date := COALESCE(_apply_date, CURRENT_DATE);
  _entry uuid;
  _pay uuid := gen_random_uuid();
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ap.pay') THEN
    RAISE EXCEPTION 'Droit insuffisant : payer les fournisseurs' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture introuvable dans la société active' USING ERRCODE = 'QG031'; END IF;
  IF _inv.approval_status IS DISTINCT FROM 'approved' OR _inv.status NOT IN ('open', 'partially_paid', 'overdue') THEN
    RAISE EXCEPTION 'La facture % n''est pas approuvée et ouverte (statut %)', _inv.invoice_number, _inv.status USING ERRCODE = 'QG031';
  END IF;
  SELECT * INTO _adv FROM public.ap_supplier_advances WHERE id = _advance_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avance introuvable dans la société active' USING ERRCODE = 'QG031'; END IF;
  IF _adv.supplier_id <> _inv.supplier_id THEN RAISE EXCEPTION 'L''avance a été versée à un autre fournisseur' USING ERRCODE = 'QG031'; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Le montant imputé doit être positif' USING ERRCODE = 'QG031'; END IF;
  IF _amount > _inv.total - _inv.amount_paid THEN
    RAISE EXCEPTION 'Montant (%) supérieur au reste dû de la facture (%)', _amount, _inv.total - _inv.amount_paid USING ERRCODE = 'QG031';
  END IF;
  IF _amount > _adv.amount - _adv.amount_applied THEN
    RAISE EXCEPTION 'Montant supérieur au disponible de l''avance (%)', _adv.amount - _adv.amount_applied USING ERRCODE = 'QG031';
  END IF;
  IF _date < _adv.paid_date THEN
    RAISE EXCEPTION 'L''imputation (%) ne peut pas précéder l''avance % (%)', to_char(_date, 'DD/MM/YYYY'), _adv.advance_number,
      to_char(_adv.paid_date, 'DD/MM/YYYY') USING ERRCODE = 'QG031';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AP');
  _entry := public.post_two_line_entry(_tenant, _date, 'ap_advance_application',
    'Imputation de l''avance ' || _adv.advance_number || ' sur ' || _inv.invoice_number,
    public.require_posting_account(_tenant, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id)),
    public.require_posting_account(_tenant, 'SUPPLIER_ADVANCE', public.supplier_account_set(_inv.supplier_id)), _amount);
  UPDATE public.ap_supplier_advances SET amount_applied = amount_applied + _amount WHERE id = _adv.id;
  INSERT INTO public.payments (id, tenant_id, payment_type, ap_invoice_id, amount, payment_date, payment_method, reference,
                               journal_entry_id, created_by, source_supplier_advance_id)
  VALUES (_pay, _tenant, 'ap_advance', _invoice_id, _amount, _date, 'advance', _adv.advance_number, _entry, auth.uid(), _adv.id);
  RETURN _pay;
END $function$;

-- Une facture entre dans la balance à sa date comptable ; son âge se compte toujours depuis son échéance.
CREATE OR REPLACE FUNCTION public.ap_aging_at(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(kind text, document_id uuid, document_number text, supplier_id uuid, supplier_name text, document_date date, due_date date, total numeric, settled numeric, outstanding numeric, days_overdue integer, currency text, fx_total numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  paid AS (
    SELECT p.ap_invoice_id AS invoice_id, sum(p.amount) AS amount
      FROM public.payments p, t
     WHERE p.tenant_id = t.id AND p.ap_invoice_id IS NOT NULL
       AND p.payment_type IN ('ap_payment', 'ap_credit', 'ap_advance') AND p.payment_date <= _as_of
     GROUP BY p.ap_invoice_id
  ),
  allocated AS (
    SELECT p.source_ap_credit_note_id AS credit_note_id, sum(p.amount) AS amount
      FROM public.payments p, t
     WHERE p.tenant_id = t.id AND p.source_ap_credit_note_id IS NOT NULL
       AND p.payment_type = 'ap_credit' AND p.payment_date <= _as_of
     GROUP BY p.source_ap_credit_note_id
  )
  SELECT 'invoice'::text, i.id, i.invoice_number, i.supplier_id, s.name, i.invoice_date, i.due_date,
         i.total, coalesce(pd.amount, 0), i.total - coalesce(pd.amount, 0),
         greatest(_as_of - i.due_date, 0), i.currency, i.fx_total
    FROM public.ap_invoices i
    JOIN t ON i.tenant_id = t.id
    LEFT JOIN public.suppliers s ON s.id = i.supplier_id
    LEFT JOIN paid pd ON pd.invoice_id = i.id
   WHERE i.approval_status = 'approved' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of
     AND i.total - coalesce(pd.amount, 0) <> 0
  UNION ALL
  SELECT 'credit_note'::text, c.id, c.credit_note_number, c.supplier_id, s.name, c.credit_date, c.credit_date,
         -c.total, -coalesce(a.amount, 0), -(c.total - coalesce(a.amount, 0)),
         0, NULL::text, NULL::numeric
    FROM public.ap_credit_notes c
    JOIN t ON c.tenant_id = t.id
    LEFT JOIN public.suppliers s ON s.id = c.supplier_id
    LEFT JOIN allocated a ON a.credit_note_id = c.id
   WHERE c.credit_date <= _as_of AND c.total - coalesce(a.amount, 0) <> 0
$function$;

CREATE OR REPLACE FUNCTION public.fx_revaluation_items(_date date)
 RETURNS TABLE(kind text, invoice_id uuid, invoice_number text, party_id uuid, party_name text, currency text, invoice_rate numeric, fx_outstanding numeric, book_value numeric, closing_rate numeric, closing_value numeric, difference numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  docs AS (
    SELECT 'ar'::text AS kind, i.id, i.invoice_number, i.customer_id AS party_id, c.name AS party_name, i.currency, i.exchange_rate,
           i.total - COALESCE((SELECT sum(p.amount) FROM public.payments p WHERE p.ar_invoice_id = i.id AND p.payment_date <= _date), 0) AS book
      FROM public.ar_invoices i JOIN public.customers c ON c.id = i.customer_id
     WHERE i.tenant_id = (SELECT id FROM t) AND i.currency IS NOT NULL AND i.invoice_date <= _date
       AND i.status NOT IN ('draft', 'cancelled', 'void')
    UNION ALL
    SELECT 'ap', i.id, i.invoice_number, i.supplier_id, s.name, i.currency, i.exchange_rate,
           i.total - COALESCE((SELECT sum(p.amount) FROM public.payments p WHERE p.ap_invoice_id = i.id AND p.payment_date <= _date), 0)
      FROM public.ap_invoices i JOIN public.suppliers s ON s.id = i.supplier_id
     WHERE i.tenant_id = (SELECT id FROM t) AND i.currency IS NOT NULL AND COALESCE(i.posting_date, i.invoice_date) <= _date
       AND i.approval_status = 'approved' AND i.status NOT IN ('draft', 'cancelled', 'void'))
  SELECT d.kind, d.id, d.invoice_number, d.party_id, d.party_name, d.currency, d.exchange_rate,
         round(d.book / d.exchange_rate, 2), d.book, r.rate, round(round(d.book / d.exchange_rate, 2) * r.rate, 2),
         CASE WHEN r.rate IS NULL THEN NULL
              WHEN d.kind = 'ar' THEN round(round(d.book / d.exchange_rate, 2) * r.rate, 2) - d.book
              ELSE d.book - round(round(d.book / d.exchange_rate, 2) * r.rate, 2) END
    FROM docs d
    CROSS JOIN LATERAL (SELECT public.exchange_rate_at((SELECT id FROM t), d.currency, _date) AS rate) r
   WHERE d.book > 0
   ORDER BY d.kind, d.currency, d.invoice_number
$function$;

CREATE FUNCTION public.ap_ledger_at(_as_of date DEFAULT CURRENT_DATE)
RETURNS TABLE(payable numeric, payable_pending numeric, advances numeric, advances_pending numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  WITH r AS MATERIALIZED (SELECT x AS id FROM public.posting_role_accounts('AP_PAYABLE') x),
  a AS MATERIALIZED (SELECT x AS id FROM public.posting_role_accounts('SUPPLIER_ADVANCE') x),
  m AS (
    SELECT l.account_id, e.status = 'pending' AS pending, sum(l.debit - l.credit) AS amount
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE e.tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND e.status IN ('posted', 'reversed', 'pending')
       AND e.entry_date <= _as_of AND l.account_id IN (SELECT id FROM r UNION SELECT id FROM a)
     GROUP BY 1, 2
  )
  SELECT COALESCE(-sum(m.amount) FILTER (WHERE m.account_id IN (SELECT id FROM r) AND NOT m.pending), 0),
         COALESCE(-sum(m.amount) FILTER (WHERE m.account_id IN (SELECT id FROM r) AND m.pending), 0),
         COALESCE(sum(m.amount) FILTER (WHERE m.account_id IN (SELECT id FROM a) AND NOT m.pending), 0),
         COALESCE(sum(m.amount) FILTER (WHERE m.account_id IN (SELECT id FROM a) AND m.pending), 0)
    FROM m HAVING public.company_module_active('GL')
$function$;
REVOKE ALL ON FUNCTION public.ap_ledger_at(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ap_ledger_at(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.gl_subledger_reconciliation_ledgers(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  s AS (SELECT * FROM public.gl_control_setting()),
  gl AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  pend AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status = 'pending' AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  r AS (
    SELECT 'AR'::text AS area, 'Clients : factures ouvertes − crédits non imputés / comptes clients'::text AS label,
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0) + COALESCE(ap.encaisse, 0)), 0) FROM public.ar_invoices i
        LEFT JOIN LATERAL (SELECT SUM(x.amount) AS encaisse FROM public.payments x WHERE x.ar_invoice_id = i.id AND x.payment_date > _as_of) ap ON true, t
        WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated - c.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_credit_note_id = c.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ar_customer_refunds x WHERE x.credit_note_id = c.id AND x.refund_date > _as_of), 0)), 0) FROM public.ar_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of) AS subledger,
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS ledger,
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS pending,
      'Comptes du rôle « Compte clients » (défaut et jeux de comptes).'::text AS detail
    UNION ALL
    SELECT 'ADVANCES', 'Acomptes clients non imputés / comptes d''avances',
      (SELECT COALESCE(SUM(a.amount - a.amount_applied - a.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_advance_id = a.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ar_customer_refunds x WHERE x.advance_id = a.id AND x.refund_date > _as_of), 0)), 0) FROM public.ar_customer_advances a, t
        WHERE a.tenant_id = t.id AND a.received_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      'Solde créditeur des comptes du rôle « Avances clients ».'
    UNION ALL
    SELECT 'AP', 'Fournisseurs : factures approuvées non payées − avoirs non imputés / comptes fournisseurs',
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0) + COALESCE(ap.paye, 0)), 0) FROM public.ap_invoices i
        LEFT JOIN LATERAL (SELECT SUM(x.amount) AS paye FROM public.payments x WHERE x.ap_invoice_id = i.id AND x.payment_date > _as_of) ap ON true, t
        WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_ap_credit_note_id = c.id AND x.payment_date > _as_of), 0)), 0) FROM public.ap_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      'Solde créditeur des comptes du rôle « Compte fournisseurs ».'
    UNION ALL
    SELECT 'AP_ADVANCES', 'Avances fournisseurs non imputées / comptes d''avances versées',
      (SELECT COALESCE(SUM(a.amount - a.amount_applied
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_supplier_advance_id = a.id AND x.payment_date > _as_of), 0)), 0)
         FROM public.ap_supplier_advances a, t WHERE a.tenant_id = t.id AND a.paid_date <= _as_of),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('SUPPLIER_ADVANCE'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('SUPPLIER_ADVANCE'))),
      'Solde débiteur des comptes du rôle « Avances fournisseurs ».'
    UNION ALL
    SELECT 'TRE', 'Trésorerie : ' || b.name || ' / compte ' || g.code,
      bs.solde, COALESCE((SELECT gl.solde FROM gl WHERE gl.account_id = b.gl_account_id), 0),
      COALESCE((SELECT p.solde FROM pend p WHERE p.account_id = b.gl_account_id), 0),
      CASE WHEN COALESCE(b.opening_balance, 0) <> 0
           THEN format('Solde du compte de trésorerie (dont solde d''ouverture %s, à comptabiliser par écriture d''à-nouveau si ce n''est pas fait).', b.opening_balance)
           ELSE 'Solde du compte de trésorerie et de son compte du plan, à la même date.' END
      FROM public.bank_accounts b JOIN public.gl_accounts g ON g.id = b.gl_account_id
      CROSS JOIN LATERAL (SELECT public.treasury_balance_at(b.id, _as_of) AS solde) bs, t
     WHERE b.tenant_id = t.id AND (b.is_active OR bs.solde <> 0)
    UNION ALL
    SELECT 'STK', 'Stock : valeur (quantité × coût moyen) / comptes de stock et de stock en route',
      (SELECT COALESCE(SUM(COALESCE(it.quantity_on_hand, 0) * COALESCE(it.average_cost, 0)), 0) FROM public.items it, t
        WHERE it.tenant_id = t.id AND COALESCE(it.item_type, 'stock') = 'stock'),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))
          OR gl.account_id IN (SELECT public.posting_role_accounts('GOODS_IN_TRANSIT'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))
          OR p.account_id IN (SELECT public.posting_role_accounts('GOODS_IN_TRANSIT'))),
      CASE WHEN NOT perm.permanent
             THEN 'Inventaire intermittent : le compte de stock ne bouge qu''à l''inventaire, la comparaison n''a pas de sens.'
           WHEN _as_of < CURRENT_DATE
             THEN 'La valeur du stock n''est connue qu''au jour : comparez le stock au grand livre à la date du jour (comme SAP MB5L, Sage 300 I/C).'
           ELSE 'Valeur des articles stockés au jour ; grand livre : rôles « Stock » et « Stock en route ».' END
      FROM (SELECT COALESCE((SELECT st.auto_je_on_movement FROM public.inventory_settings st, t WHERE st.tenant_id = t.id), true) AS permanent) perm
  )
  SELECT r.area, r.label, round(r.subledger, 2), round(r.ledger, 2), round(r.subledger - r.ledger, 2),
         CASE WHEN r.area = 'STK' AND (_as_of < CURRENT_DATE OR NOT COALESCE((SELECT st.auto_je_on_movement FROM public.inventory_settings st, t
                     WHERE st.tenant_id = t.id), true)) THEN 'info'
              WHEN abs(round(r.subledger - r.ledger, 2)) <= s.subledger_tolerance THEN 'pass'
              WHEN r.pending <> 0 AND abs(round(r.subledger - r.ledger - r.pending, 2)) <= s.subledger_tolerance THEN 'pending'
              ELSE 'warning' END,
         r.detail || CASE WHEN r.pending <> 0 THEN format(' Dont %s en attente de transfert au grand livre.', round(r.pending, 2)) ELSE '' END
    FROM r, s, t
   WHERE NOT (('RECON_' || r.area) = ANY (s.disabled_checks))
$function$;
