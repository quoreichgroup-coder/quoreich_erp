-- V240 : supplier aged balance at a given date (BL-PRC-09, GAP-006).
-- The ap_aging_view view (V9) gives each invoice's balance only for today. It also counts invoices that are
-- not yet approved, which create no payable.
-- ap_aging_at(date) gives the balance at the requested date:
--   approved invoices dated on or before that day, minus the settlements, credit notes and advances dated
--   on or before that day (payments rows ap_payment / ap_credit / ap_advance, reversals included);
--   plus any credit-note surplus not yet allocated at that date, as a negative amount (it sits as a debit on 401).
-- ap_payable_ledger_at(date) gives the credit balance of the "Supplier account" role accounts (default and account
-- sets) at the same date, so the screen can show the subledger / ledger difference.
-- Both functions are SECURITY INVOKER: RLS limits them to the caller's company.
-- The ageing ranges are not fixed here: the function returns the days overdue and the screen chooses the ranges.

CREATE FUNCTION public.ap_aging_at(_as_of date DEFAULT CURRENT_DATE)
RETURNS TABLE (
  kind text, document_id uuid, document_number text, supplier_id uuid, supplier_name text,
  document_date date, due_date date, total numeric, settled numeric, outstanding numeric,
  days_overdue integer, currency text, fx_total numeric
)
LANGUAGE sql STABLE SET search_path = public AS $$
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
   WHERE i.approval_status = 'approved' AND i.invoice_date <= _as_of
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
$$;

CREATE FUNCTION public.ap_payable_ledger_at(_as_of date DEFAULT CURRENT_DATE)
RETURNS numeric
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(sum(l.credit - l.debit), 0)
    FROM public.journal_lines l
    JOIN public.journal_entries je ON je.id = l.entry_id
   WHERE je.tenant_id = public.get_user_tenant_id(auth.uid())
     AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of
     AND l.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))
$$;

REVOKE ALL ON FUNCTION public.ap_aging_at(date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ap_payable_ledger_at(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ap_aging_at(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ap_payable_ledger_at(date) TO authenticated;
