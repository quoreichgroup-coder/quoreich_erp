-- Durée des lectures du grand livre, comme un utilisateur connecté (sécurité par ligne comprise), sans rien écrire.
--   psql -d essai_volume -v utilisateur=<uuid d'un comptable> -f mesurer-grand-livre.sql
select set_config('request.jwt.claims', json_build_object('sub', :'utilisateur', 'role', 'authenticated')::text, false); set role authenticated;
set statement_timeout='30s'; set jit=off;
\timing on
\o /dev/null
\echo balance
select * from gl_balance('2026-01-01','2026-12-31',false);
\echo bilan
select * from financial_statement('BILAN_SYSCOHADA','2026-01-01','2026-12-31');
\echo grand-livre-un-mois
select * from gl_ledger('2026-03-01','2026-03-31',null,false);
\echo grand-livre-un-compte
select * from gl_ledger('2026-03-01','2026-03-31',(select id from gl_accounts where is_active and not is_header order by code limit 1),false);
\echo integrite
select * from gl_integrity_checks();
\echo chaine-audit
select * from gl_audit_chain_breaks();
\echo concordance
select * from gl_subledger_reconciliation('2026-12-31');
\echo anomalies
select * from gl_control_findings('2026-03-01','2026-03-31');
\echo cloture
select * from gl_close_checklist('2026-03');
\echo liste-50
select e.*,(select jsonb_agg(l) from journal_lines l where l.entry_id=e.id) from journal_entries e order by entry_date desc,id limit 50;
\echo lots
select * from journal_batch_summary;

\echo resume-des-ecritures
select * from gl_entry_summary();
\echo balance-agee-clients
select * from ar_aging_at('2026-12-31');
