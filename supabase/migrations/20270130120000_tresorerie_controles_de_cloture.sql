-- V516 : rapprochements et caisses à la clôture du mois (audit 69, lot C ; décision D7 du propriétaire, 27/12/2026).
-- Niveau réglé par la société, comme les clients, les fournisseurs, la paie et les notes de frais : avertir par défaut.

ALTER TABLE public.treasury_settings ADD COLUMN close_control text NOT NULL DEFAULT 'warning' CHECK (close_control IN ('off', 'info', 'warning', 'block'));

CREATE FUNCTION qerp_module_internal.treasury_issue_label(_kind text) RETURNS text LANGUAGE sql IMMUTABLE AS $function$
  SELECT CASE _kind WHEN 'not_reconciled' THEN 'non rapproché en fin de mois' WHEN 'unmatched_lines' THEN 'lignes de relevé sans contrepartie'
                    WHEN 'negative_cash' THEN 'caisse négative' WHEN 'cash_not_counted' THEN 'caisse non arrêtée dans le mois' ELSE _kind END
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.treasury_issue_label(text) FROM PUBLIC;

-- Une ligne par compte et par anomalie. Une banque est attendue rapprochée jusqu'au dernier jour du mois ; un compte de
-- monnaie électronique seulement s'il reçoit des relevés.
CREATE FUNCTION public.treasury_close_issues(_period text)
RETURNS TABLE(control text, bank_account_id uuid, account_name text, kind text, issues bigint, amount numeric, since date, label text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
/* company_module_guard : lu seulement si company_module_active ; module inactif = aucune ligne */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _to date; _level text;
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('Treasury') THEN RETURN; END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période invalide : % (format AAAA-MM)', _period USING ERRCODE = '22023';
  END IF;
  _to := (to_date(_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  _level := COALESCE((SELECT s.close_control FROM public.treasury_settings s WHERE s.tenant_id = _tenant), 'warning');
  RETURN QUERY
  WITH b AS (
    SELECT x.id, x.name, x.account_type, x.opening_balance,
           EXISTS (SELECT 1 FROM public.bank_statements s WHERE s.bank_account_id = x.id AND s.status = 'imported') AS has_statement,
           (SELECT max(r.period_end) FROM public.bank_reconciliations r WHERE r.bank_account_id = x.id AND r.status = 'validated') AS reconciled_to
      FROM public.bank_accounts x
     WHERE x.tenant_id = _tenant AND x.is_active AND COALESCE(x.opening_date, x.created_at::date) <= _to
       AND (x.opening_balance <> 0 OR EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.bank_account_id = x.id AND t.transaction_date <= _to)))
  SELECT _level, b.id, b.name, 'not_reconciled'::text, 1::bigint, public.treasury_balance_at(b.id, _to), b.reconciled_to, qerp_module_internal.treasury_issue_label('not_reconciled') FROM b
   WHERE (b.account_type = 'bank' OR (b.account_type = 'mobile_money' AND b.has_statement)) AND COALESCE(b.reconciled_to, '-infinity'::date) < _to
  UNION ALL
  SELECT _level, b.id, b.name, 'unmatched_lines', count(*), sum(l.amount), min(l.line_date), qerp_module_internal.treasury_issue_label('unmatched_lines') FROM b
    JOIN public.bank_statements s ON s.bank_account_id = b.id AND s.status = 'imported' JOIN public.bank_statement_lines l ON l.statement_id = s.id
   WHERE l.match_id IS NULL AND l.line_date <= _to GROUP BY b.id, b.name
  UNION ALL
  SELECT _level, b.id, b.name, 'negative_cash', 1, public.treasury_balance_at(b.id, _to), NULL, qerp_module_internal.treasury_issue_label('negative_cash') FROM b
   WHERE b.account_type = 'cash' AND public.treasury_balance_at(b.id, _to) < 0
  ORDER BY 3, 4;
END $function$;
REVOKE ALL ON FUNCTION public.treasury_close_issues(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_close_issues(text) TO authenticated;

SELECT qerp_module_internal.patch_function('public.gl_close_checklist(text)',
$o$    FROM public.invoice_close_issues(_period) x WHERE x.control <> 'off';$o$,
$n$    FROM public.invoice_close_issues(_period) x WHERE x.control <> 'off';

  -- 13. Trésorerie (V516) : comptes rapprochés et caisses justes ; étape absente si « off » ou module inactif.
  IF public.company_module_active('Treasury')
     AND COALESCE((SELECT s.close_control FROM public.treasury_settings s WHERE s.tenant_id = public.get_user_tenant_id(auth.uid())), 'warning') <> 'off' THEN
    RETURN QUERY SELECT 13, 'TREASURY'::text, 'Comptes de trésorerie rapprochés'::text,
        CASE WHEN count(*) = 0 THEN 'pass' WHEN min(x.control) = 'block' THEN 'fail' WHEN min(x.control) = 'info' THEN 'info' ELSE 'warning' END,
        count(*) > 0 AND COALESCE(min(x.control), '') = 'block', count(*),
        CASE WHEN count(*) = 0 THEN 'Banques rapprochées et caisses justes à la fin de la période.'
             ELSE left(string_agg(x.account_name || ' : ' || x.label, ' ; ' ORDER BY x.account_name, x.kind), 400) || '. Trésorerie → Contrôle.' END
      FROM public.treasury_close_issues(_period) x;
  END IF;$n$);

-- Clôture du module Trésorerie : le niveau « bloquer » refuse, les autres laissent clôturer (l'écran montre la liste).
SELECT qerp_module_internal.patch_function('qerp_module_internal.close_treasury_period(text)',
$o$  INSERT INTO public.treasury_role_audit
    (tenant_id, actor_id, target_user_id, role, action, comment)
  VALUES (_tenant, _user, _user, 'treasury_controller'::public.app_role,
          'period_close_started', _period);$o$,
$n$  IF EXISTS (SELECT 1 FROM public.treasury_close_issues(_period) x WHERE x.control = 'block') THEN
    RAISE EXCEPTION 'Clôture refusée : %', (SELECT left(string_agg(x.account_name || ' : ' || x.label, ' ; ' ORDER BY x.account_name, x.kind), 400)
      FROM public.treasury_close_issues(_period) x) USING ERRCODE = 'QG023', HINT = 'Trésorerie → Contrôle. Réglage : Trésorerie → Paramètres.';
  END IF;

  INSERT INTO public.treasury_role_audit
    (tenant_id, actor_id, target_user_id, role, action, comment)
  VALUES (_tenant, _user, _user, 'treasury_controller'::public.app_role,
          'period_close_started', _period);$n$);

-- Une clôture faite malgré des anomalies en garde la liste.
SELECT qerp_module_internal.patch_function('qerp_module_internal.close_treasury_period(text)',
$o$    'balance_currency',_currency,'balance_basis','book_at_period_end','balance_as_of',_period_end,$o$,
$n$    'balance_currency',_currency,'balance_basis','book_at_period_end','balance_as_of',_period_end,
    'issues',COALESCE((SELECT jsonb_agg(jsonb_build_object('account',x.account_name,'kind',x.kind,'issues',x.issues,'amount',x.amount)) FROM public.treasury_close_issues(_period) x),'[]'::jsonb),$n$);
