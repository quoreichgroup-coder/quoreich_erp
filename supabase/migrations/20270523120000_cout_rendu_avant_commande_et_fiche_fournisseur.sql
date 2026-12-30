-- V623 : coût rendu estimé avant de commander, et vue d'ensemble d'un fournisseur.
--
-- 1. Les droits et les frais n'étaient estimés qu'une fois la marchandise reçue dans un dossier. L'acheteur compare des prix d'achat
--    sans voir le fret, l'assurance, la douane ni la manutention. L'estimation reprend les règles de frais de la société (V132),
--    les taux de douane (V129) et la catégorie TEC des articles (V205). Elle n'écrit rien : le dossier d'import garde son calcul.
-- 2. Solde, commandes, dossiers, factures, règlements et documents d'un fournisseur étaient répartis sur six écrans.

ALTER TABLE public.import_settings ADD COLUMN estimate_follow_incoterm boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.import_settings.estimate_follow_incoterm IS
  'Coût rendu avant commande : le fret, l''assurance et la douane déjà compris dans le prix selon l''Incoterm ne sont pas ajoutés.';

CREATE FUNCTION qerp_module_internal.landed_cost_estimate(_supplier uuid, _lines jsonb, _currency text, _rate numeric, _date date,
                                                          _transport_mode text, _incoterm text, _country text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE
  _t uuid := public.get_user_tenant_id(auth.uid());
  _s public.suppliers%ROWTYPE; _i public.import_settings%ROWTYPE;
  _base text; _cur text; _r numeric; _mode text; _term text; _dest text; _follow boolean; _out jsonb;
BEGIN
  IF _t IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(ARRAY['procurement.order', 'procurement.requisition', 'procurement.import', 'procurement.rfq']) p
                                WHERE public.has_permission(auth.uid(), p)) THEN
    RAISE EXCEPTION 'Droit insuffisant : estimer le coût rendu d''un achat' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _s FROM public.suppliers WHERE id = _supplier AND tenant_id = _t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fournisseur introuvable dans la société active' USING ERRCODE = 'QG033'; END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Saisissez au moins une ligne (500 au plus)' USING ERRCODE = 'QG033';
  END IF;
  SELECT * INTO _i FROM public.import_settings WHERE tenant_id = _t;
  _follow := coalesce(_i.estimate_follow_incoterm, true);
  SELECT coalesce(currency, 'XOF') INTO _base FROM public.tenants WHERE id = _t;
  _cur := upper(coalesce(nullif(btrim(_currency), ''), _base));
  _r := CASE WHEN _cur = _base THEN 1 ELSE coalesce(nullif(_rate, 0), public.exchange_rate_at(_t, _cur, coalesce(_date, CURRENT_DATE))) END;
  _mode := coalesce(nullif(_transport_mode, ''), _s.default_transport_mode);
  _term := upper(coalesce(nullif(btrim(_incoterm), ''), _s.default_incoterm));
  _dest := upper(coalesce(nullif(btrim(_country), ''), _i.home_country));
  _out := jsonb_build_object('base_currency', _base, 'currency', _cur, 'rate', _r, 'transport_mode', _mode, 'incoterm', _term, 'country', _dest,
                             'supply_type', public.po_supply_type(_t, _supplier, nullif(_cur, _base)));
  IF _r IS NULL OR _r < 0 THEN
    RETURN _out || jsonb_build_object('complete', false, 'costs', '[]'::jsonb, 'lines', '[]'::jsonb,
                                      'gaps', jsonb_build_array(jsonb_build_object('code', 'no_rate', 'detail', _cur)));
  END IF;

  RETURN _out || (
    WITH line AS (
      SELECT x.n::integer AS n, i.id AS item_id, coalesce(i.name, x.l ->> 'description') AS label, q.qty, round(q.qty * q.price, 2) AS value,
             q.qty * coalesce(i.weight_kg, 0) AS weight, q.qty * coalesce(i.volume_m3, 0) AS volume, public.item_customs_tec(i.id) AS tec
        FROM jsonb_array_elements(_lines) WITH ORDINALITY x(l, n)
        CROSS JOIN LATERAL (SELECT greatest(coalesce((x.l ->> 'quantity')::numeric, 0), 0) AS qty,
                                   round(greatest(coalesce((x.l ->> 'unit_cost')::numeric, 0), 0) * _r, 4) AS price) q
        LEFT JOIN public.items i ON i.id = nullif(x.l ->> 'item_id', '')::uuid AND i.tenant_id = _t
       WHERE q.qty > 0
    ),
    goods AS (SELECT coalesce(sum(value), 0) AS value FROM line),
    -- Même choix que le dossier d'import : la règle du fournisseur, puis celle du mode de transport, puis la règle générale.
    rule AS (
      SELECT DISTINCT ON (r.cost_type_id) r.cost_type_id, r.method, r.value, t.code, t.label, t.category, t.allocation_basis AS basis, t.capitalize
        FROM public.landed_cost_rules r JOIN public.landed_cost_types t ON t.id = r.cost_type_id AND t.tenant_id = _t
       WHERE r.tenant_id = _t AND r.is_active AND (r.supplier_id IS NULL OR r.supplier_id = _supplier) AND (r.transport_mode IS NULL OR r.transport_mode = _mode)
       ORDER BY r.cost_type_id, (r.supplier_id IS NOT NULL) DESC, (r.transport_mode IS NOT NULL) DESC, r.id
    ),
    -- Incoterms 2020. CFR et CPT comprennent le fret mais pas l'assurance ; DDP comprend aussi la douane.
    fee AS (
      SELECT row_number() OVER (ORDER BY array_position(ARRAY['freight', 'insurance', 'customs_duty', 'customs_fee', 'transit', 'handling', 'other'], r.category), r.code) AS k,
             r.*, CASE r.method WHEN 'percent' THEN round(g.value * r.value / 100, 2) ELSE r.value END AS full_amount,
             _follow AND coalesce(CASE r.category WHEN 'freight' THEN _term IN ('CFR', 'CPT', 'CIF', 'CIP', 'DAP', 'DPU', 'DDP')
                                                  WHEN 'insurance' THEN _term IN ('CIF', 'CIP', 'DAP', 'DPU', 'DDP')
                                                  WHEN 'customs_duty' THEN _term = 'DDP' WHEN 'customs_fee' THEN _term = 'DDP' END, false) AS included
        FROM rule r CROSS JOIN goods g
    ),
    weighted AS (
      SELECT f.k, f.code, f.label, f.category, f.capitalize, f.basis, CASE WHEN f.included THEN 0 ELSE f.full_amount END AS amount, l.n, l.value,
             CASE f.basis WHEN 'value' THEN l.value WHEN 'quantity' THEN l.qty WHEN 'weight' THEN l.weight ELSE l.volume END AS w
        FROM fee f CROSS JOIN line l
    ),
    -- Poids ou volume absents partout : répartition à la valeur. Un seul article sans poids est signalé aussi : il ne porterait rien.
    based AS (
      SELECT w.*, sum(w.w) OVER (PARTITION BY w.k) AS total_w, sum(w.value) OVER (PARTITION BY w.k) AS total_value FROM weighted w
    ),
    shared AS (
      SELECT b.*, CASE WHEN b.total_w > 0 THEN b.w / b.total_w WHEN b.total_value > 0 THEN b.value / b.total_value ELSE 1.0 / count(*) OVER (PARTITION BY b.k) END AS part FROM based b
    ),
    spread AS (
      SELECT s.k, s.code, s.category, s.capitalize, s.n, round(s.amount * s.part, 2)
             + CASE WHEN row_number() OVER (PARTITION BY s.k ORDER BY s.part DESC, s.n) = 1
                    THEN s.amount - sum(round(s.amount * s.part, 2)) OVER (PARTITION BY s.k) ELSE 0 END AS amount
        FROM shared s
    ),
    cif AS (
      SELECT l.n, l.tec, l.value + coalesce((SELECT sum(s.amount) FROM spread s WHERE s.n = l.n AND s.category IN ('freight', 'insurance')), 0) AS value FROM line l
    ),
    tariffed AS (SELECT EXISTS (SELECT 1 FROM public.customs_tariffs c WHERE c.country = _dest AND (c.tenant_id IS NULL OR c.tenant_id = _t)) AS yes),
    -- Par catégorie TEC, comme la déclaration : un dossier d'une seule catégorie donne le même montant.
    duty AS (
      SELECT row_number() OVER (ORDER BY g.tec, e.ord) AS k, g.tec, e.code, e.label, e.rate, e.capitalize, e.is_validated,
             _follow AND coalesce(_term = 'DDP', false) AS included,
             CASE WHEN _follow AND coalesce(_term = 'DDP', false) THEN 0 ELSE e.amount END AS amount, g.value AS cif
        FROM (SELECT c.tec, round(sum(c.value)) AS value FROM cif c WHERE c.tec IS NOT NULL GROUP BY c.tec) g
        CROSS JOIN LATERAL public.customs_estimate(_dest, g.tec, g.value) WITH ORDINALITY AS e(code, label, base_amount, rate, amount, capitalize, is_validated, ord)
       -- Une règle de la société pour le même prélèvement l'emporte : jamais deux fois le même droit.
       WHERE NOT EXISTS (SELECT 1 FROM rule r WHERE r.code = e.code)
    ),
    duty_part AS (
      SELECT d.k, d.capitalize, c.n, round(d.amount * p.part, 2)
             + CASE WHEN row_number() OVER (PARTITION BY d.k ORDER BY p.part DESC, c.n) = 1
                    THEN d.amount - sum(round(d.amount * p.part, 2)) OVER (PARTITION BY d.k) ELSE 0 END AS amount
        FROM duty d JOIN cif c ON c.tec = d.tec
        CROSS JOIN LATERAL (SELECT CASE WHEN d.cif > 0 THEN c.value / (SELECT nullif(sum(x.value), 0) FROM cif x WHERE x.tec = d.tec) ELSE 0 END AS part) p
    ),
    cost AS (
      SELECT 1 AS part, k, code, label, 'rule' AS source, method, value AS rate, NULL::numeric AS tec, CASE WHEN included THEN 0 ELSE full_amount END AS amount, included, capitalize, true AS is_validated FROM fee
      UNION ALL SELECT 2, k, code, label, 'tariff', 'percent', rate, tec, amount, included, capitalize, is_validated FROM duty
    ),
    result AS (
      SELECT l.*, coalesce((SELECT sum(s.amount) FROM spread s WHERE s.n = l.n AND s.capitalize), 0)
                + coalesce((SELECT sum(d.amount) FROM duty_part d WHERE d.n = l.n AND d.capitalize), 0) AS costs
        FROM line l
    ),
    gap AS (
      SELECT 1 AS o, 'no_quantity' AS code, NULL::text AS detail WHERE NOT EXISTS (SELECT 1 FROM line)
      UNION ALL SELECT 2, 'zero_price', string_agg(label, ', ' ORDER BY n) FROM line WHERE value = 0 HAVING count(*) > 0
      UNION ALL SELECT 3, 'no_rule', NULL WHERE NOT EXISTS (SELECT 1 FROM rule)
      UNION ALL SELECT 4, 'no_country', NULL WHERE _dest IS NULL
      UNION ALL SELECT 5, 'no_tariff', _dest FROM tariffed WHERE _dest IS NOT NULL AND NOT yes
      UNION ALL SELECT 6, 'unclassified', string_agg(coalesce(label, '?'), ', ' ORDER BY n) FROM line, tariffed WHERE yes AND tec IS NULL HAVING count(*) > 0
      UNION ALL SELECT 7, 'basis_' || basis, string_agg(DISTINCT label, ', ') FROM based WHERE coalesce(w, 0) = 0 AND amount > 0 AND basis IN ('weight', 'volume') GROUP BY basis
      UNION ALL SELECT 8, 'no_incoterm', NULL WHERE _follow AND _term IS NULL
    )
    SELECT jsonb_build_object(
      'goods_value', g.value,
      'cif_value', (SELECT coalesce(sum(value), 0) FROM cif),
      'landed_value', g.value + coalesce((SELECT sum(amount) FROM cost WHERE capitalize), 0),
      'expensed_value', coalesce((SELECT sum(amount) FROM cost WHERE NOT capitalize AND source = 'rule'), 0),
      'recoverable_tax', coalesce((SELECT sum(amount) FROM cost WHERE NOT capitalize AND source = 'tariff'), 0),
      'costs', coalesce((SELECT jsonb_agg(to_jsonb(c) - 'part' - 'k' ORDER BY c.part, c.k) FROM cost c), '[]'::jsonb),
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('n', r.n, 'item_id', r.item_id, 'label', r.label, 'tec', r.tec, 'quantity', r.qty, 'goods_value', r.value,
                                                             'costs', r.costs, 'landed_value', r.value + r.costs, 'unit_cost', round(r.value / r.qty, 2),
                                                             'landed_unit_cost', round((r.value + r.costs) / r.qty, 2)) ORDER BY r.n) FROM result r), '[]'::jsonb),
      'gaps', coalesce((SELECT jsonb_agg(jsonb_build_object('code', code, 'detail', detail) ORDER BY o) FROM gap), '[]'::jsonb),
      'complete', NOT EXISTS (SELECT 1 FROM gap))
    FROM goods g);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.landed_cost_estimate(uuid, jsonb, text, numeric, date, text, text, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.landed_cost_estimate(_supplier uuid, _lines jsonb, _currency text DEFAULT NULL, _rate numeric DEFAULT NULL, _date date DEFAULT CURRENT_DATE,
                                            _transport_mode text DEFAULT NULL, _incoterm text DEFAULT NULL, _country text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement'); RETURN qerp_module_internal.landed_cost_estimate($1, $2, $3, $4, $5, $6, $7, $8); END $$;
REVOKE ALL ON FUNCTION public.landed_cost_estimate(uuid, jsonb, text, numeric, date, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.landed_cost_estimate(uuid, jsonb, text, numeric, date, text, text, text) TO authenticated;

-- ─── Vue d'ensemble d'un fournisseur ───
CREATE INDEX import_files_supplier_idx ON public.import_files (tenant_id, supplier_id);
CREATE INDEX import_files_forwarder_idx ON public.import_files (tenant_id, forwarder_id) WHERE forwarder_id IS NOT NULL;
CREATE INDEX ap_supplier_advances_supplier_idx ON public.ap_supplier_advances (tenant_id, supplier_id);

-- Lue avec les droits de la personne (pas SECURITY DEFINER). Une partie sans droit ou dont le module est inactif vaut null,
-- jamais zéro : « 0 » dirait que rien n'est dû. Les listes sont bornées ; les totaux portent sur tout.
CREATE FUNCTION public.supplier_overview(_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE
  _t uuid := public.get_user_tenant_id(auth.uid());
  _ap boolean := public.company_module_active('AP') AND public.can_access_alert_module('ap');
  _po boolean := public.company_module_active('Procurement') AND public.can_access_alert_module('procurement');
  _out jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = _supplier AND tenant_id = _t) THEN
    RAISE EXCEPTION 'Fournisseur introuvable dans la société active' USING ERRCODE = 'QG033';
  END IF;
  _out := jsonb_build_object('supplier_id', _supplier, 'purchasing', NULL, 'payables', NULL);

  IF _po THEN
    _out := _out || jsonb_build_object('purchasing', (
      WITH po AS MATERIALIZED (
        SELECT p.id, p.po_number, p.order_date, coalesce(p.supplier_confirmed_date, p.expected_date) AS promised_date, p.expected_date, p.status, p.total, p.currency, p.fx_total, p.supply_type,
               (SELECT min(r.receipt_date) FROM public.goods_receipts r WHERE r.po_id = p.id AND r.status = 'completed') AS received_date
          FROM public.purchase_orders p WHERE p.supplier_id = _supplier AND p.tenant_id = _t),
      late AS (SELECT v.po_id, v.value_remaining, v.followup_state, v.days_late FROM public.purchase_order_followup_view v WHERE v.supplier_id = _supplier),
      -- Même définition que Rapports → Approvisionnement : première réception, au plus tard à la date prévue.
      delivered AS (SELECT * FROM po WHERE received_date IS NOT NULL AND status IN ('approved', 'ordered', 'partially_received', 'received', 'closed') AND order_date > CURRENT_DATE - 365),
      f AS MATERIALIZED (
        SELECT i.id, i.file_number, i.status, i.eta, i.supplier_id = _supplier AS as_supplier, s.tracking_state, s.departure_date
          FROM public.import_files i LEFT JOIN public.shipment_tracking_status s ON s.import_file_id = i.id
         WHERE i.tenant_id = _t AND (i.supplier_id = _supplier OR i.forwarder_id = _supplier))
      SELECT jsonb_build_object(
        'ordered_12m', (SELECT coalesce(sum(total), 0) FROM po WHERE status IN ('approved', 'ordered', 'partially_received', 'received', 'closed') AND order_date > CURRENT_DATE - 365),
        'open_orders', (SELECT count(*) FROM late WHERE followup_state <> 'complete'),
        'open_value', (SELECT coalesce(sum(value_remaining), 0) FROM late),
        'late_orders', (SELECT count(*) FROM late WHERE followup_state = 'late'),
        'average_lead_days', (SELECT round(avg(greatest(received_date - order_date, 0)), 1) FROM delivered),
        'on_time_rate', (SELECT round(100.0 * count(*) FILTER (WHERE received_date <= expected_date) / nullif(count(*), 0), 1) FROM delivered WHERE expected_date IS NOT NULL),
        'orders_total', (SELECT count(*) FROM po), 'files_total', (SELECT count(*) FROM f),
        'orders', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.order_date DESC, x.po_number DESC) FROM (
          SELECT po.*, coalesce(l.value_remaining, 0) AS value_remaining, l.followup_state, l.days_late FROM po LEFT JOIN late l ON l.po_id = po.id
           ORDER BY po.order_date DESC, po.po_number DESC LIMIT 100) x), '[]'::jsonb),
        'files', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.file_number DESC) FROM (SELECT * FROM f ORDER BY file_number DESC LIMIT 100) x), '[]'::jsonb))));
  END IF;

  IF _ap THEN
    _out := _out || jsonb_build_object('payables', (
      WITH due AS MATERIALIZED (SELECT * FROM public.ap_aging_at(CURRENT_DATE) a WHERE a.supplier_id = _supplier),
      adv AS MATERIALIZED (SELECT a.id, a.advance_number, a.paid_date, a.amount, a.amount - a.amount_applied - a.amount_refunded AS available, a.payment_method, a.reference
                             FROM public.ap_supplier_advances a WHERE a.tenant_id = _t AND a.supplier_id = _supplier),
      inv AS MATERIALIZED (SELECT i.id, i.invoice_number, i.invoice_date, i.due_date, i.status, i.approval_status, i.total, i.currency, i.fx_total, i.total - i.amount_paid AS outstanding
                             FROM public.ap_invoices i WHERE i.tenant_id = _t AND i.supplier_id = _supplier),
      pay AS MATERIALIZED (
        SELECT p.id, p.payment_date AS paid_date, 'payment' AS kind, i.invoice_number AS document_number, i.id AS invoice_id, p.amount, p.payment_method, p.reference, p.reversal_of IS NOT NULL AS reversal
          FROM public.payments p JOIN inv i ON i.id = p.ap_invoice_id WHERE p.payment_type = 'ap_payment'
        UNION ALL SELECT a.id, a.paid_date, 'advance', a.advance_number, NULL, a.amount, a.payment_method, a.reference, false FROM adv a)
      SELECT jsonb_build_object(
        'invoices_due', (SELECT coalesce(sum(outstanding), 0) FROM due WHERE kind = 'invoice'),
        'overdue', (SELECT coalesce(sum(outstanding), 0) FROM due WHERE kind = 'invoice' AND due_date < CURRENT_DATE),
        'overdue_count', (SELECT count(*) FROM due WHERE kind = 'invoice' AND due_date < CURRENT_DATE),
        'credit_notes', (SELECT coalesce(-sum(outstanding), 0) FROM due WHERE kind = 'credit_note'),
        'advances', (SELECT coalesce(sum(available), 0) FROM adv),
        'net_balance', (SELECT coalesce(sum(outstanding), 0) FROM due) - (SELECT coalesce(sum(available), 0) FROM adv),
        'to_approve', (SELECT count(*) FROM inv WHERE approval_status = 'submitted'),
        'last_payment', (SELECT max(paid_date) FROM pay WHERE NOT reversal),
        'invoices_total', (SELECT count(*) FROM inv), 'payments_total', (SELECT count(*) FROM pay),
        'invoices', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.invoice_date DESC, x.invoice_number DESC) FROM (SELECT * FROM inv ORDER BY invoice_date DESC, invoice_number DESC LIMIT 100) x), '[]'::jsonb),
        'payments', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.paid_date DESC, x.id) FROM (SELECT * FROM pay ORDER BY paid_date DESC, id LIMIT 100) x), '[]'::jsonb))));
  END IF;

  -- Pièces jointes des documents du fournisseur ; les siennes sont lues par la fiche elle-même.
  RETURN _out || jsonb_build_object('documents', (
    WITH doc AS (
      SELECT 'purchase_order' AS doc_type, p.id, p.po_number AS number FROM public.purchase_orders p WHERE _po AND p.tenant_id = _t AND p.supplier_id = _supplier
      UNION ALL SELECT 'goods_receipt', r.id, r.gr_number FROM public.goods_receipts r JOIN public.purchase_orders p ON p.id = r.po_id WHERE _po AND r.tenant_id = _t AND p.supplier_id = _supplier
      UNION ALL SELECT 'import_file', f.id, f.file_number FROM public.import_files f WHERE _po AND f.tenant_id = _t AND f.supplier_id = _supplier
      UNION ALL SELECT 'ap_invoice', i.id, i.invoice_number FROM public.ap_invoices i WHERE _ap AND i.tenant_id = _t AND i.supplier_id = _supplier
      UNION ALL SELECT 'ap_credit_note', c.id, c.credit_note_number FROM public.ap_credit_notes c WHERE _ap AND c.tenant_id = _t AND c.supplier_id = _supplier),
    kept AS (SELECT a.id, a.doc_type, a.doc_id, d.number, a.file_name, a.mime_type, a.size_bytes, a.storage_path, a.uploaded_at, g.label AS category_label
               FROM public.document_attachments a JOIN doc d ON d.doc_type = a.doc_type AND d.id = a.doc_id
               LEFT JOIN public.attachment_categories g ON g.id = a.category_id
              WHERE a.tenant_id = _t AND a.deleted_at IS NULL)
    SELECT jsonb_build_object('total', (SELECT count(*) FROM kept),
      'rows', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.uploaded_at DESC) FROM (SELECT * FROM kept ORDER BY uploaded_at DESC LIMIT 100) x), '[]'::jsonb))));
END $$;
REVOKE ALL ON FUNCTION public.supplier_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_overview(uuid) TO authenticated;
