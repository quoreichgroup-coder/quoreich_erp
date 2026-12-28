-- V531 : longueur des numéros de compte par société et zéros automatiques (audit 70, lot B ; décisions N1 à N3 du
-- propriétaire, 27/12/2026). L'utilisateur tape 2442, QERP enregistre 24420000. Sans réglage, la longueur reste libre et
-- rien ne change. Les comptes de regroupement gardent leur numéro court, comme les comptes de type Total de Sage 100.

CREATE TABLE public.gl_account_code_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  code_length integer CHECK (code_length BETWEEN 3 AND 13),
  allow_letters boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id)
);
COMMENT ON TABLE public.gl_account_code_settings IS 'Numérotation des comptes généraux (V531) : longueur fixe ou libre (NULL), lettres permises ; écrite par set_gl_account_code_settings';
ALTER TABLE public.gl_account_code_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_account_code_settings FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.gl_account_code_settings AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_insert ON public.gl_account_code_settings AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_update ON public.gl_account_code_settings AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('GL'))) WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_delete ON public.gl_account_code_settings AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('GL')));
REVOKE ALL ON public.gl_account_code_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_account_code_settings TO authenticated;

-- Numéro complété selon le réglage de la société. Longueur libre : le numéro ne change pas.
CREATE FUNCTION public.complete_gl_account_code(_tenant uuid, _code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((
    SELECT CASE WHEN s.code_length IS NOT NULL AND x.c <> '' AND length(x.c) < s.code_length THEN rpad(x.c, s.code_length, '0') ELSE x.c END
      FROM public.gl_account_code_settings s
      CROSS JOIN LATERAL (SELECT CASE WHEN s.allow_letters THEN upper(regexp_replace(_code, '\s', '', 'g'))
                                      WHEN s.code_length IS NOT NULL THEN regexp_replace(_code, '\s', '', 'g') ELSE _code END AS c) x
     WHERE s.tenant_id = _tenant), _code)
$$;
REVOKE ALL ON FUNCTION public.complete_gl_account_code(uuid, text) FROM PUBLIC, anon, authenticated;

-- Compte désigné par un numéro tapé court ou complet ; un compte imputable passe avant un regroupement de même racine.
CREATE FUNCTION public.resolve_gl_account(_tenant uuid, _code text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT g.id FROM public.gl_accounts g, (SELECT public.complete_gl_account_code(_tenant, btrim(_code)) AS c) x
   WHERE g.tenant_id = _tenant AND g.code IN (btrim(_code), x.c)
   ORDER BY g.is_header, (g.code = x.c) DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.resolve_gl_account(uuid, text) FROM PUBLIC, anon, authenticated;

-- Format des numéros : celui du référentiel, élargi aux lettres si la société les permet.
CREATE FUNCTION qerp_module_internal.gl_account_code_pattern(_tenant uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN s.allow_letters THEN replace(r.params ->> 'pattern', '[0-9]', '[0-9A-Z]') ELSE r.params ->> 'pattern' END
    FROM public.framework_quality_rules r LEFT JOIN public.gl_account_code_settings s ON s.tenant_id = _tenant
   WHERE public.caller_tenant_matches(_tenant) AND r.rule_code = 'CODE_FORMAT' AND r.framework_code = qerp_module_internal.chart_framework(_tenant)
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.gl_account_code_pattern(uuid) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.gl_account_code_pattern(_tenant uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('GL'); RETURN qerp_module_internal.gl_account_code_pattern($1); END;$$;
REVOKE ALL ON FUNCTION public.gl_account_code_pattern(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_account_code_pattern(uuid) TO authenticated;

-- Tout compte créé, réactivé ou rendu imputable prend la longueur de la société, quel que soit le chemin.
SELECT qerp_module_internal.patch_function('public.default_gl_account_fields()', $o$  _v jsonb;
BEGIN$o$, $n$  _v jsonb;
  _length integer;
BEGIN$n$);
SELECT qerp_module_internal.patch_function('public.default_gl_account_fields()', $o$  IF NEW.chart_id IS NULL THEN$o$, $n$  IF NOT NEW.is_header AND (TG_OP = 'INSERT' OR NEW.code IS DISTINCT FROM OLD.code OR OLD.is_header OR (NEW.is_active AND NOT OLD.is_active)) THEN
    NEW.code := public.complete_gl_account_code(NEW.tenant_id, NEW.code);
    SELECT s.code_length INTO _length FROM public.gl_account_code_settings s WHERE s.tenant_id = NEW.tenant_id;
    IF length(NEW.code) > _length THEN
      RAISE EXCEPTION 'Numéro « % » trop long : % caractères au plus dans cette société', NEW.code, _length
        USING ERRCODE = 'QG019', HINT = 'La longueur se règle dans Paramètres → Comptabilisation.';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.code IS DISTINCT FROM OLD.code
       AND EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.tenant_id = NEW.tenant_id AND g.code = NEW.code AND g.id <> NEW.id) THEN
      RAISE EXCEPTION 'Le numéro % existe déjà : le compte % ne peut pas le prendre', NEW.code, OLD.code USING ERRCODE = 'QG019';
    END IF;
  END IF;
  IF NEW.chart_id IS NULL THEN$n$);

-- Un compte mouvementé garde son numéro ; seul son complément de zéros est admis, car le compte reste le même.
SELECT qerp_module_internal.patch_function('public.guard_gl_account()', $o$      SELECT r.params ->> 'pattern' INTO _pattern FROM public.framework_quality_rules r WHERE r.framework_code = _fw AND r.rule_code = 'CODE_FORMAT';$o$,
  $n$      _pattern := public.gl_account_code_pattern(NEW.tenant_id);$n$);
SELECT qerp_module_internal.patch_function('public.guard_gl_account()', $o$    IF _used AND (NEW.code IS DISTINCT FROM OLD.code OR NEW.account_type IS DISTINCT FROM OLD.account_type) THEN$o$,
  $n$    IF _used AND ((NEW.code IS DISTINCT FROM OLD.code AND NOT public.gl_account_code_completes(NEW.tenant_id, OLD.code, NEW.code))
                  OR NEW.account_type IS DISTINCT FROM OLD.account_type) THEN$n$);
SELECT qerp_module_internal.patch_function('public.guard_gl_account()', $o$  IF NEW.parent_id IS NOT NULL THEN$o$,
  $n$  -- Pendant un complément de numéros, parents et enfants changent l'un après l'autre : le lien est vérifié avant (V532).
  IF NEW.parent_id IS NOT NULL AND NOT (TG_OP = 'UPDATE' AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id
       AND NEW.code IS DISTINCT FROM OLD.code AND public.gl_account_code_completes(NEW.tenant_id, OLD.code, NEW.code)) THEN$n$);
CREATE FUNCTION qerp_module_internal.gl_account_code_completes(_tenant uuid, _old text, _new text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.caller_tenant_matches(_tenant) AND length(_new) > length(_old) AND _new = public.complete_gl_account_code(_tenant, _old)
     AND EXISTS (SELECT 1 FROM public.gl_account_code_settings s WHERE s.tenant_id = _tenant AND s.code_length = length(_new))
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.gl_account_code_completes(uuid, text, text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.gl_account_code_completes(_tenant uuid, _old text, _new text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('GL'); RETURN qerp_module_internal.gl_account_code_completes($1,$2,$3); END;$$;
REVOKE ALL ON FUNCTION public.gl_account_code_completes(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_account_code_completes(uuid, text, text) TO authenticated;

CREATE FUNCTION public.set_gl_account_code_settings(_length integer, _allow_letters boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _bad text; _n integer;
BEGIN
  PERFORM public.require_company_module('GL');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.chart_admin') THEN
    RAISE EXCEPTION 'Droit insuffisant : administrer les plans comptables' USING ERRCODE = '42501';
  END IF;
  IF _length IS NOT NULL AND _length NOT BETWEEN 3 AND 13 THEN
    RAISE EXCEPTION 'Longueur des comptes : de 3 à 13 caractères, ou libre' USING ERRCODE = 'QG019';
  END IF;
  -- Même verrou que les créations de comptes : aucun numéro court ne se glisse pendant le contrôle.
  LOCK TABLE public.gl_accounts IN SHARE ROW EXCLUSIVE MODE;
  SELECT string_agg(x.code, ', ' ORDER BY x.code) FILTER (WHERE x.n <= 5), count(*) INTO _bad, _n FROM (
    SELECT g.code, row_number() OVER (ORDER BY g.code) AS n FROM public.gl_accounts g
     WHERE g.tenant_id = _tenant AND g.is_active AND NOT g.is_header AND length(g.code) <> _length) x;
  IF _n > 0 THEN
    RAISE EXCEPTION '% compte(s) n''ont pas % caractères (%) : utiliser « Compléter les numéros »', _n, _length, _bad || CASE WHEN _n > 5 THEN '…' ELSE '' END
      USING ERRCODE = 'QG019';
  END IF;
  IF NOT COALESCE(_allow_letters, false) THEN
    SELECT string_agg(g.code, ', ' ORDER BY g.code) INTO _bad FROM public.gl_accounts g WHERE g.tenant_id = _tenant AND g.is_active AND g.code ~ '[A-Za-z]';
    IF _bad IS NOT NULL THEN RAISE EXCEPTION 'Des comptes portent des lettres : %', left(_bad, 200) USING ERRCODE = 'QG019'; END IF;
  END IF;
  INSERT INTO public.gl_account_code_settings AS s (tenant_id, code_length, allow_letters, updated_by)
  VALUES (_tenant, _length, COALESCE(_allow_letters, false), auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET code_length = EXCLUDED.code_length, allow_letters = EXCLUDED.allow_letters, updated_at = now(), updated_by = EXCLUDED.updated_by;
END $function$;
REVOKE ALL ON FUNCTION public.set_gl_account_code_settings(integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_gl_account_code_settings(integer, boolean) TO authenticated;

-- Création par un référentiel : les comptes prennent la longueur de la société, les rôles les retrouvent.
SELECT qerp_module_internal.patch_function('public.apply_accounting_framework_to(uuid,text,uuid)',
  $o$g.tenant_id = _tenant AND g.code = d.account_code$o$, $n$g.id = public.resolve_gl_account(_tenant, d.account_code)$n$);

-- Remplacement d'un compte.
SELECT qerp_module_internal.patch_function('qerp_module_internal.replace_gl_account(uuid,text,text,text)',
  $o$    SELECT r.params ->> 'pattern' INTO _pattern FROM public.framework_quality_rules r WHERE r.framework_code = _fw AND r.rule_code = 'CODE_FORMAT';
  END IF;$o$, $n$    _pattern := qerp_module_internal.gl_account_code_pattern(_tenant);
  END IF;
  _new_code := public.complete_gl_account_code(_tenant, btrim(_new_code));$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.chart_of_accounts_issues()',
  $o$  SELECT r.params ->> 'pattern' INTO _pattern FROM public.framework_quality_rules r WHERE r.framework_code = _fw AND r.rule_code = 'CODE_FORMAT';$o$,
  $n$  _pattern := qerp_module_internal.gl_account_code_pattern(_tenant);$n$);

-- Import d'un plan : le numéro du fichier est gardé, le numéro complété est contrôlé puis créé.
ALTER TABLE public.chart_import_rows ADD COLUMN source_code text;
COMMENT ON COLUMN public.chart_import_rows.source_code IS 'Numéro lu dans le fichier, quand QERP l''a complété (V531)';
SELECT qerp_module_internal.patch_function('public.chart_import_check(uuid)', $o$  _parent text; _required text;$o$, $n$  _parent text; _required text; _length integer;$n$);
SELECT qerp_module_internal.patch_function('public.chart_import_check(uuid)',
  $o$    SELECT q.params ->> 'pattern' INTO _pattern FROM public.framework_quality_rules q WHERE q.framework_code = _fw AND q.rule_code = 'CODE_FORMAT';$o$,
  $n$    _pattern := qerp_module_internal.gl_account_code_pattern(_r.tenant_id);$n$);
SELECT qerp_module_internal.patch_function('public.chart_import_check(uuid)',
  $o$  FOR _row IN SELECT * FROM public.chart_import_rows WHERE run_id = _run ORDER BY line_no LOOP$o$,
  $n$  SELECT s.code_length INTO _length FROM public.gl_account_code_settings s WHERE s.tenant_id = _r.tenant_id;
  UPDATE public.chart_import_rows i SET source_code = i.code, code = public.complete_gl_account_code(_r.tenant_id, i.code)
   WHERE i.run_id = _run AND NOT i.is_header AND i.code IS NOT NULL AND public.complete_gl_account_code(_r.tenant_id, i.code) <> i.code;
  UPDATE public.chart_import_rows i SET parent_code = public.complete_gl_account_code(_r.tenant_id, i.parent_code)
   WHERE i.run_id = _run AND i.parent_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.tenant_id = _r.tenant_id AND g.code = i.parent_code)
     AND NOT EXISTS (SELECT 1 FROM public.chart_import_rows o WHERE o.run_id = _run AND o.code = i.parent_code)
     AND (EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.tenant_id = _r.tenant_id AND g.code = public.complete_gl_account_code(_r.tenant_id, i.parent_code))
       OR EXISTS (SELECT 1 FROM public.chart_import_rows o WHERE o.run_id = _run AND o.code = public.complete_gl_account_code(_r.tenant_id, i.parent_code)));

  FOR _row IN SELECT * FROM public.chart_import_rows WHERE run_id = _run ORDER BY line_no LOOP$n$);
SELECT qerp_module_internal.patch_function('public.chart_import_check(uuid)', $o$    IF COALESCE(btrim(_row.name), '') = '' THEN _m$o$,
  $n$    IF NOT _row.is_header AND length(_row.code) > _length THEN
      _m := array_append(_m, ('Numéro trop long : ' || _length || ' caractères au plus dans cette société')::text); _err := true;
    ELSIF _row.source_code IS NOT NULL AND _row.code = public.complete_gl_account_code(_r.tenant_id, _row.source_code) AND _row.code <> _row.source_code THEN
      _m := array_append(_m, ('Numéro complété : ' || _row.source_code || ' devient ' || _row.code)::text);
    END IF;
    IF COALESCE(btrim(_row.name), '') = '' THEN _m$n$);

-- Correspondances et migration de plan.
SELECT qerp_module_internal.patch_function('qerp_module_internal.import_chart_mapping_lines(uuid,jsonb)',
  $o$g.tenant_id = _m.tenant_id AND g.code = i.source_code$o$, $n$g.id = public.resolve_gl_account(_m.tenant_id, i.source_code)$n$);
CREATE OR REPLACE FUNCTION public.chart_migration_plan(_mapping uuid, _date date)
 RETURNS TABLE(source_account_id uuid, source_code text, source_name text, target_code text, target_name text, target_type text, target_account_id uuid, ratio numeric, action text, balance numeric, moved numeric, roles text, problem text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT * FROM public.chart_mappings WHERE id = _mapping),
  l AS (
    SELECT cl.*, public.complete_gl_account_code(g.tenant_id, cl.target_code) AS tcode, g.code AS scode, g.name AS sname,
           row_number() OVER (PARTITION BY cl.source_account_id ORDER BY cl.ratio, cl.target_code) AS rang,
           count(*) OVER (PARTITION BY cl.source_account_id) AS nb
      FROM public.chart_mapping_lines cl JOIN m ON m.id = cl.mapping_id
      JOIN public.gl_accounts g ON g.id = cl.source_account_id
     WHERE cl.status = 'validated'),
  s AS (
    SELECT j.account_id, sum(j.debit - j.credit) AS solde
      FROM public.journal_lines j JOIN public.journal_entries e ON e.id = j.entry_id JOIN m ON m.tenant_id = e.tenant_id
     WHERE e.status IN ('posted', 'reversed') AND e.entry_date <= _date
     GROUP BY j.account_id)
  SELECT l.source_account_id, l.scode, l.sname, l.tcode, l.target_name, l.target_type, t.id, l.ratio,
         CASE WHEN l.tcode = l.scode THEN 'same' WHEN t.id IS NULL THEN 'create' ELSE 'reuse' END,
         COALESCE(s.solde, 0),
         CASE WHEN l.tcode = l.scode THEN 0
              WHEN l.rang < l.nb THEN round(COALESCE(s.solde, 0) * l.ratio / 100, 2)
              ELSE COALESCE(s.solde, 0) - COALESCE((SELECT sum(round(COALESCE(s.solde, 0) * o.ratio / 100, 2)) FROM l o
                                                     WHERE o.source_account_id = l.source_account_id AND o.rang < l.nb), 0) END,
         (SELECT string_agg(p.role_code, ', ' ORDER BY p.role_code) FROM public.tenant_posting_accounts p WHERE p.gl_account_id = l.source_account_id AND l.tcode <> l.scode AND l.rang = l.nb),
         CASE WHEN t.id IS NOT NULL AND t.is_header AND l.tcode <> l.scode THEN 'Cible ' || l.tcode || ' : compte de regroupement'
              WHEN t.id IS NOT NULL AND t.posting_mode = 'blocked' AND l.tcode <> l.scode THEN 'Cible ' || l.tcode || ' : imputation bloquée'
              WHEN t.id IS NOT NULL AND t.replaced_by IS NOT NULL THEN 'Cible ' || l.tcode || ' : compte déjà remplacé'
         END
    FROM l
    CROSS JOIN m
    LEFT JOIN public.gl_accounts t ON t.tenant_id = m.tenant_id AND t.code = l.tcode
    LEFT JOIN s ON s.account_id = l.source_account_id
   ORDER BY l.scode, l.rang
$function$;

-- Numéros cités par un fichier ou un paramètre : tapés courts, ils désignent le compte complété.
SELECT qerp_module_internal.patch_function('public.budget_import_resolve(uuid,jsonb,boolean,text)',
  $o$g.tenant_id = _tenant AND g.code = _code AND g.is_active$o$, $n$g.id = public.resolve_gl_account(_tenant, _code) AND g.is_active$n$);
SELECT qerp_module_internal.patch_function('public.prepare_gl_entry_import(text,jsonb)',
  $o$WHERE tenant_id = _tenant AND code = _code$o$, $n$WHERE id = public.resolve_gl_account(_tenant, _code)$n$);
SELECT qerp_module_internal.patch_function('public.prepare_gl_opening_import(date,text,jsonb)',
  $o$WHERE tenant_id = _tenant AND code = _code$o$, $n$WHERE id = public.resolve_gl_account(_tenant, _code)$n$);
SELECT qerp_module_internal.patch_function('public.withholding_account(uuid,uuid)',
  $o$g.tenant_id = _tenant AND g.code = btrim(_code)$o$, $n$g.id = public.resolve_gl_account(_tenant, _code)$n$);
SELECT qerp_module_internal.patch_function('public.hr_component_posting_account(uuid,text,text)',
  $o$WHERE tenant_id = _tenant AND code = _code$o$, $n$WHERE id = public.resolve_gl_account(_tenant, _code)$n$);
SELECT qerp_module_internal.patch_function('public.payroll_rule_version_issues(uuid)',
  $o$g.tenant_id = _v.tenant_id AND g.code = btrim(_key)$o$, $n$g.id = public.resolve_gl_account(_v.tenant_id, _key)$n$);
SELECT qerp_module_internal.patch_function('public.payroll_preparation(uuid)',
  $o$g.tenant_id = _tenant AND g.code = btrim(l.definition_snapshot->>'gl_account_code')$o$, $n$g.id = public.resolve_gl_account(_tenant, l.definition_snapshot->>'gl_account_code')$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.precheck_payroll_run(uuid)',
  $o$g.tenant_id = _tenant AND g.code = btrim(l.definition_snapshot->>'gl_account_code')$o$, $n$g.id = public.resolve_gl_account(_tenant, l.definition_snapshot->>'gl_account_code')$n$);
SELECT qerp_module_internal.patch_function('public.set_payroll_salary_advance_component(uuid)',
  $o$g.tenant_id=_tenant AND g.code=_code$o$, $n$g.id=public.resolve_gl_account(_tenant,_code)$n$);
SELECT qerp_module_internal.patch_function('public.propose_payroll_salary_advance_recovery(uuid,uuid,numeric,text)',
  $o$c.gl_account_code=g.code$o$, $n$public.resolve_gl_account(_tenant,c.gl_account_code)=g.id$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.guard_payroll_salary_advance_component()',
  $o$NEW.gl_account_code IS DISTINCT FROM (
      SELECT g.code FROM public.gl_accounts g WHERE$o$, $n$public.resolve_gl_account(_tenant,NEW.gl_account_code) IS DISTINCT FROM (
      SELECT g.id FROM public.gl_accounts g WHERE$n$);

SELECT public.install_tenant_isolation_triggers();
