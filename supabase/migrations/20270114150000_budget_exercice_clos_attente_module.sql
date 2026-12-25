-- V475 — Grand livre + Budget (audit 63), exercice clos, écritures en attente, module désactivé.
-- D5.  Un budget ne s'approuve ni ne se révise sur un exercice clos.
-- D8.  Une écriture « en attente » de transfert au grand livre est déjà une dépense acceptée : elle compte au
--      réalisé budgétaire. Regroupée, elle devient « consolidée » et c'est l'écriture de regroupement qui compte.
-- D13. Société sans module Budget : aucun contrôle ne bloque.

-- Remplace un fragment unique dans une fonction ; échoue si l'ancre manque ou se répète.
CREATE FUNCTION qerp_module_internal.patch_function(_fn regprocedure, _old text, _new text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF (length(_def) - length(replace(_def, _old, ''))) / length(_old) <> 1 THEN
    RAISE EXCEPTION 'patch_function % : ancre absente ou répétée (%)', _fn, left(_old, 60);
  END IF;
  EXECUTE replace(_def, _old, _new);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.patch_function(regprocedure, text, text) FROM PUBLIC;

-- ─── D13 : module actif pour une société donnée (les déclencheurs n'ont pas toujours de session) ───
CREATE FUNCTION qerp_module_internal.tenant_module_active(_tenant uuid, _module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenant_modules m JOIN public.company_setup s ON s.tenant_id = m.tenant_id
                  WHERE m.tenant_id = _tenant AND s.status = 'complete'
                    AND m.module_name = public.canonical_company_module(_module) AND m.status = 'active')
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.tenant_module_active(uuid, text) FROM PUBLIC;

SELECT qerp_module_internal.patch_function('public.check_budget_on_po()'::regprocedure,
  $a$IF _mode = 'off' OR NEW.status NOT IN$a$,
  $b$IF _mode = 'off' OR NOT qerp_module_internal.tenant_module_active(NEW.tenant_id, 'Budget') OR NEW.status NOT IN$b$);
SELECT qerp_module_internal.patch_function('public.check_budget_on_pr()'::regprocedure,
  $a$IF _s.control_mode = 'off' OR NOT _s.control_requisitions$a$,
  $b$IF _s.control_mode = 'off' OR NOT qerp_module_internal.tenant_module_active(NEW.tenant_id, 'Budget') OR NOT _s.control_requisitions$b$);

-- ─── D8 : réalisé = comptabilisé + en attente de transfert ───
CREATE OR REPLACE FUNCTION public.budget_actual(_tenant uuid, _code text, _from date, _to date, _value uuid DEFAULT NULL::uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(sum(CASE WHEN g.normal_balance = 'credit' THEN l.credit - l.debit ELSE l.debit - l.credit END), 0)
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
    JOIN public.gl_accounts g ON g.id = l.account_id
   WHERE e.tenant_id = _tenant AND e.status IN ('posted', 'reversed', 'pending') AND e.source <> 'year_end_result' AND e.entry_date BETWEEN _from AND _to AND g.code LIKE _code || '%'
     AND (_value IS NULL OR EXISTS (SELECT 1 FROM public.journal_line_analytics la WHERE la.line_id = l.id AND la.value_id = ANY (public.analytic_value_scope(_value))))
$function$;

-- ─── D5 : exercice clos ───
CREATE FUNCTION qerp_module_internal.budget_assert_year_open(_tenant uuid, _year text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.fiscal_years f WHERE f.tenant_id = _tenant AND (f.code = _year OR f.code LIKE _year || '-%') AND f.status = 'closed') THEN
    RAISE EXCEPTION 'L''exercice % est clos : son budget ne s''approuve plus et ne se révise plus', _year USING ERRCODE = 'QG024';
  END IF;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.budget_assert_year_open(uuid, text) FROM PUBLIC;

SELECT qerp_module_internal.patch_function('qerp_module_internal.budget_approve(uuid, boolean)'::regprocedure,
  $a$IF _b.status <> 'submitted' THEN RAISE EXCEPTION$a$,
  $b$PERFORM qerp_module_internal.budget_assert_year_open(_b.tenant_id, _b.fiscal_year);
  IF _b.status <> 'submitted' THEN RAISE EXCEPTION$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.budget_revise_line(uuid, numeric, text)'::regprocedure,
  $a$IF _b.status <> 'approved' THEN RAISE EXCEPTION$a$,
  $b$PERFORM qerp_module_internal.budget_assert_year_open(_b.tenant_id, _b.fiscal_year);
  IF _b.status <> 'approved' THEN RAISE EXCEPTION$b$);
-- Une demande de révision déposée avant la clôture ne se valide plus après ; la refuser reste possible.
SELECT qerp_module_internal.patch_function('qerp_module_internal.budget_revision_decide(uuid, boolean, text)'::regprocedure,
  $a$IF _r.created_by = auth.uid() THEN$a$,
  $b$IF _approve THEN
    PERFORM qerp_module_internal.budget_assert_year_open(b.tenant_id, b.fiscal_year)
       FROM public.budget_lines l JOIN public.budgets b ON b.id = l.budget_id WHERE l.id = _r.budget_line_id;
  END IF;
  IF _r.created_by = auth.uid() THEN$b$);
