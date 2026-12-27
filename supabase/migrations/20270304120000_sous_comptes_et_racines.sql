-- V533 : prochain numéro de sous-compte, compte du référentiel affiché, comptes de même racine (audit 70, lot D ;
-- décisions N5 et N6 du propriétaire, 27/12/2026).

-- Prochain numéro libre sous un compte. Un numéro finissant par zéro est réservé aux regroupements ; un numéro qui
-- désigne un autre compte du référentiel (2441 sous 244) n'est pas proposé.
CREATE FUNCTION public.next_gl_sub_account_code(_parent uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$ /* company_module_guard */
DECLARE
  _tenant uuid := public.require_chart_right(); _p public.gl_accounts%ROWTYPE; _fw text; _root text; _ref text; _total integer; _width integer; _max integer; _code text;
BEGIN
  PERFORM public.require_company_module('GL');
  SELECT * INTO _p FROM public.gl_accounts WHERE id = _parent AND tenant_id = _tenant;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'Compte introuvable dans la société active' USING ERRCODE = 'QG019'; END IF;
  _fw := qerp_module_internal.chart_framework(_tenant);
  _root := public.account_code_root(_p.code);
  _ref := (public.framework_reference_of(_fw, _p.code)).code;
  SELECT code_length INTO _total FROM public.gl_account_code_settings WHERE tenant_id = _tenant;
  -- Longueur libre : un compte déjà complété de zéros (244200) donne la longueur ; sinon un chiffre, puis deux, puis trois.
  _total := COALESCE(_total, CASE WHEN length(_root) < length(_p.code) THEN length(_p.code) END);
  IF _total IS NULL THEN _root := _p.code; END IF;
  FOR _width IN SELECT w FROM generate_series(1, 3) w WHERE _total IS NULL UNION ALL SELECT _total - length(_root) WHERE _total > length(_root) LOOP
    _max := (10 ^ least(_width, 6))::integer - 1;
    SELECT x.c INTO _code FROM (SELECT i, _root || lpad(i::text, _width, '0') AS c FROM generate_series(1, _max) i WHERE i % 10 <> 0) x
     WHERE NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.tenant_id = _tenant AND g.code = x.c)
       AND (public.framework_reference_of(_fw, x.c)).code IS NOT DISTINCT FROM _ref
     ORDER BY x.i LIMIT 1;
    IF _code IS NOT NULL THEN RETURN _code; END IF;
  END LOOP;
  RAISE EXCEPTION 'Plus de numéro libre sous le compte %', _p.code USING ERRCODE = 'QG019', HINT = 'Choisir un compte de niveau supérieur ou une longueur plus grande.';
END $function$;
REVOKE ALL ON FUNCTION public.next_gl_sub_account_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_gl_sub_account_code(uuid) TO authenticated;

-- Racine et compte du référentiel de chaque compte de la société.
CREATE FUNCTION public.gl_account_references() RETURNS TABLE(account_id uuid, root text, reference_code text, reference_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$ /* company_module_guard */
#variable_conflict use_column
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _fw text;
BEGIN
  PERFORM public.require_company_module('GL');
  _fw := qerp_module_internal.chart_framework(_tenant);
  RETURN QUERY SELECT g.id, public.account_code_root(g.code), r.code, r.name
    FROM public.gl_accounts g LEFT JOIN LATERAL (
      SELECT x.code, x.name FROM public.framework_reference_accounts x WHERE x.framework_code = _fw AND left(g.code, length(x.code)) = x.code
       ORDER BY length(x.code) DESC LIMIT 1) r ON true
   WHERE g.tenant_id = _tenant;
END $function$;
REVOKE ALL ON FUNCTION public.gl_account_references() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_account_references() TO authenticated;

-- 2442, 244200 et 24420000 désignent le même compte : avertissement, réglable comme les autres règles.
INSERT INTO public.framework_quality_rules (framework_code, rule_code, label, severity, params)
SELECT f.code, 'SAME_ROOT', 'Comptes de même racine', 'warning', '{}'
  FROM public.accounting_frameworks f WHERE EXISTS (SELECT 1 FROM public.framework_quality_rules q WHERE q.framework_code = f.code);
SELECT qerp_module_internal.patch_function('qerp_module_internal.chart_of_accounts_issues()', $o$_parent text; _solde numeric;$o$, $n$_parent text; _solde numeric; _racines jsonb;$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.chart_of_accounts_issues()', $o$    IF _a.parent_id IS NOT NULL THEN
      SELECT p.code INTO _parent$o$, $n$    IF NOT _a.is_header THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'SAME_ROOT');
      IF _sev IS NOT NULL THEN
        IF _racines ? public.account_code_root(_a.code) THEN
          account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Comptes de même racine';
          detail := 'Même racine ' || public.account_code_root(_a.code) || ' : ' || (_racines ->> public.account_code_root(_a.code)); suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
        END IF;
      END IF;
    END IF;

    IF _a.parent_id IS NOT NULL THEN
      SELECT p.code INTO _parent$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.chart_of_accounts_issues()', $o$  _fw := public.chart_framework(_tenant);$o$, $n$  _fw := public.chart_framework(_tenant);
  -- Racines portées par plusieurs comptes, lues une seule fois.
  SELECT COALESCE(jsonb_object_agg(x.racine, x.codes), '{}') INTO _racines FROM (
    SELECT public.account_code_root(g.code) AS racine, string_agg(g.code, ', ' ORDER BY g.code) AS codes FROM public.gl_accounts g
     WHERE g.tenant_id = _tenant AND g.is_active AND NOT g.is_header GROUP BY 1 HAVING count(*) > 1) x;$n$);
