-- V410 : rattachement au module Production rétabli.
-- V328 (Production) puis V340 et V342 (Stocks) redéfinissent public.company_resource_module ; V342, appliquée
-- après V328, ne connaissait pas la branche Production : les 32 tables production_* et core_site* n'avaient
-- plus de module de société. On complète la définition en place (comme V372), sans la recopier, pour garder
-- toutes les branches ajoutées depuis. Les politiques company_module_* créées par V328 restent inchangées.
DO $migration$
DECLARE
  _def text := pg_get_functiondef('public.company_resource_module(text)'::regprocedure);
  _maint constant text := $q$WHEN _name ~ '^eam_' OR _name='maintenance' THEN 'Maintenance'$q$;
BEGIN
  IF position($q$THEN 'Production'$q$ IN _def) > 0 THEN
    RETURN;
  END IF;
  IF position(_maint IN _def) = 0 THEN
    RAISE EXCEPTION 'V410 : company_resource_module ne correspond pas à la définition attendue';
  END IF;
  EXECUTE replace(_def, _maint, _maint || E'\n WHEN _name ~ ''^(production_|core_site)'' THEN ''Production''');
END $migration$;
