-- V327 : clés étrangères Production couvertes par le contrôle d'isolation des sociétés.
-- V293 (production_demand_plans.forecast_id) et V302 (production_mps_releases.forecast_id)
-- ajoutent des clés vers production_forecasts sans réinstaller trg_zz_isolation_societe
-- (règle : toute migration qui ajoute une clé entre tables de sociétés l'appelle).
SELECT public.install_tenant_isolation_triggers();
