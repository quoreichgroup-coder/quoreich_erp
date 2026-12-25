package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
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
 * Gestion des travaux, lot WM-2 (V467) : fin prévue de l'ordre, jour et personne par opération, contrôles avant libération
 * choisis par la société (aucun par défaut ; avertir laisse passer, bloquer refuse).
 */
class MaintenancePreparerLibererIT {
  private static final String DB = "qerp_it_maintenance_preparer_liberer";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), stranger = uuid();
  private String equipment, item, warehouse;

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .outOfOrder(true).load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() throws Exception {
    company(tenant);
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    profile(technician, tenant, "Awa Technicienne", "maintenance_technician");
    profile(stranger, other, "Admin autre société", "admin");
    equipment = equipment(planner, tenant, "Broyeur");
    item = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name) VALUES ('" + item + "','" + tenant + "','JOINT','Joint')");
    warehouse = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant
        + "','MAG','Magasin','stock')");
  }

  @Test
  @DisplayName("WM-2 : fin prévue, jour et personne de l'opération se préparent avec l'ordre")
  void preparation() throws Exception {
    JsonNode order = draft();
    LocalDate start = LocalDate.now().plusDays(2);
    ObjectNode preparation = versioned(order).put("planned_start", start.toString()).put("planned_end", start.plusDays(1).toString());
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Démontage").put("planned_hours", 2)
        .put("scheduled_on", start.toString()).put("assigned_to", technician));
    order = rpc(planner, "save_order", preparation).path("order");
    JsonNode op = order.path("operations").get(0);
    assertThat(op.path("scheduled_on").asString()).isEqualTo(start.toString());
    assertThat(op.path("assigned_to").asString()).isEqualTo(technician);
    assertThat(op.path("assigned_by").asString()).isEqualTo(planner);
    assertThat(order.path("extra").path("planned_end").asString()).isEqualTo(start.plusDays(1).toString());

    // Clé absente : jour et personne gardés. Clé vide : retirés.
    ObjectNode keep = versioned(order);
    keep.putArray("operations").add(JSON.createObjectNode().put("id", op.path("id").asString()).put("description", "Démontage complet")
        .put("planned_hours", 3));
    order = rpc(planner, "save_order", keep).path("order");
    assertThat(order.path("operations").get(0).path("assigned_to").asString()).isEqualTo(technician);
    assertThat(order.path("operations").get(0).path("scheduled_on").asString()).isEqualTo(start.toString());
    ObjectNode clear = versioned(order);
    clear.putArray("operations").add(JSON.createObjectNode().put("id", op.path("id").asString()).put("description", "Démontage complet")
        .put("planned_hours", 3).putNull("assigned_to").putNull("scheduled_on"));
    order = rpc(planner, "save_order", clear).path("order");
    assertThat(order.path("operations").get(0).path("assigned_to").isNull()).isTrue();
    assertThat(order.path("operations").get(0).path("scheduled_on").isNull()).isTrue();

    // Refus : fin avant début, personne d'une autre société, date mal formée.
    JsonNode current = order;
    assertRefusal("QG050", () -> rpc(planner, "save_order", versioned(current).put("planned_end", start.minusDays(1).toString())));
    ObjectNode foreign = versioned(current);
    foreign.putArray("operations").add(JSON.createObjectNode().put("description", "Vol").put("assigned_to", stranger));
    assertRefusal("QG050", () -> rpc(planner, "save_order", foreign));
    ObjectNode malformed = versioned(current);
    malformed.putArray("operations").add(JSON.createObjectNode().put("description", "Date").put("scheduled_on", "demain"));
    assertRefusal("22023", () -> rpc(planner, "save_order", malformed));
  }

  @Test
  @DisplayName("WM-2 : aucun contrôle par défaut ; avertir laisse libérer et garde la trace ; bloquer refuse en nommant le manque")
  void controlesAvantLiberation() throws Exception {
    // Sans paramétrage : rien n'est contrôlé, la libération passe comme avant.
    assertThat(rpc(planner, "read_release_checks", scope()).path("checks").size()).isZero();
    JsonNode free = prepared(draft());
    assertThat(rpc(approver, "release_order", versioned(free)).path("order").path("status").asString()).isEqualTo("released");

    // Paramétrage : droit requis, valeurs bornées, version contrôlée.
    assertRefusal("42501", () -> rpc(technician, "save_release_check", request().put("check", "dates").put("mode", "warn")));
    assertRefusal("22023", () -> rpc(planner, "save_release_check", request().put("check", "inconnu").put("mode", "warn")));
    assertRefusal("22023", () -> rpc(planner, "save_release_check", request().put("check", "dates").put("mode", "toujours")));
    rpc(planner, "save_release_check", request().put("check", "dates").put("mode", "warn").put("expected_version", 0));
    assertRefusal("40001", () -> rpc(planner, "save_release_check", request().put("check", "dates").put("mode", "block").put("expected_version", 0)));
    for (String check : new String[] {"work_center", "scheduled_day", "assignee", "parts"})
      rpc(planner, "save_release_check", request().put("check", check).put("mode", "warn").put("expected_version", 0));

    // Ordre incomplet : cinq constats lisibles, tous en « avertir » ; la libération passe et les garde dans l'historique.
    JsonNode order = prepared(draft());
    ObjectNode parts = versioned(order);
    parts.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", 2));
    order = rpc(planner, "save_order", parts).path("order");
    JsonNode findings = rpc(planner, "read_release_checks", scope().put("id", order.path("id").asString())).path("findings");
    java.util.List<String> codes = new java.util.ArrayList<>();
    findings.forEach(f -> codes.add(f.path("check").asString()));
    assertThat(codes).containsExactly("dates", "work_center", "scheduled_day", "assignee", "parts");
    assertThat(findings.get(4).path("message").asString()).contains("JOINT");
    JsonNode released = rpc(approver, "release_order", versioned(order)).path("order");
    assertThat(released.path("status").asString()).isEqualTo("released");
    assertThat(observe("SELECT data->'warnings' FROM eam_events WHERE object_id='" + released.path("id").asString()
        + "' AND action='release'")).contains("assignee").contains("parts");

    // « Bloquer » : la libération est refusée tant que le manque demeure, puis passe.
    rpc(planner, "save_release_check", request().put("check", "assignee").put("mode", "block").put("expected_version", 1));
    JsonNode blocked = prepared(draft());
    assertRefusal("QG050", () -> rpc(approver, "release_order", versioned(blocked)));
    assertThat(observe("SELECT status FROM eam_work_orders WHERE id='" + blocked.path("id").asString() + "'")).isEqualTo("draft");
    ObjectNode assign = versioned(blocked);
    assign.putArray("operations").add(JSON.createObjectNode().put("id", blocked.path("operations").get(0).path("id").asString())
        .put("description", "Intervention").put("planned_hours", 1).put("assigned_to", technician));
    JsonNode ready = rpc(planner, "save_order", assign).path("order");
    assertThat(rpc(approver, "release_order", versioned(ready)).path("order").path("status").asString()).isEqualTo("released");

    // Contrôle retiré : mode vide. Les contrôles d'une société ne s'appliquent pas à une autre ; écriture directe refusée.
    JsonNode after = rpc(planner, "save_release_check", request().put("check", "assignee").put("mode", "").put("expected_version", 2));
    assertThat(after.path("checks").size()).isEqualTo(4);
    assertThat(rpc(stranger, "read_release_checks", JSON.createObjectNode().put("expected_tenant_id", other)).path("checks").size()).isZero();
    assertRefusal("42501", () -> rpc(stranger, "read_release_checks", JSON.createObjectNode().put("expected_tenant_id", other)
        .put("id", ready.path("id").asString())));
    try (Connection c = connection(planner); var s = c.createStatement()) {
      assertThatThrownBy(() -> s.executeUpdate("UPDATE eam_release_checks SET mode='warn' WHERE tenant_id='" + tenant + "'"))
          .isInstanceOf(SQLException.class);
    }
  }

  /** Ordre brouillon créé depuis un avis. */
  private JsonNode draft() throws Exception {
    JsonNode notification = notify(request().put("title", "Fuite"));
    return rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
  }

  /** Ordre avec une opération, sans dates, sans poste, sans jour ni personne. */
  private JsonNode prepared(JsonNode order) throws Exception {
    ObjectNode preparation = versioned(order);
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Intervention").put("planned_hours", 1));
    return rpc(planner, "save_order", preparation).path("order");
  }

  private JsonNode notify(ObjectNode data) throws Exception {
    return rpc(planner, "notify", data.put("equipment_id", equipment)).path("notification");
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
