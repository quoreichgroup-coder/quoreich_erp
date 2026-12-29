package com.quoreich.qerp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V433 : arrêts réels, reprise, parts de motif, découpe par quart, état des points et lien avec l'avis de maintenance. */
@SpringBootTest
class DowntimeArretsReelsIT {
  private static final String DB = "qerp_it_downtime_arrets";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String VIEWER = "eeeeeeee-0000-0000-0000-000000000433";
  private static final String S1 = "aaaa0433-0000-0000-0000-000000000001";
  private static final String W1 = "aaaa0433-0000-0000-0000-000000000011";
  private static final String W2 = "aaaa0433-0000-0000-0000-000000000012";
  private static final String E1 = "aaaa0433-0000-0000-0000-000000000021";
  private static final String E2 = "aaaa0433-0000-0000-0000-000000000022";
  private static final String K = "aaaa0433-0000-0000-0000-000000000031";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  /**
   * Une ligne et deux points : p porte l'équipement DT-E1, q n'en porte pas. m1 = panne (non planifié), m2 = entretien
   * (planifié), m3 = panne réservée à q. Site à l'heure universelle : les heures locales du test sont celles de la base.
   */
  private void scenario(String body) { PostgresFixture.execute(PostgresFixture.urlOf(DB), script(body)); }

  static String script(String body) {
    return "BEGIN; SELECT set_config('request.jwt.claim.sub','" + ADMIN + "',true);"
        + "INSERT INTO tenant_modules(tenant_id,module_name,status) SELECT '" + A + "',m,'active' FROM unnest(ARRAY['Downtime','Production','Maintenance']) m"
        + " ON CONFLICT (tenant_id,module_name) DO UPDATE SET status='active';"
        + "INSERT INTO auth.users(id) VALUES ('" + VIEWER + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + VIEWER + "','" + A + "','Lecteur');"
        + "SELECT test_support.grant_role('" + VIEWER + "','viewer','" + A + "');"
        + "INSERT INTO core_sites(id,tenant_id,code,name,timezone,created_by) VALUES ('" + S1 + "','" + A + "','S1','Usine','Africa/Ouagadougou','" + ADMIN + "');"
        + "INSERT INTO eam_work_centers(id,tenant_id,code,name) VALUES ('" + W1 + "','" + A + "','DT-W1','Concassage'),('" + W2 + "','" + A + "','DT-W2','Broyage');"
        + "INSERT INTO production_work_center_bindings(tenant_id,site_id,work_center_id,source_snapshot,created_by,updated_by) VALUES"
        + " ('" + A + "','" + S1 + "','" + W1 + "','{}','" + ADMIN + "','" + ADMIN + "'),('" + A + "','" + S1 + "','" + W2 + "','{}','" + ADMIN + "','" + ADMIN + "');"
        + "INSERT INTO inventory_equipment(id,tenant_id,code,name,origin,condition,version,created_at,updated_at) VALUES"
        + " ('" + E1 + "','" + A + "','DT-E1','Concasseur','administrative','serviceable',1,now(),now()),"
        + " ('" + E2 + "','" + A + "','DT-E2','Broyeur','administrative','serviceable',1,now(),now());"
        + "CREATE FUNCTION pg_temp.m(_a text,_d jsonb) RETURNS uuid LANGUAGE sql AS $f$"
        + " SELECT (downtime_master(_a,_d||'{\"expected_tenant\":\"" + A + "\"}')->>'id')::uuid $f$;"
        + "CREATE FUNCTION pg_temp.a(_a text,_d jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $f$"
        + " SELECT downtime_stop(_a,_d||'{\"expected_tenant\":\"" + A + "\"}') $f$;"
        // Heure du site il y a tant de minutes.
        + "CREATE FUNCTION pg_temp.il_y_a(_min integer) RETURNS text LANGUAGE sql AS $f$"
        + " SELECT to_char(now() AT TIME ZONE 'UTC'-make_interval(mins=>_min),'YYYY-MM-DD\"T\"HH24:MI') $f$;"
        + "CREATE FUNCTION pg_temp.arret(_p uuid,_de text,_a text DEFAULT NULL,_plus jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $f$"
        + " SELECT pg_temp.a('declare',jsonb_build_object('request_key',gen_random_uuid(),'point_id',_p,'started',_de,'ended',_a)||_plus)->'stop' $f$;"
        + "CREATE FUNCTION pg_temp.agir(_a text,_s jsonb,_plus jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $f$"
        + " SELECT pg_temp.a(_a,jsonb_build_object('stop_id',_s->>'id','version',_s->'version')||_plus)->'stop' $f$;"
        + "SET LOCAL ROLE authenticated;"
        + "DO $test$ DECLARE r jsonb; x jsonb; s jsonb; l uuid; p uuid; q uuid; f uuid; c uuid; m1 uuid; m2 uuid; m3 uuid; BEGIN "
        + "l:=pg_temp.m('save_line','{\"code\":\"L1\",\"name\":\"Ligne\",\"site_id\":\"" + S1 + "\"}');"
        + "p:=pg_temp.m('save_point',jsonb_build_object('code','P1','name','Concasseur','line_id',l,'work_center_id','" + W1 + "','equipment_code','DT-E1','bottleneck',true,'valid_from','2026-01-01'));"
        + "q:=pg_temp.m('save_point',jsonb_build_object('code','P2','name','Broyeur','line_id',l,'work_center_id','" + W2 + "','bottleneck',true,'valid_from','2026-01-01'));"
        + "f:=pg_temp.m('save_reason','{\"code\":\"F\",\"name\":\"Famille\"}');"
        + "c:=pg_temp.m('save_reason',jsonb_build_object('code','C','name','Catégorie','parent_id',f));"
        + "m1:=pg_temp.m('save_reason',jsonb_build_object('code','M1','name','Panne','parent_id',c,'time_element','unscheduled'));"
        + "m2:=pg_temp.m('save_reason',jsonb_build_object('code','M2','name','Entretien','parent_id',c,'time_element','scheduled'));"
        + "m3:=pg_temp.m('save_reason',jsonb_build_object('code','M3','name','Boulets','parent_id',c,'time_element','unscheduled','point_ids',jsonb_build_array(q)));"
        + body + " END $test$; ROLLBACK;";
  }

  /** L'instruction doit être refusée avec ce code et ce motif, lisibles par l'utilisateur. */
  static String refused(String statement, String sqlstate, String motif) {
    return "BEGIN PERFORM " + statement + "; RAISE EXCEPTION 'accepté : %', '" + motif + "' USING ERRCODE='P0099';"
        + " EXCEPTION WHEN SQLSTATE '" + sqlstate + "' THEN IF position('" + motif + "' IN SQLERRM)=0 THEN"
        + " RAISE EXCEPTION 'motif : %', SQLERRM USING ERRCODE='P0099'; END IF; END;";
  }

  static String check(String condition, String label, String shown) {
    return "IF (" + condition + ") IS NOT TRUE THEN RAISE EXCEPTION '" + label + " : %', " + shown + "; END IF;";
  }

  @Test void aStopIsDeclaredOnceAndNeverOverlapsAnother() {
    String request = "pg_temp.a('declare',jsonb_build_object('request_key','" + K + "','point_id',p,'started',pg_temp.il_y_a(60)))";
    scenario("s:=" + request + "->'stop';"
        + check("s->>'number' ~ '^ARR-\\d{4}-00001$' AND s->>'status'='OPEN' AND (s->>'minutes')::int IN (60,61) AND s->'segments'->0->>'time_element'='unscheduled'", "déclaration", "s")
        // La même requête renvoyée rend le même arrêt.
        + "r:=" + request + "->'stop';" + check("r->>'id'=s->>'id' AND r->>'version'='1'", "rejeu", "r")
        + refused("pg_temp.a('declare',jsonb_build_object('request_key','" + K + "','point_id',q,'started',pg_temp.il_y_a(60)))", "22023", "ne peut pas changer")
        + refused("pg_temp.arret(p,pg_temp.il_y_a(30))", "22023", "-00001 couvre déjà")
        + refused("pg_temp.arret(p,pg_temp.il_y_a(90),pg_temp.il_y_a(50))", "22023", "couvre déjà")
        // Un arrêt qui finit quand l'autre commence ne le chevauche pas.
        + "x:=pg_temp.arret(p,pg_temp.il_y_a(90),pg_temp.il_y_a(60));" + check("x->>'number' ~ '-00002$' AND x->>'status'='CLOSED' AND x->>'minutes'='30'", "arrêt clos", "x")
        + refused("pg_temp.arret(q,pg_temp.il_y_a(-30))", "22023", "dans le futur")
        + refused("pg_temp.arret(q,pg_temp.il_y_a(30),pg_temp.il_y_a(40))", "22023", "doit suivre le début")
        + refused("pg_temp.arret(q,'2026-13-40T10:00')", "22023", "invalides")
        + refused("pg_temp.arret(q,'2025-06-01T10:00')", "22023", "pas suivi à cette date")
        + refused("pg_temp.arret(p,pg_temp.il_y_a(200),pg_temp.il_y_a(190),jsonb_build_object('reason_id',m3))", "22023", "ne s''applique pas")
        + refused("pg_temp.arret(p,pg_temp.il_y_a(200),pg_temp.il_y_a(190),jsonb_build_object('reason_id',c))", "22023", "trop général")
        // Reprise, puis version périmée.
        + refused("pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(70)))", "22023", "doit suivre le début")
        + "r:=pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(15)));"
        + check("r->>'status'='CLOSED' AND r->>'minutes'='45' AND r->'segments'->0->>'minutes'='45' AND r->>'version'='2'", "reprise", "r")
        + refused("pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(10)))", "40001", "rechargez")
        + refused("pg_temp.agir('resume',r,jsonb_build_object('ended',pg_temp.il_y_a(10)))", "22023", "déjà clos")
        // Annulation motivée : l'arrêt reste au registre et libère sa période.
        + refused("pg_temp.agir('cancel',r)", "22023", "annulation requis")
        + "r:=pg_temp.agir('cancel',r,'{\"reason\":\"Saisie sur la mauvaise machine\"}');"
        + refused("pg_temp.agir('qualify',r,'{\"segments\":[{}]}')", "22023", "est annulé")
        + "PERFORM pg_temp.arret(p,pg_temp.il_y_a(60),pg_temp.il_y_a(15));"
        + "x:=pg_temp.a('snapshot','{\"limit\":2}');"
        + check("x->>'total'='3' AND jsonb_array_length(x->'stops')=2 AND x->>'open'='0' AND x->>'to_qualify'='2'", "registre", "x")
        + "x:=pg_temp.a('snapshot','{\"status\":\"CANCELLED\"}');" + check("x->>'total'='1'", "filtre", "x")
        + "x:=pg_temp.a('snapshot','{\"to\":\"2026-01-31\"}');" + check("x->>'total'='0'", "période", "x")
        + refused("pg_temp.a('snapshot','{\"from\":\"hier\"}')", "22023", "Filtre invalide")
        + "x:=pg_temp.a('detail',jsonb_build_object('stop_id',s->>'id'))->'history';"
        + check("jsonb_array_length(x)=3 AND x->2->>'action'='cancel'", "historique", "x"));
  }

  @Test void reasonPartsAlwaysCoverTheWholeStop() {
    scenario("s:=pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T12:00');"
        + refused("pg_temp.agir('qualify',s,'{\"segments\":[]}')", "22023", "parts de motif")
        + refused("pg_temp.agir('qualify',s,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('until','2026-03-02T12:00','reason_id',m1),'{}'::jsonb)))", "22023", "avant la reprise")
        + refused("pg_temp.agir('qualify',s,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('until','2026-03-02T08:00','reason_id',m1),'{}'::jsonb)))", "22023", "après son début")
        + "r:=pg_temp.agir('qualify',s,jsonb_build_object('segments',jsonb_build_array("
        + " jsonb_build_object('until','2026-03-02T09:30','reason_id',m1,'note','Mâchoire'),jsonb_build_object('until','2026-03-02T11:00'),jsonb_build_object('reason_id',m2))));"
        + check("(SELECT sum((g->>'minutes')::int) FROM jsonb_array_elements(r->'segments') g)=240", "somme des parts", "r")
        + check("r->'segments'->0->>'note'='Mâchoire' AND r->'segments'->1->>'time_element'='unscheduled' AND r->'segments'->1->>'reason_id' IS NULL AND r->'segments'->2->>'time_element'='scheduled'", "parts", "r")
        // Changer l'effet d'un motif, ou le désactiver, ne reclasse pas un arrêt passé.
        + "PERFORM pg_temp.m('save_reason',jsonb_build_object('id',m2,'version',1,'code','M2','name','Entretien','parent_id',c,'time_element','flow','active',false));"
        + "r:=pg_temp.agir('qualify',r,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('until','2026-03-02T10:00','reason_id',m1),jsonb_build_object('reason_id',m2))));"
        + check("r->'segments'->1->>'time_element'='scheduled' AND r->>'minutes'='240'", "effet figé", "r")
        + refused("pg_temp.arret(q,'2026-03-02T08:00',NULL,jsonb_build_object('reason_id',m2))", "22023", "inactif")
        // Arrêt ouvert : la dernière part reste ouverte et la reprise la ferme.
        + "s:=pg_temp.arret(q,pg_temp.il_y_a(120)); s:=pg_temp.agir('qualify',s,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('until',pg_temp.il_y_a(60),'reason_id',m1),jsonb_build_object('reason_id',m3))));"
        + refused("pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(90)))", "22023", "corrigez d''abord les parts")
        + "s:=pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(20)));"
        + check("s->'segments'->1->>'minutes'='40' AND s->>'minutes'='100'", "reprise d'un arrêt fractionné".replace("'", "''"), "s"));
  }

  @Test void aStopIsCutByRealShiftsWithoutBeingMultiplied() {
    String shift = "PERFORM pg_temp.m('save_shift',jsonb_build_object('code','%s','name','%s','site_id','" + S1 + "','start_time','%s','end_time','%s','valid_from','2026-01-01'%s));";
    scenario(String.format(shift, "JOUR", "Jour", "06:00", "18:00", "") + "s:=pg_temp.arret(p,'2026-03-02T05:00','2026-03-03T07:00');"
        + "x:=pg_temp.a('detail',jsonb_build_object('stop_id',s->>'id'));"
        + check("jsonb_array_length(x->'shifts')=2 AND x->'shifts'->0->>'minutes'='720' AND x->'shifts'->1->>'minutes'='60' AND x->>'off_shift_minutes'='780'", "jour seul", "x")
        + String.format(shift, "NUIT", "Nuit", "18:00", "06:00", "")
        + "x:=pg_temp.a('detail',jsonb_build_object('stop_id',s->>'id'));"
        + check("(SELECT string_agg(concat(e->>'code',e->>'minutes'),' ') FROM jsonb_array_elements(x->'shifts') e)='NUIT60 JOUR720 NUIT720 JOUR60' AND x->>'off_shift_minutes'='0'", "quatre quarts", "x")
        + check("x->'shifts'->0->>'day'='2026-03-01' AND x->'stop'->>'minutes'='1560'", "un seul arrêt", "x")
        // La ligne qui a son propre quart n'emploie plus ceux du site.
        + String.format(shift, "LIGNE", "Ligne", "08:00", "16:00", ",'line_id',l")
        + "x:=pg_temp.a('detail',jsonb_build_object('stop_id',s->>'id'));"
        + check("jsonb_array_length(x->'shifts')=1 AND x->'shifts'->0->>'code'='LIGNE' AND x->>'off_shift_minutes'='1080'", "quart de la ligne", "x"));
  }

  @Test void companyRulesApplyAtEntry() {
    scenario("s:=pg_temp.arret(p,pg_temp.il_y_a(120));"
        + "PERFORM pg_temp.m('save_settings','{\"version\":0,\"minor_stop_minutes\":10,\"include_minor_stops\":false,\"line_rule\":\"any_bottleneck\",\"late_entry_hours\":4,\"reason_required\":true}');"
        + refused("pg_temp.arret(q,pg_temp.il_y_a(400),pg_temp.il_y_a(300),jsonb_build_object('reason_id',m1))", "22023", "délai est de 4 heures")
        + refused("pg_temp.arret(q,pg_temp.il_y_a(90),pg_temp.il_y_a(60))", "22023", "Motif requis")
        + "PERFORM pg_temp.arret(q,pg_temp.il_y_a(400),pg_temp.il_y_a(200),jsonb_build_object('reason_id',m1));"
        + refused("pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(5)))", "22023", "Motif requis")
        + "s:=pg_temp.agir('qualify',s,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('reason_id',m1))));"
        + "s:=pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(5)));"
        + refused("pg_temp.agir('qualify',s,'{\"segments\":[{}]}')", "22023", "Motif requis"));
  }

  @Test void aPointIsUnknownUntilSomeoneSeesItRunning() {
    String state = "(SELECT e->>'state' FROM jsonb_array_elements(pg_temp.a('snapshot')->'points') e WHERE e->>'code'='P1')";
    scenario(check(state + "='UNKNOWN'", "sans constat", state)
        + "PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id',p));" + check(state + "='RUNNING'", "constat", state)
        // Le constat contredit un arrêt qui couvrirait cet instant.
        + refused("pg_temp.arret(p,pg_temp.il_y_a(30))", "22023", "constaté en marche")
        + "s:=pg_temp.arret(p,pg_temp.il_y_a(0));" + check(state + "='STOPPED'", "arrêt", state)
        + refused("pg_temp.a('confirm_running',jsonb_build_object('point_id',p))", "22023", "confirmez d''abord sa reprise"));
  }

  @Test void maintenanceKeepsItsNotifications() {
    scenario("s:=pg_temp.arret(p,pg_temp.il_y_a(60),NULL,'{\"observation\":\"Bruit anormal\"}');"
        + "s:=pg_temp.agir('create_notice',s,'{\"priority\":\"high\"}');"
        + check("s->>'notice_number' LIKE 'AVM-%' AND s->>'notice_status'='new'", "avis", "s")
        + refused("pg_temp.agir('create_notice',s)", "22023", "porte déjà un avis")
        + "x:=pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T09:00');"
        + "r:=pg_temp.a('search_notices',jsonb_build_object('stop_id',x->>'id'))->'notices';"
        + check("jsonb_array_length(r)=1 AND r->0->>'number'=s->>'notice_number' AND r->0->>'title' LIKE 'Arrêt ARR-%'", "avis de l''équipement", "r")
        // Deux arrêts d'une même panne citent le même avis, sans copie.
        + "x:=pg_temp.agir('link_notice',x,jsonb_build_object('notice_number',s->>'notice_number'));"
        + check("x->>'notice_number'=s->>'notice_number'", "lien", "x")
        + "x:=pg_temp.agir('link_notice',x,'{\"notice_number\":\"\"}');" + check("x->>'notice_number' IS NULL", "lien retiré", "x")
        + refused("pg_temp.agir('link_notice',x,'{\"notice_number\":\"AVM-0000-9999\"}')", "22023", "Avis inconnu")
        + "r:=maintenance('notify',jsonb_build_object('expected_tenant_id','" + A + "','request_id',gen_random_uuid(),'equipment_id','" + E2 + "','title','Broyeur'));"
        + refused("pg_temp.agir('link_notice',x,jsonb_build_object('notice_number',r->'notification'->>'number'))", "22023", "autre équipement")
        + "x:=pg_temp.arret(q,pg_temp.il_y_a(60));" + refused("pg_temp.agir('create_notice',x)", "22023", "Aucun équipement")
        + "RESET ROLE; UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + A + "' AND module_name='Maintenance'; SET LOCAL ROLE authenticated;"
        + "BEGIN PERFORM pg_temp.a('search_notices',jsonb_build_object('stop_id',s->>'id')); RAISE EXCEPTION 'module inactif ignoré' USING ERRCODE='P0099';"
        + " EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;");
  }

  @Test void rightsAndCompanyAreCheckedByTheDatabase() {
    String fichier = "register_attachment('downtime_stop',(s->>'id')::uuid,'" + A + "/downtime_stop/'||(s->>'id')||'/%s-photo.png','photo.png','image/png',1000,repeat('a',64),NULL,NULL)";
    scenario("s:=pg_temp.arret(p,pg_temp.il_y_a(60)); PERFORM " + String.format(fichier, "1") + ";"
        + check("(SELECT count(*) FROM document_attachments WHERE doc_type='downtime_stop')=1", "pièce jointe", "s")
        + refused("downtime_stop('snapshot','{\"expected_tenant\":\"" + B + "\"}')", "42501", "inaccessible")
        + refused("pg_temp.a('effacer')", "22023", "inconnue")
        + refused("pg_temp.a('detail','{\"stop_id\":\"" + K + "\"}')", "22023", "introuvable")
        + "BEGIN PERFORM 1 FROM downtime_stops; RAISE EXCEPTION 'table lisible' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;"
        + "PERFORM set_config('request.jwt.claim.sub','" + VIEWER + "',true);"
        + refused("pg_temp.a('snapshot')", "42501", "lecture Downtime")
        + check("(SELECT count(*) FROM document_attachments WHERE doc_type='downtime_stop')=0", "pièce visible sans droit", "s"));
  }

  /** V564 : recherche, à traiter, bornes, droit d'export et signal de changement. */
  @Test void theRegisterIsSearchedBoundedAndSignalled() {
    scenario("s:=pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T09:00',jsonb_build_object('reason_id',m1,'observation','Courroie usée'));"
        + "PERFORM pg_temp.arret(q,'2026-03-02T08:00','2026-03-02T09:00');x:=pg_temp.arret(q,pg_temp.il_y_a(30),NULL,jsonb_build_object('reason_id',m1));"
        + check("pg_temp.a('snapshot','{\"search\":\" COURROIE \"}')->'stops'->0->>'id'=s->>'id' AND pg_temp.a('snapshot','{\"search\":\"dt-e1\"}')->>'total'='1'", "recherche", "s")
        + check("pg_temp.a('snapshot',jsonb_build_object('search',s->>'number'))->>'total'='1' AND pg_temp.a('snapshot','{\"search\":\"%\"}')->>'total'='0'", "numéro et caractère spécial", "s")
        // Un arrêt ouvert avec motif et un arrêt clos sans motif restent à traiter ; annulé, plus rien à faire.
        + check("pg_temp.a('snapshot','{\"todo\":true}')->>'total'='2'", "à traiter", "s")
        + "PERFORM pg_temp.agir('cancel',x,'{\"reason\":\"Doublon\"}');" + check("pg_temp.a('snapshot','{\"todo\":true}')->>'total'='1'", "annulé", "s")
        + check("pg_temp.a('snapshot')->>'limit'='500' AND pg_temp.a('snapshot','{\"limit\":9999}')->>'limit'='2000'", "bornes", "s")
        + "SET CONSTRAINTS ALL IMMEDIATE;" + check("(SELECT count(*) FROM downtime_signals)=1", "signal", "s")
        + "RESET ROLE;" + check("NOT EXISTS (SELECT 1 FROM erp_role_permissions a WHERE a.permission_code='downtime.read' AND NOT EXISTS (SELECT 1 FROM erp_role_permissions b WHERE b.role_id=a.role_id AND b.permission_code='downtime.export'))", "droit d''export", "s")
        + check("NOT has_table_privilege('authenticated','downtime_signals','INSERT,UPDATE,DELETE')", "signal en lecture seule", "s"));
  }

  /** Site décalé de l'heure universelle : heures saisies, futur, quarts, périodes et historique suivent l'heure du site. */
  @Test void aSiteFarFromUniversalTimeKeepsItsOwnClock() {
    String shift = "PERFORM pg_temp.m('save_shift',jsonb_build_object('code','%s','name','%s','site_id','" + S1 + "','start_time','%s','end_time','%s','valid_from','2026-01-01'));";
    String instant = "(SELECT to_char(x.started_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI') FROM downtime_stops x WHERE x.id=(s->>'id')::uuid)";
    // America/New_York : UTC-5 en hiver, UTC-4 après le 8 mars 2026 à 2 h.
    scenario("RESET ROLE; UPDATE core_sites SET timezone='America/New_York' WHERE id='" + S1 + "'; SET LOCAL ROLE authenticated;"
        + String.format(shift, "JOUR", "Jour", "06:00", "18:00") + String.format(shift, "NUIT", "Nuit", "18:00", "06:00")
        + "s:=pg_temp.arret(p,'2026-03-02T17:50','2026-03-02T18:20');"
        + "RESET ROLE;" + check(instant + "='2026-03-02 22:50'", "instant enregistré", instant) + "SET LOCAL ROLE authenticated;"
        + check("s->>'started'='2026-03-02T17:50' AND s->>'ended'='2026-03-02T18:20'", "heure relue", "s")
        + "x:=pg_temp.a('detail',jsonb_build_object('stop_id',s->>'id'));"
        + check("(SELECT string_agg(concat(e->>'code',e->>'minutes'),' ') FROM jsonb_array_elements(x->'shifts') e)='JOUR10 NUIT20'", "quarts locaux", "x")
        + check("x->'history'->0->>'at'=to_char(now() AT TIME ZONE 'America/New_York','YYYY-MM-DD\"T\"HH24:MI')", "historique à l''heure du site", "x")
        // Le 2 mars au soir est déjà le 3 mars en heure universelle : la période suit le jour du site.
        + "PERFORM pg_temp.arret(q,'2026-03-02T21:00','2026-03-02T22:00');"
        + check("pg_temp.a('snapshot','{\"from\":\"2026-03-02\",\"to\":\"2026-03-02\"}')->>'total'='2' AND pg_temp.a('snapshot','{\"from\":\"2026-03-03\"}')->>'total'='0'", "jour du site", "x")
        // Nuit du changement d'heure : douze heures affichées, onze réelles.
        + "s:=pg_temp.arret(p,'2026-03-07T18:00','2026-03-08T06:00'); x:=pg_temp.a('detail',jsonb_build_object('stop_id',s->>'id'));"
        + check("s->>'minutes'='660' AND x->'shifts'->0->>'code'='NUIT' AND x->'shifts'->0->>'minutes'='660' AND x->>'off_shift_minutes'='0'", "changement d''heure", "x")
        // L'heure universelle est en avance sur le site : la saisir serait déclarer un arrêt futur.
        + refused("pg_temp.arret(q,pg_temp.il_y_a(0))", "22023", "dans le futur")
        + "s:=pg_temp.arret(q,to_char(now() AT TIME ZONE 'America/New_York','YYYY-MM-DD\"T\"HH24:MI'));"
        + check("s->>'minutes' IN ('0','1')", "arrêt commencé maintenant", "s")
        + check("(SELECT e->>'state_since'=s->>'started' FROM jsonb_array_elements(pg_temp.a('snapshot')->'points') e WHERE e->>'code'='P2')", "depuis", "s")
        + "PERFORM pg_temp.m('save_settings','{\"version\":0,\"minor_stop_minutes\":10,\"include_minor_stops\":false,\"line_rule\":\"any_bottleneck\",\"late_entry_hours\":2,\"reason_required\":false}');"
        + "PERFORM pg_temp.arret(p,to_char((now()-interval '100 minutes') AT TIME ZONE 'America/New_York','YYYY-MM-DD\"T\"HH24:MI'));"
        + refused("pg_temp.arret(q,to_char((now()-interval '4 hours') AT TIME ZONE 'America/New_York','YYYY-MM-DD\"T\"HH24:MI'),"
            + "to_char((now()-interval '3 hours') AT TIME ZONE 'America/New_York','YYYY-MM-DD\"T\"HH24:MI'))", "22023", "délai est de 2 heures"));
  }
}
