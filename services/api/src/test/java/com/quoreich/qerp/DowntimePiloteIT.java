package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V430–V431 : lots d'import et registre d'événements Downtime, données synthétiques seulement. */
@SpringBootTest
class DowntimePiloteIT {
  private static final String DB = "qerp_it_downtime";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String VIEWER = "eeeeeeee-0000-0000-0000-000000000431";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',true);"
        + "INSERT INTO tenant_modules(tenant_id,module_name,status) VALUES ('" + A + "','Downtime','active')"
        + " ON CONFLICT (tenant_id,module_name) DO UPDATE SET status='active';"
        + "INSERT INTO auth.users(id) VALUES ('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + "CREATE FUNCTION pg_temp.p(_a text,_d jsonb) RETURNS jsonb LANGUAGE sql AS $f$"
        + " SELECT downtime_pilot(_a,_d||'{\"expected_tenant\":\"" + A + "\"}') $f$;"
        + "CREATE FUNCTION pg_temp.z(_i interval) RETURNS text LANGUAGE sql AS $f$"
        + " SELECT to_char((now()+_i) AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') $f$;"
        + "CREATE FUNCTION pg_temp.stop(_point text,_i interval) RETURNS jsonb LANGUAGE sql AS $f$"
        + " SELECT pg_temp.p('declare_event',jsonb_build_object('point_ref',_point,'event_state','STOPPED','planned',false,'started_at',pg_temp.z(_i))) $f$;"
        + "CREATE FUNCTION pg_temp.resume(_e uuid,_v integer,_i interval) RETURNS jsonb LANGUAGE sql AS $f$"
        + " SELECT pg_temp.p('confirm_resumption',jsonb_build_object('event_id',_e,'version',_v,'ended_at',pg_temp.z(_i))) $f$;"
        + "CREATE FUNCTION pg_temp.lot(_n integer) RETURNS jsonb LANGUAGE sql AS $f$ SELECT jsonb_build_object("
        + "'expected_tenant','" + A + "','file_sha256',repeat('a',64),'rows',(SELECT jsonb_agg(jsonb_build_object('source_line',i+1,"
        + "'source_system','SYNTHETIC_SOURCE','source_event_id','SYN-'||i,'source_revision','1','company_ref','SYN-C','site_ref','SYN-S',"
        + "'point_ref','SYN-P','event_state','STOPPED','event_start_local','2026-12-01T10:00:00','event_end_local','2026-12-01T11:00:00',"
        + "'timezone_iana','Africa/Ouagadougou','utc_offset_start','+00:00','utc_offset_end','+00:00','recorded_at_utc','2026-12-01T12:00:00Z',"
        + "'source_quality','GOOD','remarque',repeat('x',700))) FROM generate_series(1,_n) i)) $f$;"
        + "SET LOCAL ROLE authenticated;"
        + "DO $test$ DECLARE r jsonb; e uuid; BEGIN PERFORM pg_temp.p('initialize_synthetic_points','{}'); " + body + " END $test$; ROLLBACK;");
  }

  /** L'instruction doit être refusée avec ce code et ce motif, lisibles par l'utilisateur. */
  private static String refused(String statement, String sqlstate, String motif) {
    return "BEGIN PERFORM " + statement + "; RAISE EXCEPTION 'accepté : %', '" + motif + "' USING ERRCODE='P0099';"
        + " EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN IF position('" + motif + "' IN SQLERRM)=0 THEN"
        + " RAISE EXCEPTION 'motif : %', SQLERRM USING ERRCODE='P0099'; END IF; END;";
  }

  @Test void stopIsDeclaredAfterAnObservationThenClosedAtTheRealTime() {
    scenario("PERFORM pg_temp.p('observe_point','{\"point_ref\":\"SYN-P1\",\"state\":\"STOPPED\"}');"
        + "r:=pg_temp.stop('SYN-P1','-3 hours'); e:=(r->>'id')::uuid;"
        + refused("pg_temp.stop('SYN-P1','-1 hour')", "22023", "encore ouvert")
        + refused("pg_temp.resume(e,1,'-4 hours')", "22023", "précède le début")
        + refused("pg_temp.resume(e,1,'-2 hours')", "22023", "encore été observé à l’arrêt")
        + refused("pg_temp.resume(e,1,'2 hours')", "22023", "futur")
        + refused("pg_temp.resume(e,7,'0')", "40001", "rechargez")
        + "PERFORM pg_temp.resume(e,1,'0');"
        + refused("pg_temp.resume(e,2,'0')", "22023", "déjà clos")
        + refused("pg_temp.stop('SYN-P1','-1 hour')", "22023", "déjà clos sur ce point")
        + refused("pg_temp.stop('SYN-P2A','2 hours')", "22023", "futur")
        + refused("pg_temp.stop('SYN-ABSENT','-1 hour')", "22023", "Point opérationnel inconnu")
        + "r:=pg_temp.p('snapshot','{}');"
        + "IF (r->'summary'->>'closed_stop_seconds')::int NOT BETWEEN 10799 AND 10801 THEN RAISE EXCEPTION 'durée %', r->'summary'; END IF;");
  }

  @Test void aStopObservedRunningLaterIsRefused() {
    scenario("PERFORM pg_temp.p('observe_point','{\"point_ref\":\"SYN-P2A\",\"state\":\"RUNNING\"}');"
        + refused("pg_temp.stop('SYN-P2A','-1 hour')", "22023", "observé en marche"));
  }

  @Test void theWindowCountsEveryEventBeyondThePage() {
    scenario("PERFORM pg_temp.stop('SYN-P1','-3 hours'); PERFORM pg_temp.stop('SYN-P2A','-2 hours');"
        + "r:=pg_temp.p('snapshot',jsonb_build_object('limit',1,'from',pg_temp.z('-4 hours'),'to',pg_temp.z('-1 hour')));"
        + "IF (r->>'matching_events')::int<>2 OR jsonb_array_length(r->'events')<>1 THEN RAISE EXCEPTION 'fenêtre %', r; END IF;"
        + "r:=pg_temp.p('snapshot',jsonb_build_object('from',pg_temp.z('-9 hours'),'to',pg_temp.z('-8 hours')));"
        + "IF (r->>'matching_events')::int<>0 THEN RAISE EXCEPTION 'hors fenêtre %', r; END IF;");
  }

  /** Mille lignes de plus de 1 Mio en JSON : le lot passe, et sans relire les fuseaux à chaque ligne. */
  @Test void aFullBatchIsStagedAndABadRowIsNamed() {
    scenario("r:=downtime_import('stage_synthetic_batch',pg_temp.lot(1000));"
        + "IF (r->>'received_count')::int<>1000 THEN RAISE EXCEPTION 'lot %', r; END IF;"
        + "IF clock_timestamp()-transaction_timestamp() > interval '20 seconds' THEN RAISE EXCEPTION 'lot trop lent'; END IF;"
        + refused("downtime_import('stage_synthetic_batch',jsonb_set(pg_temp.lot(3),'{rows,1,source_event_id}','\"EVT-1\"'))", "22023", "Ligne 3 : identifiant")
        + refused("downtime_import('stage_synthetic_batch',jsonb_set(pg_temp.lot(3),'{rows,2,event_end_local}','\"2026-12-01T09:00:00\"'))", "22023", "Ligne 4 : Fin antérieure")
        + refused("downtime_import('stage_synthetic_batch',jsonb_set(pg_temp.lot(3),'{rows,0,timezone_iana}','\"Mars/Olympus\"'))", "22023", "Fuseau inconnu"));
  }

  @Test void rightsModuleAndTablesAreClosed() {
    scenario("PERFORM set_config('request.jwt.claim.sub','" + VIEWER + "',true);"
        + refused("pg_temp.stop('SYN-P1','-1 hour')", "42501", "")
        + refused("downtime_import('stage_synthetic_batch',pg_temp.lot(1))", "42501", "")
        + "BEGIN PERFORM 1 FROM downtime_pilot_events; RAISE EXCEPTION 'table lisible' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;");
  }
}
