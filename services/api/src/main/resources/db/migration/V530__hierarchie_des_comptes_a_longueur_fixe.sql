-- V530 : le budget suit la hiérarchie du plan comptable, y compris à longueur fixe (audit 70, lot A).
-- Défaut : « 24420001 » ne commence pas par « 24420000 ». Un budget sur le compte complété de zéros ne couvrait donc pas
-- ses sous-comptes, et son réalisé restait à zéro.
-- Règle : un compte en couvre un autre si
--   1. son numéro est le début de l'autre (606 couvre 6061), comme avant ;
--   2. à longueur égale, l'autre numéro commence par le compte que le premier représente : son compte du référentiel le
--      plus précis complété de zéros (411 pour 4110, 120 pour 12000000), sinon sa racine s'il finit par au moins deux
--      zéros (6051 pour 60510000) ;
--   3. il est son compte parent déclaré, à un niveau quelconque.
-- Ainsi 60510010 n'englobe pas son voisin 60510011, ni 120 (bénéfice, plan français) son voisin 129 (perte).

CREATE FUNCTION public.gl_account_prefix(_framework text, _code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((SELECT r.code FROM public.framework_reference_accounts r
                    WHERE r.framework_code = _framework AND length(r.code) <= length(_code) AND rpad(r.code, length(_code), '0') = _code
                    ORDER BY length(r.code) DESC LIMIT 1),
                  CASE WHEN right(_code, 2) = '00' THEN public.account_code_root(_code) END)
$$;
REVOKE ALL ON FUNCTION public.gl_account_prefix(text, text) FROM PUBLIC, anon, authenticated;
-- Sans SET, SECURITY DEFINER ni sous-requête : PostgreSQL la développe dans la requête, un grand plan reste rapide.
CREATE FUNCTION public.gl_account_groups(_framework text, _parent text, _child text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(_parent = _child
      OR (length(_child) > length(_parent) AND left(_child, length(_parent)) = _parent)
      OR (length(_child) = length(_parent) AND right(_parent, 1) = '0' AND left(_child, 2) = left(_parent, 2)
          AND public.account_code_is_ancestor(_parent, _child) AND starts_with(_child, public.gl_account_prefix(_framework, _parent))), false)
$$;
REVOKE ALL ON FUNCTION public.gl_account_groups(text, text, text) FROM PUBLIC, anon, authenticated;

-- Comptes couverts par un numéro. Une société ne lit que les siens.
CREATE FUNCTION qerp_module_internal.gl_account_scope(_tenant uuid, _code text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH RECURSIVE f AS MATERIALIZED (SELECT qerp_module_internal.chart_framework(_tenant) AS code),
  s AS (
    SELECT g.id FROM public.gl_accounts g, f
     WHERE public.caller_tenant_matches(_tenant) AND g.tenant_id = _tenant AND public.gl_account_groups(f.code, _code, g.code)
    UNION
    SELECT c.id FROM public.gl_accounts c JOIN s ON c.parent_id = s.id WHERE c.tenant_id = _tenant)
  SELECT COALESCE(array_agg(s.id), '{}') FROM s
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.gl_account_scope(uuid, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.gl_account_scope(_tenant uuid, _code text) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('GL'); RETURN qerp_module_internal.gl_account_scope($1,$2); END;$$;
REVOKE ALL ON FUNCTION public.gl_account_scope(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_account_scope(uuid, text) TO authenticated;

-- Numéros des comptes qui couvrent un compte, lui compris : la relation inverse.
CREATE FUNCTION qerp_module_internal.gl_account_ancestor_codes(_tenant uuid, _account uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH RECURSIVE f AS MATERIALIZED (SELECT qerp_module_internal.chart_framework(_tenant) AS code),
  c AS (
    SELECT g.id, g.code, g.parent_id FROM public.gl_accounts g
     WHERE public.caller_tenant_matches(_tenant) AND g.tenant_id = _tenant AND g.id = _account
    UNION
    SELECT p.id, p.code, p.parent_id FROM public.gl_accounts p JOIN c ON p.id = c.parent_id WHERE p.tenant_id = _tenant)
  SELECT COALESCE(array_agg(DISTINCT a.code), '{}') FROM public.gl_accounts a, f, c
   WHERE a.tenant_id = _tenant AND public.gl_account_groups(f.code, a.code, c.code)
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.gl_account_ancestor_codes(uuid, uuid) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.gl_account_ancestor_codes(_tenant uuid, _account uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('GL'); RETURN qerp_module_internal.gl_account_ancestor_codes($1,$2); END;$$;
REVOKE ALL ON FUNCTION public.gl_account_ancestor_codes(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_account_ancestor_codes(uuid, uuid) TO authenticated;

SELECT qerp_module_internal.patch_function('public.budget_actual(uuid,text,date,date,uuid)',
  $o$g.code LIKE _code || '%'$o$, $n$g.id = ANY ((SELECT qerp_module_internal.gl_account_scope(_tenant, _code))::uuid[])$n$);
SELECT qerp_module_internal.patch_function('public.budget_committed(uuid,text,date,date,uuid,uuid)',
  $o$g.code LIKE _code || '%'$o$, $n$g.id = ANY ((SELECT qerp_module_internal.gl_account_scope(_tenant, _code))::uuid[])$n$);
SELECT qerp_module_internal.patch_function('public.budget_precommitted(uuid,text,date,date,uuid,uuid)',
  $o$WHERE g.id = public.posting_account(_tenant, 'PURCHASES') AND g.code LIKE _code || '%'$o$,
  $n$WHERE g.id = public.posting_account(_tenant, 'PURCHASES') AND g.id = ANY ((SELECT qerp_module_internal.gl_account_scope(_tenant, _code))::uuid[])$n$);
SELECT qerp_module_internal.patch_function('public.budget_precommitted(uuid,text,date,date,uuid,uuid)',
  $o$public.supplier_account_set(po.supplier_id)) AND g.code LIKE _code || '%'$o$,
  $n$public.supplier_account_set(po.supplier_id)) AND g.id = ANY ((SELECT qerp_module_internal.gl_account_scope(_tenant, _code))::uuid[])$n$);
SELECT qerp_module_internal.patch_function('public.budget_availability(uuid,uuid,date,uuid,uuid,uuid[])',
  $o$_code LIKE g.code || '%'$o$, $n$g.code = ANY ((SELECT qerp_module_internal.gl_account_ancestor_codes(_tenant, _account))::text[])$n$);
SELECT qerp_module_internal.patch_function('public.budget_availability(uuid,uuid,date,uuid,uuid,uuid[])',
  $o$ORDER BY c.analytic_value_id NULLS FIRST, length(c.code) DESC$o$,
  $n$ORDER BY c.analytic_value_id NULLS FIRST, length(public.account_code_root(c.code)) DESC, length(c.code) DESC$n$);
SELECT qerp_module_internal.patch_function('public.budget_line_entries(uuid)',
  $o$g.code LIKE p.code || '%'$o$, $n$g.id = ANY ((SELECT public.gl_account_scope(p.tenant_id, p.code))::uuid[])$n$);
SELECT qerp_module_internal.patch_function('public.budget_gl_reconciliation(text)',
  $o$GROUP BY g.code, g.name, g.account_type$o$, $n$GROUP BY g.id, g.code, g.name, g.account_type$n$);
SELECT qerp_module_internal.patch_function('public.budget_gl_reconciliation(text)',
  $o$SELECT g.code, g.name, g.account_type,$o$, $n$SELECT g.id, g.code, g.name, g.account_type,$n$);
SELECT qerp_module_internal.patch_function('public.budget_gl_reconciliation(text)',
  $o$(SELECT c.code FROM codes c WHERE m.code LIKE c.code || '%' ORDER BY length(c.code) DESC LIMIT 1)$o$,
  $n$(SELECT c.code FROM codes c WHERE c.code = ANY ((SELECT public.gl_account_ancestor_codes(t.tenant, m.id) FROM t)::text[])
           ORDER BY length(public.account_code_root(c.code)) DESC, length(c.code) DESC LIMIT 1)$n$);

-- Le sous-compte non rattaché se détecte aussi à longueur égale.
SELECT qerp_module_internal.patch_function('qerp_module_internal.chart_of_accounts_issues()',
  $o$_a.code LIKE p.code || '%' AND length(p.code) < length(_a.code)$o$, $n$public.gl_account_groups(_fw, p.code, _a.code)$n$);
-- Le rattachement automatique suit la même règle : 60510011 va sous 60510000, jamais sous son voisin 60510010.
SELECT qerp_module_internal.patch_function('qerp_module_internal.link_gl_account_parents()',
  $o$AND public.account_code_is_ancestor(p.code, g.code)
       ORDER BY$o$, $n$AND public.gl_account_groups((SELECT qerp_module_internal.chart_framework(_tenant)), p.code, g.code)
       ORDER BY$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.link_gl_account_parents()',
  $o$AND public.account_code_is_ancestor(p.code, g.code));$o$, $n$AND public.gl_account_groups((SELECT qerp_module_internal.chart_framework(_tenant)), p.code, g.code));$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.validate_chart_import(uuid)',
  $o$AND public.account_code_is_ancestor(p.code, i.code)$o$,
  $n$AND p.code <> i.code AND public.gl_account_groups((SELECT qerp_module_internal.chart_framework(_r.tenant_id)), p.code, i.code)$n$);

-- La situation du budget rend les comptes qui couvrent chaque ligne : l'écran totalise sans refaire la règle.
DROP FUNCTION public.budget_status(text);
DROP FUNCTION qerp_module_internal.budget_status(text);
CREATE OR REPLACE FUNCTION qerp_module_internal.budget_status(_fiscal_year text)
 RETURNS TABLE(line_id uuid, account_id uuid, account_code text, account_name text, period text, analytic_value_id uuid, analytic_code text, analytic_name text, nature text, planned numeric, precommitted numeric, committed numeric, actual numeric, available numeric, account_ancestors text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH b AS (SELECT * FROM public.budgets
              WHERE id = qerp_module_internal.budget_reference(public.get_user_tenant_id(auth.uid()), _fiscal_year)),
  y AS (SELECT yb.year_from, yb.year_to FROM b, public.budget_year_bounds(b.tenant_id, b.fiscal_year) yb),
  r AS (
    SELECT l.id, g.id AS gid, g.code, g.name, l.period, l.planned_amount, l.analytic_value_id, v.code AS vcode, v.name AS vname, b.tenant_id,
           CASE WHEN g.normal_balance = 'credit' THEN 'revenue' ELSE 'expense' END AS nature,
           CASE WHEN length(l.period) = 4 THEN y.year_from ELSE to_date(l.period || '-01', 'YYYY-MM-DD') END AS f,
           CASE WHEN length(l.period) = 4 THEN y.year_to ELSE (to_date(l.period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date END AS t
      FROM b CROSS JOIN y JOIN public.budget_lines l ON l.budget_id = b.id JOIN public.gl_accounts g ON g.id = l.gl_account_id
      LEFT JOIN public.analytic_values v ON v.id = l.analytic_value_id),
  c AS (
    SELECT r.*, public.budget_precommitted(r.tenant_id, r.code, r.f, r.t, NULL, r.analytic_value_id) AS pre,
           public.budget_committed(r.tenant_id, r.code, r.f, r.t, NULL, r.analytic_value_id) AS com,
           public.budget_actual(r.tenant_id, r.code, r.f, r.t, r.analytic_value_id) AS act FROM r)
  SELECT c.id, c.gid, c.code, c.name, c.period, c.analytic_value_id, c.vcode, c.vname, c.nature, c.planned_amount, c.pre, c.com, c.act,
         c.planned_amount - c.pre - c.com - c.act,
         qerp_module_internal.gl_account_ancestor_codes(c.tenant_id, c.gid)
    FROM c ORDER BY c.code, c.vcode NULLS FIRST, c.period
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.budget_status(text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.budget_status(_fiscal_year text)
 RETURNS TABLE(line_id uuid, account_id uuid, account_code text, account_name text, period text, analytic_value_id uuid, analytic_code text, analytic_name text, nature text, planned numeric, precommitted numeric, committed numeric, actual numeric, available numeric, account_ancestors text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Budget'); RETURN QUERY SELECT * FROM qerp_module_internal.budget_status($1); END;$function$;
REVOKE ALL ON FUNCTION public.budget_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.budget_status(text) TO authenticated;
