-- V635 : concordances et sections (audit 76, lot E, constats H4, H5, F2, F5, F6, P4).
-- H4, F5 : un compte de dette remplacé garde ses écritures ; soldes par salarié et concordance des notes de frais les relisent.
-- H5 : la concordance des organismes sociaux compte les régularisations de cotisations.
-- F2 (E4) : une note prend la section du salarié, le projet de la ligne l'emporte sur son axe ; section obligatoire absente = refus.
-- F6 : une note à cheval sur deux mois est signalée à la clôture du premier.
-- P4 : en-cours de production de fin de mois face à son compte.

-- ─── H4 ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.payroll_employee_payable_balances(date)'::regprocedure,
$a$SELECT COALESCE(array_agg(a), '{}') INTO _accounts FROM$a$,
$b$SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _accounts FROM$b$);

-- ─── H5 ───
SELECT qerp_module_internal.patch_function('public.payroll_ledger_reconciliation(date)'::regprocedure,
$a$     WHERE c.tenant_id = _tenant AND c.source_type = 'contribution' AND c.kind IN ('deduction', 'employer_charge')$a$,
$b$     WHERE c.tenant_id = _tenant AND c.kind IN ('deduction', 'employer_charge')
       AND (c.source_type = 'contribution'
            OR (c.source_type = 'regularization' AND EXISTS (SELECT 1 FROM public.payroll_component_lines o
                  WHERE o.tenant_id = _tenant AND o.source_type = 'contribution' AND o.kind = c.kind AND o.code_snapshot = c.code_snapshot)))$b$);

-- ─── F5 ───
CREATE OR REPLACE FUNCTION public.expense_ledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('Expenses') ci-dessous ; module inactif = aucune ligne */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _tol numeric; _off text[]; _acc uuid[]; _extra uuid[]; _shared boolean; _doc numeric; _led numeric; _pend numeric; _diff numeric;
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('Expenses') THEN RETURN; END IF;
  -- Dans une petite société un total est la note d'une personne : réservé à qui voit toutes les notes ou contrôle le grand livre.
  IF NOT (COALESCE(public.has_permission(auth.uid(), 'expenses.view_all'), false)
       OR COALESCE(public.has_permission(auth.uid(), 'accounting.controls'), false)) THEN RETURN; END IF;
  SELECT s.subledger_tolerance, s.disabled_checks INTO _tol, _off FROM public.gl_control_setting() s;
  _tol := COALESCE(_tol, 0); _off := COALESCE(_off, '{}');
  _as_of := COALESCE(_as_of, CURRENT_DATE);

  -- 3.1 Dette envers les salariés : notes comptabilisées, moins les remboursements et les avances imputées.
  -- Une pièce annulée après la date compte encore à cette date.
  IF NOT ('RECON_EXP_PAYABLE' = ANY (_off)) THEN
    SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _acc FROM public.posting_role_accounts('EXPENSE_PAYABLE') a;
    -- V635 : comptes déjà mouvementés par les pièces, quand le compte du rôle a changé sans remplacement.
    SELECT COALESCE(array_agg(DISTINCT x.account_id), '{}') INTO _extra
      FROM (SELECT jl.account_id FROM public.expense_reports r JOIN public.journal_lines jl ON jl.entry_id = r.journal_entry_id
             WHERE r.tenant_id = _tenant AND jl.credit > 0) x
     WHERE NOT x.account_id = ANY (_acc);
    _shared := EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = _tenant
                        AND p.role_code LIKE 'PAYROLL\_%' AND public.gl_accounts_with_predecessors(ARRAY[p.gl_account_id]) && _acc);
    SELECT COALESCE((SELECT SUM(r.total) FROM public.expense_reports r JOIN public.journal_entries je ON je.id = r.journal_entry_id
                      WHERE r.tenant_id = _tenant AND je.entry_date <= _as_of), 0)
         + COALESCE((SELECT SUM(c.amount) FROM public.expense_cancellations c
                      WHERE c.tenant_id = _tenant AND c.kind = 'posting' AND c.original_date <= _as_of AND c.cancel_date > _as_of), 0)
         - COALESCE((SELECT SUM(r.total - COALESCE(r.advance_applied, 0)) FROM public.expense_reports r
                       JOIN public.journal_entries pe ON pe.id = r.payment_journal_entry_id AND pe.source = 'expense_payment'
                      WHERE r.tenant_id = _tenant AND pe.entry_date <= _as_of), 0)
         - COALESCE((SELECT SUM(c.amount) FROM public.expense_cancellations c
                      WHERE c.tenant_id = _tenant AND c.kind = 'payment' AND c.original_date <= _as_of AND c.cancel_date > _as_of), 0)
         - COALESCE((SELECT SUM(m.amount) FROM public.expense_advance_movements m
                      WHERE m.tenant_id = _tenant AND m.kind = 'application' AND m.movement_date <= _as_of
                        AND (m.reversed_at IS NULL OR m.reversed_at > _as_of)), 0)
      INTO _doc;
    SELECT COALESCE(SUM(jl.credit - jl.debit) FILTER (WHERE je.status IN ('posted', 'reversed')), 0),
           COALESCE(SUM(jl.credit - jl.debit) FILTER (WHERE je.status = 'pending'), 0)
      INTO _led, _pend
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc || _extra)
       AND ((NOT _shared AND (jl.account_id = ANY (_acc) OR je.source = 'reclassification')) OR je.source LIKE 'expense\_%'
            OR je.id IN (SELECT c.reversal_entry_id FROM public.expense_cancellations c WHERE c.tenant_id = _tenant));
    _diff := round(_doc - _led, 2);
    RETURN QUERY SELECT 'EXP_PAYABLE'::text, 'Notes de frais : notes comptabilisées non remboursées / compte de dette envers les salariés'::text,
      round(_doc, 2), round(_led, 2), _diff,
      CASE WHEN abs(_diff) <= _tol THEN 'pass' WHEN abs(_diff - round(_pend, 2)) <= _tol THEN 'pending' ELSE 'warning' END,
      CASE WHEN abs(_diff) <= _tol THEN 'Notes, remboursements et grand livre concordent.'
           WHEN abs(_diff - round(_pend, 2)) <= _tol THEN format('Écart de %s en attente de passage au grand livre.', round(_pend, 2))
           ELSE 'Écart : écriture passée à la main sur le compte, ou compte du rôle remplacé alors que des notes étaient ouvertes.' END
      || CASE WHEN _shared THEN ' Compte partagé avec la paie : seules les lignes des notes de frais sont lues ici.' ELSE '' END;
  END IF;

  -- 3.2 Avances de frais ouvertes : versées, moins imputées sur des notes, moins restituées.
  IF NOT ('RECON_EXP_ADVANCES' = ANY (_off)) THEN
    SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _acc FROM public.posting_role_accounts('EXPENSE_ADVANCE') a;
    -- V635 : comptes déjà mouvementés par les pièces, quand le compte du rôle a changé sans remplacement.
    SELECT COALESCE(array_agg(DISTINCT x.account_id), '{}') INTO _extra
      FROM (SELECT jl.account_id FROM public.expense_advances a JOIN public.journal_lines jl ON jl.entry_id = a.journal_entry_id
                      JOIN public.gl_accounts g ON g.id = jl.account_id WHERE a.tenant_id = _tenant AND jl.debit > 0) x
     WHERE NOT x.account_id = ANY (_acc);
    _shared := EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = _tenant
                        AND p.role_code LIKE 'PAYROLL\_%' AND public.gl_accounts_with_predecessors(ARRAY[p.gl_account_id]) && _acc);
    SELECT COALESCE((SELECT SUM(a.amount) FROM public.expense_advances a
                      WHERE a.tenant_id = _tenant AND a.advance_date <= _as_of AND (a.cancelled_at IS NULL OR a.cancelled_at > _as_of)), 0)
         - COALESCE((SELECT SUM(m.amount) FROM public.expense_advance_movements m
                      WHERE m.tenant_id = _tenant AND m.movement_date <= _as_of
                        AND (m.reversed_at IS NULL OR m.reversed_at > _as_of)), 0)
      INTO _doc;
    SELECT COALESCE(SUM(jl.debit - jl.credit) FILTER (WHERE je.status IN ('posted', 'reversed')), 0),
           COALESCE(SUM(jl.debit - jl.credit) FILTER (WHERE je.status = 'pending'), 0)
      INTO _led, _pend
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc || _extra)
       AND ((NOT _shared AND (jl.account_id = ANY (_acc) OR je.source = 'reclassification')) OR je.source LIKE 'expense\_%'
            OR je.id IN (SELECT c.reversal_entry_id FROM public.expense_cancellations c WHERE c.tenant_id = _tenant));
    _diff := round(_doc - _led, 2);
    RETURN QUERY SELECT 'EXP_ADVANCES'::text, 'Notes de frais : avances de frais non apurées / compte d''avances au personnel'::text,
      round(_doc, 2), round(_led, 2), _diff,
      CASE WHEN abs(_diff) <= _tol THEN 'pass' WHEN abs(_diff - round(_pend, 2)) <= _tol THEN 'pending' ELSE 'warning' END,
      CASE WHEN abs(_diff) <= _tol THEN 'Avances, imputations, restitutions et grand livre concordent.'
           WHEN abs(_diff - round(_pend, 2)) <= _tol THEN format('Écart de %s en attente de passage au grand livre.', round(_pend, 2))
           ELSE 'Écart : écriture passée à la main sur le compte, ou compte du rôle remplacé alors que des avances étaient ouvertes.' END
      || CASE WHEN _shared THEN ' Compte partagé avec la paie : seules les lignes des notes de frais sont lues ici.' ELSE '' END;
  END IF;
END $function$;

-- ─── F2 ───
-- Sections d'une ligne : le projet sur son axe, la fiche du salarié sur les autres.
CREATE FUNCTION qerp_module_internal.expense_line_sections(_line uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT COALESCE(array_agg(x.value_id ORDER BY x.value_id), '{}') FROM (
    SELECT v.id AS value_id FROM public.expense_lines l JOIN public.projects p ON p.id = l.project_id
      JOIN public.analytic_values v ON v.id = p.analytic_value_id WHERE l.id = _line
    UNION
    SELECT ea.value_id FROM public.expense_lines l JOIN public.expense_reports r ON r.id = l.report_id
      JOIN public.employee_analytics ea ON ea.employee_id = r.employee_id AND ea.tenant_id = r.tenant_id
     WHERE l.id = _line
       AND NOT EXISTS (SELECT 1 FROM public.projects p JOIN public.analytic_values v ON v.id = p.analytic_value_id
                        WHERE p.id = l.project_id AND v.axis_id = ea.axis_id)) x
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.expense_line_sections(uuid) FROM PUBLIC;

CREATE FUNCTION qerp_module_internal.expense_missing_sections(_report uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT string_agg(format('ligne %s : axe « %s » obligatoire sur le compte %s', l.line_no, a.name, g.code), ' ; ' ORDER BY l.line_no, a.sort_order, a.code)
    FROM public.expense_lines l JOIN public.expense_categories c ON c.id = l.category_id JOIN public.gl_accounts g ON g.id = c.gl_account_id
    JOIN public.analytic_axes a ON a.tenant_id = g.tenant_id AND a.is_active
   WHERE l.report_id = _report
     AND CASE WHEN g.analytic_policy IN ('required', 'forbidden') THEN g.analytic_policy
              ELSE (SELECT ru.requirement FROM public.analytic_rules ru WHERE ru.axis_id = a.id AND g.code LIKE ru.account_prefix || '%'
                     ORDER BY length(ru.account_prefix) DESC LIMIT 1) END = 'required'
     AND NOT EXISTS (SELECT 1 FROM public.analytic_values v WHERE v.axis_id = a.id AND v.is_active AND v.id = ANY (qerp_module_internal.expense_line_sections(l.id)))
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.expense_missing_sections(uuid) FROM PUBLIC;

SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_report_submit(uuid)'::regprocedure,
$a$  IF cardinality(_issues) > 0 THEN$a$,
$b$  -- V635 : dit à la soumission ce que le grand livre refuserait plus tard.
  _issues := _issues || array_remove(ARRAY[qerp_module_internal.expense_missing_sections(_id)
    || '. Renseigner la section dans la fiche du salarié, ou un projet sur la ligne'], NULL);
  IF cardinality(_issues) > 0 THEN$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_report_post(uuid, date)'::regprocedure,
$a$  _payable := public.require_posting_account(_tenant, 'EXPENSE_PAYABLE');$a$,
$b$  IF qerp_module_internal.expense_missing_sections(_id) IS NOT NULL THEN
    RAISE EXCEPTION 'Section analytique manquante : %', qerp_module_internal.expense_missing_sections(_id)
      USING ERRCODE = 'QG002', HINT = 'Renseigner la section dans la fiche du salarié, puis comptabiliser de nouveau.';
  END IF;
  _payable := public.require_posting_account(_tenant, 'EXPENSE_PAYABLE');$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_report_post(uuid, date)'::regprocedure,
$a$SELECT c.gl_account_id AS acc, p.analytic_value_id AS val, p.project_code AS code,$a$,
$b$SELECT c.gl_account_id AS acc, qerp_module_internal.expense_line_sections(l.id) AS vals, p.project_code AS code,$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_report_post(uuid, date)'::regprocedure,
$a$GROUP BY c.gl_account_id, p.analytic_value_id, p.project_code LOOP$a$, $b$GROUP BY 1, 2, 3 LOOP$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.expense_report_post(uuid, date)'::regprocedure,
$a$    IF _g.val IS NOT NULL THEN PERFORM public.impute_line_analytics(_line, ARRAY[_g.val]); END IF;$a$,
$b$    PERFORM public.impute_line_analytics(_line, _g.vals);$b$);

-- Le budget lit les mêmes sections que l'écriture à venir.
SELECT qerp_module_internal.patch_function((SELECT oid::regprocedure FROM pg_proc WHERE proname = 'budget_unposted_expenses' AND pronamespace = 'qerp_module_internal'::regnamespace),
$a$p.analytic_value_id = ANY (public.analytic_value_scope(_value))$a$, $b$qerp_module_internal.expense_line_sections(l.id) && public.analytic_value_scope(_value)$b$);
SELECT qerp_module_internal.patch_function((SELECT oid::regprocedure FROM pg_proc WHERE proname = 'budget_unposted_expenses' AND pronamespace = 'qerp_module_internal'::regnamespace),
$a$
                     LEFT JOIN public.projects p ON p.id = l.project_id$a$, $b$$b$);
SELECT qerp_module_internal.patch_function('public.check_budget_on_expense_report()'::regprocedure,
$a$SELECT c.gl_account_id AS acc, p.analytic_value_id AS val, sum(l.net_amount) AS amount$a$,
$b$SELECT c.gl_account_id AS acc, qerp_module_internal.expense_line_sections(l.id) AS vals, sum(l.net_amount) AS amount$b$);
SELECT qerp_module_internal.patch_function('public.check_budget_on_expense_report()'::regprocedure,
$a$
      LEFT JOIN public.projects p ON p.id = l.project_id$a$, $b$$b$);
SELECT qerp_module_internal.patch_function('public.check_budget_on_expense_report()'::regprocedure,
$a$CASE WHEN _r.val IS NULL THEN '{}'::uuid[] ELSE ARRAY[_r.val] END$a$, $b$_r.vals$b$);

-- ─── F6 : information, jamais bloquante ; la note se comptabilise après sa dernière dépense ───
SELECT qerp_module_internal.patch_function((SELECT oid::regprocedure FROM pg_proc WHERE proname = 'expense_close_issues' AND pronamespace = 'qerp_module_internal'::regnamespace),
$a$  RETURN QUERY
    SELECT 'UNPAID_NOTE'::text,$a$,
$b$  RETURN QUERY
    SELECT 'STRADDLING_NOTE'::text, count(*), COALESCE(sum(x.net), 0),
           CASE WHEN count(*) > 0 THEN format('%s note(s) à cheval sur le mois suivant, %s de dépenses du mois comptabilisées plus tard : %s',
                  count(*), sum(x.net), left(string_agg(x.report_number, ', ' ORDER BY x.report_number), 300)) END
      FROM (SELECT r.report_number, (SELECT sum(l.net_amount) FROM public.expense_lines l WHERE l.report_id = r.id AND l.expense_date <= _to) AS net
              FROM public.expense_reports r LEFT JOIN public.journal_entries je ON je.id = r.journal_entry_id
             WHERE r.tenant_id = _tenant AND r.status IN ('submitted', 'approved', 'posted', 'paid') AND (je.id IS NULL OR je.entry_date > _to)
               AND (SELECT max(l.expense_date) FROM public.expense_lines l WHERE l.report_id = r.id) > _to) x
     WHERE x.net > 0;
  RETURN QUERY
    SELECT 'UNPAID_NOTE'::text,$b$);

-- ─── P4 ───
CREATE FUNCTION public.production_ledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
/* company_module_guard : lecture filtrée par company_module_active('Production') ci-dessous ; module inactif = aucune ligne */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _tol numeric; _off text[]; _acc uuid[]; _doc numeric; _led numeric; _pend numeric; _diff numeric;
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('Production') THEN RETURN; END IF;
  -- La valeur de l'en-cours est un coût de revient : réservée à qui clôture la production ou contrôle le grand livre.
  IF NOT (COALESCE(public.has_permission(auth.uid(), 'production.close'), false)
       OR COALESCE(public.has_permission(auth.uid(), 'accounting.controls'), false)) THEN RETURN; END IF;
  SELECT s.subledger_tolerance, s.disabled_checks INTO _tol, _off FROM public.gl_control_setting() s;
  _tol := COALESCE(_tol, 0); _as_of := COALESCE(_as_of, CURRENT_DATE);
  IF 'RECON_WIP' = ANY (COALESCE(_off, '{}')) THEN RETURN; END IF;
  SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _acc FROM public.posting_role_accounts('PRODUCTION_WIP') a;
  IF cardinality(_acc) = 0 THEN RETURN; END IF;
  -- En-cours de fin de mois : comptabilisé à sa date, repris le lendemain.
  SELECT COALESCE(sum(w.total), 0) INTO _doc
    FROM public.production_wip_runs w JOIN public.journal_entries e ON e.id = w.entry_id LEFT JOIN public.journal_entries x ON x.id = w.reversal_entry_id
   WHERE w.tenant_id = _tenant AND w.cancelled_at IS NULL AND e.entry_date <= _as_of AND (x.id IS NULL OR x.entry_date > _as_of);
  SELECT COALESCE(sum(jl.debit - jl.credit) FILTER (WHERE je.status IN ('posted', 'reversed')), 0),
         COALESCE(sum(jl.debit - jl.credit) FILTER (WHERE je.status = 'pending'), 0) INTO _led, _pend
    FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
   WHERE je.tenant_id = _tenant AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
  _diff := round(_doc - _led, 2);
  RETURN QUERY SELECT 'WIP'::text, 'Production : en-cours de fin de mois / compte d''en-cours'::text, round(_doc, 2), round(_led, 2), _diff,
    CASE WHEN abs(_diff) <= _tol THEN 'pass' WHEN abs(_diff - round(_pend, 2)) <= _tol THEN 'pending' ELSE 'warning' END,
    CASE WHEN abs(_diff) <= _tol THEN 'En-cours comptabilisé et grand livre concordent.'
         WHEN abs(_diff - round(_pend, 2)) <= _tol THEN format('Écart de %s en attente de passage au grand livre.', round(_pend, 2))
         ELSE 'Écart : écriture passée à la main sur le compte d''en-cours, ou compte du rôle changé.' END;
END $function$;
REVOKE ALL ON FUNCTION public.production_ledger_reconciliation(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_ledger_reconciliation(date) TO authenticated;

SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation(date)'::regprocedure,
$a$    FROM public.expense_ledger_reconciliation(_as_of) x$a$,
$b$    FROM public.expense_ledger_reconciliation(_as_of) x
  UNION ALL
  -- V635 : en-cours de production (aucune ligne quand le module Production est inactif).
  SELECT w.area, w.label, w.subledger, w.ledger, w.difference, w.status, w.detail
    FROM public.production_ledger_reconciliation(_as_of) w$b$);
