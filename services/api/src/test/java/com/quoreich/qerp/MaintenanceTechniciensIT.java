package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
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
 * Maintenance après MVP, lot E2 (V441) : opérations affectées à un technicien, « Mes travaux », heures par technicien.
 * Les heures par technicien d'un mois égalent les heures préventives et correctives de l'écran Indicateurs.
 */
class MaintenanceTechniciensIT {
  private static final String DB = "qerp_it_maintenance_techniciens";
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
  @DisplayName("E2 : affecter une opération ; Mes travaux sans taux ni coût ; refus hors société, sans droit d'exécuter, sans droit de planifier")
  void affectationEtMesTravaux() throws Exception {
    JsonNode order = releasedOrder(2);
    String id = order.path("id").asString();
    String op1 = order.path("operations").get(0).path("id").asString(), op2 = order.path("operations").get(1).path("id").asString();

    JsonNode assigned = rpc(planner, "assign_operation", versioned(order).put("operation_id", op1).put("user_id", technician)).path("order");
    assertThat(assigned.path("version").asInt()).isEqualTo(order.path("version").asInt() + 1);
    assertThat(assigned.path("operations").get(0).path("assigned_to").asString()).isEqualTo(technician);
    assertThat(assigned.path("operations").get(0).path("assigned_by").asString()).isEqualTo(planner);

    JsonNode items = rpc(technician, "read_my_work", scope()).path("items");
    assertThat(items.size()).isEqualTo(1);
    assertThat(items.get(0).path("operation_id").asString()).isEqualTo(op1);
    assertThat(items.get(0).path("order_number").asString()).isEqualTo(order.path("number").asString());
    assertThat(items.get(0).path("equipment_name").asString()).isEqualTo("Broyeur");
    // D-D : ni taux ni coût dans la vue du technicien.
    List<String> keys = new ArrayList<>();
    items.get(0).propertyNames().forEach(keys::add);
    assertThat(keys).noneMatch(k -> k.contains("rate") || k.contains("cost"));
    assertThat(rpc(colleague, "read_my_work", scope()).path("items").size()).isZero();

    // Refus : autre société, sans droit d'exécuter, technicien qui affecte, opération d'un autre ordre.
    assertRefusal("QG050", () -> rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op2).put("user_id", outsider)));
    assertRefusal("QG050", () -> rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op2).put("user_id", planOnly)));
    assertRefusal("42501", () -> rpc(technician, "assign_operation", versioned(fresh(id)).put("operation_id", op2).put("user_id", technician)));
    JsonNode another = releasedOrder(1);
    String foreignOp = another.path("operations").get(0).path("id").asString();
    assertRefusal("QG050", () -> rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", foreignOp).put("user_id", technician)));

    // Réglage désactivé par défaut : un collègue saisit sur l'opération affectée, le temps lui revient.
    rpc(colleague, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 1));
    assertThat(observe("SELECT technician_id||'|'||technician_name FROM eam_confirmations WHERE work_order_id='" + id + "'"))
        .isEqualTo(colleague + "|Issa Collègue");
    // Confirmation finale par l'affecté : l'opération quitte Mes travaux.
    rpc(technician, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 2).put("final", true));
    assertThat(rpc(technician, "read_my_work", scope()).path("items").size()).isZero();

    // Retirer l'affectation.
    JsonNode cleared = rpc(planner, "assign_operation", versioned(fresh(id)).put("operation_id", op1).putNull("user_id")).path("order");
    assertThat(cleared.path("operations").get(0).path("assigned_to").isNull()).isTrue();

    JsonNode people = rpc(planner, "read_technicians", scope()).path("technicians");
    List<String> ids = new ArrayList<>();
    people.forEach(p -> ids.add(p.path("id").asString()));
    assertThat(ids).contains(technician, colleague, planner, approver).doesNotContain(planOnly, outsider);
  }

  @Test
  @DisplayName("E2 : réglage « seul l'affecté saisit son temps » : autre technicien refusé, planificateur autorisé pour l'affecté, opération libre ouverte")
  void seulLAffecte() throws Exception {
    String version = observe("SELECT coalesce((SELECT version FROM eam_settings WHERE tenant_id='" + tenant + "'),0)");
    rpc(planner, "save_settings", request().put("expected_version", Integer.parseInt(version)).put("assignee_only_confirms", true));
    assertThat(observe("SELECT assignee_only_confirms FROM eam_settings WHERE tenant_id='" + tenant + "'")).isEqualTo("t");

    JsonNode order = releasedOrder(2);
    String id = order.path("id").asString();
    String op1 = order.path("operations").get(0).path("id").asString(), op2 = order.path("operations").get(1).path("id").asString();
    rpc(planner, "assign_operation", versioned(order).put("operation_id", op1).put("user_id", technician));

    assertRefusal("QG050", () -> rpc(colleague, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 1)));
    assertRefusal("42501", () -> rpc(colleague, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 1)
        .put("technician_id", technician)));
    rpc(approver, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 1).put("technician_id", technician));
    rpc(technician, "confirm", versioned(fresh(id)).put("operation_id", op1).put("hours", 2));
    rpc(colleague, "confirm", versioned(fresh(id)).put("operation_id", op2).put("hours", 1));
    assertThat(observe("SELECT string_agg(technician_id::text||':'||trim_scale(hours),',' ORDER BY created_at) FROM eam_confirmations WHERE work_order_id='" + id + "'"))
        .isEqualTo(technician + ":1," + technician + ":2," + colleague + ":1");
    // Un technicien inconnu de la société n'est jamais accepté comme personne qui a travaillé.
    assertRefusal("QG050", () -> rpc(approver, "confirm", versioned(fresh(id)).put("operation_id", op2).put("hours", 1)
        .put("technician_id", outsider)));
  }

  @Test
  @DisplayName("E2 : heures par technicien au mois des travaux, égales aux heures des indicateurs ; contre-passation et historique non rattaché")
  void heuresParTechnicien() throws Exception {
    JsonNode order = releasedOrder(1);
    String id = order.path("id").asString(), op = order.path("operations").get(0).path("id").asString();
    String lastMonth = LocalDate.now().withDayOfMonth(1).minusDays(3).toString();
    rpc(technician, "confirm", versioned(fresh(id)).put("operation_id", op).put("hours", 2));
    rpc(technician, "confirm", versioned(fresh(id)).put("operation_id", op).put("hours", 1));
    rpc(technician, "confirm", versioned(fresh(id)).put("operation_id", op).put("hours", 1).put("work_date", lastMonth));
    rpc(technician, "confirm", versioned(fresh(id)).put("operation_id", op).put("hours", 1.5).put("technician_id", colleague));
    String reversed = observe("SELECT id FROM eam_confirmations WHERE work_order_id='" + id + "' AND hours=1 AND work_date=CURRENT_DATE");
    rpc(planner, "reverse_confirmation", versioned(fresh(id)).put("confirmation_id", reversed).put("reason", "Erreur de saisie"));
    assertThat(observe("SELECT technician_id FROM eam_confirmations WHERE reversal_of='" + reversed + "'")).isEqualTo(technician);
    // Temps saisi avant E2 : sans personne rattachée, sous son nom libre (posé par le propriétaire de la base).
    execute("SET session_replication_role = replica; INSERT INTO eam_confirmations(tenant_id,work_order_id,operation_id,work_date,hours,is_final,"
        + "technician_name,created_by,created_by_name) VALUES ('" + tenant + "','" + id + "','" + op + "',CURRENT_DATE,0.5,false,'Ancien saisi',"
        + "'" + planner + "','Préparateur maintenance'); SET session_replication_role = origin");

    JsonNode report = rpc(planner, "read_technician_hours", scope().put("months", 3));
    JsonNode points = report.path("points");
    assertThat(points.size()).isEqualTo(3);
    JsonNode people = report.path("technicians");
    assertThat(hours(people, technician)).containsExactly("0", "1", "2");
    assertThat(hours(people, colleague)).containsExactly("0", "0", "1.5");
    JsonNode legacy = null;
    for (JsonNode p : people) if (!p.path("attributed").asBoolean()) legacy = p;
    assertThat(legacy).isNotNull();
    assertThat(legacy.path("name").asString()).isEqualTo("Ancien saisi");

    // Réconciliation : chaque mois, total = somme des personnes = heures préventives + correctives des indicateurs.
    for (int i = 0; i < 3; i++) {
      BigDecimal sum = BigDecimal.ZERO;
      for (JsonNode p : people) sum = sum.add(p.path("hours").get(i).decimalValue());
      assertThat(sum).isEqualByComparingTo(report.path("totals").get(i).decimalValue());
      JsonNode kpis = rpc(planner, "read_kpis", scope().put("from", points.get(i).path("from").asString()).put("to", points.get(i).path("to").asString()));
      assertThat(sum).as(points.get(i).path("month").asString())
          .isEqualByComparingTo(kpis.path("preventive_hours").decimalValue().add(kpis.path("corrective_hours").decimalValue()));
    }
    assertRefusal("42501", () -> rpc(technician, "read_technician_hours", scope()));
    assertRefusal("22023", () -> rpc(planner, "read_technician_hours", scope().put("months", 5)));
  }

  // ─── Outils ───

  private static List<String> hours(JsonNode people, String id) {
    List<String> out = new ArrayList<>();
    for (JsonNode p : people) if (id.equals(p.path("technician_id").asString()))
      p.path("hours").forEach(h -> out.add(h.decimalValue().stripTrailingZeros().toPlainString()));
    return out;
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
