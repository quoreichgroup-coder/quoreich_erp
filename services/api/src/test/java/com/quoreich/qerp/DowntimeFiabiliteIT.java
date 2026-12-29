package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeArretsReelsIT.refused;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V560 et V561 : lignes datées, quarts d'exception, fourchette, constats oubliés, heures corrigées, avis de panne et rôles. */
@SpringBootTest
class DowntimeFiabiliteIT {
  private static final String DB = "qerp_it_downtime_fiabilite";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "eeeeeeee-0000-0000-0000-000000000433";
  private static final String S1 = "aaaa0433-0000-0000-0000-000000000001";
  private static final String W1 = "aaaa0433-0000-0000-0000-000000000011";
  private static final String E1 = "aaaa0433-0000-0000-0000-000000000021";
  private static final String C1 = "aaaa0560-0000-0000-0000-000000000001";
  private static final String C2 = "aaaa0560-0000-0000-0000-000000000002";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  private static final String JOUR = quart("J", "08:00", "18:00", "");

  private static void scenario(String body) { PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(body)); }
  private static String quart(String code, String debut, String fin, String plus) {
    return "PERFORM " + quartSeul(code, debut, fin, plus) + ";";
  }
  private static String quartSeul(String code, String debut, String fin, String plus) {
    return "pg_temp.m('save_shift',jsonb_build_object('code','" + code + "','name','" + code + "','site_id','" + S1 + "','start_time','" + debut
        + "','end_time','" + fin + "','valid_from','2026-01-01'" + plus + "))";
  }
  private static String rapport(String de, String a, String plus) {
    return "r:=downtime_report('summary',jsonb_build_object('expected_tenant','" + A + "','from','" + de + "','to','" + a + "'" + plus + "));";
  }
  private static String proprietaire(String sql) { return "RESET ROLE;" + sql + "SET LOCAL ROLE authenticated;"; }
  private static String point(String version, String ligne, String plus) {
    return "pg_temp.m('save_point',jsonb_build_object('id',p,'version'," + version + ",'code','P1','name','Concasseur','line_id'," + ligne
        + ",'work_center_id','" + W1 + "','equipment_code','DT-E1','bottleneck',true,'valid_from','2026-01-01'" + plus + "))";
  }
  private static String constat(String heure, String motif) {
    return "pg_temp.a('confirm_running',jsonb_build_object('point_id',p,'observed'," + heure + (motif == null ? "" : ",'reason','" + motif + "'") + "))";
  }

  /** M1 : déplacer un point ne déplace ni ses anciens arrêts ni son ancien temps d'ouverture. */
  @Test void movingAPointKeepsItsPastOnTheOldLine() {
    scenario(JOUR + "f:=pg_temp.m('save_line','{\"code\":\"L2\",\"name\":\"Ligne 2\",\"site_id\":\"" + S1 + "\"}');"
        + "s:=pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T09:00',jsonb_build_object('reason_id',m1));"
        + "PERFORM " + point("1", "f", "") + ";"
        + rapport("2026-03-02", "2026-03-02", ",'line_id',l,'point_id',p")
        + check("r->'totals'->>'required'='600' AND r->'totals'->>'unscheduled'='60' AND r->'counts'->>'active'='1' AND r->'points'->0->>'line_code'='L1'", "ancienne ligne", "r")
        + rapport("2026-03-02", "2026-03-02", ",'line_id',f")
        + check("r->'totals'->>'opening'='0' AND r->'counts'->>'active'='0' AND r->'pareto'='[]'", "nouvelle ligne vide", "r")
        + "x:=downtime_report('contributions',jsonb_build_object('expected_tenant','" + A + "','from','2026-03-02','to','2026-03-02'));"
        + check("x->>'total'='1' AND x->'stops'->0->>'line_code'='L1'", "arrêts de la cause", "x")
        // Un arrêt oublié, saisi après le déplacement, appartient à la ligne de son jour.
        + "x:=pg_temp.arret(p,'2026-03-03T10:00','2026-03-03T11:00');" + check("x->>'line_code'='L1'", "ligne du jour de l''arrêt", "x")
        + "x:=pg_temp.arret(p,pg_temp.il_y_a(1),pg_temp.il_y_a(0));" + check("x->>'line_code'='L2'", "ligne d''aujourd''hui", "x"));
  }

  @Test void aLineChangeIsDatedWithoutRewritingRecordedStops() {
    scenario(JOUR + "f:=pg_temp.m('save_line','{\"code\":\"L2\",\"name\":\"Ligne 2\",\"site_id\":\"" + S1 + "\"}');"
        + "s:=pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T09:00');"
        + refused(point("1", "f", ",'line_from',(now()+interval '2 days')::date"), "22023", "dans le futur")
        + refused(point("1", "f", ",'line_from','2026-03-01'"), "22023", "sur l''ancienne ligne")
        + "PERFORM " + point("1", "f", ",'line_from','2026-03-05'") + ";"
        + refused(point("2", "l", ",'line_from','2026-03-04'"), "22023", "déjà changé de ligne")
        // Une période à cheval montre le point une fois par ligne, et les minutes s'ajoutent.
        + rapport("2026-03-04", "2026-03-05", ",'point_id',p")
        + check("jsonb_array_length(r->'points')=2 AND r->'points'->0->>'opening'='600' AND r->'points'->1->>'opening'='600' AND r->'totals'->>'opening'='1200'", "deux lignes", "r"));
  }

  /** M2 : corriger le libellé d'un point désactivé ne rallonge pas son suivi. */
  @Test void editingAnInactivePointDoesNotExtendIt() {
    scenario(JOUR + "PERFORM " + point("1", "l", ",'active',false") + ";"
        + proprietaire("UPDATE downtime_points SET updated_at='2026-03-10T12:00Z' WHERE id=p;"
            + "IF to_regclass('public.downtime_point_periods') IS NOT NULL THEN EXECUTE 'UPDATE downtime_point_periods SET valid_from=''2026-03-11'' WHERE line_id IS NULL'; END IF;")
        + rapport("2026-03-09", "2026-03-20", ",'point_id',p") + check("r->'totals'->>'opening'='1200'", "suivi jusqu''au 10", "r")
        + "PERFORM " + point("2", "l", ",'active',false,'observation','x'") + ";"
        + rapport("2026-03-09", "2026-03-20", ",'point_id',p") + check("r->'totals'->>'opening'='1200'", "libellé corrigé", "r")
        // Réactivé : le trou reste un trou, il ne devient pas du temps sans preuve.
        + "PERFORM " + point("3", "l", "") + ";"
        + rapport("2026-03-09", "2026-03-20", ",'point_id',p") + check("r->'totals'->>'opening'='1200'", "réactivé", "r"));
  }

  /** Les sociétés existantes retrouvent leurs anciennes lignes dans l'historique des données de base. */
  @Test void pastAssignmentsAreRebuiltFromHistory() {
    scenario("f:=pg_temp.m('save_line','{\"code\":\"L2\",\"name\":\"Ligne 2\",\"site_id\":\"" + S1 + "\"}');"
        + "PERFORM " + point("1", "f", "") + ";PERFORM " + point("2", "f", ",'active',false") + ";PERFORM " + point("3", "f", ",'active',false") + ";"
        + proprietaire("UPDATE downtime_master_history SET occurred_at=CASE version WHEN 1 THEN '2026-02-01' WHEN 2 THEN '2026-03-05' WHEN 3 THEN '2026-03-10' ELSE '2026-03-20' END::timestamptz"
            + " WHERE object_type='point' AND object_id=p; DELETE FROM downtime_point_periods; PERFORM qerp_module_internal.dt_rebuild_point_periods();"
            + "SELECT jsonb_agg(jsonb_build_array(valid_from,CASE line_id WHEN l THEN 'L1' WHEN f THEN 'L2' END,bottleneck) ORDER BY valid_from) INTO r FROM downtime_point_periods WHERE point_id=p;"
            + check("r='[[\"0001-01-01\",\"L1\",true],[\"2026-03-05\",\"L2\",true],[\"2026-03-11\",null,false]]'", "affectations", "r")
            + check("(SELECT count(*) FROM downtime_point_periods WHERE point_id=q)=1", "autre point", "r")));
  }

  /** M3 : l'exception arrive dans la Maintenance après les quarts ; le temps commun ne compte qu'une fois. */
  @Test void anExceptionDayNeverCountsTheSameTimeTwice() {
    scenario(proprietaire("INSERT INTO eam_calendars(id,tenant_id,code,name,working_days) VALUES ('" + C1 + "','" + A + "','DT-SEM','Semaine','{1,2,3,4,5}'),('" + C2 + "','" + A + "','DT-WE','Fin de semaine','{6,7}');")
        + quart("SEM", "08:00", "18:00", ",'calendar_id','" + C1 + "'") + quart("WE", "10:00", "20:00", ",'calendar_id','" + C2 + "'")
        // Le dimanche 8 mars est ouvert par exception sur le calendrier de semaine : 08:00–20:00, soit 720 minutes et non 1200.
        + proprietaire("INSERT INTO eam_calendar_days(tenant_id,calendar_id,day,hours) VALUES ('" + A + "','" + C1 + "','2026-03-08',10);")
        + rapport("2026-03-08", "2026-03-08", ",'point_id',p") + check("r->'totals'->>'opening'='720'", "temps commun", "r")
        + "PERFORM pg_temp.arret(p,'2026-03-08T10:00','2026-03-08T12:00');"
        + rapport("2026-03-08", "2026-03-08", ",'point_id',p") + check("r->'totals'->>'unscheduled'='120' AND r->'counts'->>'active'='1'", "arrêt compté une fois", "r")
        // Un nouveau quart est refusé quand l'exception existe déjà.
        + refused(quartSeul("WE2", "06:00", "09:00", ",'calendar_id','" + C2 + "'"), "22023", "SEM le 08/03/2026"));
  }

  /** D9 : la preuve manquante donne deux bornes ; le chiffre officiel reste absent. */
  @Test void missingProofGivesARangeNotAFigure() {
    scenario(JOUR + "PERFORM pg_temp.arret(p,'2026-03-02T09:00','2026-03-02T10:00',jsonb_build_object('reason_id',m1));"
        // 600 min requises, 60 min sans preuve avant 09:00, 60 min d'arrêt : 80 % si arrêté, 90 % si en marche.
        + rapport("2026-03-02", "2026-03-02", ",'point_id',p")
        + check("r->'totals'->'availability'='null' AND r->'totals'->>'status'='unknown' AND r->'totals'->>'availability_low'='80.00' AND r->'totals'->>'availability_high'='90.00'", "fourchette", "r")
        + "PERFORM " + constat("'2026-03-02T08:00'", "Oubli de saisie") + ";" + rapport("2026-03-02", "2026-03-02", ",'point_id',p")
        + check("r->'totals'->>'availability'='90.00' AND r->'totals'->>'availability_low'='90.00' AND r->'totals'->>'availability_high'='90.00'", "preuve complète", "r")
        + rapport("2026-03-04", "2026-03-04", ",'point_id',p")
        + check("r->'totals'->>'required'='600' AND r->'totals'->'availability_low'='null' AND r->'totals'->'availability_high'='null'", "aucune preuve", "r"));
  }

  /** D1 : constat oublié, saisi après coup, puis retiré ; rien ne s'efface. */
  @Test void aForgottenCheckIsRecordedLateAndCanBeWithdrawn() {
    String etat = "(SELECT e->>'state' FROM jsonb_array_elements(pg_temp.a('snapshot')->'points') e WHERE e->>'code'='P1')";
    String liste = "pg_temp.a('checks',jsonb_build_object('point_id',p))->'checks'";
    scenario(JOUR + refused(constat("'2026-03-02T08:05'", null), "22023", "Motif requis")
        + refused(constat("pg_temp.il_y_a(-60)", null), "22023", "dans le futur")
        + refused(constat("'2025-06-01T08:00'", "Oubli"), "22023", "pas suivi à cette date")
        + "s:=pg_temp.arret(p,'2026-03-02T10:00','2026-03-02T11:00');"
        + refused(constat("'2026-03-02T10:30'", "Oubli"), "22023", "couvre cette heure")
        // À l'heure exacte de la reprise, la machine tourne. Deux envois ne font qu'un constat.
        + "PERFORM " + constat("'2026-03-02T11:00'", "Oubli") + ";PERFORM " + constat("'2026-03-02T08:05'", "Téléphone déchargé") + ";PERFORM " + constat("'2026-03-02T08:05'", "Téléphone déchargé") + ";"
        + "x:=" + liste + ";" + check("jsonb_array_length(x)=2 AND x->1->>'observed'='2026-03-02T08:05' AND x->1->>'reason'='Téléphone déchargé' AND x->1->>'recorded'=pg_temp.il_y_a(0)", "heure observée et heure de saisie", "x")
        + rapport("2026-03-02", "2026-03-02", ",'point_id',p") + check("r->'totals'->>'unknown'='0'", "preuve", "r")
        + refused("pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T09:00')", "22023", "constaté en marche le 02/03/2026 08:05")
        + refused("pg_temp.a('withdraw_check',jsonb_build_object('point_id',p,'check_id',x->1->'id'))", "22023", "Motif du retrait")
        + refused("pg_temp.a('withdraw_check',jsonb_build_object('point_id',q,'check_id',x->1->'id','reason','Erreur'))", "22023", "Constat introuvable")
        + "PERFORM pg_temp.a('withdraw_check',jsonb_build_object('point_id',p,'check_id',x->1->'id','reason','Mauvaise machine'));"
        + refused("pg_temp.a('withdraw_check',jsonb_build_object('point_id',p,'check_id',x->1->'id','reason','Encore'))", "22023", "déjà retiré")
        // Le constat retiré ne prouve plus rien, ne bloque plus rien, et reste lisible.
        + "x:=" + liste + ";" + check("jsonb_array_length(x)=2 AND x->1->>'withdraw_reason'='Mauvaise machine' AND x->1->>'withdrawn' IS NOT NULL", "retrait gardé", "x")
        + rapport("2026-03-02", "2026-03-02", ",'point_id',p") + check("r->'totals'->>'unknown'='120'", "preuve retirée", "r")
        + "PERFORM pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T09:00');"
        // L'état du moment suit la même règle.
        + "PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id',q)); PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id',p));" + check(etat + "='RUNNING'", "en marche", etat)
        + "x:=" + liste + ";PERFORM pg_temp.a('withdraw_check',jsonb_build_object('point_id',p,'check_id',x->0->'id','reason','Erreur'));" + check(etat + "='UNKNOWN'", "plus de preuve", etat)
        + "PERFORM pg_temp.m('save_settings','{\"version\":0,\"minor_stop_minutes\":10,\"include_minor_stops\":false,\"line_rule\":\"any_bottleneck\",\"late_entry_hours\":4,\"reason_required\":false}');"
        + refused(constat("'2026-03-03T08:00'", "Oubli"), "22023", "délai est de 4 heures"));
  }

  /** M5 : les heures d'un arrêt se corrigent, avec un motif et les mêmes contrôles qu'à la déclaration. */
  @Test void stopTimesAreCorrectedWithAReason() {
    String corriger = "pg_temp.agir('correct',s,jsonb_build_object('started','%s','ended',%s,'reason',%s))";
    scenario(JOUR + "PERFORM pg_temp.arret(p,'2026-03-02T14:00','2026-03-02T15:00');"
        + "s:=pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T12:00');"
        + "s:=pg_temp.agir('qualify',s,jsonb_build_object('segments',jsonb_build_array(jsonb_build_object('until','2026-03-02T10:00','reason_id',m1),jsonb_build_object('reason_id',m2))));"
        + refused(String.format(corriger, "2026-03-02T08:30", "'2026-03-02T12:00'", "NULL"), "22023", "Motif de la correction")
        + refused(String.format(corriger, "2026-03-02T08:00", "'2026-03-02T12:00'", "'x'"), "22023", "Aucune heure")
        + refused(String.format(corriger, "2026-03-02T08:00", "NULL", "'x'"), "22023", "Reprise requise")
        + refused(String.format(corriger, "2026-03-02T08:00", "'2026-03-02T14:30'", "'x'"), "22023", "couvre déjà")
        + refused(String.format(corriger, "2026-03-02T10:00", "'2026-03-02T12:00'", "'x'"), "22023", "part de motif")
        + refused(String.format(corriger, "2026-03-02T08:00", "'2026-03-02T09:30'", "'x'"), "22023", "part de motif")
        + "PERFORM " + constat("'2026-03-02T13:00'", "Ronde") + ";"
        + refused(String.format(corriger, "2026-03-02T08:00", "'2026-03-02T13:30'", "'x'"), "22023", "constaté en marche")
        + "r:=" + String.format(corriger, "2026-03-02T08:30", "'2026-03-02T11:00'", "'Heure du cahier'") + ";"
        + check("r->>'minutes'='150' AND r->'segments'->0->>'minutes'='90' AND r->'segments'->1->>'minutes'='60' AND r->>'version'='3' AND r->>'number'=s->>'number'", "heures corrigées", "r")
        + refused(String.format(corriger, "2026-03-02T08:00", "'2026-03-02T11:00'", "'x'"), "40001", "rechargez")
        + "x:=pg_temp.a('detail',jsonb_build_object('stop_id',s->>'id'))->'history';"
        + check("x->2->>'action'='correct' AND x->2->>'reason'='Heure du cahier' AND x->1->>'started'='2026-03-02T08:00' AND x->2->>'started'='2026-03-02T08:30'", "avant et après", "x")
        // Arrêt ouvert : seul le début se corrige ici.
        + "s:=pg_temp.arret(q,pg_temp.il_y_a(60));"
        + refused("pg_temp.agir('correct',s,jsonb_build_object('started',pg_temp.il_y_a(50),'ended',pg_temp.il_y_a(5),'reason','x'))", "22023", "enregistrez sa reprise")
        + "s:=pg_temp.agir('correct',s,jsonb_build_object('started',pg_temp.il_y_a(90),'reason','x'));" + check("s->>'status'='OPEN' AND (s->>'minutes')::int IN (90,91)", "arrêt ouvert", "s"));
  }

  /** D5 et M10 : l'avis naît comme panne si on le demande, et l'arrêt mène à son ordre. */
  @Test void aNoticeCanBeABreakdownAndLeadsToItsOrder() {
    String avis = "(SELECT to_jsonb(n) FROM eam_notifications n WHERE n.number=s->>'notice_number')";
    String notifier = "maintenance('notify',jsonb_build_object('expected_tenant_id','" + A + "','request_id',gen_random_uuid(),'equipment_id','" + E1 + "','title','Bruit'))";
    scenario("s:=pg_temp.arret(p,'2026-03-02T08:00','2026-03-02T10:00');"
        + "s:=pg_temp.agir('create_notice',s,'{\"breakdown\":true}');"
        + "RESET ROLE; r:=" + avis + ";SET LOCAL ROLE authenticated;"
        + check("(r->>'breakdown')::boolean AND (r->>'breakdown_start')::timestamptz='2026-03-02T08:00Z' AND r->>'breakdown_end' IS NULL", "panne, reprise non écrite", "r")
        // La panne est encore ouverte côté Maintenance : le refus nomme l'avis à lier, et la liste le met en tête.
        + "x:=pg_temp.arret(p,'2026-03-03T08:00','2026-03-03T09:00'); PERFORM " + notifier + ";"
        + refused("pg_temp.agir('create_notice',x,'{\"breakdown\":true}')", "22023", "liez cet avis")
        + "r:=pg_temp.a('search_notices',jsonb_build_object('stop_id',x->>'id'))->'notices';"
        + check("r->0->>'number'=s->>'notice_number' AND r->0->>'breakdown'='true' AND r->1->>'breakdown'='false'", "avis de la panne d''abord", "r")
        // Un arrêt plus ancien que la panne déclarée ne doit pas être lié à elle.
        + "f:=(pg_temp.arret(p,'2026-03-01T08:00','2026-03-01T09:00')->>'id')::uuid; x:=pg_temp.a('detail',jsonb_build_object('stop_id',f))->'stop';"
        + refused("pg_temp.agir('create_notice',x,'{\"breakdown\":true}')", "22023", "sans la case panne")
        + "x:=pg_temp.agir('create_notice',x);" + check("x->>'notice_number' IS NOT NULL AND x->>'order_number' IS NULL", "avis simple", "x")
        + "r:=maintenance('create_order',jsonb_build_object('expected_tenant_id','" + A + "','request_id',gen_random_uuid(),'notification_id',"
        + "(SELECT e->'id' FROM jsonb_array_elements(maintenance('read_notifications','{\"expected_tenant_id\":\"" + A + "\"}')->'notifications') e WHERE e->>'number'=x->>'notice_number'),'expected_version',1));"
        + "x:=pg_temp.a('detail',jsonb_build_object('stop_id',f))->'stop';"
        + check("x->>'order_id'=r->'order'->>'id' AND x->>'order_number' IS NOT NULL", "ordre", "x")
        // Sans type « panne » actif, le refus dit quoi faire.
        + proprietaire("UPDATE eam_notification_types SET active=false WHERE category='malfunction';")
        + "x:=pg_temp.arret(p,'2026-02-01T08:00','2026-02-01T09:00');" + refused("pg_temp.agir('create_notice',x,'{\"breakdown\":true}')", "22023", "Paramètres Maintenance"));
  }

  /** E1 : trois rôles prêts à l'emploi, sans aucun droit Maintenance. */
  @Test void systemRolesSeparateDailyWorkCorrectionAndSetup() {
    String devenir = "RESET ROLE; DELETE FROM user_role_assignments WHERE user_id='" + LECTEUR + "'; PERFORM test_support.grant_role('" + LECTEUR + "','%s','" + A + "');"
        + "PERFORM set_config('request.jwt.claim.sub','" + LECTEUR + "',true); SET LOCAL ROLE authenticated;";
    String corriger = "pg_temp.agir('correct',s,jsonb_build_object('started',pg_temp.il_y_a(%s),'reason','Cahier'))";
    scenario(String.format(devenir, "downtime_operator")
        + "PERFORM pg_temp.a('confirm_running',jsonb_build_object('point_id',p)); s:=pg_temp.arret(q,pg_temp.il_y_a(30));"
        + refused(String.format(corriger, "40"), "42501", "Droit de correction")
        + refused("pg_temp.a('withdraw_check',jsonb_build_object('point_id',p,'reason','x'))", "42501", "Droit de correction")
        + refused("pg_temp.m('save_line','{}')", "42501", "données de base")
        + String.format(devenir, "downtime_shift_lead") + "s:=" + String.format(corriger, "40") + ";"
        + refused("pg_temp.m('save_settings','{}')", "42501", "règles")
        + "s:=pg_temp.arret(p,pg_temp.il_y_a(0));"
        + "BEGIN PERFORM pg_temp.agir('create_notice',s); RAISE EXCEPTION 'avis sans droit Maintenance' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;"
        + String.format(devenir, "downtime_manager") + "PERFORM pg_temp.m('save_line','{\"code\":\"L9\",\"name\":\"Ligne 9\",\"site_id\":\"" + S1 + "\"}');");
  }
}
