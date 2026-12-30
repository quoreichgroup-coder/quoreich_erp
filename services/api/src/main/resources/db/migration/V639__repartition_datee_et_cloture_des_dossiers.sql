-- V639 — audit 85, lot C : dates de répartition, marchandise en route et clôture des dossiers d'import.
--   R7 : la répartition ne précède pas la dernière réception ; elle débite le stock en route pour ce qui y est encore.
--   R8 : un dossier qui a des frais non répartis se clôt avec un motif ; la clôture du mois cite les dossiers à répartir.

ALTER TABLE public.import_file_allocations ADD COLUMN transit_value numeric(18,2) NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.import_file_allocations.transit_value IS 'Part de to_stock portée au compte du stock en route, marchandise encore en consolidation ou en transit.';
ALTER TABLE public.import_files ADD COLUMN close_reason text;
COMMENT ON COLUMN public.import_files.close_reason IS 'Motif de clôture d''un dossier dont les frais n''ont pas été répartis.';
ALTER TABLE public.procurement_settings ADD COLUMN import_cost_close_control text NOT NULL DEFAULT 'warning'
  CONSTRAINT procurement_settings_import_cost_close_check CHECK (import_cost_close_control IN ('off', 'info', 'warning', 'block'));
COMMENT ON COLUMN public.procurement_settings.import_cost_close_control IS 'Clôture du mois : que faire des dossiers d''import dont les frais facturés ne sont pas répartis.';
SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)',
$o$_s.uninvoiced_receipt_control := 'warning';$o$, $n$_s.uninvoiced_receipt_control := 'warning'; _s.import_cost_close_control := 'warning';$n$);

-- ─── R7 ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)',
$o$  IF NOT EXISTS (SELECT 1 FROM public.import_file_costs ic JOIN$o$,
$n$  IF _date < (SELECT max(g.receipt_date) FROM _imp_lines l JOIN public.gr_lines x ON x.id = l.gr_line_id JOIN public.goods_receipts g ON g.id = x.gr_id) THEN
    RAISE EXCEPTION 'Dossier % : la répartition ne peut pas précéder la dernière réception, du %', _f.file_number,
      (SELECT to_char(max(g.receipt_date), 'DD/MM/YYYY') FROM _imp_lines l JOIN public.gr_lines x ON x.id = l.gr_line_id JOIN public.goods_receipts g ON g.id = x.gr_id)
      USING ERRCODE = 'QG032', HINT = 'Choisissez cette date ou une date suivante.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.import_file_costs ic JOIN$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)',
$o$       WHERE import_file_id = _file AND item_id = _i.item_id;
      UPDATE public.items
         SET average_cost$o$,
$n$       WHERE import_file_id = _file AND item_id = _i.item_id;
      -- Part encore en route, d'après les couches de chaque réception (V639).
      UPDATE public.import_file_allocations a SET transit_value = round(a.to_stock * p.ratio, 2)
        FROM (SELECT gl.id, coalesce(sum(y.qty_remaining) FILTER (WHERE w.kind IN ('consolidation', 'transit')), 0) / sum(y.qty_remaining) AS ratio
                FROM _imp_lines l JOIN public.gr_lines gl ON gl.id = l.gr_line_id
                JOIN public.stock_valuation_layers y ON y.tenant_id = _tenant AND y.item_id = l.item_id AND y.source_type = 'goods_receipt' AND y.source_id = gl.gr_id AND y.qty_remaining > 0
                LEFT JOIN public.warehouses w ON w.id = y.warehouse_id
               WHERE l.item_id = _i.item_id GROUP BY gl.id) p
       WHERE a.import_file_id = _file AND a.item_id = _i.item_id AND a.gr_line_id = p.id;
      UPDATE public.items SET transit_value = (SELECT z.value FROM qerp_module_internal.stock_transit(_tenant, _i.item_id) z)
             + (SELECT sum(a.transit_value) FROM public.import_file_allocations a WHERE a.import_file_id = _file AND a.item_id = _i.item_id)
       WHERE id = _i.item_id;
      UPDATE public.items
         SET average_cost$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)',
$o$    SELECT _entry, public.require_posting_account(_tenant, 'INVENTORY', public.item_account_set(a.item_id)), sum(a.to_stock), 0, 'Stock — frais d''approche ' || _f.file_number
      FROM public.import_file_allocations a WHERE a.import_file_id = _file AND a.to_stock > 0 GROUP BY 2;$o$,
$n$    SELECT _entry, public.require_posting_account(_tenant, r.role, public.item_account_set(a.item_id)), sum(r.amount), 0, 'Stock — frais d''approche ' || _f.file_number
      FROM public.import_file_allocations a CROSS JOIN LATERAL (VALUES ('GOODS_IN_TRANSIT', a.transit_value), ('INVENTORY', a.to_stock - a.transit_value)) r(role, amount)
     WHERE a.import_file_id = _file AND r.amount > 0 GROUP BY 2;$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_values_at(uuid,date)',
$o$    SELECT i.account_set_id,'INVENTORY',-a.to_stock FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id
      JOIN i ON i.id=a.item_id WHERE$o$,
$n$    SELECT i.account_set_id,z.role,-z.amount FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id
      JOIN i ON i.id=a.item_id CROSS JOIN LATERAL (VALUES ('GOODS_IN_TRANSIT',a.transit_value),('INVENTORY',a.to_stock-a.transit_value)) z(role,amount) WHERE$n$);

-- ─── R8 ───
SELECT qerp_module_internal.patch_function('public.import_file_defaults()',
$o$  IF OLD.status IN ('allocated', 'closed') AND NOT ($o$,
$n$  -- Dossier clos sans répartition : il peut se rouvrir, son motif s'efface (V639).
  IF OLD.status = 'closed' AND OLD.allocation_date IS NULL AND NEW.status NOT IN ('closed', 'allocated')
     AND (to_jsonb(NEW) - 'status' - 'close_reason') = (to_jsonb(OLD) - 'status' - 'close_reason') THEN
    NEW.close_reason := NULL; RETURN NEW;
  END IF;
  IF OLD.status = 'closed' AND OLD.allocation_date IS NULL THEN
    RAISE EXCEPTION 'Dossier % : clos sans répartition, rouvrez-le pour le modifier', OLD.file_number USING ERRCODE = 'QG032';
  END IF;
  IF NEW.status = 'closed' AND OLD.status <> 'closed' AND NULLIF(btrim(NEW.close_reason), '') IS NULL AND (
       (OLD.allocation_date IS NULL AND EXISTS (SELECT 1 FROM public.import_file_costs c JOIN public.landed_cost_types t ON t.id = c.cost_type_id
                                                 WHERE c.import_file_id = NEW.id AND t.capitalize AND NOT c.is_estimate))
       OR EXISTS (SELECT 1 FROM public.import_file_adjustments a WHERE a.import_file_id = NEW.id AND a.status = 'pending')) THEN
    RAISE EXCEPTION 'Dossier % : des frais ne sont pas répartis au coût du stock', OLD.file_number
      USING ERRCODE = 'QG032', HINT = 'Répartissez les frais, ou indiquez le motif de clôture.';
  END IF;
  IF OLD.status IN ('allocated', 'closed') AND NOT ($n$);
SELECT qerp_module_internal.patch_function('public.import_file_defaults()',
$o$       AND (to_jsonb(NEW) - 'status') = (to_jsonb(OLD) - 'status')) THEN$o$,
$n$       AND (to_jsonb(NEW) - 'status' - 'close_reason') = (to_jsonb(OLD) - 'status' - 'close_reason')) THEN$n$);
SELECT qerp_module_internal.patch_function('public.guard_import_file_children()',
$o$  IF _status IN ('allocated', 'closed') THEN$o$,
$n$  IF _status = 'closed' AND EXISTS (SELECT 1 FROM public.import_files f WHERE f.id = _file AND f.allocation_date IS NULL) THEN
    RAISE EXCEPTION 'Dossier % : clos sans répartition, rouvrez-le pour modifier ses commandes ou ses frais', _num USING ERRCODE = 'QG032';
  END IF;
  IF _status IN ('allocated', 'closed') THEN$n$);

-- Dossiers dont des frais facturés attendent leur répartition, à une date.
CREATE FUNCTION public.import_files_to_allocate(_as_of date)
RETURNS TABLE(import_file_id uuid, file_number text, amount numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT f.id, f.file_number, sum(x.amount) FROM public.import_files f JOIN (
    SELECT c.import_file_id, c.amount FROM public.import_file_costs c JOIN public.landed_cost_types t ON t.id = c.cost_type_id AND t.capitalize
      JOIN public.ap_invoices i ON i.id = c.ap_invoice_id AND i.approval_status = 'approved' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of
      JOIN public.import_files k ON k.id = c.import_file_id AND (k.allocation_date > _as_of OR (k.allocation_date IS NULL AND k.status <> 'closed'))
     WHERE NOT c.is_estimate AND EXISTS (SELECT 1 FROM public.import_file_orders o JOIN public.goods_receipts g ON g.po_id = o.po_id AND g.status = 'completed' AND g.receipt_date <= _as_of
                                          WHERE o.import_file_id = c.import_file_id AND o.role = 'goods')
    UNION ALL
    SELECT a.import_file_id, a.amount FROM public.import_file_adjustments a JOIN public.ap_invoices i ON i.id = a.ap_invoice_id
      LEFT JOIN public.ap_credit_notes n ON n.id = a.ap_credit_note_id
      JOIN public.import_files k ON k.id = a.import_file_id AND k.allocation_date <= _as_of
     WHERE COALESCE(n.credit_date, i.posting_date, i.invoice_date) <= _as_of AND (a.status = 'pending' OR a.allocation_date > _as_of)
       AND NOT (k.status = 'closed' AND k.close_reason IS NOT NULL)
  ) x ON x.import_file_id = f.id
   WHERE f.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('Procurement')
   GROUP BY f.id, f.file_number HAVING sum(abs(x.amount)) > 0 ORDER BY f.file_number
$function$;
REVOKE ALL ON FUNCTION public.import_files_to_allocate(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_files_to_allocate(date) TO authenticated;

SELECT qerp_module_internal.patch_function('public.gl_close_checklist(text)',
$o$Approvisionnement → Contrôle → Reçu non facturé.', _n, _d, left(_txt, 200)) END;
  END IF;$o$,
$n$Approvisionnement → Contrôle → Reçu non facturé.', _n, _d, left(_txt, 200)) END;
  END IF;

  -- 16. Frais d'import facturés non répartis (V639) : le coût du stock est incomplet. Étape absente si « off », module inactif ou aucun dossier.
  _mode := COALESCE((SELECT s.import_cost_close_control FROM public.procurement_settings s WHERE s.tenant_id = _tenant), 'warning');
  IF _mode <> 'off' AND public.company_module_active('Procurement') AND EXISTS (SELECT 1 FROM public.import_files f WHERE f.tenant_id = _tenant) THEN
    SELECT count(*), COALESCE(sum(u.amount), 0), string_agg(u.file_number, ', ' ORDER BY u.file_number) INTO _n, _d, _txt FROM public.import_files_to_allocate(_to) u;
    RETURN QUERY SELECT 16, 'IMPORT_COSTS'::text, 'Frais d''import répartis au coût du stock'::text,
      CASE WHEN _n = 0 OR _mode = 'info' THEN 'pass' WHEN _mode = 'block' THEN 'fail' ELSE 'warning' END,
      _n > 0 AND _mode = 'block', _n,
      CASE WHEN _n = 0 THEN 'Aucun frais d''import facturé n''attend sa répartition.'
           ELSE format('%s dossier(s), %s de frais à répartir : %s. Approvisionnement → Dossiers d''import.', _n, _d, left(_txt, 200)) END;
  END IF;$n$);

CREATE INDEX import_files_entry ON public.import_files (allocation_entry_id) WHERE allocation_entry_id IS NOT NULL;
CREATE INDEX import_file_transfers_file ON public.import_file_transfers (import_file_id);
CREATE INDEX import_file_transfers_entry ON public.import_file_transfers (journal_entry_id) WHERE journal_entry_id IS NOT NULL;
