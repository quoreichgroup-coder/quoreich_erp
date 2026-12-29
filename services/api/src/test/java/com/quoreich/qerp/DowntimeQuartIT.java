package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeArretsReelsIT.refused;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V562 et V563 : relevé d'un quart, passation, approbation, faits tenus, réouverture. Quart 08:00–18:00 du 2 mars 2026, site à l'heure universelle. */
@SpringBootTest
class DowntimeQuartIT {
  private static final String DB = "qerp_it_downtime_quart";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String CHEF = "eeeeeeee-0000-0000-0000-000000000562";
  private static final String S1 = "aaaa0433-0000-0000-0000-000000000001";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  /** c devient le quart ; pg_temp.q(action, plus) agit sur le relevé affiché, comme l'écran : version et empreinte relues avant le geste. */
  private static final String OUTILS = "INSERT INTO auth.users(id) VALUES ('" + CHEF + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + CHEF + "','" + A + "','Awa Chef');"
      + "SELECT test_support.grant_role('" + CHEF + "','downtime_manager','" + A + "');"
      + "CREATE FUNCTION pg_temp.voir(_plus jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $f$ SELECT downtime_shift('detail',jsonb_build_object('expected_tenant','" + A + "',"
      + "'line_id',current_setting('t.ligne'),'shift_id',current_setting('t.quart'),'day','2026-03-02')||_plus) $f$;"
      + "CREATE FUNCTION pg_temp.q(_a text,_plus jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql AS $f$ DECLARE v jsonb:=pg_temp.voir(CASE WHEN _plus ? 'day' THEN jsonb_build_object('day',_plus->'day') ELSE '{}' END); BEGIN"
      + " RETURN downtime_shift(_a,jsonb_build_object('expected_tenant','" + A + "','line_id',v->'line_id','shift_id',v->'shift_id','day',v->'day','version',coalesce(v->'record'->'version','0'),'seen',v->'sheet'->'seen')||_plus); END $f$;"
      + "SET LOCAL ROLE authenticated;";

  private static void scenario(String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(
        quart("J", "08:00", "18:00", "") + "PERFORM set_config('t.ligne',l::text,true),set_config('t.quart',c::text,true);" + body).replace("SET LOCAL ROLE authenticated;DO", OUTILS + "DO"));
  }
  private static String quart(String code, String debut, String fin, String plus) {
    return "c:=pg_temp.m('save_shift',jsonb_build_object('code','" + code + "','name','Quart " + code + "','site_id','" + S1 + "','start_time','" + debut + "','end_time','" + fin + "','valid_from','2026-01-01'" + plus + "));";
  }
  private static String devenir(String qui) { return "PERFORM set_config('request.jwt.claim.sub','" + qui + "',true);"; }
  private static String arret(String point, String de, String a, String motif) {
    return "pg_temp.arret(" + point + ",'2026-03-02T" + de + "','2026-03-02T" + a + "',jsonb_build_object('reason_id'," + motif + "))";
  }
  private static String constat(String point, String heure) { return "pg_temp.a('confirm_running',jsonb_build_object('point_id'," + point + ",'observed','2026-03-02T" + heure + "','reason','Ronde'))"; }
  private static String regles(String version, String plus) {
    return "PERFORM pg_temp.m('save_settings',jsonb_build_object('version'," + version + ",'minor_stop_minutes',10,'include_minor_stops',false,'line_rule','any_bottleneck','reason_required',false" + plus + "));";
  }
  /** Un quart prouvé de bout en bout, un arrêt de 60 minutes sur p, soumis par l'administrateur. */
  private static final String PREUVES = "PERFORM " + constat("p", "08:00") + ",pg_temp.a('confirm_running',jsonb_build_object('point_id',q,'observed','2026-03-02T08:00','reason','Ronde'));";
  private static final String SOUMIS = PREUVES + "s:=" + arret("p", "10:00", "11:00", "m1") + ";PERFORM pg_temp.q('submit','{\"notes\":\"Surveiller le concasseur\"}');";
  private static final String APPROUVE = SOUMIS + devenir(CHEF) + "PERFORM pg_temp.q('approve');" + devenir(ADMIN);

  @Test void aShiftIsSubmittedAcknowledgedAndApprovedBySomeoneElse() {
    scenario("r:=pg_temp.voir();" + check("r->'record'='null' AND r->'sheet'->>'from'='2026-03-02T08:00' AND r->'sheet'->>'until'='2026-03-02T18:00' AND r->'sheet'->'totals'->>'required'='1200'", "avant tout geste", "r")
        + refused("pg_temp.q('approve')", "22023", "n''a pas été soumis")
        + SOUMIS + "r:=pg_temp.voir();"
        + check("r->'record'->>'status'='SUBMITTED' AND r->'record'->>'notes'='Surveiller le concasseur' AND r->'blockers'='[\"same_person\"]' AND (r->>'same_submitter')::boolean", "soumis", "r")
        + refused("pg_temp.q('submit')", "22023", "soumis") + refused("pg_temp.q('acknowledge')", "22023", "équipe suivante") + refused("pg_temp.q('approve')", "22023", "autre personne")
        + refused("pg_temp.q('save_notes','{\"notes\":\"x\"}')", "22023", "soumis")
        + devenir(CHEF) + "r:=pg_temp.q('acknowledge','{\"reason\":\"Vu avec l''''équipe\"}');"
        + check("r->'record'->>'acknowledged_name'='Awa Chef' AND r->'record'->>'status'='SUBMITTED' AND r->'record'->>'ack_note' LIKE 'Vu avec%'", "accusé", "r")
        + refused("pg_temp.q('acknowledge')", "22023", "déjà accusée")
        + "r:=pg_temp.q('approve');"
        + check("r->'record'->>'status'='APPROVED' AND r->>'shown_revision'='1' AND r->'sheet'->'totals'->>'availability'='95.00' AND r->'sheet'->>'acknowledged_name'='Awa Chef'", "approuvé", "r")
        + check("(SELECT string_agg(e->>'action',',') FROM jsonb_array_elements(r->'history') e)='submit,acknowledge,approve'", "historique", "r")
        + "r:=downtime_shift('list','{\"expected_tenant\":\"" + A + "\",\"from\":\"2026-03-01\",\"to\":\"2026-03-02\"}');"
        + check("r->>'total'='2' AND r->'shifts'->0->>'status'='APPROVED' AND r->'shifts'->0->>'stops'='1' AND r->'shifts'->0->>'unknown'='0' AND r->'shifts'->1->>'status'='OPEN' AND r->'counts'->>'OPEN'='1'", "liste", "r")
        + "r:=downtime_shift('list','{\"expected_tenant\":\"" + A + "\",\"from\":\"2026-03-01\",\"to\":\"2026-03-02\",\"status\":\"OPEN\"}');" + check("r->>'total'='1' AND r->'counts'->>'APPROVED'='1'", "filtre", "r"));
  }

  /** D1, motif et accusé : chaque règle de la société bloque ou laisse passer. */
  @Test void eachRuleBlocksOrLetsThrough() {
    scenario("s:=" + arret("p", "10:00", "11:00", "NULL::uuid") + ";PERFORM pg_temp.q('submit');" + devenir(CHEF)
        + "r:=pg_temp.voir();" + check("r->'blockers'='[\"no_proof\"]' AND r->'sheet'->>'to_qualify'='1'", "preuve", "r") + refused("pg_temp.q('approve')", "22023", "minutes sans preuve")
        + regles("0", ",'approval_requires_proof',false,'approval_requires_ack',true") + refused("pg_temp.q('approve')", "22023", "accusé réception")
        // Un écran qui n'envoie pas les nouvelles règles les laisse inchangées.
        + regles("1", "") + refused("pg_temp.q('approve')", "22023", "accusé réception")
        + regles("2", ",'approval_requires_ack',false").replace("'reason_required',false", "'reason_required',true") + refused("pg_temp.q('approve')", "22023", "pas de motif")
        + regles("3", "") + "r:=pg_temp.q('approve');" + check("r->'record'->>'status'='APPROVED'", "tout levé", "r"));
    scenario(PREUVES + "PERFORM pg_temp.q('submit');" + regles("0", ",'approval_second_person',false") + "r:=pg_temp.q('approve');" + check("r->'record'->>'status'='APPROVED'", "même personne permise", "r"));
  }

  @Test void nobodyApprovesWhatTheyHaveNotSeen() {
    scenario(SOUMIS + devenir(CHEF) + "r:=pg_temp.voir();"
        // Un arrêt arrive entre l'affichage et le clic : la version du relevé n'a pas bougé, l'empreinte si.
        + "PERFORM " + arret("q", "15:00", "15:30", "m1") + ";"
        + refused("pg_temp.q('approve',jsonb_build_object('seen',r->'sheet'->'seen'))", "40001", "changé depuis son affichage")
        + refused("pg_temp.q('approve','{\"seen\":null}')", "40001", "changé depuis") + refused("pg_temp.q('return','{\"version\":0,\"reason\":\"x\"}')", "40001", "rechargez")
        + "r:=pg_temp.q('approve');" + check("jsonb_array_length(r->'sheet'->'stops')=2", "relu puis approuvé", "r"));
  }

  /** Chaque geste est refusé sur la part figée, et permis en dehors. */
  @Test void anApprovedShiftKeepsItsFacts() {
    String fige = "du 02/03/2026";
    scenario(PREUVES.replace(";", "") + ";s:=" + arret("p", "10:00", "11:00", "m1") + ";"
        // x : arrêt à cheval, commencé dans le quart et repris après lui.
        + "x:=" + arret("q", "17:30", "19:00", "m1") + ";PERFORM pg_temp.q('submit');" + devenir(CHEF) + "PERFORM pg_temp.q('approve');"
        + refused(arret("p", "12:00", "12:30", "m1"), "22023", fige) + refused(arret("p", "17:50", "18:30", "m1"), "22023", fige)
        + refused("pg_temp.agir('qualify',s,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('reason_id',m2))))", "22023", fige)
        + refused("pg_temp.agir('correct',s,'{\"started\":\"2026-03-02T10:05\",\"ended\":\"2026-03-02T11:00\",\"reason\":\"x\"}')", "22023", fige)
        + refused("pg_temp.agir('cancel',s,'{\"reason\":\"x\"}')", "22023", fige) + refused("pg_temp.agir('cancel',x,'{\"reason\":\"x\"}')", "22023", fige)
        + refused(constat("p", "14:00"), "22023", fige)
        + refused("pg_temp.a('withdraw_check',jsonb_build_object('point_id',p,'check_id',pg_temp.a('checks',jsonb_build_object('point_id',p))->'checks'->0->'id','reason','x'))", "22023", fige)
        // Hors du quart : avant, après, et la fin de l'arrêt à cheval.
        + "PERFORM " + arret("p", "06:00", "07:00", "m1") + "," + arret("p", "18:00", "18:30", "m1") + "," + constat("p", "19:00") + ";"
        + "x:=pg_temp.agir('correct',x,'{\"started\":\"2026-03-02T17:30\",\"ended\":\"2026-03-02T20:00\",\"reason\":\"Cahier\"}');"
        + "x:=pg_temp.agir('qualify',x,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('until','2026-03-02T18:00','reason_id',m1),jsonb_build_object('reason_id',m2))));"
        // L'avis de maintenance n'est pas un fait du quart.
        + devenir(ADMIN) + "s:=pg_temp.agir('create_notice',s);" + check("s->>'notice_number' IS NOT NULL", "avis lié", "s")
        // Règle, quart et point changés : la photographie reste, et le contrôle ne se trompe pas.
        + "r:=pg_temp.voir();" + regles("0", ",'exclude_scheduled',false")
        + "PERFORM pg_temp.m('save_shift',jsonb_build_object('id',c,'version',1,'code','J','name','Matin','site_id','" + S1 + "','start_time','06:00','end_time','14:00','valid_from','2026-01-01'));"
        + check("pg_temp.voir()->'sheet'=r->'sheet'", "photographie", "r") + "PERFORM pg_temp.agir('link_notice',s,'{\"notice_number\":\"\"}');" + refused(arret("p", "15:00", "15:30", "m1"), "22023", fige)
        + "r:=downtime_shift('list','{\"expected_tenant\":\"" + A + "\",\"from\":\"2026-03-02\",\"to\":\"2026-03-02\"}');" + check("r->>'total'='1' AND r->'shifts'->0->>'stops'='2'", "liste figée", "r"));
  }

  /** Un arrêt resté ouvert à la fin du quart se reprend plus tard, même s'il change de classe (micro-arrêt). */
  @Test void aStopStillOpenAtApprovalCanBeResumed() {
    scenario("s:=pg_temp.arret(p,'2026-03-02T17:58',NULL,jsonb_build_object('reason_id',m1));" + PREUVES.replace("PERFORM " + constat("p", "08:00") + ",", "PERFORM ") + "PERFORM pg_temp.q('submit');"
        + regles("0", ",'approval_requires_proof',false") + devenir(CHEF) + "PERFORM pg_temp.q('approve');"
        + refused("pg_temp.agir('resume',s,'{\"ended\":\"2026-03-02T17:59\"}')", "22023", "faites-le rouvrir")
        + "s:=pg_temp.agir('resume',s,'{\"ended\":\"2026-03-02T19:00\"}');" + check("s->>'status'='CLOSED'", "repris", "s"));
  }

  @Test void reopeningNeedsItsOwnRightAndKeepsBothRevisions() {
    scenario(APPROUVE + refused("pg_temp.q('return','{\"reason\":\"x\"}')", "22023", "approuvé") + refused("pg_temp.q('reopen')", "22023", "Motif requis")
        + "r:=pg_temp.q('reopen','{\"reason\":\"Arrêt oublié\"}');" + check("r->'record'->>'status'='RETURNED' AND r->'record'->>'return_reason'='Arrêt oublié' AND r->'record'->'approved_at'='null' AND r->'shown_revision'='null'", "rouvert", "r")
        + "PERFORM " + arret("p", "12:00", "13:00", "m1") + ",pg_temp.q('submit');" + devenir(CHEF) + "r:=pg_temp.q('approve');"
        + check("r->'sheet'->'totals'->>'availability'='90.00' AND r->'record'->>'revision'='2' AND jsonb_array_length(r->'revisions')=2", "seconde révision", "r")
        + "r:=pg_temp.voir('{\"revision\":1}');" + check("r->'sheet'->'totals'->>'availability'='95.00' AND r->>'shown_revision'='1'", "première révision", "r")
        + refused("pg_temp.voir('{\"revision\":3}')", "22023", "Révision inconnue"));
    scenario(SOUMIS + devenir(CHEF) + refused("pg_temp.q('return')", "22023", "Motif requis") + "r:=pg_temp.q('return','{\"reason\":\"Motif faux\"}');"
        + check("r->'record'->>'status'='RETURNED'", "renvoyé", "r") + "PERFORM pg_temp.agir('cancel',s,'{\"reason\":\"Double\"}');"
        // De nouvelles consignes effacent l'accusé ; les mêmes le gardent.
        + "PERFORM pg_temp.q('submit','{\"notes\":\"Autre\"}');" + devenir(ADMIN) + "PERFORM pg_temp.q('acknowledge'),pg_temp.q('return','{\"reason\":\"x\"}');"
        + "r:=pg_temp.q('submit','{\"notes\":\"Autre\"}');" + check("r->'record'->>'acknowledged_at' IS NOT NULL", "accusé gardé", "r")
        + "PERFORM pg_temp.q('return','{\"reason\":\"x\"}'); r:=pg_temp.q('save_notes','{\"notes\":\"Encore\"}');" + check("r->'record'->'acknowledged_at'='null' AND r->'record'->>'status'='RETURNED'", "accusé retiré", "r"));
  }

  /** Quart de nuit avec pause : il porte la date de son début et s'arrête le lendemain ; un quart en cours ne se soumet pas. */
  @Test void aNightShiftBelongsToTheDayItStarts() {
    scenario(quart("N", "18:00", "08:00", ",'breaks','[{\"start\":\"00:00\",\"end\":\"01:00\"}]'::jsonb") + "PERFORM set_config('t.quart',c::text,true);"
        + "PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id',p,'observed','2026-03-02T18:00','reason','Ronde')),pg_temp.a('confirm_running',jsonb_build_object('point_id',q,'observed','2026-03-02T18:00','reason','Ronde'));"
        + "s:=pg_temp.arret(p,'2026-03-02T23:30','2026-03-03T01:30',jsonb_build_object('reason_id',m1));PERFORM pg_temp.q('submit');" + devenir(CHEF) + "r:=pg_temp.q('approve');"
        + check("r->'sheet'->>'until'='2026-03-03T08:00' AND r->'sheet'->'totals'->>'required'='1560' AND r->'sheet'->'stops'->0->>'minutes'='60'", "nuit", "r")
        + refused("pg_temp.arret(p,'2026-03-03T02:00','2026-03-03T03:00')", "22023", "N du 02/03/2026") + "PERFORM pg_temp.arret(p,'2026-03-03T08:00','2026-03-03T09:00');"
        + quart("T", "00:00", "00:00", ",'line_id',l,'valid_to',NULL").replace("'2026-01-01'", "current_date") .replace("c:=", "f:=")
        + "PERFORM set_config('t.quart',f::text,true);" + refused("pg_temp.q('submit',jsonb_build_object('day',current_date))", "22023", "pas terminé")
        + refused("pg_temp.q('submit',jsonb_build_object('day',current_date+1))", "22023", "pas commencé") + refused("pg_temp.q('submit','{\"day\":\"2025-01-01\"}')", "22023", "n''existe pas ce jour-là")
        + "r:=pg_temp.q('save_notes',jsonb_build_object('day',current_date,'notes','À suivre'));" + check("r->'record'->>'status'='OPEN' AND r->'record'->>'notes'='À suivre'", "consignes en cours de quart", "r"));
  }

  /** Droits, société et tables fermées. */
  @Test void rightsAndCompanyAreChecked() {
    String role = "RESET ROLE; DELETE FROM user_role_assignments WHERE user_id='" + CHEF + "'; PERFORM test_support.grant_role('" + CHEF + "','%s','" + A + "'); SET LOCAL ROLE authenticated;" + devenir(CHEF);
    scenario(SOUMIS + String.format(role, "viewer") + refused("pg_temp.voir()", "42501", "lecture")
        + String.format(role, "downtime_operator") + "PERFORM pg_temp.q('acknowledge');" + refused("pg_temp.q('approve')", "42501", "approbation") + refused("pg_temp.q('return','{\"reason\":\"x\"}')", "42501", "approbation")
        + String.format(role, "downtime_shift_lead") + "PERFORM pg_temp.q('approve');" + refused("pg_temp.q('reopen','{\"reason\":\"x\"}')", "42501", "réouverture")
        + String.format(role, "downtime_manager") + "PERFORM pg_temp.q('reopen','{\"reason\":\"x\"}');"
        + refused("downtime_shift('list','{\"expected_tenant\":\"" + B + "\",\"from\":\"2026-03-01\",\"to\":\"2026-03-02\"}')", "42501", "Société inaccessible")
        + refused("pg_temp.voir(jsonb_build_object('line_id',gen_random_uuid()))", "22023", "inconnu") + refused("pg_temp.voir('{\"day\":\"hier\"}')", "22023", "Filtre invalide")
        + refused("downtime_shift('list','{\"expected_tenant\":\"" + A + "\",\"from\":\"2026-01-01\",\"to\":\"2026-12-31\"}')", "22023", "trois mois")
        + "RESET ROLE; DELETE FROM user_role_assignments WHERE user_id='" + CHEF + "'; UPDATE profiles SET tenant_id='" + B + "' WHERE id='" + CHEF + "'; PERFORM test_support.grant_role('" + CHEF + "','admin','" + B + "');"
        + "INSERT INTO tenant_modules(tenant_id,module_name,status) VALUES ('" + B + "','Downtime','active') ON CONFLICT (tenant_id,module_name) DO UPDATE SET status='active'; SET LOCAL ROLE authenticated;"
        // La même ligne, demandée depuis l'autre société, n'existe pas.
        + refused("pg_temp.voir('{\"expected_tenant\":\"" + B + "\"}')", "22023", "inconnu")
        + "BEGIN PERFORM 1 FROM downtime_shift_records; RAISE EXCEPTION 'table lisible' USING ERRCODE='P0099'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;");
  }

  /** Avis et permis ouverts sur les machines de la ligne : visibles pour qui a accès à la Maintenance, absents pour les autres. */
  @Test void openMaintenanceIsShownToThoseWhoMaySeeIt() {
    scenario("s:=pg_temp.agir('create_notice'," + arret("p", "10:00", "11:00", "m1") + ");r:=pg_temp.voir()->'maintenance';"
        + check("r->'notices'->0->>'number'=s->>'notice_number' AND r->'notices'->0->>'equipment_code'='DT-E1' AND r->'permits'='[]'", "avis ouvert", "r")
        // Un permis délivré sur la machine de la ligne ; il n'apparaît que si la société a activé les permis.
        + "RESET ROLE; INSERT INTO eam_work_orders(tenant_id,number,equipment_id,title,priority,created_by,created_by_name) SELECT '" + A + "','OT-562',id,'Palier','high','" + ADMIN + "','Alpha' FROM inventory_equipment WHERE code='DT-E1' AND tenant_id='" + A + "';"
        + "INSERT INTO eam_permit_types(tenant_id,code,name) VALUES ('" + A + "','DTQ','Travail à chaud');"
        + "INSERT INTO eam_permits(tenant_id,number,work_order_id,type_id,requires_isolation,status,hazards,prepared_by,prepared_by_name,issued_at,valid_to) SELECT '" + A + "','PT-562',w.id,y.id,false,'issued','Feu','" + ADMIN + "','Alpha',now(),now()+interval '4 hours'"
        + " FROM eam_work_orders w,eam_permit_types y WHERE w.number='OT-562' AND y.code='DTQ' AND w.tenant_id='" + A + "' AND y.tenant_id='" + A + "'; SET LOCAL ROLE authenticated;"
        + check("pg_temp.voir()->'maintenance'->'permits'='[]'", "permis non activés", "r")
        + "RESET ROLE; INSERT INTO eam_permit_settings(tenant_id,enabled) VALUES ('" + A + "',true) ON CONFLICT (tenant_id) DO UPDATE SET enabled=true; SET LOCAL ROLE authenticated; r:=pg_temp.voir()->'maintenance'->'permits';"
        + check("r->0->>'number'='PT-562' AND r->0->>'status'='issued' AND r->0->>'order_number'='OT-562' AND r->0->>'equipment_code'='DT-E1'", "permis délivré", "r")
        + devenir(CHEF) + check("NOT pg_temp.voir() ? 'maintenance'", "sans accès Maintenance", "pg_temp.voir()"));
  }

  /** La liste des arrêts s'arrête aux 200 plus longs ; un arrêt court sans motif bloque quand même. */
  @Test void aShortStopWithoutReasonIsNeverHiddenByTheList() {
    scenario("RESET ROLE; INSERT INTO downtime_stops(tenant_id,number,point_id,line_id,work_center_id,started_at,ended_at,status,request_key,created_by,updated_by)"
        + " SELECT x.tenant_id,'QC-'||n,x.id,x.line_id,x.work_center_id,h,h+CASE WHEN n=200 THEN interval '1 minute' ELSE interval '2 minutes' END,'CLOSED',gen_random_uuid(),x.updated_by,x.updated_by"
        + " FROM downtime_points x,generate_series(0,200) n,LATERAL (SELECT '2026-03-02T08:00Z'::timestamptz+make_interval(mins=>n*3) AS h) z WHERE x.id=p AND n<200 OR x.id=q AND n=200;"
        + "INSERT INTO downtime_stop_segments(tenant_id,stop_id,seq,from_at,until_at,reason_id,time_element) SELECT tenant_id,id,1,started_at,ended_at,CASE WHEN number='QC-200' THEN NULL ELSE m1 END,'unscheduled' FROM downtime_stops WHERE number LIKE 'QC-%';"
        + "UPDATE downtime_stops SET started_at='2026-03-02T09:00Z',ended_at='2026-03-02T09:01Z' WHERE number='QC-200';UPDATE downtime_stop_segments SET from_at='2026-03-02T09:00Z',until_at='2026-03-02T09:01Z' WHERE stop_id=(SELECT id FROM downtime_stops WHERE number='QC-200');"
        + "SET LOCAL ROLE authenticated; PERFORM pg_temp.q('submit');" + regles("0", ",'approval_requires_proof',false").replace("'reason_required',false", "'reason_required',true") + devenir(CHEF) + "r:=pg_temp.voir();"
        + check("r->'sheet'->>'stops_total'='201' AND jsonb_array_length(r->'sheet'->'stops')=200 AND r->'sheet'->>'to_qualify'='1' AND r->'blockers'='[\"no_reason\"]'", "arrêt caché", "r->'sheet'->'to_qualify'")
        + refused("pg_temp.q('approve')", "22023", "pas de motif"));
  }

  /** Un mois, dix lignes, trois quarts : la liste répond en moins d'une seconde. */
  @Test void aMonthOfTenLinesStaysFast() {
    scenario(quart("S", "18:00", "00:00", "") + quart("N", "00:00", "08:00", "") + "RESET ROLE;"
        + "INSERT INTO downtime_lines(tenant_id,code,name,site_id,updated_by) SELECT '" + A + "','LX'||g,'Ligne '||g,'" + S1 + "','" + ADMIN + "' FROM generate_series(1,9) g;"
        + "INSERT INTO downtime_points(tenant_id,code,name,line_id,work_center_id,valid_from,active,updated_by) SELECT y.tenant_id,y.code||'-'||g,'Point',y.id,x.work_center_id,'2026-01-01',false,x.updated_by"
        + " FROM downtime_lines y,generate_series(1,3) g,downtime_points x WHERE x.id=p AND y.code LIKE 'LX%';PERFORM qerp_module_internal.dt_rebuild_point_periods();"
        + "INSERT INTO downtime_stops(tenant_id,number,point_id,line_id,work_center_id,started_at,ended_at,status,request_key,created_by,updated_by)"
        + " SELECT x.tenant_id,'QX-'||x.code||'-'||d,x.id,x.line_id,x.work_center_id,h,h+interval '40 minutes','CLOSED',gen_random_uuid(),x.updated_by,x.updated_by"
        + " FROM downtime_points x,generate_series(0,30) d,LATERAL (SELECT '2026-03-01T09:00Z'::timestamptz+make_interval(days=>d) AS h) z WHERE x.code LIKE 'LX%';"
        + "INSERT INTO downtime_stop_segments(tenant_id,stop_id,seq,from_at,until_at,reason_id,time_element) SELECT tenant_id,id,1,started_at,ended_at,m1,'unscheduled' FROM downtime_stops WHERE number LIKE 'QX-%';"
        + "SET LOCAL ROLE authenticated;x:=to_jsonb(clock_timestamp()); r:=downtime_shift('list','{\"expected_tenant\":\"" + A + "\",\"from\":\"2026-03-01\",\"to\":\"2026-03-31\"}');"
        + "s:=to_jsonb(extract(epoch FROM clock_timestamp()-(x#>>'{}')::timestamptz));RAISE NOTICE 'ANNEE mois % s',s;"
        + check("r->>'total'='930' AND jsonb_array_length(r->'shifts')=500", "930 quarts", "r->'total'") + check("s::text::numeric<1", "durée", "s"));
  }
}
