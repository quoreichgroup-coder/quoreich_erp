package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeArretsReelsIT.refused;
import static org.assertj.core.api.Assertions.assertThat;

import com.quoreich.qerp.modules.downtime.DowntimeController;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V761 et V762 : l'avis suit la classe de la machine, ne crée jamais d'ordre, et reste d'accord avec l'arrêt. */
@SpringBootTest
class DowntimeAvisSelonClasseIT {
  private static final String DB = "qerp_it_downtime_avis";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String AUTRE = "eeeeeeee-0000-0000-0000-000000000433";
  private static final String E1 = "aaaa0433-0000-0000-0000-000000000021";
  private static final String E2 = "aaaa0433-0000-0000-0000-000000000022";
  private static final String AVIS = "(SELECT to_jsonb(n) FROM eam_notifications n WHERE n.tenant_id='" + A + "' ORDER BY n.reported_at DESC,n.number DESC LIMIT 1)";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  /** m1 est une panne ; la machine du point P1 porte la classe donnée (vide : non classée). */
  private static void scenario(String classe, String body) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(proprietaire(
        "UPDATE downtime_reasons SET breakdown=true WHERE id=m1;"
            + (classe == null ? "" : "INSERT INTO eam_technical_objects(tenant_id,equipment_id,criticality) VALUES ('" + A + "','" + E1 + "','" + classe + "');")) + body));
  }
  private static String proprietaire(String sql) { return "RESET ROLE;" + sql + "SET LOCAL ROLE authenticated;"; }
  private static String lire(String variable, String sql) { return proprietaire(variable + ":=" + sql + ";"); }
  private static String arret(int depuis, String jusque, String motif) {
    return "pg_temp.arret(p,pg_temp.il_y_a(" + depuis + ")," + (jusque == null ? "NULL" : "pg_temp.il_y_a(" + jusque + ")") + ",jsonb_build_object('reason_id'," + motif + "))";
  }
  private static String maintenance(String action, String data) {
    return "maintenance('" + action + "',jsonb_build_object('expected_tenant_id','" + A + "'" + (action.startsWith("read") ? "" : ",'request_id',gen_random_uuid()") + ")||" + data + ")";
  }

  @Test @DisplayName("classe A : avis de panne seul, aux heures de l'arrêt, sans ordre de travail")
  void classeA() {
    scenario("high", "s:=" + arret(300, "180", "m1") + ";"
        + check("s->>'notice_type' IS NOT NULL AND s->>'notice_status'='new' AND s->>'notice_gap' IS NULL AND s->>'criticality'='high' AND s->'order_id'='null'", "avis seul", "s")
        + lire("r", AVIS) + check("(r->>'breakdown')::boolean AND r->>'priority'='high' AND (r->>'breakdown_end')::timestamptz-(r->>'breakdown_start')::timestamptz=interval '2 hours'", "heures", "r")
        + lire("r", "(SELECT to_jsonb(count(*)) FROM eam_work_orders WHERE tenant_id='" + A + "')") + check("r='0'", "aucun ordre", "r")
        + lire("r", "(SELECT to_jsonb(a) FROM erp_alerts a WHERE a.source_key='maintenance-notice:'||(s->>'notice_id'))")
        + check("r->>'severity'='critical' AND r->>'permission'='maintenance.plan' AND r->>'link'='/maintenance/transactions?notification='||(s->>'notice_id')", "cloche", "r"));
  }

  @Test @DisplayName("non classée : avis proposé ; classe C : rien ; micro-arrêt et attente : aucun avis")
  void autresClasses() {
    scenario(null, "s:=" + arret(300, "180", "m1") + ";" + check("s->>'notice_number' IS NULL AND s->>'notice_gap'='missing'", "proposé", "s")
        + "s:=pg_temp.agir('notify_maintenance',s);" + check("s->>'notice_number' IS NOT NULL AND s->>'notice_gap' IS NULL", "sur demande", "s"));
    scenario("low", "s:=" + arret(300, "180", "m1") + ";" + check("s->>'notice_number' IS NULL AND s->>'notice_gap' IS NULL", "classe C", "s"));
    scenario("high", "s:=" + arret(5, "3", "m1") + ";" + check("s->>'notice_number' IS NULL", "micro-arrêt", "s")
        + "s:=" + arret(2, null, "m1") + ";" + check("s->>'notice_number' IS NULL AND s->>'notice_gap'='waiting'", "en attente", "s")
        + proprietaire("UPDATE downtime_stops SET started_at=now()-interval '20 min' WHERE id=(s->>'id')::uuid; UPDATE downtime_stop_segments SET from_at=now()-interval '20 min' WHERE stop_id=(s->>'id')::uuid;"
            + "UPDATE downtime_stops SET version=version WHERE id=(s->>'id')::uuid;")
        + proprietaire("PERFORM qerp_jobs.downtime_notice_tick();")
        + "s:=pg_temp.a('detail',jsonb_build_object('stop_id',s->>'id'))->'stop';" + check("s->>'notice_number' IS NOT NULL", "passage régulier", "s"));
  }

  @Test @DisplayName("la reprise termine la panne, ou la laisse ouverte ; annuler la reprise rouvre les deux")
  void reprise() {
    scenario("high", "s:=" + arret(120, null, "m1") + ";s:=pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(10),'end_breakdown',false));"
        + check("s->>'notice_end' IS NULL AND s->>'notice_gap'='end_missing'", "panne ouverte", "s")
        + "s:=pg_temp.agir('end_breakdown',s);" + check("s->>'notice_end' IS NOT NULL AND s->>'notice_gap' IS NULL", "fin donnée", "s")
        + refused("pg_temp.agir('undo_resume',s)", "22023", "otif")
        + "s:=pg_temp.agir('undo_resume',s,'{\"reason\":\"Pas repartie\"}');" + check("s->>'status'='OPEN' AND s->>'notice_end' IS NULL", "rouvert", "s"));
  }

  @Test @DisplayName("correction, annulation et retrait : l'avis suit l'arrêt tant que la Maintenance ne l'a pas traité")
  void avisSuitArret() {
    scenario("high", "s:=" + arret(300, "180", "m1") + ";s:=pg_temp.agir('correct',s,jsonb_build_object('started',pg_temp.il_y_a(360),'ended',pg_temp.il_y_a(240),'reason','Cahier'));"
        + lire("r", AVIS) + check("(r->>'breakdown_start')::timestamptz<now()-interval '355 min' AND s->>'notice_gap' IS NULL", "heures alignées", "r")
        + "s:=pg_temp.agir('cancel',s,'{\"reason\":\"Doublon\"}');" + lire("r", AVIS) + check("r->>'status'='rejected'", "avis rejeté avec l''arrêt", "r")
        + lire("r", "(SELECT to_jsonb(a) FROM erp_alerts a WHERE a.source_key='maintenance-notice:'||(r->>'id'))") + check("(r->>'is_resolved')::boolean", "cloche fermée", "r"));
    scenario("high", "s:=" + arret(300, null, "m1") + ";" + refused("pg_temp.agir('withdraw_notice',s)", "22023", "Motif du retrait")
        + "s:=pg_temp.agir('withdraw_notice',s,'{\"reason\":\"Fausse alerte\"}');s:=pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(1)));"
        + check("s->>'notice_number' IS NULL AND s->>'notice_gap' IS NULL", "pas de nouvel avis", "s"));
  }

  @Test @DisplayName("panne partagée par deux arrêts : elle finit avec le dernier, et annuler une reprise la rouvre")
  void pannePartagee() {
    scenario("high", "s:=" + arret(120, null, "m1") + ";x:=pg_temp.arret(q,pg_temp.il_y_a(100),NULL,jsonb_build_object('reason_id',m1));"
        + proprietaire("UPDATE downtime_stops SET notification_id=(SELECT notification_id FROM downtime_stops WHERE id=(s->>'id')::uuid),notice_origin='linked',equipment_id='" + E1 + "' WHERE id=(x->>'id')::uuid;")
        + "x:=pg_temp.agir('resume',x,jsonb_build_object('ended',pg_temp.il_y_a(60)));" + lire("r", AVIS)
        + check("r->'breakdown_end'='null' AND x->>'notice_gap' IS NULL", "l''autre arrêt dure encore", "r")
        + "s:=pg_temp.agir('resume',s,jsonb_build_object('ended',pg_temp.il_y_a(80)));" + lire("r", AVIS)
        + check("(r->>'breakdown_end')::timestamptz>now()-interval '62 min'", "fin du dernier arrêt", "r")
        + "s:=pg_temp.agir('undo_resume',s,'{\"reason\":\"Pas repartie\"}');" + lire("r", AVIS) + check("r->'breakdown_end'='null'", "panne rouverte", "r"));
  }

  @Test @DisplayName("un opérateur sans accès Maintenance prévient, sans voir l'avis ni ses liens")
  void operateur() {
    scenario("high", "RESET ROLE; DELETE FROM user_role_assignments WHERE user_id='" + AUTRE + "'; PERFORM test_support.grant_role('" + AUTRE + "','downtime_operator','" + A + "');"
        + "PERFORM set_config('request.jwt.claim.sub','" + AUTRE + "',true); SET LOCAL ROLE authenticated;"
        + "s:=" + arret(120, null, "m1") + ";" + check("s->>'notice_number' IS NOT NULL AND s->>'notice_id' IS NULL AND s->>'order_id' IS NULL", "avis sans lien", "s")
        + "r:=to_jsonb((SELECT count(*) FROM eam_notifications));" + check("r='0'", "avis illisible", "r")
        + "r:=to_jsonb((SELECT count(*) FROM erp_alerts WHERE permission='maintenance.plan'));" + check("r='0'", "alerte invisible", "r")
        + "BEGIN PERFORM " + maintenance("read_notifications", "'{}'") + "; RAISE EXCEPTION 'lecture' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;"
        // L'arrêt d'une autre personne ne s'annule pas sans le droit de correction.
        + "PERFORM set_config('request.jwt.claim.sub','" + ADMIN + "',true); x:=pg_temp.arret(q,pg_temp.il_y_a(60)); PERFORM set_config('request.jwt.claim.sub','" + AUTRE + "',true);"
        + "BEGIN PERFORM pg_temp.agir('cancel',x,'{\"reason\":\"x\"}'); RAISE EXCEPTION 'annulation' USING ERRCODE='P0099'; EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;"
        // Ni retirer ni délier l'avis d'un arrêt déclaré par un autre ; ni marquer lue l'alerte des planificateurs.
        + proprietaire("UPDATE downtime_stops SET notification_id=(SELECT notification_id FROM downtime_stops WHERE id=(s->>'id')::uuid),notice_origin='linked',equipment_id='" + E1 + "' WHERE id=(x->>'id')::uuid;")
        + refused("pg_temp.agir('withdraw_notice',x,'{\"reason\":\"x\"}')", "42501", "autre personne") + refused("pg_temp.agir('link_notice',x)", "42501", "Maintenance requis")
        + "PERFORM mark_all_erp_alerts_read();" + lire("r", "(SELECT to_jsonb(count(*)) FROM erp_alerts WHERE permission='maintenance.plan' AND read_at IS NOT NULL)") + check("r='0'", "alerte toujours non lue", "r")
        + "s:=pg_temp.agir('withdraw_notice',s,'{\"reason\":\"Fausse alerte\"}');" + check("s->>'notice_number' IS NULL", "son propre arrêt", "s"));
  }

  @Test @DisplayName("un envoi impossible n'empêche jamais l'arrêt : il est gardé, montré et relançable")
  void envoiImpossible() {
    scenario("high", "PERFORM " + maintenance("read_setup", "'{}'") + ";PERFORM " + maintenance("notify", "jsonb_build_object('equipment_id','" + E2 + "','title','Broyeur')") + ";"
        + proprietaire("UPDATE eam_notification_types SET active=false WHERE category='malfunction';") + "s:=" + arret(120, null, "m1") + ";"
        + check("s->>'status'='OPEN' AND s->>'notice_gap'='failed' AND s->>'notice_error' IS NOT NULL", "arrêt gardé", "s")
        + "r:=pg_temp.a('gaps',jsonb_build_object('from',current_date-7,'to',current_date));" + check("r->'gaps' @> jsonb_build_array(jsonb_build_object('kind','failed','stop_id',s->>'id'))", "liste des écarts", "r")
        + proprietaire("UPDATE eam_notification_types SET active=true WHERE category='malfunction';") + "s:=pg_temp.agir('notify_maintenance',s);"
        + check("s->>'notice_number' IS NOT NULL AND s->>'notice_error' IS NULL", "relancé", "s"));
  }

  @Test @DisplayName("Maintenance : clôture avec panne ouverte avertie, refusée ou terminée ; clôture financière refusée ; avis rejeté rouvert")
  void clotures() {
    String ordre = "(SELECT to_jsonb(w) FROM eam_work_orders w WHERE w.id=f)";
    String clore = "jsonb_build_object('id',f,'expected_version',r->'version','closing_notes','Fait','equipment_condition','serviceable')";
    scenario("high", "s:=" + arret(300, null, "m1") + ";" + lire("x", AVIS)
        + "f:=(" + maintenance("create_order", "jsonb_build_object('notification_id',x->'id','expected_version',x->'version')") + "->'order'->>'id')::uuid;"
        + proprietaire("UPDATE eam_work_orders SET status='in_progress',released_at=now() WHERE id=f; INSERT INTO eam_confirmations(tenant_id,work_order_id,work_date,hours,is_final,technician_name,created_by,created_by_name) VALUES ('" + A + "',f,current_date,1,true,'Issa','" + ADMIN + "','Issa');")
        + "PERFORM " + maintenance("save_settings", "jsonb_build_object('close_breakdown_mode','block','expected_version',0)") + ";" + lire("r", ordre)
        + refused(maintenance("close_technical", clore), "QG050", "Panne encore ouverte")
        + "PERFORM " + maintenance("close_technical", clore + "||jsonb_build_object('breakdown_end',now()-interval '1 min')") + ";"
        + lire("x", AVIS) + check("x->>'breakdown_end' IS NOT NULL AND x->>'status'='closed'", "fin donnée à la clôture", "x")
        // Panne rouverte après coup : la clôture financière attend sa fin.
        + proprietaire("UPDATE eam_notifications SET breakdown_end=NULL WHERE id=(x->>'id')::uuid;") + lire("r", ordre)
        + refused(maintenance("financial_close", "jsonb_build_object('id',f,'expected_version',r->'version')"), "QG050", "la panne est encore ouverte"));
    scenario(null, "x:=" + maintenance("notify", "jsonb_build_object('equipment_id','" + E1 + "','title','Bruit')") + "->'notification';"
        + "x:=" + maintenance("reject_notification", "jsonb_build_object('id',x->'id','expected_version',x->'version','reason','Erreur')") + "->'notification';"
        + refused(maintenance("reopen_notification", "jsonb_build_object('id',x->'id','expected_version',x->'version')"), "22023", "")
        + "x:=" + maintenance("reopen_notification", "jsonb_build_object('id',x->'id','expected_version',x->'version','reason','Vraie anomalie')") + "->'notification';"
        + check("x->>'status'='new' AND x->>'rejection_reason' IS NULL", "rouvert", "x")
        + lire("r", "(SELECT to_jsonb(o) FROM eam_technical_objects o WHERE o.equipment_id='" + E1 + "')") + check("r IS NOT NULL AND r->'criticality'='null'", "fiche créée, non classée", "r"));
  }

  @Test @DisplayName("équipement : ni déclassé avec une panne ouverte, ni changé sur l'avis d'un arrêt ; priorité selon la classe")
  void equipementProtege() {
    scenario("high", "s:=" + arret(300, null, "m1") + ";" + lire("x", AVIS)
        + refused(maintenance("update_notification", "jsonb_build_object('id',x->'id','expected_version',x->'version','equipment_id','" + E2 + "')"), "QG050", "il vient d''un arrêt")
        + refused(maintenance("decommission", "jsonb_build_object('equipment_id','" + E1 + "','expected_version',(SELECT version FROM eam_technical_objects WHERE equipment_id='" + E1 + "'),'reason','Vendu')"), "QG050", ""));
    scenario("low", "x:=" + maintenance("notify", "jsonb_build_object('equipment_id','" + E1 + "','title','Bruit')") + "->'notification';" + check("x->>'priority'='low'", "classe C en marche", "x")
        + "x:=" + maintenance("notify", "jsonb_build_object('equipment_id','" + E2 + "','title','Bruit')") + "->'notification';" + check("x->>'priority'='medium'", "non classée en marche", "x"));
  }

  @Test @DisplayName("l'API sur site ouvre les mêmes actions que la base")
  void actionsDeLApi() {
    String base = PostgresFixture.textAsAdmin(DB, "SELECT substring(prosrc FROM '_action NOT IN \\(([^)]*)\\)') FROM pg_proc WHERE oid='public.downtime_stop(text,jsonb)'::regprocedure");
    assertThat(DowntimeController.STOP_ACTIONS).containsExactlyInAnyOrder(base.replace("'", "").split(","));
  }

  @Test @DisplayName("règles de la société : classe B automatique, tout éteint, valeurs refusées")
  void reglages() {
    String regles = "pg_temp.m('save_settings',downtime_master('snapshot','{\"expected_tenant\":\"" + A + "\"}')->'settings'||%s)";
    scenario("medium", refused(String.format(regles, "'{\"notice_rules\":{\"high\":\"toujours\"}}'::jsonb"), "22023", "")
        + "PERFORM " + String.format(regles, "'{\"notice_rules\":{\"high\":\"auto\",\"medium\":\"auto\",\"low\":\"none\",\"none\":\"propose\"}}'::jsonb") + ";"
        + "s:=" + arret(300, "180", "m1") + ";" + check("s->>'notice_number' IS NOT NULL", "classe B automatique", "s"));
  }
}
