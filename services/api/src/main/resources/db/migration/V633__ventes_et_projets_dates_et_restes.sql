-- V633 : Ventes et Projets (audit 76, lot D, constats V1 à V6, J2, J4).
-- V1 : la clôture des Ventes protège la date et les montants d'une pièce, pas sa suite (livraison, facture, statut).
-- V2, V5, V6 : « livré non facturé » exact à une date passée ; livraison entièrement créditée de nouveau facturable (E10).
-- V3 : pas de retour à une date future. V4 (E10) : retour facturé sans avoir signalé à la clôture.
-- J2 : le réalisé d'un projet compte les écritures en attente de transfert, comme le Budget. J4 : annulation refusée si une sous-section est imputée.

-- ─── V1 ───

CREATE OR REPLACE FUNCTION public.enforce_sales_period_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _date date; _check boolean := (TG_OP = 'INSERT');
BEGIN
  -- Chaque table dans sa propre branche : PL/pgSQL prépare une expression d'un seul bloc (V30).
  IF TG_TABLE_NAME = 'quotations' THEN
    _date := NEW.quote_date;
    IF TG_OP = 'UPDATE' THEN _check := (NEW.quote_date, NEW.total, NEW.tax_amount) IS DISTINCT FROM (OLD.quote_date, OLD.total, OLD.tax_amount); END IF;
  ELSIF TG_TABLE_NAME = 'sales_orders' THEN
    _date := NEW.order_date;
    IF TG_OP = 'UPDATE' THEN _check := (NEW.order_date, NEW.total, NEW.tax_amount) IS DISTINCT FROM (OLD.order_date, OLD.total, OLD.tax_amount); END IF;
  ELSIF TG_TABLE_NAME = 'delivery_notes' THEN
    _date := NEW.delivery_date;
    -- La validation sort le stock à la date de livraison ; le lien vers la facture ne change rien à la période.
    IF TG_OP = 'UPDATE' THEN
      _check := NEW.delivery_date IS DISTINCT FROM OLD.delivery_date OR (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed');
    END IF;
  END IF;
  IF _check THEN PERFORM public.assert_fiscal_period_open(NEW.tenant_id, _date, 'SALES'); END IF;
  RETURN NEW;
END $function$;

-- ─── V6 : la livraison entièrement créditée redevient facturable ───

CREATE FUNCTION qerp_module_internal.ar_invoice_fully_credited(_invoice uuid, _as_of date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT COALESCE((SELECT i.total > 0 AND COALESCE((SELECT sum(c.total) FROM public.ar_credit_notes c
                                                     WHERE c.invoice_id = i.id AND (_as_of IS NULL OR c.credit_date <= _as_of)), 0) >= i.total
                     FROM public.ar_invoices i WHERE i.id = _invoice), false)
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.ar_invoice_fully_credited(uuid, date) FROM PUBLIC, anon, authenticated, service_role;

-- Une livraison entièrement retournée n'a plus rien à facturer : elle garde sa facture.
CREATE FUNCTION public.release_delivery_on_full_credit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF qerp_module_internal.ar_invoice_fully_credited(NEW.invoice_id, NULL) THEN
    UPDATE public.delivery_notes d SET ar_invoice_id = NULL
     WHERE d.ar_invoice_id = NEW.invoice_id AND d.status = 'completed'
       AND EXISTS (SELECT 1 FROM public.dn_lines l WHERE l.dn_id = d.id AND l.quantity > l.quantity_returned);
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.release_delivery_on_full_credit() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER trg_release_delivery_on_full_credit AFTER UPDATE OF total ON public.ar_credit_notes
  FOR EACH ROW EXECUTE FUNCTION public.release_delivery_on_full_credit();

UPDATE public.delivery_notes d SET ar_invoice_id = NULL
 WHERE d.ar_invoice_id IS NOT NULL AND d.status = 'completed' AND qerp_module_internal.ar_invoice_fully_credited(d.ar_invoice_id, NULL)
   AND EXISTS (SELECT 1 FROM public.dn_lines l WHERE l.dn_id = d.id AND l.quantity > l.quantity_returned);

-- ─── V5 : le brouillon tiré d'une livraison reprend toute la livraison ───

SELECT qerp_module_internal.patch_function('public.guard_ar_invoice_lines()'::regprocedure,
$a$  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT status$a$, $b$  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    -- Suppression du brouillon entier : la facture n'existe déjà plus, _status est NULL.
    IF _status = 'draft' AND OLD.dn_line_id IS NOT NULL
       AND (TG_OP = 'DELETE' OR NEW.quantity < OLD.quantity OR NEW.dn_line_id IS DISTINCT FROM OLD.dn_line_id) THEN
      RAISE EXCEPTION 'Cette ligne vient d''une livraison : elle ne se retire pas et ne se réduit pas. Enregistrer un retour, ou supprimer le brouillon'
        USING ERRCODE = 'QG009';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT status$b$);

-- ─── V2 et V6 : l'état à une date passée ne dépend que des pièces datées jusque-là ───

CREATE OR REPLACE FUNCTION public.sales_delivered_not_invoiced(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(dn_id uuid, dn_number text, delivery_date date, customer_id uuid, customer_name text, so_number text, quantity numeric, amount numeric, invoice_id uuid, invoice_number text, invoice_status text)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT d.id, d.dn_number, d.delivery_date, d.customer_id, c.name, so.so_number,
         l.quantity, l.amount, i.id, i.invoice_number, i.status
    FROM public.delivery_notes d
    JOIN public.customers c ON c.id = d.customer_id
    LEFT JOIN public.sales_orders so ON so.id = d.so_id
    LEFT JOIN public.ar_invoices i ON i.id = d.ar_invoice_id
    CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(r.rest), 0) AS quantity,
             COALESCE(SUM(round(r.rest * r.unit_price * (1 - COALESCE(r.discount_pct, 0) / 100), 2)), 0) AS amount
        FROM (SELECT x.unit_price, x.discount_pct, x.quantity - COALESCE((
                       SELECT sum(rl.quantity) FROM public.customer_return_lines rl JOIN public.customer_returns cr ON cr.id = rl.return_id
                        WHERE rl.dn_line_id = x.id AND cr.return_date <= _as_of), 0) AS rest
                FROM public.dn_lines x WHERE x.dn_id = d.id) r) l
   WHERE d.tenant_id = public.get_user_tenant_id(auth.uid())
     AND d.status = 'completed' AND d.delivery_date <= _as_of
     AND l.quantity > 0
     -- La livraison peut avoir eu une première facture, créditée depuis.
     AND NOT EXISTS (
       SELECT 1 FROM public.ar_invoices v
        WHERE (v.id = d.ar_invoice_id OR v.dn_id = d.id) AND v.tenant_id = d.tenant_id
          AND v.status NOT IN ('draft', 'cancelled') AND v.invoice_date <= _as_of
          AND NOT (v.total > 0 AND COALESCE((SELECT sum(cn.total) FROM public.ar_credit_notes cn
                                              WHERE cn.invoice_id = v.id AND cn.credit_date <= _as_of), 0) >= v.total))
   ORDER BY d.delivery_date, d.dn_number
$function$;
CREATE INDEX IF NOT EXISTS customer_return_lines_dn_line_idx ON public.customer_return_lines (dn_line_id);
CREATE INDEX IF NOT EXISTS ar_invoices_dn_idx ON public.ar_invoices (dn_id) WHERE dn_id IS NOT NULL;

-- ─── V3 ───

-- Une livraison elle-même datée du futur garde la possibilité d'un retour le même jour.
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_customer_return(uuid, text, date, jsonb, boolean)'::regprocedure,
$a$  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array'$a$, $b$  IF _date > greatest(CURRENT_DATE, _dn.delivery_date) THEN
    RAISE EXCEPTION 'Le retour ne peut pas porter une date future (%)', to_char(_date, 'DD/MM/YYYY') USING ERRCODE = 'QG013';
  END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array'$b$);

-- ─── V4 : retours d'une livraison facturée, sans avoir à la date ───

CREATE FUNCTION public.sales_returns_without_credit(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(return_id uuid, return_number text, return_date date, dn_number text, customer_name text, invoice_number text, amount numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT r.id, r.return_number, r.return_date, d.dn_number, c.name, i.invoice_number,
         (SELECT COALESCE(sum(round(rl.quantity * rl.unit_price * (1 - COALESCE(dl.discount_pct, 0) / 100), 2)), 0)
            FROM public.customer_return_lines rl JOIN public.dn_lines dl ON dl.id = rl.dn_line_id WHERE rl.return_id = r.id)
    FROM public.customer_returns r
    JOIN public.delivery_notes d ON d.id = r.dn_id
    JOIN public.customers c ON c.id = r.customer_id
    JOIN public.ar_invoices i ON i.id = d.ar_invoice_id AND i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= _as_of
    LEFT JOIN public.ar_credit_notes cn ON cn.id = r.credit_note_id
   WHERE r.tenant_id = public.get_user_tenant_id(auth.uid()) AND r.return_date <= _as_of AND NOT r.deducted_from_invoice
     AND (cn.id IS NULL OR cn.credit_date > _as_of)
     -- Une facture déjà créditée en entier n'a plus d'avoir à recevoir.
     AND NOT (i.total > 0 AND COALESCE((SELECT sum(x.total) FROM public.ar_credit_notes x WHERE x.invoice_id = i.id AND x.credit_date <= _as_of), 0) >= i.total)
   ORDER BY r.return_date, r.return_number
$function$;
REVOKE ALL ON FUNCTION public.sales_returns_without_credit(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_returns_without_credit(date) TO authenticated;

SELECT qerp_module_internal.patch_function(p.oid::regprocedure,
$a$   WHERE m.mode <> 'off' AND NOT ('RECON_SALES' = ANY (s.disabled_checks))
$a$, $b$   WHERE m.mode <> 'off' AND NOT ('RECON_SALES' = ANY (s.disabled_checks))
  UNION ALL
  SELECT 'SALES_RETURNS', 'Ventes : retours facturés sans avoir', v.amount, 0::numeric, v.amount, m.mode,
         format('%s retour(s) d''une livraison facturée sans avoir à cette date : le stock est rentré, le client doit encore la facture entière. Émettre l''avoir dans Ventes → Transactions → Retours.', v.n)
    FROM (SELECT COALESCE(SUM(x.amount), 0) AS amount, count(*) AS n FROM public.sales_returns_without_credit(_as_of) x) v,
         (SELECT COALESCE((SELECT st.uninvoiced_delivery_control FROM public.sales_settings st
                            WHERE st.tenant_id = public.get_user_tenant_id(auth.uid())), 'info') AS mode) m,
         public.gl_control_setting() s
   WHERE v.n > 0 AND m.mode <> 'off' AND NOT ('RECON_SALES' = ANY (s.disabled_checks))
$b$) FROM pg_proc p WHERE p.proname = 'gl_subledger_reconciliation' AND p.prosrc LIKE '%sales_delivered_not_invoiced%';

-- ─── J2 ───

SELECT qerp_module_internal.patch_function('public.project_financials(date, date)'::regprocedure,
  'e.status IN (''posted'', ''reversed'')', 'e.status IN (''posted'', ''reversed'', ''pending'')');

DROP FUNCTION public.project_ledger(uuid, date, date);
CREATE FUNCTION public.project_ledger(_project uuid, _from date DEFAULT NULL::date, _to date DEFAULT NULL::date)
 RETURNS TABLE(entry_id uuid, piece_number text, entry_date date, journal_code text, source text, account_code text, account_name text, account_type text,
               description text, debit numeric, credit numeric, entry_status text)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT e.id, e.piece_number, e.entry_date, e.journal_code, e.source, g.code, g.name, g.account_type, COALESCE(l.description, e.description), l.debit, l.credit, e.status
    FROM public.projects pr
    JOIN public.journal_line_analytics a ON a.value_id = ANY (public.analytic_value_scope(pr.analytic_value_id))
    JOIN public.journal_lines l ON l.id = a.line_id
    JOIN public.journal_entries e ON e.id = l.entry_id AND e.status IN ('posted', 'reversed', 'pending') AND e.source <> 'year_end_result'
    JOIN public.gl_accounts g ON g.id = l.account_id
   WHERE pr.id = _project AND pr.tenant_id = public.get_user_tenant_id(auth.uid())
     AND (_from IS NULL OR e.entry_date >= _from) AND (_to IS NULL OR e.entry_date <= _to)
   ORDER BY e.entry_date DESC, e.piece_number DESC
$function$;
REVOKE ALL ON FUNCTION public.project_ledger(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_ledger(uuid, date, date) TO authenticated;

-- ─── J4 ───

SELECT qerp_module_internal.patch_function('qerp_module_internal.project_set_status(uuid, text, text)'::regprocedure,
  'WHERE a.value_id = _p.analytic_value_id)', 'WHERE a.value_id = ANY (qerp_module_internal.analytic_value_scope(_p.analytic_value_id)))');
