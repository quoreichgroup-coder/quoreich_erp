-- V471 : notes de frais et grand livre, seconde tranche de l'audit 61 (décisions D2, D3, D5).
--
-- D2. Concordance : les notes comptabilisées non remboursées face au compte de dette, les avances de frais ouvertes
--     face au compte d'avances. Sur un compte partagé avec la paie, seules les lignes des notes de frais sont lues.
-- D3. Dates : une note ne se comptabilise pas avant sa dernière dépense (tolérance réglable, contrôle désactivable),
--     un remboursement ne précède pas la comptabilisation. Une date proposée : la dernière dépense, ou le premier jour
--     ouvert si sa période est fermée.
-- D5. Clôture : notes approuvées non comptabilisées de la période, avances anciennes non apurées ; niveau réglable.

-- ─── 1. Réglages ───
ALTER TABLE public.expense_settings
  -- Vide = contrôle désactivé ; 0 = jamais avant la dernière dépense.
  ADD COLUMN posting_date_tolerance_days integer DEFAULT 0 CHECK (posting_date_tolerance_days BETWEEN 0 AND 366),
  ADD COLUMN close_control text NOT NULL DEFAULT 'warning' CHECK (close_control IN ('off', 'info', 'warning', 'block')),
  -- Vide = les avances anciennes ne sont pas signalées.
  ADD COLUMN stale_advance_days integer CHECK (stale_advance_days BETWEEN 1 AND 3650);
COMMENT ON COLUMN public.expense_settings.posting_date_tolerance_days IS 'Nombre de jours admis entre la date de comptabilisation et la dernière dépense qui la suit ; vide = aucun contrôle (V471)';
COMMENT ON COLUMN public.expense_settings.close_control IS 'Contrôle des notes de frais à la clôture du grand livre : off, info, warning, block (V471)';
COMMENT ON COLUMN public.expense_settings.stale_advance_days IS 'Âge à partir duquel une avance de frais non apurée est signalée à la clôture ; vide = non signalée (V471)';

CREATE FUNCTION qerp_module_internal.expense_ledger_controls(_tenant uuid)
 RETURNS TABLE(posting_date_control boolean, posting_date_tolerance_days integer, close_control text, stale_advance_days integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT s.tenant_id IS NULL OR s.posting_date_tolerance_days IS NOT NULL, COALESCE(s.posting_date_tolerance_days, 0),
         COALESCE(s.close_control, 'warning'), s.stale_advance_days
    FROM (SELECT 1) one LEFT JOIN public.expense_settings s ON s.tenant_id = _tenant
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.expense_ledger_controls(uuid) FROM PUBLIC;

-- ─── 2. D3 : dates ───
CREATE FUNCTION qerp_module_internal.expense_check_posting_date(_tenant uuid, _report uuid, _date date) RETURNS void
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _last date; _c record;
BEGIN
  SELECT * INTO _c FROM qerp_module_internal.expense_ledger_controls(_tenant);
  IF NOT _c.posting_date_control THEN RETURN; END IF;
  SELECT max(l.expense_date) INTO _last FROM public.expense_lines l WHERE l.report_id = _report;
  IF _last IS NOT NULL AND _date < _last - _c.posting_date_tolerance_days THEN
    RAISE EXCEPTION 'La note ne peut pas être comptabilisée au % : sa dernière dépense est du %',
      to_char(_date, 'DD/MM/YYYY'), to_char(_last, 'DD/MM/YYYY')
      USING ERRCODE = 'QG027', HINT = 'Choisir une date égale ou postérieure à la dernière dépense, ou ajuster la tolérance dans Notes de frais → Paramètres.';
  END IF;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.expense_check_posting_date(uuid, uuid, date) FROM PUBLIC;

-- Date proposée par l'écran : la dernière dépense de la note ; si sa période est fermée, le premier jour ouvert qui suit.
CREATE FUNCTION public.expense_report_default_posting_date(_id uuid) RETURNS date
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _d date;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('Expenses');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'expenses.post') THEN RETURN CURRENT_DATE; END IF;
  SELECT max(l.expense_date) INTO _d FROM public.expense_lines l JOIN public.expense_reports r ON r.id = l.report_id
   WHERE r.id = _id AND r.tenant_id = _tenant;
  IF _d IS NULL OR _d > CURRENT_DATE THEN RETURN CURRENT_DATE; END IF;
  LOOP
    BEGIN
      PERFORM public.assert_fiscal_period_open(_tenant, _d, 'GL');
      RETURN _d;
    EXCEPTION WHEN SQLSTATE 'QG003' THEN
      _d := (date_trunc('month', _d) + interval '1 month')::date;
      IF _d >= CURRENT_DATE THEN RETURN CURRENT_DATE; END IF;
    END;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public.expense_report_default_posting_date(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_report_default_posting_date(uuid) TO authenticated;

DO $migration$
DECLARE
  _t record; _def text;
BEGIN
  FOR _t IN SELECT * FROM (VALUES
      ('qerp_module_internal.expense_report_post(uuid,date)',
       'IF _r.status <> ''approved'' THEN RAISE EXCEPTION ''Seule une note approuvée se comptabilise'' USING ERRCODE = ''QG027''; END IF;',
       'IF _r.status <> ''approved'' THEN RAISE EXCEPTION ''Seule une note approuvée se comptabilise'' USING ERRCODE = ''QG027''; END IF;
  PERFORM qerp_module_internal.expense_check_posting_date(_tenant, _id, _date);'),
      ('qerp_module_internal.expense_report_pay(uuid,date,text,uuid,text,boolean)',
       'IF _r.status <> ''posted'' THEN RAISE EXCEPTION ''Seule une note comptabilisée se rembourse'' USING ERRCODE = ''QG027''; END IF;',
       'IF _r.status <> ''posted'' THEN RAISE EXCEPTION ''Seule une note comptabilisée se rembourse'' USING ERRCODE = ''QG027''; END IF;
  IF _date < (SELECT e.entry_date FROM public.journal_entries e WHERE e.id = _r.journal_entry_id) THEN
    RAISE EXCEPTION ''Le remboursement ne peut pas être daté avant la comptabilisation de la note (%)'',
      (SELECT to_char(e.entry_date, ''DD/MM/YYYY'') FROM public.journal_entries e WHERE e.id = _r.journal_entry_id) USING ERRCODE = ''QG027'';
  END IF;')
    ) AS v(fn, old, new) LOOP
    _def := pg_get_functiondef(_t.fn::regprocedure);
    IF (length(_def) - length(replace(_def, _t.old, ''))) / length(_t.old) <> 1 THEN
      RAISE EXCEPTION 'V471 : point d''ancrage introuvable ou multiple dans %', _t.fn;
    END IF;
    EXECUTE replace(_def, _t.old, _t.new);
  END LOOP;
END $migration$;

-- ─── 3. D2 : concordance ───
CREATE FUNCTION public.expense_ledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('Expenses') ci-dessous ; module inactif = aucune ligne */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _tol numeric; _off text[]; _acc uuid[]; _shared boolean; _doc numeric; _led numeric; _pend numeric; _diff numeric;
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
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('EXPENSE_PAYABLE') a;
    _shared := EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = _tenant
                        AND p.gl_account_id = ANY (_acc) AND p.role_code LIKE 'PAYROLL\_%');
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
     WHERE je.tenant_id = _tenant AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc)
       AND (NOT _shared OR je.source LIKE 'expense\_%'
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
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('EXPENSE_ADVANCE') a;
    _shared := EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = _tenant
                        AND p.gl_account_id = ANY (_acc) AND p.role_code LIKE 'PAYROLL\_%');
    SELECT COALESCE((SELECT SUM(a.amount) FROM public.expense_advances a
                      WHERE a.tenant_id = _tenant AND a.advance_date <= _as_of AND (a.cancelled_at IS NULL OR a.cancelled_at > _as_of)), 0)
         - COALESCE((SELECT SUM(m.amount) FROM public.expense_advance_movements m
                      WHERE m.tenant_id = _tenant AND m.movement_date <= _as_of
                        AND (m.kind = 'refund' OR (m.kind = 'application' AND (m.reversed_at IS NULL OR m.reversed_at > _as_of)))), 0)
      INTO _doc;
    SELECT COALESCE(SUM(jl.debit - jl.credit) FILTER (WHERE je.status IN ('posted', 'reversed')), 0),
           COALESCE(SUM(jl.debit - jl.credit) FILTER (WHERE je.status = 'pending'), 0)
      INTO _led, _pend
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc)
       AND (NOT _shared OR je.source LIKE 'expense\_%'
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
REVOKE ALL ON FUNCTION public.expense_ledger_reconciliation(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_ledger_reconciliation(date) TO authenticated;

DO $migration$
DECLARE
  _def text := pg_get_functiondef('public.gl_subledger_reconciliation(date)'::regprocedure);
  _old constant text := 'FROM public.payroll_ledger_reconciliation(_as_of) p';
BEGIN
  IF (length(_def) - length(replace(_def, _old, ''))) / length(_old) <> 1 THEN
    RAISE EXCEPTION 'V471 : concordance du grand livre, point d''ancrage introuvable ou multiple';
  END IF;
  EXECUTE replace(_def, _old, _old || '
  UNION ALL
  -- V471 : lignes des notes de frais (aucune quand le module Notes de frais est inactif).
  SELECT x.area, x.label, x.subledger, x.ledger, x.difference, x.status, x.detail
    FROM public.expense_ledger_reconciliation(_as_of) x');
END $migration$;

-- ─── 4. D5 : contrôle avant la clôture ───
CREATE FUNCTION qerp_module_internal.expense_close_issues(_tenant uuid, _period text)
 RETURNS TABLE(code text, issues bigint, amount numeric, detail text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _to date := (to_date(_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date; _days integer;
BEGIN
  SELECT c.stale_advance_days INTO _days FROM qerp_module_internal.expense_ledger_controls(_tenant) c;
  RETURN QUERY
    SELECT 'UNPOSTED_NOTE'::text, count(*), COALESCE(sum(x.total), 0),
           CASE WHEN count(*) > 0 THEN format('%s note(s) approuvée(s) non comptabilisée(s) dont les dépenses vont jusqu''au %s : %s',
                  count(*), to_char(_to, 'DD/MM/YYYY'), left(string_agg(x.report_number, ', ' ORDER BY x.report_number), 300)) END
      FROM (SELECT r.report_number, r.total FROM public.expense_reports r
             WHERE r.tenant_id = _tenant AND r.status = 'approved'
               AND (SELECT max(l.expense_date) FROM public.expense_lines l WHERE l.report_id = r.id) <= _to) x;
  RETURN QUERY
    SELECT 'UNPAID_NOTE'::text, count(*), COALESCE(sum(r.total), 0),
           CASE WHEN count(*) > 0 THEN format('%s note(s) comptabilisée(s) non remboursée(s)', count(*)) END
      FROM public.expense_reports r JOIN public.journal_entries je ON je.id = r.journal_entry_id
     WHERE r.tenant_id = _tenant AND r.status = 'posted' AND je.entry_date <= _to;
  RETURN QUERY
    SELECT 'STALE_ADVANCE'::text, count(*), COALESCE(sum(a.amount - a.amount_applied - a.amount_refunded), 0),
           CASE WHEN count(*) > 0 THEN format('%s avance(s) de frais non apurée(s) depuis plus de %s jours : %s',
                  count(*), _days, left(string_agg(a.advance_number, ', ' ORDER BY a.advance_number), 300)) END
      FROM public.expense_advances a
     WHERE a.tenant_id = _tenant AND _days IS NOT NULL AND a.cancelled_at IS NULL
       AND a.amount - a.amount_applied - a.amount_refunded > 0 AND a.advance_date <= _to - _days;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.expense_close_issues(uuid, text) FROM PUBLIC;

CREATE FUNCTION public.expense_close_issues(_period text)
 RETURNS TABLE(code text, issues bigint, amount numeric, detail text, control text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('Expenses') ci-dessous ; module inactif = aucune ligne */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _sees boolean := COALESCE(public.has_permission(auth.uid(), 'expenses.view_all'), false)
                OR COALESCE(public.has_permission(auth.uid(), 'accounting.controls'), false);
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('Expenses') THEN RETURN; END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période invalide : % (format AAAA-MM)', _period USING ERRCODE = '22023';
  END IF;
  -- Numéros et montants réservés à qui voit toutes les notes ou contrôle le grand livre.
  RETURN QUERY SELECT i.code, i.issues, CASE WHEN _sees THEN i.amount END,
                      CASE WHEN i.issues > 0 AND NOT _sees THEN format('%s pièce(s) à traiter', i.issues) ELSE i.detail END,
                      (SELECT c.close_control FROM qerp_module_internal.expense_ledger_controls(_tenant) c)
                 FROM qerp_module_internal.expense_close_issues(_tenant, _period) i;
END $function$;
REVOKE ALL ON FUNCTION public.expense_close_issues(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_close_issues(text) TO authenticated;

CREATE FUNCTION public.expense_close_control() RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
/* company_module_guard : rend NULL quand le module Notes de frais est inactif */
  SELECT CASE WHEN public.company_module_active('Expenses')
              THEN (SELECT c.close_control FROM qerp_module_internal.expense_ledger_controls(public.get_user_tenant_id(auth.uid())) c) END
$function$;
REVOKE ALL ON FUNCTION public.expense_close_control() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_close_control() TO authenticated;

-- Étape 10 de la liste de clôture du grand livre. Une note approuvée non comptabilisée compte ; les notes non
-- remboursées et les avances anciennes sont seulement signalées.
DO $migration$
DECLARE
  _def text := pg_get_functiondef('public.gl_close_checklist(text)'::regprocedure);
  _pattern constant text := '(La paie du mois est comptabilisée et réglée\.'' END;\s+END IF;)';
BEGIN
  IF regexp_count(_def, _pattern) <> 1 THEN
    RAISE EXCEPTION 'V471 : liste de clôture, point d''ancrage introuvable ou multiple';
  END IF;
  EXECUTE regexp_replace(_def, _pattern, '\1

  -- 10. Notes de frais (V471) : niveau réglé par la société, étape absente si « off » ou module inactif.
  _mode := public.expense_close_control();
  IF _mode IS NOT NULL AND _mode <> ''off'' THEN
    SELECT COALESCE(SUM(x.issues) FILTER (WHERE x.code = ''UNPOSTED_NOTE''), 0),
           COALESCE(SUM(x.issues) FILTER (WHERE x.code <> ''UNPOSTED_NOTE''), 0),
           string_agg(x.detail, '' ; '') FILTER (WHERE x.issues > 0)
      INTO _n, _m, _txt FROM public.expense_close_issues(_period) x;
    RETURN QUERY SELECT 10, ''EXPENSES''::text, ''Notes de frais de la période comptabilisées''::text,
      CASE WHEN _n > 0 AND _mode = ''block'' THEN ''fail'' WHEN _n > 0 AND _mode = ''warning'' THEN ''warning''
           WHEN _n + _m > 0 THEN ''info'' ELSE ''pass'' END,
      _n > 0 AND _mode = ''block'', _n + _m,
      CASE WHEN _n + _m > 0 THEN ''À traiter : '' || _txt || ''. Notes de frais → Transactions.''
           ELSE ''Les notes de frais de la période sont comptabilisées et remboursées.'' END;
  END IF;');
END $migration$;
