-- V452 : grand livre et ventes (audit 58).
--
-- VT-1 (constat 6) : un retour client enregistré avant la facturation est déduit de la facture (V50, V126) ; après
--   l'émission, « Émettre l'avoir » créditait pourtant ces quantités une seconde fois. Le retour porte désormais
--   « déduit de la facture » et son avoir est refusé.
-- VT-2 (constat 7) : le mouvement de retour n'avait pas de dépôt : le stock global remontait, pas celui du dépôt
--   d'origine. Il reprend le dépôt et l'emplacement de la sortie.
-- VT-3 (constat 8) : une livraison entièrement retournée se facturait encore (brouillon vide).
-- VT-4 (constats 3 et 4) : état « livré non facturé » à une date, et ligne Ventes dans la concordance des livres,
--   que le cockpit de clôture (V364) lit. Niveau réglable par société : information, écart ou désactivé.
-- VT-5 (D1) : la facture d'une livraison dont la période Clients est close prend le premier jour ouvert, à la préparation
--   comme à l'émission d'un brouillon plus ancien.
-- VT-6 (D2) : la validation d'une livraison accepte sa date (par défaut aujourd'hui, jamais dans le futur).

-- ─── 1. Retours clients ───
ALTER TABLE public.customer_returns ADD COLUMN deducted_from_invoice boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.customer_returns.deducted_from_invoice IS
  'Vrai quand la facture de la livraison a été préparée après ce retour : ses quantités en sont déjà déduites.';

UPDATE public.customer_returns r SET deducted_from_invoice = true
 WHERE r.credit_note_id IS NULL
   AND EXISTS (SELECT 1 FROM public.delivery_notes d JOIN public.ar_invoices i ON i.id = d.ar_invoice_id
                WHERE d.id = r.dn_id AND i.created_at >= r.created_at);

CREATE OR REPLACE FUNCTION qerp_module_internal.create_customer_return(_dn_id uuid, _reason text, _return_date date, _lines jsonb, _with_credit_note boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _dn public.delivery_notes%ROWTYPE;
  _inv public.ar_invoices%ROWTYPE;
  _id uuid := gen_random_uuid();
  _date date := COALESCE(_return_date, CURRENT_DATE);
  _number text;
  _line jsonb;
  _dl public.dn_lines%ROWTYPE;
  _qty numeric;
  _cost numeric;
  _credit jsonb := '[]'::jsonb;
  _il uuid;
  _cn uuid;
  _wh uuid;
  _bin uuid;
BEGIN
  IF NOT public.has_sales_perm(auth.uid(), 'deliver') THEN
    RAISE EXCEPTION 'Droit insuffisant : enregistrer un retour client' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(btrim(_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Motif du retour obligatoire' USING ERRCODE = 'QG013';
  END IF;
  SELECT * INTO _dn FROM public.delivery_notes WHERE id = _dn_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Livraison introuvable dans la société active' USING ERRCODE = 'QG013'; END IF;
  IF _dn.status <> 'completed' THEN RAISE EXCEPTION 'Seule une livraison validée fait l''objet d''un retour' USING ERRCODE = 'QG013'; END IF;
  IF _date < _dn.delivery_date THEN
    RAISE EXCEPTION 'Le retour ne peut pas précéder la livraison (%)', _dn.delivery_date USING ERRCODE = 'QG013';
  END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'Choisir au moins une ligne retournée' USING ERRCODE = 'QG013';
  END IF;
  IF _dn.ar_invoice_id IS NOT NULL THEN
    SELECT * INTO _inv FROM public.ar_invoices WHERE id = _dn.ar_invoice_id;
    IF _inv.status = 'draft' THEN
      RAISE EXCEPTION 'La facture % de cette livraison est encore en brouillon : supprimez-la, enregistrez le retour, puis refacturez la livraison', _inv.invoice_number
        USING ERRCODE = 'QG013';
    END IF;
  END IF;

  INSERT INTO public.ar_numbering_series (tenant_id, doc_type, prefix, format, next_number, reset_frequency)
  SELECT _tenant, 'customer_return', 'RET-', 'RET-YYYY-####', 1, 'yearly'
   WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series WHERE tenant_id = _tenant AND doc_type = 'customer_return');
  _number := public.next_document_number(_tenant, 'customer_return', _date);

  INSERT INTO public.customer_returns (id, tenant_id, return_number, dn_id, customer_id, return_date, reason, created_by)
  VALUES (_id, _tenant, _number, _dn.id, _dn.customer_id, _date, btrim(_reason), auth.uid());

  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) WITH ORDINALITY AS t(value, k) ORDER BY k LOOP
    SELECT * INTO _dl FROM public.dn_lines WHERE id = NULLIF(_line->>'dn_line_id', '')::uuid AND dn_id = _dn.id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'La ligne ne fait pas partie de cette livraison' USING ERRCODE = 'QG013'; END IF;
    _qty := NULLIF(_line->>'quantity', '')::numeric;
    IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'La quantité retournée doit être positive (%)', _dl.description USING ERRCODE = 'QG013'; END IF;
    IF _dl.quantity_returned + _qty > _dl.quantity THEN
      RAISE EXCEPTION 'Quantité supérieure au livré non encore retourné pour « % » (reste %)', _dl.description,
        _dl.quantity - _dl.quantity_returned USING ERRCODE = 'QG013';
    END IF;
    _cost := 0;
    IF _dl.item_id IS NOT NULL THEN
      -- Coût de la sortie d'origine (V42 : coût moyen au jour de la livraison).
      SELECT COALESCE(MAX(unit_cost), 0) INTO _cost FROM public.stock_movements
       WHERE reference_type = 'delivery_note' AND reference_id = _dn.id AND item_id = _dl.item_id;
      -- V452 : le stock revient dans le dépôt (et l'emplacement) de la sortie d'origine.
      _wh := NULL; _bin := NULL;
      SELECT m.warehouse_id, m.bin_id INTO _wh, _bin FROM public.stock_movements m
       WHERE m.reference_type = 'delivery_note' AND m.reference_id = _dn.id AND m.item_id = _dl.item_id
       ORDER BY (m.bin_id IS NOT DISTINCT FROM _dl.bin_id) DESC, m.created_at LIMIT 1;
      INSERT INTO public.stock_movements (tenant_id, item_id, movement_type, quantity, unit_cost, movement_date,
                                          reference_type, reference_id, created_by, warehouse_id, bin_id)
      VALUES (_tenant, _dl.item_id, 'customer_return', _qty, _cost, _date, 'customer_return', _id, auth.uid(), _wh, _bin);
    END IF;
    INSERT INTO public.customer_return_lines (tenant_id, return_id, dn_line_id, item_id, description, quantity, unit_price, unit_cost)
    VALUES (_tenant, _id, _dl.id, _dl.item_id, COALESCE(_dl.description, 'Article'), _qty, _dl.unit_price, _cost);
    UPDATE public.dn_lines SET quantity_returned = quantity_returned + _qty WHERE id = _dl.id;

    IF _dn.ar_invoice_id IS NOT NULL THEN
      SELECT id INTO _il FROM public.ar_invoice_lines WHERE invoice_id = _dn.ar_invoice_id AND dn_line_id = _dl.id;
      IF _il IS NOT NULL THEN
        _credit := _credit || jsonb_build_array(jsonb_build_object('invoice_line_id', _il, 'quantity', _qty));
      END IF;
    END IF;
  END LOOP;

  -- Avoir lié, si la livraison est facturée et que l'utilisateur le demande (droit ar.credit_note).
  IF _with_credit_note AND _dn.ar_invoice_id IS NOT NULL AND jsonb_array_length(_credit) > 0 THEN
    _cn := public.create_ar_credit_note(_dn.ar_invoice_id, 'Retour ' || _number || ' — ' || btrim(_reason), _date, _credit);
    UPDATE public.customer_returns SET credit_note_id = _cn WHERE id = _id;
  END IF;
  PERFORM public.notify_sales(_tenant, 'info', 'Retour client enregistré', _number || ' sur ' || _dn.dn_number, _id::text);
  RETURN _id;
END; $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.credit_customer_return(_return_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.customer_returns%ROWTYPE;
  _inv uuid;
  _credit jsonb;
  _cn uuid;
BEGIN
  SELECT * INTO _r FROM public.customer_returns WHERE id = _return_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Retour introuvable dans la société active' USING ERRCODE = 'QG013'; END IF;
  IF _r.credit_note_id IS NOT NULL THEN RAISE EXCEPTION 'Ce retour a déjà son avoir' USING ERRCODE = 'QG013'; END IF;
  IF _r.deducted_from_invoice THEN
    RAISE EXCEPTION 'La facture de cette livraison exclut déjà les quantités de ce retour : aucun avoir à émettre' USING ERRCODE = 'QG013';
  END IF;
  SELECT ar_invoice_id INTO _inv FROM public.delivery_notes WHERE id = _r.dn_id;
  IF _inv IS NULL OR (SELECT status FROM public.ar_invoices WHERE id = _inv) = 'draft' THEN
    RAISE EXCEPTION 'La livraison n''est pas encore facturée : la facture ne reprendra pas le retourné' USING ERRCODE = 'QG013';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('invoice_line_id', il.id, 'quantity', rl.quantity))
    INTO _credit
    FROM public.customer_return_lines rl JOIN public.ar_invoice_lines il ON il.invoice_id = _inv AND il.dn_line_id = rl.dn_line_id
   WHERE rl.return_id = _r.id;
  IF _credit IS NULL THEN RAISE EXCEPTION 'Aucune ligne de facture ne correspond aux lignes retournées' USING ERRCODE = 'QG013'; END IF;
  _cn := public.create_ar_credit_note(_inv, 'Retour ' || _r.return_number || ' — ' || _r.reason, GREATEST(_r.return_date, CURRENT_DATE), _credit);
  UPDATE public.customer_returns SET credit_note_id = _cn WHERE id = _r.id;
  RETURN _cn;
END; $function$;

-- ─── 2. Facturation d'une livraison ───
-- Premier jour ouvert aux Clients à partir d'une date : la date elle-même, sinon le premier jour du premier mois
-- ouvert qui suit, au plus tard aujourd'hui (l'émission reste alors soumise au contrôle de période, V33).
CREATE FUNCTION public.ar_first_open_date(_tenant uuid, _date date)
 RETURNS date
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $$
DECLARE
  _d date := _date;
BEGIN
  LOOP
    BEGIN
      PERFORM public.assert_fiscal_period_open(_tenant, _d, 'AR');
      RETURN _d;
    EXCEPTION WHEN SQLSTATE 'QG003' THEN
      _d := (date_trunc('month', _d) + interval '1 month')::date;
      IF _d >= CURRENT_DATE THEN RETURN CURRENT_DATE; END IF;
    END;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.ar_first_open_date(uuid, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION qerp_module_internal.invoice_from_delivery(_dn_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _dn public.delivery_notes%ROWTYPE;
  _inv_id uuid;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF NOT public.has_sales_perm(auth.uid(), 'invoice') THEN
    RAISE EXCEPTION 'Droit insuffisant : facturer les livraisons' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _dn FROM public.delivery_notes WHERE id = _dn_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Livraison introuvable dans la société active'; END IF;
  IF _dn.ar_invoice_id IS NOT NULL THEN RAISE EXCEPTION 'Cette livraison est déjà facturée'; END IF;
  IF _dn.status <> 'completed' THEN RAISE EXCEPTION 'La livraison doit être validée avant facturation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dn_lines WHERE dn_id = _dn_id AND quantity - quantity_returned > 0) THEN
    RAISE EXCEPTION 'Rien à facturer : la livraison est vide ou entièrement retournée' USING ERRCODE = 'QG013';
  END IF;
  _inv_id := public.draft_invoice_from_delivery(_dn, auth.uid());
  UPDATE public.delivery_notes SET ar_invoice_id = _inv_id WHERE id = _dn_id;
  PERFORM public.notify_sales(_tenant, 'info', 'Facture à émettre',
    'Brouillon préparé depuis ' || _dn.dn_number || ' : choisir les codes TVA puis émettre', _inv_id::text);
  RETURN _inv_id;
END $function$;

CREATE OR REPLACE FUNCTION public.auto_invoice_on_delivery()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _auto boolean;
  _inv_id uuid;
BEGIN
  IF NEW.status <> 'completed' THEN RETURN NEW; END IF;
  IF (TG_OP = 'UPDATE' AND OLD.status = 'completed') THEN RETURN NEW; END IF;
  IF NEW.ar_invoice_id IS NOT NULL THEN RETURN NEW; END IF;
  SELECT auto_invoice_on_delivery INTO _auto FROM public.sales_settings WHERE tenant_id = NEW.tenant_id;
  IF NOT COALESCE(_auto, false) THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dn_lines WHERE dn_id = NEW.id AND quantity - quantity_returned > 0) THEN RETURN NEW; END IF;
  _inv_id := public.draft_invoice_from_delivery(NEW, NEW.created_by);
  NEW.ar_invoice_id := _inv_id;
  PERFORM public.notify_sales(NEW.tenant_id, 'info', 'Facture à émettre',
    'Brouillon préparé depuis ' || NEW.dn_number || ' : choisir les codes TVA puis émettre', _inv_id::text);
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.draft_invoice_from_delivery(_dn delivery_notes, _created_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _id uuid := gen_random_uuid();
  _date date := COALESCE(_dn.delivery_date, CURRENT_DATE);
  _terms integer;
BEGIN
  -- V452 (D1) : la facture garde la date de la livraison tant que la période Clients est ouverte ; sinon elle
  -- prend le premier jour ouvert, et la livraison reste dans l'état « livré non facturé » de la période close.
  _date := public.ar_first_open_date(_dn.tenant_id, _date);
  SELECT payment_terms INTO _terms FROM public.customers WHERE id = _dn.customer_id AND tenant_id = _dn.tenant_id;
  INSERT INTO public.ar_invoices (id, tenant_id, invoice_number, customer_id, invoice_date, due_date,
                                  subtotal, tax_amount, amount_paid, status, so_id, dn_id, created_by, currency)
  VALUES (_id, _dn.tenant_id, 'BROUILLON-' || upper(substr(_id::text, 1, 8)), _dn.customer_id, _date,
          _date + COALESCE(_terms, 30), 0, 0, 0, 'draft', _dn.so_id, _dn.id, _created_by,
          (SELECT so.currency FROM public.sales_orders so WHERE so.id = _dn.so_id));
  INSERT INTO public.ar_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price,
                                       discount_pct, tax_code_id, dn_line_id)
  SELECT _dn.tenant_id, _id, row_number() OVER (ORDER BY l.created_at, l.id),
         COALESCE(NULLIF(btrim(l.description), ''), 'Article livré'), l.quantity - l.quantity_returned, COALESCE(sol.fx_unit_price, l.unit_price),
         l.discount_pct, CASE WHEN tc.is_active THEN l.tax_code_id END, l.id
    FROM public.dn_lines l LEFT JOIN public.tax_codes tc ON tc.id = l.tax_code_id
    LEFT JOIN public.so_lines sol ON sol.id = l.so_line_id
     AND (SELECT so.currency FROM public.sales_orders so WHERE so.id = _dn.so_id) IS NOT NULL
   WHERE l.dn_id = _dn.id AND l.quantity - l.quantity_returned > 0;
  -- V452 : les retours déjà enregistrés sont déduits de cette facture ; ils ne donnent plus lieu à un avoir.
  UPDATE public.customer_returns SET deducted_from_invoice = true
   WHERE dn_id = _dn.id AND credit_note_id IS NULL AND NOT deducted_from_invoice;
  RETURN _id;
END; $function$;

-- Brouillon préparé avant la clôture de la période Clients de la livraison : à l'émission, il prend le premier
-- jour ouvert et son échéance garde le même délai (D1). Premier déclencheur de la table, avant le contrôle de période (V33).
CREATE FUNCTION public.redate_delivery_invoice_at_emission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  _open date;
BEGIN
  IF NEW.dn_id IS NOT NULL AND OLD.status = 'draft' AND NEW.status <> 'draft' AND NEW.invoice_date < CURRENT_DATE THEN
    _open := public.ar_first_open_date(NEW.tenant_id, NEW.invoice_date);
    IF _open <> NEW.invoice_date THEN
      NEW.due_date := _open + (NEW.due_date - NEW.invoice_date);
      NEW.invoice_date := _open;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.redate_delivery_invoice_at_emission() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_aa_delivery_invoice_date BEFORE UPDATE ON public.ar_invoices
  FOR EACH ROW EXECUTE FUNCTION public.redate_delivery_invoice_at_emission();

-- ─── 3. Date de la livraison ───
DROP FUNCTION public.post_delivery(uuid, jsonb);
DROP FUNCTION qerp_module_internal.post_delivery(uuid, jsonb);

CREATE FUNCTION qerp_module_internal.post_delivery(_so_id uuid, _lines jsonb, _delivery_date date DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _bin uuid;
  _bin_wh uuid;
  _s public.sales_orders%ROWTYPE;
  _dn_id uuid;
  _dn_number text;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _line jsonb;
  _so_line public.so_lines%ROWTYPE;
  _quantity numeric;
  _cost numeric;
  _warehouse uuid;
  _date date := COALESCE(_delivery_date, CURRENT_DATE);
BEGIN
  IF NOT public.has_sales_perm(auth.uid(), 'deliver') THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _s FROM public.sales_orders
   WHERE id = _so_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Commande introuvable dans la société active'; END IF;
  IF _s.status NOT IN ('confirmed', 'partially_delivered') THEN
    RAISE EXCEPTION 'La commande doit être confirmée avant livraison';
  END IF;
  IF _date > CURRENT_DATE THEN
    RAISE EXCEPTION 'La date de livraison ne peut pas être dans le futur' USING ERRCODE = 'QG013';
  END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Les lignes de livraison doivent être un tableau JSON';
  END IF;
  IF jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'Au moins une ligne de livraison est requise';
  END IF;

  PERFORM public.lock_inventory_scope(_tenant,
    ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id=_tenant),
    ARRAY(SELECT l.item_id FROM public.so_lines l WHERE l.so_id=_so_id AND l.item_id IS NOT NULL
      AND l.id IN (SELECT (v->>'so_line_id')::uuid FROM jsonb_array_elements(_lines) v)));

  INSERT INTO public.delivery_notes
    (tenant_id, dn_number, so_id, customer_id, delivery_date, status, created_by, delivered_by)
  VALUES (_tenant, '', _so_id, _s.customer_id, _date, 'draft', auth.uid(), auth.uid())
  RETURNING id INTO _dn_id;
  SELECT dn_number INTO _dn_number FROM public.delivery_notes WHERE id = _dn_id;

  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) AS lines(value) LOOP
    IF NULLIF(_line->>'so_line_id', '') IS NULL THEN
      RAISE EXCEPTION 'Identifiant de ligne de commande manquant';
    END IF;
    _quantity := NULLIF(_line->>'quantity', '')::numeric;
    IF _quantity IS NULL OR _quantity <= 0 THEN
      RAISE EXCEPTION 'La quantité livrée doit être positive';
    END IF;
    SELECT * INTO _so_line FROM public.so_lines
     WHERE id = (_line->>'so_line_id')::uuid AND so_id = _so_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'La ligne ne fait pas partie de cette commande'; END IF;
    IF _so_line.quantity_delivered + _quantity > _so_line.quantity THEN
      RAISE EXCEPTION 'La quantité livrée dépasse le reliquat de la ligne';
    END IF;
    IF _so_line.item_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.items WHERE id = _so_line.item_id AND tenant_id = _tenant
    ) THEN
      RAISE EXCEPTION 'Article de la ligne hors de la société active';
    END IF;

        _bin := nullif(_line->>'bin_id', '')::uuid; _bin_wh := NULL;
    IF _bin IS NOT NULL THEN
      SELECT b.warehouse_id INTO _bin_wh FROM public.warehouse_bins b WHERE b.tenant_id = _tenant AND b.id = _bin AND b.active;
      IF _bin_wh IS NULL OR (nullif(_line->>'warehouse_id', '') IS NOT NULL AND _bin_wh <> (_line->>'warehouse_id')::uuid) THEN
        RAISE EXCEPTION 'Emplacement inconnu, inactif ou d''un autre dépôt' USING ERRCODE = 'QG052';
      END IF;
    END IF;
    INSERT INTO public.dn_lines(dn_id, so_line_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id, bin_id)
    VALUES (_dn_id, _so_line.id, _so_line.item_id, _so_line.description, _quantity, _so_line.unit_price,
            _so_line.discount_pct,
            (SELECT id FROM public.tax_codes WHERE id = _so_line.tax_code_id AND is_active), _bin);
    UPDATE public.so_lines SET quantity_delivered = quantity_delivered + _quantity WHERE id = _so_line.id;

    IF _so_line.item_id IS NOT NULL THEN
      _warehouse:=public.resolve_inventory_outbound_warehouse(_tenant,_so_line.item_id,_quantity,coalesce(_bin_wh,nullif(_line->>'warehouse_id','')::uuid));
      SELECT COALESCE(average_cost, 0) INTO _cost FROM public.items WHERE id = _so_line.item_id;
      INSERT INTO public.stock_movements
        (tenant_id, item_id, movement_type, quantity, unit_cost, movement_date, reference_type, reference_id, created_by, warehouse_id, bin_id)
      VALUES (_tenant, _so_line.item_id, 'delivery', -_quantity, _cost, _date, 'delivery_note', _dn_id, auth.uid(), _warehouse, _bin);
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM public.so_lines WHERE so_id = _so_id AND quantity_delivered < quantity
  ) THEN
    UPDATE public.sales_orders SET status = 'delivered' WHERE id = _so_id;
  ELSE
    UPDATE public.sales_orders SET status = 'partially_delivered' WHERE id = _so_id;
  END IF;

  UPDATE public.delivery_notes SET status = 'completed' WHERE id = _dn_id;
  PERFORM public.notify_sales(_tenant, 'info', 'Livraison enregistrée', _dn_number || ' pour ' || _s.so_number, _dn_id::text);
  RETURN _dn_id;
END;
$function$;

CREATE FUNCTION public.post_delivery(_so_id uuid, _lines jsonb, _delivery_date date DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Sales'); RETURN qerp_module_internal.post_delivery($1,$2,$3); END;$function$;

REVOKE ALL ON FUNCTION qerp_module_internal.post_delivery(uuid, jsonb, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.post_delivery(uuid, jsonb, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_delivery(uuid, jsonb, date) TO authenticated;

-- ─── 4. Livré non facturé ───
ALTER TABLE public.sales_settings ADD COLUMN uninvoiced_delivery_control text NOT NULL DEFAULT 'info'
  CONSTRAINT sales_settings_uninvoiced_delivery_control_check CHECK (uninvoiced_delivery_control IN ('off', 'info', 'warning'));
COMMENT ON COLUMN public.sales_settings.uninvoiced_delivery_control IS
  'Livraisons non facturées dans la concordance des livres : off = non contrôlé, info = signalé, warning = écart à justifier.';

CREATE OR REPLACE FUNCTION public.sales_setting(_tenant uuid)
 RETURNS sales_settings
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _s public.sales_settings%ROWTYPE;
BEGIN
  SELECT * INTO _s FROM public.sales_settings WHERE tenant_id = _tenant;
  IF NOT FOUND THEN
    _s.tenant_id := _tenant; _s.credit_control_mode := 'block'; _s.block_expired_quotations := true;
    _s.uninvoiced_delivery_control := 'info';
  END IF;
  RETURN _s;
END $function$;

-- Livraisons validées à la date, sans facture émise datée au plus de cette date. Valeur HT nette des retours.
CREATE FUNCTION public.sales_delivered_not_invoiced(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(dn_id uuid, dn_number text, delivery_date date, customer_id uuid, customer_name text, so_number text,
               quantity numeric, amount numeric, invoice_id uuid, invoice_number text, invoice_status text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
  SELECT d.id, d.dn_number, d.delivery_date, d.customer_id, c.name, so.so_number,
         l.quantity, l.amount, i.id, i.invoice_number, i.status
    FROM public.delivery_notes d
    JOIN public.customers c ON c.id = d.customer_id
    LEFT JOIN public.sales_orders so ON so.id = d.so_id
    LEFT JOIN public.ar_invoices i ON i.id = d.ar_invoice_id
    CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(x.quantity - x.quantity_returned), 0) AS quantity,
             COALESCE(SUM(round((x.quantity - x.quantity_returned) * x.unit_price * (1 - COALESCE(x.discount_pct, 0) / 100), 2)), 0) AS amount
        FROM public.dn_lines x WHERE x.dn_id = d.id) l
   WHERE d.tenant_id = public.get_user_tenant_id(auth.uid())
     AND d.status = 'completed' AND d.delivery_date <= _as_of
     AND l.quantity > 0
     AND (i.id IS NULL OR i.status IN ('draft', 'cancelled') OR i.invoice_date > _as_of)
   ORDER BY d.delivery_date, d.dn_number
$$;

REVOKE ALL ON FUNCTION public.sales_delivered_not_invoiced(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_delivered_not_invoiced(date) TO authenticated;

-- ─── 5. Concordance des livres : ligne Ventes ───
-- La fonction des livres auxiliaires (V451) est gardée telle quelle sous un nouveau nom ; la concordance lui ajoute
-- la ligne Ventes. Le cockpit de clôture (V364) appelle la concordance et ne compte que « warning ».
ALTER FUNCTION public.gl_subledger_reconciliation(date) RENAME TO gl_subledger_reconciliation_ledgers;

CREATE FUNCTION public.gl_subledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
  SELECT * FROM public.gl_subledger_reconciliation_ledgers(_as_of)
  UNION ALL
  SELECT 'SALES', 'Ventes : livraisons non facturées (produits à rattacher à la période)',
         v.amount, 0::numeric, v.amount,
         CASE WHEN v.amount = 0 THEN 'pass' ELSE m.mode END,
         CASE WHEN v.amount = 0 THEN 'Toutes les livraisons validées à cette date sont facturées.'
              ELSE format('%s livraison(s) validée(s) sans facture émise à cette date : le coût est sorti du stock, le produit n''est pas au grand livre. Détail dans Ventes → Contrôle.', v.n) END
    FROM (SELECT COALESCE(SUM(x.amount), 0) AS amount, count(*) AS n FROM public.sales_delivered_not_invoiced(_as_of) x) v,
         (SELECT COALESCE((SELECT st.uninvoiced_delivery_control FROM public.sales_settings st
                            WHERE st.tenant_id = public.get_user_tenant_id(auth.uid())), 'info') AS mode) m,
         public.gl_control_setting() s
   WHERE m.mode <> 'off' AND NOT ('RECON_SALES' = ANY (s.disabled_checks))
$$;

REVOKE ALL ON FUNCTION public.gl_subledger_reconciliation(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_subledger_reconciliation(date) TO authenticated;
