-- V600 : vitesse de lecture de tous les modules (suite de V534, qui ne couvrait que le grand livre).
-- 1. Règles d'accès évaluées une fois par requête, au lieu d'une fois par ligne. Les appels réécrits ne dépendent d'aucune
--    colonne : société de l'utilisateur, droit ou rôle écrit en toutes lettres. Les lignes visibles et les droits ne changent pas.
--    Mesuré sur 100 000 lignes : une page de factures ou de mouvements de stock passe de 0,53 s à 0,03 s.
-- 2. Index sur les liens relus à chaque pièce : lignes d'un document, règlements d'une facture, pièces d'un tiers.
DO $$
DECLARE
  _p record; _q text; _c text;
  _appel constant text := '((?:public\.)?(?:get_user_tenant_id\(auth\.uid\(\)\)|has_[a-z_]+\(auth\.uid\(\), ''[a-z0-9_.]+''::(?:text|app_role)\)|is_tenant_admin\(\)|tenant_has_any_role\(ARRAY\[''[a-z0-9_]+''::text(?:, ''[a-z0-9_]+''::text)*\]\)))';
BEGIN
  FOR _p IN
    SELECT p.tablename, p.policyname, p.qual, p.with_check FROM pg_policies p
     WHERE p.schemaname = 'public' AND coalesce(p.qual, '') || coalesce(p.with_check, '') ~ _appel
     ORDER BY p.tablename, p.policyname
  LOOP
    -- Un appel déjà enveloppé est d'abord remis à nu : la réécriture peut être rejouée sans empiler les SELECT.
    _q := regexp_replace(regexp_replace(_p.qual, '\( SELECT ' || _appel || ' AS [a-z_]+\)', '\1', 'g'), _appel, '(SELECT \1)', 'g');
    _c := regexp_replace(regexp_replace(_p.with_check, '\( SELECT ' || _appel || ' AS [a-z_]+\)', '\1', 'g'), _appel, '(SELECT \1)', 'g');
    IF _q IS NOT NULL AND _c IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)', _p.policyname, _p.tablename, _q, _c);
    ELSIF _q IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', _p.policyname, _p.tablename, _q);
    ELSIF _c IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)', _p.policyname, _p.tablename, _c);
    END IF;
  END LOOP;
END $$;

-- Règlements : relus à chaque règlement, avoir ou annulation d'une facture.
CREATE INDEX IF NOT EXISTS idx_payments_ar_invoice ON public.payments (ar_invoice_id) WHERE ar_invoice_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_ap_invoice ON public.payments (ap_invoice_id) WHERE ap_invoice_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_tenant_date ON public.payments (tenant_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_bank_transactions_payment ON public.bank_transactions (payment_id) WHERE payment_id IS NOT NULL;
-- Lignes d'un document.
CREATE INDEX IF NOT EXISTS idx_quote_lines_quotation ON public.quote_lines (quotation_id);
CREATE INDEX IF NOT EXISTS idx_requisition_lines_requisition ON public.requisition_lines (requisition_id);
CREATE INDEX IF NOT EXISTS idx_inventory_count_lines_count ON public.inventory_count_lines (count_id);
CREATE INDEX IF NOT EXISTS idx_po_lines_po ON public.po_lines (po_id);
CREATE INDEX IF NOT EXISTS idx_gr_lines_gr ON public.gr_lines (gr_id);
CREATE INDEX IF NOT EXISTS idx_gr_lines_po_line ON public.gr_lines (po_line_id);
CREATE INDEX IF NOT EXISTS idx_so_lines_so ON public.so_lines (so_id);
CREATE INDEX IF NOT EXISTS idx_dn_lines_dn ON public.dn_lines (dn_id);
CREATE INDEX IF NOT EXISTS idx_dn_lines_so_line ON public.dn_lines (so_line_id);
CREATE INDEX IF NOT EXISTS idx_expense_lines_report ON public.expense_lines (report_id);
CREATE INDEX IF NOT EXISTS idx_payroll_lines_employee ON public.payroll_lines (employee_id);
-- Document d'origine et tiers.
CREATE INDEX IF NOT EXISTS idx_goods_receipts_po ON public.goods_receipts (po_id);
CREATE INDEX IF NOT EXISTS idx_delivery_notes_so ON public.delivery_notes (so_id);
CREATE INDEX IF NOT EXISTS idx_ar_invoices_customer ON public.ar_invoices (customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_customer ON public.sales_orders (customer_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier ON public.purchase_orders (supplier_id);
CREATE INDEX IF NOT EXISTS idx_customers_tenant ON public.customers (tenant_id);
-- Stocks : articles des lignes en attente, couches d'un article.
CREATE INDEX IF NOT EXISTS idx_po_lines_item ON public.po_lines (item_id);
CREATE INDEX IF NOT EXISTS idx_so_lines_item ON public.so_lines (item_id);
CREATE INDEX IF NOT EXISTS idx_stock_valuation_layers_item ON public.stock_valuation_layers (item_id, warehouse_id);

-- Totaux du tableau de bord et du cockpit : additionnés par la base, sur toutes les pièces que l'appelant peut lire.
-- Le navigateur les additionnait lui-même, et Supabase coupe une lecture à 1 000 lignes sans erreur.
CREATE OR REPLACE FUNCTION public.pilotage_totals() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'ar', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT status, CASE WHEN status <> 'paid' THEN due_date END AS due_date, sum(total) AS total, sum(amount_paid) AS amount_paid, count(*) AS count
      FROM ar_invoices GROUP BY 1, 2 ORDER BY 1, 2) x),
    'ap', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT status, CASE WHEN status <> 'paid' THEN due_date END AS due_date, sum(total) AS total, sum(amount_paid) AS amount_paid, count(*) AS count
      FROM ap_invoices GROUP BY 1, 2 ORDER BY 1, 2) x),
    'payments', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT payment_type, date_trunc('month', payment_date)::date AS payment_date, sum(amount) AS amount
      FROM payments GROUP BY 1, 2 ORDER BY 2, 1) x));
$$;
REVOKE EXECUTE ON FUNCTION public.pilotage_totals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pilotage_totals() TO authenticated;
