package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Lot G (V486) : urgence en un geste, travail mineur sans ordre, indicateurs de conduite du travail. */
class MaintenanceLotGIT {
  private static final String DB = "qerp_it_maintenance_lot_g";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), stranger = uuid(), viewer = uuid(), technician = uuid();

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
    PostgresFixture.applySyscohada(DB, tenant);
    // La séparation des tâches est active par défaut : elle est coupée ici, puis testée à part.
    secondPerson(false);
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(technician, tenant, "Technicien", "maintenance_technician");
    profile(viewer, tenant, "Lecteur", "viewer");
    profile(stranger, other, "Admin autre société", "admin");
  }

  @Test
  @DisplayName("Urgence : avis, ordre et libération en un geste ; une libération refusée laisse l'ordre en brouillon avec son motif")
  void urgence() throws Exception {
    String mill = equipment(planner, tenant, "Broyeur");
    ObjectNode call = request().put("equipment_id", mill).put("title", "Fuite d'huile").put("breakdown", true).put("assigned_to", technician).put("planned_hours", 2);
    JsonNode reply = rpc(planner, "emergency_order", call);
    assertThat(reply.path("released").asBoolean()).isTrue();
    JsonNode order = reply.path("order");
    assertThat(order.path("status").asString()).isEqualTo("released");
    assertThat(order.path("emergency").asBoolean()).isTrue();
    assertThat(order.path("priority").asString()).isEqualTo("urgent");
    assertThat(order.path("operations").get(0).path("assigned_to").asString()).isEqualTo(technician);
    assertThat(text("SELECT status||' '||breakdown FROM eam_notifications WHERE id='" + order.path("notification_id").asString() + "'")).isEqualTo("converted true");
    // Demande rejouée : même ordre, rien en double.
    assertThat(rpc(planner, "emergency_order", call).path("order").path("id").asString()).isEqualTo(order.path("id").asString());
    assertThat(text("SELECT count(*) FROM eam_work_orders WHERE tenant_id='" + tenant + "'")).isEqualTo("1");

    // Contrôle bloquant de la société : non contourné, l'ordre attend en brouillon.
    execute("INSERT INTO eam_release_checks(tenant_id,check_code,mode) VALUES ('" + tenant + "','description','block')");
    JsonNode held = rpc(planner, "emergency_order", request().put("equipment_id", mill).put("title", "Bruit"));
    assertThat(held.path("released").asBoolean()).isFalse();
    assertThat(held.path("release_refusal").asString()).contains("Description");
    assertThat(held.path("order").path("status").asString()).isEqualTo("draft");
    // Séparation des tâches : l'auteur ne libère pas son ordre, même en urgence.
    execute("DELETE FROM eam_release_checks WHERE tenant_id='" + tenant + "'");
    secondPerson(true);
    assertThat(rpc(planner, "emergency_order", request().put("equipment_id", mill).put("title", "Odeur")).path("released").asBoolean()).isFalse();

    String activity = text("SELECT id FROM eam_notification_types WHERE tenant_id='" + tenant + "' AND category='activity'");
    assertRefusal("QG050", () -> rpc(planner, "emergency_order", request().put("equipment_id", mill).put("title", "X").put("type_id", activity)));
    assertRefusal("42501", () -> rpc(technician, "emergency_order", request().put("equipment_id", mill).put("title", "X")));
    assertRefusal("42501", () -> rpc(stranger, "emergency_order",
        JSON.createObjectNode().put("expected_tenant_id", other).put("request_id", uuid()).put("equipment_id", mill).put("title", "X")));
  }

  @Test
  @DisplayName("Travail mineur : compte rendu clos aussitôt avec ses heures, sans ordre")
  void travailMineur() throws Exception {
    String mill = equipment(planner, tenant, "Broyeur");
    JsonNode n = rpc(technician, "record_minor_work", minor(mill, "Resserrage", 0.5)).path("notification");
    assertThat(n.path("status").asString()).isEqualTo("closed");
    assertThat(n.path("type_category").asString()).isEqualTo("activity");
    assertThat(n.path("activity_hours").asDouble()).isEqualTo(0.5);
    assertThat(n.path("closing_note").asString()).isEqualTo("Boulons resserrés");
    assertThat(text("SELECT count(*) FROM eam_work_orders WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
    assertRefusal("QG050", () -> rpc(technician, "record_minor_work", minor(mill, "X", 0)));
    assertRefusal("QG050", () -> rpc(technician, "record_minor_work", minor(mill, "X", 25)));
    assertRefusal("QG050", () -> rpc(technician, "record_minor_work", minor(mill, "X", 1).put("work_date", "2099-01-01")));
    assertRefusal("22023", () -> rpc(technician, "record_minor_work", request().put("equipment_id", mill).put("title", "X").put("hours", 1)));
    assertRefusal("42501", () -> rpc(viewer, "record_minor_work", minor(mill, "X", 1)));
    execute("UPDATE eam_notification_types SET active=false WHERE tenant_id='" + tenant + "' AND category='activity'");
    assertRefusal("QG050", () -> rpc(technician, "record_minor_work", minor(mill, "X", 1)));
  }

  @Test
  @DisplayName("Indicateurs : carnet en semaines de capacité, respect du planning par semaine finie, part du travail planifié")
  void indicateurs() throws Exception {
    JsonNode empty = kpis(planner);
    assertThat(empty.path("backlog_weeks").isNull()).isTrue();
    assertThat(empty.path("schedule_compliance_pct").isNull()).isTrue();
    assertThat(empty.path("planned_work_pct").isNull()).isTrue();

    // Atelier : 8 h × 1 personne × 5 jours = 40 h par semaine.
    String center = rpc(planner, "save_work_center", request().put("name", "Atelier").put("hours_per_day", 8).put("headcount", 1)).path("work_center").path("id").asString();
    String mill = equipment(planner, tenant, "Broyeur");
    // Deux opérations prévues il y a deux semaines : une faite dans la semaine, l'autre en retard ; une troisième à venir.
    LocalDate monday = LocalDate.now().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).minusWeeks(2);
    String done = order(mill, center, 10, monday), late = order(mill, center, 30, monday.plusDays(1));
    order(mill, center, 60, LocalDate.now().plusDays(1));
    confirm(done, 10, true, monday.plusDays(6));
    confirm(late, 10, false, monday.plusDays(8));
    rpc(technician, "record_minor_work", minor(mill, "Resserrage", 2));
    JsonNode urgent = rpc(planner, "emergency_order", request().put("equipment_id", mill).put("title", "Fuite").put("planned_hours", 1)).path("order");
    confirm(urgent.path("id").asString(), 3, true, LocalDate.now());

    JsonNode k = kpis(planner);
    // Reste : 30 − 10 + 60 = 80 h, soit deux semaines ; l'ordre fini et l'urgence finie n'y sont plus.
    assertThat(k.path("backlog_hours").asDouble()).isEqualTo(80);
    assertThat(k.path("weekly_capacity").asDouble()).isEqualTo(40);
    assertThat(k.path("backlog_weeks").asDouble()).isEqualTo(2);
    assertThat(k.path("work_centers").get(0).path("weeks").asDouble()).isEqualTo(2);
    assertThat(k.path("scheduled_operations").asInt()).isEqualTo(2);
    assertThat(k.path("scheduled_done").asInt()).isEqualTo(1);
    assertThat(k.path("schedule_compliance_pct").asDouble()).isEqualTo(50);
    // 20 h planifiées sur 20 + 3 d'urgence + 2 de travail mineur.
    assertThat(k.path("planned_work_pct").asDouble()).isEqualTo(80);
    assertThat(k.path("emergency_hours").asDouble()).isEqualTo(3);
    assertThat(k.path("minor_hours").asDouble()).isEqualTo(2);

    // Confirmation finale contre-passée : l'opération redevient à faire.
    String confirmation = text("SELECT id FROM eam_confirmations WHERE work_order_id='" + done + "'");
    rpc(planner, "reverse_confirmation", request().put("id", done).put("expected_version", version(done)).put("confirmation_id", confirmation).put("reason", "Erreur"));
    k = kpis(planner);
    assertThat(k.path("scheduled_done").asInt()).isZero();
    assertThat(k.path("backlog_hours").asDouble()).isEqualTo(90);
    assertRefusal("42501", () -> kpis(technician));
  }

  private void secondPerson(boolean required) {
    execute("INSERT INTO eam_settings(tenant_id,release_second_person) VALUES ('" + tenant + "'," + required + ") ON CONFLICT (tenant_id) DO UPDATE SET release_second_person=" + required);
  }

  private JsonNode kpis(String actor) throws Exception {
    return rpc(actor, "read_work_kpis", scope().put("from", LocalDate.now().minusDays(60).toString()).put("to", LocalDate.now().plusDays(30).toString()));
  }

  private ObjectNode minor(String equipment, String title, double hours) {
    return request().put("equipment_id", equipment).put("title", title).put("work_done", "Boulons resserrés").put("hours", hours);
  }

  /** Ordre libéré d'une opération, prévue un jour donné. */
  private String order(String equipment, String center, int hours, LocalDate day) throws Exception {
    String id = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Révision")).path("order").path("id").asString();
    ObjectNode save = request().put("id", id).put("expected_version", version(id));
    save.putArray("operations").add(JSON.createObjectNode().put("description", "Réviser").put("planned_hours", hours).put("work_center_id", center).put("scheduled_on", day.toString()));
    rpc(planner, "save_order", save);
    rpc(planner, "release_order", request().put("id", id).put("expected_version", version(id)));
    return id;
  }

  private void confirm(String order, int hours, boolean last, LocalDate day) throws Exception {
    rpc(planner, "confirm", request().put("id", order).put("expected_version", version(order)).put("operation_id", text("SELECT id FROM eam_work_order_operations WHERE work_order_id='" + order + "'"))
        .put("hours", hours).put("final", last).put("work_date", day.toString()));
  }

  private static int version(String order) { return Integer.parseInt(text("SELECT version FROM eam_work_orders WHERE id='" + order + "'")); }
  private static String text(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }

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
  private static String uuid() { return UUID.randomUUID().toString(); }
}
