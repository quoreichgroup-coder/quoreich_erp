-- Manifeste de sécurité (GL-WP24, audit 48) : une ligne par objet, « genre|objet|état ».
-- Fonctions des schémas public et qerp_module_internal : definer / invoker, garde de module (V163), EXECUTE pour anon et
-- authenticated. Tables et vues de public : RLS, FORCE, droits de anon et authenticated. Politiques permissives qui
-- atteignent anon (rôle public ou anon). Lu par scripts/schema/comparer-droits-nuage.mjs ; LECTURE SEULE.
SELECT * FROM (
  SELECT 'fonction' AS genre,
         n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS objet,
         concat_ws(' ',
           CASE WHEN p.prosecdef THEN 'definer' ELSE 'invoker' END,
           CASE WHEN p.prosrc LIKE '%company_module_guard%' THEN 'garde=' || coalesce(substring(p.prosrc from 'require_company_module\(''([^'']+)''\)'), '?') END,
           CASE WHEN has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'exec:anon' END,
           CASE WHEN has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'exec:authenticated' END) AS etat
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname IN ('public', 'qerp_module_internal')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'table', c.relname,
         concat_ws(' ',
           CASE WHEN c.relkind IN ('v', 'm') THEN CASE WHEN coalesce(c.reloptions::text, '') ~ 'security_invoker=(on|true)' THEN 'vue-invoker' ELSE 'vue-definer' END
                WHEN c.relrowsecurity THEN 'rls' ELSE 'sans-rls' END,
           CASE WHEN c.relforcerowsecurity THEN 'force' END,
           (SELECT 'anon:' || string_agg(x, ',' ORDER BY x) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) x
             WHERE has_table_privilege('anon', c.oid, x)),
           (SELECT 'authenticated:' || string_agg(x, ',' ORDER BY x) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) x
             WHERE has_table_privilege('authenticated', c.oid, x)))
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'politique-anon', p.tablename || '/' || p.policyname,
         p.cmd || ' ' || CASE WHEN coalesce(p.qual, '') || coalesce(p.with_check, '') ~ 'auth\.uid\(\)' THEN 'exige-session' ELSE 'SANS-SESSION' END
    FROM pg_policies p
   WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
     AND (p.roles @> ARRAY['public']::name[] OR p.roles @> ARRAY['anon']::name[])
) m ORDER BY genre, objet;
