package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V432 : lignes, points d'arrêt, motifs, quarts et règles Downtime (modèle SAP MII). */
@SpringBootTest
class DowntimeDonneesDeBaseIT {
  private static final String DB = "qerp_it_downtime_base";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String VIEWER = "eeeeeeee-0000-0000-0000-000000000432";
  private static final String S1 = "aaaa0432-0000-0000-0000-000000000001";
  private static final String S2 = "aaaa0432-0000-0000-0000-000000000002";
  private static final String SB = "aaaa0432-0000-0000-0000-000000000003";
  private static final String W1 = "aaaa0432-0000-0000-0000-000000000011";
  private static final String W2 = "aaaa0432-0000-0000-0000-000000000012";
  private static final String SEMAINE = "aaaa0432-0000-0000-0000-000000000021";
  private static final String FIN_DE_SEMAINE = "aaaa0432-0000-0000-0000-000000000022";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  /** Deux sites, un centre rattaché au premier (W1), un au second (W2), une société voisine avec son site. */
  private void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',true);"
        + "INSERT INTO tenant_modules(tenant_id,module_name,status) SELECT '" + A + "',m,'active' FROM unnest(ARRAY['Downtime','Production','Maintenance']) m"
        + " ON CONFLICT (tenant_id,module_name) DO UPDATE SET status='active';"
        + "INSERT INTO auth.users(id) VALUES ('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + "INSERT INTO core_sites(id,tenant_id,code,name,timezone,created_by) VALUES ('" + S1 + "','" + A + "','S1','Usine','Africa/Ouagadougou','" + ADMIN + "'),"
        + "('" + S2 + "','" + A + "','S2','Annexe','Africa/Ouagadougou','" + ADMIN + "'),('" + SB + "','" + B + "','SB','Voisin','Africa/Abidjan','" + ADMIN + "');"
        + "INSERT INTO eam_work_centers(id,tenant_id,code,name) VALUES ('" + W1 + "','" + A + "','DT-W1','Concassage'),('" + W2 + "','" + A + "','DT-W2','Broyage');"
        + "INSERT INTO production_work_center_bindings(tenant_id,site_id,work_center_id,source_snapshot,created_by,updated_by) VALUES"
        + " ('" + A + "','" + S1 + "','" + W1 + "','{}','" + ADMIN + "','" + ADMIN + "'),('" + A + "','" + S2 + "','" + W2 + "','{}','" + ADMIN + "','" + ADMIN + "');"
        + "INSERT INTO eam_calendars(id,tenant_id,code,name,working_days) VALUES ('" + SEMAINE + "','" + A + "','DT-SEM','Semaine','{1,2,3,4,5}'),"
        + "('" + FIN_DE_SEMAINE + "','" + A + "','DT-WE','Fin de semaine','{6,7}');"
        + "CREATE FUNCTION pg_temp.m(_a text,_d jsonb) RETURNS jsonb LANGUAGE sql AS $f$"
        + " SELECT downtime_master(_a,_d||'{\"expected_tenant\":\"" + A + "\"}') $f$;"
        + "CREATE FUNCTION pg_temp.ligne(_code text,_site text) RETURNS uuid LANGUAGE sql AS $f$"
        + " SELECT (pg_temp.m('save_line',jsonb_build_object('code',_code,'name',_code,'site_id',_site))->>'id')::uuid $f$;"
        + "CREATE FUNCTION pg_temp.point(_code text,_ligne uuid,_wc text,_plus jsonb DEFAULT '{}') RETURNS uuid LANGUAGE sql AS $f$"
        + " SELECT (pg_temp.m('save_point',jsonb_build_object('code',_code,'name',_code,'line_id',_ligne,'work_center_id',_wc,'bottleneck',true,'valid_from','2026-01-01')||_plus)->>'id')::uuid $f$;"
        + "CREATE FUNCTION pg_temp.quart(_code text,_de text,_a text,_plus jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $f$"
        + " SELECT pg_temp.m('save_shift',jsonb_build_object('code',_code,'name',_code,'site_id','" + S1 + "','start_time',_de,'end_time',_a,'valid_from','2026-01-01')||_plus) $f$;"
        + "SET LOCAL ROLE authenticated;"
        + "DO $test$ DECLARE r jsonb; x jsonb; l uuid; p uuid; f uuid; c uuid; BEGIN " + body + " END $test$; ROLLBACK;");
  }

  /** L'instruction doit être refusée avec ce code et ce motif, lisibles par l'utilisateur. */
  private static String refused(String statement, String sqlstate, String motif) {
    return "BEGIN PERFORM " + statement + "; RAISE EXCEPTION 'accepté : %', '" + motif + "' USING ERRCODE='P0099';"
        + " EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN IF position('" + motif + "' IN SQLERRM)=0 THEN"
        + " RAISE EXCEPTION 'motif : %', SQLERRM USING ERRCODE='P0099'; END IF; END;";
  }

  @Test void aPointFollowsAWorkCenterOfItsSiteOnlyOnce() {
    scenario("l:=pg_temp.ligne('l1','" + S1 + "');"
        + refused("pg_temp.ligne('L1','" + S1 + "')", "23505", "déjà utilisé")
        + refused("pg_temp.ligne('L2','" + SB + "')", "22023", "Site inconnu")
        + refused("pg_temp.ligne('L é','" + S1 + "')", "22023", "Code invalide")
        + refused("pg_temp.point('P1',l,'" + W2 + "')", "22023", "non rattaché au site")
        + refused("pg_temp.point('P1',l,'" + W1 + "','{\"equipment_code\":\"ABSENT\"}')", "22023", "ABSENT inconnu")
        + refused("pg_temp.point('P1',l,'" + W1 + "','{\"valid_to\":\"2025-12-31\"}')", "22023", "Dates de validité")
        + "p:=pg_temp.point('P1',l,'" + W1 + "');"
        + refused("pg_temp.point('P2',l,'" + W1 + "')", "23505", "déjà suivie")
        + refused("pg_temp.m('save_line',jsonb_build_object('id',l,'version',1,'code','L1','name','L','site_id','" + S1 + "','active',false))", "22023", "point P1")
        + refused("pg_temp.m('save_line',jsonb_build_object('id',l,'version',1,'code','L1','name','L','site_id','" + S2 + "'))", "22023", "ne change plus")
        + refused("pg_temp.m('save_line',jsonb_build_object('id',l,'version',9,'code','L1','name','L','site_id','" + S1 + "'))", "40001", "rechargez")
        // Point désactivé : la machine redevient libre.
        + "PERFORM pg_temp.point('P1',l,'" + W1 + "',jsonb_build_object('id',p,'version',1,'active',false)); PERFORM pg_temp.point('P2',l,'" + W1 + "');"
        + "r:=pg_temp.m('snapshot','{}');"
        + "IF jsonb_array_length(r->'points')<>2 OR r->'lines'->0->>'code'<>'L1' OR jsonb_array_length(r->'sites')<>2 THEN RAISE EXCEPTION 'lecture %', r; END IF;");
  }

  @Test void reasonsKeepThreeLevelsAndTheTimeElementOnTheLast() {
    scenario("r:=pg_temp.m('propose_reasons','{}'); IF (r->>'created')::int<>18 THEN RAISE EXCEPTION 'motifs %', r; END IF;"
        + refused("pg_temp.m('propose_reasons','{}')", "22023", "existent déjà")
        + "f:=(pg_temp.m('save_reason','{\"code\":\"FAM\",\"name\":\"Famille\"}')->>'id')::uuid;"
        + "c:=(pg_temp.m('save_reason',jsonb_build_object('code','CAT','name','Catégorie','parent_id',f))->>'id')::uuid;"
        + refused("pg_temp.m('save_reason',jsonb_build_object('code','M1','name','Motif','parent_id',c))", "22023", "effet sur le temps")
        + "l:=pg_temp.ligne('L1','" + S1 + "'); p:=pg_temp.point('P1',l,'" + W1 + "');"
        + "r:=pg_temp.m('save_reason',jsonb_build_object('code','M1','name','Motif','parent_id',c,'time_element','unscheduled','point_ids',jsonb_build_array(p)));"
        + refused("pg_temp.m('save_reason',jsonb_build_object('code','M2','name','Trop bas','parent_id',r->>'id'))", "22023", "déjà un motif")
        + refused("pg_temp.m('save_reason',jsonb_build_object('id',f,'version',1,'code','FAM','name','F','active',false))", "22023", "CAT qui en dépend")
        + refused("pg_temp.m('save_reason',jsonb_build_object('id',c,'version',1,'code','CAT','name','C'))", "22023", "niveau")
        + refused("pg_temp.m('save_reason',jsonb_build_object('code','M3','name','M','parent_id',c,'time_element','flow','point_ids',jsonb_build_array('" + W1 + "')))", "22023", "arrêt inconnu")
        + "SELECT e INTO x FROM jsonb_array_elements(pg_temp.m('snapshot','{}')->'reasons') e WHERE e->>'code'='M1';"
        + "IF x->'point_ids'->>0<>p::text OR x->>'time_element'<>'unscheduled' THEN RAISE EXCEPTION 'motif %', x; END IF;");
  }

  @Test void shiftsNeverCountTheSameTimeTwice() {
    scenario("PERFORM pg_temp.quart('JOUR','06:00','18:00','{\"breaks\":[{\"start\":\"15:00\",\"end\":\"15:10\"},{\"start\":\"12:00\",\"end\":\"12:30\"}]}');"
        + "PERFORM pg_temp.quart('NUIT','18:00','06:00','{\"breaks\":[{\"start\":\"23:50\",\"end\":\"00:20\"}]}');"
        + refused("pg_temp.quart('X','05:00','07:00')", "22023", "chevauche le quart")
        + refused("pg_temp.quart('X','06:00','18:00','{\"active\":false,\"breaks\":[{\"start\":\"17:50\",\"end\":\"18:10\"}]}')", "22023", "tenir dans le quart")
        + refused("pg_temp.quart('X','06:00','18:00','{\"active\":false,\"breaks\":[{\"start\":\"12:00\",\"end\":\"12:30\"},{\"start\":\"12:15\",\"end\":\"12:45\"}]}')", "22023", "chevaucher une autre")
        + refused("pg_temp.quart('X','25:00','06:00')", "22023", "HH:MM")
        // Une ligne qui a ses propres quarts ne partage pas ceux du site ; semaine et fin de semaine cohabitent, sauf la nuit du vendredi.
        + "l:=pg_temp.ligne('L1','" + S1 + "');"
        + "PERFORM pg_temp.quart('L-SEM','18:00','06:00',jsonb_build_object('line_id',l,'calendar_id','" + SEMAINE + "'));"
        + "PERFORM pg_temp.quart('L-WE','06:00','18:00',jsonb_build_object('line_id',l,'calendar_id','" + FIN_DE_SEMAINE + "'));"
        + refused("pg_temp.quart('L-WE2','00:00','05:00',jsonb_build_object('line_id',l,'calendar_id','" + FIN_DE_SEMAINE + "'))", "22023", "quart L-SEM")
        + refused("pg_temp.quart('X','06:00','07:00',jsonb_build_object('line_id',l,'site_id','" + S2 + "'))", "22023", "pas au site")
        + "SELECT e INTO x FROM jsonb_array_elements(pg_temp.m('snapshot','{}')->'shifts') e WHERE e->>'code'='JOUR';"
        + "IF x->'breaks'->0->>'start'<>'12:00' OR x->>'start_time'<>'06:00' THEN RAISE EXCEPTION 'pauses %', x; END IF;"
        // Le quart de nuit du dimanche déborde sur le lundi.
        + refused("pg_temp.quart('X','05:00','06:30','{\"calendar_id\":\"" + SEMAINE + "\"}')", "22023", "chevauche"));
  }

  @Test void rulesAreVersionedAndRightsAreClosed() {
    scenario("r:=pg_temp.m('snapshot','{}')->'settings';"
        + "IF (r->>'minor_stop_minutes')::int<>10 OR (r->>'version')::int<>0 OR r->>'late_entry_hours' IS NOT NULL THEN RAISE EXCEPTION 'défaut %', r; END IF;"
        + "PERFORM pg_temp.m('save_settings','{\"version\":0,\"minor_stop_minutes\":5,\"include_minor_stops\":true,\"line_rule\":\"all_bottlenecks\",\"late_entry_hours\":48,\"reason_required\":true}');"
        + refused("pg_temp.m('save_settings','{\"version\":0,\"minor_stop_minutes\":5,\"include_minor_stops\":true,\"line_rule\":\"all_bottlenecks\",\"reason_required\":true}')", "40001", "rechargez")
        + refused("pg_temp.m('save_settings','{\"version\":1,\"minor_stop_minutes\":999,\"include_minor_stops\":true,\"line_rule\":\"all_bottlenecks\",\"reason_required\":true}')", "22023", "hors limites")
        + refused("pg_temp.m('effacer','{}')", "22023", "inconnue")
        + refused("downtime_master('snapshot','{\"expected_tenant\":\"" + B + "\"}')", "42501", "inaccessible")
        + "BEGIN PERFORM 1 FROM downtime_lines; RAISE EXCEPTION 'table lisible' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;"
        + "PERFORM set_config('request.jwt.claim.sub','" + VIEWER + "',true);"
        + refused("pg_temp.ligne('LV','" + S1 + "')", "42501", "données de base")
        + refused("pg_temp.m('save_settings','{}')", "42501", "règles"));
  }
}
