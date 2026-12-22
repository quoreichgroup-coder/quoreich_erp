package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Maintenance après MVP, lot E1 (V440) : tendances mensuelles. Chaque point de période égale l'écran Indicateurs du
 * même mois ; le carnet d'ordres est reconstruit en fin de mois ; les coûts sont au mois des travaux (D-A).
 */
class MaintenanceTendancesIT {
  private static final String DB = "qerp_it_maintenance_tendances";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), planner = uuid(), approver = uuid(), technician = uuid();
  private String equipment, item, warehouse;

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() throws Exception {
    company(tenant);
    PostgresFixture.applySyscohada(DB, tenant);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    profile(technician, tenant, "Technicien maintenance", "maintenance_technician");
    equipment = equipment(planner, tenant, "Broyeur");
    item = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name) VALUES ('" + item + "','" + tenant + "','ROUL','Roulement')");
    warehouse = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant
        + "','MAG','Magasin','stock')");
    execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,created_by)"
        + " VALUES ('" + tenant + "','" + item + "','" + warehouse + "','adjustment',10,5,CURRENT_DATE-1,'" + planner + "')");
  }

  @Test
  @DisplayName("E1 : chaque mois égale les indicateurs du même mois ; refus hors 3, 6 ou 12 et sans droit de rapport")
  void parite() throws Exception {
    JsonNode order = releasedOrder(3);
    rpc(planner, "issue_parts", issue(order, 2));
    rpc(technician, "confirm", versioned(rpc(planner, "read_order", scope().put("id", order.path("id").asString())).path("order"))
        .put("hours", 2).put("operation_id", order.path("operations").get(0).path("id").asString()));

    JsonNode trends = rpc(planner, "read_trends", scope().put("months", 3));
    assertThat(trends.path("points").size()).isEqualTo(3);
    for (JsonNode point : trends.path("points")) {
      JsonNode kpis = rpc(planner, "read_kpis", scope().put("from", point.path("from").asString()).put("to", point.path("to").asString()));
      for (String key : List.of("closed_orders", "preventive_compliance_pct", "preventive_due", "preventive_on_time", "preventive_skipped",
          "preventive_hours", "corrective_hours", "failures", "mttr_hours", "mtbf_hours", "availability_pct")) {
        assertThat(point.path(key)).as(point.path("month").asString() + " " + key).isEqualTo(kpis.path(key));
      }
    }
    JsonNode current = trends.path("points").get(2);
    assertThat(current.path("month").asString()).isEqualTo(LocalDate.now().toString().substring(0, 7));
    assertThat(current.path("partial").asBoolean()).isEqualTo(LocalDate.now().plusDays(1).getDayOfMonth() != 1);
    // Pièces au coût du mouvement (2 × 5) ; temps sans poste ni taux : compté à part, jamais valorisé à zéro en silence.
    assertThat(current.path("costs").path("parts").decimalValue()).isEqualByComparingTo("10");
    assertThat(current.path("costs").path("labour").decimalValue()).isEqualByComparingTo("0");
    assertThat(current.path("costs").path("labour_hours_without_rate").decimalValue()).isEqualByComparingTo("2");
    assertThat(current.path("created_orders").asInt()).isEqualTo(1);

    assertRefusal("22023", () -> rpc(planner, "read_trends", scope().put("months", 4)));
    assertRefusal("42501", () -> rpc(technician, "read_trends", scope()));
  }

  @Test
  @DisplayName("E1 : carnet d'ordres reconstruit à chaque fin de mois (clôture et annulation datées)")
  void carnetEnFinDeMois() throws Exception {
    LocalDate thisMonth = LocalDate.now().withDayOfMonth(1);
    String lastMonthDay = thisMonth.minusDays(10).toString();
    String closedLate = releasedOrder(1).path("id").asString();
    String cancelledEarly = releasedOrder(1).path("id").asString();
    String stillOpen = releasedOrder(1).path("id").asString();
    // Dates historiques posées par le propriétaire de la base : créés le mois dernier ; l'un clos ce mois-ci, l'autre annulé le mois dernier.
    execute("ALTER TABLE eam_work_orders DISABLE TRIGGER USER;"
        + " UPDATE eam_work_orders SET created_at='" + lastMonthDay + "' WHERE id IN ('" + closedLate + "','" + cancelledEarly + "','" + stillOpen + "');"
        + " UPDATE eam_work_orders SET closed_at=now(), status='technically_closed', closing_notes='Essai', equipment_condition='serviceable' WHERE id='" + closedLate + "';"
        + " UPDATE eam_work_orders SET cancelled_at='" + lastMonthDay + "', status='cancelled', cancel_reason='Essai' WHERE id='" + cancelledEarly + "';"
        + " ALTER TABLE eam_work_orders ENABLE TRIGGER USER;");
    JsonNode points = rpc(planner, "read_trends", scope().put("months", 3)).path("points");
    assertThat(points.get(1).path("backlog_orders").asInt()).isEqualTo(2);
    assertThat(points.get(1).path("created_orders").asInt()).isEqualTo(3);
    assertThat(points.get(2).path("backlog_orders").asInt()).isEqualTo(1);
    assertThat(points.get(0).path("backlog_orders").asInt()).isEqualTo(0);
  }

  @Test
  @DisplayName("E1 : coûts au mois des travaux, réconciliés avec l'écran Coûts (taux du poste, taux commun, retour, prestation)")
  void coutsReconcilies() throws Exception {
    String wc = uuid();
    execute("INSERT INTO eam_work_centers(id,tenant_id,code,name,hourly_rate) VALUES ('" + wc + "','" + tenant + "','MEC','Mécanique',5000)");
    JsonNode order = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Révision")).path("order");
    ObjectNode prep = versioned(order);
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "Démonter").put("planned_hours", 3).put("work_center_id", wc));
    prep.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", 5));
    order = rpc(planner, "save_order", prep).path("order");
    order = rpc(approver, "release_order", versioned(order)).path("order");
    String id = order.path("id").asString(), op = order.path("operations").get(0).path("id").asString();
    String lastMonth = LocalDate.now().withDayOfMonth(1).minusDays(3).toString();

    rpc(technician, "confirm", versioned(fresh(id)).put("operation_id", op).put("hours", 2));        // 2 h × 5 000
    rpc(technician, "confirm", versioned(fresh(id)).put("hours", 1));                                // taux commun 5 000
    rpc(technician, "confirm", versioned(fresh(id)).put("operation_id", op).put("hours", 1).put("work_date", lastMonth));
    rpc(planner, "issue_parts", issue(fresh(id), 3));                                                // 3 × 5
    rpc(planner, "return_parts", issue(fresh(id), 1));                                               // − 1 × 5

    // Prestation facturée et approuvée aujourd'hui (achats posés par le propriétaire, déclencheurs coupés).
    String svc = uuid(), pr = uuid(), rl = uuid(), po = uuid(), pl = uuid(), inv = uuid();
    execute("SET session_replication_role = replica;"
        + "INSERT INTO eam_work_order_services(id,tenant_id,work_order_id,description,quantity,estimated_unit_cost) VALUES ('" + svc + "','" + tenant + "','" + id + "','Usinage',1,15000);"
        + "INSERT INTO purchase_requisitions(id,tenant_id,pr_number,requested_by) VALUES ('" + pr + "','" + tenant + "','DA-E1','" + planner + "');"
        + "INSERT INTO requisition_lines(id,requisition_id,description,quantity) VALUES ('" + rl + "','" + pr + "','Usinage',1);"
        + "INSERT INTO eam_order_requisitions(tenant_id,work_order_id,service_id,requisition_id,requisition_line_id,quantity) VALUES ('" + tenant + "','" + id + "','" + svc + "','" + pr + "','" + rl + "',1);"
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,status,supply_type,created_by) VALUES ('" + po + "','" + tenant + "','BC-E1','" + uuid() + "','received','local','" + planner + "');"
        + "INSERT INTO po_lines(id,po_id,description,quantity,unit_cost,requisition_line_id) VALUES ('" + pl + "','" + po + "','Usinage',1,20000,'" + rl + "');"
        + "INSERT INTO ap_invoices(id,tenant_id,invoice_number,supplier_id,due_date,created_by,due_date_manual,approval_status,invoice_date) VALUES ('" + inv + "','" + tenant + "','FF-E1','" + uuid() + "',CURRENT_DATE,'" + planner + "',false,'approved',CURRENT_DATE);"
        + "INSERT INTO ap_invoice_lines(tenant_id,invoice_id,line_no,description,quantity,unit_price,po_line_id,net_amount) VALUES ('" + tenant + "','" + inv + "',1,'Usinage',1,20000,'" + pl + "',20000);"
        + "SET session_replication_role = origin");

    JsonNode points = rpc(planner, "read_trends", scope().put("months", 3)).path("points");
    JsonNode now = points.get(2).path("costs"), before = points.get(1).path("costs");
    assertThat(now.path("labour").decimalValue()).isEqualByComparingTo("15000");
    assertThat(now.path("parts").decimalValue()).isEqualByComparingTo("10");
    assertThat(now.path("services").decimalValue()).isEqualByComparingTo("20000");
    assertThat(now.path("labour_hours_without_rate").decimalValue()).isEqualByComparingTo("0");
    assertThat(before.path("labour").decimalValue()).isEqualByComparingTo("5000");

    // Réconciliation : sur la fenêtre, la somme des mois égale le réel de l'écran Coûts (qui rattache tout au mois de création).
    JsonNode costs = rpc(planner, "read_costs", scope().put("from", points.get(0).path("from").asString())
        .put("to", LocalDate.now().toString())).path("orders").get(0).path("actual");
    for (String key : List.of("labour", "parts", "services")) {
      java.math.BigDecimal sum = java.math.BigDecimal.ZERO;
      for (JsonNode p : points) sum = sum.add(p.path("costs").path(key).decimalValue());
      assertThat(sum).as(key).isEqualByComparingTo(costs.path(key).decimalValue());
    }
    // Le carnet du mois en cours égale la tuile (ordres ouverts aujourd'hui).
    JsonNode kpis = rpc(planner, "read_kpis", scope().put("from", points.get(2).path("from").asString()).put("to", LocalDate.now().toString()));
    assertThat(points.get(2).path("backlog_orders").asInt()).isEqualTo(kpis.path("backlog").path("orders").asInt());
  }

  // ─── Outils ───

  private JsonNode releasedOrder(int plannedQuantity) throws Exception {
    JsonNode order = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Roulement"))
        .path("order");
    ObjectNode preparation = versioned(order);
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Remplacer").put("planned_hours", 2));
    preparation.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse)
        .put("planned_quantity", plannedQuantity));
    order = rpc(planner, "save_order", preparation).path("order");
    return rpc(approver, "release_order", versioned(order)).path("order");
  }

  private JsonNode fresh(String id) throws Exception {
    return rpc(planner, "read_order", scope().put("id", id)).path("order");
  }

  private ObjectNode issue(JsonNode order, int quantity) {
    ObjectNode issue = versioned(order);
    issue.putArray("lines").add(JSON.createObjectNode().put("material_id", order.path("materials").get(0).path("id").asString())
        .put("quantity", quantity));
    return issue;
  }

  private void assertNoSideEffect(JsonNode order) {
    String id = order.path("id").asString();
    assertThat(balance()).isEqualTo("10");
    assertThat(observe("SELECT count(*) FROM stock_movements WHERE reference_type='eam_work_order' AND reference_id='" + id + "'"))
        .isEqualTo("0");
    assertThat(observe("SELECT version FROM eam_work_orders WHERE id='" + id + "'"))
        .isEqualTo(String.valueOf(order.path("version").asInt()));
  }

  private String equipment(String actor, String company, String name) throws Exception {
    try (Connection c = connection(actor); var s = c.prepareStatement("SELECT public.inventory_equipment('save',?::jsonb)::text")) {
      s.setString(1, JSON.createObjectNode().put("expected_tenant_id", company).put("request_id", uuid())
          .put("name", name).put("origin", "administrative").toString());
      try (var r = s.executeQuery()) {
        r.next();
        String id = JSON.readTree(r.getString(1)).path("equipment").path("id").asString();
        c.commit();
        return id;
      }
    }
  }

  private ObjectNode scope() { return JSON.createObjectNode().put("expected_tenant_id", tenant); }
  private ObjectNode request() { return scope().put("request_id", uuid()); }
  private ObjectNode versioned(JsonNode row) {
    return request().put("id", row.path("id").asString()).put("expected_version", row.path("version").asInt());
  }

  private JsonNode rpc(String uid, String action, ObjectNode data) throws Exception {
    try (Connection c = connection(uid); var s = c.prepareStatement("SELECT public.maintenance(?,?::jsonb)::text")) {
      s.setString(1, action);
      s.setString(2, data.toString());
      try (var r = s.executeQuery()) {
        assertThat(r.next()).isTrue();
        JsonNode response = JSON.readTree(r.getString(1));
        c.commit();
        return response;
      }
    }
  }

  private static String observeAs(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement(); var r = s.executeQuery(sql)) {
      r.next();
      String value = r.getString(1);
      c.commit();
      return value;
    }
  }

  private static Connection connection(String user) throws SQLException {
    Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
    c.setAutoCommit(false);
    try (var s = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
      s.setString(1, JSON.createObjectNode().put("sub", user).put("role", "authenticated").toString());
      s.execute();
      return c;
    } catch (SQLException e) {
      c.close();
      throw e;
    }
  }

  private static void assertRefusal(String state, org.assertj.core.api.ThrowableAssert.ThrowingCallable action) {
    assertThatThrownBy(action).isInstanceOfSatisfying(SQLException.class, error -> assertThat(error.getSQLState()).isEqualTo(state));
  }

  private String balance() {
    return observe("SELECT trim_scale(quantity_on_hand) FROM item_locations WHERE item_id='" + item + "' AND warehouse_id='" + warehouse + "'");
  }

  private static void profile(String actor, String company, String name, String role) {
    execute("INSERT INTO auth.users(id) VALUES ('" + actor + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + actor + "','" + company + "','" + name + "')");
    PostgresFixture.grantRoles(DB, actor, role, company);
  }

  private static void company(String id) {
    execute("INSERT INTO tenants(id,name) VALUES ('" + id + "','Maintenance " + id.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, id);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
