-- V618 : solder une commande fournisseur dont le reste ne viendra pas (SAP : indicateur « livraison terminée » par ligne).
--
-- Une commande livrée en partie restait ouverte pour toujours : elle gonflait le stock prévu, l'engagé du budget et le suivi des retards.
-- La quantité soldée est portée par la ligne ; la quantité commandée, le total et la pièce imprimée ne changent pas.
-- Une commande sans reste passe à « received », l'état que tous les calculs connaissent : le reçu reste facturable et engagé.

ALTER TABLE public.po_lines ADD COLUMN quantity_closed numeric NOT NULL DEFAULT 0,
  ADD CONSTRAINT po_lines_quantity_closed_check CHECK (quantity_closed >= 0 AND quantity_closed <= greatest(quantity, 0));

ALTER TABLE public.purchase_order_followup_log ADD COLUMN details jsonb;
ALTER TABLE public.purchase_order_followup_log DROP CONSTRAINT purchase_order_followup_log_event_check,
  ADD CONSTRAINT purchase_order_followup_log_event_check CHECK (event IN ('acknowledged', 'rescheduled', 'closed', 'reopened'));

UPDATE public.erp_permission_catalog SET label = 'Suivre les livraisons fournisseurs (accusé de réception, replanification, solde du reliquat)'
 WHERE code = 'procurement.followup';

-- Reste à recevoir d'une ligne : commandé, moins soldé, moins reçu, plus les retours à remplacer.
CREATE FUNCTION public.po_line_open(_po_line uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT greatest(pl.quantity - pl.quantity_closed
           - COALESCE((SELECT sum(g.quantity_received) FROM public.gr_lines g JOIN public.goods_receipts r ON r.id = g.gr_id
                        WHERE g.po_line_id = pl.id AND r.status = 'completed'), 0)
           + public.po_line_returned(pl.id, true), 0)
    FROM public.po_lines pl WHERE pl.id = _po_line
$$;
REVOKE ALL ON FUNCTION public.po_line_open(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.po_line_open(uuid) TO authenticated;

-- Part soldée d'une commande, en monnaie de la société, éventuellement limitée à une section analytique.
CREATE FUNCTION qerp_module_internal.po_closed_amount(_po uuid, _value uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT COALESCE(round(sum(pl.quantity_closed * COALESCE(pl.unit_cost, 0)), 2), 0) FROM public.po_lines pl
   WHERE pl.po_id = _po AND pl.quantity_closed > 0
     AND (_value IS NULL OR public.line_effective_analytics('PO', pl.id) && public.analytic_value_scope(_value))
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.po_closed_amount(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION qerp_module_internal.close_purchase_order(_po_id uuid, _reason text, _line_ids uuid[] DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _po public.purchase_orders%ROWTYPE := public.po_followup_target(_po_id); _closed jsonb;
BEGIN
  IF NULLIF(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Motif du solde obligatoire' USING ERRCODE = 'QG018'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(_line_ids) x WHERE NOT EXISTS (SELECT 1 FROM public.po_lines l WHERE l.id = x AND l.po_id = _po_id)) THEN
    RAISE EXCEPTION 'Ligne étrangère à la commande %', _po.po_number USING ERRCODE = 'QG018';
  END IF;
  WITH reste AS (
    SELECT l.id, l.description, public.po_line_open(l.id) AS qty FROM public.po_lines l
     WHERE l.po_id = _po_id AND (_line_ids IS NULL OR l.id = ANY (_line_ids))
  ), soldees AS (
    UPDATE public.po_lines l SET quantity_closed = l.quantity_closed + r.qty FROM reste r WHERE l.id = r.id AND r.qty > 0
    RETURNING l.id, r.description, r.qty, l.line_seq
  ) SELECT jsonb_agg(jsonb_build_object('po_line_id', id, 'description', description, 'quantity', qty) ORDER BY line_seq) INTO _closed FROM soldees;
  IF _closed IS NULL THEN RAISE EXCEPTION 'Commande % : rien à solder', _po.po_number USING ERRCODE = 'QG018'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.po_lines l WHERE l.po_id = _po_id AND public.po_line_open(l.id) > 0) THEN
    IF NOT EXISTS (SELECT 1 FROM public.goods_receipts g WHERE g.po_id = _po_id AND g.status = 'completed') THEN
      RAISE EXCEPTION 'Commande % : rien n''a été reçu. Annulez la commande au lieu de la solder', _po.po_number USING ERRCODE = 'QG018';
    END IF;
    UPDATE public.purchase_orders SET status = 'received' WHERE id = _po_id;
  END IF;
  INSERT INTO public.purchase_order_followup_log (tenant_id, po_id, event, reason, details, created_by)
  VALUES (_po.tenant_id, _po_id, 'closed', btrim(_reason), _closed, auth.uid());
END $$;

CREATE FUNCTION qerp_module_internal.reopen_purchase_order(_po_id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _po public.purchase_orders%ROWTYPE; _lines jsonb; _over record;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'procurement.followup') THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'procurement.followup') USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _po FROM public.purchase_orders WHERE id = _po_id AND tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Commande introuvable dans la société active' USING ERRCODE = 'QG018'; END IF;
  IF NULLIF(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Motif de réouverture obligatoire' USING ERRCODE = 'QG018'; END IF;
  SELECT jsonb_agg(jsonb_build_object('po_line_id', id, 'description', description, 'quantity', quantity_closed) ORDER BY line_seq) INTO _lines
    FROM public.po_lines WHERE po_id = _po_id AND quantity_closed > 0;
  IF _lines IS NULL OR _po.status NOT IN ('approved', 'ordered', 'partially_received', 'received') THEN
    RAISE EXCEPTION 'Commande % : aucun reliquat soldé à rouvrir', _po.po_number USING ERRCODE = 'QG018';
  END IF;
  UPDATE public.po_lines SET quantity_closed = 0 WHERE po_id = _po_id AND quantity_closed > 0;
  IF _po.status = 'received' THEN UPDATE public.purchase_orders SET status = 'partially_received' WHERE id = _po_id; END IF;

  -- Le reliquat est de nouveau engagé : le budget libéré a pu servir ailleurs.
  IF (public.budget_setting(_po.tenant_id)).control_mode = 'block' AND _po.budget_override_reason IS NULL
     AND qerp_module_internal.tenant_module_active(_po.tenant_id, 'Budget') THEN
    SELECT * INTO _over FROM public.budget_availability(_po.tenant_id,
        public.posting_account_for(_po.tenant_id, 'PURCHASES', public.supplier_account_set(_po.supplier_id)),
        _po.order_date, NULL, NULL, public.document_all_values('PO', _po_id)) a WHERE a.available < 0 LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Budget % dépassé : le reliquat de la commande % ne peut pas être rouvert (dépassement de %)',
        _over.budget_code || COALESCE(' / ' || _over.analytic_label, ''), _po.po_number, -_over.available USING ERRCODE = 'QG024';
    END IF;
  END IF;
  INSERT INTO public.purchase_order_followup_log (tenant_id, po_id, event, reason, details, created_by)
  VALUES (_po.tenant_id, _po_id, 'reopened', btrim(_reason), _lines, auth.uid());
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.close_purchase_order(uuid, text, uuid[]), qerp_module_internal.reopen_purchase_order(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.close_purchase_order(_po_id uuid, _reason text, _line_ids uuid[] DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement'); PERFORM qerp_module_internal.close_purchase_order($1, $2, $3); END $$;
CREATE FUNCTION public.reopen_purchase_order(_po_id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement'); PERFORM qerp_module_internal.reopen_purchase_order($1, $2); END $$;
REVOKE ALL ON FUNCTION public.close_purchase_order(uuid, text, uuid[]), public.reopen_purchase_order(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_purchase_order(uuid, text, uuid[]), public.reopen_purchase_order(uuid, text) TO authenticated;

-- Chaque lecteur du reliquat tient compte de la part soldée.
DO $$
DECLARE _p record; _def text;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
    -- Personne ne fixe la quantité soldée en saisissant la commande.
    ('public.guard_procurement_lines()', 'SELECT status INTO _status FROM public.purchase_orders WHERE id = COALESCE(NEW.po_id, OLD.po_id);',
     'SELECT status INTO _status FROM public.purchase_orders WHERE id = COALESCE(NEW.po_id, OLD.po_id);
    IF TG_OP <> ''DELETE'' AND NEW.quantity_closed <> 0 THEN
      RAISE EXCEPTION ''Le reliquat se solde par l''''action « Solder le reliquat »'' USING ERRCODE = ''QG007'';
    END IF;'),
    ('public.on_gr_completed()', 'gl.quantity_rejected, pl.po_id,', 'gl.quantity_rejected, pl.quantity_closed AS soldee, pl.po_id,'),
    ('public.on_gr_completed()', '_restant := _ligne.commande - _ligne.deja_recu;', '_restant := _ligne.commande - _ligne.soldee - _ligne.deja_recu;
    IF _ligne.quantity_received > greatest(_restant, 0) AND _ligne.soldee > 0 THEN
      RAISE EXCEPTION ''Réception refusée (« % ») : le reliquat de % est soldé. Rouvrez la commande %'',
        COALESCE(_ligne.description, ''ligne''), _ligne.soldee, _po.po_number USING ERRCODE = ''QG004'';
    END IF;'),
    ('public.on_gr_completed()', 'AND pl.quantity > COALESCE(', 'AND pl.quantity - pl.quantity_closed > COALESCE('),
    ('qerp_module_internal.receive_import_file(uuid,uuid,date)', 'pl.quantity - COALESCE(', 'pl.quantity - pl.quantity_closed - COALESCE('),
    ('public.inventory_catalog_item_guard()', 'AND l.quantity+public.po_line_returned(l.id,true)>', 'AND l.quantity-l.quantity_closed+public.po_line_returned(l.id,true)>'),
    -- Engagé : seul le non-livré est libéré ; le reçu non facturé reste engagé.
    ('public.budget_committed(uuid,text,date,date,uuid,uuid)', 'ELSE public.document_amount_in_scope(''PO'', po.id, _value) END',
     'ELSE public.document_amount_in_scope(''PO'', po.id, _value) END - qerp_module_internal.po_closed_amount(po.id, _value)'),
    ('qerp_module_internal.budget_open_commitments(text)', 'po.order_date, po.total,', 'po.order_date, po.total - qerp_module_internal.po_closed_amount(po.id, NULL) AS total,'),
    ('qerp_module_internal.project_open_documents(uuid,uuid)', 'greatest(qerp_module_internal.document_amount_in_scope(''PO'', po.id, pr.val)',
     'greatest(qerp_module_internal.document_amount_in_scope(''PO'', po.id, pr.val) - qerp_module_internal.po_closed_amount(po.id, pr.val)'),
    -- Maintenance : une pièce soldée n'est plus attendue, elle redevient à demander.
    ('qerp_module_internal.eam_availability(uuid,uuid)', 'sum(greatest(x.quantity-coalesce(',
     'sum(greatest(x.quantity-coalesce((SELECT sum(c.quantity_closed) FROM public.po_lines c JOIN public.purchase_orders co ON co.id=c.po_id AND co.status<>''cancelled''
           WHERE c.requisition_line_id=x.requisition_line_id),0)-coalesce('),
    ('qerp_module_internal.eam_availability(uuid,uuid)', 'greatest(pl.quantity-coalesce(', 'greatest(pl.quantity-pl.quantity_closed-coalesce('),
    ('qerp_module_internal.eam_order_costs(uuid,uuid)', 'jsonb_build_object(''qty'',pl.quantity,', 'jsonb_build_object(''closed'',pl.quantity_closed,''qty'',pl.quantity,'),
    ('qerp_module_internal.eam_order_costs(uuid,uuid)', 'greatest(req.quantity-(SELECT coalesce(sum(il.quantity),0)',
     'greatest(req.quantity-(req.po->>''closed'')::numeric-(SELECT coalesce(sum(il.quantity),0)'),
    ('qerp_module_internal.eam_order_costs(uuid,uuid)', 'greatest(req.quantity-(SELECT coalesce(sum(g.quantity_received),0)',
     'greatest(req.quantity-(req.po->>''closed'')::numeric-(SELECT coalesce(sum(g.quantity_received),0)')
  ) x(fn, ancien, nouveau) LOOP
    PERFORM qerp_module_internal.patch_function(_p.fn::regprocedure, _p.ancien, _p.nouveau);
  END LOOP;

  FOR _p IN SELECT * FROM (VALUES
    ('stock_projection_by_warehouse_view', 'l.quantity - COALESCE(r.qty', 'l.quantity - l.quantity_closed - COALESCE(r.qty', 1),
    ('three_way_match_view', 'po.total - COALESCE(g.received_value',
     'po.total - qerp_module_internal_closed - COALESCE(g.received_value', 2)
  ) x(vue, ancien, nouveau, fois) LOOP
    _def := pg_get_viewdef(('public.' || _p.vue)::regclass);
    IF (length(_def) - length(replace(_def, _p.ancien, ''))) / length(_p.ancien) <> _p.fois THEN
      RAISE EXCEPTION 'V618 : % ne correspond pas à la définition attendue', _p.vue;
    END IF;
    _def := replace(replace(_def, _p.ancien, _p.nouveau), 'qerp_module_internal_closed',
      'COALESCE((SELECT sum(c.quantity_closed * c.unit_cost) FROM public.po_lines c WHERE c.po_id = po.id), 0)');
    EXECUTE format('CREATE OR REPLACE VIEW public.%I WITH (security_invoker=on) AS %s', _p.vue, _def);
  END LOOP;
END $$;

CREATE OR REPLACE VIEW public.purchase_order_followup_view WITH (security_invoker=on) AS
WITH restes AS (
  SELECT x.po_id, sum(x.qty) AS qty_remaining, sum(x.qty * x.unit_cost) AS value_remaining, min(x.expected_date) AS first_line_date
    FROM (SELECT pl.po_id, pl.unit_cost, pl.expected_date, public.po_line_open(pl.id) AS qty FROM public.po_lines pl) x
   GROUP BY x.po_id
)
SELECT po.tenant_id, po.id AS po_id, po.po_number, po.supplier_id, s.name AS supplier_name, po.order_date, po.status, po.incoterm,
       po.expected_date, po.supplier_confirmed_date, po.supplier_reference, po.acknowledged_at,
       COALESCE(po.supplier_confirmed_date, LEAST(po.expected_date, r.first_line_date), po.expected_date) AS promised_date,
       COALESCE(r.qty_remaining, 0) AS qty_remaining, round(COALESCE(r.value_remaining, 0), 2) AS value_remaining,
       GREATEST(CURRENT_DATE - COALESCE(po.supplier_confirmed_date, po.expected_date), 0) AS days_late,
       CASE WHEN COALESCE(r.qty_remaining, 0) = 0 THEN 'complete'
            WHEN COALESCE(po.supplier_confirmed_date, po.expected_date) + COALESCE(ps.followup_grace_days, 0) < CURRENT_DATE THEN 'late'
            WHEN po.acknowledged_at IS NULL THEN 'unconfirmed' ELSE 'on_time' END AS followup_state,
       COALESCE(ps.followup_grace_days, 0) AS grace_days
  FROM public.purchase_orders po
  LEFT JOIN public.suppliers s ON s.id = po.supplier_id
  LEFT JOIN restes r ON r.po_id = po.id
  LEFT JOIN public.procurement_settings ps ON ps.tenant_id = po.tenant_id
 WHERE po.status IN ('approved', 'ordered', 'partially_received');
