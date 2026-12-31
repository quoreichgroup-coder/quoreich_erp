-- V691 — audit 85, lot B : les frais d'un dossier d'import suivent les factures et les avoirs du transitaire.
--   R4 : un frais saisi à la main et la facture du même type ne comptent pas deux fois : l'utilisateur choisit avant la répartition.
--   R5 : un avoir réduit le frais tant que le dossier n'est pas réparti.
--   R6 : après la répartition, factures et avoirs forment un complément. La part encore en stock va au coût, le reste en charge.

ALTER TABLE public.import_file_costs
  ADD COLUMN credited_amount numeric(18,2) NOT NULL DEFAULT 0 CONSTRAINT import_file_costs_credited_check CHECK (credited_amount >= 0),
  ADD COLUMN duplicate_kept boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.import_file_costs.credited_amount IS 'Part déjà retirée du montant par les avoirs du transitaire.';
COMMENT ON COLUMN public.import_file_costs.duplicate_kept IS 'Frais saisi à la main conservé en plus de la facture du même type, sur choix de l''utilisateur.';

-- ─── Compléments d'un dossier déjà réparti ───
CREATE TABLE public.import_file_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  import_file_id uuid NOT NULL REFERENCES public.import_files(id) ON DELETE CASCADE,
  cost_type_id uuid NOT NULL REFERENCES public.landed_cost_types(id),
  ap_invoice_id uuid NOT NULL REFERENCES public.ap_invoices(id),
  ap_invoice_line_id uuid REFERENCES public.ap_invoice_lines(id) ON DELETE SET NULL,
  ap_credit_note_id uuid REFERENCES public.ap_credit_notes(id),
  -- Frais ou complément d'origine que l'avoir réduit.
  source_id uuid,
  description text NOT NULL,
  amount numeric(18,2) NOT NULL,
  replaced_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (replaced_amount >= 0),
  duplicate_checked boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'allocated')),
  allocation_date date,
  journal_entry_id uuid REFERENCES public.journal_entries(id),
  allocated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT import_file_adjustments_date CHECK ((status = 'allocated') = (allocation_date IS NOT NULL))
);
COMMENT ON TABLE public.import_file_adjustments IS
  'Facture ou avoir de frais arrivé après la répartition d''un dossier d''import : montant signé, à répartir par complément.';
CREATE UNIQUE INDEX import_file_adjustments_line ON public.import_file_adjustments (ap_invoice_line_id) WHERE ap_credit_note_id IS NULL;
CREATE UNIQUE INDEX import_file_adjustments_credit ON public.import_file_adjustments (ap_credit_note_id, source_id) WHERE ap_credit_note_id IS NOT NULL;
CREATE INDEX import_file_adjustments_file ON public.import_file_adjustments (import_file_id);
CREATE INDEX import_file_adjustments_tenant ON public.import_file_adjustments (tenant_id, status);
CREATE INDEX import_file_adjustments_type ON public.import_file_adjustments (cost_type_id);
CREATE INDEX import_file_adjustments_invoice ON public.import_file_adjustments (ap_invoice_id);
CREATE INDEX import_file_adjustments_entry ON public.import_file_adjustments (journal_entry_id);

CREATE TABLE public.import_file_adjustment_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  adjustment_id uuid NOT NULL REFERENCES public.import_file_adjustments(id) ON DELETE CASCADE,
  gr_line_id uuid NOT NULL REFERENCES public.gr_lines(id),
  item_id uuid REFERENCES public.items(id),
  allocated numeric(18,2) NOT NULL,
  to_stock numeric(18,2) NOT NULL DEFAULT 0
);
CREATE INDEX import_file_adjustment_lines_adjustment ON public.import_file_adjustment_lines (adjustment_id);
CREATE INDEX import_file_adjustment_lines_gr ON public.import_file_adjustment_lines (gr_line_id);
CREATE INDEX import_file_adjustment_lines_item ON public.import_file_adjustment_lines (tenant_id, item_id);

DO $do$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['import_file_adjustments', 'import_file_adjustment_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', _t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', _t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', _t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())))', _t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Procurement''))) WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
  END LOOP;
END $do$;

-- La contre-passation d'un complément depuis le grand livre laisserait le coût moyen modifié.
SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)',
$o$      ('import_files', 'allocation_entry_id', $o$,
$n$      ('import_file_adjustments', 'journal_entry_id', 'un complément de frais d''approche (Approvisionnement : dossier d''import)'),
      ('import_files', 'allocation_entry_id', $n$);

-- ─── R4 et R6 : facture approuvée ───
SELECT qerp_module_internal.patch_function('public.import_costs_from_ap_invoice()',
$o$  ON CONFLICT (ap_invoice_line_id) DO NOTHING;
  RETURN NULL;$o$,
$n$  ON CONFLICT (ap_invoice_line_id) DO NOTHING;
  -- Dossier déjà réparti : complément à répartir (V691).
  INSERT INTO public.import_file_adjustments (tenant_id, import_file_id, cost_type_id, ap_invoice_id, ap_invoice_line_id, description, amount)
  SELECT NEW.tenant_id, o.import_file_id, pl.landed_cost_type_id, NEW.id, l.id, 'Facture ' || NEW.invoice_number || ' — ' || l.description, l.net_amount
    FROM public.ap_invoice_lines l
    JOIN public.po_lines pl ON pl.id = l.po_line_id AND pl.landed_cost_type_id IS NOT NULL
    JOIN public.landed_cost_types t ON t.id = pl.landed_cost_type_id AND t.capitalize
    JOIN public.import_file_orders o ON o.po_id = pl.po_id AND o.role = 'transport'
    JOIN public.import_files f ON f.id = o.import_file_id AND f.allocation_date IS NOT NULL
   WHERE l.invoice_id = NEW.id AND l.net_amount > 0
  ON CONFLICT DO NOTHING;
  RETURN NULL;$n$);

-- ─── R5 et R6 : avoir du transitaire, au prorata du HT de la facture ───
CREATE FUNCTION public.import_costs_from_ap_credit_note() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _base numeric; _total numeric;
BEGIN
  SELECT i.subtotal INTO _base FROM public.ap_invoices i WHERE i.id = NEW.invoice_id;
  IF COALESCE(_base, 0) <= 0 OR NEW.subtotal <= 0 THEN RETURN NULL; END IF;
  SELECT sum(c.subtotal) INTO _total FROM public.ap_credit_notes c WHERE c.invoice_id = NEW.invoice_id;
  -- Dossier ouvert : le frais devient le net des avoirs ; entièrement crédité, il disparaît.
  DELETE FROM public.import_file_costs c USING public.import_files f
   WHERE f.id = c.import_file_id AND f.status NOT IN ('allocated', 'closed') AND c.ap_invoice_id = NEW.invoice_id AND NOT c.is_estimate AND _total >= _base;
  UPDATE public.import_file_costs c
     SET credited_amount = round((c.amount + c.credited_amount) * _total / _base, 2),
         amount = (c.amount + c.credited_amount) - round((c.amount + c.credited_amount) * _total / _base, 2)
    FROM public.import_files f
   WHERE f.id = c.import_file_id AND f.status NOT IN ('allocated', 'closed') AND c.ap_invoice_id = NEW.invoice_id AND NOT c.is_estimate
     AND (c.amount + c.credited_amount) - round((c.amount + c.credited_amount) * _total / _base, 2) > 0;
  -- Dossier réparti : complément négatif sur chaque frais et chaque complément venus de cette facture.
  INSERT INTO public.import_file_adjustments (tenant_id, import_file_id, cost_type_id, ap_invoice_id, ap_invoice_line_id, ap_credit_note_id, source_id, description, amount, duplicate_checked)
  SELECT NEW.tenant_id, x.import_file_id, x.cost_type_id, NEW.invoice_id, x.line_id, NEW.id, x.id, 'Avoir ' || NEW.credit_note_number || ' — ' || COALESCE(x.description, ''),
         -round(x.amount * NEW.subtotal / _base, 2), true
    FROM (SELECT c.id, c.import_file_id, c.cost_type_id, c.ap_invoice_line_id AS line_id, c.description, c.amount + c.credited_amount AS amount
            FROM public.import_file_costs c JOIN public.landed_cost_types t ON t.id = c.cost_type_id AND t.capitalize
            JOIN public.import_files f ON f.id = c.import_file_id AND f.allocation_date IS NOT NULL
           WHERE c.ap_invoice_id = NEW.invoice_id AND NOT c.is_estimate
          UNION ALL
          SELECT a.id, a.import_file_id, a.cost_type_id, a.ap_invoice_line_id, a.description, a.amount + a.replaced_amount
            FROM public.import_file_adjustments a WHERE a.ap_invoice_id = NEW.invoice_id AND a.ap_credit_note_id IS NULL) x
   WHERE round(x.amount * NEW.subtotal / _base, 2) <> 0
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.import_costs_from_ap_credit_note() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_import_costs_from_ap_credit_note AFTER INSERT ON public.ap_credit_notes
  FOR EACH ROW WHEN (NEW.invoice_id IS NOT NULL) EXECUTE FUNCTION public.import_costs_from_ap_credit_note();

-- ─── R4 : doubles possibles ───
CREATE FUNCTION public.import_cost_duplicates(_file uuid)
RETURNS TABLE(kind text, id uuid, cost_type_id uuid, type_label text, manual_amount numeric, invoiced_amount numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  -- Dossier ouvert : frais réel sans facture, alors qu'une facture du même type est arrivée.
  SELECT 'cost', c.id, c.cost_type_id, t.label, c.amount,
         (SELECT sum(i.amount) FROM public.import_file_costs i WHERE i.import_file_id = _file AND i.cost_type_id = c.cost_type_id AND i.ap_invoice_line_id IS NOT NULL)
    FROM public.import_file_costs c JOIN public.landed_cost_types t ON t.id = c.cost_type_id
    JOIN public.import_files f ON f.id = c.import_file_id AND f.allocation_date IS NULL
   WHERE c.import_file_id = _file AND NOT c.is_estimate AND NOT c.duplicate_kept AND c.ap_invoice_id IS NULL
     AND EXISTS (SELECT 1 FROM public.import_file_costs i WHERE i.import_file_id = _file AND i.cost_type_id = c.cost_type_id AND i.ap_invoice_line_id IS NOT NULL)
  UNION ALL
  -- Dossier réparti : la facture tardive peut être celle du frais déjà réparti.
  SELECT 'adjustment', a.id, a.cost_type_id, t.label, m.amount, a.amount
    FROM public.import_file_adjustments a JOIN public.landed_cost_types t ON t.id = a.cost_type_id
    CROSS JOIN LATERAL (SELECT sum(c.amount) AS amount FROM public.import_file_costs c
                         WHERE c.import_file_id = _file AND c.cost_type_id = a.cost_type_id AND NOT c.is_estimate AND c.ap_invoice_id IS NULL AND NOT c.duplicate_kept) m
   WHERE a.import_file_id = _file AND a.status = 'pending' AND a.ap_credit_note_id IS NULL AND NOT a.duplicate_checked AND m.amount > 0
$function$;
REVOKE ALL ON FUNCTION public.import_cost_duplicates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_cost_duplicates(uuid) TO authenticated;

CREATE FUNCTION qerp_module_internal.resolve_import_cost_duplicate(_id uuid, _replace boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _file uuid; _a public.import_file_adjustments%ROWTYPE; _left numeric; _c record;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'procurement.import') THEN
    RAISE EXCEPTION 'Droit insuffisant : gérer les dossiers d''importation' USING ERRCODE = '42501';
  END IF;
  SELECT x.import_file_id INTO _file FROM (SELECT c.import_file_id FROM public.import_file_costs c WHERE c.id = _id AND c.tenant_id = _tenant
    UNION ALL SELECT a.import_file_id FROM public.import_file_adjustments a WHERE a.id = _id AND a.tenant_id = _tenant) x;
  PERFORM 1 FROM public.import_files f WHERE f.id = _file FOR UPDATE;
  IF _file IS NULL OR NOT EXISTS (SELECT 1 FROM public.import_cost_duplicates(_file) d WHERE d.id = _id) THEN
    RAISE EXCEPTION 'Ce frais n''attend plus de choix : relisez le dossier' USING ERRCODE = 'QG032';
  END IF;
  SELECT * INTO _a FROM public.import_file_adjustments a WHERE a.id = _id;
  IF NOT FOUND THEN
    IF _replace THEN DELETE FROM public.import_file_costs c WHERE c.id = _id;
    ELSE UPDATE public.import_file_costs c SET duplicate_kept = true WHERE c.id = _id; END IF;
    RETURN;
  END IF;
  IF NOT _replace THEN UPDATE public.import_file_adjustments a SET duplicate_checked = true WHERE a.id = _id; RETURN; END IF;
  -- Le frais déjà réparti est celui de la facture : seul l'écart reste à répartir.
  SELECT sum(c.amount) INTO _left FROM public.import_file_costs c
   WHERE c.import_file_id = _file AND c.cost_type_id = _a.cost_type_id AND NOT c.is_estimate AND c.ap_invoice_id IS NULL AND NOT c.duplicate_kept;
  PERFORM set_config('qerp.import_allocation', 'on', true);
  UPDATE public.import_file_costs c SET duplicate_kept = true
   WHERE c.import_file_id = _file AND c.cost_type_id = _a.cost_type_id AND NOT c.is_estimate AND c.ap_invoice_id IS NULL;
  PERFORM set_config('qerp.import_allocation', 'off', true);
  UPDATE public.import_file_adjustments a
     SET duplicate_checked = true, replaced_amount = _left, amount = a.amount - _left,
         status = CASE WHEN a.amount = _left THEN 'allocated' ELSE 'pending' END,
         allocation_date = CASE WHEN a.amount = _left THEN CURRENT_DATE END, allocated_by = CASE WHEN a.amount = _left THEN auth.uid() END
   WHERE a.id = _id;
END $function$;

SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)',
$o$  PERFORM set_config('qerp.import_allocation', 'on', true);
  FOR _c IN$o$,
$n$  IF EXISTS (SELECT 1 FROM public.import_cost_duplicates(_file)) THEN
    RAISE EXCEPTION 'Dossier % : frais saisi et facturé pour %', _f.file_number, (SELECT string_agg(DISTINCT d.type_label, ', ') FROM public.import_cost_duplicates(_file) d)
      USING ERRCODE = 'QG032', HINT = 'Onglet Frais : remplacez le frais saisi par la facture, ou gardez les deux.';
  END IF;

  PERFORM set_config('qerp.import_allocation', 'on', true);
  FOR _c IN$n$);

-- ─── Réévaluation de réceptions : couches, coût moyen, écriture 381 / 311 contre variation ───
-- _rows : [{gr_id, item_id, amount}], montants signés. Rend l'écriture, ou NULL en inventaire intermittent.
CREATE FUNCTION qerp_module_internal.revalue_receipts(_tenant uuid, _rows jsonb, _date date, _label text, _source text, _number text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
DECLARE _entry uuid; _g record; _t record; _share numeric; _parts jsonb := '[]'::jsonb;
BEGIN
  IF coalesce((SELECT s.auto_je_on_movement FROM public.inventory_settings s WHERE s.tenant_id = _tenant), true) THEN
    _entry := gen_random_uuid();
    INSERT INTO public.journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by)
    VALUES (_entry, _tenant, _number || '-' || to_char(_date, 'YYYYMMDD') || '-' || substr(_entry::text, 1, 8), _date, _label, _source, 'draft', auth.uid());
  END IF;
  FOR _g IN SELECT x.gr_id, x.item_id, sum(x.amount) AS amount FROM jsonb_to_recordset(_rows) x(gr_id uuid, item_id uuid, amount numeric)
             GROUP BY 1, 2 HAVING sum(x.amount) <> 0 ORDER BY 2, 1 LOOP
    SELECT z.qty, z.value INTO _t FROM qerp_module_internal.stock_transit(_tenant, _g.item_id) z;
    SELECT round(_g.amount * coalesce(sum(y.qty_remaining) FILTER (WHERE w.kind IN ('consolidation', 'transit')), 0) / sum(y.qty_remaining), 2) INTO _share
      FROM public.stock_valuation_layers y LEFT JOIN public.warehouses w ON w.id = y.warehouse_id
     WHERE y.tenant_id = _tenant AND y.item_id = _g.item_id AND y.source_type = 'goods_receipt' AND y.source_id = _g.gr_id AND y.qty_remaining > 0;
    PERFORM public.revalue_receipt_layers(_tenant, _g.item_id, 'goods_receipt', _g.gr_id, _g.amount, _date, _label, _entry);
    UPDATE public.items i SET transit_value = _t.value + _share WHERE i.id = _g.item_id;
    UPDATE public.stock_revaluations v SET transit_value = _share WHERE _share <> 0 AND v.id = (SELECT r.id FROM public.stock_revaluations r
      WHERE r.tenant_id = _tenant AND r.item_id = _g.item_id ORDER BY r.posting_seq DESC LIMIT 1);
    _parts := _parts || jsonb_build_object('item', _g.item_id, 'transit', _share, 'total', _g.amount);
  END LOOP;
  IF _entry IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  SELECT _entry, z.account, greatest(sum(z.amount), 0), greatest(-sum(z.amount), 0), _label FROM (
    SELECT public.require_posting_account(_tenant, r.role, public.item_account_set(p.item)) AS account, r.amount
      FROM jsonb_to_recordset(_parts) p(item uuid, transit numeric, total numeric)
      CROSS JOIN LATERAL (VALUES ('GOODS_IN_TRANSIT', p.transit), ('INVENTORY', p.total - p.transit), ('STOCK_VARIATION', -p.total)) r(role, amount) WHERE r.amount <> 0
  ) z GROUP BY z.account HAVING sum(z.amount) <> 0;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  RETURN _entry;
END $function$;

-- ─── R6 : répartition complémentaire ───
CREATE FUNCTION qerp_module_internal.allocate_import_adjustments(_file uuid, _date date DEFAULT CURRENT_DATE) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _f public.import_files%ROWTYPE; _a record; _basis text; _total numeric; _sum numeric; _rows jsonb; _entry uuid; _ids uuid[]; _stock numeric; _all numeric;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'procurement.import') THEN
    RAISE EXCEPTION 'Droit insuffisant : gérer les dossiers d''importation' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _f FROM public.import_files WHERE id = _file AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dossier introuvable dans la société active' USING ERRCODE = 'QG032'; END IF;
  SELECT array_agg(a.id) INTO _ids FROM public.import_file_adjustments a WHERE a.import_file_id = _file AND a.status = 'pending';
  IF _ids IS NULL THEN RAISE EXCEPTION 'Dossier % : aucun complément de frais à répartir', _f.file_number USING ERRCODE = 'QG032'; END IF;
  IF EXISTS (SELECT 1 FROM public.import_cost_duplicates(_file)) THEN
    RAISE EXCEPTION 'Dossier % : frais saisi et facturé pour %', _f.file_number, (SELECT string_agg(DISTINCT d.type_label, ', ') FROM public.import_cost_duplicates(_file) d)
      USING ERRCODE = 'QG032', HINT = 'Onglet Frais : remplacez le frais saisi par la facture, ou gardez les deux.';
  END IF;
  _date := COALESCE(_date, CURRENT_DATE);
  IF _date < _f.allocation_date THEN
    RAISE EXCEPTION 'Dossier % : le complément ne peut pas précéder la répartition du %', _f.file_number, to_char(_f.allocation_date, 'DD/MM/YYYY') USING ERRCODE = 'QG032';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'INVENTORY');
  PERFORM public.lock_inventory_scope(_tenant, ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id = _tenant),
    ARRAY(SELECT DISTINCT l.item_id FROM public.import_file_received_lines(_file) l WHERE l.item_id IS NOT NULL));

  FOR _a IN SELECT a.*, t.allocation_basis, t.label AS type_label FROM public.import_file_adjustments a JOIN public.landed_cost_types t ON t.id = a.cost_type_id
             WHERE a.id = ANY (_ids) ORDER BY a.created_at, a.id LOOP
    -- Clé : celle de la première répartition de ce type de frais ; à défaut, la base du type ; à défaut, la valeur.
    _basis := CASE WHEN EXISTS (SELECT 1 FROM public.import_file_allocations x JOIN public.import_file_costs c ON c.id = x.cost_id
                                 WHERE x.import_file_id = _file AND c.cost_type_id = _a.cost_type_id) THEN 'first' ELSE _a.allocation_basis END;
    LOOP
      INSERT INTO public.import_file_adjustment_lines (tenant_id, adjustment_id, gr_line_id, item_id, allocated)
      SELECT _tenant, _a.id, k.gr_line_id, k.item_id, round(_a.amount * k.v / sum(k.v) OVER (), 2) FROM (
        SELECT l.gr_line_id, l.item_id, CASE _basis
                 WHEN 'first' THEN (SELECT sum(x.allocated) FROM public.import_file_allocations x JOIN public.import_file_costs c ON c.id = x.cost_id
                                     WHERE x.import_file_id = _file AND c.cost_type_id = _a.cost_type_id AND x.gr_line_id = l.gr_line_id)
                 WHEN 'quantity' THEN l.quantity WHEN 'weight' THEN l.weight WHEN 'volume' THEN l.volume ELSE l.value END AS v
          FROM public.import_file_received_lines(_file) l) k WHERE k.v > 0;
      EXIT WHEN FOUND OR _basis = 'value';
      _basis := 'value';
    END LOOP;
    SELECT sum(x.allocated) INTO _sum FROM public.import_file_adjustment_lines x WHERE x.adjustment_id = _a.id;
    IF _sum IS NULL THEN RAISE EXCEPTION 'Dossier % : aucune valeur reçue pour répartir « % »', _f.file_number, _a.type_label USING ERRCODE = 'QG032'; END IF;
    UPDATE public.import_file_adjustment_lines SET allocated = allocated + (_a.amount - _sum)
     WHERE id = (SELECT x.id FROM public.import_file_adjustment_lines x WHERE x.adjustment_id = _a.id ORDER BY abs(x.allocated) DESC, x.id LIMIT 1);
  END LOOP;

  -- Part encore en stock de chaque réception, retours fournisseurs déduits ; le reste demeure en charge.
  UPDATE public.import_file_adjustment_lines x SET to_stock = round(x.allocated * p.ratio, 2)
    FROM (SELECT DISTINCT l.gr_line_id, least(1, coalesce((SELECT sum(y.qty_remaining) FROM public.stock_valuation_layers y
                   WHERE y.tenant_id = _tenant AND y.item_id = l.item_id AND y.source_type = 'goods_receipt' AND y.source_id = gl.gr_id), 0)
              / nullif((SELECT sum(z.quantity_received) - coalesce(sum((SELECT sum(r.quantity) FROM public.supplier_return_lines r WHERE r.gr_line_id = z.id)), 0)
                   FROM public.gr_lines z JOIN public.po_lines q ON q.id = z.po_line_id WHERE z.gr_id = gl.gr_id AND coalesce(z.item_id, q.item_id) = l.item_id), 0)) AS ratio
            FROM public.import_file_adjustment_lines l JOIN public.gr_lines gl ON gl.id = l.gr_line_id JOIN public.items i ON i.id = l.item_id AND i.item_type = 'stock'
           WHERE l.adjustment_id = ANY (_ids)) p
   WHERE x.adjustment_id = ANY (_ids) AND x.gr_line_id = p.gr_line_id;

  SELECT jsonb_agg(jsonb_build_object('gr_id', z.gr_id, 'item_id', z.item_id, 'amount', z.amount)) INTO _rows FROM (
    SELECT gl.gr_id, x.item_id, sum(x.to_stock) AS amount FROM public.import_file_adjustment_lines x JOIN public.gr_lines gl ON gl.id = x.gr_line_id
     WHERE x.adjustment_id = ANY (_ids) GROUP BY 1, 2 HAVING sum(x.to_stock) <> 0) z;
  IF _rows IS NOT NULL THEN
    _entry := qerp_module_internal.revalue_receipts(_tenant, _rows, _date, 'Complément de frais d''approche du dossier ' || _f.file_number, 'landed_cost', 'JE-IMPC');
  END IF;
  UPDATE public.import_file_adjustments a SET status = 'allocated', allocation_date = _date, journal_entry_id = _entry, allocated_by = auth.uid() WHERE a.id = ANY (_ids);
  SELECT coalesce(sum(x.to_stock), 0), coalesce(sum(x.allocated), 0) INTO _stock, _all FROM public.import_file_adjustment_lines x WHERE x.adjustment_id = ANY (_ids);
  RETURN jsonb_build_object('to_stock', _stock, 'to_expense', _all - _stock, 'entry_id', _entry);
END $function$;

CREATE FUNCTION public.allocate_import_adjustments(_file uuid, _date date DEFAULT CURRENT_DATE) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('GL'); PERFORM public.require_company_module('Procurement'); RETURN qerp_module_internal.allocate_import_adjustments($1,$2); END;$function$;
CREATE FUNCTION public.resolve_import_cost_duplicate(_id uuid, _replace boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement'); PERFORM qerp_module_internal.resolve_import_cost_duplicate($1,$2); END;$function$;
REVOKE ALL ON FUNCTION public.allocate_import_adjustments(uuid,date), public.resolve_import_cost_duplicate(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.allocate_import_adjustments(uuid,date), public.resolve_import_cost_duplicate(uuid,boolean) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.allocate_import_adjustments(uuid,date), qerp_module_internal.resolve_import_cost_duplicate(uuid,boolean),
  qerp_module_internal.revalue_receipts(uuid,jsonb,date,text,text,text) FROM PUBLIC;

-- Coût de revient par article : compléments compris.
CREATE OR REPLACE VIEW public.import_file_cost_report WITH (security_invoker = true) AS
WITH extra AS (
  SELECT x.gr_line_id, sum(x.allocated) AS amount FROM public.import_file_adjustment_lines x GROUP BY 1
), costs AS (
  SELECT a.import_file_id, a.gr_line_id, sum(a.allocated) AS amount FROM public.import_file_allocations a GROUP BY 1, 2
)
SELECT f.tenant_id, f.id AS import_file_id, f.file_number, COALESCE(gl.item_id, pl.item_id) AS item_id, COALESCE(i.code, ''::text) AS item_code,
       COALESCE(i.name, pl.description) AS item_name, sum(gl.quantity_received) AS quantity,
       round(sum(gl.quantity_received * pl.unit_cost), 2) AS purchase_value,
       COALESCE(sum(c.amount), 0::numeric) + COALESCE(sum(e.amount), 0::numeric) AS landed_costs,
       round((sum(gl.quantity_received * pl.unit_cost) + COALESCE(sum(c.amount), 0::numeric) + COALESCE(sum(e.amount), 0::numeric)) / NULLIF(sum(gl.quantity_received), 0::numeric), 4) AS unit_landed_cost
  FROM public.import_files f
  JOIN public.import_file_orders o ON o.import_file_id = f.id AND o.role = 'goods'::text
  JOIN public.goods_receipts gr ON gr.po_id = o.po_id AND gr.status = 'completed'::text
  JOIN public.gr_lines gl ON gl.gr_id = gr.id AND gl.quantity_received > 0::numeric
  JOIN public.po_lines pl ON pl.id = gl.po_line_id
  LEFT JOIN public.items i ON i.id = COALESCE(gl.item_id, pl.item_id)
  LEFT JOIN costs c ON c.import_file_id = f.id AND c.gr_line_id = gl.id
  LEFT JOIN extra e ON e.gr_line_id = gl.id
 GROUP BY f.tenant_id, f.id, f.file_number, (COALESCE(gl.item_id, pl.item_id)), i.code, i.name, pl.description;

CREATE INDEX import_file_costs_file ON public.import_file_costs (import_file_id);
CREATE INDEX import_file_costs_invoice ON public.import_file_costs (ap_invoice_id) WHERE ap_invoice_id IS NOT NULL;
CREATE INDEX import_file_allocations_file ON public.import_file_allocations (import_file_id);
CREATE INDEX import_file_allocations_cost ON public.import_file_allocations (cost_id);
CREATE INDEX import_file_allocations_gr_line ON public.import_file_allocations (gr_line_id);

SELECT public.install_tenant_isolation_triggers();

-- Estimé et réel par type de frais : factures et avoirs arrivés après la répartition compris.
CREATE OR REPLACE VIEW public.import_file_cost_comparison WITH (security_invoker = true) AS
SELECT c.tenant_id, c.import_file_id, t.id AS cost_type_id, t.code, t.label,
       COALESCE(sum(c.amount) FILTER (WHERE c.is_estimate), 0::numeric) AS estimated,
       COALESCE(sum(c.amount) FILTER (WHERE NOT c.is_estimate), 0::numeric) AS actual,
       COALESCE(sum(c.amount) FILTER (WHERE NOT c.is_estimate), 0::numeric) - COALESCE(sum(c.amount) FILTER (WHERE c.is_estimate), 0::numeric) AS variance
  FROM (SELECT x.tenant_id, x.import_file_id, x.cost_type_id, x.amount, x.is_estimate FROM public.import_file_costs x
        UNION ALL SELECT a.tenant_id, a.import_file_id, a.cost_type_id, a.amount, false FROM public.import_file_adjustments a) c
  JOIN public.landed_cost_types t ON t.id = c.cost_type_id
 GROUP BY c.tenant_id, c.import_file_id, t.id, t.code, t.label;
