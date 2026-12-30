-- V654 : le contrat-cadre dans la commande (audit-erp/83) : prix proposé, consommation, contrôle à la soumission, alertes.
--
-- Le lien d'une ligne de commande avec le contrat est posé par la base, d'après le fournisseur, l'article, la devise et la date : personne n'a à
-- choisir le contrat. Seule une ligne sans article le désigne elle-même. La consommation se calcule à la lecture, jamais cumulée.

-- ─── Réglages par société ───
ALTER TABLE public.procurement_settings
  ADD COLUMN contract_control text NOT NULL DEFAULT 'warn' CHECK (contract_control IN ('off', 'warn', 'block')),
  ADD COLUMN alert_contract_days integer DEFAULT 30 CHECK (alert_contract_days BETWEEN 0 AND 365),
  ADD COLUMN alert_contract_pct integer DEFAULT 90 CHECK (alert_contract_pct BETWEEN 1 AND 100);
SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)'::regprocedure, $a$_s.followup_grace_days := 0;$a$,
  $b$_s.followup_grace_days := 0; _s.contract_control := 'warn'; _s.alert_contract_days := 30; _s.alert_contract_pct := 90;$b$);

-- ─── Prix du contrat, avant celui du catalogue ───
CREATE FUNCTION qerp_module_internal.contract_line_for(_tenant uuid, _supplier uuid, _item uuid, _currency text, _date date)
RETURNS TABLE (line_id uuid, contract_id uuid, contract_number text, currency text, unit_price numeric, num numeric, den numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT l.id, c.id, c.contract_number, c.currency, l.unit_price, l.unit_num, l.unit_den
    FROM public.purchase_contract_lines l JOIN public.purchase_contracts c ON c.id = l.contract_id
   WHERE l.item_id = _item AND c.tenant_id = _tenant AND c.supplier_id = _supplier AND c.status = 'active' AND _date BETWEEN c.valid_from AND c.valid_to
     AND (_currency IS NULL OR c.currency = _currency)
   ORDER BY c.valid_from, c.contract_number LIMIT 1
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.contract_line_for(uuid, uuid, uuid, text, date) FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE _p record; _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['requisition_lines', 'po_lines', 'gr_lines', 'ap_invoice_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I, ADD CONSTRAINT %I CHECK (price_source IN (''manual'', ''sales_default'', ''supplier_item'', ''contract''))',
      _t, _t || '_price_source_check', _t || '_price_source_check');
  END LOOP;
  ALTER TABLE public.replenishment_proposals DROP CONSTRAINT replenishment_proposals_price_source_check,
    ADD CONSTRAINT replenishment_proposals_price_source_check CHECK (price_source IN ('manual', 'supplier_item', 'contract'));

  FOR _p IN SELECT * FROM (VALUES
    ('public.resolve_item_price(uuid,text,uuid,text,date,numeric,uuid)', 'asked record; sold record;', 'asked record; sold record; agreed record;'),
    ('public.resolve_item_price(uuid,text,uuid,text,date,numeric,uuid)', $a$  ELSE
    SELECT s.* INTO supplier_price$a$, $b$  ELSE
    SELECT a.* INTO agreed FROM qerp_module_internal.contract_line_for(tenant,_supplier_id,item.id,_currency,_date) a;
    IF agreed.line_id IS NOT NULL THEN
      amount := CASE WHEN asked.num*agreed.den=agreed.num*asked.den THEN agreed.unit_price
        ELSE qerp_module_internal.unit_base_price(agreed.unit_price,agreed.num*asked.den,asked.num*agreed.den) END;
      RETURN jsonb_build_object('matched',true,'amount',trim_scale(amount)::text,'unit',coalesce(asked.code,item.unit),'source','contract',
        'currency',agreed.currency,'supplier_item_id',NULL,'reason',NULL,'contract_line_id',agreed.line_id,'contract_number',agreed.contract_number);
    END IF;
    SELECT s.* INTO supplier_price$b$),
    -- Un prix accepté chez un fournisseur ne suit pas la demande chez un autre, qu'il vienne du catalogue ou du contrat.
    ('qerp_module_internal.convert_pr_to_po(uuid,uuid)', $a$l.price_source='supplier_item'$a$, $b$l.price_source IN ('supplier_item','contract')$b$),
    ('qerp_module_internal.convert_replenishment_proposals(uuid[])', $a$p.id=ANY(_ids) AND p.price_source='supplier_item'$a$, $b$p.id=ANY(_ids) AND p.price_source IN ('supplier_item','contract')$b$),
    ('public.attachment_doc_info(text,uuid)', $a$    WHEN 'import_file' THEN$a$,
     $b$    WHEN 'purchase_contract' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.purchase_contracts d WHERE d.id = _doc_id;
    WHEN 'import_file' THEN$b$)
  ) x(fn, ancien, nouveau) LOOP
    PERFORM qerp_module_internal.patch_function(_p.fn::regprocedure, _p.ancien, _p.nouveau);
  END LOOP;
END $$;
-- Le contrat signé porte les prix : même lecture que le contrat.
CREATE POLICY "Pièces jointes des contrats fournisseurs : module et droit" ON public.document_attachments AS RESTRICTIVE FOR SELECT TO authenticated
  USING (doc_type <> 'purchase_contract' OR (SELECT public.can_access_alert_module('Procurement')));

-- ─── Lien d'une ligne de commande avec son contrat ───
CREATE FUNCTION qerp_module_internal.po_line_contract() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _po record; _line uuid;
BEGIN
  SELECT o.tenant_id, o.supplier_id, o.order_date, o.status, coalesce(o.currency, t.currency) AS currency INTO _po
    FROM public.purchase_orders o JOIN public.tenants t ON t.id = o.tenant_id WHERE o.id = NEW.po_id;
  -- Une commande engagée garde le contrat de sa soumission.
  IF NOT FOUND OR (TG_OP = 'UPDATE' AND _po.status NOT IN ('draft', 'rejected')) THEN
    IF TG_OP = 'UPDATE' THEN NEW.contract_line_id := OLD.contract_line_id; END IF;
    RETURN NEW;
  END IF;
  IF NEW.item_id IS NOT NULL THEN
    SELECT a.line_id INTO _line FROM qerp_module_internal.contract_line_for(_po.tenant_id, _po.supplier_id, NEW.item_id, _po.currency, _po.order_date) a;
  ELSIF NEW.contract_line_id IS NOT NULL THEN
    SELECT l.id INTO _line FROM public.purchase_contract_lines l JOIN public.purchase_contracts c ON c.id = l.contract_id
     WHERE l.id = NEW.contract_line_id AND l.item_id IS NULL AND c.tenant_id = _po.tenant_id AND c.supplier_id = _po.supplier_id AND c.currency = _po.currency
       AND c.status = 'active' AND _po.order_date BETWEEN c.valid_from AND c.valid_to;
  END IF;
  NEW.contract_line_id := _line;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.po_line_contract() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER trg_ab_po_line_contract BEFORE INSERT OR UPDATE OF item_id, po_id, contract_line_id ON public.po_lines
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.po_line_contract();
SELECT qerp_module_internal.patch_function('public.save_document_draft(text,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure,
  $a$'fx_unit_cost','requisition_line_id']$a$, $b$'fx_unit_cost','requisition_line_id','contract_line_id']$b$);

-- ─── Consommation : commandes approuvées, sans les reliquats soldés ; quantités dans l'unité du contrat, montants dans sa devise. ───
CREATE VIEW public.purchase_contract_orders WITH (security_invoker=on) AS
SELECT o.tenant_id, l.contract_id, l.id AS contract_line_id, p.id AS po_line_id, o.id AS po_id, o.po_number, o.order_date, o.status, l.description, l.unit_code,
       trim_scale(round((p.quantity - p.quantity_closed) * l.unit_den / l.unit_num, 6)) AS quantity,
       round(coalesce(p.fx_total, p.total) * (p.quantity - p.quantity_closed) / nullif(p.quantity, 0), 2) AS amount,
       o.status = 'pending_approval' AS pending
  FROM public.po_lines p JOIN public.purchase_contract_lines l ON l.id = p.contract_line_id JOIN public.purchase_orders o ON o.id = p.po_id
 WHERE o.status IN ('pending_approval', 'approved', 'ordered', 'partially_received', 'received', 'closed');

CREATE VIEW public.purchase_contract_line_usage WITH (security_invoker=on) AS
SELECT l.*, coalesce(u.ordered, 0) AS ordered_quantity, coalesce(u.pending, 0) AS pending_quantity, coalesce(u.amount, 0) AS ordered_amount, coalesce(u.pending_amount, 0) AS pending_amount,
       CASE WHEN l.target_quantity IS NOT NULL THEN greatest(l.target_quantity - coalesce(u.ordered, 0), 0) END AS remaining_quantity,
       round(100 * coalesce(u.ordered, 0) / l.target_quantity, 1) AS used_pct
  FROM public.purchase_contract_lines l
  LEFT JOIN LATERAL (SELECT sum(o.quantity) FILTER (WHERE NOT o.pending) AS ordered, sum(o.quantity) FILTER (WHERE o.pending) AS pending,
                            sum(o.amount) FILTER (WHERE NOT o.pending) AS amount, sum(o.amount) FILTER (WHERE o.pending) AS pending_amount
                       FROM public.purchase_contract_orders o WHERE o.contract_line_id = l.id) u ON true;

CREATE VIEW public.purchase_contract_usage WITH (security_invoker=on) AS
SELECT c.*, s.name AS supplier_name,
       CASE WHEN c.status <> 'active' THEN c.status WHEN CURRENT_DATE < c.valid_from THEN 'upcoming' WHEN CURRENT_DATE > c.valid_to THEN 'expired' ELSE 'active' END AS state,
       coalesce(u.lines, 0) AS line_count, coalesce(u.amount, 0) AS ordered_amount, coalesce(u.pending_amount, 0) AS pending_amount,
       CASE WHEN c.amount_limit IS NOT NULL THEN greatest(c.amount_limit - coalesce(u.amount, 0), 0) END AS remaining_amount,
       -- Le plus avancé des plafonds : c'est lui qui arrêtera le contrat.
       greatest(round(100 * coalesce(u.amount, 0) / c.amount_limit, 1), u.used_pct) AS used_pct
  FROM public.purchase_contracts c LEFT JOIN public.suppliers s ON s.id = c.supplier_id
  LEFT JOIN LATERAL (SELECT count(*) AS lines, sum(l.ordered_amount) AS amount, sum(l.pending_amount) AS pending_amount, max(l.used_pct) AS used_pct
                       FROM public.purchase_contract_line_usage l WHERE l.contract_id = c.id) u ON true;
REVOKE ALL ON public.purchase_contract_orders, public.purchase_contract_line_usage, public.purchase_contract_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.purchase_contract_orders, public.purchase_contract_line_usage, public.purchase_contract_usage TO authenticated;

-- ─── Contrôle à la soumission de la commande ───
ALTER TABLE public.purchase_orders ADD COLUMN contract_warning text;

CREATE FUNCTION qerp_module_internal.check_po_contracts(_po uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _tenant uuid; _mode text; _w text[];
BEGIN
  SELECT o.tenant_id INTO _tenant FROM public.purchase_orders o WHERE o.id = _po;
  _mode := (public.procurement_setting(_tenant)).contract_control;
  -- Fournisseur, devise ou date changés depuis la saisie de la ligne : le lien est reposé.
  UPDATE public.po_lines SET contract_line_id = contract_line_id WHERE po_id = _po;
  -- Deux commandes soumises en même temps ne se partagent pas le même reste.
  PERFORM FROM public.purchase_contracts c WHERE c.id IN (SELECT l.contract_id FROM public.po_lines p JOIN public.purchase_contract_lines l ON l.id = p.contract_line_id WHERE p.po_id = _po)
    ORDER BY c.id FOR UPDATE;
  IF _mode <> 'off' THEN
    WITH mine AS (
      SELECT l.id, l.contract_id, p.quantity * l.unit_den / l.unit_num AS quantity, coalesce(p.fx_total, p.total) AS amount, coalesce(p.fx_unit_cost, p.unit_cost) * l.unit_num / l.unit_den AS price
        FROM public.po_lines p JOIN public.purchase_contract_lines l ON l.id = p.contract_line_id WHERE p.po_id = _po),
    per_line AS (SELECT m.id, sum(m.quantity) AS quantity, max(m.price) AS price FROM mine m GROUP BY m.id),
    per_contract AS (SELECT m.contract_id, sum(m.amount) AS amount FROM mine m GROUP BY m.contract_id),
    remarks AS (
      SELECT c.contract_number, 1 AS rank, format('contrat %s, « %s » : %s %s demandés, reste %s', c.contract_number, u.description, trim_scale(round(q.quantity, 3)), coalesce(u.unit_code, ''),
               trim_scale(round(greatest(u.target_quantity - u.ordered_quantity - u.pending_quantity, 0), 3))) AS remark
        FROM per_line q JOIN public.purchase_contract_line_usage u ON u.id = q.id JOIN public.purchase_contracts c ON c.id = u.contract_id
       WHERE round(u.ordered_quantity + u.pending_quantity + q.quantity, 6) > u.target_quantity
      UNION ALL
      SELECT c.contract_number, 2, format('contrat %s : %s %s demandés, reste %s', c.contract_number, trim_scale(round(q.amount, 2)), c.currency, trim_scale(round(greatest(c.amount_limit - c.ordered_amount - c.pending_amount, 0), 2)))
        FROM per_contract q JOIN public.purchase_contract_usage c ON c.id = q.contract_id
       WHERE round(c.ordered_amount + c.pending_amount + q.amount, 2) > c.amount_limit
      UNION ALL
      SELECT c.contract_number, 3, format('contrat %s, « %s » : prix %s au lieu de %s', c.contract_number, l.description, trim_scale(round(q.price, 4)), trim_scale(l.unit_price))
        FROM per_line q JOIN public.purchase_contract_lines l ON l.id = q.id JOIN public.purchase_contracts c ON c.id = l.contract_id
       WHERE round(q.price, 4) > l.unit_price)
    SELECT array_agg(r.remark ORDER BY r.contract_number, r.rank, r.remark) INTO _w FROM remarks r;
  END IF;
  IF _w IS NOT NULL AND _mode = 'block' THEN
    RAISE EXCEPTION 'Commande hors contrat : %', array_to_string(_w, ' ; ') USING ERRCODE = 'QG095', HINT = 'Réduisez la commande ou faites approuver un avenant au contrat.';
  END IF;
  UPDATE public.purchase_orders SET contract_warning = 'Hors contrat : ' || array_to_string(_w, ' ; ') WHERE id = _po AND contract_warning IS DISTINCT FROM 'Hors contrat : ' || array_to_string(_w, ' ; ');
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.check_po_contracts(uuid) FROM PUBLIC, anon, authenticated, service_role;
SELECT qerp_module_internal.patch_function('qerp_module_internal.procurement_submit(text,uuid)'::regprocedure, $a$  -- Une resoumission repart$a$,
  $b$  IF _doc_type = 'PO' THEN PERFORM qerp_module_internal.check_po_contracts(_doc_id); END IF;

  -- Une resoumission repart$b$);

-- ─── Alertes dans la cloche ───
DO $$
DECLARE _p record;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
    ('s.alert_missing_document_days, s.alerts_since FROM public.procurement_setting', 's.alert_missing_document_days, s.alerts_since, s.alert_contract_days, s.alert_contract_pct FROM public.procurement_setting'),
    ($a$  -- Même reste à payer que la balance$a$, $b$  contract AS (SELECT c.id, c.contract_number, c.version, c.valid_to, c.used_pct, c.supplier_name AS supplier FROM buy JOIN public.purchase_contract_usage c ON c.tenant_id = _tenant AND c.state = 'active'),
  -- Même reste à payer que la balance$b$),
    ($a$  SELECT 'ap', 'purchase-invoice-due:'$a$, $b$  SELECT 'procurement', 'purchase-contract-ending:' || id || ':' || valid_to, 'purchase_contract_ending', 'info', 'Contrat bientôt terminé : ' || contract_number,
         coalesce(supplier, 'Fournisseur') || ', fin le ' || to_char(valid_to, 'DD/MM/YYYY') || '. Renouvelez-le ou consultez d''autres fournisseurs.',
         '/procurement/transactions?tab=contracts&contract=' || id, jsonb_build_object('number', contract_number, 'supplier', coalesce(supplier, ''), 'day', valid_to)
    FROM contract, buy WHERE valid_to <= CURRENT_DATE + buy.alert_contract_days
  UNION ALL
  SELECT 'procurement', 'purchase-contract-used:' || id || ':' || version, 'purchase_contract_used', 'warning', 'Contrat presque consommé : ' || contract_number,
         coalesce(supplier, 'Fournisseur') || ' : le plafond est atteint à ' || buy.alert_contract_pct || ' % ou plus.',
         '/procurement/transactions?tab=contracts&contract=' || id, jsonb_build_object('number', contract_number, 'supplier', coalesce(supplier, ''), 'pct', buy.alert_contract_pct)
    FROM contract, buy WHERE used_pct >= buy.alert_contract_pct
  UNION ALL
  SELECT 'ap', 'purchase-invoice-due:'$b$)
  ) x(ancien, nouveau) LOOP
    PERFORM qerp_module_internal.patch_function('qerp_module_internal.purchasing_alerts(uuid)'::regprocedure, _p.ancien, _p.nouveau);
  END LOOP;
END $$;

SELECT public.install_tenant_isolation_triggers();
