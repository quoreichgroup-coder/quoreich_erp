-- V422 — Grand livre + Trésorerie : le tableau des flux ne connaît plus de code de rubrique.
--
-- Avant : « ZA » (trésorerie d'ouverture, qui porte aussi le périmètre de trésorerie), « ZN » (opérations sans effet
-- de trésorerie), « ZU » (non classé) et « ZX » (écart) étaient écrits dans les fonctions, l'API et l'écran : un
-- modèle d'un autre référentiel, avec d'autres codes, aurait été calculé faux. Le rôle est maintenant porté par la
-- rubrique (report_lines.control_role) ; les montants ne changent pas.

ALTER TABLE public.report_lines ADD COLUMN control_role text
  CONSTRAINT report_lines_control_role_check CHECK (control_role IN ('cash', 'non_cash', 'unclassified', 'gap'));
CREATE UNIQUE INDEX report_lines_control_role_once ON public.report_lines (layout_code, control_role) WHERE control_role IS NOT NULL;
COMMENT ON COLUMN public.report_lines.control_role IS
  'Rôle dans un tableau des flux (V422) : cash = périmètre de trésorerie, non_cash = sans effet de trésorerie, unclassified = mouvements non classés, gap = écart de contrôle.';
UPDATE public.report_lines l SET control_role = v.role
  FROM (VALUES ('ZA', 'cash'), ('ZN', 'non_cash'), ('ZU', 'unclassified'), ('ZX', 'gap')) v(code, role)
 WHERE l.layout_code = 'TFT_SYSCOHADA' AND l.code = v.code;

CREATE OR REPLACE FUNCTION public.cash_flow_line_of(_layout text, _tenant uuid, _account uuid, _code text, _side text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    (SELECT COALESCE(o.line_code, (SELECT z.code FROM public.report_lines z WHERE z.layout_code = _layout AND z.control_role = 'unclassified')) FROM public.tenant_report_line_accounts o
      WHERE o.tenant_id = _tenant AND o.layout_code = _layout AND o.account_id = _account),
    (SELECT r.line_code FROM public.report_line_rules r
      WHERE r.layout_code = _layout AND _code LIKE r.prefix || '%' AND r.balance_side IN ('any', _side)
      ORDER BY length(r.prefix) DESC, (r.balance_side <> 'any') DESC LIMIT 1),
    (SELECT z.code FROM public.report_lines z WHERE z.layout_code = _layout AND z.control_role = 'unclassified'))
$$;

CREATE OR REPLACE FUNCTION public.cash_flow_details(_layout text, _from date, _to date)
 RETURNS TABLE(line_code text, account_code text, account_name text, side text, amount numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  mvt AS (
    SELECT g.id, g.code, g.name, sum(jl.debit) AS debit, sum(jl.credit) AS credit
      FROM public.journal_lines jl
      JOIN public.journal_entries je ON je.id = jl.entry_id
      JOIN public.gl_accounts g ON g.id = jl.account_id
     WHERE je.tenant_id = (SELECT id FROM t) AND je.status IN ('posted', 'reversed') AND je.source <> 'year_end_result'
       AND je.entry_date BETWEEN _from AND _to
     GROUP BY g.id, g.code, g.name),
  sides AS (
    SELECT m.id, m.code, m.name, 'debit'::text AS side, -m.debit AS amount FROM mvt m WHERE m.debit <> 0
    UNION ALL
    SELECT m.id, m.code, m.name, 'credit', m.credit FROM mvt m WHERE m.credit <> 0),
  classed AS (
    SELECT public.cash_flow_line_of(_layout, (SELECT id FROM t), s.id, s.code, s.side) AS lc, s.* FROM sides s)
  SELECT c.lc, c.code, c.name, c.side, round(c.amount, 2) FROM classed c
   WHERE c.lc IS DISTINCT FROM (SELECT z.code FROM public.report_lines z WHERE z.layout_code = _layout AND z.control_role = 'cash') ORDER BY c.lc, c.code, c.side
$$;

CREATE OR REPLACE FUNCTION public.cash_flow_cash_balance(_layout text, _tenant uuid, _at date)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
  SELECT COALESCE(sum(s.solde), 0) FROM (
    SELECT g.id, g.code, sum(jl.debit - jl.credit) AS solde
      FROM public.journal_lines jl
      JOIN public.journal_entries je ON je.id = jl.entry_id
      JOIN public.gl_accounts g ON g.id = jl.account_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _at
     GROUP BY g.id, g.code) s
   WHERE public.cash_flow_line_of(_layout, _tenant, s.id, s.code, 'debit') = (SELECT z.code FROM public.report_lines z WHERE z.layout_code = _layout AND z.control_role = 'cash')
$$;

