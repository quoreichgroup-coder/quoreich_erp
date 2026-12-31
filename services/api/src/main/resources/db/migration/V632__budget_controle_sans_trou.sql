-- V632 : le contrôle budgétaire ne laisse plus passer de dépense (audit 76, lot C, constats B1 à B5).
-- B1 : une facture sans commande et une note de frais réservent leur montant dès la soumission.
-- B2 : la facture se contrôle à sa date comptable, celle que suivra le réalisé.
-- B3 (E7) : un budget ne se clôture qu'après l'exercice.
-- B4 (E8) : dépense sur un compte sans ligne de budget : ignorer, avertir (défaut) ou bloquer.
-- B5 : le détail d'une ligne donne toutes ses écritures.

ALTER TABLE public.budget_settings ADD COLUMN no_budget_action text NOT NULL DEFAULT 'warn'
  CONSTRAINT budget_settings_no_budget_action_check CHECK (no_budget_action IN ('ignore', 'warn', 'block'));
COMMENT ON COLUMN public.budget_settings.no_budget_action IS
  'Dépense sur un compte qui n''a aucune ligne au budget de contrôle : ignore, warn ou block. Sans effet quand control_mode = off.';

CREATE OR REPLACE FUNCTION public.budget_setting(_tenant uuid)
 RETURNS public.budget_settings LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT s FROM public.budget_settings s WHERE s.tenant_id = _tenant),
                  ROW(_tenant, 'off', 'year', now(), true, true, true, 90, false, 0, 'prudent', 'even', ARRAY['expense', 'revenue'], false, 'warn')::public.budget_settings)
$function$;

-- ─── B1 : factures sans commande et notes de frais réservées entre la soumission et l'écriture ───

-- La date comptable d'une facture non approuvée peut encore glisser au premier jour ouvert : même règle que l'approbation.
CREATE FUNCTION qerp_module_internal.budget_unposted_expenses(_tenant uuid, _code text, _from date, _to date, _value uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH scope AS (SELECT (SELECT qerp_module_internal.gl_account_scope(_tenant, _code))::uuid[] AS ids),
  inv AS MATERIALIZED (
    SELECT i.id, i.subtotal, public.posting_account_for(_tenant, 'PURCHASES', public.supplier_account_set(i.supplier_id)) AS purchases,
           EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = i.id) AS has_lines
      FROM public.ap_invoices i
     WHERE i.tenant_id = _tenant AND i.approval_status = 'submitted' AND i.po_id IS NULL AND i.opening_batch_id IS NULL
       AND public.ap_first_open_date(_tenant, COALESCE(i.posting_date, i.invoice_date)) BETWEEN _from AND _to)
  SELECT COALESCE((SELECT sum(l.net_amount) FROM inv JOIN public.ap_invoice_lines l ON l.invoice_id = inv.id, scope
                    WHERE COALESCE(l.expense_account_id, inv.purchases) = ANY (scope.ids)
                      AND (_value IS NULL OR public.line_effective_analytics('AP', l.id) && public.analytic_value_scope(_value))), 0)
       + COALESCE((SELECT sum(CASE WHEN _value IS NULL THEN inv.subtotal ELSE public.document_amount_in_scope('AP', inv.id, _value) END) FROM inv, scope
                    WHERE NOT inv.has_lines AND inv.purchases = ANY (scope.ids)), 0)
       + COALESCE((SELECT sum(l.net_amount) FROM scope, public.expense_reports r
                     JOIN public.expense_lines l ON l.report_id = r.id JOIN public.expense_categories c ON c.id = l.category_id
                     LEFT JOIN public.projects p ON p.id = l.project_id
                    WHERE r.tenant_id = _tenant AND r.status IN ('submitted', 'approved') AND (public.budget_setting(_tenant)).control_expense_reports
                      AND COALESCE(r.period_end, r.submission_date, CURRENT_DATE) BETWEEN _from AND _to
                      AND c.gl_account_id = ANY (scope.ids)
                      AND (_value IS NULL OR p.analytic_value_id = ANY (public.analytic_value_scope(_value)))), 0)
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.budget_unposted_expenses(uuid, text, date, date, uuid) FROM PUBLIC, anon, authenticated, service_role;

SELECT qerp_module_internal.patch_function('public.budget_precommitted(uuid, text, date, date, uuid, uuid)'::regprocedure,
$a$                    WHERE g.id = public.posting_account_for(_tenant, 'PURCHASES', public.supplier_account_set(po.supplier_id)) AND g.id = ANY ((SELECT qerp_module_internal.gl_account_scope(_tenant, _code))::uuid[]))), 0)
$a$, $b$                    WHERE g.id = public.posting_account_for(_tenant, 'PURCHASES', public.supplier_account_set(po.supplier_id)) AND g.id = ANY ((SELECT qerp_module_internal.gl_account_scope(_tenant, _code))::uuid[]))), 0)
  + qerp_module_internal.budget_unposted_expenses(_tenant, _code, _from, _to, _value)
$b$);

-- ─── B4 : compte sans ligne de budget ───

-- NULL : tout est couvert, ou le réglage est « ignorer ». Une ligne par section suffit à couvrir le compte.
CREATE FUNCTION qerp_module_internal.budget_missing_notice(_tenant uuid, _accounts uuid[], _date date) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _s public.budget_settings := public.budget_setting(_tenant); _y text := public.budget_year_of(_tenant, _date); _codes text;
BEGIN
  IF _s.no_budget_action = 'ignore' THEN RETURN NULL; END IF;
  SELECT string_agg(g.code, ', ' ORDER BY g.code) INTO _codes FROM public.gl_accounts g
   WHERE g.tenant_id = _tenant AND g.id = ANY (_accounts) AND g.account_type = 'expense' AND g.account_type = ANY (_s.budgetable_types)
     AND NOT EXISTS (
       SELECT 1 FROM public.budget_lines l JOIN public.budgets b ON b.id = l.budget_id AND b.is_control AND b.status = 'approved' AND b.fiscal_year = _y
         JOIN public.gl_accounts bg ON bg.id = l.gl_account_id
        WHERE b.tenant_id = _tenant AND bg.code = ANY ((SELECT qerp_module_internal.gl_account_ancestor_codes(_tenant, g.id))::text[])
          AND (_s.control_level = 'year' OR length(l.period) = 4 OR l.period = to_char(_date, 'YYYY-MM')));
  IF _codes IS NULL THEN RETURN NULL; END IF;
  RETURN format('Aucune ligne au budget %s pour le compte %s', _y, _codes);
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.budget_missing_notice(uuid, uuid[], date) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION qerp_module_internal.budget_refuse_missing(_tenant uuid, _notice text, _authorised boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF _notice IS NOT NULL AND NOT COALESCE(_authorised, false) AND (public.budget_setting(_tenant)).no_budget_action = 'block' THEN
    RAISE EXCEPTION '%', _notice USING ERRCODE = 'QG024',
      HINT = 'Ajouter le compte au budget, ou faire autoriser le dépassement (droit « Autoriser un dépassement de budget »).';
  END IF;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.budget_refuse_missing(uuid, text, boolean) FROM PUBLIC, anon, authenticated, service_role;

DO $do$
DECLARE _f regprocedure; _total text; _call text; _anchor text;
BEGIN
  FOR _f, _total, _call, _anchor IN VALUES
    ('public.check_budget_on_po()'::regprocedure, 'total', 'ARRAY[_acc], NEW.order_date', '  IF _acc IS NULL THEN RETURN NEW; END IF;'),
    ('public.check_budget_on_pr()', 'estimated_total', 'ARRAY[_acc], NEW.request_date', '  IF _acc IS NULL THEN RETURN NEW; END IF;'),
    ('public.check_budget_on_ap_invoice()', 'subtotal',
     '(SELECT array_agg(COALESCE(l.expense_account_id, _purchases)) FROM public.ap_invoice_lines l WHERE l.invoice_id = NEW.id AND l.net_amount > 0)'
       || ' || CASE WHEN _lines THEN NULL ELSE _purchases END, _date',
     '  _v := public.document_all_values(''AP'', NEW.id);'),
    ('public.check_budget_on_expense_report()', 'subtotal',
     '(SELECT array_agg(c.gl_account_id) FROM public.expense_lines l JOIN public.expense_categories c ON c.id = l.category_id WHERE l.report_id = NEW.id AND l.net_amount > 0), _d',
     E'     OR NEW.status <> ''submitted'' OR OLD.status = ''submitted'' THEN RETURN NEW; END IF;')
  LOOP
    PERFORM qerp_module_internal.patch_function(_f, '_w text[] := ''{}'';', '_w text[] := ''{}''; _none text;');
    PERFORM qerp_module_internal.patch_function(_f, _anchor || E'\n', _anchor || format(E'\n'
      || E'  IF NEW.%1$s > 0 THEN\n    _none := qerp_module_internal.budget_missing_notice(NEW.tenant_id, %2$s);\n'
      || E'    PERFORM qerp_module_internal.budget_refuse_missing(NEW.tenant_id, _none,\n'
      || E'      NEW.budget_override_reason IS NOT NULL AND NEW.%1$s <= COALESCE(NEW.budget_override_amount, NEW.%1$s));\n  END IF;\n', _total, _call));
    PERFORM qerp_module_internal.patch_function(_f, 'NEW.budget_warning := NULL; RETURN NEW;', 'NEW.budget_warning := _none; RETURN NEW;');
    PERFORM qerp_module_internal.patch_function(_f, '''Dépassement du '' || array_to_string(_w, '' ; '');',
      '''Dépassement du '' || array_to_string(_w, '' ; '') || COALESCE('' ; '' || _none, '''');');
  END LOOP;
END $do$;

-- ─── B2 : date comptable de la facture ; deux soumissions simultanées ne lisent pas le même disponible ───

SELECT qerp_module_internal.patch_function('public.check_budget_on_ap_invoice()'::regprocedure,
  '_lines boolean := EXISTS', '_date date := public.ap_first_open_date(NEW.tenant_id, COALESCE(NEW.posting_date, NEW.invoice_date));
  _lines boolean := EXISTS');
SELECT qerp_module_internal.patch_function('public.check_budget_on_ap_invoice()'::regprocedure,
  'public.budget_availability(NEW.tenant_id, _r.acc, NEW.invoice_date,', 'public.budget_availability(NEW.tenant_id, _r.acc, _date,');
SELECT qerp_module_internal.patch_function('public.check_budget_on_ap_invoice()'::regprocedure,
  '  _v := public.document_all_values(''AP'', NEW.id);', '  PERFORM pg_advisory_xact_lock(hashtextextended(''budget:'' || NEW.tenant_id, 0));
  _v := public.document_all_values(''AP'', NEW.id);');

-- ─── B3 : clôture du budget après celle de l'exercice ───

CREATE OR REPLACE FUNCTION qerp_module_internal.budget_close(_budget uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _b public.budgets%ROWTYPE := public.budget_for(_budget, 'budget.approve'); _open boolean;
BEGIN
  IF _b.status <> 'approved' THEN RAISE EXCEPTION 'Seul un budget approuvé se clôt' USING ERRCODE = 'QG024'; END IF;
  SELECT bool_or(f.status <> 'closed') INTO _open FROM public.fiscal_years f
   WHERE f.tenant_id = _b.tenant_id AND (f.code = _b.fiscal_year OR f.code LIKE _b.fiscal_year || '-%');
  -- Société sans calendrier fiscal : l'exercice est tenu pour ouvert jusqu'à sa dernière date.
  IF _open IS NULL THEN
    SELECT y.year_to >= CURRENT_DATE INTO _open FROM public.budget_year_bounds(_b.tenant_id, _b.fiscal_year) y;
  END IF;
  IF COALESCE(_open, false) THEN
    RAISE EXCEPTION 'L''exercice % est encore ouvert : clôturer son budget arrêterait le contrôle des dépenses', _b.fiscal_year
      USING ERRCODE = 'QG024', HINT = 'Clôturer l''exercice d''abord.';
  END IF;
  UPDATE public.budgets SET status = 'closed', is_control = false WHERE id = _budget;
END $function$;

-- ─── B5 : toutes les écritures d'une ligne, dans un ordre stable (l'écran lit page par page) ───

SELECT qerp_module_internal.patch_function('public.budget_line_entries(uuid)'::regprocedure,
  'ORDER BY e.entry_date, e.piece_number LIMIT 2000', 'ORDER BY e.entry_date, e.piece_number, l.id');
