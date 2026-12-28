-- V534 : règles d'accès du grand livre évaluées une fois par requête, au lieu d'une fois par ligne.
-- get_user_tenant_id(auth.uid()), has_permission(auth.uid(), 'droit') et is_tenant_admin() ne dépendent d'aucune colonne :
-- écrites « (SELECT …) », PostgreSQL les calcule une seule fois. Les lignes visibles et les droits ne changent pas.
-- Mesuré : lire un compte coûtait 0,2 ms de contrôle par ligne, soit 0,2 s pour un plan de 1 000 comptes.
DO $$
DECLARE
  _p record; _q text; _c text;
  _appel constant text := '((?:public\.)?(?:get_user_tenant_id\(auth\.uid\(\)\)|has_permission\(auth\.uid\(\), ''[a-z0-9_.]+''::text\)|is_tenant_admin\(\)))';
BEGIN
  FOR _p IN
    SELECT p.tablename, p.policyname, p.qual, p.with_check FROM pg_policies p
     WHERE p.schemaname = 'public'
       AND p.tablename ~ '^(gl_|journal_|tenant_journals$|charts$|chart_|tenant_posting_accounts$|posting_|fiscal_|period_locks$|tenant_report_|annex_note_texts$|exchange_rates$|currency_settings$|report_templates$)'
     ORDER BY p.tablename, p.policyname
  LOOP
    -- Un appel déjà enveloppé est d'abord remis à nu : la réécriture peut être rejouée sans empiler les SELECT.
    _q := regexp_replace(regexp_replace(_p.qual, '\( SELECT ' || _appel || ' AS [a-z_]+\)', '\1', 'g'), _appel, '(SELECT \1)', 'g');
    _c := regexp_replace(regexp_replace(_p.with_check, '\( SELECT ' || _appel || ' AS [a-z_]+\)', '\1', 'g'), _appel, '(SELECT \1)', 'g');
    IF _q IS NOT NULL AND _c IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)', _p.policyname, _p.tablename, _q, _c);
    ELSIF _q IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', _p.policyname, _p.tablename, _q);
    ELSIF _c IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)', _p.policyname, _p.tablename, _c);
    END IF;
  END LOOP;
END $$;
