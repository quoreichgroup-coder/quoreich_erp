package com.quoreich.qerp;

import static com.quoreich.qerp.DowntimeArretsReelsIT.check;
import static com.quoreich.qerp.DowntimeArretsReelsIT.refused;
import static com.quoreich.qerp.DowntimeQuartIT.devenir;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V568 : arrêt prévu par la Maintenance, proposé puis confirmé avec l'heure réelle. p porte DT-E1 ; q ne porte aucun équipement. */
@SpringBootTest
class DowntimePrevuIT {
  private static final String DB = "qerp_it_downtime_prevu";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String OPERATEUR = "eeeeeeee-0000-0000-0000-000000000568";
  private static final String D1 = "aaaa0568-0000-0000-0000-000000000001";
  private static final String D2 = "aaaa0568-0000-0000-0000-000000000002";

  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, ADMIN, "admin", A);
  }

  /** ARR-MARS est passé ; ARR-FUTUR couvre aujourd'hui. Chacun a deux ordres sur DT-E1, et ARR-MARS un ordre sur un équipement sans point. */
  private static final String PLANS = "RESET ROLE;INSERT INTO eam_shutdowns(id,tenant_id,code,name,start_date,end_date) VALUES ('" + D1 + "','" + A + "','ARR-MARS','Révision de mars','2026-03-10','2026-03-11'),"
      + "('" + D2 + "','" + A + "','ARR-FUTUR','Révision en cours',current_date-1,current_date+2);"
      + "INSERT INTO eam_work_orders(tenant_id,number,equipment_id,title,priority,created_by,created_by_name,shutdown_id) SELECT '" + A + "','OT-'||v.n,e.id,'Révision','high','" + ADMIN + "','Alpha',v.d::uuid"
      + " FROM (VALUES ('681','DT-E1','" + D1 + "'),('682','DT-E1','" + D1 + "'),('683','DT-E2','" + D1 + "'),('684','DT-E1','" + D2 + "')) v(n,code,d) JOIN inventory_equipment e ON e.tenant_id='" + A + "' AND e.code=v.code;"
      + "SET LOCAL ROLE authenticated;";
  private static final String TOUT = "jsonb_build_object('from','2026-03-01','to',(date '2026-03-01'+365))";
  private static final String ANNEE = "r:=pg_temp.a('planned'," + TOUT + ");";
  private static String confirmer(String point, String plan, String de, String a) {
    return "pg_temp.arret(" + point + "," + de + "," + a + ",jsonb_build_object('reason_id',m2,'shutdown_id','" + plan + "'))";
  }
  private static void scenario(String body) { PostgresFixture.execute(PostgresFixture.urlOf(DB), DowntimeArretsReelsIT.script(PLANS + body)); }

  @Test void aPlannedShutdownIsProposedThenConfirmedOncePerPoint() {
    scenario("r:=pg_temp.a('planned','{\"from\":\"2026-03-01\",\"to\":\"2026-03-31\"}');"
        + check("r->>'available'='true' AND r->>'total'='1' AND r->>'late'='1' AND r->'plans'->0->>'code'='ARR-MARS' AND r->'plans'->0->>'point_code'='P1' AND r->'plans'->0->'orders'='[\"OT-681\",\"OT-682\"]' AND r->'plans'->0->>'situation'='LATE'", "proposé", "r")
        // Rien n'est créé tout seul.
        + check("pg_temp.a('snapshot')->>'total'='0'", "aucun arrêt d''office", "r")
        + refused(confirmer("q", D1, "'2026-03-10T07:30'", "'2026-03-10T15:00'"), "22023", "ne concerne pas")
        + "s:=" + confirmer("p", D1, "'2026-03-10T07:30'", "'2026-03-10T15:00'") + ";"
        + check("s->>'shutdown'='ARR-MARS · Révision de mars' AND s->>'minutes'='450' AND s->'segments'->0->>'time_element'='scheduled'", "heure réelle", "s")
        + refused(confirmer("p", D1, "'2026-03-11T07:30'", "'2026-03-11T15:00'"), "22023", "déjà déclaré pour cet arrêt planifié")
        + "r:=pg_temp.a('planned','{\"from\":\"2026-03-11\",\"to\":\"2026-03-11\"}');" + check("r->>'late'='0' AND r->'plans'->0->>'situation'='DONE' AND r->'plans'->0->>'stop_number'=s->>'number'", "confirmé", "r")
        // Annuler l'arrêt réel rend le plan de nouveau disponible.
        + "PERFORM pg_temp.agir('cancel',s,'{\"reason\":\"Mauvais point\"}');PERFORM " + confirmer("p", D1, "'2026-03-11T07:30'", "'2026-03-11T15:00'") + ";");
  }

  @Test void aPlanIsLateOnlyWhenNothingWasDeclaredThoseDays() {
    scenario(ANNEE + check("r->'plans'->0->>'situation'='LATE'", "à confirmer", "r")
        + "PERFORM pg_temp.arret(p,'2026-03-11T22:00','2026-03-12T02:00');" + ANNEE
        + check("r->'plans'->0->>'situation'='OTHER' AND r->'plans'->0->>'near_number' LIKE 'ARR-%' AND r->>'late'='0'", "autre arrêt ces jours-là", "r")
        + "r:=pg_temp.a('planned',jsonb_build_object('from',current_date,'to',current_date));" + check("r->>'total'='1' AND r->'plans'->0->>'situation'='TODO'", "en cours", "r")
        // Un plan annulé, ou dont les ordres sont annulés, n'est plus proposé.
        + "RESET ROLE;UPDATE eam_shutdowns SET status='cancelled' WHERE id='" + D1 + "';UPDATE eam_work_orders SET status='cancelled',cancelled_by=created_by,cancelled_at=now(),cancel_reason='Reporté' WHERE number='OT-684';SET LOCAL ROLE authenticated;"
        + ANNEE + check("r->>'total'='0'", "annulé", "r")
        + refused(confirmer("p", D1, "'2026-03-10T07:30'", "'2026-03-10T15:00'"), "22023", "ne concerne pas ou plus")
        + refused("pg_temp.a('planned','{}')", "22023", "Période invalide") + refused("pg_temp.a('planned','{\"from\":\"x\",\"to\":\"y\"}')", "22023", "Filtre invalide"));
  }

  /** Sans accès à la Maintenance : rien à voir, rien à confirmer, et le registre reste utilisable. */
  @Test void theMaintenanceDecidesWhoSeesItsPlans() {
    scenario("RESET ROLE;INSERT INTO auth.users(id) VALUES ('" + OPERATEUR + "');INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + OPERATEUR + "','" + A + "','Issa Opérateur');"
        + "PERFORM test_support.grant_role('" + OPERATEUR + "','downtime_operator','" + A + "');"
        + "DELETE FROM erp_role_permissions rp USING erp_roles r WHERE r.id=rp.role_id AND r.code='downtime_operator' AND rp.permission_code LIKE 'maintenance.%';SET LOCAL ROLE authenticated;"
        + devenir(OPERATEUR) + ANNEE + check("r->>'available'='false' AND r->'plans'='[]'", "sans accès", "r")
        + refused(confirmer("p", D1, "'2026-03-10T07:30'", "'2026-03-10T15:00'"), "42501", "Accès à la Maintenance")
        + "PERFORM pg_temp.arret(p,'2026-03-10T07:30','2026-03-10T15:00');"
        + devenir(ADMIN) + "RESET ROLE;UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + A + "' AND module_name='Maintenance';SET LOCAL ROLE authenticated;"
        + ANNEE + check("r->>'available'='false'", "module inactif", "r"));
  }

  @Test void aStopNeverCitesThePlanOfAnotherCompany() {
    scenario("RESET ROLE;" + refused("1 FROM (SELECT set_config('x.y','1',true)) z; INSERT INTO downtime_stops(tenant_id,number,point_id,line_id,work_center_id,started_at,status,request_key,created_by,updated_by,shutdown_id)"
        + " SELECT '" + PostgresFixture.BETA_TENANT + "','X',id,line_id,work_center_id,now(),'OPEN',gen_random_uuid(),updated_by,updated_by,'" + D1 + "' FROM downtime_points WHERE id=p", "23503", "")
        .replace("position('' IN SQLERRM)=0", "false"));
  }
}
