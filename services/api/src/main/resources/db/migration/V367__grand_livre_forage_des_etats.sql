-- Lot GL-7 (audit 48, G-12) : forage des états financiers rubrique → compte.
--
-- report_compute (V63, V121) calcule chaque rubrique sans dire de quels comptes elle vient. Cette fonction rend,
-- pour une rubrique de détail ou de total, les comptes qui la composent avec leur montant signé comme la rubrique :
-- la somme des comptes est exactement le montant affiché. Même règle que report_compute (écritures validées ou
-- contre-passées, bilan cumulatif, écriture de résultat exclue du compte de résultat, affectation par
-- report_line_of_account) ; un total se déplie par sa formule, facteurs compris. Le compte mène ensuite au grand
-- livre (gl_ledger) puis à la pièce. Le tableau des flux a déjà son détail par compte et par sens
-- (cash_flow_details, V122).
-- SECURITY INVOKER : la RLS limite aux écritures de la société de l'appelant.

CREATE FUNCTION public.financial_statement_accounts(_layout text, _from date, _to date, _line text)
RETURNS TABLE(account_id uuid, account_code text, account_name text, line_code text, amount numeric)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  _kind text;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _start date := COALESCE(_from, '1900-01-01'::date);
  _end date := COALESCE(_to, CURRENT_DATE);
BEGIN
  SELECT rl.kind INTO _kind FROM public.report_layouts rl WHERE rl.code = _layout;
  IF _kind IS NULL THEN RAISE EXCEPTION 'Modèle d''état inconnu : %', _layout USING ERRCODE = 'QG019'; END IF;
  IF _kind = 'cashflow' THEN
    RAISE EXCEPTION 'Le tableau des flux se détaille par compte et par sens avec cash_flow_details.' USING ERRCODE = 'QG019';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.report_lines r WHERE r.layout_code = _layout AND r.code = _line) THEN
    RAISE EXCEPTION 'Rubrique inconnue : % (état %).', _line, _layout USING ERRCODE = 'QG019';
  END IF;
  RETURN QUERY
  WITH RECURSIVE tree(code, factor) AS (
    SELECT _line, 1::numeric
    UNION ALL
    SELECT f.elem ->> 0, tree.factor * (f.elem ->> 1)::numeric
      FROM tree
      JOIN public.report_lines r ON r.layout_code = _layout AND r.code = tree.code AND r.kind <> 'detail'
      CROSS JOIN LATERAL jsonb_array_elements(r.formula) AS f(elem)),
  leaves AS (
    SELECT r.code, r.sign, sum(tree.factor) AS factor
      FROM tree JOIN public.report_lines r ON r.layout_code = _layout AND r.code = tree.code AND r.kind = 'detail'
     GROUP BY r.code, r.sign),
  soldes AS (
    SELECT g.id, g.code, g.name, sum(jl.debit - jl.credit) AS solde
      FROM public.journal_lines jl
      JOIN public.journal_entries je ON je.id = jl.entry_id
      JOIN public.gl_accounts g ON g.id = jl.account_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed')
       AND je.entry_date <= _end AND (_kind = 'balance' OR (je.entry_date >= _start AND je.source <> 'year_end_result'))
     GROUP BY g.id, g.code, g.name),
  mapped AS (
    SELECT s.*, public.report_line_of_account(_layout, _tenant, s.id, s.code, s.solde) AS lc FROM soldes s)
  SELECT m.id, m.code, m.name, m.lc,
         round(m.solde * CASE WHEN l.sign = 'credit' THEN -1 ELSE 1 END * l.factor, 2)
    FROM mapped m JOIN leaves l ON l.code = m.lc
   WHERE m.solde <> 0
   ORDER BY m.code;
END $$;
REVOKE EXECUTE ON FUNCTION public.financial_statement_accounts(text, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financial_statement_accounts(text, date, date, text) TO authenticated;
