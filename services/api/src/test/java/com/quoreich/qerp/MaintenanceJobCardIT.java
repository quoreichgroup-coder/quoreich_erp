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
 * Maintenance après MVP, lot E5 (V442) : job card. Nombre de personnes facultatif par opération (gamme, révision,
 * application à l'ordre, ajout après libération) et lecture des données terrain de la fiche, sans coût.
 */
class MaintenanceJobCardIT {
  private static final String DB = "qerp_it_maintenance_job_card";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), colleague = uuid(), planOnly = uuid(), outsider = uuid();
  private String equipment;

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
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    profile(technician, tenant, "Awa Technicienne", "maintenance_technician");
    profile(colleague, tenant, "Issa Collègue", "maintenance_technician");
    profile(planOnly, tenant, "Planificateur seul", "maintenance_planner");
    profile(outsider, other, "Technicien autre société", "maintenance_technician");
    equipment = equipment(planner, tenant, "Broyeur");
  }

  @Test
  @DisplayName("E5 : le nombre de personnes suit la gamme, sa révision, l'ordre et l'ajout après libération ; refus hors 1 à 99")
  void nombreDePersonnes() throws Exception {
    ObjectNode list = request().put("code", "JC").put("name", "Vidange").put("kind", "generic");
    list.putArray("operations").add(JSON.createObjectNode().put("description", "Vidanger").put("planned_hours", 3).put("crew_size", 2))
        .add(JSON.createObjectNode().put("description", "Contrôler").put("planned_hours", 1));
    JsonNode saved = rpc(planner, "save_task_list", list).path("task_list");
    assertThat(saved.path("operations").get(0).path("crew_size").asInt()).isEqualTo(2);
    assertThat(saved.path("operations").get(1).path("crew_size").isNull()).isTrue();
    JsonNode released = rpc(planner, "release_task_list", versioned(saved)).path("task_list");
    JsonNode revision = rpc(planner, "new_task_list_revision", versioned(released)).path("task_list");
    assertThat(revision.path("operations").get(0).path("crew_size").asInt()).isEqualTo(2);

    JsonNode order = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Vidange"))
        .path("order");
    order = rpc(planner, "apply_task_list", versioned(order).put("task_list_id", released.path("id").asString())).path("order");
    assertThat(order.path("operations").get(0).path("crew_size").asInt()).isEqualTo(2);

    // Modifier l'ordre garde ou change le nombre ; une valeur hors 1 à 99 ou décimale est refusée.
    ObjectNode edit = versioned(order);
    var ops = edit.putArray("operations");
    for (JsonNode op : order.path("operations")) {
      ops.add(JSON.createObjectNode().put("id", op.path("id").asString()).put("description", op.path("description").asString())
          .put("planned_hours", op.path("planned_hours").asDouble()).put("crew_size", 3));
    }
    order = rpc(planner, "save_order", edit).path("order");
    assertThat(order.path("operations").get(1).path("crew_size").asInt()).isEqualTo(3);
    // Un enregistrement qui n'envoie pas la clé (client antérieur à V442) garde le nombre.
    ObjectNode silent = versioned(order);
    var same = silent.putArray("operations");
    for (JsonNode op : order.path("operations")) {
      same.add(JSON.createObjectNode().put("id", op.path("id").asString()).put("description", op.path("description").asString())
          .put("planned_hours", op.path("planned_hours").asDouble()));
    }
    order = rpc(planner, "save_order", silent).path("order");
    assertThat(order.path("operations").size()).isGreaterThanOrEqualTo(2);
    for (JsonNode op : order.path("operations")) assertThat(op.path("crew_size").asInt()).isEqualTo(3);
    for (double bad : new double[] {0, 100, 1.5}) {
      ObjectNode wrong = versioned(order);
      wrong.putArray("operations").add(JSON.createObjectNode().put("description", "X").put("planned_hours", 1).put("crew_size", bad));
      assertRefusal("22023", () -> rpc(planner, "save_order", wrong));
    }

    order = rpc(approver, "release_order", versioned(order)).path("order");
    ObjectNode add = versioned(order).put("reason", "Fuite découverte");
    add.putArray("operations").add(JSON.createObjectNode().put("description", "Changer le joint").put("planned_hours", 1).put("crew_size", 4));
    order = rpc(planner, "add_order_lines", add).path("order");
    assertThat(order.path("operations").get(2).path("crew_size").asInt()).isEqualTo(4);
  }

  @Test
  @DisplayName("E5 : la job card lit emplacement, compteurs (dernier relevé non annulé), panne et personnes, sans aucun coût")
  void lectureJobCard() throws Exception {
    JsonNode point = rpc(planner, "save_measuring_point", request().put("equipment_id", equipment).put("code", "H")
        .put("label", "Heures").put("kind", "counter").put("unit", "h").put("annual_estimate", 2000)).path("point");
    rpc(planner, "record_measurement", request().put("point_id", point.path("id").asString()).put("value", 120));
    String pump = equipment(planner, tenant, "Pompe");
    rpc(planner, "save_measuring_point", request().put("equipment_id", pump).put("code", "P")
        .put("label", "Autre").put("kind", "counter").put("unit", "h").put("annual_estimate", 100));

    JsonNode order = releasedOrder(2);
    String id = order.path("id").asString(), op1 = order.path("operations").get(0).path("id").asString();
    order = rpc(planner, "assign_operation", versioned(order).put("operation_id", op1).put("user_id", technician)).path("order");

    JsonNode card = rpc(technician, "read_job_card", scope().put("id", id));
    assertThat(card.path("order_id").asString()).isEqualTo(id);
    assertThat(card.path("counters")).hasSize(1);
    assertThat(card.path("counters").get(0).path("code").asString()).isEqualTo("H");
    assertThat(card.path("counters").get(0).path("last_value").asDouble()).isEqualTo(120);
    assertThat(card.path("assignees").path(op1).asString()).isEqualTo("Awa Technicienne");
    assertThat(card.path("breakdown").isNull()).isTrue();
    assertThat(card.toString()).doesNotContain("cost").doesNotContain("rate");

    // Une autre société ne lit pas la fiche, et une clé inconnue est refusée.
    assertRefusal("QG050", () -> rpc(outsider, "read_job_card",
        JSON.createObjectNode().put("expected_tenant_id", other).put("id", id)));
    assertRefusal("22023", () -> rpc(technician, "read_job_card", scope().put("id", id).put("costs", true)));
  }

  @Test
  @DisplayName("E5 : la job card donne le chemin de l emplacement et les dates de panne de l avis")
  void emplacementEtPanne() throws Exception {
    String mill = equipment(planner, tenant, "Broyeur");
    JsonNode site = rpc(planner, "save_location", request().put("code", "JC-SITE").put("name", "Usine")).path("location");
    JsonNode line = rpc(planner, "save_location", request().put("code", "JC-L1").put("name", "Ligne 1")
        .put("parent_id", site.path("id").asString())).path("location");
    rpc(planner, "save_object", request().put("equipment_id", mill).put("expected_version", 0)
        .put("functional_location_id", line.path("id").asString()));
    JsonNode damage = rpc(planner, "save_reference", request().put("kind", "damage").put("code", "JC-FUITE").put("label", "Fuite"))
        .path("reference");
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", mill).put("title", "Panne")).path("notification");
    String start = java.time.OffsetDateTime.now().minusHours(10).withNano(0).toString();
    notification = rpc(planner, "qualify_failure", versioned(notification).put("damage_id", damage.path("id").asString())
        .put("breakdown", true).put("breakdown_start", start)).path("notification");
    JsonNode order = rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");

    JsonNode card = rpc(planner, "read_job_card", scope().put("id", order.path("id").asString()));
    assertThat(card.path("location").path("code").asString()).isEqualTo("JC-L1");
    assertThat(card.path("location").path("path").asString()).isEqualTo("Usine / Ligne 1");
    assertThat(card.path("breakdown").path("start").isNull()).isFalse();
    assertThat(card.path("breakdown").path("end").isNull()).isTrue();
    assertThat(card.path("plan").isNull()).isTrue();
  }

  private JsonNode releasedOrder(int operations) throws Exception {
    JsonNode order = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Révision"))
        .path("order");
    ObjectNode preparation = versioned(order);
    var lines = preparation.putArray("operations");
    for (int i = 1; i <= operations; i++) lines.add(JSON.createObjectNode().put("description", "Étape " + i).put("planned_hours", 2));
    order = rpc(planner, "save_order", preparation).path("order");
    return rpc(approver, "release_order", versioned(order)).path("order");
  }

  private JsonNode fresh(String id) throws Exception {
    return rpc(planner, "read_order", scope().put("id", id)).path("order");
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
