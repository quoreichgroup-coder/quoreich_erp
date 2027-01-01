-- V766 : registre des arrêts rapide (audit 86). Ces deux fonctions rendent une seule ligne. Sans cette précision, PostgreSQL en suppose mille :
-- la lecture d'un arrêt paraît énorme, et le serveur la compile (JIT) pour chaque arrêt affiché, soit 155 s pour 500 arrêts au lieu de moins de 2 s.
ALTER FUNCTION qerp_module_internal.dt_breakdown(uuid,uuid) ROWS 1;
ALTER FUNCTION qerp_module_internal.dt_notice_settings(uuid) ROWS 1;
