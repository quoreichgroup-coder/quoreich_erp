-- V532 : compléter les numéros d'un plan existant (audit 70, lot C ; décision N4 du propriétaire, 27/12/2026).
-- Simulation, conflits listés, application par une deuxième personne. Le compte garde son identité : aucune écriture,
-- aucun solde déplacé. L'ancien numéro reste dans l'historique du compte. Un numéro ne peut que s'allonger.

CREATE TABLE public.gl_code_completions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  target_length integer NOT NULL CHECK (target_length BETWEEN 3 AND 13),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  status text NOT NULL DEFAULT 'simulated' CHECK (status IN ('simulated', 'applied', 'cancelled')),
  plan jsonb NOT NULL,
  blocking integer NOT NULL DEFAULT 0,
  simulated_by uuid REFERENCES auth.users(id),
  simulated_at timestamptz NOT NULL DEFAULT now(),
  applied_by uuid REFERENCES auth.users(id),
  applied_at timestamptz
);
COMMENT ON TABLE public.gl_code_completions IS 'Compléments de numéros de compte (V532) : simulés puis appliqués par les seules fonctions';
CREATE UNIQUE INDEX gl_code_completions_en_cours ON public.gl_code_completions (tenant_id) WHERE status = 'simulated';
ALTER TABLE public.gl_code_completions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_code_completions FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.gl_code_completions AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_insert ON public.gl_code_completions AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_update ON public.gl_code_completions AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('GL'))) WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_delete ON public.gl_code_completions AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('GL')));
REVOKE ALL ON public.gl_code_completions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_code_completions TO authenticated;

-- Une ligne par compte actif imputable. Regroupements et comptes désactivés gardent leur numéro.
CREATE FUNCTION qerp_module_internal.gl_code_completion_plan(_tenant uuid, _length integer)
RETURNS TABLE(account_id uuid, old_code text, new_code text, name text, action text, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH a AS MATERIALIZED (
    SELECT g.id, g.code, g.name, g.parent_id, (g.is_active AND NOT g.is_header) AS vise,
           CASE WHEN g.is_active AND NOT g.is_header AND length(g.code) < _length THEN rpad(g.code, _length, '0') ELSE g.code END AS neuf
      FROM public.gl_accounts g WHERE g.tenant_id = _tenant),
  -- Rubriques d'états, notes annexes et règles analytiques se reconnaissent au début du numéro.
  p AS MATERIALIZED (
    SELECT 'l''état ' || r.layout_code AS ou, r.prefix FROM public.report_line_rules r
    UNION SELECT 'la note annexe ' || n.note_code, x FROM public.annex_note_groups n, unnest(n.prefixes) x
    UNION SELECT 'l''axe analytique ' || x.code, r.account_prefix FROM public.analytic_rules r JOIN public.analytic_axes x ON x.id = r.axis_id WHERE x.tenant_id = _tenant)
  SELECT a.id, a.code, a.neuf, a.name, CASE WHEN a.neuf = a.code THEN 'same' ELSE 'complete' END,
         CASE
           WHEN length(a.code) > _length THEN 'Numéro de plus de ' || _length || ' caractères : choisir une longueur plus grande'
           WHEN EXISTS (SELECT 1 FROM a b WHERE b.neuf = a.neuf AND b.id <> a.id) THEN
             'Même numéro que ' || (SELECT string_agg(b.code, ', ' ORDER BY b.code) FROM a b WHERE b.neuf = a.neuf AND b.id <> a.id)
             || ' après complément : remplacer, désactiver ou regrouper l''un des comptes'
           WHEN a.parent_id IS NOT NULL AND NOT public.account_code_is_ancestor((SELECT b.neuf FROM a b WHERE b.id = a.parent_id), a.neuf) THEN
             'Le compte parent ne regrouperait plus ce numéro : corriger le rattachement'
           WHEN a.neuf <> a.code AND EXISTS (SELECT 1 FROM p WHERE a.neuf LIKE p.prefix || '%' AND a.code NOT LIKE p.prefix || '%') THEN
             'Changerait de rubrique dans ' || (SELECT string_agg(DISTINCT p.ou, ', ') FROM p WHERE a.neuf LIKE p.prefix || '%' AND a.code NOT LIKE p.prefix || '%')
             || ' : utiliser un compte plus précis'
         END
    FROM a WHERE a.vise ORDER BY a.code
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.gl_code_completion_plan(uuid, integer) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION qerp_module_internal.gl_code_completion_tenant() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('GL');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.reclassify') THEN
    RAISE EXCEPTION 'Droit insuffisant : migrer le plan comptable' USING ERRCODE = '42501';
  END IF;
  RETURN _tenant;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.gl_code_completion_tenant() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.simulate_gl_code_completion(_length integer, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$ /* company_module_guard */
DECLARE _tenant uuid := qerp_module_internal.gl_code_completion_tenant(); _plan jsonb; _id uuid;
BEGIN
  IF _length IS NULL OR _length NOT BETWEEN 3 AND 13 THEN RAISE EXCEPTION 'Longueur des comptes : de 3 à 13 caractères' USING ERRCODE = 'QG022'; END IF;
  IF COALESCE(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = 'QG022'; END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.old_code), '[]') INTO _plan FROM qerp_module_internal.gl_code_completion_plan(_tenant, _length) x;
  IF jsonb_array_length(_plan) = 0 THEN RAISE EXCEPTION 'Aucun compte actif à compléter' USING ERRCODE = 'QG022'; END IF;
  UPDATE public.gl_code_completions SET status = 'cancelled' WHERE tenant_id = _tenant AND status = 'simulated';
  INSERT INTO public.gl_code_completions (tenant_id, target_length, reason, plan, blocking, simulated_by)
  VALUES (_tenant, _length, btrim(_reason), _plan, (SELECT count(*) FROM jsonb_array_elements(_plan) x WHERE x ->> 'problem' IS NOT NULL), auth.uid())
  RETURNING id INTO _id;
  RETURN _id;
END $function$;

CREATE FUNCTION public.apply_gl_code_completion(_completion uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$ /* company_module_guard */
DECLARE _tenant uuid := qerp_module_internal.gl_code_completion_tenant(); _c public.gl_code_completions%ROWTYPE; _n integer; _avant jsonb; _fw text; _ecart text;
BEGIN
  SELECT * INTO _c FROM public.gl_code_completions WHERE id = _completion AND tenant_id = _tenant FOR UPDATE;
  IF _c.id IS NULL THEN RAISE EXCEPTION 'Simulation introuvable' USING ERRCODE = 'QG022'; END IF;
  IF _c.status <> 'simulated' THEN RAISE EXCEPTION 'Seule une simulation en cours s''applique' USING ERRCODE = 'QG022'; END IF;
  IF (public.chart_import_setting(_tenant)).migration_second_person AND _c.simulated_by = auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : une autre personne que celle qui a simulé doit appliquer' USING ERRCODE = 'QG022';
  END IF;
  IF _c.blocking > 0 THEN RAISE EXCEPTION '% compte(s) en anomalie : corriger puis simuler à nouveau', _c.blocking USING ERRCODE = 'QG022'; END IF;
  LOCK TABLE public.gl_accounts IN SHARE ROW EXCLUSIVE MODE;
  IF (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.old_code), '[]') FROM qerp_module_internal.gl_code_completion_plan(_tenant, _c.target_length) x) IS DISTINCT FROM _c.plan THEN
    RAISE EXCEPTION 'Le plan comptable a changé depuis la simulation : simuler à nouveau' USING ERRCODE = 'QG022';
  END IF;

  -- Comptes couverts par chaque ligne de budget : la liste doit être la même après.
  SELECT COALESCE(jsonb_object_agg(b.id, (SELECT jsonb_agg(s ORDER BY s) FROM unnest(qerp_module_internal.gl_account_scope(_tenant, b.code)) s)), '{}') INTO _avant
    FROM (SELECT DISTINCT g.id, g.code FROM public.budget_lines l JOIN public.gl_accounts g ON g.id = l.gl_account_id WHERE g.tenant_id = _tenant) b;
  -- Un rattachement que seul le début du numéro portait devient explicite s'il se perdait (6051001 et 60510011 à 8 chiffres).
  _fw := qerp_module_internal.chart_framework(_tenant);
  UPDATE public.gl_accounts e SET parent_id = (
      SELECT p.id FROM public.gl_accounts p WHERE p.tenant_id = _tenant AND p.id <> e.id AND public.gl_account_groups(_fw, p.code, e.code)
       ORDER BY length(public.account_code_root(p.code)) DESC, length(p.code) DESC LIMIT 1)
   WHERE e.tenant_id = _tenant AND e.parent_id IS NULL AND e.is_active AND NOT e.is_header
     AND EXISTS (SELECT 1 FROM public.gl_accounts p WHERE p.tenant_id = _tenant AND p.id <> e.id AND p.is_active AND NOT p.is_header
                    AND public.gl_account_groups(_fw, p.code, e.code)
                    AND NOT public.gl_account_groups(_fw, rpad(p.code, _c.target_length, '0'), rpad(e.code, _c.target_length, '0')));

  INSERT INTO public.gl_account_code_settings AS s (tenant_id, code_length, updated_by) VALUES (_tenant, _c.target_length, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET code_length = EXCLUDED.code_length, updated_at = now(), updated_by = EXCLUDED.updated_by;
  UPDATE public.gl_accounts g SET code = x.new_code
    FROM jsonb_to_recordset(_c.plan) AS x(account_id uuid, new_code text, action text)
   WHERE g.id = x.account_id AND g.tenant_id = _tenant AND x.action = 'complete';
  GET DIAGNOSTICS _n = ROW_COUNT;

  SELECT string_agg(g.code, ', ' ORDER BY g.code) INTO _ecart FROM jsonb_each(_avant) v JOIN public.gl_accounts g ON g.id = v.key::uuid
   WHERE (SELECT jsonb_agg(s ORDER BY s) FROM unnest(qerp_module_internal.gl_account_scope(_tenant, g.code)) s) IS DISTINCT FROM v.value;
  IF _ecart IS NOT NULL THEN
    RAISE EXCEPTION 'Le budget ne couvrirait plus les mêmes comptes (%) : rattacher les sous-comptes à leur compte parent, puis simuler à nouveau', _ecart USING ERRCODE = 'QG022';
  END IF;
  UPDATE public.gl_code_completions SET status = 'applied', applied_by = auth.uid(), applied_at = now() WHERE id = _completion;
  RETURN jsonb_build_object('comptes_completes', _n, 'longueur', _c.target_length);
END $function$;

CREATE FUNCTION public.cancel_gl_code_completion(_completion uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$ /* company_module_guard */
DECLARE _tenant uuid := qerp_module_internal.gl_code_completion_tenant();
BEGIN
  UPDATE public.gl_code_completions SET status = 'cancelled' WHERE id = _completion AND tenant_id = _tenant AND status = 'simulated';
  IF NOT FOUND THEN RAISE EXCEPTION 'Aucune simulation en cours à annuler' USING ERRCODE = 'QG022'; END IF;
END $function$;

REVOKE ALL ON FUNCTION public.simulate_gl_code_completion(integer, text), public.apply_gl_code_completion(uuid), public.cancel_gl_code_completion(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.simulate_gl_code_completion(integer, text), public.apply_gl_code_completion(uuid), public.cancel_gl_code_completion(uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
