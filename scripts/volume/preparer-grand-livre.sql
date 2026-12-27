-- 100 000 écritures d'essai dans une base JETABLE, pour mesurer les lectures du grand livre (mesurer-grand-livre.sql).
-- Refusé hors d'une base dont le nom commence par « essai_ » : ces écritures n'ont pas de pièce et faussent les comptes.
--   createdb essai_volume ; pg_restore -d essai_volume <copie> ; psql -d essai_volume -f preparer-grand-livre.sql
\set ON_ERROR_STOP 1
DO $$ BEGIN IF current_database() NOT LIKE 'essai\_%' THEN RAISE EXCEPTION 'Base % refusée : le nom doit commencer par essai_', current_database(); END IF; END $$;
begin; set local session_replication_role=replica;
create temp table m on commit drop as select * from journal_entries where status='posted' limit 1;
create temp table n on commit drop as select gen_random_uuid() id, g from generate_series(1,100000) g;
create temp table c on commit drop as select id, row_number() over (order by code) k, count(*) over () t from gl_accounts where is_active and not is_header and tenant_id = (select tenant_id from m);
insert into journal_entries select (jsonb_populate_record(m, jsonb_build_object('id',n.id,'entry_number','VOL-'||g,'piece_number','VOL-'||g,'entry_date',date '2026-01-01'+(g%300),'source','manual'))).* from n,m;
insert into journal_lines(entry_id,account_id,debit,credit) select n.id,c.id,100,0 from n join c on c.k=1+n.g%c.t union all select n.id,c.id,0,100 from n join c on c.k=1+(n.g*7+3)%c.t;
insert into gl_audit_logs(tenant_id,batch_id,entry_id,action,user_name,hash,prev_hash) select m.tenant_id,(select batch_id from gl_audit_logs limit 1),n.id,'Posted','essai',repeat('0',64),repeat('0',64) from n,m;
commit; analyze;
select 'lignes',count(*) from journal_lines;
