-- V636 : liens, libellés, lettrage et index (audit 76, lot F, constats H6, F7, V7, J5, B6, P6, P7).

-- ─── H6 : le compte d'avances sur salaire porte le salarié, au versement comme à la retenue ───
SELECT qerp_module_internal.patch_function('public.payroll_salary_advance_pay(uuid, date, text, uuid, text)'::regprocedure,
$a$  UPDATE public.payroll_salary_advances SET status='paid',paid_at=_date,$a$,
$b$  UPDATE public.journal_lines SET employee_id=_a.employee_id
   WHERE entry_id=_entry AND account_id=public.posting_account(_tenant,'PAYROLL_ADVANCE_RECEIVABLE') AND employee_id IS NULL;
  UPDATE public.payroll_salary_advances SET status='paid',paid_at=_date,$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_posting_rows(uuid)'::regprocedure,
$a$l.employee_id),'{}'::uuid[]) AS vals$a$,
$b$l.employee_id),'{}'::uuid[]) AS vals, NULL::uuid AS eid$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_posting_rows(uuid)'::regprocedure,
$a$'Retenues et cotisations','C','{}'::uuid[]$a$,
$b$'Retenues et cotisations','C','{}'::uuid[],
        CASE WHEN public.hr_component_posting_account(_tenant,coalesce(l.definition_snapshot->>'gl_account_code',''),'PAYROLL_SOCIAL')
                  = public.posting_account(_tenant,'PAYROLL_ADVANCE_RECEIVABLE') THEN l.employee_id END$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_posting_rows(uuid)'::regprocedure,
$a$l.amount,l.label_snapshot,'Organismes sociaux','C','{}'::uuid[]$a$,
$b$l.amount,l.label_snapshot,'Organismes sociaux','C','{}'::uuid[],NULL::uuid$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_posting_rows(uuid)'::regprocedure,
$a$AS lbl,x.vals
      FROM raw x GROUP BY x.aid,x.side,x.vals$a$,
$b$AS lbl,x.vals,x.eid
      FROM raw x GROUP BY x.aid,x.side,x.vals,x.eid$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_posting_rows(uuid)'::regprocedure,
$a$g.lbl,NULL::uuid,g.vals$a$,
$b$g.lbl,g.eid,g.vals$b$);

-- Versements déjà passés (et leurs contre-passations) : seule la donnée absente est complétée.
UPDATE public.journal_lines jl SET employee_id = x.employee_id
  FROM (SELECT unnest(ARRAY[a.journal_entry_id, a.reversal_entry_id]) AS entry_id, a.employee_id, a.tenant_id FROM public.payroll_salary_advances a) x
 WHERE jl.entry_id = x.entry_id AND jl.employee_id IS NULL
   AND jl.account_id = ANY (public.gl_accounts_with_predecessors(ARRAY[public.posting_account(x.tenant_id, 'PAYROLL_ADVANCE_RECEIVABLE')]));

-- ─── F7 : avance de frais apurée = lettrée ───
ALTER TABLE public.gl_letterings ADD COLUMN expense_advance_id uuid REFERENCES public.expense_advances(id);
CREATE INDEX idx_gl_letterings_expense_advance ON public.gl_letterings (expense_advance_id) WHERE expense_advance_id IS NOT NULL;

-- Rapproche versement, imputations, restitutions et annulations d'une avance ; exact seulement, jamais d'écart.
CREATE FUNCTION qerp_module_internal.letter_expense_advance(_advance uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _a public.expense_advances%ROWTYPE; _acc uuid; _entries uuid[]; _lines uuid[]; _debit numeric; _credit numeric; _date date;
  _n integer; _code text; _id uuid; _g record;
BEGIN
  SELECT * INTO _a FROM public.expense_advances WHERE id = _advance;
  IF NOT FOUND THEN RETURN NULL; END IF;
  FOR _g IN SELECT id, code FROM public.gl_letterings WHERE expense_advance_id = _advance AND ended_on IS NULL FOR UPDATE LOOP
    UPDATE public.gl_letterings SET ended_on = CURRENT_DATE, end_reason = 'cancelled', cancel_reason = 'Avance de nouveau ouverte',
           cancelled_by = auth.uid(), cancelled_at = now() WHERE id = _g.id;
    UPDATE public.journal_lines SET lettering_code = NULL
     WHERE lettering_code = _g.code AND id IN (SELECT line_id FROM public.gl_lettering_lines WHERE lettering_id = _g.id);
  END LOOP;
  IF NOT (SELECT f.auto_lettering FROM qerp_module_internal.expense_ledger_flags(_a.tenant_id) f) THEN RETURN NULL; END IF;
  SELECT jl.account_id INTO _acc FROM public.journal_lines jl WHERE jl.entry_id = _a.journal_entry_id AND jl.debit > 0 ORDER BY jl.debit DESC LIMIT 1;
  SELECT array_agg(DISTINCT u.e) INTO _entries FROM (
    SELECT unnest(ARRAY[_a.journal_entry_id, _a.cancel_entry_id]) AS e
    UNION ALL SELECT unnest(ARRAY[m.journal_entry_id, m.reversal_entry_id]) FROM public.expense_advance_movements m WHERE m.advance_id = _advance) u
   WHERE u.e IS NOT NULL;
  IF _acc IS NULL THEN RETURN NULL; END IF;
  SELECT array_agg(l.id), COALESCE(sum(l.debit), 0), COALESCE(sum(l.credit), 0), max(e.entry_date) INTO _lines, _debit, _credit, _date
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE l.entry_id = ANY (_entries) AND l.account_id = _acc AND l.lettering_code IS NULL AND e.tenant_id = _a.tenant_id AND e.status IN ('posted', 'reversed');
  IF _credit = 0 OR _debit <> _credit THEN RETURN NULL; END IF;
  INSERT INTO public.ar_lettering_counters (tenant_id) VALUES (_a.tenant_id) ON CONFLICT DO NOTHING;
  UPDATE public.ar_lettering_counters SET next_number = next_number + 1 WHERE tenant_id = _a.tenant_id RETURNING next_number - 1 INTO _n;
  _code := public.lettering_code_of(_n);
  INSERT INTO public.gl_letterings (tenant_id, account_id, code, kind, source, lettered_on, debit_total, credit_total, note, created_by, expense_advance_id)
  VALUES (_a.tenant_id, _acc, _code, 'full', 'expense_auto', _date, _debit, _credit, 'Avance de frais ' || _a.advance_number || ' apurée', auth.uid(), _advance)
  RETURNING id INTO _id;
  INSERT INTO public.gl_lettering_lines (lettering_id, line_id, tenant_id) SELECT _id, x, _a.tenant_id FROM unnest(_lines) x;
  UPDATE public.journal_lines SET lettering_code = _code WHERE id = ANY (_lines);
  RETURN _code;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.letter_expense_advance(uuid) FROM PUBLIC;

CREATE FUNCTION qerp_module_internal.on_expense_advance_lettering() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF TG_TABLE_NAME = 'expense_advances' THEN PERFORM qerp_module_internal.letter_expense_advance(NEW.id);
  ELSE PERFORM qerp_module_internal.letter_expense_advance(NEW.advance_id); END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.on_expense_advance_lettering() FROM PUBLIC;
CREATE TRIGGER trg_zz_expense_advance_lettering AFTER UPDATE OF cancel_entry_id ON public.expense_advances
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.on_expense_advance_lettering();
CREATE TRIGGER trg_zz_expense_advance_movement_lettering AFTER INSERT OR UPDATE OF reversed_at, reversal_entry_id ON public.expense_advance_movements
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.on_expense_advance_lettering();

-- ─── P6 : libellé lisible ───
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()'::regprocedure,
$a$              WHEN 'production_receipt' THEN 'Entrée en stock — production'$a$,
$b$              WHEN 'production_receipt' THEN 'Entrée en stock — production'
              WHEN 'production_receipt_return' THEN 'Sortie de stock — entrée de production annulée'$b$);

-- ─── P7 : écritures d'un ordre de fabrication ───
CREATE FUNCTION public.production_order_entries(_order uuid)
RETURNS TABLE(entry_id uuid, piece_number text, entry_date date, description text, status text, amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
/* company_module_guard : lecture filtrée par company_module_active('Production') ci-dessous ; module inactif = aucune ligne */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('Production') THEN RETURN; END IF;
  -- Coûts de production : droit de clôture de la production ou contrôle du grand livre.
  IF NOT (COALESCE(public.has_permission(auth.uid(), 'production.close'), false)
       OR COALESCE(public.has_permission(auth.uid(), 'accounting.controls'), false)) THEN RETURN; END IF;
  RETURN QUERY
    SELECT e.id, e.piece_number::text, e.entry_date, e.description::text, e.status::text,
           (SELECT COALESCE(sum(l.debit), 0) FROM public.journal_lines l WHERE l.entry_id = e.id)
      FROM public.journal_entries e
     WHERE e.tenant_id = _tenant AND e.id IN (
       SELECT s.journal_entry_id FROM public.production_order_movements m JOIN public.stock_movements s ON s.id = m.stock_movement_id
        WHERE m.order_id = _order AND m.tenant_id = _tenant AND s.journal_entry_id IS NOT NULL
       UNION SELECT o.close_entry_id FROM public.production_orders o WHERE o.id = _order AND o.tenant_id = _tenant AND o.close_entry_id IS NOT NULL)
     ORDER BY e.entry_date, e.piece_number;
END $function$;
REVOKE ALL ON FUNCTION public.production_order_entries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_order_entries(uuid) TO authenticated;

-- ─── H6, F7, V7, J5, B6 : index des clés étrangères lues par les listes, les annulations et les liens d'écriture ───
CREATE INDEX IF NOT EXISTS idx_budget_forecast_lines_analytic_value_id ON public.budget_forecast_lines (analytic_value_id);
CREATE INDEX IF NOT EXISTS idx_budget_lines_analytic_value_id ON public.budget_lines (analytic_value_id);
CREATE INDEX IF NOT EXISTS idx_budgets_scenario ON public.budgets (tenant_id, scenario);
CREATE INDEX IF NOT EXISTS idx_customer_return_lines_item_id ON public.customer_return_lines (item_id);
CREATE INDEX IF NOT EXISTS idx_customer_returns_credit_note_id ON public.customer_returns (credit_note_id);
CREATE INDEX IF NOT EXISTS idx_customer_returns_customer_id ON public.customer_returns (customer_id);
CREATE INDEX IF NOT EXISTS idx_delivery_notes_ar_invoice_id ON public.delivery_notes (ar_invoice_id);
CREATE INDEX IF NOT EXISTS idx_delivery_notes_customer_id ON public.delivery_notes (customer_id);
CREATE INDEX IF NOT EXISTS idx_dn_lines_item_id ON public.dn_lines (item_id);
CREATE INDEX IF NOT EXISTS idx_expense_advance_movements_advance_id ON public.expense_advance_movements (advance_id);
CREATE INDEX IF NOT EXISTS idx_expense_advance_movements_journal_entry_id ON public.expense_advance_movements (journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_expense_advance_movements_report_id ON public.expense_advance_movements (report_id);
CREATE INDEX IF NOT EXISTS idx_expense_advance_movements_reversal_entry_id ON public.expense_advance_movements (reversal_entry_id);
CREATE INDEX IF NOT EXISTS idx_expense_advances_bank_account_id ON public.expense_advances (bank_account_id);
CREATE INDEX IF NOT EXISTS idx_expense_advances_cancel_entry_id ON public.expense_advances (cancel_entry_id);
CREATE INDEX IF NOT EXISTS idx_expense_advances_employee_id ON public.expense_advances (employee_id);
CREATE INDEX IF NOT EXISTS idx_expense_advances_journal_entry_id ON public.expense_advances (journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_expense_cancellations_original_entry_id ON public.expense_cancellations (original_entry_id);
CREATE INDEX IF NOT EXISTS idx_expense_lines_category_id ON public.expense_lines (category_id);
CREATE INDEX IF NOT EXISTS idx_expense_lines_project_id ON public.expense_lines (project_id);
CREATE INDEX IF NOT EXISTS idx_expense_report_approvals_report_id ON public.expense_report_approvals (report_id);
CREATE INDEX IF NOT EXISTS idx_expense_reports_bank_account_id ON public.expense_reports (bank_account_id);
CREATE INDEX IF NOT EXISTS idx_expense_reports_employee_id ON public.expense_reports (employee_id);
CREATE INDEX IF NOT EXISTS idx_expense_reports_journal_entry_id ON public.expense_reports (journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_expense_reports_payment_journal_entry_id ON public.expense_reports (payment_journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_hr_time_requests_payroll_run_id ON public.hr_time_requests (payroll_run_id);
CREATE INDEX IF NOT EXISTS idx_hr_time_requests_variable_id ON public.hr_time_requests (variable_id);
CREATE INDEX IF NOT EXISTS idx_payroll_component_lines_component_id ON public.payroll_component_lines (component_id);
CREATE INDEX IF NOT EXISTS idx_payroll_component_lines_employee_id ON public.payroll_component_lines (employee_id);
CREATE INDEX IF NOT EXISTS idx_payroll_declaration_payments_bank_transaction_id ON public.payroll_declaration_payments (bank_transaction_id);
CREATE INDEX IF NOT EXISTS idx_payroll_declaration_payments_cancel_transaction_id ON public.payroll_declaration_payments (cancel_transaction_id);
CREATE INDEX IF NOT EXISTS idx_payroll_payment_batches_run_id ON public.payroll_payment_batches (run_id);
CREATE INDEX IF NOT EXISTS idx_payroll_payment_lines_bank_transaction_id ON public.payroll_payment_lines (bank_transaction_id);
CREATE INDEX IF NOT EXISTS idx_payroll_payment_lines_cancel_entry_id ON public.payroll_payment_lines (cancel_entry_id);
CREATE INDEX IF NOT EXISTS idx_payroll_payment_lines_cancel_transaction_id ON public.payroll_payment_lines (cancel_transaction_id);
CREATE INDEX IF NOT EXISTS idx_payroll_payment_lines_journal_entry_id ON public.payroll_payment_lines (journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_payroll_run_variables_component_id ON public.payroll_run_variables (component_id);
CREATE INDEX IF NOT EXISTS idx_payroll_run_variables_employee_id ON public.payroll_run_variables (employee_id);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_journal_entry_id ON public.payroll_runs (journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_regularizes_run_id ON public.payroll_runs (regularizes_run_id);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_reversal_entry_id ON public.payroll_runs (reversal_entry_id);
CREATE INDEX IF NOT EXISTS idx_payroll_salary_advance_recoveries_run_id ON public.payroll_salary_advance_recoveries (run_id);
CREATE INDEX IF NOT EXISTS idx_payroll_salary_advances_journal_entry_id ON public.payroll_salary_advances (journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_project_costs_project_id ON public.project_costs (project_id);
CREATE INDEX IF NOT EXISTS idx_projects_customer_id ON public.projects (customer_id);
CREATE INDEX IF NOT EXISTS idx_quotations_customer_id ON public.quotations (customer_id);
CREATE INDEX IF NOT EXISTS idx_quote_lines_item_id ON public.quote_lines (item_id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_quotation_id ON public.sales_orders (quotation_id);

SELECT public.install_tenant_isolation_triggers();
