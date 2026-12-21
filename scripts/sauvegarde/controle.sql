-- Contrôle d'intégrité avant sauvegarde (équivalent du « Data Integrity » de Sage 300). Lecture seule :
-- la transaction est annulée à la fin. À exécuter avec un rôle propriétaire (postgres sur site, postgres
-- du nuage) : le contrôle lit toutes les sociétés.
--
-- Sortie, une ligne par fait, lue par sauvegarder.sh et verifier-restauration.sh :
--   VERSION|<dernière migration>
--   CONTROLE|<code>|<société ou *>|<anomalies>
--   COMPTE|<table>|<lignes>
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
\pset fieldsep '|'
BEGIN;

-- Version du schéma : Flyway sur site, registre de déploiement dans le nuage.
CREATE FUNCTION pg_temp.version_schema() RETURNS text LANGUAGE plpgsql AS $$
DECLARE _v text;
BEGIN
  IF to_regclass('public.flyway_schema_history') IS NOT NULL THEN
    EXECUTE $q$SELECT 'V' || max(version::int) FROM public.flyway_schema_history
               WHERE success AND version ~ '^[0-9]+$'$q$ INTO _v;
  ELSIF to_regclass('qerp_deploy.applied_migrations') IS NOT NULL THEN
    EXECUTE $q$SELECT max(filename) FROM qerp_deploy.applied_migrations$q$ INTO _v;
  END IF;
  RETURN coalesce(_v, 'inconnue');
END $$;

-- Ruptures de la piste d'audit chaînée (V120) d'une société : la fonction lit la société de l'appelant,
-- on se présente donc comme un membre de cette société, le temps de la transaction.
CREATE FUNCTION pg_temp.ruptures_audit(_tenant uuid) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE _membre uuid; _n bigint;
BEGIN
  SELECT p.id INTO _membre FROM public.profiles p WHERE p.tenant_id = _tenant LIMIT 1;
  IF _membre IS NULL OR to_regprocedure('public.gl_audit_chain_breaks()') IS NULL THEN RETURN 0; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _membre, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO _n FROM public.gl_audit_chain_breaks();
  RETURN _n;
END $$;

SELECT 'VERSION', pg_temp.version_schema();

-- Écritures comptabilisées dont le débit ne vaut pas le crédit.
SELECT 'CONTROLE', 'ECRITURES_DESEQUILIBREES', '*', count(*)
FROM (SELECT e.id FROM public.journal_entries e JOIN public.journal_lines l ON l.entry_id = e.id
      WHERE e.status = 'posted' GROUP BY e.id HAVING sum(l.debit) <> sum(l.credit)) x;

-- Lignes d'écriture orphelines (en-tête disparu).
SELECT 'CONTROLE', 'LIGNES_ORPHELINES', '*', count(*)
FROM public.journal_lines l WHERE NOT EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = l.entry_id);

-- Piste d'audit, société par société.
SELECT 'CONTROLE', 'PISTE_AUDIT', t.id, pg_temp.ruptures_audit(t.id) FROM public.tenants t ORDER BY t.id;

-- Volumes des tables principales : comparés après restauration.
SELECT 'COMPTE', 'tenants', count(*) FROM public.tenants;
SELECT 'COMPTE', 'profiles', count(*) FROM public.profiles;
SELECT 'COMPTE', 'journal_entries', count(*) FROM public.journal_entries;
SELECT 'COMPTE', 'journal_lines', count(*) FROM public.journal_lines;
SELECT 'COMPTE', 'gl_audit_logs', count(*) FROM public.gl_audit_logs;
SELECT 'COMPTE', 'ap_invoices', count(*) FROM public.ap_invoices;
SELECT 'COMPTE', 'ar_invoices', count(*) FROM public.ar_invoices;
SELECT 'COMPTE', 'payments', count(*) FROM public.payments;
SELECT 'COMPTE', 'stock_movements', count(*) FROM public.stock_movements;
SELECT 'COMPTE', 'items', count(*) FROM public.items;

ROLLBACK;
