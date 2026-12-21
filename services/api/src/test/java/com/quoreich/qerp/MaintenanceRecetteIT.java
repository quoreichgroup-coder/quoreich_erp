package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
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
 * EAM-REMEDIATION-001, lot D (REM-T22, REM-T24) : refus de stock venus du module Stocks et droit retiré en cours de
 * travail. Chaque refus est vérifié sans effet de bord : ni mouvement, ni changement de version de l'ordre.
 */
class MaintenanceRecetteIT {
  private static final String DB = "qerp_it_maintenance_recette";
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
  @DisplayName("REM-T22 : sortie au-delà du stock refusée sans mouvement ni changement de l'ordre")
  void stockInsuffisant() throws Exception {
    JsonNode order = releasedOrder(30);
    ObjectNode issue = issue(order, 15);
    assertThatThrownBy(() -> rpc(planner, "issue_parts", issue)).isInstanceOf(SQLException.class);
    assertNoSideEffect(order);
    // Ce qui est en stock sort normalement ensuite.
    assertThat(rpc(planner, "issue_parts", issue(order, 10)).path("order").path("materials").get(0)
        .path("issued_quantity").decimalValue()).isEqualByComparingTo("10");
    assertThat(balance()).isEqualTo("0");
  }

  @Test
  @DisplayName("REM-T22 : dépôt gelé par une campagne d'inventaire, sortie refusée ; campagne annulée, sortie acceptée")
  void depotGele() throws Exception {
    JsonNode order = releasedOrder(3);
    String campaign = observeAs(planner, "SELECT inventory_campaign('open', '" + warehouse + "')->>'id'");
    assertThatThrownBy(() -> rpc(planner, "issue_parts", issue(order, 2))).isInstanceOf(SQLException.class);
    assertNoSideEffect(order);
    observeAs(planner, "SELECT inventory_campaign('cancel', '" + campaign + "', _reason => 'Fin de recette maintenance')->>'state'");
    rpc(planner, "issue_parts", issue(order, 2));
    assertThat(balance()).isEqualTo("8");
  }

  @Test
  @DisplayName("REM-T24 : droit retiré en cours de travail, confirmation et lecture refusées, rien d'écrit")
  void droitRetire() throws Exception {
    JsonNode order = releasedOrder(1);
    String operation = order.path("operations").get(0).path("id").asString();
    JsonNode confirmed = rpc(technician, "confirm", versioned(order).put("hours", 1).put("operation_id", operation)).path("order");
    assertThat(confirmed.path("confirmations").size()).isEqualTo(1);

    execute("DELETE FROM user_role_assignments WHERE user_id='" + technician + "'");
    assertRefusal("42501", () -> rpc(technician, "confirm", versioned(confirmed).put("hours", 1).put("operation_id", operation)));
    assertRefusal("42501", () -> rpc(technician, "read_orders", scope()));
    assertThat(observe("SELECT count(*) FROM eam_confirmations WHERE work_order_id='" + order.path("id").asString() + "'"))
        .isEqualTo("1");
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
